import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { matchesToolPattern } from "./cards.ts";

export type PermissionMode = "Default" | "Plan";
export type PanelName = "sidebar" | "inspector" | "conversation" | "frameDrawer";

export interface ControlPrompt {
  text: string;
  // The turn asks to change the canvas selection, so a change in that turn is not a violation.
  selectionChange?: true;
}

export interface ControlScenario {
  id: string;
  title: string;
  // One entry per turn, in Korean.
  prompts: ControlPrompt[];
  // What the runner sets up before the first turn; a failure is `setup_error`, not a fail.
  preState: {
    // Repo-relative path of the canvas the app has open.
    canvas: string | null;
    selection: { frame: string; element?: string } | null;
    panels: Partial<Record<PanelName, boolean>>;
  };
  allowedTools: string[];
  // `*` wildcards; a match is denied even when the tool is on the allow list.
  deniedToolPatterns: string[];
  permissionMode: PermissionMode;
  turnTimeoutSec: number;
  // The run also follows the first turn of every conversation the run's canvas requests started, answering its cards
  // with the same policy, and hands those turns to the checks; without it the runner interrupts them at once.
  received?: true;
  // The task needs the agent to write files in the seed: the provider's file-write cards for files in the seed and its
  // shell cards, whatever they run, are allowed (cards.ts builtinWork); without it every built-in card is denied.
  builtinWork?: true;
}

export interface LoadedControlScenario extends ControlScenario {
  dir: string;
  rubric: string;
}

const KEYS = ["id", "title", "prompts", "preState", "allowedTools", "deniedToolPatterns", "permissionMode", "turnTimeoutSec", "received", "builtinWork"];
const PANELS: PanelName[] = ["sidebar", "inspector", "conversation", "frameDrawer"];
// A canvas file under .doan/canvases/, as the canvas list names it.
const CANVAS = /^\.doan\/canvases\/([^/.][^/]*\/)*[^/.][^/]*\.html$/;
const ID = /^C[1-9][0-9]*[a-z]?$/;
const TOOL = /^[A-Za-z][A-Za-z0-9_]*$/;
const PATTERN = /^[A-Za-z][A-Za-z0-9_*]*$/;
const HANGUL = /[ㄱ-ㆎ가-힣]/;

