import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createPreferencesStore, DEFAULT_PREFERENCES, mergePreferences, parsePreferences, parsePreferencesFile, parsePreferencesPatch, windowBuddy, type PreferencesFs } from "./preferences";

// ARCHITECTURE §7 'Settings IPC': `<userData>/preferences.json`, written and read by TS only, kept by these tests.
const FULL = { v: 1, notifications: { enabled: false, approval: true, finished: false, failed: true }, newConversation: { provider: "codex", model: "gpt-6", effort: "high" }, updates: { autoCheck: false }, canvas: { frameLabels: false } };

describe("parsePreferences", () => {
  test("defaults: notifications all on, Last used for new conversations, automatic update checks on, frame labels shown", () => {
    expect(DEFAULT_PREFERENCES).toEqual({ v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: null, updates: { autoCheck: true }, canvas: { frameLabels: true } });
  });

  test("a missing file is the defaults, with no notice", () => {
    expect(parsePreferences(null)).toEqual({ preferences: DEFAULT_PREFERENCES, notice: null });
  });

  test("Antigravity MCP reuse is opt-in and only accepts booleans", () => {
    for (const text of [null, JSON.stringify(FULL)]) {
      expect(parsePreferences(text).preferences.antigravityReuseMcp ?? false).toBe(false);
    }
    for (const antigravityReuseMcp of [true, false]) {
      const preferences = { ...FULL, antigravityReuseMcp };
      expect(parsePreferences(JSON.stringify(preferences))).toEqual({ preferences, notice: null });
      expect(parsePreferencesPatch({ antigravityReuseMcp })).toEqual({ antigravityReuseMcp });
    }
    for (const antigravityReuseMcp of ["true", 0, null, {}, [true]]) {
      expect(parsePreferences(JSON.stringify({ ...FULL, antigravityReuseMcp }))).toEqual({ preferences: DEFAULT_PREFERENCES, notice: "broken" });
      expect(parsePreferencesPatch({ antigravityReuseMcp })).toBeNull();
    }
    expect(parsePreferencesPatch({ antigravityReuseMcp: undefined })).toBeNull();
  });

  test("reads every field of a v1 file", () => {
    expect(parsePreferences(JSON.stringify(FULL))).toEqual({ preferences: FULL, notice: null });
    const lastUsed = { ...FULL, newConversation: null };
    expect(parsePreferences(JSON.stringify(lastUsed))).toEqual({ preferences: lastUsed, notice: null });
    const providerOnly = { ...FULL, newConversation: { provider: "claude" } };
    expect(parsePreferences(JSON.stringify(providerOnly))).toEqual({ preferences: providerOnly, notice: null });
  });

  test("ignores unknown fields, and a known field left out takes its default", () => {
    const read = parsePreferences(JSON.stringify({ v: 1, theme: "dark", notifications: { approval: false, sound: "ping" }, newConversation: { provider: "grok", color: 1 } }));
    expect(read).toEqual({ preferences: { v: 1, notifications: { enabled: true, approval: false, finished: true, failed: true }, newConversation: { provider: "grok" }, updates: { autoCheck: true }, canvas: { frameLabels: true } }, notice: null });
    expect(parsePreferences(JSON.stringify({ v: 1 }))).toEqual({ preferences: DEFAULT_PREFERENCES, notice: null });
  });

  test("falls back legacy cursor newConversation preference to Last used (null) instead of broken", () => {
    const read = parsePreferences(JSON.stringify({ ...FULL, newConversation: { provider: "cursor", model: "default[]" } }));
    expect(read).toEqual({ preferences: { ...FULL, newConversation: null }, notice: null });
    expect(parsePreferencesPatch({ newConversation: { provider: "cursor" } })).toBeNull();
  });

  // A file written before the switch existed keeps checking automatically.
  test("without the updates key, automatic update checks are on", () => {
    const { updates: _, ...older } = FULL;
    expect(parsePreferences(JSON.stringify(older))).toEqual({ preferences: { ...FULL, updates: { autoCheck: true } }, notice: null });
    expect(parsePreferences(JSON.stringify({ ...FULL, updates: {} }))).toEqual({ preferences: { ...FULL, updates: { autoCheck: true } }, notice: null });
    expect(parsePreferences(JSON.stringify({ ...FULL, updates: { autoCheck: false, channel: "beta" } }))).toEqual({ preferences: FULL, notice: null });
  });

  test("reads a chosen permission mode, and a mode it cannot read as Default for that field only", () => {
    const plan = { ...FULL, newConversation: { provider: "codex", model: "gpt-6", permissionMode: "plan" } };
    expect(parsePreferences(JSON.stringify(plan))).toEqual({ preferences: plan, notice: null });
    const modeOnly = { ...FULL, newConversation: { provider: "claude", permissionMode: "bypass" } };
    expect(parsePreferences(JSON.stringify(modeOnly))).toEqual({ preferences: modeOnly, notice: null });
    // A later build may add a mode: the rest of the file still applies.
    for (const permissionMode of ["auto", "default", 3, null, ""]) {
      expect(parsePreferences(JSON.stringify({ ...FULL, newConversation: { ...FULL.newConversation, permissionMode } })), String(permissionMode)).toEqual({ preferences: FULL, notice: null });
    }
  });

  test("a broken file is the defaults with the read notice", () => {
    for (const text of ["", "{", "null", "[]", "1", JSON.stringify({ notifications: FULL.notifications }), JSON.stringify({ v: 0 }), JSON.stringify({ v: "1" }), JSON.stringify({ v: 1.5 }),
      JSON.stringify({ ...FULL, notifications: { ...FULL.notifications, enabled: "yes" } }), JSON.stringify({ ...FULL, notifications: [] }),
      JSON.stringify({ ...FULL, newConversation: { provider: "gemini" } }), JSON.stringify({ ...FULL, newConversation: { model: "x" } }),
      JSON.stringify({ ...FULL, newConversation: { provider: "codex", model: "" } }), JSON.stringify({ ...FULL, newConversation: { provider: "codex", effort: 3 } }),
      JSON.stringify({ ...FULL, newConversation: "codex" }),
      JSON.stringify({ ...FULL, updates: { autoCheck: "yes" } }), JSON.stringify({ ...FULL, updates: { autoCheck: null } }), JSON.stringify({ ...FULL, updates: [] }), JSON.stringify({ ...FULL, updates: false })]) {
      expect(parsePreferences(text), text).toEqual({ preferences: DEFAULT_PREFERENCES, notice: "broken" });
    }
  });

  test("a file from a newer version is the defaults with its own notice", () => {
    expect(parsePreferences(JSON.stringify({ ...FULL, v: 2 }))).toEqual({ preferences: DEFAULT_PREFERENCES, notice: "newer" });
    expect(parsePreferences(JSON.stringify({ v: 7, notifications: "anything" }))).toEqual({ preferences: DEFAULT_PREFERENCES, notice: "newer" });
  });
});

