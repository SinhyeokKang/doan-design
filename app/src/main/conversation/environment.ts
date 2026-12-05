// Claude Code makes no prompt suggestion unless its rate-limit state is "allowed", and this variable set to true overrides
// that. Doan sets it on every Claude run; the login shell's own value wins, as the person's way to turn it off.
export function promptSuggestionEnv(shell: string | undefined): { CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: string } {
  return { CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: shell || "true" };
}
