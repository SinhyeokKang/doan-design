import { expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeOccupancy, parseProcessStarts, sameProcessStart, windowsStartInspector } from "./io";
import { recordedStartMs, registryIdentity } from "./sessions";

// One CIM query reads every process's creation time (PoC 2: about 1 s for any number of pids, too slow per pid).
it("reads pid and UTC creation time pairs, ignoring noise lines", () => {
  const out = "#< CLIXML\r\nDOAN_START 4242 2026-12-10T01:02:03.4560000Z\r\nDOAN_START 7 2026-12-09T23:00:00.0000000Z\r\nDOAN_START x 2026\r\nDOAN_START 8 not-a-date\r\n";
  expect(parseProcessStarts(out)).toEqual(new Map([[4242, "2026-12-10T01:02:03.4560000Z"], [7, "2026-12-09T23:00:00.0000000Z"]]));
  expect(parseProcessStarts("")).toEqual(new Map());
});

it("queries once per inspector, lazily, and answers null for a pid it did not list", async () => {
  const run = vi.fn(async () => "DOAN_START 4242 2026-12-10T01:02:03.4560000Z\n");
  const inspect = windowsStartInspector(run);
  expect(run).not.toHaveBeenCalled();
  expect(await inspect(4242)).toBe("2026-12-10T01:02:03.4560000Z");
  expect(await inspect(9)).toBeNull();
  expect(run).toHaveBeenCalledOnce();
});

it("a failed query is an unknown identity, not a dead process, and is logged", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const inspect = windowsStartInspector(async () => { throw new Error("powershell missing"); });
  await expect(inspect(4242)).rejects.toThrow();
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});

it("a record naming Doan's own running child is live without asking for creation times", async () => {
  const config = mkdtempSync(join(tmpdir(), "doan-occupancy-")); mkdirSync(join(config, "sessions"));
  try {
    writeFileSync(join(config, "sessions", "77.json"), JSON.stringify({ pid: 77, sessionId: "s", cwd: "/other", kind: "sdk-ts", version: "2.1.312", procStart: "Thu Dec 10 01:02:03 2026" }));
    const inspect = vi.fn(async () => { throw new Error("no WMI"); });
    expect(await claudeOccupancy(config, "s", inspect, pid => pid === 77)).toBe("occupied");
    expect(inspect).not.toHaveBeenCalled();
    expect(await claudeOccupancy(config, "s", inspect, () => false)).toBe("unknown");
  } finally { rmSync(config, { recursive: true, force: true }); }
});

it("macOS compares the ps start text exactly, as before", () => {
  expect(sameProcessStart("Tue Oct 27  12:00:00 2026", "Tue Oct 27 12:00:00 2026", "darwin")).toBe(true);
  expect(sameProcessStart("Tue Oct 27 12:00:01 2026", "Tue Oct 27 12:00:00 2026", "darwin")).toBe(false);
});

// A reused pid's process was always created after the record was written; a record time later than the creation (a
// start time the CLI took after its own startup) still names the same process.
it("Windows: the record's process is the one created no later than a second after the recorded time", () => {
  expect(sameProcessStart("2026-12-10T01:02:03.4560000Z", "2026-12-10T01:02:03.000Z", "win32")).toBe(true);
  expect(sameProcessStart("2026-12-10T01:02:03.4560000Z", "Thu, 10 Dec 2026 01:02:03 GMT", "win32")).toBe(true);
  expect(sameProcessStart("2026-12-10T01:02:00.0000000Z", "2026-12-10T01:02:09.000Z", "win32")).toBe(true);
  expect(sameProcessStart("2026-12-10T01:02:05.0000000Z", "2026-12-10T01:02:03.000Z", "win32")).toBe(false);
  expect(sameProcessStart("not a date", "2026-12-10T01:02:03.000Z", "win32")).toBe(false);
});

it("a Windows record is this host's when its pid domain is win32 or absent", () => {
  const raw = { pid: 4242, sessionId: "s", procStart: "2026-12-10T01:02:03.000Z" };
  expect(registryIdentity("4242.json", { ...raw, pidDomain: "win32" }, "win32")?.host).toBe(true);
  expect(registryIdentity("4242.json", raw, "win32")?.host).toBe(true);
  expect(registryIdentity("4242.json", { ...raw, pidDomain: "darwin" }, "win32")?.host).toBe(false);
  expect(registryIdentity("4242.json", { ...raw, pidDomain: "win32" }, "darwin")?.host).toBe(false);
});

// Claude Code 2.1.341 on Windows (PC report F-PRV-9): pidDomain "win32:<lowercase hostname>", procStart the process's
// creation FILETIME as a digit string; CIM's CreationDate for that process was 2026-12-11T05:25:35.8553460Z.
const windowsRecord = { pid: 8852, sessionId: "s", cwd: "C:\\work", kind: "sdk-ts", version: "2.1.341", pidDomain: "win32:desktop-sfeugcm", procStart: "134414403358553468" };

it("a Windows record is this host's when its pid domain names this host, case aside, and another host's otherwise", () => {
  expect(registryIdentity("8852.json", windowsRecord, "win32", "DESKTOP-SFEUGCM")).toEqual({ pid: 8852, procStart: "134414403358553468", host: true });
  expect(registryIdentity("8852.json", windowsRecord, "win32", "desktop-other")?.host).toBe(false);
  expect(registryIdentity("8852.json", { ...windowsRecord, pidDomain: "win32" }, "win32", "desktop-other")?.host).toBe(true);
  expect(registryIdentity("8852.json", { ...windowsRecord, procStart: "2026-12-11T05:25:35.855Z" }, "darwin", "desktop-sfeugcm")?.host).toBe(false);
});

it("Windows: a FILETIME procStart names the process CIM reports created at that time, and not a later one", () => {
  expect(sameProcessStart("2026-12-11T05:25:35.8553460Z", windowsRecord.procStart, "win32")).toBe(true);
  expect(sameProcessStart("2026-12-11T05:25:37.0000000Z", windowsRecord.procStart, "win32")).toBe(false);
});

// FILETIME is Windows' spelling only: elsewhere a digit procStart reads as before (Date.parse), so a FILETIME there stays
// an unreadable identity (unknown, the resume refused) rather than a dead record.
it("reads a FILETIME procStart only on Windows; macOS keeps its previous reading", () => {
  const darwin = { ...windowsRecord, pidDomain: "darwin" };
  expect(registryIdentity("8852.json", darwin, "darwin", "mac")).toBeNull();
  expect(registryIdentity("8852.json", darwin, "win32", "mac")).toEqual({ pid: 8852, procStart: "134414403358553468", host: false });
  expect(recordedStartMs("134414403358553468", "win32")).toBe(Date.parse("2026-12-11T05:25:35.855Z"));
  expect(recordedStartMs("134414403358553468", "darwin")).toBeNull();
  expect(recordedStartMs("2026", "darwin")).toBe(Date.parse("2026"));
  expect(recordedStartMs("2026", "win32")).toBeNull();
  expect(recordedStartMs("0134414403358553468", "win32")).toBeNull();
  expect(recordedStartMs("Fri Dec 11 08:39:38 2026", "darwin")).toBe(Date.parse("Fri Dec 11 08:39:38 2026"));
  expect(sameProcessStart("Fri Dec 11 05:25:35 2026", "134414403358553468", "darwin")).toBe(false);
});
