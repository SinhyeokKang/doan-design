import { LIMITS } from "./messageText";
import type { DoanAction } from "./types";

// What one shell call is, when its own text says so: a test run, a build, a Doan command or a design preset read. Only a
// single call of a known tool counts; any shell syntax (&&, |, ;, redirects, $, an env prefix) or a word merely naming
// one is null. A display parse only, never a permission summary (ARCHITECTURE 'Command actions').
export type CommandAction = { action: "test" | "build" | DoanAction } | { action: "preset"; preset: string };
const PLAIN = /^[\w./:=@,+%-]+(?: +[\w./:=@,+%-]+)*$/;
// A Doan call may quote an argument (`--note "…"`), but a quote holding $, a backtick, a backslash or a newline is shell
// syntax again.
const WORD = /(?:[\w./:=@,+%-]|"[^"$`\\\n]*"|'[^'$`\\\n]*')+/g;
const DOAN_ARGS = /^doan(?: +(?:[\w./:=@,+%-]|"[^"$`\\\n]*"|'[^'$`\\\n]*')+)+$/;
const RUNNERS = new Set(["npm", "pnpm", "yarn"]);
const TOOLCHAINS = new Set(["go", "cargo"]);
const DOAN: Readonly<Record<string, DoanAction>> = { check: "doan-check", ls: "doan-ls", active: "doan-active", render: "doan-render", export: "doan-export", open: "doan-open", play: "doan-play", work: "doan-work" };
const WORK = new Set(["start", "update", "done"]);
// The CLI's own session id rule (cli/internal/cli/play_args.go playSessionID).
export const PLAY_SESSION = /^[A-Za-z0-9_-]{1,128}$/;
// A preset id a record may keep (store.ts payload): the catalog's id characters, within the label limit.
export function presetId(value: unknown): value is string {
  return typeof value === "string" && value.length <= LIMITS.label && /^[a-z0-9-]+$/.test(value);
}
// knownPreset: main's memo of the catalog (designSkills.ts); a preset id is kept only when it holds it.
export function commandAction(command: string, knownPreset: (id: string) => boolean): CommandAction | null {
  const line = command.trim();
  const [tool, first, second] = line.split(/ +/);
  if (tool === "doan" && first !== undefined) return doanAction(line, knownPreset);
  if (!PLAIN.test(line) || tool === undefined) return null;
  const word = RUNNERS.has(tool) && first === "run" ? second : first;
  if (word !== "test" && word !== "build") return null;
  // `npm build` is no script run.
  if (RUNNERS.has(tool)) return tool === "npm" && first === "build" ? null : { action: word };
  return TOOLCHAINS.has(tool) ? { action: word } : null;
}
// Bare `doan` first and the command second, as the CLI takes it; arguments are never kept.
function doanAction(line: string, knownPreset: (id: string) => boolean): CommandAction | null {
  if (line.split(/ +/)[1] === "design-skill") return presetRead(line, knownPreset);
  if (!DOAN_ARGS.test(line)) return null;
  const words = line.match(WORD)!.slice(1);
  // Go's flag package prints help for -h, -help, --h and --help.
  if (words.some(word => /^--?(?:h|help)$/.test(word.replace(/["']/g, "")))) return null;
  const [name, sub] = words;
  const action = name !== undefined && Object.hasOwn(DOAN, name) ? DOAN[name]! : null;
  if (action === "doan-work") return sub !== undefined && WORK.has(sub) ? { action } : null;
  if (action === "doan-play") return sub !== undefined && (sub === "open" || PLAY_SESSION.test(sub)) ? { action } : null;
  return action ? { action } : null;
}
// `doan design-skill [<id>]` with --json before or after the id, nothing else; `--` is the app's own form.
function presetRead(line: string, knownPreset: (id: string) => boolean): CommandAction | null {
  if (!PLAIN.test(line)) return null;
  const words = line.split(/ +/).slice(2);
  const json = words.indexOf("--json");
  if (json >= 0) words.splice(json, 1);
  if (words.length === 0) return { action: "doan-presets" };
  const [id] = words;
  if (words.length !== 1 || id!.startsWith("-") || !presetId(id) || !knownPreset(id)) return null;
  return { action: "preset", preset: id };
}
