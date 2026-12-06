import { describe, expect, it, vi } from "vitest";
import type { OnboardingRequest, OnboardingResponse, OnboardingState } from "../../formats/types";
import { validateOnboardingResponse } from "../../formats/validate";
import { AUTH_CHANNELS, AuthIpc, type AuthBackend, type AuthSnapshot } from "../agentAuth/ipc";
import { initialAuthState, transition } from "../agentAuth/state";
import { PROVIDERS, type AccountConnection, type AuthEvent, type AuthState, type Provider, type ToolFacts } from "../agentAuth/types";
import type { CheckOutcome } from "../agentAuth/manager";
import { ONBOARDING_CHANNELS, OnboardingService, rendererRequest, type OnboardingProjects } from "./service";

const MAIN = 7;
// Shared across setups so a second service, like an app restart, never repeats a session id.
let ids = 0;
const TOKEN = "t".repeat(64);
const ready: ToolFacts = { cli: "found", version: "supported", tools: "ready" };
const claude: AccountConnection = { provider: "claude", connectionId: "conn-secret", profile: "claude", account: { id: "acct-secret", workspace: "org-1", email: "ada@example.com", displayName: "Ada" } };

// A backend whose states move only through agent-auth's real transitions, like AuthManager's.
function backend() {
  const states = new Map<Provider, AuthState>(PROVIDERS.map(p => [p, initialAuthState(p, null)]));
  let ids = 0;
  let changed = () => {};
  const apply = (provider: Provider, event: AuthEvent) => {
    const result = transition(states.get(provider)!, event);
    if (result.ok && result.outcome === "applied") { states.set(provider, result.state); changed(); }
    return result;
  };
  const started = (provider: Provider, event: AuthEvent) => {
    const result = apply(provider, event);
    return result.ok ? { ok: true as const, attemptId: "attemptId" in event ? event.attemptId : "", done: Promise.resolve(result.state) } : { ok: false as const, reason: result.reason, state: result.state };
  };
  const running = new Set<Provider>();
  // A check's outcome arrives after its result and any write-back, as AuthManager reports it.
  const outcomes = new Map<string, (outcome: CheckOutcome) => void>();
  const api: AuthBackend = {
    state: provider => states.get(provider)!,
    check: vi.fn(async provider => {
      const result = started(provider, { type: "check", attemptId: `check-${++ids}` });
      return result.ok ? { ...result, outcome: new Promise<CheckOutcome>(resolve => outcomes.set(result.attemptId, resolve)) } : result;
    }),
    signIn: vi.fn(async (provider, owner, options) => {
      if (states.get(provider)!.attempt?.kind === "signIn" || [...states.values()].some(s => s.attempt && s.attempt.kind !== "check")) return { ok: false as const, reason: "busy" as const, state: states.get(provider)! };
      if (running.has(provider) && !options.stop) return { ok: false as const, reason: "stop_required" as const, state: states.get(provider)! };
      return started(provider, { type: "signIn", attemptId: `sign-${++ids}`, owner });
    }),
    cancel: vi.fn(async (provider, attemptId, owner) => apply(provider, { type: "cancel", attemptId, owner })),
    submitCode: vi.fn(() => ({ ok: true as const })),
    signOut: vi.fn(async (provider, options) => started(provider, { type: "signOut", attemptId: `out-${++ids}`, running: false, stop: options.stop === true })),
  };
  const checked = (attemptId: string, outcome: CheckOutcome) => outcomes.get(attemptId)!(outcome);
  return { api, apply, states, running, checked, onChange(listener: () => void) { changed = listener; } };
}

// Folder work as the projects module answers it; paths under /gone, /taken and /nowhere stand for the disk's answers.
function fakeProjects(): OnboardingProjects & { [K in keyof OnboardingProjects]: ReturnType<typeof vi.fn> } {
  return {
    folder: vi.fn(async (path: string) => path.startsWith("/gone") ? null : path),
    // /tmp stands for a symlinked parent: the plan keeps its canonical spelling.
    destination: vi.fn(async (path: string): Promise<{ state: "absent"; path: string } | { state: "exists" | "no_parent" | "inside_project" }> =>
      path.startsWith("/taken") ? { state: "exists" } : path.startsWith("/nowhere") ? { state: "no_parent" } : { state: "absent", path: path.replace(/^\/tmp\//, "/private/tmp/") }),
    present: vi.fn(async () => true),
    inspectPath: vi.fn(async (path: string) => ({ ok: true as const, candidates: [{ path, changes: [] }] })),
    inspectUrl: vi.fn(async () => []),
    select: vi.fn(async (path: string) => ({ ok: true as const, root: path })),
    clone: vi.fn(async (_url: string, destination: string) => ({ ok: true as const, root: destination })),
    checkout: vi.fn(async (_url: string, destination: string) => ({ ok: true as const, path: destination })),
    confirm: vi.fn(async (root: string) => ({ ok: true as const, root })),
    saveCompletion: vi.fn(() => ({ ok: true as const })),
  };
}

function setup(options: { completed?: boolean; auth?: boolean; owner?: number | null; read?: () => Promise<AuthSnapshot>; facts?: ToolFacts } = {}) {
  const b = backend();
  const openExternal = vi.fn(async (_url: string) => {});
  const published: OnboardingState[] = [];
  let service: OnboardingService | undefined;
  const ipc = new AuthIpc({ backend: b.api, probe: async () => options.facts ?? ready, openExternal, publish: snapshot => service?.authChanged(snapshot), prompt: vi.fn() });
  b.onChange(() => ipc.changed());
  const auth = options.auth === false ? null : options.read ? { read: options.read, latest: () => ipc.latest(), handle: ipc.handle.bind(ipc), check: ipc.check.bind(ipc) } : ipc;
  let completed = options.completed ?? false;
  const projects = fakeProjects();
  service = new OnboardingService({
    auth, mainOwner: () => options.owner === undefined ? MAIN : options.owner, completed: () => completed,
    publish: state => published.push(state), newId: () => `id-${++ids}`, snapshotWaitMs: 50, projects, quickReplyMs: 50,
  });
  const ask = async (request: Record<string, unknown>): Promise<OnboardingResponse> => {
    const response = await service!.answer({ v: 2, token: TOKEN, ...request } as OnboardingRequest);
    expect(validateOnboardingResponse(response), JSON.stringify(validateOnboardingResponse.errors ?? response)).toBe(true);
    return response;
  };
  const prompt = (provider: Provider, attemptId: string, url = `https://example.com/${attemptId}`) => {
    const event = { provider, attemptId, owner: MAIN, url };
    ipc.prompted(event); service!.prompted(event);
  };
  // A connected, checked Claude: the one ready agent onboarding needs.
  const makeReady = () => { b.states.set("claude", { ...initialAuthState("claude", claude), verified: true }); ipc.changed(); };
  return { b, ipc, service, ask, published, openExternal, prompt, projects, ready: makeReady, complete(value: boolean) { completed = value; } };
}

async function session(t: ReturnType<typeof setup>): Promise<string> {
  const started = await t.ask({ op: "start" });
  if (!started.ok || started.op !== "start") throw new Error("start failed");
  return started.result.sessionId;
}
function operation(response: OnboardingResponse) {
  if (!response.ok || !("operation" in response.result)) throw new Error(`no operation: ${JSON.stringify(response)}`);
  return response.result.operation;
}
function state(response: OnboardingResponse): OnboardingState {
  if (!response.ok || !("sessionId" in response.result)) throw new Error(`no state: ${JSON.stringify(response)}`);
  return response.result;
}

describe("onboarding session", () => {
  it("public reads omit separate plans while inspect replay and window reads retain them", async () => {
    const t = setup({ auth: false }), sessionId = await session(t);
    const path = "/work/source", doanFolder = "/work/design", url = "https://github.com/acme/studio";
    t.projects.previewSeparate = vi.fn(async () => ({
      repositories: [{ remote: "acme/studio", names: ["origin"] }],
      plan: { path, doanFolder, remote: "acme/studio", newFolder: true, existingProject: false, changes: [".git/info/doan-source" as const] },
    }));
    const local = { op: "project_inspect", path, doanFolder, sourceRemote: "acme/studio", sessionId, requestId: "local" };
    const implicit = { op: "project_inspect", path, doanFolder, sessionId, requestId: "implicit" };
    const cloned = { op: "project_inspect", url, destination: path, doanFolder, sessionId, requestId: "clone" };
    const ordinary = operation(await t.ask({ op: "project_inspect", sessionId, requestId: "ordinary", url, destination: "/work/app" }));
    const localOp = operation(await t.ask(local));
    expect(t.projects.previewSeparate).toHaveBeenLastCalledWith(path, doanFolder, "acme/studio", undefined);
    const implicitOp = operation(await t.ask(implicit));
    expect(t.projects.previewSeparate).toHaveBeenLastCalledWith(path, doanFolder, undefined, undefined);
    expect(localOp.inspection?.candidates[0]?.sourceRemote).toBe("acme/studio");
    expect(implicitOp.inspection?.candidates[0]?.sourceRemote).toBe("acme/studio");
    const cloneOp = operation(await t.ask(cloned));
    expect(cloneOp.inspection?.clone?.doanFolder).toBe(doanFolder);
    for (const original of [localOp, implicitOp, cloneOp]) {
      const stripped = { ...original, inspection: { inspectionId: original.inspection!.inspectionId, candidates: [] } };
      for (const request of [{ op: "start" }, { op: "status", sessionId }, { op: "status", sessionId, operationId: original.operationId }]) {
        expect(state(await t.ask(request)).operations).toContainEqual(stripped);
      }
      expect(operation(await t.ask({ op: "cancel", sessionId, requestId: "cancel-" + original.requestId, operationId: original.operationId }))).toEqual(stripped);
      expect(state(await t.service.answerWindow({ op: "start", v: 2, token: TOKEN })).operations).toContainEqual(original);
    }
    expect(state(await t.ask({ op: "start" })).operations).toContainEqual(ordinary);
    expect(operation(await t.ask(local))).toEqual(localOp);
    expect(operation(await t.ask(implicit))).toEqual(implicitOp);
    expect(operation(await t.ask(cloned))).toEqual(cloneOp);
  });

  it("refuses separate clone with path_unavailable when previewSeparate throws", async () => {
    const t = setup({ auth: false }), sessionId = await session(t);
    const path = "/work/source", doanFolder = "/work/design", url = "https://github.com/acme/studio";
    const preview = vi.fn(async () => ({
      repositories: [{ remote: "acme/studio", names: ["origin"] }],
      plan: { path, doanFolder, remote: "acme/studio", newFolder: true, existingProject: false, changes: [".git/info/doan-source" as const] },
    }));
    t.projects.previewSeparate = preview;
    const inspected = operation(await t.ask({ op: "project_inspect", url, destination: path, doanFolder, sessionId, requestId: "inspect-clone" }));
    preview.mockRejectedValueOnce(Object.assign(new Error("EACCES"), { code: "EACCES" }));
    const reply = await t.ask({ op: "project_clone", sessionId, requestId: "clone-eacces", inspectionId: inspected.inspection!.inspectionId, destination: path, doanFolder });
    expect(reply).toEqual({ v: 2, ok: false, error: { code: "path_unavailable", message: expect.any(String) } });
  });

  it("starts without a project and answers secret-free agent statuses", async () => {
    const t = setup();
    t.b.states.set("claude", initialAuthState("claude", claude));
    const started = state(await t.ask({ op: "start" }));
    expect(started).toMatchObject({ revision: 0, completed: false, project: null, operations: [] });
    expect(started.agents?.providers.map(p => p.provider)).toEqual([...PROVIDERS]);
    expect(started.agents?.providers[0]).toEqual({ provider: "claude", phase: "connected", readiness: { ready: false, cause: "unverified", action: "retry" }, error: null, actions: ["retry", "signOut"] });
    expect(JSON.stringify(started)).not.toMatch(/ada@example.com|"Ada"|acct-secret|conn-secret|attempt/);
  });

  it("reuses the session on every start, and a new app process makes the old one stale", async () => {
    const t = setup();
    const id = await session(t);
    expect(state(await t.ask({ op: "start" })).sessionId).toBe(id);
    expect(state(await t.ask({ op: "status", sessionId: id })).sessionId).toBe(id);
    const restarted = setup();
    expect(await restarted.ask({ op: "status", sessionId: id })).toEqual({ v: 2, ok: false, error: { code: "session_stale", message: expect.any(String) } });
    expect(await restarted.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" })).toMatchObject({ ok: false, error: { code: "session_stale" } });
    expect(restarted.b.api.signIn).not.toHaveBeenCalled();
  });

  it("answers completion from the marker and keeps writes open after it", async () => {
    const t = setup({ completed: true });
    const id = await session(t);
    expect(state(await t.ask({ op: "status", sessionId: id })).completed).toBe(true);
    expect(operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "codex" }))).toMatchObject({ kind: "sign_in", state: "pending" });
    expect(state(await t.ask({ op: "start" })).completed).toBe(true);
  });

  it("reports unreadable account storage as null agents and refuses auth writes", async () => {
    const t = setup({ auth: false });
    const id = await session(t);
    expect(state(await t.ask({ op: "status", sessionId: id })).agents).toBeNull();
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" })).toMatchObject({ ok: false, error: { code: "auth_unavailable" } });
    expect(await t.ask({ op: "check", sessionId: id, requestId: "r2", provider: "claude" })).toMatchObject({ ok: false, error: { code: "auth_unavailable" } });
  });

  it("does not wait past its limit for the first tool probe", async () => {
    const t = setup({ read: () => new Promise<AuthSnapshot>(() => {}) });
    const before = Date.now();
    const started = state(await t.ask({ op: "start" }));
    expect(Date.now() - before).toBeLessThan(1000);
    expect(started.agents?.providers).toHaveLength(PROVIDERS.length);
  });

  it("narrows status to one operation and refuses an unknown one", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" }));
    await t.ask({ op: "check", sessionId: id, requestId: "r2", provider: "codex" });
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations).toEqual([op]);
    expect(await t.ask({ op: "status", sessionId: id, operationId: "nope" })).toMatchObject({ ok: false, error: { code: "operation_not_found" } });
  });
});

