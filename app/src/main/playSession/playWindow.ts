import type { Session } from "electron";
import type { CheckResult, RenderFailure, RenderLock } from "../renderWindow";
import type { Size } from "../thumbnailRect";
import type { FolderEntry } from "../view";
import type { PlayHit } from "./answers";

export const PLAY_WINDOW_TITLE = "Doan play";

export type PlayFailure = RenderFailure | "session_not_found" | "selector_invalid" | "selector_not_found" | "selector_ambiguous" | "target_hidden" | "bad_action";
export type PlayFailed = { ok: false; code: PlayFailure };
export type PlayLinkOutcome = "moved" | "restarted" | "not_listed" | "empty";
export type PlayOpened = { ok: true; session: string; frame: string; viewport: Size };
export type PlayActed = { ok: true; frame: string; viewport: Size; hit: PlayHit | null; link: { goto: string | null; outcome: PlayLinkOutcome } | null };

export interface PlaySessionsDeps {
  entries(): readonly FolderEntry[];
  // The render lock every renderer holds: a play render is one more render job.
  lock: RenderLock;
  // The same permission, device and download denials as the default session.
  denyPermissions(target: Session): void;
  now?(): number;
}

export interface PlaySessionManager {
  openPlay(root: string, path: string, frame: string, viewport: Size): Promise<PlayOpened | PlayFailed>;
  actPlay(session: string, action: unknown): Promise<PlayActed | PlayFailed>;
  renderPlay(session: string): Promise<CheckResult | PlayFailed>;
  closePlay(session: string): Promise<void>;
  // After every canvas list refresh.
  listChanged(): void;
  // Closes the sessions idle for PLAY_IDLE_MS; a timer runs it, and tests call it with their own clock.
  expire(): void;
  // For good, at quit: every session closes and openPlay is refused.
  quit(): void;
}

export function createPlaySessions(_deps: PlaySessionsDeps): PlaySessionManager {
  const no = async (): Promise<PlayFailed> => ({ ok: false, code: "bad_action" });
  return { openPlay: no, actPlay: no, renderPlay: no, closePlay: async () => undefined, listChanged: () => undefined, expire: () => undefined, quit: () => undefined };
}
