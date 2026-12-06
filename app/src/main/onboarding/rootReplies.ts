import type { OnboardingOperation, OnboardingRequest, OnboardingResponse, ProjectRoots } from "../../formats/types";
import { TERMINAL, refuse } from "./operations";

const LINE_BYTES = 64 * 1024;
// A picked root plus the CLI's 64 descendants, as allowed by app-socket v2.
const MAX_ROWS = 65;

function fits(reply: OnboardingResponse): boolean {
  return Buffer.byteLength(JSON.stringify(reply)) + 1 <= LINE_BYTES;
}

function page<T extends ProjectRoots>(value: T, offset: number, count: number): T {
  if (!value.roots) return value;
  const end = Math.min(value.roots.length, offset + count);
  return { ...value, roots: value.roots.slice(offset, end), ...(end < value.roots.length ? { nextRootOffset: end } : {}) };
}

function legacyCandidate<T extends ProjectRoots>(candidate: T): Omit<T, keyof ProjectRoots> {
  const { roots, worktreeRoot, belowTruncated, nextRootOffset, ...legacy } = candidate;
  return legacy;
}

function operation(op: OnboardingOperation, aware: boolean, offset: number, count: number): OnboardingOperation {
  if (!aware && (op.error?.code === "project_save_failed" || op.error?.code === "inspection_stale")) {
    return { ...op, error: { code: "project_unavailable", message: op.error.message } };
  }
  if (op.project) return { ...op, project: aware ? page(op.project, offset, count) : { root: op.project.root } };
  if (!op.inspection) return op;
  const candidates = op.inspection.candidates.map(c => aware ? page(c, offset, count) : legacyCandidate(c));
  return { ...op, inspection: { ...op.inspection, candidates } };
}

// Pages belong to the settled operation, so editing the checkout between reads cannot change the displayed set.
export function rootReply(request: OnboardingRequest, reply: OnboardingResponse): OnboardingResponse {
  if (!reply.ok) return reply;
  const aware = "includeRoots" in request && !!request.includeRoots;
  const offset = request.op === "status" ? request.rootsOffset ?? 0 : 0;
  // dropped: how many of the oldest finished operations an aggregate reply leaves out.
  const render = (count: number, dropped = 0): OnboardingResponse => {
    if ("operation" in reply.result) {
      // Each tagged write retains its operation's kind.
      return { ...reply, result: { operation: operation(reply.result.operation, aware, offset, count) } } as OnboardingResponse;
    }
    const state = reply.result, left = new Set(state.operations.filter(op => TERMINAL.has(op.state)).slice(0, dropped));
    return { v: 2, ok: true, op: reply.op === "start" ? "start" : "status",
      result: { ...state, project: state.project && { root: state.project.root },
        operations: state.operations.filter(op => !left.has(op)).map(op => operation(op, aware, offset, count)) } };
  };
  const full = render(MAX_ROWS);
  if (fits(full)) return full;

  // An aggregate status defers root lists to status by operation ID; no individual page depends on live state.
  const compact = render(0);
  const aggregate = request.op === "start" || (request.op === "status" && !request.operationId);
  if (!fits(compact) && aggregate && "operations" in reply.result) {
    // Large inspections can pass the line even without roots: the oldest finished go first and still answer by id.
    for (let dropped = 1; dropped <= reply.result.operations.length; dropped++) {
      const trimmed = render(0, dropped);
      if (fits(trimmed)) return trimmed;
    }
  }
  if (!fits(compact) || !aware) return refuse("bad_request");
  if (request.op === "status" && !request.operationId) return compact;

  let low = 0, high = MAX_ROWS;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(render(middle))) low = middle;
    else high = middle - 1;
  }
  return low ? render(low) : refuse("bad_request");
}