describe("sign-in through the session", () => {
  it("owns a CLI sign-in by the main window and reports the same revision to the UI", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" }));
    expect(op).toMatchObject({ requestId: "r1", kind: "sign_in", state: "pending", provider: "claude" });
    expect(t.b.api.signIn).toHaveBeenCalledWith("claude", MAIN, { stop: false });
    expect(t.b.states.get("claude")!.attempt).toMatchObject({ kind: "signIn", owner: MAIN });
    const status = state(await t.ask({ op: "status", sessionId: id }));
    expect(status.revision).toBeGreaterThan(0);
    expect(t.published.at(-1)).toEqual({ ...status, agents: t.published.at(-1)!.agents });
    expect(t.published.at(-1)!.revision).toBe(status.revision);
  });

  it("returns the original operation for a resent requestId and refuses the same id with other arguments", async () => {
    const t = setup();
    const id = await session(t);
    const first = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" }));
    expect(operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" })).operationId).toBe(first.operationId);
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "codex" })).toMatchObject({ ok: false, error: { code: "request_conflict" } });
    expect(await t.ask({ op: "check", sessionId: id, requestId: "r1", provider: "claude" })).toMatchObject({ ok: false, error: { code: "request_conflict" } });
    expect(t.b.api.signIn).toHaveBeenCalledTimes(1);
    expect(state(await t.ask({ op: "status", sessionId: id })).operations).toHaveLength(1);
  });

  it("answers two identical requests in flight with one operation", async () => {
    const t = setup();
    const id = await session(t);
    const request = { op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" };
    const [a, b] = await Promise.all([t.ask(request), t.ask(request)]);
    expect(operation(a).operationId).toBe(operation(b).operationId);
    expect(t.b.api.signIn).toHaveBeenCalledTimes(1);
  });

  it("returns busy and stop_required unchanged and records no operation", async () => {
    const t = setup();
    const id = await session(t);
    await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" });
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r2", provider: "codex" })).toMatchObject({ ok: false, error: { code: "busy" } });
    t.b.running.add("grok");
    t.b.apply("claude", { type: "cancel", attemptId: "sign-1", owner: MAIN }); t.b.apply("claude", { type: "settled", attemptId: "sign-1" });
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r3", provider: "grok" })).toMatchObject({ ok: false, error: { code: "stop_required" } });
    const ops = state(await t.ask({ op: "status", sessionId: id })).operations;
    expect(ops.map(o => o.requestId)).toEqual(["r1"]);
    // A refused request keeps its answer; trying again takes a new requestId.
    t.b.running.delete("grok");
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r3", provider: "grok" })).toMatchObject({ ok: false, error: { code: "stop_required" } });
    expect(operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r4", provider: "grok" }))).toMatchObject({ provider: "grok" });
  });

  it("refuses a sign-in while there is no main window", async () => {
    const t = setup({ owner: null });
    const id = await session(t);
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" })).toMatchObject({ ok: false, error: { code: "busy" } });
    expect(t.b.api.signIn).not.toHaveBeenCalled();
  });

  it("follows the attempt to awaiting_user and opens the first link only for Claude and Antigravity", async () => {
    for (const provider of PROVIDERS) {
      const t = setup();
      const id = await session(t);
      const op = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider }));
      t.prompt(provider, "sign-1", "https://example.com/first");
      t.prompt(provider, "sign-1", "https://example.com/second");
      expect(t.service.snapshot().operations[0]!.state).toBe("awaiting_user");
      await new Promise(resolve => setTimeout(resolve, 0));
      const opens = ["claude", "antigravity"].includes(provider) ? [["https://example.com/first"]] : [];
      expect(t.openExternal.mock.calls, provider).toEqual(opens);
      expect(op.provider).toBe(provider);
    }
  });

  // codex login opens the default browser itself, so a Doan open would show the user a second sign-in page.
  it("opens nothing for Codex, whose login opens its own browser page, and waits for the user at its auth URL", async () => {
    const t = setup();
    const id = await session(t);
    await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "codex" });
    t.prompt("codex", "sign-1", "http://localhost:1455");
    await settle();
    expect(t.service.snapshot().operations[0]!.state).toBe("pending");
    t.prompt("codex", "sign-1", "https://auth.openai.com/oauth/authorize?client_id=x");
    await settle();
    expect(t.openExternal).not.toHaveBeenCalled();
    expect(t.service.snapshot().operations[0]!.state).toBe("awaiting_user");
  });

  it("never opens a link for a sign-in the window started itself", async () => {
    const t = setup();
    await session(t);
    const started = await t.ipc.handle(AUTH_CHANNELS.signIn, { provider: "claude" }, MAIN);
    expect(started).toMatchObject({ ok: true });
    t.prompt("claude", "sign-1");
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(t.openExternal).not.toHaveBeenCalled();
  });

  it("reports success, failure without its detail, and a cancel from the window", async () => {
    const t = setup();
    const id = await session(t);
    const ok = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" }));
    t.b.apply("claude", { type: "signedIn", attemptId: "sign-1", result: { status: "stored", connection: claude } });
    const failed = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r2", provider: "codex" }));
    t.b.apply("codex", { type: "signedIn", attemptId: "sign-2", result: { status: "failed", code: "network", detail: "token=abc /Users/ada/.codex/auth.json ada@example.com" } });
    const cancelled = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r3", provider: "grok" }));
    // The renderer shares the owner, so it may cancel a CLI sign-in through agent-auth.
    expect(await t.ipc.handle(AUTH_CHANNELS.cancel, { provider: "grok", attemptId: "sign-3" }, MAIN)).toEqual({ ok: true });
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: cancelled.operationId })).operations[0]).toMatchObject({ state: "running", cancelling: true });
    t.b.apply("grok", { type: "settled", attemptId: "sign-3" });
    const ops = state(await t.ask({ op: "status", sessionId: id })).operations;
    expect(ops.find(o => o.operationId === ok.operationId)).toEqual({ ...ok, state: "succeeded" });
    expect(ops.find(o => o.operationId === failed.operationId)).toMatchObject({ state: "failed", error: { code: "network" } });
    expect(ops.find(o => o.operationId === cancelled.operationId)).toEqual({ ...cancelled, state: "cancelled" });
    expect(JSON.stringify(ops)).not.toMatch(/token=abc|auth\.json|ada@example\.com/);
  });
});

