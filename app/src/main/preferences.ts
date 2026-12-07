import { randomBytes } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import { validProvider, type Provider } from "./agentAuth/types";
import { permissionModeId, type PermissionModeId } from "./conversation/permissionMode";
import { knownBuddyId, type BuddyId } from "../renderer/buddies";

// `<userData>/preferences.json` (ARCHITECTURE §7 'Settings IPC'). Only TS writes and reads it, so, like ui-state,
// its tests are its schema.

export interface NotificationPreferences { enabled: boolean; approval: boolean; finished: boolean; failed: boolean }
// null is Last used: Home starts from the conversation sent last. permissionMode: Default is stored as no key.
export interface NewConversationPreference { provider: Provider; model?: string; effort?: string; permissionMode?: Exclude<PermissionModeId, "default"> }
// autoCheck off stops only the automatic update checks; a manual check and the install at quit still run.
export interface UpdatePreferences { autoCheck: boolean }
// frameLabels: the main window's canvas page draws frame labels; exported viewers ignore it.
export interface CanvasPreferences { frameLabels: boolean }
// buddy: no key means no buddy was ever chosen, and Doany shows. buddyChangedAt: when Settings > General last switched
// the buddy, an ISO 8601 UTC time; the renderer locks the choice for 24 hours from it.
// An absent antigravityReuseMcp is off, including in files saved before the opt-in existed.
export interface Preferences { v: 1; notifications: NotificationPreferences; newConversation: NewConversationPreference | null; updates: UpdatePreferences; canvas: CanvasPreferences; buddy?: BuddyId; buddyChangedAt?: string; antigravityReuseMcp?: boolean }
// broken: unreadable, so defaults apply until a change moves it aside. newer: a later Doan wrote it; never touched.
export type PreferencesNotice = "broken" | "newer" | null;
export interface PreferencesSnapshot { preferences: Preferences; notice: PreferencesNotice }
export interface PreferencesPatch { notifications?: Partial<NotificationPreferences>; newConversation?: NewConversationPreference | null; updates?: UpdatePreferences; canvas?: Partial<CanvasPreferences>; buddy?: BuddyId; buddyChangedAt?: string; antigravityReuseMcp?: boolean }
// The snapshot is what applies after the reply: on a refusal or failure, the last saved choices.
export type PreferencesWriteReply = { ok: true; snapshot: PreferencesSnapshot } | { ok: false; reason: "invalid" | "newer" | "write_failed"; snapshot: PreferencesSnapshot };

export const DEFAULT_PREFERENCES: Preferences = { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: null, updates: { autoCheck: true }, canvas: { frameLabels: true } };

const SWITCHES = ["enabled", "approval", "finished", "failed"] as const;
// Model and effort ids come from a provider's model list; the bound only keeps a hostile file small.
const MAX_ID = 256;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_ID;
// Exactly what toISOString writes, so a read time is the one written.
const isoTime = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
};

function notifications(value: unknown, base: NotificationPreferences, partial: boolean): Partial<NotificationPreferences> | null {
  if (!record(value)) return null;
  const keys = Object.keys(value);
  if (partial && (keys.length === 0 || keys.some(key => !(SWITCHES as readonly string[]).includes(key)))) return null;
  const read: Partial<NotificationPreferences> = partial ? {} : { ...base };
  for (const key of SWITCHES) {
    const set = value[key];
    if (set === undefined) continue;
    if (typeof set !== "boolean") return null;
    read[key] = set;
  }
  return read;
}

// `exact` takes only `{ autoCheck: boolean }`, as a renderer request must; read from the file, unknown fields are
// ignored and a missing switch is on.
function updates(value: unknown, exact: boolean): UpdatePreferences | null {
  if (!record(value)) return null;
  if (exact && (Object.keys(value).length !== 1 || typeof value.autoCheck !== "boolean")) return null;
  if (value.autoCheck !== undefined && typeof value.autoCheck !== "boolean") return null;
  return { autoCheck: value.autoCheck ?? DEFAULT_PREFERENCES.updates.autoCheck };
}

// Read from the file, a switch that is not a boolean shows the labels rather than breaking the whole file.
function canvas(value: unknown): CanvasPreferences {
  return { frameLabels: record(value) && typeof value.frameLabels === "boolean" ? value.frameLabels : true };
}

