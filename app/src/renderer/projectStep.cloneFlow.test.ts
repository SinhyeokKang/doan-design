import { expect, test, vi } from "vitest";
import type { InspectedRoot, OnboardingOperation, OnboardingResponse, OnboardingState } from "../formats/types";
import type { SeparatePreview } from "../main/onboarding/separatePlan";
import type { DoanApi } from "../preload";
import { cloneDialog, projectFooter, projectNoticeSlot, ProjectStepSession, type ProjectUse } from "./projectStep";

// A GitHub URL is added the way its checkout would be as a picked folder: a match opens that checkout, and a new clone
// only downloads before the checkout is checked like a picked folder.

type Reply = OnboardingResponse | Promise<OnboardingResponse>;
type WindowOperation = OnboardingOperation & { checkout?: string };
const op = (kind: OnboardingOperation["kind"], over: Partial<WindowOperation> = {}): WindowOperation => ({ operationId: `op-${kind}-${Math.random().toString(36).slice(2)}`, requestId: "r", kind, state: "succeeded", ...over });
const ok = (operation: WindowOperation): OnboardingResponse => ({ v: 2, ok: true, op: operation.kind, result: { operation } } as OnboardingResponse);
const refused = (code: string): OnboardingResponse => ({ v: 2, ok: false, error: { code, message: `m:${code}` } } as OnboardingResponse);
const URL = "https://github.com/acme/platform";
const CHECKOUT = "/Users/ada/code/platform";
const roots = (registered: boolean[]): InspectedRoot[] => ["b2e", "b2m", "backoffice"].map((name, i) => ({ path: `${CHECKOUT}/apps/${name}`, registered: registered[i]! }));
const group = (over: Record<string, unknown> = {}) => ({ path: `${CHECKOUT}/apps/b2e`, changes: [], worktreeRoot: CHECKOUT, roots: roots([false, false, false]), ...over });
const inspected = (candidates: unknown[], clone?: string) => ok(op("project_inspect", { inspection: { inspectionId: `i-${Math.random()}`, candidates: candidates as never, ...(clone ? { clone: { destination: clone, changes: [] } } : {}) } }));

