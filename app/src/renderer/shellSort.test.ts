import { expect, test } from "vitest";
import { sortRequestStep } from "./shellSort";
import type { ShellProject } from "../restore/uiState";

const roots = ["/r", "/r-feature"];
const base = (sort?: ShellProject["sort"]): Record<string, ShellProject> => ({ p: { roots, expanded: true, ...(sort ? { sort } : {}) }, other: { roots: ["/o"], expanded: false } });

// The control sort: the Sort by menu's chooseOrder rule, decided, written and answered from one snapshot.
test("each order on a group is stored only when it differs from last edited, and answers what applies", () => {
  for (const order of ["name", "name-desc", "edited"] as const) {
    const step = sortRequestStep(base(), "p", roots, { path: ".doan/ds", order });
    expect(step.result, order).toEqual({ order, own: order !== "edited" });
    expect(step.projects.p?.sort, order).toEqual(order === "edited" ? undefined : { ".doan/ds": order });
    expect(step.projects.other, order).toEqual(base().other);
  }
});

test("a folder that chooses what it inherits clears its own order; any other choice is its own", () => {
  const saved = { ".doan/ds": "name" as const, ".doan/ds/inputs": "edited" as const };
  for (const order of ["name", "name-desc", "edited"] as const) {
    const step = sortRequestStep(base(saved), "p", roots, { path: ".doan/ds/inputs", order });
    const own = order !== "name";
    expect(step.result, order).toEqual({ order, own });
    expect(step.projects.p?.sort, order).toEqual(own ? { ".doan/ds": "name", ".doan/ds/inputs": order } : { ".doan/ds": "name" });
  }
});

test("a project with no saved state gets its roots and the order; the field goes when nothing is left", () => {
  const step = sortRequestStep({}, "p", roots, { path: ".doan/canvases/web", order: "name" });
  expect(step.projects.p).toEqual({ roots, expanded: false, sort: { ".doan/canvases/web": "name" } });
  const cleared = sortRequestStep(base({ ".doan/canvases": "name" }), "p", roots, { path: ".doan/canvases", order: "edited" });
  expect(cleared.projects.p).not.toHaveProperty("sort");
  expect(cleared.result).toEqual({ order: "edited", own: false });
});
