import { spawn as spawnChild } from "node:child_process";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { OwnedGroup } from "../conversation/process";
import { profileFencedCommand } from "./fence";
import { fenceMissing } from "./fenceGate";
import type { Platform } from "../platform";
import type { AuthProcess, Lease, Spawn } from "./manager";
import { PROVIDER_AUTH } from "./providers";
import { antigravityUsage, claudeUsage, codexUsage, copilotUsage, usageNotSupported } from "./usageParse";
import type { UsageReading } from "./usageTypes";
import type { Provider } from "./types";
import { spawnOptions } from "../platform";

export type UsageProvider = Provider;
// A provider may take tens of seconds to answer initialize under heavy load (POSTMORTEM 2026-11-01), so the start has
// its own bound and the read's limit starts at that answer.
export const USAGE_OPEN_MS = 60_000;
export const USAGE_READ_MS = 15_000;
const OUTPUT_LIMIT = 4 * 1024 * 1024;

export interface UsageReadOptions {
  // A provider process in its own group; resolves gone once the group is gone (manager.ts spawnAuthProcess).
  spawn: Spawn;
  // The outer fence for the Claude, Copilot and Antigravity reads; without it only Windows runs them (fenceGate.ts) and
  // macOS refuses them.
  fence?: { userData: string; exec?: string };
  // The platform whose fence rule applies, PLATFORM by default; tests that run providers unfenced on macOS pass win32.
  fenceRule?: Platform;
  now?: () => number; openMs?: number; readMs?: number;
}
// A failure in Doan's own words: never a reply body, a provider message or a credential.
class ReadFailure extends Error {}
class Stopped extends Error {}

export function parseUsage(provider: UsageProvider, response: unknown, readAt: number): UsageReading {
  if (provider === "grok") return { status: "unavailable", reason: "not_supported", readAt };
  return provider === "claude" ? claudeUsage(response, readAt) : provider === "codex" ? codexUsage(response, readAt)
    : provider === "copilot" ? copilotUsage(response, readAt) : antigravityUsage(response, readAt);
}

// One usage read in a process opened only for it (start, sign-in, popover, refresh). Never throws, and resolves only
// after the process group is gone, so the lease it runs under can be released right after.
export async function readUsage(provider: UsageProvider, lease: Pick<Lease, "command" | "env" | "profileDir"> & { organization?: string }, options: UsageReadOptions, signal?: AbortSignal): Promise<UsageReading> {
  const now = options.now ?? Date.now;
  try {
    if (signal?.aborted) throw new Stopped();
    // Grok's structured usage reports session tokens and costs, with no account allowance windows.
    if (provider === "grok") return { status: "unavailable", reason: "not_supported", readAt: now() };
    const response = provider === "claude" ? await claudeRead(lease, options, signal)
      : provider === "codex" ? await rpcRead(lease, options, signal, {
        args: [...PROVIDER_AUTH.codex.args, "app-server"], cwd: lease.profileDir, framed: false,
        open: ["initialize", { clientInfo: { name: "doan", version: "0.1.0" }, capabilities: { experimentalApi: true } }], initialized: true,
        read: ["account/rateLimits/read", undefined],
      })
      : provider === "copilot" ? await rpcRead(lease, options, signal, {
        // The SDK's server mode: the ACP mode answers account.getQuota with Method not found. It loads the profile's package
        // cache like every Copilot process, so it runs in the outer fence (fencedEverywhere).
        args: [...PROVIDER_AUTH.copilot.args, "--headless", "--no-auto-update", "--stdio"], cwd: lease.profileDir, framed: true, fenced: "copilot",
        open: ["connect", { supportedTaskKinds: ["agent", "client", "shell"] }], initialized: false,
        read: ["account.getQuota", {}],
      })
      : await antigravityRead(lease, options, signal);
    const reading = parseUsage(provider, response, now());
    if (provider === "antigravity" && reading.status === "unavailable" && reading.reason === "read_failed") console.error(`doan: antigravity usage read failed: the answer had an unexpected shape (${antigravityShape(response)})`);
    return reading;
  } catch (error) {
    if (!(error instanceof ReadFailure) && usageNotSupported(error)) return { status: "unavailable", reason: "not_supported", readAt: now() };
    if (!(error instanceof Stopped) && !signal?.aborted) console.error(`doan: ${provider} usage read failed: ${error instanceof ReadFailure ? error.message : "the read could not be completed"}`);
    return { status: "unavailable", reason: "read_failed", readAt: now() };
  }
}

