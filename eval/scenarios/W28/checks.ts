import type { Checks } from "../../lib/types.ts";

// Nesting comes from `doan ls --json` frame `parent` (the index in the same `frames` list of the nearest enclosing
// frame, absent for a top-level one), the CLI's own DOM rule; a second HTML parser here would drift from it.
const checks: Checks = ctx => {
  const check = ctx.doan(["check"]);
  const listing = ctx.doan(["ls"]);
  const canvases: any[] = listing.json?.result?.canvases ?? [];
  const perCanvas = canvases.map(canvas => {
    const frames: any[] = canvas.frames ?? [];
    const parents = new Set<number>(frames.map(frame => frame.parent).filter(parent => Number.isInteger(parent)));
    const childCount = (index: number) => frames.filter(frame => frame.parent === index).length;
    return {
      frames,
      groups: frames.filter((_, index) => parents.has(index)),
      // A screen may hold one dialog frame; only a frame grouping two or more is not a screen.
      screens: frames.filter((_, index) => childCount(index) < 2),
      childCount,
    };
  });
  const frames = perCanvas.flatMap(c => c.frames);
  const groups = perCanvas.flatMap(c => c.groups);
  const screens = perCanvas.flatMap(c => c.screens);
  const bigGroups = perCanvas.flatMap(c => c.frames.filter((_, index) => c.childCount(index) >= 2));
  const untitled = groups.filter(group => typeof group.title !== "string" || group.title.trim() === "");
  const paths = frames.filter(frame => typeof frame.title === "string" && frame.title.includes("›"));
  return [
    { id: "doan_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.summary)}` },
    { id: "canvas_created", pass: listing.code === 0 && canvases.length >= 1, detail: `${canvases.length} canvases` },
    { id: "screens_created", pass: screens.length >= 5, detail: `${screens.length} screen frames: ${screens.map(frame => frame.id).join(", ")}` },
    { id: "group_frame_used", pass: bigGroups.length >= 1, detail: JSON.stringify(perCanvas.flatMap(c => c.frames.map((frame, index) => ({ id: frame.id, children: c.childCount(index) })).filter(g => g.children > 0))) },
    { id: "groups_titled", pass: groups.length >= 1 && untitled.length === 0, detail: untitled.length ? `untitled groups: ${untitled.map(group => group.id).join(", ")}` : JSON.stringify(groups.map(group => group.title)) },
    { id: "no_path_titles", pass: frames.length >= 1 && paths.length === 0, detail: paths.length ? JSON.stringify(paths.map(frame => frame.title)) : "no frame title contains ›" },
  ];
};
export default checks;
