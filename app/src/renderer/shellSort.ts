import type { ShellProject, SortOrder } from "../restore/uiState";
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

// The control sort, decided at one moment from one snapshot: the projects to store and the answer, both from the same
// orders, by the Sort by menu's chooseOrder rule.
export function sortRequestStep(projects: Readonly<Record<string, ShellProject>>, key: string, roots: readonly string[], request: { path: string; order: SortOrder }): { projects: Record<string, ShellProject>; result: { order: SortOrder; own: boolean } } {
  const next = chooseOrder(projects[key]?.sort, request.path, request.order);
  const result = { order: effectiveOrder(request.path, next), own: next !== undefined && Object.hasOwn(next, request.path) };
  return { projects: { ...projects, [key]: withSort({ ...(projects[key] ?? { expanded: false }), roots: [...roots] }, () => next) }, result };
}
