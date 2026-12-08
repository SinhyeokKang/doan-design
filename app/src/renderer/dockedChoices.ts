import type { AuthSnapshot } from "../main/agentAuth/ipc";
import type { Provider } from "../main/agentAuth/types";
import { readPermissionMode, type PermissionModeId } from "../main/conversation/permissionMode";
import type { ConversationSummary } from "../main/conversation/summary";
import type { HomeMemory } from "../restore/uiState";
import type { DockedMode } from "./dockedRules";
import { modelsKey, type DockedPick, type DockedSupport } from "./dockedSupport";
import {
  defaultEffort, defaultFast, defaultModel, defaultProvider, fixedPreference, modelOption, modelPickerView, type ModelsState, type NewConversationDefault,
} from "./homeComposer";
import { defaultPermission, permissionChoices, permissionPickerView } from "./permissionPicker";

export interface DockedChoiceInput {
  mode: DockedMode;
  root: string;
  pick: DockedPick;
  auth: AuthSnapshot | null | undefined;
  models: DockedSupport["models"];
  // The mode the conversation was started in here, before the list names it (DockedSupport.started).
  started: PermissionModeId | undefined;
  summary: ConversationSummary | undefined;
  prefs: HomeMemory | null | undefined;
  defaults: NewConversationDefault | null | undefined;
}

// The docked composer's agent, model, effort, Fast and permission mode, for the Overview and the canvas panel alike: a
// new conversation picks as Home does; an existing one keeps its provider and starts from its own stored choices.
export function dockedChoices({ mode, root, pick, auth, models, started, summary, prefs, defaults }: DockedChoiceInput) {
  const chosen: Provider | null = mode.kind === "new" ? pick.provider ?? defaultProvider(auth, prefs?.lastProvider, defaults ?? null) : mode.provider === "cursor" ? null : mode.provider;
  const fixed = mode.kind === "new" && chosen ? fixedPreference(defaults ?? null, chosen) : null;
  const lists: Partial<Record<Provider, ModelsState>> = Object.fromEntries((auth?.providers ?? []).map(status => [status.provider, models[modelsKey(root, status.provider, status.generation)]]));
  const listState = chosen ? lists[chosen] : undefined;
  const saved = mode.kind === "new" ? (chosen ? prefs?.models?.[chosen] : undefined) : summary?.model ? { model: summary.model, ...(summary.effort ? { effort: summary.effort } : {}) } : undefined;
  const model = chosen ? modelOption(listState, pick.model ?? null)?.id ?? defaultModel(listState, saved, fixed) : null;
  const option = modelOption(listState, model);
  // A stored Claude `default` is sent as itself until a model is picked: the row shown is only its current match.
  const keepDefault = mode.kind !== "new" && chosen === "claude" && saved?.model === "default" && pick.model === undefined && option?.default;
  const sendModel = keepDefault ? "default" : model;
  const effort = pick.effort !== undefined ? defaultEffort(option, pick.effort) : defaultEffort(option, saved?.model === sendModel ? saved.effort : undefined, fixed);
  // Fast, as effort: a new conversation's from its provider's Last used, an existing one's its own stored choice.
  const fast = pick.fast ?? (mode.kind === "new" ? defaultFast(prefs, chosen) : summary?.fast === true);
  const picker = modelPickerView(auth, lists, { provider: chosen, model, effort, fast });
  // The mode, as the model: a new conversation's from Home's rules, an existing one's its own stored mode.
  const stored = readPermissionMode(summary?.permissionMode);
  const choices = chosen ? permissionChoices(chosen, listState) : [];
  const permission = permissionPickerView(chosen, listState, mode.kind === "new"
    ? defaultPermission(choices, pick.permissionMode, chosen ? prefs?.permissions?.[chosen] : undefined, fixed)
    : defaultPermission(choices, pick.permissionMode ?? started ?? stored, undefined, null), mode.kind === "new" ? undefined : summary?.claudeRunMode);
  // The run mode for the composer's status line: undefined until the list names the conversation (DockedComposer).
  const runMode = mode.kind === "new" ? null : summary ? summary.claudeRunMode ?? null : undefined;
  const permissionMode = permission?.mode;
  // An existing conversation's send names the shown mode only once it is known: before the list names the
  // conversation, Default would overwrite the mode it was started in.
  const sentMode = mode.kind === "new" || summary || pick.permissionMode !== undefined ? permissionMode : undefined;
  // An existing conversation's stored mode is remembered only when it is picked here: a model pick alone must not
  // carry a mode (Full access included) the person chose for that conversation into new ones.
  const rememberedMode = mode.kind === "new" || pick.permissionMode !== undefined ? permissionMode : undefined;
  // Only a model picked here is marked: the shown one may be the provider's default (preferenceAfterPick).
  const modelPicked = { ...(pick.model !== undefined && pick.model === model ? { modelPicked: true as const } : {}), ...(pick.effort !== undefined ? { effortPicked: true as const } : {}) };
  return { chosen, model, sendModel, effort, picker, stored, permission, runMode, permissionMode, sentMode, rememberedMode, modelPicked };
}