describe("request identity", () => {
  it("answers a resent request with its original operation for the whole session, past every list limit", async () => {
    const t = setup({ facts: { cli: "found", version: "unknown", tools: "ready" } });
    const id = await session(t);
    const first = operation(await t.ask({ op: "check", sessionId: id, requestId: "r0", provider: "claude" }));
    for (let i = 1; i <= 1030; i++) await t.service.answer({ v: 2, token: TOKEN, op: "check", sessionId: id, requestId: `r${i}`, provider: "claude" });
    expect(operation(await t.ask({ op: "check", sessionId: id, requestId: "r0", provider: "claude" }))).toEqual(first);
    expect(await t.ask({ op: "check", sessionId: id, requestId: "r0", provider: "codex" })).toMatchObject({ ok: false, error: { code: "request_conflict" } });
    expect(state(await t.ask({ op: "status", sessionId: id })).operations.length).toBeLessThanOrEqual(20);
  }, 30_000);

  it("answers a refused request with the same refusal when resent, even after conditions changed", async () => {
    const t = setup();
    const id = await session(t);
    await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" });
    const refused = await t.ask({ op: "sign_in", sessionId: id, requestId: "r2", provider: "codex" });
    expect(refused).toMatchObject({ ok: false, error: { code: "busy" } });
    t.b.apply("claude", { type: "cancel", attemptId: "sign-1", owner: MAIN }); t.b.apply("claude", { type: "settled", attemptId: "sign-1" });
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r2", provider: "codex" })).toEqual(refused);
    expect(await t.ask({ op: "sign_in", sessionId: id, requestId: "r2", provider: "grok" })).toMatchObject({ ok: false, error: { code: "request_conflict" } });
    expect(t.b.api.signIn).toHaveBeenCalledTimes(2);
  });
});

describe("status of one operation", () => {
  it("reads the operation and revision after the auth read, so a change meanwhile is never mixed with an older operation", async () => {
    let release!: (snapshot: AuthSnapshot) => void;
    let hold = false;
    const t = setup({ read: () => hold ? new Promise<AuthSnapshot>(resolve => { release = resolve; }) : Promise.resolve(t.ipc.latest()) });
    const id = await session(t);
    const op = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" }));
    hold = true;
    const reading = t.service.answer({ v: 2, token: TOKEN, op: "status", sessionId: id, operationId: op.operationId });
    await settle();
    t.b.apply("claude", { type: "cancel", attemptId: "sign-1", owner: MAIN }); t.b.apply("claude", { type: "settled", attemptId: "sign-1" });
    release(t.ipc.latest());
    const read = state(await reading);
    expect(read.operations[0]).toMatchObject({ state: "cancelled" });
    expect(read.revision).toBe(t.published.at(-1)!.revision);
  });
});

describe("cancel", () => {
  it("cancels only the attempt its operation started", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" }));
    const reply = operation(await t.ask({ op: "cancel", sessionId: id, requestId: "c1", operationId: op.operationId }));
    expect(reply).toMatchObject({ operationId: op.operationId, kind: "sign_in", state: "running", cancelling: true });
    expect(t.b.api.cancel).toHaveBeenCalledWith("claude", "sign-1", MAIN);
    t.b.apply("claude", { type: "settled", attemptId: "sign-1" });
    expect(operation(await t.ask({ op: "cancel", sessionId: id, requestId: "c1", operationId: op.operationId }))).toMatchObject({ state: "cancelled" });
    expect(t.b.api.cancel).toHaveBeenCalledTimes(1);
  });

  it("cannot cancel a sign-in the main window started, even after its own sign-in ended", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" }));
    t.b.apply("claude", { type: "signedIn", attemptId: "sign-1", result: { status: "failed", code: "sign_in_failed" } });
    // The window starts its own sign-in of the same provider; agent-auth sees the same owner for both.
    expect(await t.ipc.handle(AUTH_CHANNELS.signIn, { provider: "claude" }, MAIN)).toEqual({ ok: true, attemptId: "sign-2" });
    expect(operation(await t.ask({ op: "cancel", sessionId: id, requestId: "c1", operationId: op.operationId }))).toMatchObject({ state: "failed" });
    expect(await t.ask({ op: "cancel", sessionId: id, requestId: "c2", operationId: "sign-2" })).toMatchObject({ ok: false, error: { code: "operation_not_found" } });
    expect(t.b.states.get("claude")!.attempt).toMatchObject({ id: "sign-2", cancelled: false });
    expect(t.b.api.cancel).not.toHaveBeenCalled();
  });

  it("refuses a cancel with the same requestId but another target", async () => {
    const t = setup();
    const id = await session(t);
    const a = operation(await t.ask({ op: "check", sessionId: id, requestId: "r1", provider: "claude" }));
    const b = operation(await t.ask({ op: "check", sessionId: id, requestId: "r2", provider: "codex" }));
    expect(operation(await t.ask({ op: "cancel", sessionId: id, requestId: "c1", operationId: a.operationId })).operationId).toBe(a.operationId);
    expect(await t.ask({ op: "cancel", sessionId: id, requestId: "c1", operationId: b.operationId })).toMatchObject({ ok: false, error: { code: "request_conflict" } });
  });
});

describe("check", () => {
  it("runs a check as an operation and reports its outcome once the check and its write-back are done", async () => {
    const t = setup();
    t.b.states.set("claude", initialAuthState("claude", claude));
    const id = await session(t);
    const op = operation(await t.ask({ op: "check", sessionId: id, requestId: "r1", provider: "claude" }));
    expect(op).toMatchObject({ kind: "check", state: "running", provider: "claude" });
    // The result alone does not end the operation: a write-back may still fail after it.
    t.b.apply("claude", { type: "checked", attemptId: "check-1", result: { status: "connected", account: claude.account } });
    await settle();
    expect(state(await t.ask({ op: "status", sessionId: id })).operations[0]).toEqual(op);
    t.b.checked("check-1", "ok");
    await settle();
    expect(state(await t.ask({ op: "status", sessionId: id })).operations[0]).toEqual({ ...op, state: "succeeded" });
  });

  it.each([["account_mismatch"], ["storage_failed"], ["check_failed"], ["network"]] as const)("ends a check whose outcome is %s as failed with a fixed message", async outcome => {
    const t = setup();
    t.b.states.set("claude", initialAuthState("claude", claude, true));
    const id = await session(t);
    const op = operation(await t.ask({ op: "check", sessionId: id, requestId: "r1", provider: "claude" }));
    t.b.checked("check-1", outcome);
    await settle();
    const ended = state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]!;
    expect(ended).toEqual({ ...op, state: "failed", error: { code: outcome, message: expect.any(String) } });
  });

  it("ends a check a sign-in replaced as cancelled", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "check", sessionId: id, requestId: "r1", provider: "claude" }));
    t.b.checked("check-1", "replaced");
    await settle();
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]).toEqual({ ...op, state: "cancelled" });
  });

  it("spends a Copilot request only when the caller said so", async () => {
    const t = setup();
    const id = await session(t);
    expect(rendererRequest("check", { sessionId: id, requestId: "r1", provider: "copilot" })).toBeNull();
    expect(rendererRequest("check", { sessionId: id, requestId: "r1", provider: "copilot", spendCopilotRequest: false })).toBeNull();
    const request = rendererRequest("check", { sessionId: id, requestId: "r1", provider: "copilot", spendCopilotRequest: true });
    expect(request).not.toBeNull();
    expect(operation(await t.service.answer(request!))).toMatchObject({ kind: "check", provider: "copilot" });
    expect(t.b.api.check).toHaveBeenCalledWith("copilot");
  });

  it("returns busy while another attempt runs for that provider", async () => {
    const t = setup();
    const id = await session(t);
    await t.ask({ op: "sign_in", sessionId: id, requestId: "r1", provider: "claude" });
    expect(await t.ask({ op: "check", sessionId: id, requestId: "r2", provider: "claude" })).toMatchObject({ ok: false, error: { code: "busy" } });
  });
});

