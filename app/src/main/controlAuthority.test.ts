import { describe, expect, it } from "vitest";
import { ControlAuthority, requireAgentMessagePermission, type ControlCaller, type ControlPhase } from "./controlAuthority";

const caller: ControlCaller = { root: "/repo", conversationId: "conversation-a", runnerId: "runner-a", turnId: "turn-a", provider: "codex" };

describe("issuing-turn control authority", () => {
  it("permits discovery before acceptance but denies domain calls until the issued turn is active", () => {
    let phase: ControlPhase = "pending";
    const authority = new ControlAuthority();
    const grant = authority.issue(caller, () => phase);
    expect(authority.connection(grant.key)?.caller).toEqual(caller);
    expect(() => authority.authorize(grant.key)).toThrow("caller_pending");
    phase = "active";
    expect(authority.authorize(grant.key)).toEqual(caller);
  });

  it("expires a stopped or finished turn and never promotes its old connection into a later turn", () => {
    let phase: ControlPhase = "active";
    const authority = new ControlAuthority();
    const old = authority.issue(caller, () => phase);
    phase = "expired";
    expect(() => authority.authorize(old.key)).toThrow("caller_expired");
    expect(old.signal.aborted).toBe(true);
    phase = "active";
    expect(() => authority.authorize(old.key)).toThrow("caller_expired");
    const next = authority.issue({ ...caller, turnId: "turn-b" }, () => "active");
    expect(authority.authorize(next.key).turnId).toBe("turn-b");
    expect(authority.connection(old.key)).toBeNull();
  });

  it("keeps concurrent runners separate and revokes only the exact issued grant", () => {
    const authority = new ControlAuthority();
    const first = authority.issue(caller, () => "active");
    const second = authority.issue({ ...caller, conversationId: "conversation-b", runnerId: "runner-b" }, () => "active");
    expect(first.key).not.toBe(second.key);
    expect(first.key).toMatch(/^[a-f0-9]{64}$/);
    authority.revoke(first.key);
    expect(() => authority.authorize(first.key)).toThrow("caller_expired");
    expect(authority.authorize(second.key).conversationId).toBe("conversation-b");
    authority.close();
    expect(second.signal.aborted).toBe(true);
    expect(() => authority.authorize(second.key)).toThrow("caller_expired");
  });

  it("pins identity to a snapshot and revokes earlier grants on the same runner", () => {
    const authority = new ControlAuthority();
    const source = { ...caller };
    const old = authority.issue(source, () => "active");
    source.turnId = "substituted";
    expect(authority.authorize(old.key).turnId).toBe("turn-a");
    const next = authority.issue({ ...caller, turnId: "turn-b" }, () => "active");
    expect(old.signal.aborted).toBe(true);
    authority.revoke(old.key);
    expect(authority.authorize(next.key).turnId).toBe("turn-b");
  });

  it("does not issue new authority after app shutdown", () => {
    const authority = new ControlAuthority();
    authority.close();
    expect(() => authority.issue(caller, () => "active")).toThrow("app_closing");
  });

  it("a late earlier turn ending cannot revoke the next turn or a different conversation", () => {
    const authority = new ControlAuthority();
    const old = authority.issue(caller, () => "active");
    const next = authority.issue({ ...caller, runnerId: "runner-next", turnId: "turn-b" }, () => "active");
    const other = authority.issue({ ...caller, conversationId: "conversation-b", runnerId: "runner-other" }, () => "active");
    authority.revokeTurn(caller.conversationId, caller.turnId);
    expect(old.signal.aborted).toBe(true);
    expect(authority.authorize(next.key).turnId).toBe("turn-b");
    expect(authority.authorize(other.key).conversationId).toBe("conversation-b");
  });
});


it("rechecks an issued caller before delayed mutation admission and rejects copied or expired authority", () => {
  const authority = new ControlAuthority();
  const grant = authority.issue(caller, () => "active"), issued = authority.authorize(grant.key);
  expect(() => authority.requireActive(issued)).not.toThrow();
  expect(() => authority.requireActive({ ...issued })).toThrow("caller_expired");
  authority.revoke(grant.key);
  expect(() => authority.requireActive(issued)).toThrow("caller_expired");
});


it("keeps the issuing Plan turn's message restriction after the person's next-send mode changes", () => {
  const source: ControlCaller = { ...caller, permissionMode: "plan" };
  const authority = new ControlAuthority(), issued = authority.issue(source, () => "active");
  source.permissionMode = "bypass";
  expect(() => requireAgentMessagePermission(authority.authorize(issued.key).permissionMode)).toThrow("plan_mode");
  expect(() => requireAgentMessagePermission("default")).not.toThrow();
});
