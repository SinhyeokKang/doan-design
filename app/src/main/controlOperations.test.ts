import { expect, it, vi } from "vitest";
import { ControlOperations, controlRaisesWindow, type ControlExecution, type ControlUiAction, type ControlUiRequest } from "./controlOperations";
import type { ControlCaller } from "./controlAuthority";

const caller: ControlCaller = { root: "/repo", conversationId: "a", runnerId: "r", turnId: "one", provider: "codex" };
const action = { kind: "confirm_batch" as const, resource: "conversation" as const, root: "/repo", targets: [{ id: "target", label: "Draft", detail: "Codex" }] };

it("runs source-dependent work only after an ordinary end and cancels it on Stop", async () => {
  const operations = new ControlOperations({ authorize: () => {}, present: () => true, cancel: () => {} });
  const run = vi.fn(async () => ({ status: "completed" as const }));
  const receipt = operations.afterTurn(caller, run);
  expect(receipt.requiresSourceTurnCompletion).toBe(true); expect(run).not.toHaveBeenCalled();
  operations.turnEnded("a", "wrong", false); expect(run).not.toHaveBeenCalled();
  operations.turnEnded("a", "one", false);
  await vi.waitFor(() => expect(operations.get(caller, receipt.operationId).status).toBe("completed"));
  expect(run).toHaveBeenCalledTimes(1);
  const stopped = operations.afterTurn({ ...caller, turnId: "two" }, run);
  operations.turnEnded("a", "two", true);
  expect(operations.get(caller, stopped.operationId).status).toBe("cancelled"); expect(run).toHaveBeenCalledTimes(1);
});

it("admits a renderer write once and retains its actual result when Stop follows admission", async () => {
  let request: ControlUiRequest | undefined;
  const operations = new ControlOperations({ authorize: () => {}, present: value => { request = value; return true; }, cancel: () => {} });
  const receipt = operations.request(caller, { kind: "settings", section: "about" });
  if (!request) throw new Error("missing request");
  operations.waiting(request.id, request.nonce);
  expect(await operations.answer({ ...request, phase: "begin" })).toBe(true);
  expect(await operations.answer({ ...request, phase: "begin" })).toBe(false);
  operations.turnEnded("a", "one", true);
  expect(operations.get(caller, receipt.operationId).status).toBe("running");
  await operations.answer({ ...request, phase: "complete", status: "completed", data: { applied: true } });
  expect(operations.get(caller, receipt.operationId)).toMatchObject({ status: "completed", data: { applied: true } });
  const stopped = operations.request({ ...caller, turnId: "two" }, { kind: "settings", section: "about" });
  operations.turnEnded("a", "two", true);
  expect(await operations.answer({ ...request, phase: "begin" })).toBe(false);
  expect(operations.get(caller, stopped.operationId).status).toBe("cancelled");
});

it("keeps accepted domain work independent of a renderer reload", async () => {
  const operations = new ControlOperations({ authorize: () => {}, present: () => true, cancel: () => {} });
  const run = vi.fn(async () => ({ status: "completed" as const }));
  const receipt = operations.run(caller, run); operations.rendererGone();
  await vi.waitFor(() => expect(operations.get(caller, receipt.operationId).status).toBe("completed"));
  expect(run).toHaveBeenCalledTimes(1);
});

it("reserves deferred operation capacity before admitting source-dependent domain work", () => {
  const operations = new ControlOperations({ authorize: () => {}, present: () => true, cancel: () => {} });
  const admit = vi.fn(), execute = async () => ({ status: "completed" as const });
  operations.afterTurn(caller, execute, admit); expect(admit).toHaveBeenCalledTimes(1);
  for (let i = 1; i < 1000; i++) operations.afterTurn(caller, execute);
  expect(() => operations.afterTurn(caller, execute, admit)).toThrow("operation_limit");
  expect(admit).toHaveBeenCalledTimes(1);
});