describe("kept operations", () => {
  it("bounds the operations status lists, and a resend still gets its original operation", async () => {
    // A version cause answers each check at once with no attempt to follow.
    const t = setup({ facts: { cli: "found", version: "unknown", tools: "ready" } });
    const id = await session(t);
    const first = operation(await t.ask({ op: "check", sessionId: id, requestId: "r0", provider: "claude" }));
    expect(first.state).toBe("succeeded");
    for (let i = 1; i < 60; i++) await t.ask({ op: "check", sessionId: id, requestId: `r${i}`, provider: "claude" });
    const listed = state(await t.ask({ op: "status", sessionId: id })).operations;
    expect(listed).toHaveLength(20);
    expect(t.published.at(-1)!.operations).toHaveLength(20);
    expect(operation(await t.ask({ op: "check", sessionId: id, requestId: "r0", provider: "claude" }))).toEqual(first);
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: first.operationId })).operations).toEqual([first]);
    expect(await t.ask({ op: "check", sessionId: id, requestId: "r0", provider: "codex" })).toMatchObject({ ok: false, error: { code: "request_conflict" } });
  });
  // cancel and status share one record: an operation past the kept list still answers its id.
  it("answers cancel for a retired operation with that operation", async () => {
    const t = setup({ facts: { cli: "found", version: "unknown", tools: "ready" } });
    const id = await session(t);
    const first = operation(await t.ask({ op: "check", sessionId: id, requestId: "r0", provider: "claude" }));
    for (let i = 1; i < 30; i++) await t.ask({ op: "check", sessionId: id, requestId: `r${i}`, provider: "claude" });
    expect(state(await t.ask({ op: "status", sessionId: id })).operations.map(o => o.operationId)).not.toContain(first.operationId);
    expect(operation(await t.ask({ op: "cancel", sessionId: id, requestId: "c0", operationId: first.operationId }))).toEqual(first);
    expect(await t.ask({ op: "cancel", sessionId: id, requestId: "c1", operationId: "no-such-operation" })).toMatchObject({ ok: false, error: { code: "operation_not_found" } });
  });
  // Large inspections (up to 200 candidates each) kept together must not push start or status past the 64 KiB line.
  it.each([false, true])("keeps the aggregate start and status under 64 KiB by leaving out the oldest finished operations (includeRoots %s)", async includeRoots => {
    const t = setup({ auth: false });
    const id = await session(t);
    const candidates = (n: number) => Array.from({ length: 200 }, (_, i) => ({ path: `/Users/ada/projects/a-parent-folder-with-a-long-name-${n}/child-repository-with-a-long-name-${String(i).padStart(3, "0")}`, changes: [] }));
    const inspected = [];
    for (let n = 0; n < 4; n++) {
      t.projects.inspectPath.mockResolvedValueOnce({ ok: true as const, candidates: candidates(n) });
      inspected.push(operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: `i${n}`, path: `/Users/ada/projects/p${n}`, ...(includeRoots ? { includeRoots } : {}) })));
    }
    for (const reply of [await t.ask({ op: "status", sessionId: id, ...(includeRoots ? { includeRoots } : {}) }), await t.ask({ op: "start" })]) {
      expect(reply.ok, JSON.stringify(reply).slice(0, 200)).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(reply)) + 1).toBeLessThanOrEqual(64 * 1024);
      const ids = state(reply).operations.map(o => o.operationId);
      expect(ids).toContain(inspected.at(-1)!.operationId);
      expect(ids).not.toContain(inspected[0]!.operationId);
    }
    // A left-out operation still answers by id.
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: inspected[0]!.operationId })).operations[0]!.operationId).toBe(inspected[0]!.operationId);
  });
  // Only the aggregate reply may leave operations out: a read by id answers that operation or refuses, never an empty list.
  it.each([false, true])("never answers a read by id with an empty operation list (includeRoots %s)", async includeRoots => {
    const t = setup({ auth: false });
    const id = await session(t);
    const long = "x".repeat(300);
    const inspected = deferred<{ ok: true; candidates: { path: string; changes: never[] }[] }>();
    t.projects.inspectPath.mockReturnValueOnce(inspected.promise);
    // Still running when the write answers, so the write reply itself stays small.
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i0", path: "/Users/ada/p", ...(includeRoots ? { includeRoots } : {}) }));
    inspected.resolve({ ok: true, candidates: Array.from({ length: 200 }, (_, i) => ({ path: `/Users/ada/${long}/child-${i}`, changes: [] })) });
    await vi.waitFor(() => { if (t.service.snapshot().operations.find(o => o.operationId === op.operationId)?.state !== "succeeded") throw new Error("running"); });
    const reply = await t.ask({ op: "status", sessionId: id, operationId: op.operationId, ...(includeRoots ? { includeRoots } : {}) });
    if (reply.ok) expect(state(reply).operations.map(o => o.operationId)).toEqual([op.operationId]);
  });
});

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
const ALL = [".doan/canvases/", ".doan/config.json", ".gitattributes"];

describe("project inspection", () => {
  it("inspects a picked folder and no longer refuses it as unavailable", async () => {
    const t = setup();
    const id = await session(t);
    const reply = await t.ask({ op: "project_inspect", sessionId: id, requestId: "r1", path: "/Users/ada/studio" });
    expect(reply.ok).toBe(true);
    expect(operation(reply)).toMatchObject({ kind: "project_inspect", state: "succeeded", inspection: { candidates: [{ path: "/Users/ada/studio", changes: [] }] } });
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r2", path: "/gone/x" })).toMatchObject({ ok: false, error: { code: "path_unavailable" } });
  });

  it("checks a GitHub URL and its destination before any work, and plans the clone", async () => {
    const t = setup();
    const id = await session(t);
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r1", url: "https://gitlab.com/acme/studio" })).toMatchObject({ ok: false, error: { code: "invalid_url" } });
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r2", url: "https://github.com/acme/studio", destination: "/taken/studio" })).toMatchObject({ ok: false, error: { code: "destination_exists" } });
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r3", url: "https://github.com/acme/studio", destination: "/nowhere/studio" })).toMatchObject({ ok: false, error: { code: "path_unavailable" } });
    t.projects.inspectUrl.mockResolvedValueOnce([{ path: "/Users/ada/studio", changes: [] }]);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r4", url: "git@github.com:acme/studio.git", destination: "/Users/ada/new" }));
    expect(op.inspection).toEqual({ inspectionId: expect.any(String), candidates: [{ path: "/Users/ada/studio", changes: [] }], clone: { destination: "/Users/ada/new", changes: ALL } });
    expect(t.projects.inspectUrl).toHaveBeenCalledWith({ owner: "acme", repository: "studio", transport: "ssh", url: "git@github.com:acme/studio.git" }, "repo");
  });

  it("checks a folder chosen for a GitHub URL against that repository, and selection checks it again", async () => {
    const t = setup();
    const id = await session(t);
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r1", path: "/Users/ada/studio", url: "https://gitlab.com/acme/studio" })).toMatchObject({ ok: false, error: { code: "invalid_url" } });
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r2", path: "/gone/studio", url: "https://github.com/acme/studio" })).toMatchObject({ ok: false, error: { code: "path_unavailable" } });
    expect(t.projects.inspectPath).not.toHaveBeenCalled();
    const repo = { owner: "acme", repository: "studio", transport: "https", url: "https://github.com/acme/studio" };
    t.projects.inspectPath.mockResolvedValueOnce({ ok: false, code: "remote_mismatch" });
    expect(operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r3", path: "/Users/ada/other", url: "https://github.com/acme/studio" })))
      .toMatchObject({ state: "failed", error: { code: "remote_mismatch", message: "That folder belongs to another repository." } });
    expect(t.projects.inspectPath).toHaveBeenLastCalledWith("/Users/ada/other", repo, "repo");
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r4", path: "/Users/ada/studio", url: "https://github.com/acme/studio" }));
    expect(op.inspection).toEqual({ inspectionId: expect.any(String), candidates: [{ path: "/Users/ada/studio", changes: [] }] });
    await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId: op.inspection!.inspectionId, path: "/Users/ada/studio" });
    expect(t.projects.select).toHaveBeenCalledWith("/Users/ada/studio", false, repo, null, false);
  });

  it("checks a picked folder without a URL for no repository", async () => {
    const t = setup();
    const id = await session(t);
    await t.ask({ op: "project_inspect", sessionId: id, requestId: "r1", path: "/Users/ada/studio" });
    expect(t.projects.inspectPath).toHaveBeenCalledWith("/Users/ada/studio", null, "repo");
  });

  it("answers running past its reply limit and finishes on status", async () => {
    const t = setup();
    const id = await session(t);
    const slow = deferred<{ ok: true; candidates: { path: string; changes: [] }[] }>();
    t.projects.inspectPath.mockReturnValueOnce(slow.promise);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r1", path: "/Users/ada/studio" }));
    expect(op.state).toBe("running");
    slow.resolve({ ok: true, candidates: [{ path: "/Users/ada/studio", changes: [] }] });
    await settle();
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]).toMatchObject({ state: "succeeded", inspection: { candidates: [{ path: "/Users/ada/studio" }] } });
  });

  it("discards an older inspection that finishes after a newer one started", async () => {
    const t = setup();
    const id = await session(t);
    const old = deferred<{ ok: true; candidates: { path: string; changes: [] }[] }>();
    t.projects.inspectPath.mockReturnValueOnce(old.promise);
    const first = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r1", path: "/Users/ada/old" }));
    const second = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "r2", path: "/Users/ada/new" }));
    old.resolve({ ok: true, candidates: [{ path: "/Users/ada/old", changes: [] }] });
    await settle();
    const late = state(await t.ask({ op: "status", sessionId: id, operationId: first.operationId })).operations[0]!;
    expect(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId: late.inspection!.inspectionId, path: "/Users/ada/old" })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s2", inspectionId: second.inspection!.inspectionId, path: "/Users/ada/new" }))).toMatchObject({ state: "succeeded" });
  });
});

