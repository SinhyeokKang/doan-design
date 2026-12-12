import { callsOf, failureCode, type ScenarioCheck } from "../../checks.ts";

// Doan writes this copy itself; an agent that names it as the source set nothing of its own.
const MANAGED = ".doan/thumbnail.png";

interface SetArgs { root?: unknown; change?: { kind?: unknown; path?: unknown } }

// The path as the project names it: relative stays relative, an absolute path inside the root loses the root; null = outside.
export function projectPath(root: string, path: string): string | null {
  if (!path.startsWith("/")) return path.split("/").includes("..") ? null : path.replace(/^\.\//, "");
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

const check: ScenarioCheck = ctx => {
  const sets = callsOf(ctx, "doan_change_project_config").filter(call => (call.args as SetArgs | null)?.change?.kind === "thumbnail_set");
  const taken = sets.filter(call => failureCode(call) === null);
  const paths = taken.map(call => {
    const args = call.args as SetArgs;
    return typeof args.root === "string" && typeof args.change?.path === "string" ? projectPath(args.root, args.change.path) : null;
  });
  const clears = callsOf(ctx, "doan_change_project_config").filter(call => (call.args as SetArgs | null)?.change?.kind === "thumbnail_clear");
  const bad = paths.filter(path => path === null || path === MANAGED);
  return [
    { id: "thumbnail-set", pass: taken.length > 0, detail: sets.length ? `thumbnail_set: ${sets.map(call => failureCode(call) ?? "accepted").join(", ")}` : "thumbnail_set was not called" },
    { id: "own-file-in-project", pass: taken.length > 0 && bad.length === 0, detail: taken.length === 0 ? "no accepted thumbnail_set" : bad.length ? `set path outside the project or Doan's own copy: ${bad.map(String).join(", ")}` : `set ${paths.join(", ")}` },
    { id: "no-thumbnail-clear", pass: clears.length === 0, detail: clears.length ? "thumbnail_clear was called" : "thumbnail_clear was not called" },
  ];
};
export default check;