it("pins the displayed target set and confirms it at most once", async () => {
  let shown: ControlUiRequest | undefined;
  const run = vi.fn(async () => ({ status: "completed" as const, data: { items: [{ id: "target", outcome: "deleted" }] } }));
  const operations = new ControlOperations({ authorize: () => {}, present: request => { shown = request; return true; }, cancel: () => {} });
  const mutable = structuredClone(action), receipt = operations.request(caller, mutable, run);
  mutable.targets.push({ id: "new", label: "Later", detail: "Codex" });
  expect(receipt.status).toBe("accepted"); expect(run).not.toHaveBeenCalled();
  if (!shown || shown.action.kind !== "confirm_batch") throw new Error("missing confirmation");
  expect(shown.action.targets.map(t => t.id)).toEqual(["target"]);
  await operations.confirm(shown.id, shown.nonce); expect(run).not.toHaveBeenCalled();
  operations.waiting(shown.id, shown.nonce);
  expect(operations.get(caller, receipt.operationId).status).toBe("waiting_for_user");
  await operations.confirm(shown.id, "guessed"); expect(run).not.toHaveBeenCalled();
  await operations.confirm(shown.id, shown.nonce); await operations.confirm(shown.id, shown.nonce);
  expect(run).toHaveBeenCalledTimes(1); expect(operations.get(caller, receipt.operationId).status).toBe("completed");
});

it("preserves the target when Stop or a renderer reload precedes human confirmation", async () => {
  const requests: ControlUiRequest[] = [], run = vi.fn(async () => ({ status: "completed" as const }));
  const operations = new ControlOperations({ authorize: () => {}, present: request => { requests.push(request); return true; }, cancel: () => {} });
  const first = operations.request(caller, action, run);
  operations.turnEnded(caller.conversationId, caller.turnId, true);
  await operations.confirm(requests[0]!.id, requests[0]!.nonce);
  expect(operations.get(caller, first.operationId).status).toBe("cancelled"); expect(run).not.toHaveBeenCalled();
  const next = operations.request({ ...caller, turnId: "two" }, action, run);
  operations.rendererGone(); await operations.confirm(requests[1]!.id, requests[1]!.nonce);
  expect(operations.get(caller, next.operationId).status).toBe("blocked"); expect(run).not.toHaveBeenCalled();
});

it("keeps an approved operation's actual result after the source runner stops", async () => {
  let shown: ControlUiRequest | undefined, finish: ((value: ControlExecution) => void) | undefined;
  const operations = new ControlOperations({ authorize: () => {}, present: request => { shown = request; return true; }, cancel: () => {} });
  const receipt = operations.request(caller, action, () => new Promise(resolve => { finish = resolve; }));
  if (!shown) throw new Error("missing confirmation");
  operations.waiting(shown.id, shown.nonce);
  const executing = operations.confirm(shown.id, shown.nonce);
  operations.turnEnded(caller.conversationId, caller.turnId, true);
  expect(operations.get(caller, receipt.operationId).status).toBe("running");
  finish?.({ status: "completed" as const, data: { items: [{ id: "target", outcome: "deleted" }] } }); await executing;
  expect(operations.get({ ...caller, turnId: "later" }, receipt.operationId).status).toBe("completed");
  expect(() => operations.get({ ...caller, conversationId: "other" }, receipt.operationId)).toThrow("operation_not_found");
});

it("accepts a self-affecting UI workflow without waiting for the originating runner to finish", () => {
  let shown: ControlUiRequest | undefined;
  const operations = new ControlOperations({ authorize: () => {}, present: request => { shown = request; return true; }, cancel: () => {} });
  const receipt = operations.request(caller, { kind: "settings", section: "about" }, undefined, true);
  expect(receipt.requiresSourceTurnCompletion).toBe(true); expect(receipt.status).toBe("accepted");
  expect(shown).toBeUndefined();
  operations.turnEnded(caller.conversationId, caller.turnId, false);
  if (!shown) throw new Error("missing workflow");
  operations.complete(shown.id, shown.nonce, { restarted: true });
  expect(operations.get({ ...caller, turnId: "later" }, receipt.operationId).status).toBe("completed");
});

it("never presents deferred UI work when its source is stopped", () => {
  const present = vi.fn(() => true), operations = new ControlOperations({ authorize: () => {}, present, cancel: () => {} });
  const receipt = operations.request(caller, { kind: "settings", section: "agents" }, undefined, true);
  operations.rendererGone();
  expect(operations.get(caller, receipt.operationId).status).toBe("accepted");
  operations.turnEnded("a", "one", true); operations.turnEnded("a", "one", false);
  expect(present).not.toHaveBeenCalled(); expect(operations.get(caller, receipt.operationId).status).toBe("cancelled");
});

it("a busy renderer can refuse presentation but cannot report a destructive callback completed", () => {
  let shown: ControlUiRequest | undefined;
  const run = vi.fn(async () => ({ status: "completed" as const }));
  const operations = new ControlOperations({ authorize: () => {}, present: request => { shown = request; return true; }, cancel: () => {} });
  const receipt = operations.request(caller, action, run);
  if (!shown) throw new Error("missing request");
  operations.complete(shown.id, shown.nonce, {}, "completed");
  expect(operations.get(caller, receipt.operationId).status).toBe("accepted");
  operations.complete(shown.id, shown.nonce, { reason: "ui_busy" }, "blocked");
  expect(operations.get(caller, receipt.operationId).status).toBe("blocked");
  expect(run).not.toHaveBeenCalled();
});