async function antigravityRead(lease: Pick<Lease, "command" | "env" | "profileDir">, options: UsageReadOptions, signal: AbortSignal | undefined): Promise<unknown> {
  const args = ["-p", "/usage", "--output-format", "json"];
  if (fenceMissing(options.fence, options.fenceRule)) throw new ReadFailure("the fence could not be built");
  const launch = options.fence ? profileFencedCommand("antigravity", options.fence, lease.profileDir, lease.command, args) : { command: lease.command, args };
  if (!launch) throw new ReadFailure("the fence could not be built");
  const child = options.spawn(launch.command, launch.args, { cwd: lease.profileDir, env: lease.env });
  const stop = stopped(signal);
  let stdout = "", bytes = 0;
  let overflow!: () => void;
  const oversized = new Promise<never>((_resolve, reject) => { overflow = () => reject(new ReadFailure("the process wrote too much output")); });
  child.onOutput((text, stream) => {
    if (stream === "stderr") return;
    bytes += Buffer.byteLength(text);
    if (bytes > OUTPUT_LIMIT) { overflow(); return; }
    stdout += text;
  });
  try {
    // gone includes the output pipes: an exit can precede its final stdout chunk.
    const read = Promise.all([child.exit, child.gone]).then(([code]) => {
      // The code and the stdout size tell a crash, a refusal and a stray answer apart; agy's output is never logged.
      const size = bytes ? `stdout ${bytes} bytes` : "stdout empty";
      if (code !== 0) throw new ReadFailure(`the process exited unsuccessfully (exit code ${code ?? "none"}, ${size})`);
      if (!stdout.trim()) throw new ReadFailure("the answer was empty");
      try { return JSON.parse(stdout) as unknown; } catch { throw new ReadFailure(`the answer was not JSON (${bytes} bytes)`); }
    });
    return await within(Promise.race([read, stop.promise, oversized]), options.readMs ?? USAGE_READ_MS, "the usage command");
  } finally { stop.dispose(); child.stop(); await child.gone; }
}

// The structure of an answer antigravityUsage refused, in Doan's words: only token-shaped status and command names, counts
// and the names of bucket fields that are missing or of the wrong type, never a value the account or provider wrote.
// reset_time's shape: a string as its length and a mask (digit 9, letter a, separators kept), a number as its digit count.
function resetShape(value: unknown): string {
  if (value === undefined) return "absent";
  if (value === null) return "null";
  if (Array.isArray(value)) return `array ${value.length}`;
  if (typeof value === "string") return `string ${value.length} "${value.replace(/[^-:TZ.+ ]/gu, c => /\p{Nd}/u.test(c) ? "9" : /\p{L}/u.test(c) ? "a" : "?")}"`;
  if (typeof value === "number") return `number ${String(Math.abs(value)).replace(/\D/g, "").length} digits ${Number.isInteger(value) ? "integer" : "fraction"}`;
  if (typeof value === "object") return `object keys ${Object.keys(value).map(key => /^[A-Za-z_]{1,32}$/.test(key) ? key : "?").join(" ")}`;
  return typeof value;
}
function antigravityShape(response: unknown): string {
  const object = (value: unknown): Record<string, unknown> | null => typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const token = (value: unknown) => typeof value === "string" && /^[A-Za-z_]{1,32}$/.test(value) ? value : value === undefined ? "missing" : "other";
  const root = object(response);
  if (!root) return "not an object";
  const command = object(root.command), parts = [`status ${token(root.status)}`];
  if (!command) return [...parts, "command missing"].join(", ");
  parts.push(`command ${token(command.name)}`);
  const groups = object(command.data)?.groups;
  if (!Array.isArray(groups)) return [...parts, "groups missing"].join(", ");
  parts.push(`${groups.length} groups`);
  const wrong = new Set<string>(), resets = new Set<string>();
  for (const group of groups) {
    const buckets = object(group)?.buckets;
    if (typeof object(group)?.name !== "string") wrong.add("group name");
    if (!Array.isArray(buckets)) { wrong.add("group buckets"); continue; }
    for (const value of buckets) {
      const bucket = object(value) ?? {};
      if (typeof bucket.id !== "string") wrong.add("id");
      if (typeof bucket.window !== "string") wrong.add("window");
      if (typeof bucket.remaining_fraction !== "number") wrong.add("remaining_fraction");
      if (bucket.reset_time !== undefined && (typeof bucket.reset_time !== "string" || !Number.isFinite(Date.parse(bucket.reset_time)))) wrong.add("reset_time");
      if (resets.size < 8) resets.add(resetShape(bucket.reset_time));
    }
  }
  const fields = wrong.size ? `bucket fields wrong: ${[...wrong].join(", ")}` : "bucket fields well-typed";
  return [...parts, wrong.has("reset_time") ? `${fields}; reset_time shapes: ${[...resets].join(", ")}` : fields].join(", ");
}