describe("changing preferences", () => {
  test("a patch changes only what it names", () => {
    const patch = parsePreferencesPatch({ notifications: { finished: false } });
    expect(patch).toEqual({ notifications: { finished: false } });
    expect(mergePreferences(DEFAULT_PREFERENCES, patch!)).toEqual({ ...DEFAULT_PREFERENCES, notifications: { ...DEFAULT_PREFERENCES.notifications, finished: false } });
    const pick = parsePreferencesPatch({ newConversation: { provider: "codex", model: "gpt-6" } });
    expect(mergePreferences(FULL as never, pick!)).toEqual({ ...FULL, newConversation: { provider: "codex", model: "gpt-6" } });
    expect(mergePreferences(FULL as never, parsePreferencesPatch({ newConversation: null })!)).toEqual({ ...FULL, newConversation: null });
  });

  test("a patch takes the automatic update check switch", () => {
    const off = parsePreferencesPatch({ updates: { autoCheck: false } });
    expect(off).toEqual({ updates: { autoCheck: false } });
    expect(mergePreferences(DEFAULT_PREFERENCES, off!)).toEqual({ ...DEFAULT_PREFERENCES, updates: { autoCheck: false } });
    expect(mergePreferences(FULL as never, parsePreferencesPatch({ updates: { autoCheck: true } })!)).toEqual({ ...FULL, updates: { autoCheck: true } });
    expect(mergePreferences(FULL as never, parsePreferencesPatch({ notifications: { enabled: true } })!).updates).toEqual({ autoCheck: false });
  });

  test("a patch takes a permission mode, with or without a model; Default is stored as no mode", () => {
    expect(parsePreferencesPatch({ newConversation: { provider: "codex", model: "gpt-6", permissionMode: "acceptEdits" } })).toEqual({ newConversation: { provider: "codex", model: "gpt-6", permissionMode: "acceptEdits" } });
    expect(parsePreferencesPatch({ newConversation: { provider: "claude", permissionMode: "plan" } })).toEqual({ newConversation: { provider: "claude", permissionMode: "plan" } });
    expect(parsePreferencesPatch({ newConversation: { provider: "claude", permissionMode: "default" } })).toEqual({ newConversation: { provider: "claude" } });
    // The renderer names only the common ids.
    for (const permissionMode of ["auto", "bypassPermissions", "", 1, null]) expect(parsePreferencesPatch({ newConversation: { provider: "claude", permissionMode } }), String(permissionMode)).toBeNull();
  });

  test("refuses a patch that is not exactly one of the known shapes", () => {
    for (const value of [undefined, null, {}, [], "x", { v: 1 }, { notifications: {} }, { notifications: { enabled: 1 } }, { notifications: { sound: true } },
      { newConversation: { provider: "gemini" } }, { newConversation: { provider: "codex", model: 1 } }, { newConversation: { provider: "codex", extra: "x" } },
      { newConversation: { provider: "codex", model: "x".repeat(257) } }, { notifications: { enabled: true }, other: 1 },
      { updates: {} }, { updates: null }, { updates: true }, { updates: { autoCheck: 1 } }, { updates: { autoCheck: true, channel: "beta" } }]) {
      expect(parsePreferencesPatch(value), JSON.stringify(value)).toBeNull();
    }
  });
});

