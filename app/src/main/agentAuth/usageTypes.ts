// Type-only: the renderer imports these, so nothing here may become a value import.
import type { AuthAttempt, AuthErrorCode, AuthPhase, Provider, Readiness } from "./types";

// id is the provider's own key; label is Doan's English name, and "Weekly" marks the overall weekly window. limited is
// set only when the provider says the limit is reached, never inferred from usedPercent.
export interface UsageWindow { id: string; label: string; group?: string; periodMins?: number; usedPercent: number; resetsAt?: number /* epoch ms */; limited?: true }
// unlimited: every window the provider reports is unlimited; windows is then empty.
export type UsageReading =
  | { status: "ok"; windows: UsageWindow[]; unlimited?: true; readAt: number }
  | { status: "unavailable"; reason: "not_supported" | "no_plan_limits" | "read_failed"; readAt: number };
// A connection that can't be used, as much of it as its Settings > Agents row is worded from (agentAuthView
// connectionLine): no attempt ID, account or error detail.
export interface UsageBlock { readiness: Extract<Readiness, { ready: false }>; phase: AuthPhase; error?: AuthErrorCode; attempt?: AuthAttempt["kind"] }
// What the app window receives. A connection that can't be used carries its block instead of a read.
export interface UsageEntry { provider: Provider; reading?: UsageReading; inFlight: boolean; blocked?: UsageBlock }
// What may start a read. A turn end counts only for a Doan connection's conversation; limit: the usage limit stopped
// that turn, and the read tells when it resets.
export type UsageTrigger =
  | { kind: "start" | "signIn" | "open" | "refresh" }
  | { kind: "turnEnd"; owner: "doan" | "legacy-external"; limit?: true };
