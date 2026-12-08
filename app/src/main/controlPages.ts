import { randomUUID } from "node:crypto";

interface Snapshot<T> { owner: string; query: string; items: T[]; bytes: number; limit: number; expires: number; cursors: Map<number, string> }

// One query's snapshot; a collector may stop as soon as it knows it is past either.
export const RESULT_ITEMS = 20_000, RESULT_BYTES = 16 * 1024 * 1024;

// Keeps bounded queries on one inspected set and binds every continuation to its owner and query.
export class ControlPages<T> {
  private snapshots: Snapshot<T>[] = [];
  private cursors = new Map<string, { snapshot: Snapshot<T>; offset: number }>();

  // A cursor never silently refreshes its target set after expiration, query changes or ownership changes.
  read(owner: string, query: string, collect: () => readonly T[], limit: number, cursor?: string): { items: T[]; nextCursor: string | null } {
    const now = Date.now();
    this.snapshots = this.snapshots.filter(snapshot => snapshot.expires > now);
    for (const [key, page] of this.cursors) if (page.snapshot.expires <= now) this.cursors.delete(key);
    let snapshot: Snapshot<T>, offset = 0;
    if (cursor !== undefined) {
      const page = this.cursors.get(cursor);
      if (!page || page.snapshot.owner !== owner || page.snapshot.query !== query || page.snapshot.limit !== limit) throw new Error("cursor_stale");
      snapshot = page.snapshot; offset = page.offset;
    } else {
      const items = collect(), bytes = Buffer.byteLength(JSON.stringify(items));
      if (items.length > RESULT_ITEMS || bytes > RESULT_BYTES) throw new Error("result_limit");
      snapshot = { owner, query, items: structuredClone([...items]), bytes, limit, expires: now + 5 * 60_000, cursors: new Map() };
      this.snapshots.push(snapshot);
      while (this.snapshots.length > 32 || this.snapshots.reduce((sum, item) => sum + item.bytes, 0) > 64 * 1024 * 1024 || this.snapshots.reduce((sum, item) => sum + item.items.length, 0) > 100_000) {
        const old = this.snapshots.shift();
        for (const [key, page] of this.cursors) if (page.snapshot === old) this.cursors.delete(key);
      }
    }
    const end = offset + limit;
    let nextCursor: string | null = null;
    if (end < snapshot.items.length) {
      nextCursor = snapshot.cursors.get(end) ?? randomUUID(); snapshot.cursors.set(end, nextCursor);
      this.cursors.set(nextCursor, { snapshot, offset: end });
    }
    return { items: structuredClone(snapshot.items.slice(offset, end)), nextCursor };
  }
}