describe("preferences store", () => {
  let dir: string;
  let file: string;
  const now = () => new Date("2026-10-30T10:15:00.123Z");
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "doan-preferences-")); file = join(dir, "preferences.json"); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const onDisk = () => JSON.parse(readFileSync(file, "utf8")) as unknown;
  const names = () => readdirSync(dir).sort();

  test("persists Antigravity MCP reuse through other changes and can turn it off again", async () => {
    writeFileSync(file, JSON.stringify(FULL));
    const store = createPreferencesStore(file);
    expect(await store.update({ antigravityReuseMcp: true })).toMatchObject({ ok: true });
    expect(await store.update({ updates: { autoCheck: true } })).toMatchObject({ ok: true });
    expect(createPreferencesStore(file).current().antigravityReuseMcp).toBe(true);
    expect(await store.update({ antigravityReuseMcp: "false" })).toMatchObject({ ok: false, reason: "invalid" });
    expect(onDisk()).toEqual({ ...FULL, updates: { autoCheck: true }, antigravityReuseMcp: true });
    expect(await store.update({ antigravityReuseMcp: false })).toMatchObject({ ok: true });
    expect(createPreferencesStore(file).current().antigravityReuseMcp).toBe(false);
  });

  test("refuses Antigravity MCP reuse writes to a newer file and backs up a broken file", async () => {
    const newer = JSON.stringify({ ...FULL, v: 2, antigravityReuseMcp: true });
    writeFileSync(file, newer);
    expect(await createPreferencesStore(file, { now }).update({ antigravityReuseMcp: false })).toMatchObject({ ok: false, reason: "newer" });
    expect(readFileSync(file, "utf8")).toBe(newer);
    expect(names()).toEqual(["preferences.json"]);

    const broken = JSON.stringify({ ...FULL, antigravityReuseMcp: "true" });
    writeFileSync(file, broken);
    const store = createPreferencesStore(file, { now });
    expect(store.read().notice).toBe("broken");
    expect(await store.update({ antigravityReuseMcp: true })).toMatchObject({ ok: true, snapshot: { notice: null } });
    const backup = "preferences.json.broken-2026-10-30T10-15-00-123Z";
    expect(names()).toEqual(["preferences.json", backup]);
    expect(readFileSync(join(dir, backup), "utf8")).toBe(broken);
    expect(onDisk()).toEqual({ ...DEFAULT_PREFERENCES, antigravityReuseMcp: true });
  });

  test("starts from the defaults without a file and writes the first change", async () => {
    const store = createPreferencesStore(file, { now });
    expect(store.read()).toEqual({ preferences: DEFAULT_PREFERENCES, notice: null });
    const reply = await store.update({ notifications: { enabled: false } });
    const preferences = { ...DEFAULT_PREFERENCES, notifications: { ...DEFAULT_PREFERENCES.notifications, enabled: false } };
    expect(reply).toEqual({ ok: true, snapshot: { preferences, notice: null } });
    expect(onDisk()).toEqual(preferences);
    expect(store.current()).toEqual(preferences);
    expect(names()).toEqual(["preferences.json"]);
  });

  test("keeps what an existing file says, drops unknown fields on the next write", async () => {
    writeFileSync(file, JSON.stringify({ ...FULL, theme: "dark" }));
    const store = createPreferencesStore(file, { now });
    expect(store.read()).toEqual({ preferences: FULL, notice: null });
    await store.update({ notifications: { enabled: true } });
    expect(onDisk()).toEqual({ ...FULL, notifications: { ...FULL.notifications, enabled: true } });
  });

  test("a broken file is moved aside only when a value changes, then written anew", async () => {
    writeFileSync(file, "{ not json");
    const store = createPreferencesStore(file, { now });
    expect(store.read()).toEqual({ preferences: DEFAULT_PREFERENCES, notice: "broken" });
    expect(names()).toEqual(["preferences.json"]);
    const reply = await store.update({ notifications: { approval: false } });
    expect(reply).toMatchObject({ ok: true, snapshot: { notice: null } });
    expect(names()).toEqual(["preferences.json", "preferences.json.broken-2026-10-30T10-15-00-123Z"]);
    expect(readFileSync(join(dir, "preferences.json.broken-2026-10-30T10-15-00-123Z"), "utf8")).toBe("{ not json");
    expect(onDisk()).toEqual({ ...DEFAULT_PREFERENCES, notifications: { ...DEFAULT_PREFERENCES.notifications, approval: false } });
    expect(store.read().notice).toBeNull();
  });

  test("a newer file is never moved or written; changes are refused", async () => {
    const newer = JSON.stringify({ ...FULL, v: 2 });
    writeFileSync(file, newer);
    const store = createPreferencesStore(file, { now });
    expect(store.read()).toEqual({ preferences: DEFAULT_PREFERENCES, notice: "newer" });
    expect(await store.update({ notifications: { enabled: false } })).toEqual({ ok: false, reason: "newer", snapshot: { preferences: DEFAULT_PREFERENCES, notice: "newer" } });
    expect(readFileSync(file, "utf8")).toBe(newer);
    expect(names()).toEqual(["preferences.json"]);
  });

  test("a newer file refuses a permission mode change too", async () => {
    const newer = JSON.stringify({ ...FULL, v: 2 });
    writeFileSync(file, newer);
    const store = createPreferencesStore(file, { now });
    expect(await store.update({ newConversation: { provider: "claude", permissionMode: "bypass" } })).toEqual({ ok: false, reason: "newer", snapshot: { preferences: DEFAULT_PREFERENCES, notice: "newer" } });
    expect(readFileSync(file, "utf8")).toBe(newer);
  });

  test("writes the automatic update check switch and reads it back", async () => {
    const store = createPreferencesStore(file, { now });
    expect(await store.update({ updates: { autoCheck: false } })).toEqual({ ok: true, snapshot: { preferences: { ...DEFAULT_PREFERENCES, updates: { autoCheck: false } }, notice: null } });
    expect(onDisk()).toEqual({ ...DEFAULT_PREFERENCES, updates: { autoCheck: false } });
    expect(createPreferencesStore(file, { now }).current().updates).toEqual({ autoCheck: false });
  });

  test("writes a chosen permission mode and reads it back", async () => {
    const store = createPreferencesStore(file, { now });
    await store.update({ newConversation: { provider: "antigravity", permissionMode: "acceptEdits" } });
    expect(onDisk()).toEqual({ ...DEFAULT_PREFERENCES, newConversation: { provider: "antigravity", permissionMode: "acceptEdits" } });
    expect(createPreferencesStore(file, { now }).current().newConversation).toEqual({ provider: "antigravity", permissionMode: "acceptEdits" });
  });

  test("an invalid change is refused and changes nothing", async () => {
    const store = createPreferencesStore(file, { now });
    expect(await store.update({ notifications: { enabled: "no" } })).toEqual({ ok: false, reason: "invalid", snapshot: { preferences: DEFAULT_PREFERENCES, notice: null } });
    expect(names()).toEqual([]);
  });

  test("a failed write keeps the last saved choices in effect and leaves no temporary file", async () => {
    writeFileSync(file, JSON.stringify(FULL));
    const fs: Partial<PreferencesFs> = { writeFile: vi.fn(async () => { throw new Error("disk full"); }) };
    const store = createPreferencesStore(file, { now, fs });
    expect(await store.update({ notifications: { enabled: true } })).toEqual({ ok: false, reason: "write_failed", snapshot: { preferences: FULL, notice: null } });
    expect(store.current()).toEqual(FULL);
    expect(onDisk()).toEqual(FULL);
    expect(names()).toEqual(["preferences.json"]);
  });

  test("a broken file that cannot be moved aside is not overwritten", async () => {
    writeFileSync(file, "broken");
    const fs: Partial<PreferencesFs> = { renameSync: vi.fn(() => { throw new Error("EPERM"); }) };
    const store = createPreferencesStore(file, { now, fs });
    expect(await store.update({ notifications: { enabled: false } })).toMatchObject({ ok: false, reason: "write_failed", snapshot: { notice: "broken" } });
    expect(readFileSync(file, "utf8")).toBe("broken");
  });

  test("changes are written one after another, so the last one is on disk", async () => {
    const store = createPreferencesStore(file, { now });
    const first = store.update({ notifications: { approval: false } });
    const second = store.update({ newConversation: { provider: "claude", effort: "low" } });
    await Promise.all([first, second]);
    expect(onDisk()).toEqual({ v: 1, notifications: { enabled: true, approval: false, finished: true, failed: true }, newConversation: { provider: "claude", effort: "low" }, updates: { autoCheck: true }, canvas: { frameLabels: true } });
  });
});

