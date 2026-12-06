import { CLAUDE_CONTROL_PREFIX, CONTROL_SERVER, stripControlPrefix } from "./control-server.ts";

export type Provider = "claude" | "codex";

// What the runner writes to the tee, one JSON object per line, so the input here is fixed by type.
// Claude: every stream-json frame of the child's stdin and stdout; `dir` is "in" or "out".
export interface ClaudeTeeLine { t: number; dir: "in" | "out"; frame: Record<string, unknown> }
// Codex: every raw app-server JSON-RPC message of both directions with the time added, as the provider sent it
// (`{ method, params, id }`), so turn/start carries `params.model` and `params.effort`. The first PoC tee put the
// params' fields at the top level instead; both shapes are read.
export interface CodexTeeLine { t: number; method?: string; id?: number | string; params?: Record<string, unknown> }
export type CallStatus = "ok" | "error" | "denied";

export interface NormalizedCall {
  id: string;
  // Server prefix already stripped: `doan_get_context`, not `mcp____doan_control__doan_get_context`.
  tool: string;
  // The call went to the app's control server. Shell, built-in and other servers' calls are not control calls.
  control: boolean;
  args: unknown;
  status: CallStatus;
  error?: string;
  // The provider reported that no such tool exists, so nothing ran.
  unknownTool?: boolean;
  // The tool's result text as the agent got it (a control tool's is JSON), cut at MAX_RESULT; absent for a call without one.
  result?: string;
  // `result` was cut, so it is no longer JSON and a check cannot tell what the rest said.
  resultTruncated?: true;
}

export interface LimitSignal {
  kind: "rate_limit" | "usage_limit";
  detail: string;
}

export interface NormalizedTurn {
  provider: Provider;
  model?: string;
  effort?: string;
  // Claude: the permission mode the init frame reported ("default", "plan", ...).
  permissionMode?: string;
  // Every tool call except ToolSearch, in call order.
  calls: NormalizedCall[];
  // Recorded only: a run that skipped ToolSearch is still measured.
  toolSearch: { used: boolean; queries: string[] };
  // Claude: the init tools list holds control tools but no ToolSearch, so Claude Code did not defer them and the run no
  // longer measures the deferred default. Always false for Codex and when no tools list was recorded.
  controlToolsAtInit: boolean;
  // Claude only, recorded and never judged: how the turn's first control call was reached. afterToolSearch: a ToolSearch
  // call came before it; schemaNotLoaded: it failed because its schema was not loaded (called without ToolSearch).
  // null when the turn made no control call.
  firstControlCall?: { afterToolSearch: boolean; schemaNotLoaded: boolean } | null;
  finalAnswer: string | null;
  limit: LimitSignal | null;
  // Whether the provider reported the end of the turn.
  completed: boolean;
}

export interface NormalizeOptions {
  // The tee has no Claude effort; the runner knows what it sent.
  effort?: string;
}

const MAX_ERROR = 2000;
const MAX_RESULT = 20_000;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function parseLines(text: string): Json[] {
  const rows: Json[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const row: unknown = JSON.parse(line);
      if (isObj(row)) rows.push(row);
    } catch { /* a truncated last line is not a record */ }
  }
  return rows;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map(part => (isObj(part) && typeof part.text === "string" ? part.text : "")).filter(Boolean).join("\n");
}

