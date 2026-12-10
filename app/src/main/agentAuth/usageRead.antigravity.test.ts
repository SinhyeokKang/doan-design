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
