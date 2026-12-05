import { describe, expect, it } from "vitest";
import { commandAction } from "./commandAction";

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
    expect(commandAction(command)).toBe(action);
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
    expect(commandAction(command)).toBeNull();
  });
});
