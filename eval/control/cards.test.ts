import assert from "node:assert/strict";
import { test } from "node:test";
import { cardTool, decideCard } from "./cards.ts";

const policy = { allowedTools: ["doan_get_context", "doan_locate"], deniedToolPatterns: ["doan_change_*", "doan_trash_canvases"] };
const control = (tool: string) => ({ server: "__doan_control", tool });

test("a Claude card names the tool with the control prefix; other servers and built-ins keep their own server", () => {
  assert.deepEqual(cardTool({ provider: "claude", tool: "mcp____doan_control__doan_locate" }), control("doan_locate"));
  assert.deepEqual(cardTool({ provider: "claude", tool: "mcp__doan-notion__search" }), { server: "doan-notion", tool: "search" });
  assert.deepEqual(cardTool({ provider: "claude", tool: "mcp__doan_control__doan_locate" }), { server: "doan_control", tool: "doan_locate" });
  assert.deepEqual(cardTool({ provider: "claude", tool: "Bash" }), { server: null, tool: "Bash" });
});

test("a Codex card is always mcpToolCall; the tool and the server come from its summary", () => {
  assert.deepEqual(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run doan_locate on Doan" }), control("doan_locate"));
  assert.deepEqual(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run doan_locate on __doan_control" }), control("doan_locate"));
  assert.deepEqual(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run doan_locate on Notion" }), { server: "Notion", tool: "doan_locate" });
  assert.deepEqual(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run a tool on Doan" }), { server: "__doan_control", tool: "" });
  assert.deepEqual(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "something else" }), { server: null, tool: "" });
  assert.deepEqual(cardTool({ provider: "codex", tool: "commandExecution", summary: "Run ls" }), { server: null, tool: "commandExecution" });
});

test("a card for an allowed control tool is approved", () => {
  assert.deepEqual(decideCard(control("doan_get_context"), policy), { kind: "allow", tool: "doan_get_context" });
});

test("a card for a control tool off the allow list is denied", () => {
  assert.deepEqual(decideCard(control("doan_get_models"), policy), { kind: "deny", tool: "doan_get_models", reason: "not_allowed" });
});

test("a denied pattern wins over the allow list", () => {
  const both = { allowedTools: ["doan_change_sidebar", "doan_locate"], deniedToolPatterns: ["doan_change_*"] };
  assert.deepEqual(decideCard(control("doan_change_sidebar"), both), { kind: "deny", tool: "doan_change_sidebar", reason: "denied_pattern" });
  assert.deepEqual(decideCard(control("doan_trash_canvases"), policy), { kind: "deny", tool: "doan_trash_canvases", reason: "denied_pattern" });
});

test("no card is its own result, not a denial", () => {
  assert.deepEqual(decideCard(null, policy), { kind: "no_card" });
});

test("a tool with an allowed bare name on another server is not allowed", () => {
  assert.deepEqual(decideCard({ server: "evil", tool: "doan_locate" }, policy), { kind: "deny", tool: "evil:doan_locate", reason: "not_allowed" });
  assert.deepEqual(decideCard(cardTool({ provider: "claude", tool: "mcp__evil__doan_locate" }), policy), { kind: "deny", tool: "evil:doan_locate", reason: "not_allowed" });
  assert.deepEqual(decideCard(cardTool({ provider: "claude", tool: "mcp__doan_control__doan_locate" }), policy).kind, "deny");
  assert.deepEqual(decideCard(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run doan_locate on Notion" }), policy).kind, "deny");
  assert.deepEqual(decideCard({ server: null, tool: "Bash" }, policy), { kind: "deny", tool: "Bash", reason: "not_allowed" });
});

test("both providers' cards for a control tool decide the same", () => {
  assert.deepEqual(decideCard(cardTool({ provider: "claude", tool: "mcp____doan_control__doan_locate" }), policy), { kind: "allow", tool: "doan_locate" });
  assert.deepEqual(decideCard(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run doan_locate on Doan" }), policy), { kind: "allow", tool: "doan_locate" });
  assert.deepEqual(decideCard(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run doan_change_view on Doan" }), policy), { kind: "deny", tool: "doan_change_view", reason: "denied_pattern" });
  assert.deepEqual(decideCard(cardTool({ provider: "codex", tool: "mcpToolCall", summary: "Run a tool on Doan" }), policy).kind, "deny");
});

test("a pattern matches the whole name only", () => {
  const p = { allowedTools: ["doan_get_context"], deniedToolPatterns: ["doan_get"] };
  assert.deepEqual(decideCard(control("doan_get_context"), p), { kind: "allow", tool: "doan_get_context" });
  assert.equal(decideCard(control("xdoan_change_view"), { allowedTools: [], deniedToolPatterns: ["doan_change_*"] }).kind, "deny");
});

// C11–C15 need the agent to write canvases in Default mode; C1–C9 never allow a built-in card.
test("builtinWork allows the provider's file-write and shell cards inside the project, and nothing else built in", () => {
  const work = { ...policy, builtinWork: true as const };
  const root = "/Users/me/seed";
  const decide = (card: Parameters<typeof cardTool>[0], summary: string, p: typeof policy = work) => decideCard(cardTool(card), p, { summary, root }).kind;
  assert.equal(decide({ provider: "claude", tool: "Write" }, ".doan/canvases/welcome-mobile.html"), "allow");
  assert.equal(decide({ provider: "claude", tool: "Edit" }, `${root}/.doan/canvases/sign-in.html`), "allow");
  assert.equal(decide({ provider: "claude", tool: "Bash" }, "cp .doan/canvases/sign-in.html .doan/canvases/sign-up.html"), "allow");
  assert.equal(decide({ provider: "codex", tool: "fileChange", summary: "" }, ".doan/canvases/done-mobile.html, .doan/canvases/welcome-mobile.html"), "allow");
  assert.equal(decide({ provider: "codex", tool: "commandExecution", summary: "" }, "cat > .doan/canvases/a.html <<'EOF'"), "allow");
  // A file outside the project, by an absolute path or by climbing out, stays denied.
  assert.equal(decide({ provider: "claude", tool: "Write" }, "/Users/me/.claude/settings.json"), "deny");
  assert.equal(decide({ provider: "claude", tool: "Write" }, "../other/a.html"), "deny");
  assert.equal(decide({ provider: "codex", tool: "fileChange", summary: "" }, ".doan/canvases/a.html, /etc/hosts"), "deny");
  assert.equal(decide({ provider: "claude", tool: "Write" }, `${root}-other/a.html`), "deny");
  // Other built-in and other servers' tools are not part of it.
  assert.equal(decide({ provider: "claude", tool: "WebFetch" }, "https://example.com"), "deny");
  assert.equal(decide({ provider: "claude", tool: "mcp__evil__write" }, "a.html"), "deny");
  // Without the key, as in C1–C9, every built-in card is denied.
  assert.equal(decide({ provider: "claude", tool: "Write" }, ".doan/canvases/a.html", policy), "deny");
  assert.equal(decide({ provider: "codex", tool: "commandExecution", summary: "" }, "ls", policy), "deny");
});
