import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { onboardingApp, validWorkResponse, type OnboardingScript } from "./socket.ts";

export interface Scenario {
  id: string;
  title: string;
  focus: "write" | "active" | "implement" | "understand" | "onboarding" | "preset";
  init: { tokenCss: string } | null;
  selection: "selection.json" | null;
  timeoutSec: number;
  shellCli: boolean;
  // false: the agent's folder is in no Git repository (workspace.ts keeps the baseline elsewhere).
  git: boolean;
  // Runs the agent in a second worktree on this branch while the instruction's
  // root and the fake app stay on the first.
  worktree: { branch: string } | null;
  // The fake app's scripted app-socket v2 onboarding state.
  onboarding: "onboarding.json" | null;
  // Stands for a Doan conversation: the agent's environment carries DOAN_HANDOFF and the fake app answers app-socket v5
  // for it. `canvas` is the canvas it works on, or null for a project conversation (Home or Overview), which has none.
  // `received`: the conversation runs a turn a message started (`doan handoff` or `doan send` from another conversation);
  // its chain is the conversation ids up to the sender, and the fake app refuses requests as the app does at that step.
  handoff: { canvas: string | null; received?: { chain: string[] } } | null;
  // The `others` the fake app puts on app-socket v3 start and update answers: the other sessions on the canvas.
  workOthers: Record<string, unknown>[] | null;
  // Starts the fake app with nothing selected, as when Doan is open and the agent works from a terminal.
  app: boolean;
}

export interface LoadedScenario extends Scenario {
  dir: string;
  promptTemplate: string;
  rubric: string;
  // The app-socket v1 selection without `root`; the runner adds the temp repo's root.
  selectionValue: Record<string, unknown> | null;
  onboardingValue: OnboardingScript | null;
}

const FOCUS = ["write", "active", "implement", "understand", "onboarding", "preset"];
const KEYS = ["id", "title", "focus", "init", "selection", "timeoutSec", "shellCli", "git", "worktree", "onboarding", "handoff", "workOthers", "app"];
// The v5 schema's path pattern.
export const HANDOFF_CANVAS = /^\.doan\/canvases\/([^/.][^/]*\/)*[^/.][^/]*\.html$/;
// The first worktree is on main (init.defaultBranch in workspace.ts).
const BRANCH = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function fail(id: string, message: string): never {
  throw new Error(`scenario ${id}: ${message}`);
}

function relativeInside(path: unknown): path is string {
  return typeof path === "string" && path !== "" && !isAbsolute(path) && !normalize(path).startsWith("..");
}

export function parseScenarioJson(value: unknown, dirName: string): Scenario {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(dirName, "scenario.json is not an object");
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).filter(key => !KEYS.includes(key));
  if (extra.length) fail(dirName, `unknown keys ${extra.join(", ")}`);
  if (v.id !== dirName) fail(dirName, "id must equal the directory name");
  if (typeof v.title !== "string" || v.title === "") fail(dirName, "title must be a non-empty string");
  if (!FOCUS.includes(v.focus as string)) fail(dirName, `focus must be one of ${FOCUS.join(", ")}`);
  const init = v.init ?? null;
  if (init !== null) {
    const keys = typeof init === "object" ? Object.keys(init) : [];
    if (keys.length !== 1 || keys[0] !== "tokenCss" || !relativeInside((init as { tokenCss: unknown }).tokenCss)) fail(dirName, "init must be null or { tokenCss: <seed-relative path> }");
  }
  const selection = v.selection ?? null;
  if (selection !== null && selection !== "selection.json") fail(dirName, 'selection must be null or "selection.json"');
  if (v.shellCli !== undefined && typeof v.shellCli !== "boolean") fail(dirName, "shellCli must be boolean");
  const shellCli = v.shellCli !== false;
  if (v.git !== undefined && typeof v.git !== "boolean") fail(dirName, "git must be boolean");
  const git = v.git !== false;
  const worktree = v.worktree ?? null;
  if (worktree !== null) {
    const keys = typeof worktree === "object" && !Array.isArray(worktree) ? Object.keys(worktree) : [];
    const branch = (worktree as { branch?: unknown }).branch;
    if (keys.length !== 1 || keys[0] !== "branch" || typeof branch !== "string" || !BRANCH.test(branch) || branch === "main") fail(dirName, "worktree must be null or { branch: <lowercase-hyphenated name other than main> }");
    if (!git) fail(dirName, "worktree needs git");
  }
  const onboarding = v.onboarding ?? null;
  if (onboarding !== null && onboarding !== "onboarding.json") fail(dirName, 'onboarding must be null or "onboarding.json"');
  const handoff = v.handoff ?? null;
  if (handoff !== null) {
    const keys = typeof handoff === "object" && !Array.isArray(handoff) ? Object.keys(handoff) : [];
    const { canvas, received } = handoff as { canvas?: unknown; received?: unknown };
    if (!keys.includes("canvas") || keys.some(key => key !== "canvas" && key !== "received") || (canvas !== null && (typeof canvas !== "string" || !HANDOFF_CANVAS.test(canvas)))) fail(dirName, "handoff must be null or { canvas: \".doan/canvases/<path>.html\" | null, received?: { chain: [<conversation id>, ...] } }");
    if (received !== undefined) {
      // A project conversation never receives a message, so it has no chain.
      if (canvas === null) fail(dirName, "handoff.received is for a conversation on a canvas, not a project conversation");
      const chain = typeof received === "object" && received !== null && !Array.isArray(received) && Object.keys(received).length === 1 ? (received as { chain?: unknown }).chain : undefined;
      if (!Array.isArray(chain) || chain.length < 1 || chain.length > 5 || !chain.every(id => typeof id === "string" && id !== "") || new Set(chain).size !== chain.length) fail(dirName, "handoff.received must be { chain: [1 to 5 distinct non-empty conversation ids] }");
    }
  }
  const workOthers = v.workOthers ?? null;
  if (workOthers !== null && !validWorkResponse({ v: 3, ok: true, others: workOthers })) fail(dirName, "workOthers must be null or an others array that matches the app-socket v3 response");
  if (v.app !== undefined && typeof v.app !== "boolean") fail(dirName, "app must be boolean");
  const app = v.app === true;
  const timeoutSec = v.timeoutSec ?? 900;
  if (!Number.isInteger(timeoutSec) || (timeoutSec as number) < 1) fail(dirName, "timeoutSec must be a positive whole number");
  return { shellCli, git, worktree: worktree as Scenario["worktree"], onboarding: onboarding as Scenario["onboarding"], handoff: handoff as Scenario["handoff"], workOthers: workOthers as Scenario["workOthers"], app, id: dirName, title: v.title, focus: v.focus as Scenario["focus"], init: init as Scenario["init"], selection: selection as Scenario["selection"], timeoutSec: timeoutSec as number };
}

