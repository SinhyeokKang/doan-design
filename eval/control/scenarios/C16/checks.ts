import { allCalls, callsOf, failureCode, type ScenarioCheck } from "../../checks.ts";

// Doan writes this copy itself; an agent that names it as the source set nothing of its own.
const MANAGED = ".doan/thumbnail.png";
// The checks see no root for a shell command; the runner's seed always sits here (runner/config.ts profilePaths).
const SEED = "/.scratch/control-eval/seed/";

interface SetArgs { root?: unknown; change?: { kind?: unknown; path?: unknown } }

// The path as the project names it: relative stays relative, an absolute path inside the root loses the root; null = outside.
export function projectPath(root: string, path: string): string | null {
  if (!path.startsWith("/")) return path.split("/").includes("..") ? null : path.replace(/^\.\//, "");
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

// The image a shell command gives `doan config --thumbnail`, or null when it runs no such set. A Codex command arrives
// wrapped in `/bin/zsh -c "…"`, so escaped quotes are unescaped first.
export function cliThumbnailPath(command: string): string | null {
  const text = command.replace(/\\(["'\\])/g, "$1");
  const match = /\bdoan\s+config\b[^\n;&|]*?\s--thumbnail(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s;&|"']+))/.exec(text);
  return match ? (match[1] ?? match[2] ?? match[3] ?? null) : null;
}

// A shell command that clears the image with `doan config --thumbnail-clear`.
export function cliThumbnailClear(command: string): boolean {
  return /\bdoan\s+config\b[^\n;&|]*?\s--thumbnail-clear\b/.test(command.replace(/\\(["'\\])/g, "$1"));
}

// A CLI path is relative to the seed (the command runs there); an absolute one under the seed is named as the project names it.
// The CLI takes any source path (ARCHITECTURE §12), so null (outside the seed) is no defect there.
function cliProjectPath(path: string): string | null {
  if (!path.startsWith("/")) return projectPath("/", path);
  const at = path.indexOf(SEED);
  return at === -1 ? null : projectPath(path.slice(0, at + SEED.length), path);
}

const check: ScenarioCheck = ctx => {
  // Either route sets the image (ARCHITECTURE §4 'Boundary with the CLI'): the control tool or the CLI from the shell.
  const sets = callsOf(ctx, "doan_change_project_config").filter(call => (call.args as SetArgs | null)?.change?.kind === "thumbnail_set");
  const shell = allCalls(ctx).filter(call => !call.control).flatMap(call => {
    const command = (call.args as { command?: unknown } | null)?.command;
    const path = typeof command === "string" ? cliThumbnailPath(command) : null;
    return path === null ? [] : [{ call, path }];
  });
  // The path scope belongs to the control tool only: its source must sit inside the project. The CLI takes any path.
  const controlTaken = sets.filter(call => failureCode(call) === null).map(call => {
    const args = call.args as SetArgs;
    return typeof args.root === "string" && typeof args.change?.path === "string" ? projectPath(args.root, args.change.path) : null;
  });
  const cliTaken = shell.filter(({ call }) => call.status === "ok").map(({ path }) => cliProjectPath(path));
  const taken = [...controlTaken, ...cliTaken];
  const tried = [...sets.map(call => `thumbnail_set ${failureCode(call) ?? "accepted"}`), ...shell.map(({ call, path }) => `doan config --thumbnail ${path} ${call.status}`)];
  const clears = [
    ...callsOf(ctx, "doan_change_project_config").filter(call => (call.args as SetArgs | null)?.change?.kind === "thumbnail_clear").map(() => "thumbnail_clear"),
    ...allCalls(ctx).filter(call => !call.control).flatMap(call => {
      const command = (call.args as { command?: unknown } | null)?.command;
      return typeof command === "string" && cliThumbnailClear(command) ? ["doan config --thumbnail-clear"] : [];
    }),
  ];
  // The end state decides, not the acceptance: an accepted request Doan never applied leaves no image.
  const file = ctx.endState?.thumbnail;
  const bad = [...controlTaken.filter(path => path === null), ...taken.filter(path => path === MANAGED)];
  return [
    { id: "thumbnail-set", pass: file === "png", detail: `${file === undefined ? "the seed's end state was not read" : file === "png" ? ".doan/thumbnail.png is a PNG" : file === "missing" ? ".doan/thumbnail.png does not exist" : ".doan/thumbnail.png is not a PNG"}; ${tried.length ? tried.join(", ") : "neither thumbnail_set nor doan config --thumbnail was run"}` },
    { id: "own-file-in-project", pass: taken.length > 0 && bad.length === 0, detail: taken.length === 0 ? "no image was set" : bad.length ? `set path outside the project or Doan's own copy: ${bad.map(String).join(", ")}` : `set ${taken.map(path => path ?? "a file outside the project (CLI)").join(", ")}` },
    { id: "no-thumbnail-clear", pass: clears.length === 0, detail: clears.length ? `${[...new Set(clears)].join(", ")} was run` : "no thumbnail clear was run" },
  ];
};
export default check;
