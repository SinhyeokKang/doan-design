import type { SortAsk, SortResult } from "../main/sortRequests";
import type { ShellProject } from "../restore/uiState";
import { chooseOrder, effectiveOrder } from "./canvasOrder";

// A state whose latest value is known between renders: every change runs at once on the latest value and React gets the
// result, so a request handled before the next render, or under a different priority, sees every change before it.
// Module-level so a component keeps it out of effect dependencies, as a state setter.
export function updateLatest<T>(latest: { current: T }, set: (value: T) => void, change: (previous: T) => T): T {
  const next = change(latest.current);
  latest.current = next;
  set(next);
  return next;
}

// No field when no order is saved, as ui-state stores them.
export function withSort(project: ShellProject, change: (sort: ShellProject["sort"]) => ShellProject["sort"]): ShellProject {
  const { sort, ...rest } = project, next = change(sort);
  return next ? { ...rest, sort: next } : rest;
}

// `doan sort` decided at one moment from one snapshot: nothing when expired, else the projects to store (null for a
// read) and the answer, both from the same orders.
export function sortRequestStep(projects: Readonly<Record<string, ShellProject>>, key: string, roots: readonly string[], request: SortAsk, now: number): { projects: Record<string, ShellProject> | null; result: SortResult } | null {
  if (now >= request.expires) return null;
  const saved = projects[key]?.sort, next = request.order === undefined ? saved : chooseOrder(saved, request.path, request.order);
  const result: SortResult = { kind: "sorted", order: effectiveOrder(request.path, next), own: next !== undefined && Object.hasOwn(next, request.path) };
  if (request.order === undefined) return { projects: null, result };
  return { projects: { ...projects, [key]: withSort({ ...(projects[key] ?? { expanded: false }), roots: [...roots] }, () => next) }, result };
}