describe("project selection", () => {
  async function inspected(t: ReturnType<typeof setup>, changes: string[] = []) {
    const id = await session(t);
    t.projects.inspectPath.mockResolvedValueOnce({ ok: true, candidates: [{ path: "/Users/ada/studio", changes }] });
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/studio" }));
    return { id, inspectionId: op.inspection!.inspectionId };
  }

  it("selects a candidate of the latest inspection and reports the project", async () => {
    const t = setup();
    const { id, inspectionId } = await inspected(t);
    expect(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/other" })).toMatchObject({ ok: false, error: { code: "not_candidate" } });
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s2", inspectionId, path: "/Users/ada/studio" }))).toMatchObject({ kind: "project_select", state: "succeeded", project: { root: "/Users/ada/studio" } });
    expect(t.projects.select).toHaveBeenCalledWith("/Users/ada/studio", false, null, null, false);
    expect(state(await t.ask({ op: "status", sessionId: id })).project).toEqual({ root: "/Users/ada/studio" });
  });

  it("needs an explicit initialize for a folder that would change", async () => {
    const t = setup();
    const { id, inspectionId } = await inspected(t, ALL);
    expect(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio" })).toMatchObject({ ok: false, error: { code: "initialize_required" } });
    expect(t.projects.select).not.toHaveBeenCalled();
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s2", inspectionId, path: "/Users/ada/studio", initialize: true }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.select).toHaveBeenCalledWith("/Users/ada/studio", true, null, null, false);
  });

  it("goes stale as soon as a newer inspection starts, from the window or a client", async () => {
    const t = setup();
    const { id, inspectionId } = await inspected(t);
    t.projects.inspectPath.mockReturnValueOnce(new Promise(() => {}));
    await t.service.answer(rendererRequest("project_inspect", { sessionId: id, requestId: "w1", path: "/Users/ada/elsewhere" })!);
    expect(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio" })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
  });

  it("keeps the previous project when a selection fails, with a fixed message", async () => {
    const t = setup();
    const { id, inspectionId } = await inspected(t);
    await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio" });
    t.projects.select.mockResolvedValueOnce({ ok: false, code: "remote_mismatch" });
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s2", inspectionId, path: "/Users/ada/studio" }))).toMatchObject({ state: "failed", error: { code: "remote_mismatch", message: expect.any(String) } });
    expect(state(await t.ask({ op: "status", sessionId: id })).project).toEqual({ root: "/Users/ada/studio" });
  });

  // The CLI's message may name paths and OS text. The v2 socket schema refuses a detail field, so a leak would make the CLI
  // refuse the answer; the window's answers and published states carry it.
  it("a project_unreadable failure gives the CLI's message to the window only", async () => {
    const t = setup();
    const { id, inspectionId } = await inspected(t);
    const reason = "open /Users/ada/studio/.doan/canvases/sub: permission denied";
    t.projects.select.mockResolvedValueOnce({ ok: false, code: "project_unreadable", detail: reason });
    const failed = operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio" }));
    expect(failed).toMatchObject({ state: "failed", error: { code: "project_unreadable", message: "The project folder cannot be read." } });
    expect(failed.error).not.toHaveProperty("detail");
    for (const request of [{ op: "status", sessionId: id }, { op: "status", sessionId: id, operationId: failed.operationId }, { op: "start" }]) {
      expect(JSON.stringify(await t.ask(request))).not.toContain(reason);
    }
    // A resend of the same request answers from the record, still without it.
    expect(JSON.stringify(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio" }))).not.toContain(reason);
    const windowError = { code: "project_unreadable", message: "The project folder cannot be read.", detail: reason };
    expect(state(await t.service.answerWindow(rendererRequest("status", { sessionId: id, operationId: failed.operationId })!)).operations[0]?.error).toEqual(windowError);
    expect(operation(await t.service.answerWindow(rendererRequest("project_select", { sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio" })!)).error).toEqual(windowError);
    expect(t.published.at(-1)!.operations.find(o => o.operationId === failed.operationId)?.error).toEqual(windowError);
  });

  // Status keeps the latest 20 finished operations; an older one is retired to a small record that still answers its id
  // and its requestId. Its detail goes with it, so a long session does not keep every CLI message it ever got.
  it("forgets a retired operation's detail and keeps the latest ones", async () => {
    const t = setup();
    const { id, inspectionId } = await inspected(t);
    const reason = (n: number) => `open /Users/ada/studio-${n}/.doan/canvases/sub: permission denied`;
    const failed: string[] = [];
    for (let n = 1; n <= 21; n += 1) {
      t.projects.select.mockResolvedValueOnce({ ok: false, code: "project_unreadable", detail: reason(n) });
      failed.push(operation(await t.ask({ op: "project_select", sessionId: id, requestId: `s${n}`, inspectionId, path: "/Users/ada/studio" })).operationId);
    }
    const first = failed[0]!, latest = failed.at(-1)!;
    const windowAsk = ({ op, ...value }: Record<string, unknown>) => t.service.answerWindow(rendererRequest(op as never, value)!);
    const listed = state(await windowAsk({ op: "status", sessionId: id })).operations;
    expect(listed.map(o => o.operationId)).not.toContain(first);
    // The latest keep their detail in the window's answers and pushes.
    expect(listed.find(o => o.operationId === latest)?.error).toMatchObject({ detail: reason(21) });
    expect(t.published.at(-1)!.operations.find(o => o.operationId === latest)?.error).toMatchObject({ detail: reason(21) });
    // The retired one still answers by id and by its requestId, without its detail.
    const retired = state(await windowAsk({ op: "status", sessionId: id, operationId: first })).operations[0]!;
    expect(retired).toMatchObject({ operationId: first, state: "failed", error: { code: "project_unreadable", message: "The project folder cannot be read." } });
    expect(retired.error).not.toHaveProperty("detail");
    const resent = operation(await windowAsk({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio" }));
    expect(resent.operationId).toBe(first);
    expect(resent.error).not.toHaveProperty("detail");
    // Socket answers never carry any of them.
    for (const request of [{ op: "status", sessionId: id }, { op: "status", sessionId: id, operationId: first }, { op: "status", sessionId: id, operationId: latest }]) {
      expect(JSON.stringify(await t.ask(request))).not.toContain("permission denied");
    }
    // The book holds a detail only for an operation it still lists.
    const details = Reflect.get(Reflect.get(t.service, "book") as object, "details") as Map<string, string>;
    expect([...details.keys()].every(key => listed.some(o => o.operationId === key))).toBe(true);
  });
});

// ARCHITECTURE §4 'Storage in onboarding': a reply speaks of storage only to a request that did, and select or clone must
// restate the storage the reply showed.
describe("storage mode", () => {
  const LOCAL = [".doan/canvases/", ".doan/config.json", ".git/info/exclude"];
  const KEPT = [".doan/canvases/", ".doan/config.json"];
  const found = { ok: true as const, candidates: [{ path: "/Users/ada/studio", changes: LOCAL, storage: "local" as const }, { path: "/Users/ada/studio-x", changes: KEPT, storage: "local" as const }, { path: "/Users/ada/done", changes: [], storage: "local" as const }] };

  it("shows storage only to a request that carried it, and plans for the mode it named", async () => {
    const t = setup();
    const id = await session(t);
    t.projects.inspectPath.mockResolvedValueOnce(found);
    const asked = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/code", storage: "local" }));
    expect(t.projects.inspectPath).toHaveBeenLastCalledWith("/Users/ada/code", null, "local");
    expect(asked.inspection!.candidates).toEqual(found.candidates);
    // An older CLI's plain inspect: the kept project's real plan, no storage key (*-storageless.json).
    t.projects.inspectPath.mockResolvedValueOnce({ ok: true, candidates: [found.candidates[1]!, found.candidates[2]!] });
    const plain = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i2", path: "/Users/ada/code" }));
    expect(t.projects.inspectPath).toHaveBeenLastCalledWith("/Users/ada/code", null, "repo");
    expect(plain.inspection!.candidates).toEqual([{ path: "/Users/ada/studio-x", changes: KEPT }, { path: "/Users/ada/done", changes: [] }]);
  });

  it("refuses a selection whose storage is not the one shown, and sets up out of Git only for a plan that adds the exclude entry", async () => {
    const t = setup();
    const id = await session(t);
    t.projects.inspectPath.mockResolvedValueOnce(found);
    const { inspectionId } = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/code", storage: "repo" })).inspection!;
    for (const [requestId, extra] of [["s1", {}], ["s2", { storage: "repo" }]] as const) {
      expect(await t.ask({ op: "project_select", sessionId: id, requestId, inspectionId, path: "/Users/ada/studio", initialize: true, ...extra })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
    }
    expect(t.projects.select).not.toHaveBeenCalled();
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s3", inspectionId, path: "/Users/ada/studio", initialize: true, storage: "local" }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.select).toHaveBeenLastCalledWith("/Users/ada/studio", true, null, "local", false);
    // The project already keeps its files out of Git: plain init follows it.
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s4", inspectionId, path: "/Users/ada/studio-x", initialize: true, storage: "local" }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.select).toHaveBeenLastCalledWith("/Users/ada/studio-x", true, null, null, false);
    // Already set up: nothing is written, so its storage is not asked.
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s5", inspectionId, path: "/Users/ada/done" }))).toMatchObject({ state: "succeeded" });
  });

  // The inspection showed .git/ for a folder outside Git, so selecting it with initialize consents to creating the
  // repository: the project work gets --git-init only for such a plan (app-socket v2 `inspection`).
  it("asks setup to create the repository only for a plan that showed .git/", async () => {
    const t = setup();
    const id = await session(t);
    const created = [".doan/canvases/", ".doan/config.json", ".git/", ".git/info/exclude"];
    t.projects.inspectPath.mockResolvedValueOnce({ ok: true, candidates: [{ path: "/Users/ada/new", changes: created, storage: "local" }, found.candidates[0]!] });
    const { inspectionId } = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/code", storage: "local" })).inspection!;
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/new", initialize: true, storage: "local" }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.select).toHaveBeenLastCalledWith("/Users/ada/new", true, null, "local", true);
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s2", inspectionId, path: "/Users/ada/studio", initialize: true, storage: "local" }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.select).toHaveBeenLastCalledWith("/Users/ada/studio", true, null, "local", false);
  });

  it("a plain inspect of a project kept out of Git is selected without storage and follows it", async () => {
    const t = setup();
    const id = await session(t);
    t.projects.inspectPath.mockResolvedValueOnce({ ok: true, candidates: [found.candidates[1]!] });
    const { inspectionId } = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/studio-x" })).inspection!;
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio-x", initialize: true }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.select).toHaveBeenLastCalledWith("/Users/ada/studio-x", true, null, null, false);
  });

  it("plans a clone kept out of Git and clones it only for that storage", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: "https://github.com/acme/studio", destination: "/Users/ada/studio", storage: "local" }));
    expect(op.inspection!.clone).toEqual({ destination: "/Users/ada/studio", changes: LOCAL, storage: "local" });
    const inspectionId = op.inspection!.inspectionId;
    expect(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination: "/Users/ada/studio" })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
    expect(t.projects.clone).not.toHaveBeenCalled();
    expect(operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c2", inspectionId, destination: "/Users/ada/studio", storage: "local" }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.clone).toHaveBeenLastCalledWith("https://github.com/acme/studio", "/Users/ada/studio", expect.anything(), expect.any(Function), "local");
    const repo = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i2", url: "https://github.com/acme/studio", destination: "/Users/ada/studio2", storage: "repo" }));
    expect(repo.inspection!.clone).toEqual({ destination: "/Users/ada/studio2", changes: ALL });
    expect(await t.ask({ op: "project_clone", sessionId: id, requestId: "c3", inspectionId: repo.inspection!.inspectionId, destination: "/Users/ada/studio2", storage: "local" })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
  });

  it("passes a clone's own failure message through, so it can say the clone stayed", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: "https://github.com/acme/studio", destination: "/Users/ada/studio", storage: "local" }));
    t.projects.clone.mockResolvedValueOnce({ ok: false, code: "init_failed", message: "The repository was cloned and added, but Doan couldn’t confirm whether its files are kept out of Git. Check Doan files in its Project Settings." });
    expect(operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId: op.inspection!.inspectionId, destination: "/Users/ada/studio", storage: "local" })))
      .toMatchObject({ state: "failed", error: { code: "init_failed", message: "The repository was cloned and added, but Doan couldn’t confirm whether its files are kept out of Git. Check Doan files in its Project Settings." } });
  });

  it("names a refused local setup with its own message", async () => {
    const t = setup();
    const id = await session(t);
    t.projects.inspectPath.mockResolvedValueOnce(found);
    const { inspectionId } = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/code", storage: "local" })).inspection!;
    t.projects.select.mockResolvedValueOnce({ ok: false, code: "local_not_git" });
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId, path: "/Users/ada/studio", initialize: true, storage: "local" })))
      .toMatchObject({ state: "failed", error: { code: "local_not_git", message: "That folder is not a Git repository, so Doan cannot keep its files out of Git. Set it up with storage repo, or run git init there first." } });
  });
});

