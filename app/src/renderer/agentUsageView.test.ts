import { describe, expect, it } from "vitest";
import type { UsageEntry, UsageWindow } from "../main/agentAuth/usageTypes";
import { foldedRing, readText, ringViews, rowView, shownUsage, usageBusy, updateIconOnly, usageFoldedWidth, usageFolds, USAGE_FOLD } from "./agentUsageView";

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0);
const MIN = 60_000, HOUR = 60 * MIN;
// resetsAt: undefined drops the reset time.
const win = (over: Omit<Partial<UsageWindow>, "resetsAt"> & { resetsAt?: number | undefined } = {}): UsageWindow => {
  const { resetsAt, ...rest } = { id: "five_hour", label: "5-hour", usedPercent: 42, resetsAt: NOW + 2 * HOUR + 10 * MIN, ...over };
  return { ...rest, ...(resetsAt === undefined ? {} : { resetsAt }) };
};
const ok = (provider: UsageEntry["provider"], windows: UsageWindow[], over: Partial<UsageEntry> = {}): UsageEntry =>
  ({ provider, reading: { status: "ok", windows, readAt: NOW - 3 * MIN }, inFlight: false, ...over });

describe("shownUsage", () => {
  it("keeps the fixed provider order including Antigravity alone", () => {
    const entries: UsageEntry[] = ["copilot", "antigravity", "grok", "codex", "claude"].map(provider => ({ provider, inFlight: false }) as UsageEntry);
    expect(shownUsage(entries).map(entry => entry.provider)).toEqual(["claude", "codex", "grok", "antigravity", "copilot"]);
    expect(shownUsage([{ provider: "antigravity", inFlight: false }])).toEqual([{ provider: "antigravity", inFlight: false }]);
  });
});

describe("ringViews", () => {
  it("shows Grok Build without a usage value when account allowance is unsupported", () => {
    const entry: UsageEntry = { provider: "grok", reading: { status: "unavailable", reason: "not_supported", readAt: NOW }, inFlight: false };
    expect(ringViews([entry], NOW)).toEqual([{ provider: "grok", logo: "provider-logos/grok.svg", value: null, full: false, limited: false }]);
    expect(rowView(entry, NOW)).toMatchObject({ name: "Grok Build", note: { text: "Usage isn’t available for Grok Build." }, windows: [], read: null });
  });

  it("uses Antigravity's fullest weekly group rather than its fuller 5-hour window", () => {
    const windows = [win({ id: "g", group: "Gemini", label: "Weekly", periodMins: 10080, usedPercent: 14 }),
      win({ id: "c", group: "Claude and GPT", label: "Weekly", periodMins: 10080, usedPercent: 48 }),
      win({ id: "h", group: "Claude and GPT", periodMins: 300, usedPercent: 76 })];
    expect(ringViews([ok("antigravity", windows)], NOW)[0]).toMatchObject({ provider: "antigravity", value: 48, full: false, limited: false });
    expect(rowView(ok("antigravity", windows), NOW).windows.map(w => w.group)).toEqual(["Gemini", "Claude and GPT", "Claude and GPT"]);
  });
  it("shows the weekly window, and an empty track otherwise", () => {
    const rings = ringViews([
      ok("claude", [win({ usedPercent: 42, periodMins: 300 }), win({ id: "seven_day", label: "Weekly", periodMins: 10080, usedPercent: 18 }), win({ id: "old", usedPercent: 95, resetsAt: NOW - MIN })]),
      { provider: "codex", inFlight: true },
      { provider: "grok", reading: { status: "unavailable", reason: "read_failed", readAt: NOW }, inFlight: false },
      { provider: "copilot", reading: { status: "ok", windows: [], unlimited: true, readAt: NOW }, inFlight: false },
    ], NOW);
    expect(rings.map(ring => [ring.provider, ring.value, ring.full])).toEqual([["claude", 18, false], ["codex", null, false], ["grok", null, false], ["copilot", null, false]]);
  });

  it("leaves a connection that can't be used empty", () => {
    expect(ringViews([ok("claude", [win({ usedPercent: 80 })], { blocked: { readiness: { ready: false, cause: "reauth_required", action: "reauth" }, phase: "reauthRequired" } })], NOW)[0]).toMatchObject({ value: null, full: false });
  });

  it("turns danger at 70% or at a reported limit, with no warning step", () => {
    const [low, edge, limited] = ringViews([ok("claude", [win({ usedPercent: 69.9 })]), ok("codex", [win({ usedPercent: 70 })]), ok("grok", [win({ usedPercent: 20, limited: true })])], NOW);
    expect([low!.full, edge!.full, limited!.full]).toEqual([false, true, true]);
  });

  it("turns danger only from the weekly window", () => {
    const [claude] = ringViews([ok("claude", [win({ usedPercent: 100, periodMins: 300, limited: true }), win({ id: "seven_day", label: "Weekly", periodMins: 10080, usedPercent: 30 })])], NOW);
    expect(claude).toMatchObject({ value: 30, limited: false, full: false });
  });

  it("puts the provider's logo in every ring, a lone ring included", () => {
    expect(ringViews([ok("claude", [win()])], NOW)[0]!.logo).toBe("provider-logos/claude.png");
    expect(ringViews([ok("claude", [win()]), { provider: "antigravity", inFlight: false }], NOW)).toHaveLength(2);
    expect(ringViews([ok("claude", [win()]), { provider: "antigravity", inFlight: false }], NOW)[0]!.logo).toBe("provider-logos/claude.png");
    expect(ringViews([ok("claude", [win()]), ok("codex", [win()])], NOW).map(ring => ring.logo)).toEqual(["provider-logos/claude.png", "provider-logos/codex.png"]);
  });
});

