import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commandAction, PLAY_SESSION } from "./commandAction";

// The presets main's memo holds (designSkills.ts knownPreset).
const KNOWN = (id: string) => ["clarify", "polish"].includes(id);
const NONE = () => false;

describe("commandAction", () => {
  it.each([
    ["npm test", "test"],
    ["npm run test", "test"],
    ["npm test -- --run src/a.test.ts", "test"],
    ["pnpm test", "test"],
    ["yarn test", "test"],
    ["go test ./...", "test"],
    ["cargo test", "test"],
    ["npm run build", "build"],
    ["pnpm run build", "build"],
    ["yarn build", "build"],
    ["go build ./cli/cmd/doan", "build"],
    ["cargo build --release", "build"],
    ["  npm test  ", "test"],
  ])("names one test or build call: %s", (command, action) => {
    expect(commandAction(command, KNOWN)).toEqual({ action });
  });

  it.each([
    ["a compound command", "npm test && npm run build"],
    ["a command after cd", "cd app && npm test"],
    ["a pipe", "npm test 2>&1 | tail -20"],
    ["a sequence", "npm test; npm run build"],
    ["a redirect", "npm test > out.txt"],
    ["a subshell", "(npm test)"],
    ["a substitution", "npm test $(echo x)"],
    ["an environment prefix", "CI=1 npm test"],
    ["a shell wrapper", "bash -c 'npm test'"],
    ["quoted arguments", "npm test -- -t \"checkout\""],
    ["two lines", "npm test\nnpm run build"],
    ["a word that mentions test", "grep -r test src"],
    ["a word that mentions build", "ls build"],
    ["an echo", "echo npm test"],
    ["another script", "npm run test:unit"],
    ["another script that starts with build", "npm run build-docs"],
    ["npm's other subcommand", "npm install"],
    ["a script that only mentions test", "node scripts/test.mjs"],
    ["nothing", ""],
  ])("leaves %s generic", (_, command) => {
    expect(commandAction(command, KNOWN)).toBeNull();
  });
});

describe("commandAction: Doan commands", () => {
  it.each([
    ["doan check", "doan-check"],
    ["doan check --json", "doan-check"],
    ["doan ls", "doan-ls"],
    ["doan ls --json", "doan-ls"],
    ["doan active", "doan-active"],
    ["doan render .doan/canvases/a.html --frame x", "doan-render"],
    ["doan export .doan/canvases/a.html --frame x --out a.png", "doan-export"],
    ["doan open .doan/canvases/a.html --frame x", "doan-open"],
    ["doan play open .doan/canvases/a.html --frame x", "doan-play"],
    ["doan play s-1_A click .cta --render", "doan-play"],
    ["doan play s1 render", "doan-play"],
    ["doan work start .doan/canvases/a.html", "doan-work"],
    ["doan work update .doan/canvases/a.html --note \"Drawing the hero\"", "doan-work"],
    ["doan work update a.html --note 'x && y | z; w > v'", "doan-work"],
    ["doan work done a.html", "doan-work"],
    ["doan design-skill", "doan-presets"],
    ["doan design-skill --json", "doan-presets"],
    ["  doan ls  ", "doan-ls"],
  ])("names a bare Doan call: %s", (command, action) => {
    expect(commandAction(command, KNOWN)).toEqual({ action });
  });

  it.each([
    ["a quoted argument with $", "doan work update a.html --note \"cost $5\""],
    ["a quoted argument with a substitution", "doan work update a.html --note \"$(cat x)\""],
    ["a quoted argument with a backtick", "doan work update a.html --note \"`id`\""],
    ["a quoted argument with a backslash", "doan work update a.html --note \"a\\\"b\""],
    ["a single-quoted argument with $", "doan work update a.html --note '$HOME'"],
    ["an unclosed quote", "doan work update a.html --note \"x"],
    ["a quoted newline", "doan work update a.html --note \"x\ny\""],
    ["--help", "doan ls --help"],
    ["-h", "doan render -h"],
    ["-help", "doan check -help"],
    ["--h", "doan render --h"],
    ["a quoted --help", "doan ls \"--help\""],
    ["doan help", "doan help"],
    ["doan help ls", "doan help ls"],
    ["a flag before the command", "doan --json ls"],
    ["a work subcommand outside the list", "doan work foo a.html"],
    ["work with no subcommand", "doan work"],
    ["play with no session", "doan play"],
    ["a play session that is not an id", "doan play a.b click x"],
    ["a quoted play session", "doan play \"s1\" render"],
    ["cd first", "cd app && doan ls"],
    ["a pipe", "doan ls | head"],
    ["a sequence", "doan check; doan ls"],
    ["a redirect", "doan check > out.txt"],
    ["stderr into stdout", "doan check 2>&1"],
    ["a substitution", "doan render $(ls *.html)"],
    ["an environment prefix", "DOAN_RUNTIME=x doan ls"],
    ["a loop", "for f in a b; do doan render $f; done"],
    ["a comment", "doan play s1 click #cta"],
    ["an absolute path", "/usr/local/bin/doan ls"],
    ["a relative path", "./doan ls"],
    ["another executable", "doan2 ls"],
    ["upper case", "Doan ls"],
    ["the guide", "doan skill"],
    ["init", "doan init"],
    ["config", "doan config"],
    ["remove", "doan remove"],
    ["onboarding", "doan onboarding"],
    ["doan alone", "doan"],
    ["a tab", "doan\tls"],
  ])("leaves %s generic", (_, command) => {
    expect(commandAction(command, KNOWN)).toBeNull();
  });
});

