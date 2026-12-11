import { expect, it, vi } from "vitest";
import { createAccountPrepare } from "../conversation/prepare";
import { runsFenced } from "../platform";
import { conversationFence, fenceMissing, outerFence } from "./fenceGate";
import { readUsage } from "./usageRead";
import { initialAuthState } from "./state";

it("on darwin FenceSetup exists and the fence is built; only Windows goes without one", () => {
  expect(runsFenced("darwin")).toBe(true);
  expect(runsFenced("win32")).toBe(false);
  expect(outerFence("/Users/ada/Library/Application Support/Doan", "darwin")).toEqual({ userData: "/Users/ada/Library/Application Support/Doan" });
  expect(outerFence("C:\\Users\\홍 길동\\AppData\\Roaming\\Doan", "win32")).toBeUndefined();
  const socket = () => "/tmp/doan-x/app.sock";
  expect(conversationFence("/u", socket, "darwin")).toEqual({ userData: "/u", socket });
  expect(conversationFence("C:\\u", socket, "win32")).toBeUndefined();
});

it("on darwin a missing fence refuses to run; a present one or Windows does not", () => {
  expect(fenceMissing(undefined, "darwin")).toBe(true);
  expect(fenceMissing({ userData: "/u" }, "darwin")).toBe(false);
  expect(fenceMissing(undefined, "win32")).toBe(false);
});

it("on darwin a conversation prepare without a fence refuses before it takes a lease", async () => {
  const acquire = vi.fn();
  const prepare = createAccountPrepare({ state: () => initialAuthState("claude", null), check: vi.fn(), checked: vi.fn(async () => {}), confirm: vi.fn(), acquire },
    "/Applications/Doan.app/Contents/Resources/bin/doan", undefined, undefined, undefined, undefined, "darwin");
  await expect(prepare({ root: "/r", mode: "new", runtime: "claude", text: "x", anchors: [] })).rejects.toThrow("unknown");
  expect(acquire).not.toHaveBeenCalled();
});

it.each(["claude", "copilot", "antigravity"] as const)("on darwin a %s usage read without a fence starts no process", async provider => {
  const spawn = vi.fn();
  const reading = await readUsage(provider, { command: `/bin/${provider}`, env: {}, profileDir: "/p" }, { spawn, fenceRule: "darwin", now: () => 1 });
  expect(reading).toEqual({ status: "unavailable", reason: "read_failed", readAt: 1 });
  expect(spawn).not.toHaveBeenCalled();
});
