import { describe, expect, it, vi } from "vitest";
import { sharedShell, toolFacts, type FactsDeps } from "./facts";
import { DOCK, TERMINAL } from "../launchEnv.fixture";

const CLI = "/Applications/doan.app/Contents/Resources/bin/doan";
function deps(over: Partial<FactsDeps> = {}): FactsDeps & { run: ReturnType<typeof vi.fn> } {
  const run = vi.fn(async (command: string) => ({ exitCode: 0, timedOut: false, stdout: ({ "/bin/agy": "1.5.20", "/bin/claude": "2.1.284 (Claude Code)", "/bin/codex": "codex-cli 0.158.0", "/bin/grok": "grok 1.0.98 (11c359439e88)", "/bin/copilot": "GitHub Copilot CLI 1.0.89." } as Record<string, string>)[command] ?? "", stderr: "" }));
  return { shell: async () => ({ ok: true, path: "/bin" }), run, executable: path => path === CLI || ["/bin/agy", "/bin/claude", "/bin/codex", "/bin/grok", "/bin/copilot"].includes(path), inherited: { HOME: "/Users/ada", PATH: "/usr/bin" }, cli: CLI, ...over } as FactsDeps & { run: ReturnType<typeof vi.fn> };
}

describe("tool facts", () => {
  it.each([
    ["antigravity", "1.5.20", "1.5.19", "1.6.0", "1.6.0"],
    ["claude", "2.1.284", "2.1.283 (Claude Code)", "2.1.400 (Claude Code)", "2.1.400"],
    ["codex", "0.158.0", "codex-cli 0.157.0", "codex-cli 0.170.0", "0.170.0"],
    ["grok", "1.0.98", "grok 1.0.97", "grok 1.0.99", "1.0.99"],
    ["copilot", "1.0.89", "GitHub Copilot CLI 1.0.88.", "GitHub Copilot CLI 1.0.106.", "1.0.106"],
  ] as const)("finds %s on the login shell's PATH and accepts its minimum version or newer", async (provider, installed, older, newer, newerInstalled) => {
    const d = deps();
    expect(await toolFacts(provider, d)).toEqual({ cli: "found", version: "supported", installed, tools: "ready" });
    expect(d.run.mock.calls[0]!.slice(1, 3)).toEqual([["--version"], { HOME: "/Users/ada", PATH: "/bin", ...(provider === "antigravity" ? { AGY_CLI_DISABLE_AUTO_UPDATE: "true", AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" } : {}) }]);
    d.run.mockResolvedValueOnce({ exitCode: 0, timedOut: false, stdout: older, stderr: "" });
    expect(await toolFacts(provider, d)).toMatchObject({ version: "unsupported" });
    d.run.mockResolvedValueOnce({ exitCode: 0, timedOut: false, stdout: newer, stderr: "" });
    expect(await toolFacts(provider, d)).toEqual({ cli: "found", version: "supported", installed: newerInstalled, tools: "ready" });
  });
  it("reads a version answer without a version as unknown, not as a reason to update", async () => {
    for (const [provider, stdout] of [["claude", "Claude Code"], ["grok", "Grok Build"]] as const) {
      const d = deps(); d.run.mockResolvedValueOnce({ exitCode: 0, timedOut: false, stdout, stderr: "" });
      expect(await toolFacts(provider, d)).toEqual({ cli: "found", version: "unknown", tools: "ready" });
    }
  });
  it("separates a missing CLI, an unanswered version and an unreadable shell", async () => {
    expect(await toolFacts("grok", deps({ executable: path => path === CLI }))).toEqual({ cli: "missing", version: "unknown", tools: "ready" });
    const timedOut = deps(); timedOut.run.mockResolvedValue({ exitCode: null, timedOut: true, stdout: "", stderr: "" });
    expect(await toolFacts("codex", timedOut)).toMatchObject({ cli: "found", version: "unknown" });
    expect(await toolFacts("claude", deps({ shell: async () => ({ ok: false, reason: "no shell" }) }))).toMatchObject({ cli: "found", version: "unknown" });
    const thrown = deps(); thrown.run.mockRejectedValue(new Error("spawn EACCES"));
    expect(await toolFacts("copilot", thrown)).toMatchObject({ version: "unknown" });
  });
  it("reports doan's own tools missing without its bundled executable", async () => {
    expect(await toolFacts("claude", deps({ cli: "doan" }))).toMatchObject({ tools: "missing" });
    expect(await toolFacts("claude", deps({ executable: path => path === "/bin/claude" }))).toMatchObject({ tools: "missing" });
  });
  it("shares one login shell run between concurrent probes and starts a new one afterwards", async () => {
    let finish!: () => void;
    const probe = vi.fn(() => new Promise<{ ok: true; path: string }>(resolve => { finish = () => resolve({ ok: true, path: "/bin" }); }));
    const shell = sharedShell(probe);
    const first = Promise.all([shell(), shell(), shell()]);
    expect(probe).toHaveBeenCalledTimes(1);
    finish(); expect(await first).toEqual([{ ok: true, path: "/bin" }, { ok: true, path: "/bin" }, { ok: true, path: "/bin" }]);
    const later = shell(); finish(); await later;
    expect(probe).toHaveBeenCalledTimes(2);
  });
});
describe("version check environment", () => {
  it("runs the CLI with the launchd environment, not the launching terminal's", async () => {
    const d = deps({ inherited: TERMINAL });
    await toolFacts("claude", d);
    expect(d.run.mock.calls[0]![2]).toEqual({ ...DOCK, PATH: "/bin" });
  });
});
