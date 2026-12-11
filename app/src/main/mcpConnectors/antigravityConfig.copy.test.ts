import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

// A hard link across volumes fails with EXDEV, which a temp folder cannot produce: linkSync is made to fail.
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const linkSync = () => { throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" }); };
  return { ...fs, linkSync, default: { ...fs, linkSync } };
});
const { syncAntigravityMcpProfile } = await import("./antigravityConfig");

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

test("on Windows copies the token each turn when no hard link can be made", () => {
  const root = mkdtempSync(join(tmpdir(), "doan-antigravity-copy-")); roots.push(root);
  const realHome = join(root, "home"), userDataDir = join(root, "userData"), profileDir = join(userDataDir, "agent-auth/profiles/antigravity");
  mkdirSync(join(realHome, ".gemini/config"), { recursive: true }); mkdirSync(join(realHome, ".gemini/antigravity"), { recursive: true }); mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(realHome, ".gemini/config/mcp_config.json"), '{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');
  const appTokens = join(realHome, ".gemini/antigravity/mcp_oauth_tokens.json"), profileTokens = join(profileDir, ".gemini/antigravity-cli/mcp_oauth_tokens.json");
  writeFileSync(appTokens, '{"app":1}');
  expect(() => syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true, platform: "win32" })).not.toThrow();
  expect(lstatSync(profileTokens).isFile()).toBe(true);
  expect(readFileSync(profileTokens, "utf8")).toBe('{"app":1}');
  writeFileSync(appTokens, '{"app":2}');
  syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true, platform: "win32" });
  expect(readFileSync(profileTokens, "utf8")).toBe('{"app":2}');
});
