import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeAcpSession } from "./acpSessionRemove";

let profile: string;
beforeEach(() => { profile = realpathSync.native(mkdtempSync(join(tmpdir(), "doan-acp-remove-"))); });
afterEach(() => { rmSync(profile, { recursive: true, force: true }); });

describe("removeAcpSession", () => {
  it("removes nothing for an id that is not one safe path segment", async () => {
    const cwd = join(profile, ".grok", "sessions", "cwd");
    for (const name of ["a", "b"]) { mkdirSync(join(cwd, name), { recursive: true }); writeFileSync(join(cwd, name, "x"), ""); }
    for (const id of ["..", "cwd/a", "../sessions", "a/..", "", "."]) await expect(removeAcpSession(profile, ".grok/sessions", id)).resolves.toBe(false);
    expect(existsSync(join(cwd, "a", "x"))).toBe(true);
    expect(existsSync(join(cwd, "b", "x"))).toBe(true);
  });
  it("removes a session folder stored directly in the sessions folder", async () => {
    const own = join(profile, ".grok", "sessions", "s-1"); mkdirSync(own, { recursive: true });
    await expect(removeAcpSession(profile, ".grok/sessions", "s-1")).resolves.toBe(true);
    expect(existsSync(own)).toBe(false);
    expect(existsSync(join(profile, ".grok", "sessions"))).toBe(true);
  });
  it("removes nothing when no folder has the id", async () => {
    mkdirSync(join(profile, ".grok", "sessions", "cwd", "other"), { recursive: true });
    await expect(removeAcpSession(profile, ".grok/sessions", "s-1")).resolves.toBe(false);
    expect(existsSync(join(profile, ".grok", "sessions", "cwd", "other"))).toBe(true);
  });
});