describe("folding", () => {
  it("folds when the rings do not fit the free end of the header", () => {
    // 4 rings: 4 × 24 + 3 × 4 gaps + 2 × 4 inset = 116, after the minimum gap to the tabs.
    expect(usageFolds(116 + USAGE_FOLD.gap, 4)).toBe(false);
    expect(usageFolds(115 + USAGE_FOLD.gap, 4)).toBe(true);
    expect(usageFolds(0, 1)).toBe(false);
    expect(usageFolds(Number.NaN, 3)).toBe(false);
  });

  it("keeps the highest value, a reported limit first, and counts the rest", () => {
    const rings = ringViews([ok("claude", [win({ usedPercent: 42 })]), ok("codex", [win({ usedPercent: 30, limited: true })]), ok("grok", [win({ usedPercent: 81 })]), { provider: "copilot", inFlight: true }], NOW);
    expect(foldedRing(rings)).toEqual({ ring: rings[1], more: 3 });
    const plain = ringViews([ok("claude", [win({ usedPercent: 42 })]), ok("grok", [win({ usedPercent: 81 })])], NOW);
    expect(foldedRing(plain)).toEqual({ ring: plain[1], more: 1 });
    // The folded ring compares weekly values: Claude's full 5-hour window does not make it the highest.
    const weekly = ringViews([ok("claude", [win({ usedPercent: 99, periodMins: 300, limited: true }), win({ id: "seven_day", label: "Weekly", periodMins: 10080, usedPercent: 10 })]), ok("codex", [win({ id: "secondary", label: "Weekly", periodMins: 10080, usedPercent: 40 })])], NOW);
    expect(foldedRing(weekly)).toEqual({ ring: weekly[1], more: 1 });
    const empty = ringViews([{ provider: "claude", inFlight: true }, { provider: "codex", inFlight: true }], NOW);
    expect(foldedRing(empty)).toEqual({ ring: empty[0], more: 1 });
  });
});

describe("readText", () => {
  it("says just now within a minute, then minutes, hours and days", () => {
    expect(readText(NOW - 59_000, NOW)).toBe("Updated just now");
    expect(readText(NOW + 5_000, NOW)).toBe("Updated just now");
    expect(readText(NOW - 3 * MIN, NOW)).toBe("Updated 3m ago");
    expect(readText(NOW - 59 * MIN, NOW)).toBe("Updated 59m ago");
    expect(readText(NOW - 2 * HOUR, NOW)).toBe("Updated 2h ago");
    expect(readText(NOW - 26 * HOUR, NOW)).toBe("Updated 1d ago");
  });
});