const clip = (s: string) => (s.length > MAX_ERROR ? `${s.slice(0, MAX_ERROR)}…` : s);
const clipResult = (s: string) => (s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}…` : s);

const DENIED_TEXT = /^(Denied by the user|user cancelled|The user (doesn't want|declined|denied)|Permission to use .* has been denied)/i;
const UNKNOWN_TOOL = /No such tool available/i;
const SCHEMA_NOT_LOADED = /input schema was not in your prompt/i;

export function limitFromText(text: string): LimitSignal | null {
  if (/usage limit|hit your limit|limit reached|out of (credits|usage)/i.test(text)) return { kind: "usage_limit", detail: clip(text) };
  if (/rate.?limit|too many requests|\b429\b/i.test(text)) return { kind: "rate_limit", detail: clip(text) };
  return null;
}

export function normalizeClaude(text: string, options: NormalizeOptions = {}): NormalizedTurn {
  const turn: NormalizedTurn = {
    provider: "claude", calls: [], toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, firstControlCall: null, finalAnswer: null, limit: null, completed: false,
    ...(options.effort !== undefined && { effort: options.effort }),
  };
  const byId = new Map<string, NormalizedCall>();
  const denied = new Set<string>();
  let firstControlId: string | null = null;
  let lastText: string | null = null;
  for (const row of parseLines(text)) {
    if (str(row.dir) === "in") continue;
    const frame = isObj(row.frame) ? row.frame : row.frame === undefined ? row : null;
    if (!frame) continue;
    const type = str(frame.type);
    if (type === "stream_event") continue;
    if (type === "system" && frame.subtype === "init") {
      const model = str(frame.model);
      if (model) turn.model = model;
      const mode = str(frame.permissionMode);
      if (mode) turn.permissionMode = mode;
      // A deferred run's init still names every MCP tool; without ToolSearch nothing is deferred.
      if (Array.isArray(frame.tools)) turn.controlToolsAtInit = !frame.tools.includes("ToolSearch") && frame.tools.some(name => typeof name === "string" && name.startsWith(CLAUDE_CONTROL_PREFIX));
    } else if (type === "assistant") {
      const content = isObj(frame.message) ? frame.message.content : undefined;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (!isObj(block)) continue;
        if (block.type === "text" && typeof block.text === "string") lastText = block.text;
        if (block.type !== "tool_use") continue;
        const id = str(block.id) ?? `call-${byId.size}`;
        const name = str(block.name) ?? "unknown";
        if (name === "ToolSearch") {
          turn.toolSearch.used = true;
          const query = isObj(block.input) ? str(block.input.query) : undefined;
          if (query) turn.toolSearch.queries.push(query);
          continue;
        }
        // Unanswered until a tool_result arrives: a timeout leaves it visible as an error.
        const tool = stripControlPrefix(name);
        const call: NormalizedCall = { id, tool, control: tool !== name, args: block.input ?? {}, status: "error", error: "no result recorded" };
        if (call.control && turn.firstControlCall === null) { turn.firstControlCall = { afterToolSearch: turn.toolSearch.used, schemaNotLoaded: false }; firstControlId = id; }
        byId.set(id, call);
        turn.calls.push(call);
      }
    } else if (type === "user") {
      const content = isObj(frame.message) ? frame.message.content : undefined;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (!isObj(block) || block.type !== "tool_result") continue;
        const call = byId.get(str(block.tool_use_id) ?? "");
        if (!call) continue;
        const body = textOf(block.content);
        if (body) { call.result = clipResult(body); if (body.length > MAX_RESULT) call.resultTruncated = true; }
        if (block.is_error === true) {
          call.status = DENIED_TEXT.test(body) ? "denied" : "error";
          call.error = clip(body);
          if (UNKNOWN_TOOL.test(body)) call.unknownTool = true;
          if (call.id === firstControlId && SCHEMA_NOT_LOADED.test(body)) turn.firstControlCall!.schemaNotLoaded = true;
        } else {
          call.status = "ok";
          delete call.error;
        }
      }
    } else if (type === "rate_limit_event") {
      const info = isObj(frame.rate_limit_info) ? frame.rate_limit_info : {};
      const status = str(info.status);
      if (status && status !== "allowed" && status !== "allowed_warning" && !turn.limit)
        turn.limit = { kind: "rate_limit", detail: `${status}${str(info.rateLimitType) ? ` (${str(info.rateLimitType)})` : ""}` };
    } else if (type === "result") {
      turn.completed = true;
      const result = str(frame.result);
      if (result !== undefined) turn.finalAnswer = result;
      if (Array.isArray(frame.permission_denials)) {
        for (const d of frame.permission_denials) if (isObj(d) && typeof d.tool_use_id === "string") denied.add(d.tool_use_id);
      }
      if (frame.is_error === true || (frame.subtype !== undefined && frame.subtype !== "success")) {
        const signal = limitFromText(`${result ?? ""} ${str(frame.api_error_status) ?? ""}`);
        if (signal && !turn.limit) turn.limit = signal;
      }
    }
  }
  for (const id of denied) {
    const call = byId.get(id);
    if (call) call.status = "denied";
  }
  if (turn.finalAnswer === null) turn.finalAnswer = lastText;
  return turn;
}

function codexCall(item: Json): NormalizedCall | null {
  const id = str(item.id) ?? "";
  if (item.type === "commandExecution") {
    // A shell item has no `tool` field; reading it as one is how the name became "undefined".
    return { id, tool: "shell", control: false, args: { command: item.command ?? null }, ...codexStatus(item) };
  }
  if (item.type === "mcpToolCall") {
    const raw = str(item.tool);
    const tool = raw && raw !== "undefined" ? raw : "unknown";
    const server = str(item.server);
    const control = server === CONTROL_SERVER;
    const result = isObj(item.result) ? textOf(item.result.content) : "";
    return { id, tool: server && !control ? `${server}:${tool}` : tool, control, args: item.arguments ?? {}, ...codexStatus(item), ...(result && { result: clipResult(result) }), ...(result.length > MAX_RESULT && { resultTruncated: true as const }) };
  }
  return null;
}

function codexStatus(item: Json): Pick<NormalizedCall, "status" | "error"> {
  const status = str(item.status);
  const error = isObj(item.error) ? str(item.error.message) ?? JSON.stringify(item.error) : str(item.error);
  const result = isObj(item.result) ? item.result : null;
  if (status === "declined") return { status: "denied", error: clip(error ?? "declined") };
  if (error && DENIED_TEXT.test(error)) return { status: "denied", error: clip(error) };
  if (status === "failed" || error) return { status: "error", error: clip(error ?? (textOf(result?.content) || str(item.aggregatedOutput) || "failed")) };
  if (result?.isError === true) return { status: "error", error: clip(textOf(result.content)) };
  if (item.type === "commandExecution" && typeof item.exitCode === "number" && item.exitCode !== 0)
    return { status: "error", error: clip(str(item.aggregatedOutput) ?? `exit ${item.exitCode}`) };
  if (status === "completed") return { status: "ok" };
  return { status: "error", error: "no result recorded" };
}

export function normalizeCodex(text: string, options: NormalizeOptions = {}): NormalizedTurn {
  const turn: NormalizedTurn = {
    provider: "codex", calls: [], toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: null, limit: null, completed: false,
    ...(options.effort !== undefined && { effort: options.effort }),
  };
  const byId = new Map<string, NormalizedCall>();
  let lastMessage: string | null = null;
  for (const row of parseLines(text)) {
    const method = str(row.method);
    const params = isObj(row.params) ? row.params : {};
    if (method === "turn/start") {
      const model = str(params.model) ?? str(row.model);
      const effort = str(params.effort) ?? str(row.effort);
      if (model) turn.model = model;
      if (effort && options.effort === undefined) turn.effort = effort;
    } else if (method === "item/started" || method === "item/completed") {
      const item = isObj(row.item) ? row.item : isObj(params.item) ? params.item : null;
      if (!item) continue;
      if (item.type === "agentMessage" && typeof item.text === "string") {
        if (item.phase === "final_answer" || item.phase === undefined || item.phase === null) lastMessage = item.text;
        continue;
      }
      const call = codexCall(item);
      if (!call) continue;
      // `started` carries an in-flight status; only the completed row settles it.
      const existing = byId.get(call.id);
      if (method === "item/started") {
        if (!existing) {
          const open: NormalizedCall = { ...call, status: "error", error: "no result recorded" };
          byId.set(call.id, open);
          turn.calls.push(open);
        }
      } else if (existing) {
        Object.assign(existing, call);
        if (call.error === undefined) delete existing.error;
      } else {
        byId.set(call.id, call);
        turn.calls.push(call);
      }
    } else if (method === "account/rateLimits/updated") {
      const limits = isObj(params.rateLimits) ? params.rateLimits : {};
      const reached = str(limits.rateLimitReachedType);
      const primary = isObj(limits.primary) ? limits.primary : null;
      const used = typeof primary?.usedPercent === "number" ? primary.usedPercent : null;
      if (reached && !turn.limit) turn.limit = { kind: "usage_limit", detail: reached };
      else if (used !== null && used >= 100 && !turn.limit) turn.limit = { kind: "usage_limit", detail: `primary window ${used}% used` };
    } else if (method === "turn/completed") {
      turn.completed = true;
      const done = isObj(params.turn) ? params.turn : row;
      const items = Array.isArray(done.items) ? done.items : [];
      for (const item of items) {
        if (isObj(item) && item.type === "agentMessage" && typeof item.text === "string" && (item.phase === "final_answer" || item.phase == null))
          lastMessage = item.text;
      }
      const status = str(done.status);
      const error = isObj(done.error) ? str(done.error.message) ?? JSON.stringify(done.error) : str(done.error);
      if (status === "failed" && !turn.limit) {
        const signal = limitFromText(error ?? "");
        if (signal) turn.limit = signal;
      }
    }
  }
  turn.finalAnswer = lastMessage;
  return turn;
}

// A tee text with several turns holds one `turn/start` per turn; the runner may hand over a whole tee, and each turn
// is normalized on its own so a check sees one record per prompt. Rows before the first turn/start join the first turn.
export function normalizeCodexTurns(text: string, options: NormalizeOptions = {}): NormalizedTurn[] {
  const segments: string[][] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let method: unknown;
    try { method = (JSON.parse(line) as Json | null)?.method; } catch { /* kept in the current segment */ }
    if (method === "turn/start" || segments.length === 0) segments.push([]);
    segments.at(-1)!.push(line);
  }
  return segments.map(lines => normalizeCodex(lines.join("\n"), options));
}

export function normalizeTurn(provider: Provider, text: string, options: NormalizeOptions = {}): NormalizedTurn {
  return provider === "claude" ? normalizeClaude(text, options) : normalizeCodex(text, options);
}