describe("commandAction: preset reads", () => {
  it.each([
    "doan design-skill clarify",
    "doan design-skill clarify --json",
    "doan design-skill --json clarify",
    "  doan design-skill polish --json ",
  ])("names a read of a known preset: %s", command => {
    const [id] = command.match(/clarify|polish/)!;
    expect(commandAction(command, KNOWN)).toEqual({ action: "preset", preset: id });
  });

  it.each([
    ["an absolute path", "/Applications/Doan.app/Contents/Resources/bin/doan design-skill clarify"],
    ["a temp path with the same name", "/tmp/x/doan design-skill clarify"],
    ["--", "doan design-skill -- clarify"],
    ["another argument", "doan design-skill clarify extra"],
    ["two ids", "doan design-skill clarify polish"],
    ["--json twice", "doan design-skill --json clarify --json"],
    ["--help", "doan design-skill clarify --help"],
    ["--help alone", "doan design-skill --help"],
    ["-h alone", "doan design-skill -h"],
    ["-help alone", "doan design-skill -help"],
    ["--h alone", "doan design-skill --h"],
    ["a quoted id", "doan design-skill \"clarify\""],
    ["&&", "doan design-skill clarify && doan ls"],
    ["a redirect", "doan design-skill clarify > /tmp/x"],
    ["stderr into stdout", "doan design-skill clarify 2>&1"],
    ["a substitution", "doan design-skill $(echo clarify)"],
    ["env", "env doan design-skill clarify"],
    ["timeout", "timeout 10 doan design-skill clarify"],
    ["a line continuation", "doan design-skill \\\nclarify"],
    ["the guide", "doan skill"],
    ["another executable", "doan2 design-skill clarify"],
    ["upper case", "doan design-skill CLARIFY"],
    ["an unknown id", "doan design-skill unknown"],
  ])("leaves %s as no preset read", (_, command) => {
    expect(commandAction(command, KNOWN)).toBeNull();
  });

  it("names a preset only when main's memo holds its id", () => {
    expect(commandAction("doan design-skill clarify", KNOWN)).toEqual({ action: "preset", preset: "clarify" });
    expect(commandAction("doan design-skill clarify", id => id === "polish")).toBeNull();
    // An empty memo (the CLI failed since the app started) names no preset.
    expect(commandAction("doan design-skill clarify", NONE)).toBeNull();
    // The list needs no memo.
    expect(commandAction("doan design-skill --json", NONE)).toEqual({ action: "doan-presets" });
  });

  it("never asks the memo about an id the store would refuse", () => {
    const asked: string[] = [];
    const known = (id: string) => { asked.push(id); return true; };
    for (const command of ["doan design-skill Clarify", "doan design-skill a_b", "doan design-skill a.b", `doan design-skill ${"a".repeat(513)}`]) expect(commandAction(command, known)).toBeNull();
    expect(asked).toEqual([]);
  });
});

it("reads play session ids by the CLI's playSessionID rule", () => {
  expect(readFileSync(join(__dirname, "../../../../cli/internal/cli/play_args.go"), "utf8")).toContain(`playSessionID = regexp.MustCompile(\`${PLAY_SESSION.source}\`)`);
  expect(PLAY_SESSION.flags).toBe("");
});
