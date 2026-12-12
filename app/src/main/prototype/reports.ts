import { frameNumbers } from "../../renderer/canvasTree";
import type { FramesMessage, FramesReport, LostState, PrototypeFrame, PrototypeGoto, ReportedFrame, RunMessage, RunReport } from "./ipc";
import { parsePrototypeMark } from "./mark";

// The run's reports as the prototype script posts them. Main and the window's host both check them, so a canvas cannot
// hand IPC an unbounded object; keep this module free of imports the renderer cannot take.

// The board's `layout` message clips frame IDs and titles at 200 UTF-16 units, so no longer ID can be selected.
export const MAX_REPORT_STRING = 200;
export const MAX_REPORT_FRAMES = 1000;
// The links a run reports, and the frames around one link: the script leaves out a link past either rather than cut.
export const MAX_REPORT_GOTOS = 1000;
export const MAX_GOTO_FRAMES = 1000;

const LOST: ReadonlySet<string> = new Set<LostState>(["missing", "duplicate", "unmarked", "invalid"]);

export function record(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const own = Object.keys(value);
  if (own.length !== keys.length || !keys.every(key => own.includes(key))) return null;
  return value as Record<string, unknown>;
}

export function id(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value.length <= MAX_REPORT_STRING;
}

export function gen(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

// Each of the first 1,000 frames' nearest enclosing frame there, which comes before it in document order.
function parentList(value: unknown): (number | null)[] | null {
  if (!Array.isArray(value) || value.length > MAX_REPORT_FRAMES) return null;
  const parents: (number | null)[] = [];
  // for…of reads every index, holes as undefined: a structured clone keeps a sparse array's holes.
  for (const parent of value as unknown[]) {
    if (parent !== null && (!Number.isSafeInteger(parent) || (parent as number) < 0 || (parent as number) >= parents.length)) return null;
    parents.push(parent as number | null);
  }
  return parents;
}

function frameList(value: unknown, parents: readonly (number | null)[]): ReportedFrame[] | null {
  if (!Array.isArray(value) || value.length > MAX_REPORT_FRAMES) return null;
  const seen = new Set<string>();
  const frames: ReportedFrame[] = [];
  let last = -1;
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) return null;
    const entry = record(raw, "title" in raw ? ["id", "title", "size", "index"] : ["id", "size", "index"]);
    if (entry === null || !id(entry.id) || seen.has(entry.id) || parsePrototypeMark(entry.size) === null) return null;
    if (entry.title !== undefined && (typeof entry.title !== "string" || entry.title.length > MAX_REPORT_STRING)) return null;
    if (!Number.isSafeInteger(entry.index) || (entry.index as number) <= last || (entry.index as number) >= parents.length) return null;
    last = entry.index as number;
    seen.add(entry.id);
    frames.push({ id: entry.id, ...(entry.title === undefined ? {} : { title: entry.title as string }), size: entry.size as string, index: last });
  }
  return frames;
}

// Numbers come from every frame of the tree, listed or not, by the board's own rule.
// One pass, so a deep tree stays linear: a frame's nearest listed ancestor is its parent when listed, else the parent's.
function numbered(frames: readonly ReportedFrame[], parents: readonly (number | null)[]): PrototypeFrame[] {
  const numbers = frameNumbers(parents.map(parent => (parent === null ? {} : { parent })));
  const listed = new Map(frames.map((frame, position) => [frame.index, position]));
  const nearest: (number | undefined)[] = [];
  parents.forEach(parent => nearest.push(parent === null ? undefined : listed.has(parent) ? listed.get(parent) : nearest[parent]));
  return frames.map(({ index, ...frame }) => {
    const parent = nearest[index];
    return { ...frame, ...(parent === undefined ? {} : { parent }), number: numbers[index]! };
  });
}

// Values and ids are raw: an empty one is a link or frame the drawer's groups leave out, not a malformed report.
function gotoList(value: unknown): PrototypeGoto[] | null {
  if (!Array.isArray(value) || value.length > MAX_REPORT_GOTOS) return null;
  const gotos: PrototypeGoto[] = [];
  for (const raw of value) {
    const entry = record(raw, ["value", "frames"]);
    if (entry === null || typeof entry.value !== "string" || entry.value.length > MAX_REPORT_STRING) return null;
    if (!Array.isArray(entry.frames) || entry.frames.length > MAX_GOTO_FRAMES) return null;
    // for…of reads every index, holes as undefined: a structured clone keeps a sparse array's holes, which every() skips.
    const frames: string[] = [];
    for (const frame of entry.frames as unknown[]) {
      if (typeof frame !== "string" || frame.length > MAX_REPORT_STRING) return null;
      frames.push(frame);
    }
    gotos.push({ value: entry.value, frames });
  }
  return gotos;
}

// The checked copy of a run's result in the script's shape, which the window's host forwards and main checks again.
export function runMessage(value: unknown): RunMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const state = (value as { state?: unknown }).state;
  if (state === "timeout") {
    const message = record(value, ["gen", "state"]);
    return message !== null && gen(message.gen) ? { gen: message.gen, state } : null;
  }
  const ready = state === "ready";
  if (!ready && (typeof state !== "string" || !LOST.has(state))) return null;
  const message = record(value, ready ? ["gen", "state", "size", "frames", "parents", "gotos"] : ["gen", "state", "frames", "parents", "gotos"]);
  if (message === null || !gen(message.gen)) return null;
  if (ready && parsePrototypeMark(message.size) === null) return null;
  const listed = framesMessage({ gen: message.gen, frames: message.frames, parents: message.parents, gotos: message.gotos });
  if (listed === null) return null;
  return ready ? { ...listed, state, size: message.size as string } : { ...listed, state: state as LostState };
}

export function runReport(value: unknown): RunReport | null {
  const message = runMessage(value);
  if (message === null || message.state === "timeout") return message;
  const { parents, frames, ...rest } = message;
  const numberedFrames = numbered(frames, parents);
  return rest.state === "ready" ? { ...rest, size: parsePrototypeMark(rest.size)!, frames: numberedFrames } : { ...rest, frames: numberedFrames };
}

export function framesMessage(value: unknown): FramesMessage | null {
  const message = record(value, ["gen", "frames", "parents", "gotos"]);
  if (message === null || !gen(message.gen)) return null;
  const parents = parentList(message.parents);
  const frames = parents === null ? null : frameList(message.frames, parents);
  const gotos = gotoList(message.gotos);
  return parents === null || frames === null || gotos === null ? null : { gen: message.gen, frames, parents, gotos };
}

export function framesReport(value: unknown): FramesReport | null {
  const message = framesMessage(value);
  return message === null ? null : { gen: message.gen, frames: numbered(message.frames, message.parents), gotos: message.gotos };
}
