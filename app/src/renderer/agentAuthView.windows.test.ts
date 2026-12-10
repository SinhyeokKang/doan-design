import { afterEach, expect, test } from "vitest";
import { authStatus, initialAuthState } from "../main/agentAuth/state";
import type { ToolFacts } from "../main/agentAuth/types";
import { installRowView, providerView, windowPlatform } from "./agentAuthView";
import { mcpFailureText } from "./mcpConnectorsView";

const host = globalThis as { doan?: { platform: string } };
afterEach(() => { delete host.doan; });
const FACTS: ToolFacts = { cli: "found", version: "supported", tools: "ready" };

test("reads the window's platform from preload, darwin without it", () => {
  expect(windowPlatform()).toBe("darwin");
  host.doan = { platform: "win32" };
  expect(windowPlatform()).toBe("win32");
});

test("an npm-only Claude Code reads as needing the native install, with the same Install button", () => {
  const view = providerView(authStatus(initialAuthState("claude", null), { ...FACTS, cli: "missing", npmOnly: true }, 1));
  expect(view.detail).toBe("Installed with npm, which Doan can’t run");
  expect(view.button).toMatchObject({ command: "install", label: "Install" });
  expect(providerView(authStatus(initialAuthState("claude", null), { ...FACTS, cli: "missing" }, 1)).detail).toBe("Not installed");
});

test("Windows install guidance names PowerShell and Enter", () => {
  const install = (result: "terminal" | "failed") => installRowView({ cause: "cli_missing" }, { provider: "codex", action: "install", result, checked: false }, "Codex", "win32");
  expect(install("terminal").helper).toBe("PowerShell is open with the install command. Press Enter there, then come back to Doan.");
  expect(install("failed").notice?.body).toBe("Couldn’t open PowerShell to install Codex. Open the install page to install it yourself.");
  expect(installRowView({ cause: "cli_missing" }, { provider: "codex", action: "install", result: "terminal", checked: false }, "Codex", "darwin").helper)
    .toBe("Terminal is open with the install command. Press Return there, then come back to Doan.");
});

test("Windows storage failures say to try again instead of naming the Keychain", () => {
  host.doan = { platform: "win32" };
  const state = { ...initialAuthState("claude", null), error: { code: "storage_failed" as const }, phase: "error" as const };
  expect(providerView(authStatus(state, FACTS, 1)).notice?.body).toBe("Couldn’t save this connection securely. Sign in again.");
  expect(mcpFailureText("storage_failed", "claude", "Notion")).toBe("Couldn’t save this connection securely. Try again.");
});
