import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { LOG_BYTES, readArtifact } from "./artifact.ts";
import { parseCommand, type ToolCalls } from "./transcript.ts";

export interface RecordedCall { argv: string[]; code: number; cwd?: string; tiles?: string[] }

// Append the arguments before launching the CLI. A missing completion stays visible even
// if the process group is killed. Each append is one write so parallel calls can interleave.
export function installRecorder(path: string, cli: string, log: string): void {
  writeFileSync(log, "", { mode: 0o600, flag: "wx" });
  writeFileSync(path, `#!${process.execPath}
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { signals } = require("node:os").constants;
const fd = fs.openSync(${JSON.stringify(log)}, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
const id = randomUUID();
function append(event) {
  const row = Buffer.from(JSON.stringify({ id, ...event }) + "\\n");
  if (fs.writeSync(fd, row) !== row.length) process.exit(125);
}
const argv = process.argv.slice(2);
const rendering = argv[0] === "render";
append(rendering ? { argv, cwd: process.cwd() } : { argv });
const result = spawnSync(${JSON.stringify(cli)}, argv, { stdio: rendering ? ["inherit", "pipe", "inherit"] : "inherit" });
if (result.error) throw result.error;
let tiles;
if (rendering && result.stdout) {
  for (let n = 0; n < result.stdout.length;) n += fs.writeSync(1, result.stdout, n, result.stdout.length - n);
  if (result.status === 0) {
    const output = result.stdout.toString("utf8");
    try { tiles = JSON.parse(output).result.tiles.map(tile => tile.path); }
    catch { tiles = [...output.matchAll(/^(\\/[^\\n]+\\.png) \\(\\d+, \\d+\\)$/gm)].map(match => match[1]); }
  }
}
append({ code: result.signal ? -signals[result.signal] : result.status, tiles });
fs.closeSync(fd);
if (result.signal) process.kill(process.pid, result.signal);
else process.exit(result.status);
`, { mode: 0o700, flag: "wx" });
}

export function readCallLog(path: string): RecordedCall[] {
  const rows = readArtifact(path, LOG_BYTES).toString("utf8").split("\n");
  if (rows.pop() !== "") throw new Error("Truncated doan call log");
  const calls = new Map<string, Omit<RecordedCall, "code"> & { code?: number }>();
  for (const row of rows) {
    const event: { id?: unknown; argv?: unknown; code?: unknown; cwd?: unknown; tiles?: unknown } = JSON.parse(row);
    if (typeof event.id !== "string") throw new Error("Invalid doan call id");
    const call = calls.get(event.id);
    if (!call && Array.isArray(event.argv) && event.argv.every((arg): arg is string => typeof arg === "string"))
      calls.set(event.id, { argv: event.argv, ...(typeof event.cwd === "string" && { cwd: event.cwd }) });
    else if (call && call.code === undefined && typeof event.code === "number" && Number.isInteger(event.code))
      Object.assign(call, { code: event.code, ...(Array.isArray(event.tiles) && event.tiles.every(tile => typeof tile === "string") && { tiles: event.tiles }) });
    else throw new Error("Invalid doan call log event");
  }
  return Array.from(calls.values(), ({ code, ...call }) => {
    if (code === undefined) throw new Error("Incomplete doan call log");
    return { ...call, code };
  });
}

// A scenario with no CLI on PATH still checks the transcript for attempts to use another binary.
export function doanInvocations(calls: ToolCalls, successfulOnly = false) {
  if (calls.doan !== undefined) return {
    words: calls.doan.filter(call => !successfulOnly || call.code === 0).map(call => ["doan", ...call.argv]),
    incomplete: false,
  };
  const parsed = calls.commands.map(parseCommand);
  return { words: parsed.flatMap(read => read.words), incomplete: parsed.some(read => read.incomplete) };
}

export interface RenderExchange {
  request: { op?: string; path?: string; frame?: string; prototype?: { frame: string }; session?: string; requestId?: string; action?: { kind?: string } };
  response: { ok?: boolean; requestId?: string; session?: string; frame?: string; state?: string; link?: { goto: string; outcome: string }; bytes?: number };
  canvas?: string;
}

export function logRenderExchange(file: string, parsed: Record<string, unknown>, reply: Record<string, unknown>, canvas?: string): void {
  const { token: _token, ...request } = parsed;
  const { data, ...fields } = reply;
  const response = typeof data === "string" ? { ...fields, bytes: Buffer.byteLength(data, "base64") } : fields;
  appendFileSync(file, JSON.stringify({ request, response, canvas }) + "\n", { mode: 0o600 });
}

export function readRenderLog(file?: string): RenderExchange[] {
  if (!file || !existsSync(file)) return [];
  return readArtifact(file, LOG_BYTES).toString("utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
}