const CHOICE_KEYS = ["provider", "model", "effort", "permissionMode"];
// undefined: not a valid choice. `exact` refuses unknown fields and modes, as a renderer request must; read from the
// file, an unknown mode reads as Default rather than breaking the file, since a later build may add modes.
function newConversation(value: unknown, exact: boolean): NewConversationPreference | null | undefined {
  if (value === null) return null;
  if (!record(value)) return undefined;
  // Retired Cursor preference falls back to Last used on read rather than marking preferences.json broken.
  if (!exact && value.provider === "cursor") return null;
  if (!validProvider(value.provider)) return undefined;
  if (exact && Object.keys(value).some(key => !CHOICE_KEYS.includes(key))) return undefined;
  if ((value.model !== undefined && !id(value.model)) || (value.effort !== undefined && !id(value.effort))) return undefined;
  if (exact && value.permissionMode !== undefined && !permissionModeId(value.permissionMode)) return undefined;
  const mode = permissionModeId(value.permissionMode) && value.permissionMode !== "default" ? value.permissionMode : undefined;
  return { provider: value.provider, ...(value.model === undefined ? {} : { model: value.model as string }), ...(value.effort === undefined ? {} : { effort: value.effort as string }), ...(mode ? { permissionMode: mode } : {}) };
}

// A known field with a wrong value breaks the whole file; an unreadable buddy, buddy change time or canvas switch is that
// field only.
// buddyKey: the file had the key at all, an unknown id included; it decides the buddy screen after first run.
export function parsePreferencesFile(text: string | null): { snapshot: PreferencesSnapshot; buddyKey: boolean } {
  const read = (snapshot: PreferencesSnapshot, buddyKey = false) => ({ snapshot, buddyKey });
  const broken = read({ preferences: DEFAULT_PREFERENCES, notice: "broken" });
  if (text === null) return read({ preferences: DEFAULT_PREFERENCES, notice: null });
  let value: unknown;
  try { value = JSON.parse(text); } catch { return broken; }
  if (!record(value) || typeof value.v !== "number" || !Number.isInteger(value.v) || value.v < 1) return broken;
  if (value.v > 1) return read({ preferences: DEFAULT_PREFERENCES, notice: "newer" });
  const switches = value.notifications === undefined ? DEFAULT_PREFERENCES.notifications : notifications(value.notifications, DEFAULT_PREFERENCES.notifications, false);
  const choice = value.newConversation === undefined ? null : newConversation(value.newConversation, false);
  const update = value.updates === undefined ? DEFAULT_PREFERENCES.updates : updates(value.updates, false);
  const { antigravityReuseMcp } = value;
  if (switches === null || choice === undefined || update === null ||
    (antigravityReuseMcp !== undefined && typeof antigravityReuseMcp !== "boolean")) return broken;
  const preferences: Preferences = {
    v: 1, notifications: switches as NotificationPreferences, newConversation: choice, updates: update, canvas: canvas(value.canvas),
    ...(knownBuddyId(value.buddy) ? { buddy: value.buddy } : {}),
    ...(isoTime(value.buddyChangedAt) ? { buddyChangedAt: value.buddyChangedAt } : {}),
    ...(antigravityReuseMcp === undefined ? {} : { antigravityReuseMcp }),
  };
  return read({ preferences, notice: null }, "buddy" in value);
}

export function parsePreferences(text: string | null): PreferencesSnapshot { return parsePreferencesFile(text).snapshot; }

// The buddy main opens the window with, for the first paint: an unread, unknown, broken or newer file is Doany.
export function windowBuddy(snapshot: PreferencesSnapshot): BuddyId { return snapshot.preferences.buddy ?? "doany"; }