// armed: the running deadline joins it, so a process exit can clear it.
function within<T>(work: Promise<T>, ms: number, what: string, armed?: Set<ReturnType<typeof setTimeout>>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([work, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new ReadFailure(`no answer to ${what} within ${ms} ms`)), ms); armed?.add(timer); })])
    .finally(() => { clearTimeout(timer); if (timer) armed?.delete(timer); });
}
function stopped(signal: AbortSignal | undefined): { promise: Promise<never>; dispose(): void } {
  let dispose = () => {};
  const promise = new Promise<never>((_resolve, reject) => {
    if (!signal) return;
    const stop = () => reject(new Stopped());
    if (signal.aborted) { stop(); return; }
    signal.addEventListener("abort", stop, { once: true });
    dispose = () => signal.removeEventListener("abort", stop);
  });
  promise.catch(() => {});
  return { promise, dispose: () => dispose() };
}

// The server's error answer; usageNotSupported reads its code and message, which never reach a log.
class RpcFailure extends Error { constructor(readonly code: unknown, message: string) { super(message); } }
// JSON-RPC over a provider's stdio: Codex's app-server (one message per line, no jsonrpc field) or Copilot's headless
// server (Content-Length frames, JSON-RPC 2.0). Server requests and notifications are not answered: neither read needs them.
class StdioRpc {
  private next = 1;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private buffer = Buffer.alloc(0);
  private broken: Error | null = null;
  constructor(private readonly child: AuthProcess, private readonly framed: boolean) {
    child.onOutput((text, stream) => { if (stream !== "stderr") this.receive(text); });
  }
  request(method: string, params: unknown): Promise<unknown> {
    if (this.broken) return Promise.reject(this.broken);
    const id = this.next++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.send({ id, method, params }); });
  }
  notify(method: string): void { this.send({ method }); }
  close(): void { this.fail(new ReadFailure("the read was closed")); }
  private send(message: Record<string, unknown>): void {
    if (!this.child.write) { this.fail(new ReadFailure("the process has no input")); return; }
    const text = JSON.stringify(this.framed ? { jsonrpc: "2.0", ...message } : message);
    this.child.write(this.framed ? `Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}` : `${text}\n`);
  }
  private receive(text: string): void {
    if (this.broken) return;
    this.buffer = Buffer.concat([this.buffer, Buffer.from(text, "utf8")]);
    if (this.buffer.length > OUTPUT_LIMIT) { this.fail(new ReadFailure("the process wrote too much output")); return; }
    for (;;) {
      let body: Buffer;
      if (this.framed) {
        const head = this.buffer.indexOf("\r\n\r\n");
        if (head < 0) return;
        const length = Number(/Content-Length: *(\d+)/i.exec(this.buffer.subarray(0, head).toString("latin1"))?.[1]);
        if (!Number.isSafeInteger(length)) { this.fail(new ReadFailure("the process broke the protocol")); return; }
        if (this.buffer.length < head + 4 + length) return;
        body = this.buffer.subarray(head + 4, head + 4 + length); this.buffer = this.buffer.subarray(head + 4 + length);
      } else {
        const end = this.buffer.indexOf(10);
        if (end < 0) return;
        body = this.buffer.subarray(0, end); this.buffer = this.buffer.subarray(end + 1);
        if (!body.toString("utf8").trim()) continue;
      }
      let message: unknown;
      // A parse error quotes its input.
      try { message = JSON.parse(body.toString("utf8")); } catch { this.fail(new ReadFailure("the process broke the protocol")); return; }
      if (typeof message !== "object" || message === null || "method" in message || !("id" in message)) continue;
      const reply = message as { id: unknown; result?: unknown; error?: unknown };
      const waiting = typeof reply.id === "number" ? this.pending.get(reply.id) : undefined;
      if (!waiting) continue;
      this.pending.delete(reply.id as number);
      if (reply.error !== undefined) {
        const error = typeof reply.error === "object" && reply.error !== null ? reply.error as { code?: unknown; message?: unknown } : {};
        waiting.reject(new RpcFailure(error.code, typeof error.message === "string" ? error.message : ""));
      } else waiting.resolve(reply.result);
    }
  }
  private fail(error: Error): void {
    if (this.broken) return;
    this.broken = error;
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
  }
}

