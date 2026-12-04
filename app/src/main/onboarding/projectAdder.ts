import type { SeparatePlan, SeparatePreview } from "./separatePlan";
import { dirname } from "node:path";
import { QUIT_WAIT_MS } from "../agentAuth/manager";
import type {
  OnboardingChange, OnboardingInspection, OnboardingOperation, OnboardingOperationErrorCode, OnboardingProject, OnboardingProjectCloneRequest,
  OnboardingProjectInspectRequest, OnboardingProjectSelectRequest, OnboardingResponse, OnboardingStorage,
} from "../../formats/types";
import { EXCLUDE_LABEL } from "../storage";
import { refuse, TERMINAL, type Finished, type Tracked, type WriteRequest } from "./operations";
import type { Candidate, CheckoutOutcome, CloneTarget, ProjectOutcome, RootSelection } from "./projects";
import { parseGitHubUrl, repositoryKey, type GitHubUrl } from "./repository";

// First run's session and the Add Projects page each own one; the page's has no session record, completion, socket or
// CLI.

// Folder work (projects.ts and clone.ts), wired by index.ts.
export interface AdderProjects {
  // The canonical existing directory, or null.
  folder(path: string): Promise<string | null>;
  // inside_project: a clone there would be read as part of that project, never as its own.
  destination(path: string): Promise<CloneTarget>;
  present(path: string): Promise<boolean>;
  // repo: the GitHub repository a folder chosen from the URL path must belong to.
  // storage: the mode setup is planned for; a folder whose project already keeps its files out of Git plans that.
  inspectPath(real: string, repo: GitHubUrl | null, storage: OnboardingStorage): Promise<{ ok: true; candidates: Candidate[] } | { ok: false; code: OnboardingOperationErrorCode }>;
  previewSeparate?(path: string, folder: string, selected?: string, cloneRemote?: string): Promise<SeparatePreview>;
  selectSeparate?(plan: SeparatePlan, requiredRemote?: string): Promise<ProjectOutcome>;
  inspectUrl(repo: GitHubUrl, storage: OnboardingStorage): Promise<Candidate[]>;
  // storage "local": set up with `init --storage local`; null runs plain init. gitInit: the plan showed .git/.
  select(path: string, initialize: boolean, repo: GitHubUrl | null, storage: "local" | null, gitInit: boolean, selection?: RootSelection): Promise<ProjectOutcome>;
  // Resolves only after the clone's processes are gone and its own temporary directory is removed. commit() is asked
  // once the clone sits at its destination; after it says true no cancel applies.
  clone(url: string, destination: string, signal: AbortSignal, commit: () => boolean, storage: "local" | null, separate?: SeparatePlan, allRoots?: boolean): Promise<ProjectOutcome | { ok: false; cancelled: true }>;
  // The window's clone: the same download and cancel boundary, answering the checkout with nothing registered or set up.
  checkout(url: string, destination: string, signal: AbortSignal, commit: () => boolean): Promise<CheckoutOutcome>;
}
// Shared by every adder: the CLI can still clone through first run's session while the page clones.
export interface ProjectLocks {
  // Per destination parent: a clone directory an adder could not remove. No other is made there until it is gone.
  leftovers: Map<string, string[]>;
  // Canonical destinations of running clones.
  targets: Set<string>;
}
export function projectLocks(): ProjectLocks { return { leftovers: new Map(), targets: new Set() }; }

// The session that records and publishes the adder's operations.
export interface ProjectSession {
  track(kind: FolderKind, requestId: string): Tracked;
  finish(tracked: Tracked, finished: Finished): void;
  changed(): void;
  values(): Iterable<Tracked>;
  reply(op: WriteRequest["op"], operationId: string): OnboardingResponse;
}