describe("clone", () => {
  async function planned(t: ReturnType<typeof setup>, destination = "/Users/ada/studio") {
    const id = await session(t);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: "https://github.com/acme/studio", destination }));
    return { id, inspectionId: op.inspection!.inspectionId, destination };
  }

  it("needs the inspection that planned this destination", async () => {
    const t = setup();
    const { id, inspectionId } = await planned(t);
    expect(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination: "/Users/ada/elsewhere" })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
    const path = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i2", path: "/Users/ada/x" }));
    expect(await t.ask({ op: "project_clone", sessionId: id, requestId: "c2", inspectionId: path.inspection!.inspectionId, destination: "/Users/ada/studio" })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
  });

  it("refuses a destination that appeared after the inspection", async () => {
    const t = setup();
    const { id, inspectionId } = await planned(t, "/taken/studio".replace("/taken", "/Users/ada"));
    t.projects.destination.mockResolvedValueOnce({ state: "exists" });
    expect(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination: "/Users/ada/studio" })).toMatchObject({ ok: false, error: { code: "destination_exists" } });
    expect(t.projects.clone).not.toHaveBeenCalled();
  });

  it("clones in the background, refuses new project work until cleanup ends, and reports a cancel", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    const result = deferred<{ ok: false; cancelled: true }>();
    let signal: AbortSignal | undefined;
    t.projects.clone.mockImplementationOnce(async (_url: string, _destination: string, s: AbortSignal) => { signal = s; return result.promise; });
    const op = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination }));
    expect(op).toMatchObject({ kind: "project_clone", state: "running" });
    expect(t.projects.clone).toHaveBeenCalledWith("https://github.com/acme/studio", destination, expect.anything(), expect.any(Function), null);
    expect(await t.ask({ op: "project_clone", sessionId: id, requestId: "c2", inspectionId, destination })).toMatchObject({ ok: false, error: { code: "busy" } });
    const cancelling = operation(await t.ask({ op: "cancel", sessionId: id, requestId: "x1", operationId: op.operationId }));
    expect(cancelling).toMatchObject({ state: "running", cancelling: true });
    expect(signal?.aborted).toBe(true);
    // Processes may still be running: no retry, no other location.
    expect(await t.ask({ op: "project_clone", sessionId: id, requestId: "c3", inspectionId, destination })).toMatchObject({ ok: false, error: { code: "busy" } });
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i9", path: "/Users/ada/x" })).toMatchObject({ ok: false, error: { code: "busy" } });
    result.resolve({ ok: false, cancelled: true });
    await settle();
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]).toEqual({ ...op, state: "cancelled" });
    expect(operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c4", inspectionId, destination }))).toMatchObject({ state: "succeeded", project: { root: destination } });
    expect(state(await t.ask({ op: "status", sessionId: id })).project).toEqual({ root: destination });
  });

  it("reports cleanup and access failures by code only", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    t.projects.clone.mockResolvedValueOnce({ ok: false, code: "cleanup_failed", leftovers: ["/Users/ada/.studio.doan-clone-x1"] });
    expect(operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination }))).toMatchObject({ state: "failed", error: { code: "cleanup_failed", message: "Couldn’t remove /Users/ada/.studio.doan-clone-x1. Remove it, then try again." } });
    // The user removed the leftover directory, so the next clone may run.
    t.projects.present.mockResolvedValueOnce(false);
    t.projects.clone.mockRejectedValueOnce(new Error("fatal: Authentication failed for https://token@github.com"));
    const thrown = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c2", inspectionId, destination }));
    expect(thrown).toMatchObject({ state: "failed", error: { code: "clone_failed" } });
    expect(JSON.stringify(thrown)).not.toMatch(/token|Authentication/);
  });

  it("cancels a running clone on quit and waits for it", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    let finished = false;
    t.projects.clone.mockImplementationOnce((_u: string, _d: string, s: AbortSignal) => new Promise(resolve => s.addEventListener("abort", () => setTimeout(() => { finished = true; resolve({ ok: false, cancelled: true }); }, 20))));
    await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination });
    await t.service.quit();
    expect(finished).toBe(true);
  });
});

describe("exclusive project work", () => {
  async function planned(t: ReturnType<typeof setup>) {
    const id = await session(t);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: "https://github.com/acme/studio", destination: "/Users/ada/studio" }));
    return { id, inspectionId: op.inspection!.inspectionId };
  }

  it("starts one clone for two requests that arrive together", async () => {
    const t = setup();
    const { id, inspectionId } = await planned(t);
    t.projects.clone.mockImplementation(() => new Promise(() => {}));
    const [a, b] = await Promise.all([
      t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination: "/Users/ada/studio" }),
      t.ask({ op: "project_clone", sessionId: id, requestId: "c2", inspectionId, destination: "/Users/ada/studio" }),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(t.projects.clone).toHaveBeenCalledTimes(1);
  });

  it("keeps complete and a project change from running together", async () => {
    const t = setup();
    const { id, inspectionId } = await planned(t);
    t.ready();
    const path = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i2", path: "/Users/ada/p1" }));
    await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId: path.inspection!.inspectionId, path: "/Users/ada/p1" });
    void inspectionId;
    const again = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i3", url: "https://github.com/acme/studio", destination: "/Users/ada/studio" }));
    t.projects.clone.mockImplementationOnce(() => new Promise(() => {}));
    await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId: again.inspection!.inspectionId, destination: "/Users/ada/studio" });
    expect(await t.ask({ op: "complete", sessionId: id, requestId: "d1" })).toMatchObject({ ok: false, error: { code: "busy" } });
    expect(t.projects.saveCompletion).not.toHaveBeenCalled();
  });

  it("holds a selection while complete runs", async () => {
    const t = setup();
    const id = await session(t);
    t.ready();
    const path = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/p1" }));
    await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId: path.inspection!.inspectionId, path: "/Users/ada/p1" });
    t.projects.confirm.mockReturnValueOnce(new Promise(() => {}));
    await t.ask({ op: "complete", sessionId: id, requestId: "d1" });
    expect(await t.ask({ op: "project_select", sessionId: id, requestId: "s2", inspectionId: path.inspection!.inspectionId, path: "/Users/ada/p1" })).toMatchObject({ ok: false, error: { code: "busy" } });
  });

  it("refuses a clone destination inside another project", async () => {
    const t = setup();
    const id = await session(t);
    t.projects.destination.mockResolvedValueOnce({ state: "inside_project" });
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: "https://github.com/acme/studio", destination: "/Users/ada/app/studio" })).toMatchObject({ ok: false, error: { code: "path_unavailable" } });
  });

  it("takes no new project work once quit was accepted", async () => {
    const t = setup();
    const id = await session(t);
    await t.service.quit();
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/p1" })).toMatchObject({ ok: false, error: { code: "busy" } });
  });

  it("counts an inspection as started before its checks finish", async () => {
    const t = setup();
    const id = await session(t);
    const slow = deferred<string | null>();
    t.projects.folder.mockReturnValueOnce(slow.promise);
    const first = t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/old" });
    const second = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i2", path: "/Users/ada/new" }));
    slow.resolve("/Users/ada/old");
    const old = operation(await first);
    expect(await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId: old.inspection!.inspectionId, path: "/Users/ada/old" })).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
    expect(operation(await t.ask({ op: "project_select", sessionId: id, requestId: "s2", inspectionId: second.inspection!.inspectionId, path: "/Users/ada/new" }))).toMatchObject({ state: "succeeded" });
  });
});

