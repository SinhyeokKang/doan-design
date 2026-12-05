import { randomBytes } from "node:crypto";
import type { Provider } from "./agentAuth/types";
import type { PermissionModeId } from "./conversation/permissionMode";

export interface ControlCaller { root: string; conversationId: string; runnerId: string; turnId: string; provider: Provider; permissionMode?: PermissionModeId }
export interface ControlMcpServer { command: string; args: string[]; env: Record<string, string> }
export type ControlPhase = "pending" | "active" | "expired";
interface Grant { caller: Readonly<ControlCaller>; phase(): ControlPhase; controller: AbortController }
export interface ControlCredential { key: string; signal: AbortSignal }

// Rejects agent-origin conversation requests from an issuing Plan turn.
export function requireAgentMessagePermission(mode: PermissionModeId | undefined): void {
  if (mode === "plan") throw new Error("plan_mode");
}

// Keeps every connection bound to the runner and turn that issued its credential.
export class ControlAuthority {
  private grants = new Map<string, Grant>();
  private closed = false;

  // Replaces a runner's preceding credential without granting authority to its old connections.
  issue(caller: ControlCaller, phase: () => ControlPhase, permission?: () => PermissionModeId): ControlCredential {
    if (this.closed) throw new Error("app_closing");
    for (const [key, grant] of this.grants) if (grant.caller.runnerId === caller.runnerId) this.revoke(key);
    const key = randomBytes(32).toString("hex"), controller = new AbortController();
    this.grants.set(key, { caller: Object.freeze(permission ? { ...caller, get permissionMode() { return permission(); } } : { ...caller }), phase, controller });
    return { key, signal: controller.signal };
  }

  // Pending turns may discover schemas; expired turns cannot establish or retain a connection.
  connection(key: string): { caller: Readonly<ControlCaller>; signal: AbortSignal } | null {
    const grant = this.grants.get(key);
    if (!grant) return null;
    if (grant.phase() === "expired") { this.revoke(key); return null; }
    return { caller: grant.caller, signal: grant.controller.signal };
  }

  // Domain calls require the fixed issuing turn to remain accepted and active.
  authorize(key: string): Readonly<ControlCaller> {
    const connection = this.connection(key);
    if (!connection) throw new Error("caller_expired");
    if (this.grants.get(key)?.phase() !== "active") throw new Error("caller_pending");
    return connection.caller;
  }

  // Admission after an awaited inspection requires the original live grant object, never reconstructed caller fields.
  requireActive(caller: Readonly<ControlCaller>): void {
    for (const [key, grant] of this.grants) if (grant.caller === caller) { this.authorize(key); return; }
    throw new Error("caller_expired");
  }

  // Revocation closes only the connections carrying this exact credential.
  revoke(key: string): void {
    const grant = this.grants.get(key); this.grants.delete(key); grant?.controller.abort();
  }

  // An earlier turn's exit never revokes a later turn on the same conversation.
  revokeTurn(conversationId: string, turnId: string): void {
    for (const [key, grant] of this.grants) if (grant.caller.conversationId === conversationId && grant.caller.turnId === turnId) this.revoke(key);
  }

  // App shutdown revokes all outstanding grants.
  close(): void { this.closed = true; for (const key of this.grants.keys()) this.revoke(key); }
}
