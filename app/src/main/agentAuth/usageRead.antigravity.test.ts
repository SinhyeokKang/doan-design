import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { AuthProcess, Spawn } from "./manager";
import { readUsage } from "./usageRead";

const response = readFileSync(new URL("./fixtures/antigravity-usage.json", import.meta.url), "utf8");
const lease = { command: "/bin/agy", profileDir: "/profile", env: { HOME: "/profile" } };
function process() {
  let output!: Parameters<AuthProcess["onOutput"]>[0];
  let exited!: (code: number | null) => void, drained!: () => void;
  const exit = new Promise<number | null>(resolve => { exited = resolve; });
  const gone = new Promise<void>(resolve => { drained = resolve; });
  const stop = vi.fn(() => { exited(null); drained(); });
  const spawn: Spawn = vi.fn((): AuthProcess => ({ onOutput: fn => { output = fn; }, exit, gone, stop }));
  return { spawn, stop, exited, drained, output: (text: string, stream?: "stderr") => output(text, stream) };
}

describe("Antigravity usage read", () => {
  it("runs only /usage in the profile and reads stdout drained after exit", async () => {
    const child = process();
    const pending = readUsage("antigravity", lease, { fenceRule: "win32", spawn: child.spawn, now: () => 1000 });
    expect(child.spawn).toHaveBeenCalledWith("/bin/agy", ["-p", "/usage", "--output-format", "json"], { cwd: "/profile", env: lease.env });
    child.exited(0);
    child.output("diagnostic", "stderr"); child.output(response.slice(0, 50)); child.output(response.slice(50)); child.drained();
    expect(await pending).toMatchObject({ status: "ok", readAt: 1000, windows: [
      { id: "gemini-weekly", group: "Gemini" }, { id: "3p-5h", group: "Claude and GPT" }, { id: "3p-weekly", group: "Claude and GPT" },
    ] });
    expect(child.stop).toHaveBeenCalled();
  });
  it.each([[0, "not json"], [1, response], [0, "x".repeat(4 * 1024 * 1024 + 1)]])("refuses unreadable or failed output", async (code, text) => {
    const child = process();
    const pending = readUsage("antigravity", lease, { fenceRule: "win32", spawn: child.spawn, now: () => 1000 });
    child.output(text); child.exited(code); child.drained();
    expect(await pending).toEqual({ status: "unavailable", reason: "read_failed", readAt: 1000 });
    expect(child.stop).toHaveBeenCalled();
  });
  const windows = { command: "C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe", profileDir: "C:\\Users\\me\\AppData\\Roaming\\doan\\agent-auth\\profiles\\antigravity", env: { USERPROFILE: "C:\\p" } };
  const secret = "secret-token@example.com";
  it.each([
    [3221225477, `not json ${secret}`, "the process exited unsuccessfully (exit code 3221225477, stdout 33 bytes)"],
    [1, "", "the process exited unsuccessfully (exit code 1, stdout empty)"],
    [0, "", "the answer was empty"],
    [0, `{"a":"${secret}"`, "the answer was not JSON (31 bytes)"],
    [0, JSON.stringify({ status: "ERROR", response: secret }), "the answer had an unexpected shape (status ERROR, command missing)"],
    [0, JSON.stringify({ status: secret, command: { name: "usage" } }), "the answer had an unexpected shape (status other, command usage, groups missing)"],
    [0, JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [{ name: secret, buckets: [{ id: "w", window: "weekly", remaining_fraction: "x" }] }] } } }),
      "the answer had an unexpected shape (status SUCCESS, command usage, 1 groups, bucket fields wrong: remaining_fraction)"],
    [0, JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [{ name: "G", buckets: [
      { id: "a", window: "weekly", remaining_fraction: 1, reset_time: "2026-12-14 10:04:40.5 +0900 KST" },
      { id: "b", window: "5h", remaining_fraction: 1, reset_time: "2026-12-14T01:04:40Z" },
      { id: "c", window: "5h", remaining_fraction: 1, reset_time: 1797210280123 },
      { id: "d", window: "5h", remaining_fraction: 1, reset_time: 17.5 },
      { id: "e", window: "5h", remaining_fraction: 1, reset_time: { seconds: 1797210280, nanos: 0, [secret]: 1 } },
      { id: "f", window: "5h", remaining_fraction: 1, reset_time: null },
      { id: "g", window: "5h", remaining_fraction: 1, reset_time: [secret] },
      { id: "h", window: "5h", remaining_fraction: 1, reset_time: "été_1" },
    ] }] } } }),
      "the answer had an unexpected shape (status SUCCESS, command usage, 1 groups, bucket fields wrong: reset_time; reset_time shapes: " +
      "string 31 \"9999-99-99 99:99:99.9 +9999 aaT\", string 20 \"9999-99-99T99:99:99Z\", number 13 digits integer, number 3 digits fraction, " +
      "object keys seconds nanos ?, null, array 1, string 5 \"aaa?9\")"],
  ])("logs why a Windows read failed (exit %s) and never its output", async (code, text, why) => {
    const child = process(), error = vi.spyOn(console, "error").mockImplementation(() => {});
    const pending = readUsage("antigravity", windows, { fenceRule: "win32", spawn: child.spawn, now: () => 1000 });
    child.output(secret, "stderr"); if (text) child.output(text); child.exited(code); child.drained();
    expect(await pending).toEqual({ status: "unavailable", reason: "read_failed", readAt: 1000 });
    expect(error.mock.calls).toEqual([[`doan: antigravity usage read failed: ${why}`]]);
    error.mockRestore();
  });
  it("aborts the process before releasing the usage read", async () => {
    const child = process(), controller = new AbortController();
    const pending = readUsage("antigravity", lease, { fenceRule: "win32", spawn: child.spawn }, controller.signal);
    controller.abort();
    expect(await pending).toMatchObject({ status: "unavailable", reason: "read_failed" });
    expect(child.stop).toHaveBeenCalled();
  });
  it("refuses a fence it cannot construct without spawning", async () => {
    const child = process();
    expect(await readUsage("antigravity", lease, { fenceRule: "win32", spawn: child.spawn, fence: { userData: "/does-not-exist" } })).toMatchObject({ reason: "read_failed" });
    expect(child.spawn).not.toHaveBeenCalled();
  });
});
