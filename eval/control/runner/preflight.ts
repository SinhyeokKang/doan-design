import type { Provider } from "../normalize.ts";
import { MODELS } from "./config.ts";

export interface PreflightFacts {
  seed: string;
  // folders.json as parsed; null when unreadable.
  folders: unknown;
  // Conversations of the seed; null when the list could not be read.
  conversations: number | null;
  // agent-auth/profiles/claude/settings.json as parsed; null when unreadable.
  claudeSettings: unknown;
  models: Partial<Record<Provider, string[] | { error: string }>>;
  agents: readonly Provider[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function preflightProblems(facts: PreflightFacts): string[] {
  const problems: string[] = [];
  const folders = facts.folders;
  if (!Array.isArray(folders) || folders.length !== 1 || folders[0] !== facts.seed)
    problems.push(`the eval profile's projects are ${JSON.stringify(folders)}, not exactly [${facts.seed}]: open the eval profile and remove the other projects, or rerun .scratch/control-eval/poc/prepare-profile.mjs`);
  if (facts.conversations === null) problems.push("could not list the seed's conversations");
  else if (facts.conversations !== 0) problems.push(`the seed has ${facts.conversations} conversations; a round starts from none (delete them in the eval profile)`);
  const settings = facts.claudeSettings;
  if (!isObj(settings) || settings.disableClaudeAiConnectors !== true)
    problems.push('the Claude profile settings.json lacks "disableClaudeAiConnectors": true, so account connectors would load into eval runs');
  if (isObj(settings) && isObj(settings.env) && Object.hasOwn(settings.env, "ENABLE_TOOL_SEARCH"))
    problems.push("the Claude profile settings.json sets env.ENABLE_TOOL_SEARCH; rounds measure Claude Code's default deferral");
  for (const agent of facts.agents) {
    const list = facts.models[agent];
    if (list === undefined || !Array.isArray(list)) problems.push(`${agent} models could not be listed (${list?.error ?? "no reply"}): sign in again in the eval profile`);
    else if (!list.includes(MODELS[agent])) problems.push(`${MODELS[agent]} is not in the ${agent} model list (${list.join(", ")})`);
  }
  return problems;
}
