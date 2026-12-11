import type { Eligibility } from "../agentSetup/plan";
import { isInstalledLocation } from "../platform";
import type { UpdateEligibility } from "./types";

// `install` is agent setup's installEligibility. Its reason wins over a missing feed file: About already explains
// those copies in agent setup's notice, so the Version row only has to say noFeed for a build in Applications.
export function updateEligibility(input: { isPackaged: boolean; hasFeedConfig: boolean; install: Eligibility }): UpdateEligibility {
  if (!input.isPackaged) return { kind: "disabled", reason: "dev" };
  if (input.install !== "eligible") return { kind: "disabled", reason: input.install };
  if (!input.hasFeedConfig) return { kind: "disabled", reason: "noFeed" };
  return { kind: "enabled" };
}

// Windows' counterpart of agent setup's installEligibility for `install` above: a packaged copy counts only in the
// per-user NSIS install folder. Anywhere else reads as outside-applications, the copy that is not the installed one.
export function windowsInstallEligibility(input: { exePath: string; localAppData: string | undefined; isPackaged: boolean }): Eligibility {
  if (!input.isPackaged) return "dev";
  return isInstalledLocation(input.exePath, input.localAppData) ? "eligible" : "outside-applications";
}
