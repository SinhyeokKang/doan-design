import { readSessionTail } from "./conversation/io";
import { object } from "./conversation/sessions";
import type { ConversationStore } from "./conversation/store";
import type { ConversationEvent } from "./conversation/types";
export interface ShellActivity { root: string; at?: number; incomplete: boolean }
// Each conversation's latest activity time at one history revision, kept in memory only.
export type ActivityCache = Map<string, { version: string; at: number | undefined }>;
function activityTime(timestamp: string): number | undefined {
  const at = Date.parse(timestamp);
  return Number.isFinite(at) && at >= 0 && at <= 8.64e15 ? at : undefined;
}
function later(a: number | undefined, b: number | undefined): number | undefined {
  return b !== undefined && (a === undefined || b > a) ? b : a;
}
export function latestActivity(events: readonly ConversationEvent[]): number | undefined {
  return events.reduce<number | undefined>((latest, event) => event.type === "activity" ? later(latest, activityTime(event.at)) : latest, undefined);
}
export function cachedActivity(cache: ActivityCache, id: string, version: () => string, read: () => readonly ConversationEvent[]): number | undefined {
  try {
    // Version first: a write between the two leaves the older version stored, so the next request reads again.
    const current = version(), kept = cache.get(id);
    if (kept?.version === current) return kept.at;
    const at = latestActivity(read());
    cache.set(id, { version: current, at });
    return at;
  } catch (error) { cache.delete(id); throw error; }
}
export function pruneActivityCache(cache: ActivityCache, ids: readonly string[]): void {
  const indexed = new Set(ids);
  for (const id of cache.keys()) if (!indexed.has(id)) cache.delete(id);
}
export function parseActivityRoots(value: unknown, registered: readonly string[]): string[] | null {
  if (!object(value) || Object.keys(value).length !== 1 || !Array.isArray(value.roots)) return null;
  const roots: string[] = [];
  for (const root of value.roots) {
    if (typeof root !== "string" || !registered.includes(root) || roots.includes(root)) return null;
    roots.push(root);
  }
  return roots;
}
export function readShellActivity(userData: string, store: ConversationStore, roots: readonly string[], cache: ActivityCache): ShellActivity[] {
  const result = new Map<string, ShellActivity>(roots.map(root => [root, { root, incomplete: false }]));
  const record = (root: string, at: number | undefined) => {
    const item = result.get(root), latest = later(item?.at, at);
    if (item && latest !== undefined) item.at = latest;
  };
  try { for (const session of readSessionTail(userData)) record(session.root, activityTime(session.at)); }
  catch { for (const item of result.values()) item.incomplete = true; }
  try {
    const indexed = store.list();
    pruneActivityCache(cache, indexed.map(metadata => metadata.conversationId));
    for (const { root, conversationId: id } of indexed) {
      const item = result.get(root);
      if (!item) continue;
      try { record(root, cachedActivity(cache, id, () => store.historyVersion(id), () => store.readRequired(id))); }
      catch { item.incomplete = true; }
    }
  } catch { for (const item of result.values()) item.incomplete = true; }
  return [...result.values()];
}