function harness(use: ProjectUse = "addPage", projects: string[] = ["/Users/ada/code/acme-web"], mains: string[] = [], home = "/Users/ada") {
  let listener: ((state: OnboardingState) => void) | null = null;
  const queue: Record<string, Reply[]> = { inspect: [], select: [], clone: [], cancel: [], complete: [] };
  const next = (name: string) => queue[name]!.shift() ?? refused("bad_request");
  const api = {
    readOnboardingSession: vi.fn(),
    onOnboardingSession: vi.fn((l: (state: OnboardingState) => void) => { listener = l; return () => { listener = null; }; }),
    inspectOnboardingProject: vi.fn(async (_r: unknown) => next("inspect")),
    selectOnboardingProject: vi.fn(async (_r: unknown) => next("select")),
    cloneOnboardingProject: vi.fn(async (_r: unknown) => next("clone")),
    cancelOnboardingOperation: vi.fn(async (_r: unknown) => next("cancel")),
    completeOnboarding: vi.fn(async (_r: unknown) => next("complete")),
    chooseOnboardingFolder: vi.fn(async (_p: "project" | "destination"): Promise<string | null> => null),
    previewSeparateFolder: vi.fn(async (_path: string, _folder?: string, _remote?: string, _url?: string): Promise<SeparatePreview | null> => null),
    chooseDoanFolder: vi.fn<DoanApi["chooseDoanFolder"]>(async () => null),
    newOnboardingFolder: vi.fn(async () => ({ kind: "cancelled" as const })),
    cancelOnboardingFolder: vi.fn(async (_token: string) => true),
  };
  let ids = 0, revision = 0;
  const completed = vi.fn();
  const session = new ProjectStepSession({ api, use, sessionId: "s1", projects: () => projects, homeDirectory: () => home, mainCheckout: path => mains.includes(path), requestId: () => `req-${++ids}`, changed: () => {}, completed });
  session.start();
  return {
    session, api, queue, completed,
    emit(operations: OnboardingOperation[]) { listener?.({ sessionId: "s1", revision: ++revision, completed: false, agents: null, project: null, operations }); },
  };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const inspectArgs = (h: ReturnType<typeof harness>) => h.api.inspectOnboardingProject.mock.calls.map(([request]) => request as Record<string, unknown>);

// Find repository on a URL no project in Doan has: the dialog's plan for the default destination.
async function planned(h: ReturnType<typeof harness>) {
  h.session.setUrl(URL);
  h.queue.inspect!.push(inspected([]), inspected([], "/Users/ada/code/platform"));
  await h.session.findRepository();
  expect(h.session.state.phase).toMatchObject({ kind: "clone", destination: "/Users/ada/code/platform" });
}
async function cloned(h: ReturnType<typeof harness>, checkoutCandidates: unknown[] | OnboardingResponse) {
  await planned(h);
  h.queue.clone!.push(ok(op("project_clone", { checkout: CHECKOUT })));
  h.queue.inspect!.push(Array.isArray(checkoutCandidates) ? inspected(checkoutCandidates) : checkoutCandidates);
  await h.session.clone();
}

test("a URL whose projects are in Doan opens their checkout like a picked folder: the whole list, and Add adds the rest", async () => {
  const h = harness();
  h.session.setUrl(URL);
  h.queue.inspect!.push(inspected([{ path: `${CHECKOUT}/apps/b2e`, changes: [], worktreeRoot: CHECKOUT }, { path: `${CHECKOUT}/apps/b2m`, changes: [], worktreeRoot: CHECKOUT }]));
  h.queue.inspect!.push(inspected([group({ roots: roots([true, true, false]) })]));
  await h.session.findRepository();
  expect(inspectArgs(h)[0]).toMatchObject({ url: URL, includeRoots: true });
  expect(inspectArgs(h)[1]).toMatchObject({ path: CHECKOUT, url: URL, includeRoots: true });
  expect(h.session.state.phase).toMatchObject({ kind: "candidates", url: URL });
  expect(h.session.state.group?.roots).toHaveLength(3);
  expect(projectFooter("addPage", h.session.state, { busy: false, agentReady: true })?.primary).toMatchObject({ label: "Add project", action: "select", disabled: false });
  h.queue.select!.push(ok(op("project_select", { project: { root: `${CHECKOUT}/apps/b2e`, worktreeRoot: CHECKOUT, roots: roots([true, true, true]) } })));
  await h.session.select();
  expect(h.api.selectOnboardingProject.mock.calls[0]![0]).toMatchObject({ roots: roots([false, false, false]).map(root => root.path) });
  expect(h.api.cloneOnboardingProject).not.toHaveBeenCalled();
});

test("several checkouts with projects in Doan are a choice, the first in the shipped order, like repositories in a folder", async () => {
  const hotfix = "/Users/ada/work/platform-hotfix";
  const h = harness("addPage", [`${CHECKOUT}/apps/b2e`, `${hotfix}/apps/b2e`], [CHECKOUT]);
  h.session.setUrl(URL);
  h.queue.inspect!.push(inspected([{ path: `${hotfix}/apps/b2e`, changes: [], worktreeRoot: hotfix }, { path: `${CHECKOUT}/apps/b2e`, changes: [], worktreeRoot: CHECKOUT }]));
  h.queue.inspect!.push(inspected([group()]));
  await h.session.findRepository();
  expect(inspectArgs(h)[1]).toMatchObject({ path: CHECKOUT, url: URL });
  const p = h.session.state.phase;
  expect(p).toMatchObject({ kind: "candidates", url: URL, choice: CHECKOUT });
  expect(p.kind === "candidates" ? p.candidates.map(c => c.path) : []).toEqual([CHECKOUT, hotfix]);
  h.queue.inspect!.push(inspected([group({ path: `${hotfix}/apps/b2e`, worktreeRoot: hotfix, roots: [{ path: `${hotfix}/apps/b2e`, registered: true }] })]));
  await h.session.pickCandidate(hotfix);
  expect(inspectArgs(h)[2]).toMatchObject({ path: hotfix, url: URL });
  expect(h.session.state.phase).toMatchObject({ kind: "candidates", choice: hotfix });
  expect(h.session.state.group?.worktreeRoot).toBe(hotfix);
});

test("a copy of another repository picked on a URL match keeps the checkout's project list beside the notice", async () => {
  const h = harness();
  h.session.setUrl(URL);
  h.queue.inspect!.push(inspected([{ path: `${CHECKOUT}/apps/b2e`, changes: [], worktreeRoot: CHECKOUT }]), inspected([group({ roots: roots([true, true, false]) })]));
  await h.session.findRepository();
  h.api.chooseOnboardingFolder.mockResolvedValueOnce("/Users/ada/code/platform-old");
  h.queue.inspect!.push(refused("remote_mismatch"));
  await h.session.chooseExisting();
  expect(h.session.state).toMatchObject({ phase: { kind: "candidates", url: URL }, error: { code: "remote_mismatch" } });
  expect(h.session.state.group?.roots).toHaveLength(3);
});

test("a folder picked on a URL match that offers no candidate keeps the checkout's project list too", async () => {
  const h = harness();
  h.session.setUrl(URL);
  h.queue.inspect!.push(inspected([{ path: `${CHECKOUT}/apps/b2e`, changes: [], worktreeRoot: CHECKOUT }]), inspected([group({ roots: roots([true, true, false]) })]));
  await h.session.findRepository();
  h.api.chooseOnboardingFolder.mockResolvedValueOnce("/Users/ada/code/empty");
  h.queue.inspect!.push(inspected([]));
  await h.session.chooseExisting();
  expect(h.session.state).toMatchObject({ phase: { kind: "candidates", url: URL }, error: { code: "project_unavailable" } });
  expect(h.session.state.group?.roots).toHaveLength(3);
});

test("the clone dialog's Cancel keeps the URL and makes no clone call", async () => {
  const h = harness();
  await planned(h);
  expect(cloneDialog(h.session.state)).toMatchObject({ stage: "confirm" });
  h.session.closeClone();
  expect(h.session.state).toMatchObject({ phase: { kind: "choose" }, url: URL, inspectedUrl: URL, error: null });
  expect(cloneDialog(h.session.state)).toBeNull();
  expect(h.api.cloneOnboardingProject).not.toHaveBeenCalled();
});

test("a running clone shows its progress in the dialog; Cancel there stops it and the URL screen says so", async () => {
  const h = harness();
  await planned(h);
  const running = op("project_clone", { state: "running" });
  h.queue.clone!.push(ok(running));
  const cloning = h.session.clone();
  await flush();
  expect(cloneDialog(h.session.state)).toMatchObject({ stage: "cloning", cancelling: false });
  h.queue.cancel!.push(ok({ ...running, cancelling: true }));
  await h.session.cancelClone();
  expect(cloneDialog(h.session.state)).toMatchObject({ stage: "cloning", cancelling: true });
  h.emit([{ ...running, state: "cancelled" }]);
  await cloning;
  expect(h.session.state).toMatchObject({ phase: { kind: "cloneCancelled" }, url: URL });
  expect(cloneDialog(h.session.state)).toBeNull();
  // Nothing was checked or added after a cancel before the checkout was published.
  expect(h.api.inspectOnboardingProject).toHaveBeenCalledTimes(2);
  expect(h.api.selectOnboardingProject).not.toHaveBeenCalled();
});

test("the window's clone asks only for the download: no roots and no Doan folder", async () => {
  const h = harness();
  await cloned(h, [group()]);
  expect(h.api.cloneOnboardingProject.mock.calls[0]![0]).not.toHaveProperty("includeRoots");
  expect(h.api.cloneOnboardingProject.mock.calls[0]![0]).not.toHaveProperty("doanFolder");
  expect(inspectArgs(h)[2]).toMatchObject({ path: CHECKOUT, url: URL, includeRoots: true });
});

test.each(["addPage", "onboarding"] as const)("%s: a downloaded checkout with Doan projects adds them at once and shows them as added", async use => {
  const h = harness(use);
  h.queue.select!.push(ok(op("project_select", { project: { root: `${CHECKOUT}/apps/b2e`, worktreeRoot: CHECKOUT, roots: roots([true, true, true]) } })));
  await cloned(h, [group()]);
  expect(h.api.selectOnboardingProject).toHaveBeenCalledOnce();
  expect(h.session.state.phase).toMatchObject({ kind: "ready", root: `${CHECKOUT}/apps/b2e` });
  expect(h.session.state.group?.roots?.every(root => root.registered)).toBe(true);
  expect(h.session.state).not.toHaveProperty("keptCloneMode", true);
  expect(h.completed).not.toHaveBeenCalled();
});

test("a downloaded checkout with no Doan project opens the setup panel for it, keeps the URL for Separate folder, and writes nothing", async () => {
  const h = harness();
  await cloned(h, [{ path: CHECKOUT, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"], worktreeRoot: CHECKOUT }]);
  expect(h.session.state.phase).toMatchObject({ kind: "setup", path: CHECKOUT, url: URL, cloned: true });
  expect(h.api.previewSeparateFolder).toHaveBeenCalledWith(CHECKOUT, undefined, "acme/platform", undefined);
  expect(h.api.selectOnboardingProject).not.toHaveBeenCalled();
  // Leaving the setup keeps the download and adds nothing.
  h.session.restart();
  expect(h.api.selectOnboardingProject).not.toHaveBeenCalled();
  expect(h.api.cloneOnboardingProject).toHaveBeenCalledOnce();
});

test("the setup after a download starts on Include in Git, whatever an earlier setup screen chose", async () => {
  const h = harness();
  h.session.setStorage("local");
  h.session.setUrl(URL);
  // main plans the clone for the storage the window sent.
  h.queue.inspect!.push(inspected([]), ok(op("project_inspect", { inspection: { inspectionId: "plan", candidates: [], clone: { destination: "/Users/ada/code/platform", changes: [], storage: "local" } } })));
  await h.session.findRepository();
  h.queue.clone!.push(ok(op("project_clone", { checkout: CHECKOUT })));
  h.queue.inspect!.push(inspected([{ path: CHECKOUT, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"], worktreeRoot: CHECKOUT }]));
  await h.session.clone();
  expect(inspectArgs(h).at(-1)).toMatchObject({ path: CHECKOUT, storage: "repo" });
  expect(h.session.state.phase).toMatchObject({ kind: "setup", cloned: true });
  expect(h.session.state.storage ?? "repo").toBe("repo");
});

test("an incomplete search of the download is shown, never added on its own", async () => {
  const h = harness();
  await cloned(h, [group({ belowTruncated: true })]);
  expect(h.session.state.phase).toMatchObject({ kind: "candidates" });
  expect(h.session.state.group?.belowTruncated).toBe(true);
  expect(h.api.selectOnboardingProject).not.toHaveBeenCalled();
});

test("a check that fails after the download names the checkout under the URL; Retry checks it again without cloning", async () => {
  const h = harness();
  await cloned(h, ok(op("project_inspect", { state: "failed", error: { code: "project_unreadable", message: "The project folder cannot be read." } })));
  expect(h.session.state.phase).toMatchObject({ kind: "choose" });
  expect(h.session.state.error).toMatchObject({ code: "project_unreadable", checkout: CHECKOUT, source: "url", message: "The project folder cannot be read." });
  expect(projectNoticeSlot(h.session.state)).toBe("url");
  h.queue.inspect!.push(inspected([group()]));
  h.queue.select!.push(ok(op("project_select", { project: { root: `${CHECKOUT}/apps/b2e`, worktreeRoot: CHECKOUT, roots: roots([true, true, true]) } })));
  await h.session.retry();
  expect(inspectArgs(h).at(-1)).toMatchObject({ path: CHECKOUT, url: URL });
  expect(h.api.cloneOnboardingProject).toHaveBeenCalledOnce();
  expect(h.session.state.phase).toMatchObject({ kind: "ready" });
});

test("a download whose only project is broken shows the folder's config error; Retry checks the checkout again", async () => {
  const h = harness();
  h.queue.select!.push(ok(op("project_select", { state: "failed", error: { code: "config_invalid", message: "The project settings cannot be read." } })));
  await cloned(h, [{ path: CHECKOUT, changes: [] }]);
  expect(h.session.state.phase).toMatchObject({ kind: "choose" });
  expect(h.session.state.error).toMatchObject({ code: "config_invalid", source: "folder" });
  expect(projectNoticeSlot(h.session.state)).toBe("card");
  h.queue.inspect!.push(inspected([{ path: CHECKOUT, changes: [] }]));
  h.queue.select!.push(refused("busy"));
  await h.session.retry();
  expect(inspectArgs(h).at(-1)).toMatchObject({ path: CHECKOUT, url: URL });
  expect(h.api.cloneOnboardingProject).toHaveBeenCalledOnce();
});

test("three projects: the second fails to save, and Retry sends the same list so main adds only what is missing", async () => {
  const h = harness();
  const failed = op("project_select", { state: "failed", error: { code: "project_save_failed", message: "m", failedRoot: `${CHECKOUT}/apps/b2m` } });
  h.queue.select!.push(ok(failed));
  await cloned(h, [group()]);
  expect(h.session.state.error).toMatchObject({ code: "project_save_failed", path: `${CHECKOUT}/apps/b2m` });
  expect(h.session.state.group?.roots?.map(root => root.registered)).toEqual([true, false, false]);
  h.queue.select!.push(ok(op("project_select", { project: { root: `${CHECKOUT}/apps/b2e`, worktreeRoot: CHECKOUT, roots: roots([true, true, true]) } })));
  await h.session.retry();
  const sent = h.api.selectOnboardingProject.mock.calls.map(([request]) => (request as { roots?: string[] }).roots);
  expect(sent).toEqual([roots([]).map(root => root.path), roots([]).map(root => root.path)]);
  expect(h.session.state.phase).toMatchObject({ kind: "ready" });
  expect(h.api.cloneOnboardingProject).toHaveBeenCalledOnce();
});

test("a cancel after the checkout is published does not undo it: the check continues and writes nothing for a setup", async () => {
  const h = harness();
  await planned(h);
  const running = op("project_clone", { state: "running" });
  h.queue.clone!.push(ok(running));
  const cloning = h.session.clone();
  await flush();
  // Main refuses: the clone is already in its final place.
  h.queue.cancel!.push(ok(running));
  await h.session.cancelClone();
  expect(cloneDialog(h.session.state)).toMatchObject({ stage: "cloning", cancelling: false });
  h.queue.inspect!.push(inspected([{ path: CHECKOUT, changes: [".doan/config.json"] }]));
  h.emit([{ ...running, state: "succeeded", checkout: CHECKOUT } as WindowOperation]);
  await cloning;
  expect(h.session.state.phase).toMatchObject({ kind: "setup", path: CHECKOUT, cloned: true });
  expect(h.api.selectOnboardingProject).not.toHaveBeenCalled();
});

test("Use a copy on this Mac from the dialog: a copy of another repository closes the dialog and is told under the URL", async () => {
  const h = harness();
  await planned(h);
  h.api.chooseOnboardingFolder.mockResolvedValueOnce("/Users/ada/code/platform-old");
  h.queue.inspect!.push(refused("remote_mismatch"));
  await h.session.chooseExisting();
  expect(inspectArgs(h).at(-1)).toMatchObject({ path: "/Users/ada/code/platform-old", url: URL });
  expect(h.session.state.error).toMatchObject({ code: "remote_mismatch", path: "/Users/ada/code/platform-old" });
  expect(cloneDialog(h.session.state)).toBeNull();
  expect(projectNoticeSlot(h.session.state)).toBe("url");
});

test("a destination problem stays in the dialog; a failed download closes it and is told under the URL", async () => {
  const h = harness();
  await planned(h);
  h.api.chooseOnboardingFolder.mockResolvedValueOnce("/Users/ada/elsewhere");
  h.queue.inspect!.push(refused("destination_exists"));
  await h.session.changeDestination();
  expect(cloneDialog(h.session.state)).toMatchObject({ stage: "confirm" });
  expect(projectNoticeSlot(h.session.state)).toBe("dialog");
  h.api.chooseOnboardingFolder.mockResolvedValueOnce("/Users/ada/code");
  h.queue.inspect!.push(inspected([], "/Users/ada/code/platform"));
  await h.session.changeDestination();
  h.queue.clone!.push(ok(op("project_clone", { state: "failed", error: { code: "clone_failed", message: "The clone did not finish." } })));
  await h.session.clone();
  expect(h.session.state.error).toMatchObject({ code: "clone_failed" });
  expect(cloneDialog(h.session.state)).toBeNull();
  expect(projectNoticeSlot(h.session.state)).toBe("url");
});

test("Windows: the default clone destination and a picked parent are joined with a backslash", async () => {
  vi.stubGlobal("window", { doan: { platform: "win32" } });
  try {
    const h = harness("onboarding", [], [], "C:\\Users\\ox501");
    h.session.setUrl(URL);
    h.queue.inspect!.push(inspected([]), inspected([], "C:\\Users\\ox501\\platform"));
    await h.session.findRepository();
    expect(inspectArgs(h)[1]).toMatchObject({ url: URL, destination: "C:\\Users\\ox501\\platform" });
    h.api.chooseOnboardingFolder.mockResolvedValueOnce("D:\\work\\");
    h.queue.inspect!.push(inspected([], "D:\\work\\platform"));
    await h.session.changeDestination();
    expect(inspectArgs(h).at(-1)).toMatchObject({ url: URL, destination: "D:\\work\\platform" });
  } finally { vi.unstubAllGlobals(); }
});