describe("buddy", () => {
  let dir: string;
  let file: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "doan-preferences-buddy-")); file = join(dir, "preferences.json"); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const onDisk = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

  test("without the key no buddy was ever chosen; a known id is read back", () => {
    expect(parsePreferences(JSON.stringify(FULL))).toEqual({ preferences: FULL, notice: null });
    expect(parsePreferences(JSON.stringify(FULL)).preferences).not.toHaveProperty("buddy");
    for (const buddy of ["doany", "puri", "dungdung", "popo", "dori"]) expect(parsePreferences(JSON.stringify({ ...FULL, buddy }))).toEqual({ preferences: { ...FULL, buddy }, notice: null });
  });

  // A later build may add buddies: like a permission mode, an id this build cannot read is that field only, not a
  // broken file.
  test("an unknown id or a non-string reads as no buddy, and the rest of the file still applies", () => {
    for (const buddy of ["nemo", "Doany", "", null, 3, true, {}, ["puri"]]) {
      expect(parsePreferences(JSON.stringify({ ...FULL, buddy })), JSON.stringify(buddy)).toEqual({ preferences: FULL, notice: null });
    }
  });

  test("the read also says whether the key was in the file, an unknown id included", () => {
    expect(parsePreferencesFile(null).buddyKey).toBe(false);
    expect(parsePreferencesFile(JSON.stringify(FULL)).buddyKey).toBe(false);
    expect(parsePreferencesFile(JSON.stringify({ ...FULL, buddy: "popo" }))).toEqual({ snapshot: { preferences: { ...FULL, buddy: "popo" }, notice: null }, buddyKey: true });
    expect(parsePreferencesFile(JSON.stringify({ ...FULL, buddy: "nemo" }))).toEqual({ snapshot: { preferences: FULL, notice: null }, buddyKey: true });
    expect(parsePreferencesFile(JSON.stringify({ ...FULL, buddy: null })).buddyKey).toBe(true);
    expect(parsePreferencesFile("{ not json").buddyKey).toBe(false);
  });

  test("a patch takes only a known id", () => {
    expect(parsePreferencesPatch({ buddy: "popo" })).toEqual({ buddy: "popo" });
    expect(parsePreferencesPatch({ buddy: "doany" })).toEqual({ buddy: "doany" });
    for (const buddy of ["nemo", "Popo", "", null, undefined, 1, {}]) expect(parsePreferencesPatch({ buddy }), String(buddy)).toBeNull();
    expect(parsePreferencesPatch({ buddy: "puri", other: 1 })).toBeNull();
  });

  test("a buddy patch changes only the buddy, and another patch keeps the buddy", () => {
    expect(mergePreferences(FULL as never, parsePreferencesPatch({ buddy: "dori" })!)).toEqual({ ...FULL, buddy: "dori" });
    const chosen = { ...FULL, buddy: "puri" } as never;
    expect(mergePreferences(chosen, parsePreferencesPatch({ notifications: { enabled: true } })!)).toEqual({ ...FULL, notifications: { ...FULL.notifications, enabled: true }, buddy: "puri" });
    expect(mergePreferences(chosen, parsePreferencesPatch({ updates: { autoCheck: true } })!)).toEqual({ ...FULL, updates: { autoCheck: true }, buddy: "puri" });
    expect(mergePreferences(chosen, parsePreferencesPatch({ newConversation: null })!)).toEqual({ ...FULL, newConversation: null, buddy: "puri" });
  });

  test("the store writes the buddy, keeps it through other changes and says the key is now there", async () => {
    writeFileSync(file, JSON.stringify(FULL));
    const store = createPreferencesStore(file);
    expect(store.buddyKey()).toBe(false);
    expect(await store.update({ buddy: "popo" })).toEqual({ ok: true, snapshot: { preferences: { ...FULL, buddy: "popo" }, notice: null } });
    expect(store.buddyKey()).toBe(true);
    await store.update({ notifications: { approval: false } });
    expect(onDisk()).toEqual({ ...FULL, notifications: { ...FULL.notifications, approval: false }, buddy: "popo" });
    expect(createPreferencesStore(file).read().preferences.buddy).toBe("popo");
  });

  // The field is rewritten with what this build read, so an unknown id goes on the next save of anything else.
  test("an unknown id counts as a key until another change rewrites the file without it", async () => {
    writeFileSync(file, JSON.stringify({ ...FULL, buddy: "nemo" }));
    const store = createPreferencesStore(file);
    expect(store.buddyKey()).toBe(true);
    await store.update({ notifications: { approval: false } });
    expect(onDisk()).not.toHaveProperty("buddy");
    expect(store.buddyKey()).toBe(false);
  });

  test("broken and newer files have no key to report; a newer file refuses a buddy", async () => {
    writeFileSync(file, "{ not json");
    expect(createPreferencesStore(file).buddyKey()).toBe(false);
    writeFileSync(file, JSON.stringify({ ...FULL, v: 2, buddy: "popo" }));
    const newer = createPreferencesStore(file);
    expect(await newer.update({ buddy: "puri" })).toMatchObject({ ok: false, reason: "newer" });
    expect(onDisk()).toEqual({ ...FULL, v: 2, buddy: "popo" });
  });

  test("the window opens on the saved buddy; unknown, broken and newer open on Doany", () => {
    expect(windowBuddy({ preferences: { ...DEFAULT_PREFERENCES, buddy: "dungdung" }, notice: null })).toBe("dungdung");
    expect(windowBuddy({ preferences: DEFAULT_PREFERENCES, notice: null })).toBe("doany");
    expect(windowBuddy(parsePreferences(JSON.stringify({ ...FULL, buddy: "nemo" })))).toBe("doany");
    expect(windowBuddy(parsePreferences("{ not json"))).toBe("doany");
    expect(windowBuddy(parsePreferences(JSON.stringify({ ...FULL, v: 2, buddy: "popo" })))).toBe("doany");
  });
});

