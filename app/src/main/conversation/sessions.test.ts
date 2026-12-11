import { describe, expect, it } from "vitest";
import { CLAUDE_REGISTRY_FLOOR, CODEX_ROLLOUT_FLOOR, MINIMUM_VERSIONS, mergeOccupancy, parseCliVersion, registryIdentity, registryRecordVerdict, storedVersionAtLeast, versionStatus } from "./sessions";

describe("agent CLI versions", () => {
  it("reads the first x.y.z of each provider's real --version output as its core", () => {
    expect(parseCliVersion("2.1.312 (Claude Code)")).toEqual({ core: "2.1.312", installed: "2.1.312" });
    expect(parseCliVersion("codex-cli 0.164.0\n")).toEqual({ core: "0.164.0", installed: "0.164.0" });
    expect(parseCliVersion("2026.10.22-27dcf5f\n")).toEqual({ core: "2026.10.22", installed: "2026.10.22-27dcf5f" });
    expect(parseCliVersion("GitHub Copilot CLI 1.0.105.\n")).toEqual({ core: "1.0.105", installed: "1.0.105" });
    // agy --version: the bare version, the same under any HOME.
    expect(parseCliVersion("1.5.15\n")).toEqual({ core: "1.5.15", installed: "1.5.15" });
  });
  it("keeps a suffix in the installed version but never in the core", () => {
    expect(parseCliVersion("2.1.400-beta.1")).toEqual({ core: "2.1.400", installed: "2.1.400-beta.1" });
    expect(parseCliVersion("0.170.0+build.7")).toEqual({ core: "0.170.0", installed: "0.170.0+build.7" });
    expect(parseCliVersion("2026.10.22")).toEqual({ core: "2026.10.22", installed: "2026.10.22" });
    // The first match wins, even when a banner line names another version.
    expect(parseCliVersion("node 22.1.0\ncodex-cli 0.164.0")).toMatchObject({ core: "22.1.0" });
    expect(parseCliVersion("Claude Code")).toBeNull();
    expect(parseCliVersion("")).toBeNull();
  });
  it.each([
    ["claude", "2.1.283 (Claude Code)", "unsupported"], ["claude", "2.1.284 (Claude Code)", "supported"], ["claude", "2.1.400 (Claude Code)", "supported"], ["claude", "3.0.0", "supported"],
    ["codex", "codex-cli 0.157.0", "unsupported"], ["codex", "codex-cli 0.158.0", "supported"], ["codex", "codex-cli 0.170.0", "supported"], ["codex", "codex-cli 1.0.0", "supported"],
    ["grok", "grok 1.0.97", "unsupported"], ["grok", "grok 1.0.98 (11c359439e88)", "supported"], ["grok", "grok 1.0.99", "supported"],
    ["copilot", "GitHub Copilot CLI 1.0.88.", "unsupported"], ["copilot", "GitHub Copilot CLI 1.0.89.", "supported"], ["copilot", "GitHub Copilot CLI 1.0.90.", "supported"],
    ["codex", "codex-cli 0.99.0", "unsupported"], ["copilot", "1.0.9", "unsupported"], ["copilot", "1.0.1000", "supported"],
    ["claude", "2.1.283-beta.9", "unsupported"], ["claude", "2.1.284-beta.1", "supported"],
    ["antigravity", "1.5.15\n", "unsupported"], ["antigravity", "1.5.19", "unsupported"], ["antigravity", "1.5.20\n", "supported"], ["antigravity", "1.6.0", "supported"], ["antigravity", "1.10.0", "supported"],
    ["codex", "codex-cli", "unknown"], ["antigravity", "agy", "unknown"], ["grok", "", "unknown"], ["copilot", "1.0", "unknown"],
  ] as const)("compares %s %j numerically with its minimum: %s", (provider, output, status) => {
    expect(versionStatus(provider, output)).toBe(status);
  });
  it("keeps the configured minimums and floors where the session evidence needs them", () => {
    expect(MINIMUM_VERSIONS).toEqual({ claude: "2.1.284", codex: "0.158.0", grok: "1.0.98", copilot: "1.0.89", antigravity: "1.5.20" });
    // A floor never follows a raised minimum: raising one abandons conversations the older versions made.
    expect(storedVersionAtLeast(MINIMUM_VERSIONS.codex, CODEX_ROLLOUT_FLOOR)).toBe(true);
    expect(storedVersionAtLeast(MINIMUM_VERSIONS.claude, CLAUDE_REGISTRY_FLOOR)).toBe(true);
    expect(CODEX_ROLLOUT_FLOOR).toBe("0.158.0"); expect(CLAUDE_REGISTRY_FLOOR).toBe("2.1.284");
  });
  it.each([
    ["0.158.0", true], ["0.164.0", true], ["0.170.0", true], ["1.0.0", true], ["0.164.0-alpha.2", true],
    ["0.157.0", false], ["0.99.0", false], ["v0.164.0", false], ["0.164.0 x", false], [" 0.164.0", false], ["0.164", false], ["0.164.0+build", false], ["", false], [164, false], [null, false], [undefined, false],
  ] as const)("accepts a stored version %j against the floor only as a whole x.y.z[-suffix]: %s", (value, accepted) => {
    expect(storedVersionAtLeast(value, "0.158.0")).toBe(accepted);
  });
});

