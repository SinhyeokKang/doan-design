import { relInside } from "./serve/path";
import { readSourceRepositories } from "./onboarding/gitConfig";
import type { SourceCandidates } from "./onboarding/repository";
import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join, win32 } from "node:path";
import { PLATFORM } from "./platform";
import { validateEnvelope } from "../formats/validate";
import type { CliEnv } from "./cli";
import type { CliRun } from "./folderState";
import { sourcePrefix, type LinkedSource } from "./source";
import { storageFacts, type StorageFacts } from "./storage";

// Config parsing and writes stay in Go (ARCHITECTURE §7 'Config bridge').

// thumbnail: the project image (`doan config --thumbnail`), a file anywhere the person picks.
export type ConfigKind = "tokenCss" | "serve" | "source" | "thumbnail";
// A shared path's dialog that picks only files or only folders; none picks either in one dialog.
export type ServePick = "file" | "folder";
// A configured source as the config names it: `name` only in v3.
export interface ConfiguredSource { name?: string; remote: string }
// storage/storageReason: where the worktree's Doan files are kept, absent from an older doan. repositoryCreated: this
// write created the project's Git repository (`written` names .git/). sources: the config's sources after the call,
// absent when none. guidance: the CLI's note after a write moved the first source to `.doan/sources/<name>/`.
export type ConfigReply =
  | ({ kind: "config"; root: string; tokenCss: string | null; serve: string[]; changed: boolean; repositoryCreated?: true; sources?: ConfiguredSource[]; guidance?: string } & StorageFacts)
  | { kind: "error"; message: string }
  | { kind: "unavailable" };
// A project image write (`--thumbnail`, `--thumbnail-clear`): path is the file the CLI wrote or removed, in the main
// checkout when the root is another worktree. An error keeps the CLI's code, so the page can say why an image was refused.
export type ProjectImageWriteReply =
  | ({ kind: "thumbnail"; root: string; path: string; cleared: boolean } & StorageFacts)
  | { kind: "error"; message: string; code?: string }
  | { kind: "unavailable" };
export type ConfigChoice = ({ kind: "selected"; choiceId: string; path: string } & Partial<SourceCandidates>) | { kind: "cancelled" } | { kind: "unavailable" };

export interface ConfigBridgeDeps {
  // `doan config --json --repo <root> ...args`; env only for a run that may create the repository (`--git-init`).
  run(root: string, args: string[], env?: CliEnv): Promise<CliRun>;
  // The environment the CLI's git is found with (cli.ts CliEnv); it reads the login shell, which can take seconds.
  gitEnv?(): Promise<CliEnv>;
  // The root's mapped sources, for turning a pick inside one into its virtual path.
  sources?(root: string): readonly LinkedSource[];
  // The epoch of a stored, set-up root; null for anything else.
  epoch(root: string): number | null;
  // A sheet on the main window; null when cancelled.
  pick(root: string, kind: ConfigKind, serve?: ServePick): Promise<string | null>;
  // A mode write succeeded for root: it applies to every worktree of the project, so main reads them all again. Also
  // after a failed repository creation, which may have left a .git/ that makes the folder read as inside Git.
  storageWritten?(root: string): void;
  // A project image write through root succeeded: its thumbnail root is read again.
  thumbnailWritten?(root: string): void;
}

// The project image picker: image files only; no default folder, since the image usually lives outside the project.
// Only options Windows' dialog honours too (PRODUCT 'Panels').
export const THUMBNAIL_DIALOG = {
  title: "Choose Project Image",
  buttonLabel: "Choose",
  properties: ["openFile"] as ["openFile"],
  filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
};

// A path the page got from a dropped file (preload droppedPath). A dropped file may lie outside every project, so only
// its form is checked here: an absolute path to a regular file now. The CLI decides whether the image is accepted.
export function droppedImagePath(value: unknown): value is string {
  if (typeof value !== "string" || value.includes("\0") || !isAbsolute(value)) return false;
  try { return statSync(value).isFile(); } catch { return false; }
}

interface Choice { root: string; kind: ConfigKind; path: string; epoch: number }

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => key in value);
}