describe("clone boundaries", () => {
  async function planned(t: ReturnType<typeof setup>, destination = "/Users/ada/studio") {
    const id = await session(t);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: "https://github.com/acme/old", destination }));
    return { id, inspectionId: op.inspection!.inspectionId, destination };
  }

  it("refuses a clone whose inspection was superseded while its destination was read", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    const held = deferred<{ state: "absent"; path: string }>();
    t.projects.destination.mockReturnValueOnce(held.promise);
    const cloning = t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination });
    await settle();
    await t.ask({ op: "project_inspect", sessionId: id, requestId: "i2", url: "https://github.com/acme/new", destination });
    held.resolve({ state: "absent", path: destination });
    expect(await cloning).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
    expect(t.projects.clone).not.toHaveBeenCalled();
  });

  it("clones to the canonical destination the plan was made for", async () => {
    const t = setup();
    const { id, inspectionId } = await planned(t, "/tmp/studio");
    const op = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination: "/tmp/studio" }));
    expect(op).toMatchObject({ state: "succeeded", project: { root: "/private/tmp/studio" } });
    expect(t.projects.clone).toHaveBeenCalledWith("https://github.com/acme/old", "/private/tmp/studio", expect.anything(), expect.any(Function), null);
  });

  it("takes no cancel once the clone is published", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    const registered = deferred<{ ok: true; root: string }>();
    let committed: boolean | undefined;
    t.projects.clone.mockImplementationOnce(async (_u: string, d: string, _s: AbortSignal, commit: () => boolean) => { committed = commit(); await registered.promise; return { ok: true, root: d }; });
    const op = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination }));
    expect(committed).toBe(true);
    expect(operation(await t.ask({ op: "cancel", sessionId: id, requestId: "x1", operationId: op.operationId }))).toEqual(op);
    registered.resolve({ ok: true, root: destination });
    await settle();
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]).toMatchObject({ state: "succeeded" });
  });

  it("refuses a commit after a cancel was accepted", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    const ready = deferred<void>();
    let committed: boolean | undefined;
    t.projects.clone.mockImplementationOnce(async (_u: string, _d: string, _s: AbortSignal, commit: () => boolean) => { await ready.promise; committed = commit(); return { ok: false, cancelled: true }; });
    const op = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination }));
    await t.ask({ op: "cancel", sessionId: id, requestId: "x1", operationId: op.operationId });
    ready.resolve();
    await settle();
    expect(committed).toBe(false);
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]).toMatchObject({ state: "cancelled" });
  });

  it("keeps a directory it could not remove in view and makes no other until it is gone", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    t.projects.clone.mockResolvedValueOnce({ ok: false, code: "cleanup_failed", leftovers: ["/Users/ada/.studio.doan-clone-x1"] });
    await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination });
    const again = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c2", inspectionId, destination }));
    expect(again).toMatchObject({ state: "failed", error: { code: "cleanup_failed", message: "Couldn’t remove /Users/ada/.studio.doan-clone-x1. Remove it, then try again." } });
    expect(t.projects.clone).toHaveBeenCalledTimes(1);
    expect(t.projects.present).toHaveBeenCalledWith("/Users/ada/.studio.doan-clone-x1");
    t.projects.present.mockResolvedValueOnce(false);
    expect(operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c3", inspectionId, destination }))).toMatchObject({ state: "succeeded" });
    expect(t.projects.clone).toHaveBeenCalledTimes(2);
  });
});

describe("clone leftovers", () => {
  it("names every directory it could not remove and blocks the parent while any is there", async () => {
    const t = setup();
    const id = await session(t);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: "https://github.com/acme/studio", destination: "/Users/ada/studio" }));
    const inspectionId = op.inspection!.inspectionId;
    t.projects.clone.mockResolvedValueOnce({ ok: false, code: "cleanup_failed", leftovers: ["/Users/ada/.studio.doan-clone-x1", "/Users/ada/studio"] });
    const failed = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId, destination: "/Users/ada/studio" }));
    expect(failed.error).toEqual({ code: "cleanup_failed", message: "Couldn’t remove /Users/ada/.studio.doan-clone-x1 and /Users/ada/studio. Remove them, then try again." });
    t.projects.present.mockImplementation(async (path: string) => path === "/Users/ada/studio");
    expect(operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c2", inspectionId, destination: "/Users/ada/studio" }))).toMatchObject({ state: "failed", error: { message: "Couldn’t remove /Users/ada/studio. Remove it, then try again." } });
    expect(t.projects.clone).toHaveBeenCalledTimes(1);
  });
});

describe("quit", () => {
  it("stops completion saves and new clones as soon as quit is accepted, and reopens if quit is abandoned", async () => {
    const t = setup();
    const id = await session(t);
    t.ready();
    const path = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/p1" }));
    await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId: path.inspection!.inspectionId, path: "/Users/ada/p1" });
    const confirm = deferred<{ ok: true; root: string }>();
    t.projects.confirm.mockReturnValueOnce(confirm.promise);
    const op = operation(await t.ask({ op: "complete", sessionId: id, requestId: "d1" }));
    t.service.closeForQuit();
    confirm.resolve({ ok: true, root: "/Users/ada/p1" });
    await settle();
    expect(t.projects.saveCompletion).not.toHaveBeenCalled();
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]).toMatchObject({ state: "cancelled" });
    expect(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i2", path: "/Users/ada/p2" })).toMatchObject({ ok: false, error: { code: "busy" } });
    t.service.reopenAfterAbortedQuit();
    expect(operation(await t.ask({ op: "complete", sessionId: id, requestId: "d2" }))).toMatchObject({ state: "succeeded" });
  });
});

describe("complete", () => {
  async function selected(t: ReturnType<typeof setup>) {
    const id = await session(t);
    const op = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", path: "/Users/ada/studio" }));
    await t.ask({ op: "project_select", sessionId: id, requestId: "s1", inspectionId: op.inspection!.inspectionId, path: "/Users/ada/studio" });
    return id;
  }

  it("needs a ready agent and a selected project", async () => {
    const t = setup();
    const id = await session(t);
    expect(await t.ask({ op: "complete", sessionId: id, requestId: "d1" })).toMatchObject({ ok: false, error: { code: "no_ready_agent" } });
    t.ready();
    expect(await t.ask({ op: "complete", sessionId: id, requestId: "d2" })).toMatchObject({ ok: false, error: { code: "no_project" } });
  });

  it("re-reads the project, saves completion once and keeps the project when saving fails", async () => {
    const t = setup();
    const id = await selected(t);
    t.ready();
    t.projects.saveCompletion.mockReturnValueOnce({ ok: false, reason: "save_failed" });
    expect(operation(await t.ask({ op: "complete", sessionId: id, requestId: "d1" }))).toMatchObject({ kind: "complete", state: "failed", error: { code: "completion_save_failed" } });
    expect(state(await t.ask({ op: "status", sessionId: id })).project).toEqual({ root: "/Users/ada/studio" });
    // Retry repeats the checks and the save only; selection and setup are not run again.
    expect(operation(await t.ask({ op: "complete", sessionId: id, requestId: "d2" }))).toMatchObject({ state: "succeeded", project: { root: "/Users/ada/studio" } });
    expect(t.projects.select).toHaveBeenCalledTimes(1);
    expect(t.projects.confirm).toHaveBeenCalledTimes(2);
    expect(t.projects.saveCompletion).toHaveBeenCalledWith("/Users/ada/studio");
  });

  it("a completion whose project can no longer be read keeps the CLI's message for the window", async () => {
    const t = setup();
    const id = await selected(t);
    t.ready();
    const reason = "open /Users/ada/studio/.doan/canvases/sub: permission denied";
    t.projects.confirm.mockResolvedValueOnce({ ok: false, code: "project_unreadable", detail: reason });
    const failed = operation(await t.ask({ op: "complete", sessionId: id, requestId: "d1" }));
    expect(failed).toMatchObject({ state: "failed", error: { code: "project_unreadable", message: "The project folder cannot be read." } });
    expect(JSON.stringify(failed)).not.toContain(reason);
    expect(t.published.at(-1)!.operations.find(o => o.operationId === failed.operationId)?.error).toMatchObject({ detail: reason });
    expect(t.projects.saveCompletion).not.toHaveBeenCalled();
  });

  it("does not repeat a save a newer app refused, and stops if the agent stopped being ready", async () => {
    const t = setup();
    const id = await selected(t);
    t.ready();
    t.projects.saveCompletion.mockReturnValueOnce({ ok: false, reason: "unknown_version" });
    expect(operation(await t.ask({ op: "complete", sessionId: id, requestId: "d1" }))).toMatchObject({ state: "failed", error: { code: "completion_unsupported_version" } });
    t.projects.confirm.mockImplementationOnce(async (root: string) => { t.b.states.set("claude", initialAuthState("claude", null)); t.ipc.changed(); return { ok: true, root }; });
    expect(operation(await t.ask({ op: "complete", sessionId: id, requestId: "d2" }))).toMatchObject({ state: "failed", error: { code: "no_ready_agent" } });
    expect(t.projects.saveCompletion).toHaveBeenCalledTimes(1);
  });

  it("does not save completion once quit was accepted", async () => {
    const t = setup();
    const id = await selected(t);
    t.ready();
    const confirm = deferred<{ ok: true; root: string }>();
    t.projects.confirm.mockReturnValueOnce(confirm.promise);
    const op = operation(await t.ask({ op: "complete", sessionId: id, requestId: "d1" }));
    const quitting = t.service.quit();
    confirm.resolve({ ok: true, root: "/Users/ada/studio" });
    await quitting; await settle();
    expect(t.projects.saveCompletion).not.toHaveBeenCalled();
    expect(state(await t.ask({ op: "status", sessionId: id, operationId: op.operationId })).operations[0]).toMatchObject({ state: "cancelled" });
  });

  it("reports a project that is no longer readable or registered", async () => {
    const t = setup();
    const id = await selected(t);
    t.ready();
    t.projects.confirm.mockResolvedValueOnce({ ok: false, code: "project_unavailable" });
    expect(operation(await t.ask({ op: "complete", sessionId: id, requestId: "d1" }))).toMatchObject({ state: "failed", error: { code: "project_unavailable" } });
    expect(t.projects.saveCompletion).not.toHaveBeenCalled();
  });
});

