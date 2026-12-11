import { findOnPath, initArgs } from "./onboarding/states";
import { spawn } from "node:child_process";
import { accessSync, constants as fsConstants, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { CLI_TIMEOUT_MS, folderState, type CliRun, type FolderState } from "./folderState";
import { launchEnv } from "./launchEnv";
import { win32 } from "node:path";
import { cliFileName, envPath, PLATFORM, spawnOptions, withPath, type Platform } from "./platform";

// The CLI uses this app instance's actual userData for source validation, including isolated launches.
let appRuntimePath: string | undefined;
export function setCliRuntimePath(path: string): void { appRuntimePath = path; }

export type LsTarget = ({ repo: string } | { cwd: string }) & { below?: true };

// `code` is the errno code of the failed check: only ENOENT and ENOTDIR say the folder is gone (autoFolders.ts).
export type FolderView = FolderState | { kind: "notFound"; code?: string };

// A packaged app never falls back to PATH: another doan version there could
// break the init/ls contract the app depends on.
export function cliCommand(env: NodeJS.ProcessEnv = process.env, packaged = false, resourcesPath = "", platform: Platform = PLATFORM): string {
  if (env.DOAN_CLI) return env.DOAN_CLI;
  if (!packaged) return "doan";
  return platform === "win32" ? win32.join(resourcesPath, "bin", cliFileName(platform)) : `${resourcesPath.replace(/\/+$/, "")}/bin/doan`;
}

// `--repo` never walks up, so a saved folder is read as itself. `{cwd}` is for a
// folder the human just picked: the CLI walks up and reports the repo `root`.
export async function runLs(cli: string, target: LsTarget, timeoutMs = CLI_TIMEOUT_MS): Promise<CliRun> {
  const args = "repo" in target ? ["ls", "--json", "--repo", target.repo] : ["ls", "--json"];
  const cwd = "cwd" in target ? target.cwd : undefined;
  if (target.below) {
    const run = await runCli(cli, [...args, "--below"], cwd, timeoutMs);
    if (run.exitCode !== 2) return run;
    const state = folderState(run);
    if (state.kind !== "cliError" || state.code !== "usage_error") return run;
  }
  return runCli(cli, args, cwd, timeoutMs);
}

// The CLI's git (git init for Keep out of Git) is found as clone finds it: the login shell's PATH and DEVELOPER_DIR. An
// unread login shell gives an empty PATH, so the CLI answers git_missing (PRODUCT §3 'Launch environment').
export interface CliEnv { PATH?: string; DEVELOPER_DIR?: string }
export function cliEnv(loginPath: string | null, inherited: NodeJS.ProcessEnv): CliEnv {
  return { PATH: loginPath ?? "", ...(inherited.DEVELOPER_DIR ? { DEVELOPER_DIR: inherited.DEVELOPER_DIR } : {}) };
}

// gitInit: the screen showed the repository this setup creates (initArgs). env: CliEnv, for a run that may create it.
export function runInit(cli: string, folder: string, tokenCss: string | null, storage: "local" | null = null, options: { source?: { path: string; remote: string; existing: boolean }; gitInit?: boolean; env?: CliEnv; timeoutMs?: number } = {}): Promise<CliRun> {
  const args = initArgs(folder, tokenCss, storage, options.gitInit);
  if (options.source) {
    args.push("--source-folder", options.source.path, "--source-remote", options.source.remote);
    if (!options.source.existing) args.push("--storage", "repo");
    if (options.gitInit && !args.includes("--git-init")) args.push("--git-init");
  }
  return runCli(cli, args, undefined, options.timeoutMs ?? CLI_TIMEOUT_MS, options.env);
}

// Paths in `args` are absolute or virtual source paths (`.doan/source/…`, `.doan/sources/<name>/…`); the app spells
// nothing relative to another folder, so the CLI's root-relative rule never misreads one.
export function runConfig(cli: string, root: string, args: readonly string[], env: CliEnv = {}, timeoutMs = CLI_TIMEOUT_MS): Promise<CliRun> {
  return runCli(cli, ["config", "--json", "--repo", root, ...args], undefined, timeoutMs, env);
}

// The id goes after `--` so a value like `--repo` stays positional. `spawn` throws synchronously on argv it cannot pass
// (an id with NUL), so that is a CLI that could not start, not a rejected call.
export function runDesignSkill(cli: string, id?: string, timeoutMs = CLI_TIMEOUT_MS): Promise<CliRun> {
  return runCli(cli, id === undefined ? ["design-skill", "--json"] : ["design-skill", "--json", "--", id], undefined, timeoutMs)
    .catch((error: unknown) => ({ exitCode: null, timedOut: false, spawnError: error instanceof Error ? error.message : String(error), stdout: "", stderr: "" }));
}

// `doan export` reads every asset and may write up to 50 MiB, well past the 10 s of the other calls; 120 s leaves room
// for slow machines and disks.
export const EXPORT_TIMEOUT_MS = 120_000;

// Neither `path` (a listed `.doan/...` row) nor `output` (absolute) can read as an option; nor can `frame`, in the
// flag's own argument. `--force`: the save panel already asked before replacing a file.
export function runExport(cli: string, root: string, path: string, output: string, options: { frame?: string; timeoutMs?: number } = {}): Promise<CliRun> {
  const frame = options.frame === undefined ? [] : [`--frame=${options.frame}`, "--prototype"];
  return runCli(cli, ["export", path, ...frame, "-o", output, "--force", "--repo", root, "--json"], undefined, options.timeoutMs ?? EXPORT_TIMEOUT_MS)
    .catch((error: unknown) => ({ exitCode: null, timedOut: false, spawnError: error instanceof Error ? error.message : String(error), stdout: "", stderr: "" }));
}

// Checked before running, because a missing folder must show as "folder not
// found" rather than as the CLI's `repo_not_found` ("not initialized").
export async function readFolder(cli: string, path: string, timeoutMs = CLI_TIMEOUT_MS): Promise<FolderView> {
  try {
    if (!(await stat(path)).isDirectory()) return { kind: "notFound", code: "ENOTDIR" };
  } catch (error) {
    const code: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "code") : undefined;
    return typeof code === "string" ? { kind: "notFound", code } : { kind: "notFound" };
  }
  return folderState(await runLs(cli, { repo: path }, timeoutMs));
}

