import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync, realpathSync, renameSync, constants, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeOccupancy, claudeTranscript, codexSessionExists } from "./io";
import { ConversationStore } from "./store";
const hooks = vi.hoisted(() => ({ open: undefined as undefined | ((path: unknown, flags: number) => void), truncate: false, beforeWrite: undefined as undefined | (() => void), oversizedList: false, phantom: undefined as undefined | string }));
vi.mock("node:fs", async original => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, readdirSync: (path: import("node:fs").PathLike) => hooks.oversizedList ? Array(65537).fill("2026") : hooks.phantom !== undefined && String(path).endsWith("/projects") ? [hooks.phantom, ...fs.readdirSync(path)] : fs.readdirSync(path),
    writeSync: (fd: number, buffer: Uint8Array) => { hooks.beforeWrite?.(); return fs.writeSync(fd, buffer); }, openSync: (path: import("node:fs").PathLike, flags: number, mode?: number) => { hooks.open?.(path, flags); return fs.openSync(path, flags, mode); },
    ftruncateSync: (fd: number, length: number) => { if (hooks.truncate) throw new Error("rollback interrupted"); return fs.ftruncateSync(fd, length); } };
});
const roots: string[] = [];
function temp() { const p = mkdtempSync(join(tmpdir(), "doan-conversation-")); roots.push(p); return p; }
afterEach(() => { hooks.open = undefined; hooks.truncate = false; hooks.beforeWrite = undefined; hooks.oversizedList = false; hooks.phantom = undefined; roots.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
describe("conversation disk boundaries", () => {
  it("persists ordered validated events and rejects traversal, links and corrupt event shapes", () => {
    const root = temp(); const store = new ConversationStore(root);
    const metadata = { conversationId: "conversation-1", root: "/repo", canvas: { path: ".doan/canvases/a.html" }, title: "Title", owner: { kind: "legacy-external" as const }, session: { runtime: "claude" as const, origin: "new" as const, sessionId: "session-1", cwd: "/repo", configDir: "/profile" } };
    store.save([metadata]);
    expect(store.append(metadata.conversationId, "turn-1", { type: "turn.started" }).seq).toBe(1);
    expect(store.append(metadata.conversationId, "turn-1", { type: "message.delta", messageId: "m", text: "hello" }).seq).toBe(2);
    const reopened = new ConversationStore(root); expect(reopened.list()).toEqual([metadata]); expect(reopened.read(metadata.conversationId)).toHaveLength(2);
    expect(() => store.read("../escape")).toThrow();
    const log = join(root, "conversations", "conversation-1.jsonl");
    writeFileSync(log, JSON.stringify({ v: 1, conversationId: "conversation-1", seq: 1, turnId: "t", at: "2026-10-27T00:00:00.000Z", type: "message.done" }) + "\n");
    expect(() => reopened.read(metadata.conversationId)).toThrow();
    rmSync(log); const sentinel = join(temp(), "sentinel"); writeFileSync(sentinel, "unchanged"); symlinkSync(sentinel, log);
    expect(() => store.append(metadata.conversationId, "t", { type: "turn.done" })).toThrow();
    expect(readFileSync(sentinel, "utf8")).toBe("unchanged");
  });
  it("reads bound and restored lines in event v1 and still refuses unknown types and bad canvases", () => {
    const root = temp(); const store = new ConversationStore(root);
    const log = join(root, "conversations", "c.jsonl");
    const line = (seq: number, body: Record<string, unknown>) => JSON.stringify({ v: 1, conversationId: "c", seq, turnId: "t", at: "2026-10-31T00:00:00.000Z", ...body }) + "\n";
    writeFileSync(log, line(1, { type: "turn.started" }) + line(2, { type: "turn.done" }) + line(3, { type: "conversation.bound", canvas: { path: ".doan/canvases/a.html", id: "a" } }) +
      line(4, { type: "conversation.archived" }) + line(5, { type: "conversation.restored" }));
    expect(store.read("c").map(e => e.type)).toEqual(["turn.started", "turn.done", "conversation.bound", "conversation.archived", "conversation.restored"]);
    expect(store.append("c", "t", { type: "conversation.bound", canvas: { path: ".doan/canvases/b.html" } }).seq).toBe(6);
    for (const bad of [{ type: "conversation.unbound" }, { type: "conversation.bound" }, { type: "conversation.bound", canvas: { path: "../a.html" } }]) {
      writeFileSync(log, line(1, { type: "turn.started" }) + line(2, bad));
      expect(() => store.read("c")).toThrow("Invalid conversation event");
    }
  });
  describe("question lines", () => {
    const q = { id: "0", header: "Color", question: "Which color?", options: [{ label: "Red" }, { label: "Blue", description: "Calm" }], multiSelect: false, other: true };
    const request = (questions: unknown[], extra: Record<string, unknown> = {}) => ({ type: "question.request", requestId: "q", questions, ...extra });
    const lines = (body: Record<string, unknown>) => {
      const root = temp(); const store = new ConversationStore(root);
      const line = (seq: number, b: Record<string, unknown>) => JSON.stringify({ v: 1, conversationId: "c", seq, turnId: "t", at: "2026-11-05T00:00:00.000Z", ...b }) + "\n";
      writeFileSync(join(root, "conversations", "c.jsonl"), line(1, { type: "turn.started" }) + line(2, body));
      return () => store.read("c");
    };
    const reads = (body: Record<string, unknown>) => expect(lines(body)().map(e => e.type)).toEqual(["turn.started", body.type]);
    const refuses = (body: Record<string, unknown>) => expect(lines(body)).toThrow("Invalid conversation event");
    it("reads a request at its limits and appends one", () => {
      const label = "l".repeat(512), text = "t".repeat(4_096);
      const full = { id: "x".repeat(512), header: label, question: text, options: Array.from({ length: 8 }, (_, i) => ({ label: `${i}${label.slice(1)}`, description: label })), multiSelect: true, other: false, secret: true };
      reads(request([full, { ...q, id: "1" }, { ...q, id: "2" }, { ...q, id: "3" }]));
      reads(request([{ ...q, header: "", options: [] }]));
      const root = temp(); const store = new ConversationStore(root);
      store.save([{ conversationId: "c", root: "/repo", title: "T", owner: { kind: "legacy-external" }, session: { runtime: "claude", origin: "new", sessionId: "s", cwd: "/repo", configDir: "/profile" } }]);
      store.append("c", "t", { type: "turn.started" });
      expect(store.append("c", "t", { type: "question.request", requestId: "q", questions: [q] }).seq).toBe(2);
      expect(store.append("c", "t", { type: "question.resolved", requestId: "q", outcome: "answered", answers: { "0": { selected: ["Red"], other: "and blue" } } }).seq).toBe(3);
      expect(store.read("c").map(e => e.type)).toEqual(["turn.started", "question.request", "question.resolved"]);
    });
    it("reads a question answered by the next message, and refuses another value for that mark", () => {
      reads(request([q], { reply: true }));
      for (const reply of [false, "yes", 1, null]) refuses(request([q], { reply }));
    });
    it("ignores fields it does not know, as on the other event types", () => {
      reads(request([{ ...q, preview: "later" }], { later: 1 }));
      reads({ type: "question.resolved", requestId: "q", outcome: "skipped", note: "later" });
    });
    it("refuses requests past a limit or with a shape it cannot answer", () => {
      const over = (field: string, n: number) => request([{ ...q, [field]: "x".repeat(n) }]);
      for (const bad of [
        request([]), request([q, { ...q, id: "1" }, { ...q, id: "2" }, { ...q, id: "3" }, { ...q, id: "4" }]),
        over("header", 513), over("question", 4_097), over("id", 513), request([{ ...q, question: "" }]), request([{ ...q, id: "" }]),
        request([{ ...q, options: Array.from({ length: 9 }, (_, i) => ({ label: String(i) })) }]),
        request([{ ...q, options: [{ label: "x".repeat(513) }] }]), request([{ ...q, options: [{ label: "Red", description: "x".repeat(513) }] }]), request([{ ...q, options: [{ label: "" }] }]),
        request([{ ...q, options: [], other: false }]), request([q, q]), request([{ ...q, multiSelect: "no" }]), request([{ ...q, other: undefined }]), request([{ ...q, secret: false }]),
        request("q" as never), { type: "question.request", questions: [q] },
      ]) refuses(bad);
    });
    it("reads each outcome and refuses answers outside an answered one or of the wrong shape", () => {
      reads({ type: "question.resolved", requestId: "q", outcome: "answered", answers: { "0": { selected: ["Red", "Blue"] }, "1": { selected: [], other: "x".repeat(4_096) } } });
      reads({ type: "question.resolved", requestId: "q", outcome: "answered", answers: {} });
      reads({ type: "question.resolved", requestId: "q", outcome: "expired" });
      for (const bad of [
        { type: "question.resolved", requestId: "q", outcome: "declined" }, { type: "question.resolved", outcome: "skipped" },
        { type: "question.resolved", requestId: "q", outcome: "skipped", answers: {} },
        { type: "question.resolved", requestId: "q", outcome: "answered", answers: { "0": { selected: "Red" } } },
        { type: "question.resolved", requestId: "q", outcome: "answered", answers: { "0": { selected: ["x".repeat(513)] } } },
        { type: "question.resolved", requestId: "q", outcome: "answered", answers: { "0": { selected: [], other: "x".repeat(4_097) } } },
        { type: "question.resolved", requestId: "q", outcome: "answered", answers: { "0": { selected: Array(9).fill("a") } } },
        { type: "question.resolved", requestId: "q", outcome: "answered", answers: [] },
      ]) refuses(bad);
    });
  });
  it("refuses missing and malformed Claude registries and compares UTC process identity", async () => {
    const config = temp(); const start = "Tue Oct 27 12:00:00 2026";
    const inspect = async (pid: number) => pid === 12 ? start : null;
    expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown");
    mkdirSync(join(config, "sessions")); expect(await claudeOccupancy(config, "s", inspect)).toBe("free");
    writeFileSync(join(config, "sessions", "12.json"), JSON.stringify({ pid: 12, sessionId: "s", cwd: "/other", kind: "interactive", version: "2.1.312", procStart: start }));
    expect(await claudeOccupancy(config, "s", inspect)).toBe("occupied");
    writeFileSync(join(config, "sessions", "12.json"), JSON.stringify({ pid: 12, sessionId: "s", cwd: "/other", kind: "interactive", version: "2.1.312", procStart: "Mon Oct 26 12:00:00 2026" }));
    expect(await claudeOccupancy(config, "s", inspect)).toBe("free");
    // Claude Code writes a per-process key file beside each record; it is skipped, never parsed.
    writeFileSync(join(config, "sessions", `12.${"a".repeat(64)}.key`), "not json", { mode: 0o600 });
    expect(await claudeOccupancy(config, "s", inspect)).toBe("free");
    writeFileSync(join(config, "sessions", "12.json"), JSON.stringify({ pid: 12, sessionId: "s", cwd: "/other", kind: "interactive", version: "2.1.283", procStart: start }));
    expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown");
    rmSync(join(config, "sessions", "12.json"));
    writeFileSync(join(config, "sessions", "12.key"), "not json"); expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown");
    rmSync(join(config, "sessions", "12.key"));
    writeFileSync(join(config, "sessions", "bad.json"), "broken"); expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown");
  });
  it("accepts live registry records at or above the floor and cannot verify a live one below it or in another shape", async () => {
    const config = temp(); const start = "Wed Oct 28 10:40:00 2026"; mkdirSync(join(config, "sessions"));
    const inspect = async (pid: number) => pid === 12 || pid === 13 ? start : null;
    const write = (pid: number, sessionId: string, version: unknown) => writeFileSync(join(config, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: "/other", kind: "interactive", version, procStart: start }));
    for (const version of ["2.1.284", "2.1.400", "3.0.0", "2.1.400-beta.1"]) { write(12, "s", version); expect(await claudeOccupancy(config, "s", inspect)).toBe("occupied"); }
    write(12, "x", "2.1.400");
    // A live record below the floor or in another shape may hold the target session under a sessionId it does not report.
    for (const version of ["2.1.283", "v2.1.400", "2.1.400 (Claude Code)", 2, null]) { write(13, "other", version); expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown"); }
    // Every record is read: one holding the target is reported as in use even beside one that cannot be verified.
    write(12, "s", "2.1.400"); expect(await claudeOccupancy(config, "s", inspect)).toBe("occupied");
    // The same records with no live process behind them block nothing.
    write(12, "x", "2.1.400"); expect(await claudeOccupancy(config, "s", async () => null)).toBe("free");
  });
  // A record without procStart, as one a killed CLI leaves behind (POSTMORTEM 2026-11-13), is judged by its pid: no
  // process means an ended one's record; a live pid is judged by its sessionId.
  describe("records without procStart (Claude Code 2.1.323)", () => {
    const start = "Fri Nov 13 01:00:00 2026";
    const record = (pid: number, sessionId: string, extra: object = {}) => ({ pid, sessionId, cwd: "/other", startedAt: 1, version: "2.1.323", kind: "interactive", entrypoint: "sdk-ts", pidDomain: "darwin", status: "idle", ...extra });
    function profile(records: object[]) {
      const config = temp(); mkdirSync(join(config, "sessions"));
      for (const value of records) writeFileSync(join(config, "sessions", `${(value as { pid: number }).pid}.json`), JSON.stringify(value));
      return config;
    }
    it("skips a dead record beside the target's own live record (with procStart), which still refuses", async () => {
      const config = profile([record(20, "killed"), { ...record(21, "s"), procStart: start }]);
      const inspect = async (pid: number) => pid === 21 ? start : null;
      expect(await claudeOccupancy(config, "s", inspect)).toBe("occupied");
      expect(await claudeOccupancy(config, "other", inspect)).toBe("free");
    });
    it("skips a dead record of the target itself", async () => {
      expect(await claudeOccupancy(profile([record(20, "s")]), "s", async () => null)).toBe("free");
    });
    it("skips a live record of another session", async () => {
      expect(await claudeOccupancy(profile([record(30, "busy-elsewhere"), record(20, "killed")]), "s", async (pid: number) => pid === 30 ? start : null)).toBe("free");
    });
    it("refuses a live record of the target as in use", async () => {
      expect(await claudeOccupancy(profile([record(30, "s"), record(20, "killed")]), "s", async (pid: number) => pid === 30 ? start : null)).toBe("occupied");
    });
    it("still cannot verify a live record below the floor or in another shape", async () => {
      const live = async (pid: number) => pid === 30 ? start : null;
      expect(await claudeOccupancy(profile([record(30, "other", { version: "2.1.283" })]), "s", live)).toBe("unknown");
      expect(await claudeOccupancy(profile([record(30, "other", { kind: 3 })]), "s", live)).toBe("unknown");
    });
    it("lets procStart decide when it is there: a reused pid with another start is an ended record", async () => {
      expect(await claudeOccupancy(profile([{ ...record(30, "s"), procStart: "Mon Oct 26 12:00:00 2026" }]), "s", async () => start)).toBe("free");
    });
    it("cannot tell for a record of another PID domain that names the target", async () => {
      const never = async () => { throw new Error("ps must not run for another PID domain"); };
      expect(await claudeOccupancy(profile([record(30, "s", { pidDomain: "linux:machine-id:1" })]), "s", never)).toBe("unknown");
      expect(await claudeOccupancy(profile([record(30, "other", { pidDomain: "linux:machine-id:1" })]), "s", never)).toBe("free");
    });
  });
  it("judges the Claude desktop record shape and other live kinds by the session being resumed", async () => {
    // The fields Claude desktop's bundled claude-code 2.1.321 writes; every value is fake.
    const config = temp(); const start = "Thu Nov 12 09:00:00 2026"; mkdirSync(join(config, "sessions"));
    const desktop = { pid: 4242, sessionId: "desktop-uuid", cwd: "/work", startedAt: 1, procStart: start, version: "2.1.321", peerProtocol: 1, peerFeatures: [],
      kind: "interactive", entrypoint: "claude-desktop", hostSessionId: "local_fake", pidDomain: "darwin", asksForConvertedSkills: null, messagingSocketPath: "/tmp/fake.sock",
      name: "n", nameSource: "auto", nameSince: 1, status: "busy", updatedAt: 1, statusUpdatedAt: 1 };
    const write = (value: object) => writeFileSync(join(config, "sessions", "4242.json"), JSON.stringify(value));
    writeFileSync(join(config, "sessions", `4242.${"c".repeat(64)}.key`), "x", { mode: 0o600 });
    const inspect = async (pid: number) => pid === 4242 ? start : null;
    write(desktop);
    expect(await claudeOccupancy(config, "terminal-uuid", inspect)).toBe("free");
    expect(await claudeOccupancy(config, "desktop-uuid", inspect)).toBe("occupied");
    write({ ...desktop, kind: "bg", entrypoint: "cli" });
    expect(await claudeOccupancy(config, "terminal-uuid", inspect)).toBe("free");
    expect(await claudeOccupancy(config, "desktop-uuid", inspect)).toBe("occupied");
    // Another PID domain: the host cannot tell whether it lives, so only an intact record of another session is skipped.
    const foreign = { ...desktop, pidDomain: "linux:machine-id:4026531836" };
    const never = async () => { throw new Error("ps must not run for another PID domain"); };
    write(foreign);
    expect(await claudeOccupancy(config, "terminal-uuid", never)).toBe("free");
    expect(await claudeOccupancy(config, "desktop-uuid", never)).toBe("unknown");
    write({ ...foreign, version: "2.1.200" }); expect(await claudeOccupancy(config, "terminal-uuid", never)).toBe("unknown");
    for (const pidDomain of [null, 1, ["darwin"]]) { write({ ...desktop, pidDomain }); expect(await claudeOccupancy(config, "terminal-uuid", inspect)).toBe("unknown"); }
  });
  it("skips stale Claude registry records and still finds the live one holding the target", async () => {
    const config = temp(); const start = "Thu Nov 12 09:00:00 2026"; mkdirSync(join(config, "sessions"));
    const inspect = async (pid: number) => pid === 20 ? start : pid === 21 ? "Wed Nov 11 09:00:00 2026" : null;
    // A crashed process left malformed records: one whose pid is gone, one whose pid was reused by another process.
    writeFileSync(join(config, "sessions", "21.json"), JSON.stringify({ pid: 21, sessionId: "s", procStart: start, version: "2.1.100" }));
    writeFileSync(join(config, "sessions", "22.json"), JSON.stringify({ pid: 22, procStart: start, kind: 7 }));
    expect(await claudeOccupancy(config, "s", inspect)).toBe("free");
    writeFileSync(join(config, "sessions", "20.json"), JSON.stringify({ pid: 20, sessionId: "s", cwd: "/w", kind: "interactive", entrypoint: "claude-desktop", version: "2.1.321", pidDomain: "darwin", procStart: start }));
    expect(await claudeOccupancy(config, "s", inspect)).toBe("occupied");
    expect(await claudeOccupancy(config, "t", inspect)).toBe("free");
  });
  it("fails a Claude registry record closed when its identity, file or process cannot be read", async () => {
    const config = temp(); const start = "Thu Nov 12 09:00:00 2026"; mkdirSync(join(config, "sessions"));
    const inspect = async (pid: number) => pid === 30 ? start : null;
    const live = { pid: 30, sessionId: "x", cwd: "/w", kind: "interactive", version: "2.1.321", procStart: start };
    const path = join(config, "sessions", "30.json");
    // A missing procStart is a 2.1.323 record and is judged by its pid (the describe above); one that is there but
    // unreadable is a shape this reader does not know.
    for (const value of [{ ...live, pid: 31 }, { ...live, procStart: 1 }, { ...live, pid: undefined }]) { writeFileSync(path, JSON.stringify(value)); expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown"); }
    writeFileSync(path, "{broken"); expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown");
    writeFileSync(path, JSON.stringify(live)); expect(await claudeOccupancy(config, "s", inspect)).toBe("free");
    expect(await claudeOccupancy(config, "s", async () => { throw new Error("ps failed"); })).toBe("unknown");
    chmodSync(path, 0o000);
    try { expect(await claudeOccupancy(config, "s", inspect)).toBe("unknown"); } finally { chmodSync(path, 0o600); }
  });
  it("skips a Claude registry record that ended between listing and reading", async () => {
    const config = realpathSync(temp()); const start = "Thu Nov 12 09:00:00 2026"; mkdirSync(join(config, "sessions"));
    const path = join(config, "sessions", "40.json");
    writeFileSync(path, JSON.stringify({ pid: 40, sessionId: "s", cwd: "/w", kind: "interactive", version: "2.1.321", procStart: start }));
    hooks.open = opened => { if (opened === path) rmSync(path); };
    expect(await claudeOccupancy(config, "s", async () => start)).toBe("free");
  });
  it("cannot verify a Claude registry whose sessions directory vanished between listing and reading", async () => {
    const config = realpathSync(temp()); const start = "Thu Nov 12 09:00:00 2026"; const directory = join(config, "sessions"); mkdirSync(directory);
    const path = join(directory, "40.json");
    writeFileSync(path, JSON.stringify({ pid: 40, sessionId: "s", cwd: "/w", kind: "interactive", version: "2.1.321", procStart: start }));
    hooks.open = opened => { if (opened === path) rmSync(directory, { recursive: true }); };
    expect(await claudeOccupancy(config, "s", async () => start)).toBe("unknown");
  });
  it("lets one doan Claude conversation resume while another runs in the same dedicated profile", async () => {
    // The record shape a running doan SDK turn leaves in the dedicated profile: interactive, sdk-ts.
    const config = temp(); const start = "Wed Oct 28 10:40:00 2026"; mkdirSync(join(config, "sessions"));
    const running = { pid: 55058, sessionId: "running-y", cwd: "/repo-y", kind: "interactive", entrypoint: "sdk-ts", version: "2.1.312", procStart: start };
    writeFileSync(join(config, "sessions", "55058.json"), JSON.stringify(running));
    writeFileSync(join(config, "sessions", `55058.${"1f".repeat(32)}.key`), "x", { mode: 0o600 });
    const inspect = async (pid: number) => pid === 55058 ? start : null;
    expect(await claudeOccupancy(config, "idle-x", inspect)).toBe("free");
    expect(await claudeOccupancy(config, "running-y", inspect)).toBe("occupied");
    // A record left by a killed run of the same version is dead and does not block.
    expect(await claudeOccupancy(config, "running-y", async () => null)).toBe("free");
  });
});
it("keeps seq consistent when a regular log is replaced before the append open", () => {
  const root = realpathSync(temp()); const store = new ConversationStore(root);
  store.append("c", "t", { type: "turn.started" }); const path = join(root, "conversations", "c.jsonl");
  hooks.open = (opened, flags) => {
    if (opened === path && (flags & constants.O_APPEND)) { hooks.open = undefined; renameSync(path, path + ".old"); writeFileSync(path, ""); }
  };
  store.append("c", "t", { type: "turn.done" });
  expect(store.read("c").map(e => e.seq)).toEqual([1]);
  expect(JSON.parse(readFileSync(path + ".old", "utf8")).seq).toBe(1);
});

// A bind cuts the bound conversation's history back to its prefix when it fails; that cut is the rollback interrupted here.
it("recovers an interrupted rollback on restart before exposing history", () => {
  const root = temp(); const store = new ConversationStore(root);
  const old = { conversationId: "old", root: "/repo", title: "old", owner: { kind: "legacy-external" as const }, session: { runtime: "codex" as const, origin: "new" as const, sessionId: "s", configDir: "/profile", cwd: "/repo" } };
  const canvas = { path: ".doan/canvases/a.html", id: "a" };
  store.save([old]); store.append("old", "t", { type: "turn.done" }); const before = store.read("old");
  const append = store.append.bind(store);
  vi.spyOn(store, "append").mockImplementation((id, turn, body) => { if (id === "old" && body.type === "turn.started") throw new Error("disk full"); return append(id, turn, body); });
  hooks.truncate = true;
  expect(() => store.acceptChange({ kind: "bind", id: "old", canvas, replaced: [] }, [{ ...old, canvas }], [
    { id: "old", turn: "t", body: { type: "conversation.bound", canvas } },
    { id: "old", turn: "t", body: { type: "turn.started" } },
  ])).toThrow("rollback interrupted");
  expect(() => store.list()).toThrow("rollback interrupted");
  hooks.truncate = false;
  const restarted = new ConversationStore(root);
  expect(restarted.list()).toEqual([old]); expect(restarted.read("old")).toEqual(before);
});
it("keeps a committed replacement when recovery finds the committed index", () => {
  const root = temp(); const store = new ConversationStore(root);
  const entry = { conversationId: "new", root: "/repo", title: "new", owner: { kind: "legacy-external" as const }, session: { runtime: "codex" as const, origin: "new" as const, sessionId: "s", configDir: "/profile", cwd: "/repo" } };
  store.append("new", "t", { type: "turn.started" }); store.save([entry]);
  writeFileSync(join(root, "conversations", "start-undo.json"), JSON.stringify({ id: "new", previous: [] }));
  const restarted = new ConversationStore(root); expect(restarted.list()).toEqual([entry]); expect(restarted.read("new")).toHaveLength(1);
});

it("appends to the verified object if its pathname is replaced after reading", () => {
  const root = realpathSync(temp()); const store = new ConversationStore(root);
  store.append("c", "t", { type: "turn.started" }); const path = join(root, "conversations", "c.jsonl");
  hooks.beforeWrite = () => { hooks.beforeWrite = undefined; renameSync(path, path + ".pinned"); writeFileSync(path, ""); };
  expect(store.append("c", "t", { type: "turn.done" }).seq).toBe(2);
  expect(readFileSync(path, "utf8")).toBe("");
  expect(readFileSync(path + ".pinned", "utf8").trim().split("\n").map(line => JSON.parse(line).seq)).toEqual([1, 2]);
});
it("fails closed when the Codex storage enumeration budget is exhausted", () => {
  const root = realpathSync(temp()); mkdirSync(join(root, "sessions")); hooks.oversizedList = true;
  expect(codexSessionExists(root, "01a178ba-f9dc-7161-9544-f20f656064a1", root)).toBe(false);
});
// Finder and other tools leave plain files beside the project directories, in any listing order.
it("finds a Claude transcript past plain files in projects/ but never through a linked project directory", () => {
  const config = realpathSync(temp()), id = "11111111-1111-4111-8111-111111111111", dir = join(config, "projects", "-repo");
  mkdirSync(dir, { recursive: true });
  for (const name of [".DS_Store", "!", "0", "A", "_", "a", "~", "-", "-a"]) writeFileSync(join(config, "projects", name), "");
  writeFileSync(join(dir, `${id}.jsonl`), "{}\n");
  expect(claudeTranscript(config, id)).toBe(join(dir, `${id}.jsonl`));
  rmSync(join(dir, `${id}.jsonl`));
  const elsewhere = realpathSync(temp()); writeFileSync(join(elsewhere, `${id}.jsonl`), "{}\n");
  symlinkSync(elsewhere, join(config, "projects", "linked"));
  expect(claudeTranscript(config, id)).toBeNull();
});
// A name listed and then removed before it is looked at (Finder rewriting .DS_Store) is skipped, not a failed lookup.
it("finds a Claude transcript past a projects/ entry that disappeared after the listing", () => {
  const config = realpathSync(temp()), id = "11111111-1111-4111-8111-111111111111", dir = join(config, "projects", "-repo");
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${id}.jsonl`), "{}\n");
  hooks.phantom = ".DS_Store";
  expect(claudeTranscript(config, id)).toBe(join(dir, `${id}.jsonl`));
});