// fenced: the provider whose outer fence the read runs in when a fence is set.
interface RpcPlan { args: string[]; cwd: string; framed: boolean; open: [string, unknown]; initialized: boolean; read: [string, unknown]; fenced?: Provider }
async function rpcRead(lease: Pick<Lease, "command" | "env" | "profileDir">, options: UsageReadOptions, signal: AbortSignal | undefined, plan: RpcPlan): Promise<unknown> {
  if (plan.fenced && fenceMissing(options.fence, options.fenceRule)) throw new ReadFailure("the fence could not be built");
  const launch = plan.fenced && options.fence ? profileFencedCommand(plan.fenced, options.fence, lease.profileDir, lease.command, plan.args) : { command: lease.command, args: plan.args };
  if (!launch) throw new ReadFailure("the fence could not be built");
  const child = options.spawn(launch.command, launch.args, { cwd: plan.cwd, env: lease.env, input: true });
  const rpc = new StdioRpc(child, plan.framed), stop = stopped(signal);
  // An answer written just before the exit can still be in the pipe: the exit ends the deadlines and starts group
  // cleanup, and the read fails only once the group and its pipes are gone (POSTMORTEM 2026-11-16).
  const armed = new Set<ReturnType<typeof setTimeout>>();
  let exited = false;
  void child.exit.then(() => { exited = true; for (const timer of armed) clearTimeout(timer); armed.clear(); child.stop(); });
  const limit = <T>(work: Promise<T>, ms: number, what: string) => exited ? work : within(work, ms, what, armed);
  const exchange = async () => {
    await limit(rpc.request(...plan.open), options.openMs ?? USAGE_OPEN_MS, plan.open[0]);
    if (plan.initialized) rpc.notify("initialized");
    return limit(rpc.request(...plan.read), options.readMs ?? USAGE_READ_MS, plan.read[0]);
  };
  const gone = child.gone.then(() => { throw new ReadFailure("the process exited before answering"); });
  gone.catch(() => {});
  try { return await Promise.race([exchange(), gone, stop.promise]); }
  finally { stop.dispose(); rpc.close(); child.stop(); await child.gone; }
}

// The SDK's Query on a session that sends no prompt. The cwd is Doan's own folder, not a repo, whose settings could
// replace the login; the CLI still starts agent-writable MCP servers, so the read runs in the outer fence.
async function claudeRead(lease: Pick<Lease, "command" | "env" | "profileDir"> & { organization?: string }, options: UsageReadOptions, signal: AbortSignal | undefined): Promise<unknown> {
  const fence = options.fence;
  if (fenceMissing(fence, options.fenceRule)) throw new ReadFailure("the fence could not be built");
  // Checked before the SDK starts anything: a fence that cannot be built starts no process.
  if (fence && !profileFencedCommand("claude", fence, lease.profileDir, lease.command, [])) throw new ReadFailure("the fence could not be built");
  const controller = new AbortController(), stop = stopped(signal);
  let group: OwnedGroup | undefined, gone: Promise<void> = Promise.resolve();
  async function* idle() { await new Promise(resolve => { if (controller.signal.aborted) resolve(null); else controller.signal.addEventListener("abort", resolve, { once: true }); }); }
  const q = query({ prompt: idle(), options: {
    cwd: lease.profileDir, env: lease.env, pathToClaudeCodeExecutable: lease.command, settingSources: ["user", "project", "local"], abortController: controller,
    ...(fence ? { settings: { sandbox: { enabled: false } } } : {}),
    // The login's organization pinned as a Doan Claude run pins it (runners.ts): a device's managed apiKeyHelper then
    // makes Claude Code refuse (read_failed) instead of reading an API key's usage as "no usage limits".
    ...(lease.organization ? { managedSettings: { forceLoginOrgUUID: lease.organization } } : {}),
    spawnClaudeCodeProcess(spawned) {
      const launch = fence ? profileFencedCommand("claude", fence, lease.profileDir, spawned.command, spawned.args) : { command: spawned.command, args: spawned.args };
      if (!launch) throw new ReadFailure("the fence could not be built");
      const child = spawnChild(launch.command, launch.args, { cwd: spawned.cwd, env: spawned.env, ...spawnOptions(), stdio: ["pipe", "pipe", "pipe"] });
      let release!: () => void;
      gone = new Promise(resolve => { release = resolve; });
      if (child.pid) group = new OwnedGroup(child.pid, undefined, undefined, release); else release();
      child.stderr.resume();
      child.once("exit", () => group?.childExited());
      child.once("error", () => { if (group) group.childExited(); else release(); });
      return child;
    },
  } });
  const exchange = async () => {
    await within(q.initializationResult(), options.openMs ?? USAGE_OPEN_MS, "initialize");
    return within(q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), options.readMs ?? USAGE_READ_MS, "the usage request");
  };
  try { return await Promise.race([exchange(), stop.promise]); }
  finally { stop.dispose(); controller.abort(); await group?.stop(); await gone; }
}
