import type { PrototypeErrorCode, PrototypeRequest, PrototypeResponse } from "../../formats/types";
import { resolveOpenTarget } from "../deepLinks";
import type { Platform } from "../platform";
import type { FolderEntry } from "../view";
import type { CliPlayResult } from "./controller";
import type { PrototypeSize } from "./mark";
import { playTarget, validateCliPlay, type CliPlay } from "./requests";
import type { PrototypeTarget } from "./targets";

// `doan open --prototype` (app-socket v6) once its schema, token and root passed. Nothing here asks the main window:
// the prototype window plays apart from it, so only first run and the buddy screen block a play.

export type CliPlayDecision = { kind: "refuse"; response: PrototypeResponse } | { kind: "play"; target: PrototypeTarget; size: PrototypeSize };

export function cliPlayError(code: PrototypeErrorCode, message: string): PrototypeResponse {
  return { v: 6, ok: false, error: { code, message } };
}

export const CLI_PLAY_NOT_FOUND = cliPlayError("canvas_not_found", "The canvas is not in the project's canvas list in Doan.");

const refuse = (response: PrototypeResponse): CliPlayDecision => ({ kind: "refuse", response });

// `ready`: the launch restore is applied and no project is being read (index.ts openLinksReady). The order is the
// CLI's retry rule: not_ready is retried, busy and canvas_not_found end the command.
export function cliPlayDecision({ ready, firstRun, entries, request, platform }: { ready: boolean; firstRun: boolean; entries: readonly FolderEntry[]; request: CliPlay; platform?: Platform }): CliPlayDecision {
  const listed = resolveOpenTarget({ root: request.root, canvas: request.path }, entries, platform);
  if (!ready) return refuse(cliPlayError("not_ready", "Doan is still starting. Try again shortly."));
  if (listed.kind === "loading") return refuse(cliPlayError("not_ready", "Doan is still reading this project. Try again shortly."));
  if (firstRun) return refuse(cliPlayError("busy", "Finish Doan's first run, then try again."));
  if (listed.kind === "unregistered-root") return refuse(cliPlayError("project_not_open", "The project is not open in Doan."));
  if (listed.kind === "canvas-not-listed") return refuse(CLI_PLAY_NOT_FOUND);
  // The registered spelling: a Windows drive letter may differ in case from the request's (sameRoot).
  const play = playTarget(listed.root, request.path, request.frame, request.mark, entries);
  return play === null ? refuse(CLI_PLAY_NOT_FOUND) : { kind: "play", ...play };
}

export interface CliPlayHost {
  // Quit has begun closing the windows, so nothing more can play.
  quitting(): boolean;
  // The launch restore is applied and no project is being read (index.ts openLinksReady).
  ready(): boolean;
  // First run or the existing-user buddy screen is open.
  firstRun(): boolean;
  entries(): readonly FolderEntry[];
  play(request: { target: PrototypeTarget; size: PrototypeSize }): CliPlayResult;
}

// The whole answer to a v6 request whose token and root passed. validateCliPlay also holds a frame ID to 200 UTF-16
// units, so an ID the board could not select is a bad request rather than a frame that never plays.
export function answerCliPlay(value: PrototypeRequest, host: CliPlayHost): PrototypeResponse {
  const request = validateCliPlay(value);
  if (request === null) return cliPlayError("bad_request", "The request is not an app-socket v6 request.");
  if (host.quitting()) return cliPlayError("busy", "Doan is quitting.");
  const decision = cliPlayDecision({ ready: host.ready(), firstRun: host.firstRun(), entries: host.entries(), request });
  if (decision.kind === "refuse") return decision.response;
  return host.play({ target: decision.target, size: decision.size }) === "refused" ? CLI_PLAY_NOT_FOUND : { v: 6, ok: true, played: true };
}