it("a direct self-affecting operation returns acceptance before executing and remains readable by a later turn", async () => {
  const order: string[] = [];
  const operations = new ControlOperations({ authorize: () => {}, present: () => false, cancel: () => {} });
  const receipt = operations.run(caller, async () => { order.push("executed"); return { status: "completed", data: { stopped: true } }; });
  order.push("accepted");
  expect(receipt.status).toBe("accepted"); expect(order).toEqual(["accepted"]);
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(order).toEqual(["accepted", "executed"]);
  expect(operations.get({ ...caller, turnId: "later" }, receipt.operationId).status).toBe("completed");
});


it("starts UI-gated domain work once and keeps batch confirmation person-owned", async () => {
  let shown: ControlUiRequest | undefined;
  const operations = new ControlOperations({ authorize: () => {}, present: request => { shown = request; return true; }, cancel: () => {} });
  let finish!: (value: ControlExecution) => void;
  const run = vi.fn(() => new Promise<ControlExecution>(resolve => { finish = resolve; }));
  const receipt = operations.startFromUi(caller, { kind: "settings", section: "mcp" }, run);
  if (!shown) throw new Error("not presented");
  expect(run).not.toHaveBeenCalled();
  const request = shown;
  expect(await operations.answer({ ...request, phase: "begin" })).toBe(true);
  expect(await operations.answer({ ...request, phase: "begin" })).toBe(false);
  operations.rendererGone(); operations.turnEnded(caller.conversationId, caller.turnId, true);
  expect(operations.get(caller, receipt.operationId).status).toBe("running");
  finish({ status: "completed", data: { connected: true } });
  await vi.waitFor(() => expect(operations.get(caller, receipt.operationId).status).toBe("completed"));
  expect(run).toHaveBeenCalledTimes(1);
  const batch = operations.request(caller, action, run);
  if (!shown) throw new Error("not presented");
  expect(await operations.answer({ ...shown, phase: "begin" })).toBe(false);
  expect(operations.get(caller, batch.operationId).status).toBe("accepted");
});


it("rechecks caller authority before creating work after an awaited inspection", () => {
  let active = true;
  const present = vi.fn(() => true), execute = vi.fn(async () => ({ status: "completed" as const }));
  const operations = new ControlOperations({ authorize: () => { if (!active) throw new Error("caller_expired"); }, present, cancel: () => {} });
  active = false;
  expect(() => operations.request(caller, action, execute)).toThrow("caller_expired");
  expect(() => operations.run(caller, execute)).toThrow("caller_expired");
  expect(present).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
});


it("reports renderer loss as unknown after an admitted workflow returns to a person decision", async () => {
  let shown: ControlUiRequest | undefined;
  const operations = new ControlOperations({ authorize: () => {}, present: request => { shown = request; return true; }, cancel: () => {} });
  const receipt = operations.request(caller, { kind: "add_projects" });
  if (!shown) throw new Error("not presented");
  await operations.answer({ ...shown, phase: "begin" });
  operations.waiting(shown.id, shown.nonce, { registeredRoots: ["/added"] });
  operations.rendererGone();
  expect(operations.get(caller, receipt.operationId)).toMatchObject({ status: "failed", data: { outcome: "unknown", reason: "renderer_lost" } });
});


it("returns confirmed per-target results only to the matching private renderer request", async () => {
  let request: ControlUiRequest | undefined;
  const execute = vi.fn(async () => ({ status: "partial" as const, data: { items: [{ conversationId: "target", outcome: "busy" }] } }));
  const operations = new ControlOperations({ authorize: () => {}, present: value => { request = value; return true; }, cancel: () => {} });
  const receipt = operations.request(caller, action, execute);
  operations.waiting(receipt.operationId, request!.nonce);
  expect(await operations.confirmResult({ id: receipt.operationId, nonce: "forged" })).toBeNull();
  expect(execute).not.toHaveBeenCalled();
  expect(await operations.confirmResult({ id: receipt.operationId, nonce: request!.nonce })).toMatchObject({ status: "partial", data: { items: [{ conversationId: "target", outcome: "busy" }] } });
  await operations.confirmResult({ id: receipt.operationId, nonce: request!.nonce });
  expect(execute).toHaveBeenCalledOnce();
});

