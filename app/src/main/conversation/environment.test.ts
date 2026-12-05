import { expect, test } from "vitest";
import { promptSuggestionEnv } from "./environment";
// Claude Code makes no suggestion near a usage limit unless this is true, so Doan turns it on; the login shell's own
// value wins.
test("a Claude run gets the login shell's CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION, or true", () => {
  expect(promptSuggestionEnv(undefined)).toEqual({ CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "true" });
  expect(promptSuggestionEnv("")).toEqual({ CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "true" });
  for (const value of ["false", "0", "true"]) expect(promptSuggestionEnv(value)).toEqual({ CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: value });
});
