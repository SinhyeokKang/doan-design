import { expect, test } from "vitest";
import { INSTALL_URLS, parseExternalTarget } from "./settings";

test("only the fixed install pages can be opened", () => {
  expect(parseExternalTarget({ target: "claude" })).toBe("claude");
  expect(parseExternalTarget({ target: "codex" })).toBe("codex");
  expect(parseExternalTarget({ target: "grok" })).toBe("grok");
  expect(parseExternalTarget({ target: "cursor" })).toBeNull();
  expect(parseExternalTarget({ target: "copilot" })).toBe("copilot");
  expect(parseExternalTarget({ target: "antigravity" })).toBe("antigravity");
  for (const bad of [{ target: "https://example.com" }, { target: "claude", url: "x" }, "claude", null, { target: "toString" }]) expect(parseExternalTarget(bad)).toBeNull();
  expect(INSTALL_URLS).toEqual({
    claude: "https://code.claude.com/docs/en/setup", codex: "https://learn.chatgpt.com/docs/codex/cli",
    antigravity: "https://antigravity.google/docs/getting-started?tab=cli",
    grok: "https://x.ai/build",
    copilot: "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli",
  });
});