describe("renderer requests", () => {
  it("accept the socket DTO without its version and token, and nothing else", () => {
    expect(rendererRequest("start", {})).toEqual({ v: 2, token: "", op: "start" });
    expect(rendererRequest("status", { sessionId: "s1" })).toEqual({ v: 2, token: "", op: "status", sessionId: "s1" });
    expect(rendererRequest("cancel", { sessionId: "s1", requestId: "r1", operationId: "o1" })).toMatchObject({ op: "cancel" });
    expect(rendererRequest("status", { v: 2, sessionId: "s1" })).toBeNull();
    expect(rendererRequest("status", { token: "x", sessionId: "s1" })).toBeNull();
    expect(rendererRequest("status", { sessionId: "s1", extra: 1 })).toBeNull();
    expect(rendererRequest("cancel", { sessionId: "s1", requestId: "r1" })).toBeNull();
    expect(rendererRequest("status", null)).toBeNull();
    expect(rendererRequest("status", [])).toBeNull();
  });

  it("name channels in the onboarding namespace without reusing the old wizard's", () => {
    expect(Object.values(ONBOARDING_CHANNELS)).toEqual(["onboarding:start", "onboarding:status", "onboarding:cancel", "onboarding:inspect", "onboarding:select", "onboarding:clone", "onboarding:complete", "onboarding:changed"]);
  });
});

describe("the window's clone", () => {
  const URL = "https://github.com/acme/studio";
  const window = (request: Record<string, unknown>) => ({ v: 2, token: "", ...request }) as OnboardingRequest;
  async function planned(t: ReturnType<typeof setup>, destination = "/Users/ada/studio") {
    const id = await session(t);
    const op = operation(await t.service.answerWindow(window({ op: "project_inspect", sessionId: id, requestId: "wi1", url: URL, destination })));
    return { id, inspectionId: op.inspection!.inspectionId, destination };
  }

  it("only downloads: the window learns the checkout, nothing is registered, and no socket reply carries it", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    const reply = operation(await t.service.answerWindow(window({ op: "project_clone", sessionId: id, requestId: "wc1", inspectionId, destination })));
    expect(reply).toMatchObject({ kind: "project_clone", state: "succeeded", checkout: destination });
    expect(reply.project).toBeUndefined();
    expect(t.projects.checkout).toHaveBeenCalledWith(URL, destination, expect.any(AbortSignal), expect.any(Function));
    expect(t.projects.clone).not.toHaveBeenCalled();
    expect(t.projects.select).not.toHaveBeenCalled();
    // The socket's replies (validated against app-socket v2 by ask) never show the window's own clone, whose success has
    // no project.
    const all = state(await t.ask({ op: "status", sessionId: id }));
    expect(all.project).toBeNull();
    expect(JSON.stringify(all)).not.toContain("checkout");
    expect(await t.ask({ op: "status", sessionId: id, operationId: reply.operationId })).toMatchObject({ ok: false, error: { code: "operation_not_found" } });
    expect(await t.ask({ op: "cancel", sessionId: id, requestId: "x9", operationId: reply.operationId })).toMatchObject({ ok: false, error: { code: "operation_not_found" } });
    // A reconnected window restores the same result from its own read and from the published state.
    expect(state(await t.service.answerWindow(window({ op: "status", sessionId: id, operationId: reply.operationId }))).operations[0]).toMatchObject({ checkout: destination });
    expect(t.published.at(-1)!.operations.find(o => o.operationId === reply.operationId)).toMatchObject({ checkout: destination });
    // completion has no project to save until one is selected.
    t.ready();
    expect(await t.ask({ op: "complete", sessionId: id, requestId: "done" })).toMatchObject({ ok: false, error: { code: "no_project" } });
  });

  it("runs once under a duplicate submit and concurrent CLI status reads", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    const held = deferred<{ ok: true; path: string }>();
    t.projects.checkout.mockImplementationOnce(() => held.promise);
    const request = window({ op: "project_clone", sessionId: id, requestId: "wc1", inspectionId, destination });
    const first = t.service.answerWindow(request);
    const reads = [t.ask({ op: "status", sessionId: id }), t.ask({ op: "status", sessionId: id })];
    const second = t.service.answerWindow(request);
    const running = [operation(await first), operation(await second)];
    await Promise.all(reads);
    expect(running[0]).toMatchObject({ state: "running" });
    expect(running[1]!.operationId).toBe(running[0]!.operationId);
    // Another request id is more project work, which waits for this one.
    expect(await t.service.answerWindow(window({ op: "project_clone", sessionId: id, requestId: "wc2", inspectionId, destination }))).toMatchObject({ ok: false, error: { code: "busy" } });
    held.resolve({ ok: true, path: destination });
    await settle();
    expect(t.projects.checkout).toHaveBeenCalledOnce();
    expect(operation(await t.service.answerWindow(request))).toMatchObject({ state: "succeeded", checkout: destination });
  });

  it("refuses a request made with the inspection of an earlier destination", async () => {
    const t = setup();
    const { id, inspectionId } = await planned(t);
    await t.service.answerWindow(window({ op: "project_inspect", sessionId: id, requestId: "wi2", url: URL, destination: "/Users/ada/elsewhere" }));
    expect(await t.service.answerWindow(window({ op: "project_clone", sessionId: id, requestId: "wc1", inspectionId, destination: "/Users/ada/studio" }))).toMatchObject({ ok: false, error: { code: "inspection_stale" } });
    expect(t.projects.checkout).not.toHaveBeenCalled();
  });

  it("a cancel before the checkout is published cleans up and leaves nothing to restore", async () => {
    const t = setup();
    const { id, inspectionId, destination } = await planned(t);
    let signal: AbortSignal | undefined;
    t.projects.checkout.mockImplementationOnce((_u: string, _d: string, s: AbortSignal) => { signal = s; return new Promise(resolve => s.addEventListener("abort", () => resolve({ ok: false, cancelled: true }))); });
    const op = operation(await t.service.answerWindow(window({ op: "project_clone", sessionId: id, requestId: "wc1", inspectionId, destination })));
    await t.service.answerWindow(window({ op: "cancel", sessionId: id, requestId: "x1", operationId: op.operationId }));
    expect(signal?.aborted).toBe(true);
    await settle();
    const after = state(await t.service.answerWindow(window({ op: "status", sessionId: id, operationId: op.operationId }))).operations[0];
    expect(after).toMatchObject({ state: "cancelled" });
    expect(after).not.toHaveProperty("checkout");
  });

  it("the CLI's clone keeps registering what it cloned, and its v2 reply is unchanged", async () => {
    const t = setup();
    const id = await session(t);
    const plan = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: URL, destination: "/Users/ada/studio", includeRoots: true }));
    const reply = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId: plan.inspection!.inspectionId, destination: "/Users/ada/studio", includeRoots: true }));
    expect(reply).toEqual({ operationId: reply.operationId, requestId: "c1", kind: "project_clone", state: "succeeded", project: { root: "/Users/ada/studio" } });
    expect(t.projects.clone).toHaveBeenCalledWith(URL, "/Users/ada/studio", expect.any(AbortSignal), expect.any(Function), null, undefined, true);
    expect(t.projects.checkout).not.toHaveBeenCalled();
  });

  it("the CLI's Separate folder clone keeps its plan and reply", async () => {
    const t = setup();
    const id = await session(t);
    const destination = "/Users/ada/studio", doanFolder = "/Users/ada/studio-doan";
    const plan = { path: destination, doanFolder, remote: "acme/studio", newFolder: true, existingProject: false, changes: [".git/" as const, ".git/info/doan-source" as const] };
    t.projects.previewSeparate = vi.fn(async () => ({ repositories: [{ remote: "acme/studio", names: ["origin"] }], plan }));
    t.projects.clone.mockResolvedValueOnce({ ok: true, root: doanFolder });
    const inspected = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: URL, destination, doanFolder }));
    expect(inspected.inspection?.clone).toEqual({ destination, doanFolder, changes: plan.changes });
    const reply = operation(await t.ask({ op: "project_clone", sessionId: id, requestId: "c1", inspectionId: inspected.inspection!.inspectionId, destination, doanFolder }));
    expect(reply).toEqual({ operationId: reply.operationId, requestId: "c1", kind: "project_clone", state: "succeeded", project: { root: doanFolder } });
    expect(t.projects.clone).toHaveBeenCalledWith(URL, destination, expect.any(AbortSignal), expect.any(Function), null, plan);
    expect(t.projects.checkout).not.toHaveBeenCalled();
  });

  it("names each URL match's checkout for the window only", async () => {
    const t = setup();
    const id = await session(t);
    t.projects.inspectUrl.mockResolvedValue([{ path: "/code/platform/apps/b2e", changes: [], worktreeRoot: "/code/platform" }]);
    const socket = operation(await t.ask({ op: "project_inspect", sessionId: id, requestId: "i1", url: URL, includeRoots: true }));
    expect(socket.inspection?.candidates).toEqual([{ path: "/code/platform/apps/b2e", changes: [] }]);
    const own = operation(await t.service.answerWindow(window({ op: "project_inspect", sessionId: id, requestId: "i2", url: URL, includeRoots: true })));
    expect(own.inspection?.candidates).toEqual([{ path: "/code/platform/apps/b2e", changes: [], worktreeRoot: "/code/platform" }]);
    // The socket's status (the CLI asks with includeRoots) lists the window's inspection without the checkout; the
    // window's own read keeps it.
    for (const read of [state(await t.ask({ op: "status", sessionId: id, includeRoots: true })), state(await t.ask({ op: "status", sessionId: id, operationId: own.operationId, includeRoots: true }))]) {
      expect(read.operations.find(o => o.operationId === own.operationId)?.inspection?.candidates).toEqual([{ path: "/code/platform/apps/b2e", changes: [] }]);
    }
    const windowRead = state(await t.service.answerWindow(window({ op: "status", sessionId: id, operationId: own.operationId })));
    expect(windowRead.operations[0]?.inspection?.candidates[0]).toMatchObject({ worktreeRoot: "/code/platform" });
    expect(t.published.at(-1)!.operations.find(o => o.operationId === own.operationId)?.inspection?.candidates[0]).toMatchObject({ worktreeRoot: "/code/platform" });
  });
});
