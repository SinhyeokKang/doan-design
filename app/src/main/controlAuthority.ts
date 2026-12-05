import { randomBytes } from "node:crypto";
import type { Provider } from "./agentAuth/types";
import type { PermissionModeId } from "./conversation/permissionMode";

export interface ControlRunner { root: string; conversationId: string; runnerId: string; provider: Provider }
export interface ControlTurn { turnId: string; permissionMode: PermissionModeId }
export interface ControlCaller extends ControlRunner { turnId: string; permissionMode?: PermissionModeId }
export interface ControlMcpServer { command: string; args: string[]; env: Record<string, string> }
export interface ControlCredential { key: string; signal: AbortSignal }
// A conversation turn as the service sees it. started: the provider's own turn start signal for this turn arrived.
// ended: anything that ends the turn's authority (its end, a Stop, a close, a failed write, quitting).
export interface ControlTurnFacts { turnId: string; permissionMode: PermissionModeId; accepted: boolean; busy: boolean; started: boolean; ended: boolean }
interface Grant { runner: Readonly<ControlRunner>; turn: () => ControlTurn | null; controller: AbortController }

// A Plan turn's agent may not message, start, stop or reorder another conversation's work.
export function requireAgentMessagePermission(mode: PermissionModeId | undefined): void {
  if (mode === "plan") throw new Error("plan_mode");
}

// The turn a control call may act for: none before the provider started it, so a late call of the previous turn cannot
// pass as the next one's.
export function controlTurn(facts: ControlTurnFacts): ControlTurn | null {
  return facts.accepted && facts.busy && facts.started && !facts.ended ? { turnId: facts.turnId, permissionMode: facts.permissionMode } : null;
}

// A call is pinned to the runner's turn in progress at its start; after an await (pinned) that turn must still be the
// runner's current one. A refusal never revokes the runner's credential.
export function controlGrant(runner: { runner: ControlRunner; turn: ControlTurn | null } | undefined, pinned?: string): Readonly<ControlCaller> {
  const turn = runner?.turn;
  if (!runner || !turn || (pinned !== undefined && turn.turnId !== pinned)) throw new Error("caller_expired");
  return Object.freeze({ ...runner.runner, turnId: turn.turnId, permissionMode: turn.permissionMode });
}

// One credential per runner for the runner's life; every call is judged by the runner's turn at that moment.
export class ControlAuthority {
  private grants = new Map<string, Grant>();
  private closed = false;

  // Replaces a runner's preceding credential without granting authority to its old connections.
  issue(runner: ControlRunner, turn: () => ControlTurn | null): ControlCredential {
    if (this.closed) throw new Error("app_closing");
    this.revokeRunner(runner.runnerId);
    const key = randomBytes(32).toString("hex"), controller = new AbortController();
    this.grants.set(key, { runner: Object.freeze({ ...runner }), turn, controller });
    return { key, signal: controller.signal };
  }

  // A live runner's connection and tool listing are allowed between turns too.
  connection(key: string): { signal: AbortSignal } | null {
    const grant = this.grants.get(key);
    return grant ? { signal: grant.controller.signal } : null;
  }

  // At a call's start: the caller fixed to the runner's turn in progress.
  authorize(key: string): Readonly<ControlCaller> {
    const grant = this.grants.get(key);
    return controlGrant(grant && { runner: grant.runner, turn: grant.turn() });
  }

  // After an awaited step: the same runner must still be on the caller's turn.
  requireActive(caller: Readonly<ControlCaller>): void {
    const grant = [...this.grants.values()].find(g => g.runner.runnerId === caller.runnerId);
    const same = grant && grant.runner.conversationId === caller.conversationId && grant.runner.root === caller.root && grant.runner.provider === caller.provider;
    controlGrant(same ? { runner: grant.runner, turn: grant.turn() } : undefined, caller.turnId);
  }

  // Revocation closes only the connections carrying this exact credential.
  revoke(key: string): void {
    const grant = this.grants.get(key); this.grants.delete(key); grant?.controller.abort();
  }

  // A runner's exit or close; a later runner of the same conversation keeps its own credential.
  revokeRunner(runnerId: string): void {
    for (const [key, grant] of this.grants) if (grant.runner.runnerId === runnerId) this.revoke(key);
  }

  // App shutdown revokes all outstanding grants.
  close(): void { this.closed = true; for (const key of this.grants.keys()) this.revoke(key); }
}
