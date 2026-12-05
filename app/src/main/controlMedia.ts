import { randomUUID } from "node:crypto";
import type { PlaySessionManager } from "./playSession/playWindow";
import type { CheckResult } from "./renderWindow";
import { RENDER_CHUNK_BYTES, RENDER_RESULT_MS } from "./renderRequests";

type Play = Pick<PlaySessionManager, "openPlay" | "actPlay" | "renderPlay" | "closePlay" | "hasSession">;
interface Artifact { owner: string; bytes: Buffer; expires: number; mimeType: "image/png" | "image/webp" }
const BYTE_LIMIT = 64 * 1024 * 1024;

// Binds hidden play sessions and bounded rendered artifacts to the conversation that requested them.
export class ControlMedia {
  private sessions = new Map<string, { owner: string; root: string }>();
  private artifacts = new Map<string, Artifact>();
  constructor(private host: { play: Play; registered(root: string): boolean; now?(): number }) {}

  // A cancelled creation closes its new hidden window before returning any session capability.
  async open(owner: string, root: string, path: string, frame: string, viewport: { width: number; height: number }, signal: AbortSignal) {
    if (signal.aborted) throw new Error("cancelled");
    if (!this.host.registered(root)) throw new Error("project_not_open");
    for (const session of this.sessions.keys()) if (!this.host.play.hasSession(session)) this.sessions.delete(session);
    const result = await this.host.play.openPlay(root, path, frame, viewport);
    if (result.ok) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the request can be cancelled while the hidden window opens
      if (signal.aborted || !this.host.registered(root)) { await this.host.play.closePlay(result.session); throw new Error(signal.aborted ? "cancelled" : "project_not_open"); }
      this.sessions.set(result.session, { owner, root });
    }
    return result;
  }

  // Session ownership and registered project membership are rechecked before each hidden input.
  async act(owner: string, session: string, action: unknown) {
    this.session(owner, session); return this.host.play.actPlay(session, action);
  }

  // Hidden rendering returns short-lived artifact IDs instead of unbounded inline image bytes.
  async render(owner: string, session: string) {
    this.session(owner, session); const result = await this.host.play.renderPlay(session);
    return result.ok ? this.keepCheck(owner, result) : result;
  }

  // Closing another conversation's session reveals no existence information.
  async close(owner: string, session: string): Promise<void> {
    const value = this.sessions.get(session);
    if (!value || value.owner !== owner) throw new Error("session_not_found");
    await this.host.play.closePlay(session); this.sessions.delete(session);
  }

  // Session capabilities never grant access after the project has left the app.
  private session(owner: string, session: string): void {
    const value = this.sessions.get(session);
    if (!value || value.owner !== owner || !this.host.play.hasSession(session)) throw new Error("session_not_found");
    if (!this.host.registered(value.root)) throw new Error("project_not_open");
  }

  // A tiled check is admitted as a whole or refused, preserving coordinates without partial hidden allocations.
  keepCheck(owner: string, result: CheckResult) {
    if (!result.ok) return result;
    this.expire();
    const size = result.tiles.reduce((total, tile) => total + tile.png.length, 0);
    if (this.totalBytes() + size > BYTE_LIMIT || this.artifacts.size + result.tiles.length > 128) throw new Error("artifact_limit");
    return { ok: true as const, width: result.width, height: result.height, tiles: result.tiles.map(tile => ({ x: tile.x, y: tile.y, width: tile.width, height: tile.height, ...this.keep(owner, tile.png, "image/png") })) };
  }

  // Immutable bytes are bounded globally and expire after the same retention window as CLI renders.
  keep(owner: string, bytes: Buffer, mimeType: Artifact["mimeType"]) {
    this.expire();
    if (this.totalBytes() + bytes.length > BYTE_LIMIT || this.artifacts.size >= 128) throw new Error("artifact_limit");
    const artifact = randomUUID(), expires = this.now() + RENDER_RESULT_MS;
    this.artifacts.set(artifact, { owner, bytes, mimeType, expires });
    return { artifact, bytes: bytes.length, mimeType, expiresAt: new Date(expires).toISOString() };
  }

  // Reads one aligned base64 chunk; stale and foreign artifact IDs have the same refusal.
  read(owner: string, artifact: string, offset: number) {
    this.expire(); const value = this.artifacts.get(artifact);
    if (!value || value.owner !== owner) throw new Error("result_expired");
    if (!Number.isSafeInteger(offset) || offset < 0 || offset % RENDER_CHUNK_BYTES !== 0 || offset >= value.bytes.length) throw new Error("bad_request");
    const end = Math.min(offset + RENDER_CHUNK_BYTES, value.bytes.length);
    return { artifact, offset, data: value.bytes.subarray(offset, end).toString("base64"), mimeType: value.mimeType, done: end === value.bytes.length, nextOffset: end === value.bytes.length ? null : end };
  }

  // Retention accounting never includes already expired artifacts.
  private expire(): void { for (const [id, value] of this.artifacts) if (value.expires <= this.now()) this.artifacts.delete(id); }
  // Uses the retention clock shared by artifact creation and expiration.
  private now(): number { return this.host.now?.() ?? Date.now(); }
  // Counts retained image bytes against the media service's global limit.
  private totalBytes(): number { let total = 0; for (const value of this.artifacts.values()) total += value.bytes.length; return total; }
}