export function parsePreferencesPatch(value: unknown): PreferencesPatch | null {
  if (!record(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.some(key => key !== "notifications" && key !== "newConversation" && key !== "updates" && key !== "canvas" && key !== "buddy" && key !== "buddyChangedAt" && key !== "antigravityReuseMcp")) return null;
  const patch: PreferencesPatch = {};
  if ("notifications" in value) {
    const switches = notifications(value.notifications, DEFAULT_PREFERENCES.notifications, true);
    if (switches === null) return null;
    patch.notifications = switches;
  }
  if ("newConversation" in value) {
    const choice = newConversation(value.newConversation, true);
    if (choice === undefined) return null;
    patch.newConversation = choice;
  }
  if ("updates" in value) {
    const update = updates(value.updates, true);
    if (update === null) return null;
    patch.updates = update;
  }
  if ("canvas" in value) {
    const set = value.canvas;
    if (!record(set) || Object.keys(set).length !== 1 || typeof set.frameLabels !== "boolean") return null;
    patch.canvas = { frameLabels: set.frameLabels };
  }
  if ("buddy" in value) {
    if (!knownBuddyId(value.buddy)) return null;
    patch.buddy = value.buddy;
  }
  // Only Settings > General's switch sends a time, always with the buddy it switched to.
  if ("buddyChangedAt" in value) {
    if (patch.buddy === undefined || !isoTime(value.buddyChangedAt)) return null;
    patch.buddyChangedAt = value.buddyChangedAt;
  }
  if ("antigravityReuseMcp" in value) {
    if (typeof value.antigravityReuseMcp !== "boolean") return null;
    patch.antigravityReuseMcp = value.antigravityReuseMcp;
  }
  return patch;
}

export function mergePreferences(current: Preferences, patch: PreferencesPatch): Preferences {
  const buddy = patch.buddy ?? current.buddy;
  // A pick without a time (first run, the buddy screen) keeps the lock that is running.
  const buddyChangedAt = patch.buddyChangedAt ?? current.buddyChangedAt;
  const antigravityReuseMcp = patch.antigravityReuseMcp ?? current.antigravityReuseMcp;
  return {
    v: 1,
    notifications: { ...current.notifications, ...patch.notifications },
    newConversation: patch.newConversation === undefined ? current.newConversation : patch.newConversation,
    updates: patch.updates ?? current.updates,
    canvas: { ...current.canvas, ...patch.canvas },
    ...(buddy ? { buddy } : {}),
    ...(buddyChangedAt ? { buddyChangedAt } : {}),
    ...(antigravityReuseMcp === undefined ? {} : { antigravityReuseMcp }),
  };
}

// The same write as ui-state: one at a time, an exclusive temporary file, then a rename over the old one.
export interface PreferencesFs {
  readFileSync(path: string): string;
  writeFile(path: string, text: string): Promise<void>;
  renameSync(from: string, to: string): void;
  unlink(path: string): Promise<void>;
}

const defaultFs: PreferencesFs = {
  readFileSync: path => readFileSync(path, "utf8"),
  writeFile: (path, text) => writeFile(path, text, { flag: "wx" }),
  renameSync: (from, to) => renameSync(from, to),
  unlink: path => unlink(path),
};

const missing = (error: unknown) => record(error) && error.code === "ENOENT";

export function createPreferencesStore(file: string, options: { fs?: Partial<PreferencesFs>; now?: () => Date } = {}) {
  const fs: PreferencesFs = { ...defaultFs, ...options.fs };
  const now = options.now ?? (() => new Date());
  let snapshot: PreferencesSnapshot | null = null;
  let buddyKey = false;
  let writing: Promise<unknown> = Promise.resolve();

  // Read once, synchronously: notifications ask for the switches on every conversation event.
  const load = (): PreferencesSnapshot => {
    if (snapshot) return snapshot;
    let text: string | null;
    try { text = fs.readFileSync(file); } catch (error) { text = missing(error) ? null : ""; }
    ({ snapshot, buddyKey } = parsePreferencesFile(text));
    return snapshot;
  };

  const save = async (next: Preferences): Promise<PreferencesWriteReply> => {
    const before = load();
    if (before.notice === "broken") {
      try { fs.renameSync(file, `${file}.broken-${now().toISOString().replace(/[:.]/g, "-")}`); } catch (error) {
        if (!missing(error)) { console.error("doan: cannot move the unreadable preferences.json aside", error); return { ok: false, reason: "write_failed", snapshot: before }; }
      }
    }
    const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await fs.writeFile(temp, `${JSON.stringify(next)}\n`);
      fs.renameSync(temp, file);
    } catch (error) {
      await fs.unlink(temp).catch(() => {});
      console.error("doan: cannot save preferences.json", error);
      return { ok: false, reason: "write_failed", snapshot: load() };
    }
    snapshot = { preferences: next, notice: null };
    buddyKey = next.buddy !== undefined;
    return { ok: true, snapshot };
  };

  return {
    read: load,
    current: (): Preferences => load().preferences,
    // Whether the file has a buddy key, as read or as last written.
    buddyKey: (): boolean => { load(); return buddyKey; },
    // Validates the renderer's change; each one merges onto what the one before it saved.
    update(value: unknown): Promise<PreferencesWriteReply> {
      const patch = parsePreferencesPatch(value);
      const result = writing.then((): Promise<PreferencesWriteReply> | PreferencesWriteReply => {
        const current = load();
        if (patch === null) return { ok: false, reason: "invalid", snapshot: current };
        if (current.notice === "newer") return { ok: false, reason: "newer", snapshot: current };
        return save(mergePreferences(current.preferences, patch));
      });
      writing = result.catch(() => undefined);
      return result;
    },
  };
}
