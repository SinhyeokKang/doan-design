import { PROVIDERS, type Provider } from "../main/agentAuth/types";
import type { UsageEntry, UsageWindow } from "../main/agentAuth/usageTypes";
import { PROVIDER_NAMES } from "./agentAuthView";
import { blockedNote, ringLimited, ringValue, usageText } from "./agentUsage";
import { providerLogo } from "./homeComposer";
import { DANGER } from "./ProgressRing";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export function shownUsage(entries: readonly UsageEntry[]): UsageEntry[] {
  return [...entries].sort((a, b) => PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider));
}

export interface RingView { provider: Provider; value: number | null; limited: boolean; full: boolean; logo: string }
export function ringViews(entries: readonly UsageEntry[], now: number): RingView[] {
  const shown = shownUsage(entries);
  return shown.map(entry => {
    const value = ringValue(entry, now), limited = ringLimited(entry, now);
    return { provider: entry.provider, value, limited, full: limited || (value !== null && value >= DANGER), logo: providerLogo(entry.provider) };
  });
}

// 24px rings 4px apart inside a 4px inset, and at least 8px between the button and the centred tabs.
export const USAGE_FOLD = { ring: 24, gap: 8, between: 4, inset: 4 } as const;
export function usageFolds(free: number, count: number): boolean {
  if (count < 2 || Number.isNaN(free)) return false;
  return free < USAGE_FOLD.gap + count * USAGE_FOLD.ring + (count - 1) * USAGE_FOLD.between + 2 * USAGE_FOLD.inset;
}
// The button's width once folded (one ring and +n), or with its single ring: what the update button's own fold assumes.
export function usageFoldedWidth(count: number): number {
  if (count === 0) return 0;
  return 2 * USAGE_FOLD.inset + USAGE_FOLD.ring + (count > 1 ? USAGE_FOLD.between + USAGE_FOLD.ring : 0);
}
// Windows: the update button shows only its icon when its full width and Agent usage at its folded width would leave
// less than 8 px before the tabs (8: the update anchor's margin). Decided before usage folds, so the two never chase.
// With no usage button there is no gap for it either.
export function updateIconOnly(free: number, usageCount: number, fullWidth: number): boolean {
  if (Number.isNaN(free) || Number.isNaN(fullWidth)) return false;
  const usage = usageFoldedWidth(usageCount);
  return free < USAGE_FOLD.gap + (usage === 0 ? 0 : usage + USAGE_FOLD.gap) + fullWidth;
}
// A reported limit first, since it is used up whatever its share; ties keep the provider order.
export function foldedRing(rings: readonly RingView[]): { ring: RingView; more: number } {
  const rank = (ring: RingView) => ring.limited ? Infinity : ring.value ?? -1;
  const ring = rings.reduce((best, next) => rank(next) > rank(best) ? next : best);
  return { ring, more: rings.length - 1 };
}

export function readText(readAt: number, now: number): string {
  const ago = now - readAt;
  if (ago < MIN) return "Updated just now";
  if (ago < HOUR) return `Updated ${Math.floor(ago / MIN)}m ago`;
  if (ago < DAY) return `Updated ${Math.floor(ago / HOUR)}h ago`;
  return `Updated ${Math.floor(ago / DAY)}d ago`;
}

export interface WindowView { id: string; label: string; group?: string; text: string; bar: number | null; full: boolean; limited: boolean }
export interface NoteView { text: string; kind?: "error" | "warn" }
export interface RowView { provider: Provider; name: string; logo: string; read: string | null; windows: WindowView[]; note: NoteView | null }

function windowView(window: UsageWindow, now: number): WindowView {
  const passed = window.resetsAt !== undefined && window.resetsAt <= now;
  const limited = !passed && window.limited === true;
  return { id: window.id, label: window.label, ...(window.group === undefined ? {} : { group: window.group }), text: usageText(window, now), bar: passed ? null : window.usedPercent, full: !passed && (window.usedPercent >= DANGER || limited), limited };
}

// A reason line replaces the windows and keeps no time.
export function rowView(entry: UsageEntry, now: number): RowView {
  const name = PROVIDER_NAMES[entry.provider], base = { provider: entry.provider, name, logo: providerLogo(entry.provider) };
  const reason = (note: NoteView): RowView => ({ ...base, read: null, windows: [], note });
  if (entry.blocked !== undefined) return reason({ text: blockedNote(entry.provider, entry.blocked), kind: "warn" });
  const { reading } = entry;
  if (!reading) return reason({ text: "Reading usage" });
  if (reading.status === "unavailable") {
    if (reading.reason === "not_supported") return reason({ text: `Usage isn’t available for ${name}.` });
    if (reading.reason === "no_plan_limits") return reason({ text: `${name} isn’t on a plan with usage limits.` });
    return reason({ text: "Couldn’t read usage. Doan tries again when you open this.", kind: "error" });
  }
  const read = entry.inFlight ? "Updating" : readText(reading.readAt, now);
  if (reading.unlimited) return { ...base, read, windows: [], note: { text: "Unlimited" } };
  return { ...base, read, windows: reading.windows.map(window => windowView(window, now)), note: null };
}

export function usageBusy(entries: readonly UsageEntry[]): boolean {
  return shownUsage(entries).some(entry => entry.inFlight);
}
