import type { OnboardingChange } from "../../formats/types";
import type { SourceCandidates } from "./repository";
// The plan's lines are drawn by first run's Project step, in the renderer: the window's name for the computer.
import { DEVICE } from "../../renderer/windowPlatform";

export interface SeparatePlan {
  path: string;
  doanFolder: string;
  remote: string | null;
  requiresSingleRemote?: true;
  newFolder: boolean;
  existingProject: boolean;
  changes: OnboardingChange[];
}
export type SeparatePreview = SourceCandidates & { plan?: SeparatePlan; error?: string };

export function separateOutcomes(plan: SeparatePlan): string[] {
  return [
    ...(plan.changes.includes(".git/") ? ["Create this folder as a new Git repository"] : []),
    ...(plan.existingProject ? [] : ["Add canvases and settings for " + (plan.remote ?? "the repository you choose")]),
    `Link ${plan.path} to this folder on this ${DEVICE}`,
  ];
}
