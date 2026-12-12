import { randomUUID } from "node:crypto";

export type ControlRead = { kind: "conversation"; root: string; id: string; seq: number }
  | { kind: "canvas"; root: string; id: string; path: string; fingerprint: string; docs?: { path: string; fingerprint: string }[] };

// Binds explicit read marking to an inspected sequence or content fingerprint instead of a later resource version.
export class ControlReads {
  private snapshots = new Map<string, { owner: string; value: ControlRead; expires: number }>();

  // Keeps bounded, opaque read proofs that cannot be moved to another target or conversation.
  capture(owner: string, value: ControlRead): string {
    for (const [key, snapshot] of this.snapshots) if (snapshot.expires <= Date.now()) this.snapshots.delete(key);
    if (this.snapshots.size >= 4096) { const first = this.snapshots.keys().next().value; if (first) this.snapshots.delete(first); }
    const token = randomUUID(); this.snapshots.set(token, { owner, value: structuredClone(value), expires: Date.now() + 5 * 60_000 }); return token;
  }

  // Later events never extend an earlier proof, even when a new proof exists for the same resource.
  resolve(owner: string, token: string, kind: ControlRead["kind"], root: string, id: string): ControlRead {
    const snapshot = this.snapshots.get(token);
    if (!snapshot || snapshot.expires <= Date.now() || snapshot.owner !== owner || snapshot.value.kind !== kind || snapshot.value.root !== root || snapshot.value.id !== id) throw new Error("read_snapshot_expired");
    return structuredClone(snapshot.value);
  }
}