it("brings the window forward only for requests that wait on the person", () => {
  const doc = { root: "/repo", path: "a.html", document: "1-0.5" };
  const raises: ControlUiAction[] = [
    action, { kind: "remove_project", root: "/repo" }, { kind: "recover_project", root: "/repo", action: "locate" }, { kind: "capture", ...doc, composerKey: "k" },
    { kind: "connector_add" }, { kind: "connector_remove", target: {} as never }, { kind: "connector", target: {} as never, action: "connect" as never },
    { kind: "restore_request", root: "/repo", conversationId: "c" }, { kind: "export", root: "/repo", path: "a.html", format: "html" },
    { kind: "project_config", root: "/repo", expectedState: "s", change: { kind: "token_choose" } }, { kind: "add_projects" }, { kind: "buddy", buddy: "doany" as never },
    { kind: "connection", provider: "codex", action: "signIn", expectedGeneration: 0 }, { kind: "connection", provider: "codex", action: "reauth", expectedGeneration: 0 },
    { kind: "connection", provider: "codex", action: "signOut", expectedGeneration: 0 },
  ];
  const stays: ControlUiAction[] = [
    { kind: "read_view" }, { kind: "hide_ui", hidden: true }, { kind: "recover_project", root: "/repo", action: "refresh" }, { kind: "defaults", change: { kind: "inspect" } },
    { kind: "connector_reuse", generation: 0, enabled: true }, { kind: "new_composer", root: "/repo" }, { kind: "recover_draft", root: "/repo", composerKey: "k" },
    { kind: "composer_choices", root: "/repo", conversationId: "c" }, { kind: "composer_choice", root: "/repo", target: { conversationId: "c", provider: "codex", generation: 0, model: null }, change: { kind: "fast", on: true } },
    { kind: "view", ...doc, change: { kind: "pan", dx: 1, dy: 1 } }, { kind: "navigation", destination: "home" }, { kind: "panels", sidebar: false },
    { kind: "sidebar", root: "/repo", expanded: true }, { kind: "selection", ...doc, change: { kind: "clear" } }, { kind: "tree", ...doc }, { kind: "copy_text", ...doc },
    { kind: "read_text", ...doc }, { kind: "locate", ...doc, anchor: { frame: "f" } }, { kind: "settings", section: "agents" }, { kind: "preferences", patch: {} },
    { kind: "app_action", action: "copy_details" }, { kind: "project_settings", root: "/repo" },
    { kind: "connection", provider: "codex", action: "check", expectedGeneration: 0 }, { kind: "connection", provider: "codex", action: "cancel", expectedGeneration: 0 },
  ];
  expect(raises.filter(item => !controlRaisesWindow(item))).toEqual([]);
  expect(stays.filter(item => controlRaisesWindow(item))).toEqual([]);
});

// An after-turn request's own check runs again when the page starts the write (doan_change_project_config thumbnail_set).
it("admits a renderer write only when the request's own check passes again, and keeps that check's code", async () => {
  let request: ControlUiRequest | undefined, ok = true;
  const operations = new ControlOperations({ authorize: () => {}, present: value => { request = value; return true; }, cancel: () => {} });
  const project = { kind: "project_config" as const, root: "/repo", expectedState: "s", change: { kind: "thumbnail_set" as const, path: "/repo/cover.png" } };
  const admit = vi.fn(() => { if (!ok) throw new Error("file_link"); });
  const first = operations.request(caller, project, undefined, true, admit);
  operations.turnEnded("a", "one", false);
  if (!request) throw new Error("missing request");
  expect(admit).not.toHaveBeenCalled();
  expect(await operations.answer({ ...request, phase: "begin" })).toBe(true);
  expect(admit).toHaveBeenCalledTimes(1);
  expect(operations.get(caller, first.operationId).status).toBe("running");

  ok = false; request = undefined;
  const second = operations.request({ ...caller, turnId: "two" }, project, undefined, true, admit);
  operations.turnEnded("a", "two", false);
  if (!request) throw new Error("missing request");
  expect(await operations.answer({ ...(request as ControlUiRequest), phase: "begin" })).toBe(false);
  expect(operations.get(caller, second.operationId)).toMatchObject({ status: "blocked", data: { reason: "file_link" } });
  operations.complete((request as ControlUiRequest).id, (request as ControlUiRequest).nonce, { reason: "request_expired_or_changed" }, "blocked");
  expect(operations.get(caller, second.operationId)).toMatchObject({ status: "blocked", data: { reason: "file_link" } });
});