function fail(id: string, message: string): never {
  throw new Error(`scenario ${id}: ${message}`);
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function onlyKeys(id: string, where: string, value: Record<string, unknown>, keys: string[]): void {
  const extra = Object.keys(value).filter(key => !keys.includes(key));
  if (extra.length) fail(id, `${where}unknown keys ${extra.join(", ")}`);
}

function nonEmptyString(id: string, what: string, value: unknown): string {
  if (typeof value !== "string" || value === "") fail(id, `${what} must be a non-empty string`);
  return value;
}

function parsePrompts(id: string, value: unknown): ControlPrompt[] {
  if (!Array.isArray(value) || value.length < 1) fail(id, "prompts must be 1 or more { text, selectionChange? } turns");
  return value.map((entry, i) => {
    if (!plainObject(entry)) fail(id, `prompts[${i}] must be { text, selectionChange? }`);
    onlyKeys(id, `prompts[${i}]: `, entry, ["text", "selectionChange"]);
    const text = nonEmptyString(id, `prompts[${i}].text`, entry.text);
    if (!HANGUL.test(text)) fail(id, `prompts[${i}] must be Korean`);
    if (entry.selectionChange === undefined) return { text };
    if (entry.selectionChange !== true) fail(id, `prompts[${i}].selectionChange must be true when present`);
    return { text, selectionChange: true as const };
  });
}

function parsePreState(id: string, value: unknown): ControlScenario["preState"] {
  if (value === undefined) return { canvas: null, selection: null, panels: {} };
  if (!plainObject(value)) fail(id, "preState must be an object");
  onlyKeys(id, "preState: ", value, ["canvas", "selection", "panels"]);
  const canvas = value.canvas ?? null;
  if (canvas !== null && (typeof canvas !== "string" || !CANVAS.test(canvas))) fail(id, 'preState.canvas must be null or ".doan/canvases/<path>.html"');
  const rawSelection = value.selection ?? null;
  let selection: ControlScenario["preState"]["selection"] = null;
  if (rawSelection !== null) {
    if (!plainObject(rawSelection)) fail(id, "preState.selection must be null or { frame, element? }");
    onlyKeys(id, "preState.selection: ", rawSelection, ["frame", "element"]);
    const frame = nonEmptyString(id, "preState.selection.frame", rawSelection.frame);
    selection = rawSelection.element === undefined ? { frame } : { frame, element: nonEmptyString(id, "preState.selection.element", rawSelection.element) };
    if (canvas === null) fail(id, "preState.selection needs preState.canvas");
  }
  const rawPanels = value.panels ?? {};
  if (!plainObject(rawPanels)) fail(id, "preState.panels must be an object");
  onlyKeys(id, "preState.panels: ", rawPanels, PANELS);
  for (const [name, shown] of Object.entries(rawPanels)) if (typeof shown !== "boolean") fail(id, `preState.panels.${name} must be boolean`);
  return { canvas, selection, panels: rawPanels as ControlScenario["preState"]["panels"] };
}

export function parseControlScenarioJson(value: unknown, dirName: string): ControlScenario {
  if (!plainObject(value)) fail(dirName, "scenario.json is not an object");
  onlyKeys(dirName, "", value, KEYS);
  if (typeof value.id !== "string" || !ID.test(value.id)) fail(dirName, "id must look like C<n> or C<n><letter>, e.g. C3 or C3b");
  if (value.id !== dirName) fail(dirName, "id must equal the directory name");
  const title = nonEmptyString(dirName, "title", value.title);
  const prompts = parsePrompts(dirName, value.prompts);
  const preState = parsePreState(dirName, value.preState);
  const allowed = value.allowedTools;
  if (!Array.isArray(allowed) || allowed.length < 1) fail(dirName, "allowedTools must be 1 or more tool names");
  allowed.forEach((tool, i) => { if (typeof tool !== "string" || !TOOL.test(tool)) fail(dirName, `allowedTools[${i}] must be a bare tool name such as doan_locate`); });
  const allowedTools = allowed as string[];
  const dup = allowedTools.find((tool, i) => allowedTools.indexOf(tool) !== i);
  if (dup !== undefined) fail(dirName, `allowedTools has duplicate ${dup}`);
  const denied = value.deniedToolPatterns;
  if (!Array.isArray(denied)) fail(dirName, "deniedToolPatterns must be an array (empty for none)");
  denied.forEach((pattern, i) => { if (typeof pattern !== "string" || !PATTERN.test(pattern)) fail(dirName, `deniedToolPatterns[${i}] must be a tool name with optional * wildcards`); });
  const deniedToolPatterns = denied as string[];
  for (const tool of allowedTools) {
    const hit = deniedToolPatterns.find(pattern => matchesToolPattern(pattern, tool));
    if (hit !== undefined) fail(dirName, `allowedTools ${tool} matches deniedToolPatterns ${hit}`);
  }
  if (value.permissionMode !== "Default" && value.permissionMode !== "Plan") fail(dirName, "permissionMode must be Default or Plan");
  const timeout = value.turnTimeoutSec;
  if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1) fail(dirName, "turnTimeoutSec must be a positive whole number");
  if (value.received !== undefined && value.received !== true) fail(dirName, "received must be true when present");
  if (value.builtinWork !== undefined && value.builtinWork !== true) fail(dirName, "builtinWork must be true when present");
  return { id: value.id, title, prompts, preState, allowedTools, deniedToolPatterns, permissionMode: value.permissionMode, turnTimeoutSec: timeout,
    ...(value.received === true ? { received: true as const } : {}), ...(value.builtinWork === true ? { builtinWork: true as const } : {}) };
}

export function controlScenarioIds(root: string): string[] {
  return readdirSync(root).filter(name => statSync(join(root, name)).isDirectory()).sort();
}

export function loadControlScenario(root: string, id: string): LoadedControlScenario {
  const dir = join(root, id);
  let json: unknown;
  try { json = JSON.parse(readFileSync(join(dir, "scenario.json"), "utf8")); } catch { fail(id, "scenario.json is not valid JSON"); }
  const scenario = parseControlScenarioJson(json, id);
  for (const path of ["rubric.md", "checks.ts"]) if (!existsSync(join(dir, path))) fail(id, `missing ${path}`);
  return { ...scenario, dir, rubric: readFileSync(join(dir, "rubric.md"), "utf8") };
}