function isConfigResult(value: unknown): value is { serve: string[]; changed: boolean; tokenCss?: string; sources?: ConfiguredSource[]; guidance?: string } {
  if (typeof value !== "object" || value === null) return false;
  const serve: unknown = Reflect.get(value, "serve");
  const tokenCss: unknown = Reflect.get(value, "tokenCss");
  const sources: unknown = Reflect.get(value, "sources");
  const guidance: unknown = Reflect.get(value, "guidance");
  const configured = (source: unknown) => typeof source === "object" && source !== null && typeof Reflect.get(source, "remote") === "string" &&
    (!("name" in source) || typeof Reflect.get(source, "name") === "string");
  return Array.isArray(serve) && serve.every(path => typeof path === "string") &&
    typeof Reflect.get(value, "changed") === "boolean" && (tokenCss === undefined || typeof tokenCss === "string") &&
    (sources === undefined || (Array.isArray(sources) && sources.every(configured))) && (guidance === undefined || typeof guidance === "string");
}

const UNEXPECTED = "doan config returned an unexpected result.";
// The CLI's sentences are written for agents; the page says what changed and names a .git a failed creation left.
const REPOSITORY_FAILURES: Record<string, (root: string) => string> = {
  git_missing: () => "Git isn’t installed, so Doan can’t create a repository here. Install the Command Line Tools with xcode-select --install, then choose Keep out of Git again.",
  git_init_failed: () => "Couldn’t create a Git repository here, so nothing changed.",
  cleanup_failed: root => `Couldn’t switch to Keep out of Git, and Doan couldn’t remove the Git repository it created at ${PLATFORM === "win32" ? win32.join(root, ".git") : `${root}/.git`}. Remove it or keep it, then try again.`,
};

// The CLI's own words for a target that is gone and for a link that changed meanwhile.
const GONE: ConfigReply = { kind: "error", message: "No configured source has that name or repository" };
const CHANGED: ConfigReply = { kind: "error", message: "Source link changed before publication; retry with the current link" };

