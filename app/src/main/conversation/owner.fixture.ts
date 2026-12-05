import type { ConversationOwner, Provider } from "../agentAuth/types";
import type { PrepareRequest } from "./service";

// The Doan connection a test's prepared turn runs on: every conversation that takes a turn has one. A Claude run needs
// its organization to pin (runners.ts).
export function doanOwner<P extends Provider>(provider: P): Extract<ConversationOwner, { kind: "doan" }> & { provider: P } {
  return { kind: "doan", provider, connectionId: `${provider}-connection`, accountId: null, workspaceId: provider === "claude" ? "org-uuid-1" : null, profile: provider };
}
// A prepared turn's provider and owner: a start's own provider, else (a send) the fallback.
export function preparedRun(request: PrepareRequest, fallback: Provider): { runtime: Provider; owner: ReturnType<typeof doanOwner> } {
  const runtime = request.mode === "send" ? fallback : request.runtime;
  return { runtime, owner: doanOwner(runtime) };
}