// The last Settings > General switch, which starts the 24-hour buddy lock (PRODUCT §5 item 0 'General').
describe("buddyChangedAt", () => {
  let dir: string;
  let file: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "doan-preferences-changed-")); file = join(dir, "preferences.json"); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const onDisk = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const AT = "2026-11-14T10:15:00.123Z";

  test("a valid ISO 8601 UTC time is read back with the buddy", () => {
    expect(parsePreferences(JSON.stringify({ ...FULL, buddy: "popo", buddyChangedAt: AT }))).toEqual({ preferences: { ...FULL, buddy: "popo", buddyChangedAt: AT }, notice: null });
  });

  test("a time far in the future is read as it is; the renderer bounds the lock", () => {
    const later = "2099-01-01T00:00:00.000Z";
    expect(parsePreferences(JSON.stringify({ ...FULL, buddy: "popo", buddyChangedAt: later })).preferences.buddyChangedAt).toBe(later);
  });

  // Losing the time only lifts the lock, while a broken file would reset notifications and New conversation too.
  test("an invalid time reads as no time, and the rest of the file still applies", () => {
    for (const buddyChangedAt of ["", "yesterday", "2026-11-14", "2026-11-14T10:15:00Z", "2026-11-14T10:15:00.123+09:00", "2026-13-40T10:15:00.000Z", 1731579300123, null, true, {}, [AT]]) {
      const read = parsePreferences(JSON.stringify({ ...FULL, buddy: "popo", buddyChangedAt }));
      expect(read, JSON.stringify(buddyChangedAt)).toEqual({ preferences: { ...FULL, buddy: "popo" }, notice: null });
      expect(read.preferences, JSON.stringify(buddyChangedAt)).not.toHaveProperty("buddyChangedAt");
    }
  });

  test("a patch takes the time only with a buddy and only when it survives a round trip through Date", () => {
    expect(parsePreferencesPatch({ buddy: "popo", buddyChangedAt: AT })).toEqual({ buddy: "popo", buddyChangedAt: AT });
    expect(parsePreferencesPatch({ buddyChangedAt: AT })).toBeNull();
    expect(parsePreferencesPatch({ notifications: { enabled: true }, buddyChangedAt: AT })).toBeNull();
    for (const buddyChangedAt of ["", "2026-11-14T10:15:00Z", "2026-11-14", "2026-02-30T10:15:00.000Z", 1731579300123, null, undefined]) {
      expect(parsePreferencesPatch({ buddy: "popo", buddyChangedAt }), String(buddyChangedAt)).toBeNull();
    }
  });

  test("a patch without the time keeps it: first run's buddy-only pick, notifications and updates", () => {
    const locked = { ...FULL, buddy: "popo", buddyChangedAt: AT } as never;
    expect(mergePreferences(locked, parsePreferencesPatch({ buddy: "dori" })!)).toEqual({ ...FULL, buddy: "dori", buddyChangedAt: AT });
    expect(mergePreferences(locked, parsePreferencesPatch({ notifications: { enabled: true } })!)).toEqual({ ...FULL, notifications: { ...FULL.notifications, enabled: true }, buddy: "popo", buddyChangedAt: AT });
    expect(mergePreferences(locked, parsePreferencesPatch({ updates: { autoCheck: true } })!)).toEqual({ ...FULL, updates: { autoCheck: true }, buddy: "popo", buddyChangedAt: AT });
    const later = "2026-11-15T10:15:00.000Z";
    expect(mergePreferences(locked, parsePreferencesPatch({ buddy: "puri", buddyChangedAt: later })!)).toEqual({ ...FULL, buddy: "puri", buddyChangedAt: later });
  });

  test("the store writes the buddy and the time together and keeps the time through a notifications change", async () => {
    writeFileSync(file, JSON.stringify(FULL));
    const store = createPreferencesStore(file);
    expect(await store.update({ buddy: "popo", buddyChangedAt: AT })).toEqual({ ok: true, snapshot: { preferences: { ...FULL, buddy: "popo", buddyChangedAt: AT }, notice: null } });
    await store.update({ notifications: { approval: false } });
    expect(onDisk()).toEqual({ ...FULL, notifications: { ...FULL.notifications, approval: false }, buddy: "popo", buddyChangedAt: AT });
    expect(createPreferencesStore(file).read().preferences.buddyChangedAt).toBe(AT);
  });

  test("the first save after a broken file is moved aside carries the time", async () => {
    writeFileSync(file, "{ not json");
    const store = createPreferencesStore(file, { now: () => new Date("2026-11-14T10:15:00.123Z") });
    expect(await store.update({ buddy: "popo", buddyChangedAt: AT })).toMatchObject({ ok: true });
    expect(onDisk()).toEqual({ ...DEFAULT_PREFERENCES, buddy: "popo", buddyChangedAt: AT });
  });
});