// Folder work that ends this fast answers its final state; anything slower answers running and is read with status.
const QUICK_REPLY_MS = 1000;
// The most a clone can need: whether the repository brings its own setup is known only after the clone. A clone is a
// new repository, so kept out of Git it always needs the exclude entry.
const CLONE_CHANGES: Record<OnboardingStorage, OnboardingChange[]> = {
  repo: [".doan/canvases/", ".doan/config.json", ".gitattributes"],
  local: [".doan/canvases/", ".doan/config.json", EXCLUDE_LABEL],
};
// What setup a shown plan asks for: only a plan naming the exclude entry runs `init --storage local`. A folder whose
// project already keeps its files out of Git runs plain init, which follows that mode.
const initStorage = (changes: readonly OnboardingChange[]): "local" | null => changes.includes(EXCLUDE_LABEL) ? "local" : null;
// The inspection showed the repository setup creates outside Git, so the consent to it covers `--git-init`.
const initGit = (changes: readonly OnboardingChange[]): boolean => changes.includes(".git/");
// Selection, clone and completion change or save the one project, so only one of them runs at a time.
export const PROJECT_WORK = ["project_select", "project_clone", "complete"] as const;
// What an operation reports when its work threw instead of answering.
const THROWN: Record<"project_inspect" | "project_select" | "project_clone" | "complete", OnboardingOperationErrorCode> = {
  project_inspect: "project_unavailable", project_select: "project_unavailable", project_clone: "clone_failed", complete: "completion_save_failed",
};
export type FolderKind = keyof typeof THROWN;
// Only the newest inspection started in this session can be acted on. target is the
// planned clone folder in canonical spelling; the inspection shows the destination as it was asked for.
interface Inspection { generation: number; inspection: OnboardingInspection; repo: GitHubUrl | null; target?: string; separate?: SeparatePlan; picked?: string }
const leftoverMessage = (paths: readonly string[]) => paths.length === 1
  ? `Couldn’t remove ${paths[0]}. Remove it, then try again.`
  : `Couldn’t remove ${paths.slice(0, -1).join(", ")} and ${paths.at(-1)}. Remove them, then try again.`;

export interface ProjectAdderOptions {
  newId: () => string;
  quickReplyMs?: number;
  // Names the owner in the log when folder work throws.
  label: string;
}

export class ProjectAdder {
  project: OnboardingProject | null = null;
  private inspected = 0;
  private inspection: Inspection | null = null;
  private closing = false;
  private clonesCancelled = 0;
  constructor(private readonly session: ProjectSession, private readonly projects: AdderProjects, private readonly locks: ProjectLocks, private readonly options: ProjectAdderOptions) {}

