// What one shell call is, when its own text says so: a test run or a build. Only a single call of a known tool counts;
// any shell syntax (&&, |, ;, redirects, quotes, $, an env prefix) or a word merely naming test or build is null.
export type CommandAction = "test" | "build";
const PLAIN = /^[\w./:=@,+%-]+(?: +[\w./:=@,+%-]+)*$/;
const RUNNERS = new Set(["npm", "pnpm", "yarn"]);
const TOOLCHAINS = new Set(["go", "cargo"]);
export function commandAction(command: string): CommandAction | null {
  const line = command.trim();
  if (!PLAIN.test(line)) return null;
  const [tool, first, second] = line.split(/ +/);
  if (tool === undefined) return null;
  const word = RUNNERS.has(tool) && first === "run" ? second : first;
  if (word !== "test" && word !== "build") return null;
  // `npm build` is no script run.
  if (RUNNERS.has(tool)) return tool === "npm" && first === "build" ? null : word;
  return TOOLCHAINS.has(tool) ? word : null;
}