describe("Claude registry records", () => {
  const start = "Thu Nov 12 09:00:00 2026";
  // The record shape Claude desktop's bundled claude-code 2.1.321 writes; every value here is fake.
  const desktop = { pid: 4242, sessionId: "desktop-uuid", cwd: "/work", startedAt: 1, procStart: start, version: "2.1.321", peerProtocol: 1, peerFeatures: [],
    kind: "interactive", entrypoint: "claude-desktop", hostSessionId: "local_fake", pidDomain: "darwin", asksForConvertedSkills: null, messagingSocketPath: "/tmp/fake.sock",
    name: "n", nameSource: "auto", nameSince: 1, status: "idle", updatedAt: 1, statusUpdatedAt: 1 };
  it("reads the identity liveness needs from the file name and the record", () => {
    expect(registryIdentity("4242.json", desktop)).toEqual({ pid: 4242, procStart: start, host: true });
    const { pidDomain: _, ...noDomain } = desktop;
    expect(registryIdentity("4242.json", noDomain)).toEqual({ pid: 4242, procStart: start, host: true });
    expect(registryIdentity("4242.json", { ...desktop, pidDomain: "linux:machine-id:4026531836" })).toEqual({ pid: 4242, procStart: start, host: false });
  });
  // Claude Code 2.1.323 writes no procStart: the pid alone then says whether the record's process is there.
  it("reads a record without procStart as one whose liveness is its pid alone", () => {
    const { procStart: _, ...noStart } = desktop;
    expect(registryIdentity("4242.json", noStart)).toEqual({ pid: 4242, host: true });
    expect(registryIdentity("4242.json", { ...noStart, pidDomain: "linux:machine-id:4026531836" })).toEqual({ pid: 4242, host: false });
  });
  it("cannot tell whether a record lives when its identity is unreadable", () => {
    for (const raw of [null, [], "x", { ...desktop, pid: 4243 }, { ...desktop, pid: "4242" }, { ...desktop, pid: undefined },
      { ...desktop, procStart: 1 }, { ...desktop, procStart: "not a date" }, { ...desktop, procStart: "0134414403358553468" }, { ...desktop, pidDomain: null }, { ...desktop, pidDomain: 1 }, { ...desktop, pidDomain: { os: "darwin" } }]) {
      expect(registryIdentity("4242.json", raw)).toBeNull();
    }
  });
  it("skips a dead record whatever its other fields", () => {
    for (const raw of [desktop, { ...desktop, version: "2.1.200" }, { ...desktop, version: null, cwd: "relative", kind: 3, sessionId: "" }, { pid: 4242, procStart: start }]) {
      expect(registryRecordVerdict(raw, "desktop-uuid", "dead")).toBe("skip");
    }
  });
  it("judges a live intact record by its sessionId alone, whatever its kind", () => {
    expect(registryRecordVerdict(desktop, "other", "live")).toBe("skip");
    expect(registryRecordVerdict(desktop, "desktop-uuid", "live")).toBe("occupied");
    for (const kind of ["bg", "daemon", "daemon-worker", "future-kind"]) {
      expect(registryRecordVerdict({ ...desktop, kind }, "other", "live")).toBe("skip");
      expect(registryRecordVerdict({ ...desktop, kind }, "desktop-uuid", "live")).toBe("occupied");
    }
  });
  it("cannot trust the sessionId of a live record below the floor or in another shape", () => {
    expect(CLAUDE_REGISTRY_FLOOR).toBe("2.1.284");
    for (const patch of [{ version: "2.1.283" }, { version: "v2.1.400" }, { version: undefined }, { version: 2 }, { cwd: undefined }, { cwd: "relative" },
      { sessionId: "" }, { sessionId: 1 }, { kind: undefined }, { kind: 1 }]) {
      for (const target of ["desktop-uuid", "other"]) expect(registryRecordVerdict({ ...desktop, ...patch }, target, "live")).toBe("unknown");
    }
    expect(registryRecordVerdict({ ...desktop, version: "2.1.284" }, "other", "live")).toBe("skip");
  });
  it("skips a record from another PID domain only when it is intact and not the target", () => {
    const foreign = { ...desktop, pidDomain: "linux:machine-id:4026531836" };
    expect(registryRecordVerdict(foreign, "other", "foreign")).toBe("skip");
    expect(registryRecordVerdict(foreign, "desktop-uuid", "foreign")).toBe("unknown");
    expect(registryRecordVerdict({ ...foreign, version: "2.1.283" }, "other", "foreign")).toBe("unknown");
    expect(registryRecordVerdict({ ...foreign, cwd: undefined }, "other", "foreign")).toBe("unknown");
  });
  it("merges every record with occupied over unknown over free", () => {
    expect(mergeOccupancy([])).toBe("free");
    expect(mergeOccupancy(["skip", "skip"])).toBe("free");
    expect(mergeOccupancy(["skip", "unknown", "skip"])).toBe("unknown");
    expect(mergeOccupancy(["unknown", "occupied"])).toBe("occupied");
    expect(mergeOccupancy(["occupied", "unknown", "skip"])).toBe("occupied");
  });
});