  get closed(): boolean { return this.closing; }
  // Synchronously when quit is accepted, before any teardown is awaited: no project work starts after it. An abandoned
  // quit reopens.
  closeForQuit(): void { this.closing = true; }
  reopenAfterAbortedQuit(): void { this.closing = false; }
  // Running clones stop and clean up before the app goes (bounded; a timeout is not proof of cleanup).
  async quit(): Promise<void> {
    this.closing = true;
    const work: Promise<void>[] = [];
    for (const tracked of this.session.values()) {
      if (tracked.operation.kind !== "project_clone" || TERMINAL.has(tracked.operation.state)) continue;
      tracked.abort?.abort();
      if (tracked.done) work.push(tracked.done);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Bounded like agent-auth's quit: a clone's group is stopped within about 2.5 s.
    await Promise.race([Promise.allSettled(work), new Promise(resolve => { timer = setTimeout(resolve, QUIT_WAIT_MS); timer.unref(); })]);
    clearTimeout(timer);
  }

  // A running or cleaning clone holds every location change until its processes and directory are gone.
  busy(kinds: readonly OnboardingOperation["kind"][]): boolean {
    return [...this.session.values()].some(t => kinds.includes(t.operation.kind) && !TERMINAL.has(t.operation.state));
  }
  private current(inspectionId: string): Inspection | null {
    const latest = this.inspection;
    return latest && latest.generation === this.inspected && latest.inspection.inspectionId === inspectionId ? latest : null;
  }

  // window: the app's own window asks, never the socket; its answers may carry what app-socket v2 does not.
  async inspect(request: OnboardingProjectInspectRequest, window = false): Promise<OnboardingResponse> {
    if (this.closing || this.busy(["project_clone"])) return refuse("busy");
    // Counted at the start: a newer inspection, from the window or a client, makes this one stale even if it ends last.
    const generation = ++this.inspected;
    const projects = this.projects;
    let source: { path: string; repo: GitHubUrl | null } | { repo: GitHubUrl; destination?: string; target?: string };
    if ("path" in request) {
      const repo = request.url === undefined ? null : parseGitHubUrl(request.url);
      if (request.url !== undefined && repo === null) return refuse("invalid_url");
      const real = await projects.folder(request.path);
      if (real === null) return refuse("path_unavailable");
      source = { path: real, repo };
    } else {
      const repo = parseGitHubUrl(request.url);
      if (repo === null) return refuse("invalid_url");
      let target: string | undefined;
      if (request.destination !== undefined) {
        const destination = await projects.destination(request.destination);
        if (destination.state !== "absent") return refuse(destination.state === "exists" ? "destination_exists" : "path_unavailable");
        target = destination.path;
      }
      source = { repo, ...(request.destination !== undefined && target !== undefined ? { destination: request.destination, target } : {}) };
    }
    // Checked again after the awaits, with nothing awaited between this and the launch that records the operation.
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- close() can set this while the inspection awaits
    if (this.closing || this.busy(["project_clone"])) return refuse("busy");
    // A request without storage is an older client's (or a CLI run without --storage): it is planned for repo and its
    // reply never speaks of storage, which that client's schema would reject (app-socket v2 `inspection`).
    const storage = request.storage ?? "repo", speaks = request.storage !== undefined;
    return this.launch("project_inspect", request.requestId, async () => {
      if (request.doanFolder !== undefined) {
        const path = "path" in source ? source.path : source.target;
        if (!path || !projects.previewSeparate || storage !== "repo") return { state: "failed", code: "project_unavailable" };
        const urlRemote = source.repo && repositoryKey(source.repo);
        if (urlRemote && request.sourceRemote && request.sourceRemote.toLowerCase() !== urlRemote) return { state: "failed", code: "remote_mismatch" };
        const selected = "path" in source ? urlRemote ?? request.sourceRemote : undefined;
        const preview = await projects.previewSeparate(path, request.doanFolder, selected, "path" in source ? undefined : urlRemote ?? undefined);
        const plan = preview.plan;
        if (urlRemote && !preview.repositories.some(r => r.remote === urlRemote)) return { state: "failed", code: "remote_mismatch" };
        if (!plan) return { state: "failed", code: "project_unavailable", ...(preview.error ? { detail: preview.error } : {}) };
        const inspection: OnboardingInspection = { inspectionId: this.options.newId(), candidates: [] };
        const details = { changes: plan.changes, doanFolder: plan.doanFolder };
        if ("path" in source) inspection.candidates.push({ path, ...details, ...(plan.remote ? { sourceRemote: plan.remote } : {}) });
        else if (source.destination) inspection.clone = { destination: source.destination, ...details };
        if (generation === this.inspected) this.inspection = { generation, inspection, repo: source.repo, separate: plan, ...("target" in source && source.target ? { target: source.target } : {}) };
        return { state: "succeeded", inspection };
      }
      const found = "path" in source ? await projects.inspectPath(source.path, source.repo, storage) : { ok: true as const, candidates: await projects.inspectUrl(source.repo, storage) };
      if (!found.ok) return { state: "failed", code: found.code };
      const candidates = found.candidates.map(c => ({
        path: c.path, changes: c.changes,
        ...(speaks && c.storage ? { storage: c.storage } : {}),
        ...(c.worktreeRoot && "path" in source && request.includeRoots ? { worktreeRoot: c.worktreeRoot } : {}),
        ...(request.includeRoots && c.roots ? { roots: c.roots } : {}),
        ...(request.includeRoots && c.belowTruncated ? { belowTruncated: c.belowTruncated } : {}),
      }));
      const inspection: OnboardingInspection = { inspectionId: this.options.newId(), candidates };
      if ("destination" in source) {
        inspection.clone = { destination: source.destination, changes: CLONE_CHANGES[storage], ...(storage === "local" ? { storage: "local" as const } : {}) };
      }
      // The repository stays with the inspection so select checks the folder's remote again before registering it.
      if (generation === this.inspected) this.inspection = { generation, inspection, repo: source.repo, ...("path" in source ? { picked: source.path } : {}), ...("target" in source && source.target ? { target: source.target } : {}) };
      // A URL match's checkout is the window's alone, kept beside the operation so no socket reply carries it.
      const checkouts = !("path" in source) && window && found.candidates.some(c => c.worktreeRoot);
      return { state: "succeeded", inspection, ...(checkouts ? { windowInspection: { ...inspection, candidates: inspection.candidates.map((c, i) => {
        const worktreeRoot = found.candidates[i]?.worktreeRoot;
        return worktreeRoot ? { ...c, worktreeRoot } : c;
      }) } } : {}) };
    });
  }

  async select(request: OnboardingProjectSelectRequest): Promise<OnboardingResponse> {
    if (this.closing || this.busy(PROJECT_WORK)) return refuse("busy");
    const current = this.current(request.inspectionId);
    if (!current) return refuse("inspection_stale");
    const candidate = current.inspection.candidates.find(c => c.path === request.path);
    if (!candidate) return refuse("not_candidate");
    // The consent covers the mode the inspection showed: another one is a plan the user never saw. A folder already set
    // up writes nothing, so its mode is not asked.
    if (candidate.changes.length > 0 && (request.storage ?? "repo") !== (candidate.storage ?? "repo")) return refuse("inspection_stale");
    // Setup writes files in the user's folder, so it happens only when asked for.
    const initialize = request.initialize === true;
    if (candidate.changes.length > 0 && !initialize) return refuse("initialize_required");
    if (request.doanFolder !== candidate.doanFolder) return refuse("inspection_stale");
    if (current.separate) {
      const plan = current.separate, select = this.projects.selectSeparate;
      if (!plan.remote || !select) return refuse("not_candidate");
      if (this.locks.targets.has(plan.doanFolder)) return refuse("busy");
      this.locks.targets.add(plan.doanFolder);
      return this.launch("project_select", request.requestId, async () => {
        try { return this.selected(await select(plan, current.repo ? repositoryKey(current.repo) : undefined)); }
        finally { this.locks.targets.delete(plan.doanFolder); }
      });
    }
    const shown = candidate.roots;
    if (request.roots && (!shown || shown.length !== request.roots.length || request.roots.some((path, i) => shown[i]?.path !== path))) return refuse("inspection_stale");
    const selection = current.picked && (request.includeRoots || request.roots)
      ? { picked: (candidate.worktreeRoot && current.picked) || candidate.path, candidate }
      : null;
    const storage = initStorage(candidate.changes);
    return this.launch("project_select", request.requestId, async () => this.selected(await this.projects.select(candidate.path, initialize, current.repo, storage, initGit(candidate.changes), ...(selection ? [selection] : []))));
  }

  // window: only download (projects.checkout); the window then checks the checkout as a picked folder, so a Separate
  // folder plan is never the window's.
  async clone(request: OnboardingProjectCloneRequest, window = false): Promise<OnboardingResponse> {
    if (this.closing || this.busy(PROJECT_WORK)) return refuse("busy");
    const current = this.current(request.inspectionId);
    if (!current || !current.repo || !current.target || current.inspection.clone?.destination !== request.destination || (window && current.separate) ||
      current.inspection.clone.doanFolder !== request.doanFolder || (request.storage ?? "repo") !== (current.inspection.clone.storage ?? "repo")) return refuse("inspection_stale");
    const cancelled = this.clonesCancelled;
    const destination = await this.projects.destination(request.destination);
    if (destination.state !== "absent") return refuse(destination.state === "exists" ? "destination_exists" : "path_unavailable");
    const separate = current.separate;
    if (separate) {
      let preview: SeparatePreview | undefined;
      try { preview = await this.projects.previewSeparate?.(destination.path, separate.doanFolder, undefined, separate.remote ?? undefined); }
      catch { return refuse("path_unavailable"); }
      if (!preview?.plan || JSON.stringify(preview.plan) !== JSON.stringify(separate)) return refuse("inspection_stale");
    }
    // Read again after the await, with nothing awaited before the launch: a newer inspection, a parent that now
    // resolves elsewhere, or a cancelClones() meanwhile makes this plan stale.
    if (this.current(request.inspectionId) !== current || destination.path !== current.target || this.clonesCancelled !== cancelled) return refuse("inspection_stale");
    // The other adder may be cloning into the same folder; the destination check cannot see a clone not yet renamed there.
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- close() can set this while the inspection awaits
    if (this.closing || this.busy(PROJECT_WORK) || this.locks.targets.has(destination.path) || (separate && this.locks.targets.has(separate.doanFolder))) return refuse("busy");
    const repo = current.repo, target = destination.path, abort = new AbortController(), projects = this.projects, leftovers = this.locks.leftovers;
    const storage = initStorage(current.inspection.clone.changes);
    this.locks.targets.add(target);
    if (separate) this.locks.targets.add(separate.doanFolder);
    return this.launch("project_clone", request.requestId, async tracked => {
      if (window) tracked.window = true;
      try {
        const parent = dirname(target), recorded = leftovers.get(parent);
        if (recorded !== undefined) {
          const gone = new Set((await Promise.all(recorded.map(async path => await projects.present(path) ? [] : [path]))).flat());
          // Read again after the checks: the other adder may have recorded its own leftover here meanwhile.
          const remaining = (leftovers.get(parent) ?? []).filter(path => !gone.has(path));
          if (remaining.length > 0) { leftovers.set(parent, remaining); return { state: "failed", code: "cleanup_failed", message: leftoverMessage(remaining) }; }
          leftovers.delete(parent);
        }
        // The rename into the destination publishes the clone. After this commit a cancel returns the running operation
        // unchanged: cancelling would delete a folder already in its final place.
        const commit = () => { if (abort.signal.aborted) return false; tracked.committed = true; return true; };
        // Merged, not replaced: the other adder's clone may have failed under the same parent.
        const kept = (paths: string[]): Finished => {
          leftovers.set(parent, [...new Set([...leftovers.get(parent) ?? [], ...paths])]);
          return { state: "failed", code: "cleanup_failed", message: leftoverMessage(paths) };
        };
        if (window) {
          const result = await projects.checkout(repo.url, target, abort.signal, commit);
          if ("cancelled" in result) return { state: "cancelled" };
          if (!result.ok) return result.leftovers !== undefined ? kept(result.leftovers) : this.selected(result);
          return { state: "succeeded", checkout: result.path };
        }
        const options: [separate?: SeparatePlan | undefined, allRoots?: true] = request.includeRoots ? [separate, true] : separate ? [separate] : [];
        const result = await projects.clone(repo.url, target, abort.signal, commit, storage, ...options);
        if ("cancelled" in result) return { state: "cancelled" };
        if (!result.ok && result.leftovers !== undefined) return kept(result.leftovers);
        return this.selected(result);
      } finally {
        this.locks.targets.delete(target);
        if (separate) this.locks.targets.delete(separate.doanFolder);
      }
    }, abort);
  }

  // Stays running until the clone's processes and temporary directory are gone (cancelling in the contract).
  cancel(tracked: Tracked): void {
    if (!tracked.abort || tracked.committed || tracked.cancelling || TERMINAL.has(tracked.operation.state)) return;
    tracked.cancelling = true;
    tracked.operation = { ...tracked.operation, state: "running", cancelling: true };
    tracked.abort.abort();
    this.session.changed();
  }
  // Also refuses a clone still checking its destination: it has no operation to cancel yet.
  cancelClones(): void {
    this.clonesCancelled += 1;
    for (const tracked of [...this.session.values()]) if (tracked.operation.kind === "project_clone") this.cancel(tracked);
  }

  private selected(outcome: ProjectOutcome): Finished {
    if (!outcome.ok) return { state: "failed", code: outcome.code, ...(outcome.failedRoot ? { failedRoot: outcome.failedRoot } : {}), ...(outcome.message ? { message: outcome.message } : {}), ...(outcome.detail ? { detail: outcome.detail } : {}) };
    const { ok: _ok, ...project } = outcome;
    this.project = project;
    return { state: "succeeded", project };
  }

  async launch(kind: FolderKind, requestId: string, work: (tracked: Tracked) => Promise<Finished>, abort?: AbortController): Promise<OnboardingResponse> {
    const tracked = this.session.track(kind, requestId);
    if (abort) tracked.abort = abort;
    const done = work(tracked).catch((error: unknown): Finished => {
      // The work's own error may name paths or tool output; the operation gets a code and a fixed message only.
      console.error(`doan: ${this.options.label} ${kind} failed`, error);
      return { state: "failed", code: THROWN[kind] };
    }).then(finished => this.session.finish(tracked, finished));
    tracked.done = done;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([done, new Promise(resolve => { timer = setTimeout(resolve, this.options.quickReplyMs ?? QUICK_REPLY_MS); })]);
    clearTimeout(timer);
    return this.session.reply(kind, tracked.operation.operationId);
  }
}
