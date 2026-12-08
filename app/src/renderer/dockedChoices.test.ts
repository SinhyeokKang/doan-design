import { expect, test } from "vitest";
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { authStatus } from "../main/agentAuth/state";
import type { AuthState, Provider } from "../main/agentAuth/types";
import type { ConversationSummary } from "../main/conversation/summary";
import { dockedChoices, type DockedChoiceInput } from "./dockedChoices";
import { modelsKey } from "./dockedSupport";
import type { ModelOption } from "./homeComposer";

const ROOT = "/code/doan";
const A = "aaaaaaaa-0000-4000-8000-000000000001";
function status(provider: Provider) {
  const state: AuthState = { provider, generation: 1, verified: true, expired: false, connection: { provider, connectionId: "c", profile: provider, account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected" };
  return authStatus(state, { cli: "found", version: "supported", tools: "ready" }, 1);
}
const AUTH: AuthSnapshot = { revision: 1, providers: [status("claude")] };
const OPUS: ModelOption = { id: "opus", label: "Opus", default: true, efforts: ["medium", "high"] };
const SONNET: ModelOption = { id: "sonnet", label: "Sonnet", default: false, efforts: ["medium", "high"] };
const summary = (patch: Partial<ConversationSummary> = {}): ConversationSummary => ({
  conversationId: A, title: "t", owner: "doan", provider: "claude", model: "opus",
  fromHome: true, phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-10-30T00:00:00.000Z", preview: "p", ...patch,
});
const existing = (patch: Partial<DockedChoiceInput> = {}): DockedChoiceInput => ({
  mode: { kind: "existing", conversationId: A, provider: "claude" }, root: ROOT, pick: {}, auth: AUTH,
  models: { [modelsKey(ROOT, "claude", 1)]: { models: [OPUS, SONNET] } }, started: undefined, summary: summary(), prefs: null, defaults: null, ...patch,
});
const fresh = (patch: Partial<DockedChoiceInput> = {}): DockedChoiceInput => existing({ mode: { kind: "new", root: ROOT }, summary: undefined, ...patch });

test("a stored Claude default shows the default model with its stored effort and sends the default ID until a model is picked", () => {
  const stored = existing({ summary: summary({ model: "default", effort: "high" }) });
  expect(dockedChoices(stored)).toMatchObject({ model: "opus", sendModel: "default", effort: "high" });
  // A picked model no longer carries the default's stored effort.
  expect(dockedChoices({ ...stored, pick: { model: "opus" } })).toMatchObject({ model: "opus", sendModel: "opus", effort: null });
});

test("an existing conversation starts from its own model and effort; a new one from the provider's Last used", () => {
  expect(dockedChoices(existing({ summary: summary({ model: "sonnet", effort: "medium" }) }))).toMatchObject({ chosen: "claude", model: "sonnet", effort: "medium" });
  expect(dockedChoices(fresh({ prefs: { lastProvider: "claude", models: { claude: { model: "sonnet", effort: "medium" } } } }))).toMatchObject({ chosen: "claude", model: "sonnet", effort: "medium" });
});

test("an effort picked here wins over the stored one", () => {
  expect(dockedChoices(existing({ summary: summary({ effort: "high" }), pick: { effort: "medium" } }))).toMatchObject({ effort: "medium", modelPicked: { effortPicked: true } });
});

test("an existing conversation's permission is its own stored or started mode, sent and remembered only once known or picked", () => {
  const before = dockedChoices(existing({ summary: undefined }));
  expect(before).toMatchObject({ permissionMode: "default", runMode: undefined });
  expect(before.sentMode).toBeUndefined();
  expect(dockedChoices(existing({ summary: undefined, started: "plan" })).permissionMode).toBe("plan");
  const known = dockedChoices(existing({ summary: summary({ permissionMode: "acceptEdits" }) }));
  expect(known).toMatchObject({ stored: "acceptEdits", permissionMode: "acceptEdits", sentMode: "acceptEdits", runMode: null });
  expect(known.rememberedMode).toBeUndefined();
  expect(dockedChoices(existing({ pick: { permissionMode: "plan" } }))).toMatchObject({ permissionMode: "plan", rememberedMode: "plan" });
});

test("a new conversation's permission follows the provider's remembered mode and is sent and remembered", () => {
  expect(dockedChoices(fresh({ prefs: { permissions: { claude: "acceptEdits" } } }))).toMatchObject({ permissionMode: "acceptEdits", sentMode: "acceptEdits", rememberedMode: "acceptEdits", runMode: null });
});