// Settings > General's Canvas switch (PRODUCT §5 item 2 'Frame labels'): on unless turned off.
describe("canvas frame labels", () => {
  let dir: string;
  let file: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "doan-preferences-canvas-")); file = join(dir, "preferences.json"); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const onDisk = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const { canvas: _, ...older } = FULL;

  test("a file without the key shows frame labels; off is read back", () => {
    expect(parsePreferences(JSON.stringify(older))).toEqual({ preferences: { ...FULL, canvas: { frameLabels: true } }, notice: null });
    expect(parsePreferences(JSON.stringify({ ...older, canvas: {} }))).toEqual({ preferences: { ...FULL, canvas: { frameLabels: true } }, notice: null });
    expect(parsePreferences(JSON.stringify(FULL)).preferences.canvas).toEqual({ frameLabels: false });
    expect(parsePreferences(JSON.stringify({ ...FULL, canvas: { frameLabels: false, grid: true } }))).toEqual({ preferences: FULL, notice: null });
  });

  // Losing the switch only shows the labels again, while a broken file would reset every other preference.
  test("a value that is not a boolean reads as on, and the rest of the file still applies", () => {
    for (const canvas of [null, true, "off", 0, [], { frameLabels: "false" }, { frameLabels: 0 }, { frameLabels: null }]) {
      expect(parsePreferences(JSON.stringify({ ...FULL, canvas })), JSON.stringify(canvas)).toEqual({ preferences: { ...FULL, canvas: { frameLabels: true } }, notice: null });
    }
  });

  test("a patch takes only a boolean switch", () => {
    for (const frameLabels of [true, false]) expect(parsePreferencesPatch({ canvas: { frameLabels } })).toEqual({ canvas: { frameLabels } });
    expect(parsePreferencesPatch({ canvas: { frameLabels: false }, notifications: { enabled: true } })).toEqual({ canvas: { frameLabels: false }, notifications: { enabled: true } });
    for (const canvas of [undefined, null, {}, [], true, { frameLabels: "false" }, { frameLabels: 1 }, { frameLabels: null }, { frameLabels: true, grid: true }, { grid: true }]) {
      expect(parsePreferencesPatch({ canvas }), JSON.stringify(canvas)).toBeNull();
    }
  });

  test("a canvas patch changes only the switch, and another patch keeps it", () => {
    expect(mergePreferences(DEFAULT_PREFERENCES, parsePreferencesPatch({ canvas: { frameLabels: false } })!)).toEqual({ ...DEFAULT_PREFERENCES, canvas: { frameLabels: false } });
    expect(mergePreferences(FULL as never, parsePreferencesPatch({ notifications: { enabled: true } })!).canvas).toEqual({ frameLabels: false });
    expect(mergePreferences(FULL as never, parsePreferencesPatch({ updates: { autoCheck: true }, canvas: { frameLabels: true } })!)).toEqual({ ...FULL, updates: { autoCheck: true }, canvas: { frameLabels: true } });
  });

  test("the store writes the switch, keeps it through other changes and reads it back", async () => {
    writeFileSync(file, JSON.stringify(older));
    const store = createPreferencesStore(file);
    expect(await store.update({ canvas: { frameLabels: false } })).toEqual({ ok: true, snapshot: { preferences: FULL, notice: null } });
    await store.update({ notifications: { approval: false } });
    expect(onDisk()).toEqual({ ...FULL, notifications: { ...FULL.notifications, approval: false } });
    expect(createPreferencesStore(file).current().canvas).toEqual({ frameLabels: false });
  });

  test("a non-boolean switch in the file is rewritten as on with the next change", async () => {
    writeFileSync(file, JSON.stringify({ ...FULL, canvas: { frameLabels: "no" } }));
    const store = createPreferencesStore(file);
    expect(store.read().notice).toBeNull();
    await store.update({ notifications: { enabled: true } });
    expect(onDisk()).toEqual({ ...FULL, notifications: { ...FULL.notifications, enabled: true }, canvas: { frameLabels: true } });
  });

  test("a newer file refuses the switch and is not written", async () => {
    const newer = JSON.stringify({ ...FULL, v: 2 });
    writeFileSync(file, newer);
    expect(await createPreferencesStore(file).update({ canvas: { frameLabels: true } })).toMatchObject({ ok: false, reason: "newer", snapshot: { preferences: DEFAULT_PREFERENCES } });
    expect(readFileSync(file, "utf8")).toBe(newer);
  });
});