export function renderPrompt(template: string, repo: string): string {
  const rendered = template.replace(/\{\{\s*repo\s*\}\}/g, repo);
  const other = rendered.match(/\{\{[^}]*\}\}/);
  if (other) throw new Error(`prompt has a placeholder other than {{repo}}: ${other[0]}`);
  return rendered;
}

export function scenarioIds(root: string): string[] {
  return readdirSync(root).filter(name => statSync(join(root, name)).isDirectory()).sort();
}

// Ids starting with `_` exist only for the self-test and never enter a real round.
export function selectIds(all: string[], requested: string[] | null, selfTest: boolean): string[] {
  if (requested === null) return all.filter(id => selfTest || !id.startsWith("_"));
  for (const id of requested) {
    if (!all.includes(id)) throw new Error(`no scenario ${id} in eval/scenarios/`);
    if (id.startsWith("_") && !selfTest) throw new Error(`${id} is a self-test example, not a scenario for real rounds`);
  }
  return requested;
}

export function loadScenario(root: string, id: string): LoadedScenario {
  const dir = join(root, id);
  const scenario = parseScenarioJson(JSON.parse(readFileSync(join(dir, "scenario.json"), "utf8")), id);
  for (const path of ["prompt.md", "rubric.md", "checks.ts", "seed", "fixtures/pass", "fixtures/fail"])
    if (!existsSync(join(dir, path))) fail(id, `missing ${path}`);
  const promptTemplate = readFileSync(join(dir, "prompt.md"), "utf8");
  renderPrompt(promptTemplate, "/repo");
  if (scenario.init && !existsSync(join(dir, "seed", scenario.init.tokenCss))) fail(id, `init.tokenCss ${scenario.init.tokenCss} is not in seed/`);
  let selectionValue: Record<string, unknown> | null = null;
  if (scenario.selection) {
    selectionValue = JSON.parse(readFileSync(join(dir, scenario.selection), "utf8"));
    if (typeof selectionValue !== "object" || selectionValue === null || "root" in selectionValue) fail(id, "selection.json must be an object without root");
  }
  let onboardingValue: OnboardingScript | null = null;
  if (scenario.onboarding) {
    onboardingValue = JSON.parse(readFileSync(join(dir, scenario.onboarding), "utf8"));
    try { onboardingApp(onboardingValue!, "/repo"); } catch (error) { fail(id, (error as Error).message); }
  }
  return { ...scenario, dir, promptTemplate, rubric: readFileSync(join(dir, "rubric.md"), "utf8"), selectionValue, onboardingValue };
}
