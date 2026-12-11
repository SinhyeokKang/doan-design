import { PLATFORM, runsFenced, type Platform } from "../platform";

export interface OuterFence { userData: string; exec?: string }

// What index.ts injects into every fenced run site: the userData fence on macOS, none on Windows (platform.ts runsFenced).
export function outerFence(userData: string, platform: Platform = PLATFORM): OuterFence | undefined {
  return runsFenced(platform) ? { userData } : undefined;
}

// The conversation prepare's fence (createAccountPrepare): the same decision, with the app socket a Codex profile allows.
export function conversationFence(userData: string, socket: () => string | undefined, platform: Platform = PLATFORM): { userData: string; socket: () => string | undefined } | undefined {
  return runsFenced(platform) ? { userData, socket } : undefined;
}

// A run the fence covers with no fence injected: on a fenced platform it is refused before anything starts, so a lost
// injection never runs an agent unfenced on macOS. Only the Windows decision runs it without one.
export function fenceMissing(fence: unknown, platform: Platform = PLATFORM): boolean {
  return fence === undefined && runsFenced(platform);
}