// `owner/repo`, as --source-remote takes it, from a config remote or a page's choice in any letter case.
function repositoryOf(remote: string): string {
  return remote.toLowerCase().replace(/^github\.com\//, "");
}

// A row of the last read still in the fresh read with the same name and repository, or the answer that it is gone: a
// name another repository took meanwhile must not be the one written.
function pinned(row: ConfiguredSource, fresh: readonly ConfiguredSource[]): ConfigReply | undefined {
  return fresh.some(source => source.name === row.name && source.remote === row.remote) ? undefined : GONE;
}

// The CLI's own message is what the human reads; nextSteps are for agents.
export function configReply(root: string, run: CliRun): ConfigReply {
  const error = (message: string): ConfigReply => ({ kind: "error", message });
  if (run.spawnError !== undefined) return error(`Couldn’t run doan: ${run.spawnError}`);
  if (run.timedOut) return error("doan config timed out after 10 s.");
  let value: unknown;
  try { value = JSON.parse(run.stdout); } catch { return error(run.stderr.split(/\r?\n/, 1)[0] || UNEXPECTED); }
  if (!validateEnvelope(value)) return error(UNEXPECTED);
  const envelope = value as { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };
  if (!envelope.ok) return error(REPOSITORY_FAILURES[envelope.error.code]?.(root) ?? envelope.error.message);
  if (run.exitCode !== 0 || !isConfigResult(envelope.result)) return error(UNEXPECTED);
  const { serve, changed, tokenCss, sources, guidance } = envelope.result;
  const written: unknown = Reflect.get(envelope.result, "written");
  const created = Array.isArray(written) && written.includes(".git/");
  return { kind: "config", root, tokenCss: tokenCss ?? null, serve, changed, ...(created ? { repositoryCreated: true as const } : {}),
    ...(sources ? { sources: sources.map(({ name, remote }) => ({ ...(name === undefined ? {} : { name }), remote })) } : {}),
    ...(guidance === undefined ? {} : { guidance }), ...storageFacts(envelope.result) };
}

// The reply to `--thumbnail`/`--thumbnail-clear`: `result.thumbnail` is the file's absolute path, `result.cleared` whether
// it was removed.
export function thumbnailReply(root: string, run: CliRun): ProjectImageWriteReply {
  // A run that did not answer with JSON fails in the words every config call uses.
  const failed = (): ProjectImageWriteReply => {
    const reply = configReply(root, run);
    return reply.kind === "error" ? reply : { kind: "error", message: UNEXPECTED };
  };
  if (run.spawnError !== undefined || run.timedOut) return failed();
  let value: unknown;
  try { value = JSON.parse(run.stdout); } catch { return failed(); }
  if (!validateEnvelope(value)) return { kind: "error", message: UNEXPECTED };
  const envelope = value as { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };
  if (!envelope.ok) return { kind: "error", message: envelope.error.message, code: envelope.error.code };
  const result: unknown = envelope.result;
  const path: unknown = typeof result === "object" && result !== null ? Reflect.get(result, "thumbnail") : undefined;
  const cleared: unknown = typeof result === "object" && result !== null ? Reflect.get(result, "cleared") : undefined;
  if (run.exitCode !== 0 || typeof path !== "string" || typeof cleared !== "boolean") return { kind: "error", message: UNEXPECTED };
  return { kind: "thumbnail", root, path, cleared, ...storageFacts(result as object) };
}

// A storage write made outside Project Settings (a clone's Keep out of Git), told apart by the CLI's code: a run that
// did not answer with an envelope is internal_error, as the CLI's own unexpected failures are.
export function storageWrite(run: CliRun): { ok: true } | { ok: false; code: string } {
  let value: unknown;
  try { value = JSON.parse(run.stdout); } catch { return { ok: false, code: "internal_error" }; }
  if (run.spawnError !== undefined || run.timedOut || !validateEnvelope(value)) return { ok: false, code: "internal_error" };
  const envelope = value as { ok: true } | { ok: false; error: { code: string } };
  if (!envelope.ok) return { ok: false, code: envelope.error.code };
  return run.exitCode === 0 ? { ok: true } : { ok: false, code: "internal_error" };
}

export function createConfigBridge(deps: ConfigBridgeDeps) {
  const choices = new Map<string, Choice>();
  // The serve list of each root's last good result: Remove takes only these.
  // A read that runs or fails keeps the previous one.
  const lastServe = new Map<string, string[]>();
  // The sources of each root's last good result: a relink or removal may name only these.
  const lastSources = new Map<string, ConfiguredSource[]>();
  // Calls for one root run one at a time, so a write is decided after the ones before it answered (the CLI's own locks:
  // ARCHITECTURE §12 `doan config` and 'Linked source').
  const queues = new Map<string, Promise<unknown>>();
  // Bumped by clear(): reads, picker sheets and queued calls of an older session (a closed dialog or a replaced renderer)
  // must not touch the next one's choices or serve lists, nor answer it.
  let session = 0;

  const root = (value: Record<string, unknown>): string | null =>
    typeof value.root === "string" && deps.epoch(value.root) !== null ? value.root : null;

  // `ran` sees the reply of a run that happened, before an ended session discards it. A function for args is decided in
  // the queue from a fresh read: an answer instead of args is returned without a write.
  const call = (target: string, args: string[] | ((fresh: ConfiguredSource[]) => string[] | ConfigReply), ran?: (reply: ConfigReply) => void): Promise<ConfigReply> => {
    const epoch = deps.epoch(target);
    const generation = session;
    const current = () => generation === session && deps.epoch(target) === epoch;
    const keep = (reply: ConfigReply) => {
      if (reply.kind === "config" && current()) { lastServe.set(target, reply.serve); lastSources.set(target, reply.sources ?? []); }
    };
    const next = (queues.get(target) ?? Promise.resolve()).then(async (): Promise<ConfigReply> => {
      // Read before the check below: the project may be removed or re-rooted while the login shell is read, and such a
      // project must get no repository.
      const env = Array.isArray(args) && args.includes("--git-init") ? await deps.gitEnv?.() : undefined;
      // The project may have been removed and re-added, or the dialog closed,
      // while this call waited behind a slower one.
      if (!current()) return { kind: "unavailable" };
      let planned: string[];
      if (Array.isArray(args)) planned = args;
      else {
        const fresh = configReply(target, await deps.run(target, []));
        keep(fresh);
        if (!current()) return { kind: "unavailable" };
        if (fresh.kind !== "config") return fresh;
        const plan = args(fresh.sources ?? []);
        if (!Array.isArray(plan)) return plan;
        planned = plan;
      }
      const reply = configReply(target, await (env === undefined ? deps.run(target, planned) : deps.run(target, planned, env)));
      ran?.(reply);
      if (generation !== session) return { kind: "unavailable" };
      keep(reply);
      return reply;
    });
    queues.set(target, next.catch(() => undefined));
    return next;
  };

  // A project image write, in the same per-root queue as every other call. The image is read again after a write that
  // happened, even when the session ended meanwhile.
  const imageCall = (target: string, args: string[]): Promise<ProjectImageWriteReply> => {
    const epoch = deps.epoch(target);
    const generation = session;
    const next = (queues.get(target) ?? Promise.resolve()).then(async (): Promise<ProjectImageWriteReply> => {
      if (generation !== session || deps.epoch(target) !== epoch) return { kind: "unavailable" };
      const reply = thumbnailReply(target, await deps.run(target, args));
      if (reply.kind === "thumbnail") deps.thumbnailWritten?.(target);
      return generation === session ? reply : { kind: "unavailable" };
    });
    queues.set(target, next.catch(() => undefined));
    return next;
  };

  const sourceWrite = (target: string, args: Parameters<typeof call>[1]) => call(target, args, reply => {
    if (reply.kind === "config") deps.storageWritten?.(target);
  });

  // A source write: root, op and choiceId, plus any of `optional`.
  const sourceRequest = (value: object, optional: string[]): string | null => {
    const extra = Object.keys(value).filter(key => key !== "root" && key !== "op" && key !== "choiceId");
    return exact(value, ["root", "op", "choiceId", ...extra]) && extra.every(key => optional.includes(key)) ? root(value as Record<string, unknown>) : null;
  };

  const take = (target: string, kind: ConfigKind, id: unknown): Choice | null => {
    const choice = typeof id === "string" ? choices.get(id) : undefined;
    if (!choice || choice.root !== target || choice.kind !== kind || choice.epoch !== deps.epoch(target)) return null;
    choices.delete(id as string);
    return choice;
  };

  return {
    read(value: unknown): Promise<ConfigReply> {
      const target = exact(value, ["root"]) ? root(value) : null;
      return target === null ? Promise.resolve({ kind: "unavailable" }) : call(target, []);
    },

    async choose(value: unknown): Promise<ConfigChoice> {
      const picks = exact(value, ["root", "kind", "pick"]);
      if (!(picks || exact(value, ["root", "kind"])) || (value.kind !== "tokenCss" && value.kind !== "serve" && value.kind !== "source" && value.kind !== "thumbnail")) return { kind: "unavailable" };
      if (picks && (value.kind !== "serve" || (value.pick !== "file" && value.pick !== "folder"))) return { kind: "unavailable" };
      const target = root(value);
      const kind: ConfigKind = value.kind;
      const serve: ServePick | undefined = picks ? value.pick as ServePick : undefined;
      const epoch = target === null ? null : deps.epoch(target);
      if (target === null || epoch === null) return { kind: "unavailable" };
      const generation = session;
      const path = await (serve === undefined ? deps.pick(target, kind) : deps.pick(target, kind, serve));
      // The project may have been removed or re-rooted, or the dialog closed,
      // while the sheet was up.
      if (deps.epoch(target) !== epoch || generation !== session) return { kind: "unavailable" };
      if (path === null) return { kind: "cancelled" };
      const choiceId = randomUUID();
      choices.set(choiceId, { root: target, kind, path, epoch });
      return { kind: "selected", choiceId, path, ...(kind === "source" ? readSourceRepositories(path) : {}) };
    },

    write(value: unknown): Promise<ConfigReply | ProjectImageWriteReply> {
      const unavailable = Promise.resolve<ConfigReply>({ kind: "unavailable" });
      if (typeof value !== "object" || value === null || !("op" in value)) return unavailable;
      const op = value.op;
      if (op === "setTokenCss" || op === "addServe") {
        const target = exact(value, ["root", "op", "choiceId"]) ? root(value) : null;
        const choice = target === null ? null : take(target, op === "setTokenCss" ? "tokenCss" : "serve", (value as Record<string, unknown>).choiceId);
        if (target === null || choice === null) return unavailable;
        const sources = deps.sources?.(target) ?? [];
        let chosenPath = choice.path;
        if (sources.length) { try { chosenPath = realpathSync.native(choice.path); } catch { /* keep raw path */ } }
        const inside = sources.flatMap(source => { const rel = relInside(source.path, chosenPath); return rel ? [sourcePrefix(source) + rel] : []; })[0];
        return call(target, [op === "setTokenCss" ? "--token-css" : "--add-serve", inside ?? choice.path]);
      }
      if (op === "addSource") {
        const target = sourceRequest(value, ["remote", "name"]);
        const remote: unknown = Reflect.get(value, "remote"), name: unknown = Reflect.get(value, "name");
        if (target === null || (remote !== undefined && typeof remote !== "string") || (name !== undefined && typeof name !== "string")) return unavailable;
        const choice = take(target, "source", Reflect.get(value, "choiceId"));
        if (!choice) return unavailable;
        return sourceWrite(target, ["--add-source", choice.path, ...(remote === undefined ? [] : ["--source-remote", remote]), ...(name === undefined ? [] : ["--source-name", name])]);
      }
      if (op === "setSource") {
        // With no source in the last read, remote is the folder's repository for a first link. Otherwise the relink
        // targets a row of the last read, by name, by remote or as the only one, and the CLI gets that row's remote.
        const target = sourceRequest(value, ["remote"]) ?? sourceRequest(value, ["name"]);
        const remote: unknown = Reflect.get(value, "remote"), name: unknown = Reflect.get(value, "name");
        if (target === null || (remote !== undefined && typeof remote !== "string") || (name !== undefined && typeof name !== "string")) return unavailable;
        const rows = lastSources.get(target) ?? [];
        if (name !== undefined && !rows.some(source => source.name === name)) return unavailable;
        const choice = take(target, "source", Reflect.get(value, "choiceId"));
        if (!choice) return unavailable;
        return sourceWrite(target, fresh => {
          if (!rows.length) return fresh.length ? CHANGED : ["--source-folder", choice.path, ...(remote === undefined ? [] : ["--source-remote", remote])];
          const row = name !== undefined ? rows.find(source => source.name === name)
            : remote !== undefined ? rows.find(source => repositoryOf(source.remote) === repositoryOf(remote)) : rows.length === 1 ? rows[0] : undefined;
          if (!row) return remote !== undefined ? { kind: "error", message: "--source-remote must match a configured repository" } : { kind: "error", message: "Choose the source with --source-name <name> or --source-remote <owner/repo>" };
          return pinned(row, fresh) ?? ["--source-folder", choice.path, "--source-remote", repositoryOf(row.remote)];
        });
      }
      if (op === "removeSource") {
        const target = exact(value, ["root", "op", "source"]) ? root(value) : null;
        const source: unknown = Reflect.get(value, "source");
        // The identifier is a row's `name ?? remote` from the last read; the CLI gets that row's remote.
        const row = target === null ? undefined : lastSources.get(target)?.find(item => (item.name ?? item.remote) === source);
        if (target === null || !row) return unavailable;
        return sourceWrite(target, fresh => pinned(row, fresh) ?? ["--remove-source", row.remote]);
      }
      if (op === "setStorage") {
        // gitInit: Project Settings' confirmation to create the repository, only ever true and only with local.
        const gitInit = exact(value, ["root", "op", "storage", "gitInit"]);
        const target = exact(value, ["root", "op", "storage"]) || gitInit ? root(value) : null;
        const storage = (value as Record<string, unknown>).storage;
        if (target === null || (storage !== "repo" && storage !== "local")) return unavailable;
        if (gitInit && (storage !== "local" || (value as Record<string, unknown>).gitInit !== true)) return unavailable;
        return call(target, ["--storage", storage, ...(gitInit ? ["--git-init"] : [])], reply => {
          if (reply.kind === "config" || (gitInit && reply.kind === "error")) deps.storageWritten?.(target);
        });
      }
      if (op === "setThumbnail" || op === "clearThumbnail") {
        const byChoice = op === "setThumbnail" && exact(value, ["root", "op", "choiceId"]);
        const byPath = op === "setThumbnail" && exact(value, ["root", "op", "path"]);
        const target = byChoice || byPath || (op === "clearThumbnail" && exact(value, ["root", "op"])) ? root(value as Record<string, unknown>) : null;
        if (target === null) return unavailable;
        let args = ["--thumbnail-clear"];
        if (byChoice) {
          const choice = take(target, "thumbnail", Reflect.get(value, "choiceId"));
          if (!choice) return unavailable;
          args = ["--thumbnail", choice.path];
        } else if (byPath) {
          const path: unknown = Reflect.get(value, "path");
          if (!droppedImagePath(path)) return unavailable;
          args = ["--thumbnail", path];
        }
        return imageCall(target, args);
      }
      if (op === "clearTokenCss") {
        const target = exact(value, ["root", "op"]) ? root(value) : null;
        return target === null ? unavailable : call(target, ["--clear-token-css"]);
      }
      if (op === "removeServe") {
        const target = exact(value, ["root", "op", "path"]) ? root(value) : null;
        const path = (value as Record<string, unknown>).path;
        if (target === null || typeof path !== "string" || !lastServe.get(target)?.includes(path)) return unavailable;
        // Stored values are repo-relative; the CLI takes the absolute spelling.
        return call(target, ["--remove-serve", path.startsWith(".doan/source/") || path.startsWith(".doan/sources/") || isAbsolute(path) ? path : join(target, path)]);
      }
      return unavailable;
    },

    // A Project Settings page mounted or unmounted, or the main renderer was replaced:
    // the earlier session's choices and reads go with it.
    clear(): void {
      session++;
      choices.clear();
      lastServe.clear();
      lastSources.clear();
    },
  };
}

export type ConfigBridge = ReturnType<typeof createConfigBridge>;