describe("rowView", () => {
  it("draws each window's line and bar under the last read time", () => {
    const row = rowView(ok("claude", [win(), win({ id: "seven_day", label: "Weekly", usedPercent: 78, resetsAt: NOW + 4 * 24 * HOUR + 6 * HOUR }), win({ id: "x", label: "Weekly · Fable", usedPercent: 0, resetsAt: undefined })]), NOW);
    expect(row).toMatchObject({ provider: "claude", name: "Claude Code", logo: "provider-logos/claude.png", read: "Updated 3m ago", note: null });
    expect(row.windows).toEqual([
      { id: "five_hour", label: "5-hour", text: "42% used · resets in 2h 10m", bar: 42, full: false, limited: false },
      { id: "seven_day", label: "Weekly", text: "78% used · resets in 4d 6h", bar: 78, full: true, limited: false },
      { id: "x", label: "Weekly · Fable", text: "0% used", bar: 0, full: false, limited: false },
    ]);
  });

  it("says Limit reached only when reported, and a plain 100% otherwise", () => {
    const [limited, full] = rowView(ok("codex", [win({ usedPercent: 100, limited: true }), win({ id: "b", usedPercent: 100, resetsAt: undefined })]), NOW).windows;
    expect(limited).toMatchObject({ text: "Limit reached · resets in 2h 10m", full: true, limited: true });
    expect(full).toMatchObject({ text: "100% used", full: true, limited: false });
  });

  it("empties the bar of a window whose reset passed", () => {
    expect(rowView(ok("copilot", [win({ label: "Chat", usedPercent: 90, resetsAt: NOW - MIN, limited: true })]), NOW).windows[0]).toEqual({ id: "five_hour", label: "Chat", text: "Reset · updating", bar: null, full: false, limited: false });
  });

  it("keeps the previous values while reading again and says Updating", () => {
    const row = rowView(ok("codex", [win({ usedPercent: 38 })], { inFlight: true }), NOW);
    expect(row.read).toBe("Updating");
    expect(row.windows[0]!.text).toBe("38% used · resets in 2h 10m");
  });

  it("gives one line for each reason instead of windows", () => {
    const note = (entry: UsageEntry) => { const row = rowView(entry, NOW); return [row.note, row.read, row.windows.length]; };
    const reading = (reason: "not_supported" | "no_plan_limits" | "read_failed") => ({ status: "unavailable" as const, reason, readAt: NOW });
    expect(note({ provider: "copilot", inFlight: true })).toEqual([{ text: "Reading usage" }, null, 0]);
    expect(note({ provider: "copilot", reading: { status: "ok", windows: [], unlimited: true, readAt: NOW }, inFlight: false })).toEqual([{ text: "Unlimited" }, "Updated just now", 0]);
    expect(note({ provider: "codex", reading: reading("not_supported"), inFlight: false })).toEqual([{ text: "Usage isn’t available for Codex." }, null, 0]);
    expect(note({ provider: "claude", reading: reading("no_plan_limits"), inFlight: false })).toEqual([{ text: "Claude Code isn’t on a plan with usage limits." }, null, 0]);
    expect(note({ provider: "grok", reading: reading("read_failed"), inFlight: false })).toEqual([{ text: "Couldn’t read usage. Doan tries again when you open this.", kind: "error" }, null, 0]);
    expect(note({ provider: "claude", reading: reading("read_failed"), inFlight: false, blocked: { readiness: { ready: false, cause: "reauth_required", action: "reauth" }, phase: "reauthRequired" } })).toEqual([{ text: "Your Claude Code sign-in expired. Sign in again.", kind: "warn" }, null, 0]);
    expect(note({ provider: "codex", inFlight: false, blocked: { readiness: { ready: false, cause: "version_unsupported", action: "update" }, phase: "connected" } })).toEqual([{ text: "This version is older than Doan supports.", kind: "warn" }, null, 0]);
    expect(note({ provider: "grok", inFlight: false, blocked: { readiness: { ready: false, cause: "unverified", action: "retry" }, phase: "connected", error: "check_failed" } })).toEqual([{ text: "Couldn’t check your connections.", kind: "warn" }, null, 0]);
  });
});

describe("usageBusy", () => {
  it("is busy while any shown provider reads", () => {
    expect(usageBusy([{ provider: "claude", inFlight: false }, { provider: "codex", inFlight: true }])).toBe(true);
    expect(usageBusy([{ provider: "claude", inFlight: false }, { provider: "antigravity", inFlight: true }])).toBe(true);
  });
});

// The full button is 168.9 wide, and usage folds to 60 with two or more providers.
describe("the update button's fold (Windows)", () => {
  it("assumes usage at its folded width", () => {
    expect([0, 1, 2, 4].map(usageFoldedWidth)).toEqual([0, 32, 60, 60]);
  });
  it("folds to the icon below 8 + folded usage + 8 + the full button", () => {
    expect(updateIconOnly(140.4, 4, 168.9)).toBe(true);   // 960
    expect(updateIconOnly(242.4, 4, 168.9)).toBe(true);   // 1168: 6.5 would stay before the tabs
    expect(updateIconOnly(245.4, 4, 168.9)).toBe(false);  // 1170: 8.5 stays
    expect(updateIconOnly(190, 0, 168.9)).toBe(false);
    // No usage button: only the anchor's 8 before the tabs.
    expect(updateIconOnly(177.9, 0, 168.9)).toBe(false);
    expect(updateIconOnly(176.8, 0, 168.9)).toBe(true);
    expect(updateIconOnly(Number.NaN, 4, 168.9)).toBe(false);
  });
  // F-DS-8, r10 geometry: the tabs are centred, so the free width is half the window less 338 (half the tabs, the
  // header's right padding and the caption buttons), and the full button is 169.3. Nothing in it is the button's own
  // width, so each width has one answer whichever way the button is drawn.
  const free = (width: number) => width / 2 - 338;
  it("decides by the window width and the provider count alone, at 1166 to 1169", () => {
    const at = (width: number, count: number) => updateIconOnly(free(width), count, 169.3);
    for (const count of [2, 3, 4, 5]) expect([1166, 1167, 1168, 1169].map(width => at(width, count))).toEqual([true, false, false, false]);
    // One ring: 28 narrower when folded, so the full button holds 28 px further down.
    expect([1110, 1111, 1112].map(width => at(width, 1))).toEqual([true, false, false]);
    // No usage button: only the anchor's 8 before the tabs.
    expect([1030, 1031, 1166].map(width => at(width, 0))).toEqual([true, false, false]);
  });
});