function executable(path: string): boolean {
  try { accessSync(path, fsConstants.X_OK); return statSync(path).isFile(); } catch { return false; }
}

// Not `execFile` (1 MiB maxBuffer); stdin ignored so the CLI never waits; the launchd env drops terminal session IDs.
// spawn searches the child's PATH, so with git init's login PATH a bare `doan` is first resolved on the app's own.
function runCli(cli: string, args: string[], cwd: string | undefined, timeoutMs: number, git: CliEnv = {}): Promise<CliRun> {
  return new Promise((resolve) => {
    const own = envPath(process.env) ?? "";
    const base = { ...launchEnv(process.env), ...(appRuntimePath ? { DOAN_RUNTIME: appRuntimePath } : {}) };
    const env = { ...(own ? withPath(base, own) : base), ...git };
    const bare = PLATFORM === "win32" ? !/[\\/]/.test(cli) : !cli.includes("/");
    const command = git.PATH !== undefined && bare ? findOnPath(own, cli, executable, PLATFORM, process.env.PATHEXT) ?? cli : cli;
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], ...spawnOptions(PLATFORM, false) });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let settled = false;
    const finish = (run: Omit<CliRun, "stdout" | "stderr">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...run, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() });
    };
    // Resolve at the timeout instead of waiting for `close`: a child the CLI
    // started could keep the pipes open long after the CLI itself is killed.
    const kill = (run: Omit<CliRun, "stdout" | "stderr">) => {
      child.kill("SIGKILL");
      child.stdout.destroy();
      child.stderr.destroy();
      finish(run);
    };
    const timer = setTimeout(() => kill({ exitCode: null, timedOut: true }), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => finish({ exitCode: null, timedOut: false, spawnError: error.message }));
    child.on("close", (exitCode) => finish({ exitCode, timedOut: false }));
  });
}
