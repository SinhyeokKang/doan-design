import type { OnboardingChange } from "../../formats/types";
import type { SourceRepository } from "./repository";

export interface SeparatePlan {
  path: string;
  doanFolder: string;
  remote: string | null;
  requiresSingleRemote?: true;
  newFolder: boolean;
  existingProject: boolean;
  changes: OnboardingChange[];
}
export type SeparatePreview = { repositories: SourceRepository[]; plan?: SeparatePlan; error?: string };

export function separateOutcomes(plan: SeparatePlan): string[] {
  return [
    ...(plan.changes.includes(".git/") ? ["Create this folder as a new Git repository"] : []),
    ...(plan.existingProject ? [] : ["Add canvases and settings for " + (plan.remote ?? "the repository you choose")]),
    `Link ${plan.path} to this folder on this Mac`,
  ];
}
