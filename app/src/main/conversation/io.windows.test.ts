import { expect, it, vi } from "vitest";
import { parseProcessStarts, sameProcessStart, windowsStartInspector } from "./io";
import { registryIdentity } from "./sessions";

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

it("a failed query is an unknown identity, not a dead process", async () => {
  const inspect = windowsStartInspector(async () => { throw new Error("powershell missing"); });
  await expect(inspect(4242)).rejects.toThrow();
});

it("macOS compares the ps start text exactly, as before", () => {
  expect(sameProcessStart("Tue Oct 27  12:00:00 2026", "Tue Oct 27 12:00:00 2026", "darwin")).toBe(true);
  expect(sameProcessStart("Tue Oct 27 12:00:01 2026", "Tue Oct 27 12:00:00 2026", "darwin")).toBe(false);
});

it("Windows compares the times, within a second, whatever their spelling", () => {
  expect(sameProcessStart("2026-12-10T01:02:03.4560000Z", "2026-12-10T01:02:03.000Z", "win32")).toBe(true);
  expect(sameProcessStart("2026-12-10T01:02:03.4560000Z", "Thu, 10 Dec 2026 01:02:03 GMT", "win32")).toBe(true);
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
