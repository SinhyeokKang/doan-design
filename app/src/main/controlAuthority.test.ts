import { describe, expect, it } from "vitest";
import { ControlAuthority, controlGrant, controlTurn, requireAgentMessagePermission, type ControlRunner, type ControlTurn, type ControlTurnFacts } from "./controlAuthority";

const runner: ControlRunner = { root: "/repo", conversationId: "conversation-a", runnerId: "runner-a", provider: "codex" };
const turnA: ControlTurn = { turnId: "turn-a", permissionMode: "default" };
const facts = (over: Partial<ControlTurnFacts> = {}): ControlTurnFacts => ({ turnId: "turn-a", permissionMode: "default", accepted: true, busy: true, started: true, ended: false, ...over });

describe("controlGrant", () => {
  it("pins the runner's turn in progress at call start", () => {
    expect(controlGrant({ runner, turn: turnA })).toEqual({ ...runner, turnId: "turn-a", permissionMode: "default" });
  });
  it("refuses a call while no turn runs on the runner", () => {
    expect(() => controlGrant({ runner, turn: null })).toThrow("caller_expired");
  });
  it("refuses a call of a revoked runner", () => {
    expect(() => controlGrant(undefined)).toThrow("caller_expired");
  });
  it("refuses after an await once the runner's turn is no longer the pinned one", () => {
    expect(() => controlGrant({ runner, turn: { ...turnA, turnId: "turn-b" } }, "turn-a")).toThrow("caller_expired");
    expect(() => controlGrant({ runner, turn: null }, "turn-a")).toThrow("caller_expired");
    expect(controlGrant({ runner, turn: turnA }, "turn-a").turnId).toBe("turn-a");
  });
  it("gives a reused runner's turn that turn's permission mode", () => {
    expect(controlGrant({ runner, turn: { turnId: "turn-b", permissionMode: "plan" } }).permissionMode).toBe("plan");
  });
  it("returns a frozen snapshot", () => {
    expect(Object.isFrozen(controlGrant({ runner, turn: turnA }))).toBe(true);
  });
});

describe("controlTurn", () => {
  it("is in progress only after the provider's turn start signal", () => {
    expect(controlTurn(facts({ started: false }))).toBeNull();
    expect(controlTurn(facts())).toEqual({ turnId: "turn-a", permissionMode: "default" });
  });
  it("is not in progress before acceptance, after the end or once the turn stopped being busy", () => {
    expect(controlTurn(facts({ accepted: false }))).toBeNull();
    expect(controlTurn(facts({ busy: false }))).toBeNull();
    expect(controlTurn(facts({ ended: true }))).toBeNull();
  });
});

describe("ControlAuthority", () => {
  it("keeps one credential per runner across turns and judges each call by the turn running at its start", () => {
    let turn: ControlTurn | null = null;
    const authority = new ControlAuthority(), grant = authority.issue(runner, () => turn);
    // Discovery before the first turn: the connection is accepted, calls are refused without revoking.
    expect(authority.connection(grant.key)).not.toBeNull();
    expect(() => authority.authorize(grant.key)).toThrow("caller_expired");
    expect(grant.signal.aborted).toBe(false);
    turn = turnA;
    const first = authority.authorize(grant.key);
    expect(first.turnId).toBe("turn-a");
    turn = null;
    expect(() => authority.requireActive(first)).toThrow("caller_expired");
    expect(authority.connection(grant.key)).not.toBeNull();
    turn = { turnId: "turn-b", permissionMode: "acceptEdits" };
    // A call begun in turn A never gains turn B's authority.
    expect(() => authority.requireActive(first)).toThrow("caller_expired");
    const second = authority.authorize(grant.key);
    expect(second).toMatchObject({ turnId: "turn-b", permissionMode: "acceptEdits" });
    expect(() => authority.requireActive(second)).not.toThrow();
  });

  it("revokes by runner id and closes only that runner's connections", () => {
    const authority = new ControlAuthority();
    const first = authority.issue(runner, () => turnA);
    const second = authority.issue({ ...runner, conversationId: "conversation-b", runnerId: "runner-b" }, () => turnA);
    expect(first.key).not.toBe(second.key);
    expect(first.key).toMatch(/^[a-f0-9]{64}$/);
    const issued = authority.authorize(first.key);
    authority.revokeRunner("runner-a");
    expect(first.signal.aborted).toBe(true);
    expect(authority.connection(first.key)).toBeNull();
    expect(() => authority.authorize(first.key)).toThrow("caller_expired");
    expect(() => authority.requireActive(issued)).toThrow("caller_expired");
    expect(authority.authorize(second.key).conversationId).toBe("conversation-b");
    authority.close();
    expect(second.signal.aborted).toBe(true);
  });

  it("replaces a runner's earlier credential when the same runner issues again", () => {
    const authority = new ControlAuthority();
    const old = authority.issue(runner, () => turnA), next = authority.issue(runner, () => turnA);
    expect(old.signal.aborted).toBe(true);
    expect(authority.authorize(next.key).runnerId).toBe("runner-a");
  });

  it("rejects a caller naming another runner's identity", () => {
    const authority = new ControlAuthority(), grant = authority.issue(runner, () => turnA), issued = authority.authorize(grant.key);
    expect(() => authority.requireActive({ ...issued, conversationId: "conversation-b" })).toThrow("caller_expired");
    expect(() => authority.requireActive({ ...issued, runnerId: "runner-x" })).toThrow("caller_expired");
  });

  it("does not issue new authority after app shutdown", () => {
    const authority = new ControlAuthority();
    authority.close();
    expect(() => authority.issue(runner, () => turnA)).toThrow("app_closing");
  });
});

it("keeps the executing Plan turn's message restriction whatever the turn source later reports for another turn", () => {
  let turn: ControlTurn = { turnId: "turn-a", permissionMode: "plan" };
  const authority = new ControlAuthority(), grant = authority.issue(runner, () => turn);
  const issued = authority.authorize(grant.key);
  turn = { turnId: "turn-b", permissionMode: "bypass" };
  expect(() => requireAgentMessagePermission(issued.permissionMode)).toThrow("plan_mode");
  expect(() => requireAgentMessagePermission("default")).not.toThrow();
});
