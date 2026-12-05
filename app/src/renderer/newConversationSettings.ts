import type { ControlDefaultChange } from "../main/controlOperations";
import type { PreferencesSnapshot, NewConversationPreference } from "../main/preferences";
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { modelPickerView, selectableProvider } from "./homeComposer";
import type { Provider } from "../main/agentAuth/types";
import type { EffortView, ModelsState } from "./homeComposer";

// Nothing fixed reads "Default" and, when known, the value it stands for, so it never reads as a fixed choice.

// A model id can be any string, an ACP agent's "default" included, so the top row's value and the model rows' values
// live apart (by kind) and never collide.
export type SettingsModelRow =
  | { kind: "unset"; value: string; label: "Default"; description: string | null; selected: boolean }
  | { kind: "model"; value: string; id: string; label: string; selected: boolean; older?: true };
// pinned: null when nothing is fixed.
export interface SettingsModelMenu { label: string; pinned: string | null; value: string; rows: SettingsModelRow[] }

const UNSET_VALUE = "unset";
const modelValue = (id: string) => `model:${id}`;

// Claude Code's own default row sends "default", which follows the account's default just as nothing fixed does, so
// the Settings menu leaves it out and a saved "default" reads as nothing fixed.
function sameAsUnset(provider: Provider, id: string): boolean {
  return provider === "claude" && id === "default";
}

export function settingsModelMenu(provider: Provider, state: ModelsState, model: string | undefined): SettingsModelMenu {
  const list = state !== undefined && state !== "loading" && "models" in state ? state.models : [];
  const fixed = model !== undefined && !sameAsUnset(provider, model) ? list.find(item => item.id === model) ?? null : null;
  const standing = list.find(item => item.default) ?? null;
  return {
    label: fixed ? fixed.label : standing ? `Default · ${standing.label}` : "Default",
    pinned: fixed?.id ?? null,
    value: fixed ? modelValue(fixed.id) : UNSET_VALUE,
    rows: [
      { kind: "unset", value: UNSET_VALUE, label: "Default", description: standing?.label ?? null, selected: !fixed },
      ...list.filter(item => !sameAsUnset(provider, item.id)).map((item): SettingsModelRow => ({ kind: "model", value: modelValue(item.id), id: item.id, label: item.label, selected: item.id === fixed?.id, ...(item.older ? { older: true as const } : {}) })),
    ],
  };
}

// null unfixes (the top row, or a value no row carries).
export function settingsModelPick(menu: SettingsModelMenu, value: string): string | null {
  const row = menu.rows.find(item => item.value === value);
  return row?.kind === "model" ? row.id : null;
}

// A placeholder label ("Effort") means the level is unknown.
export function settingsEffortLabel(effort: EffortView): string {
  if (!effort.unset.selected) return effort.label;
  return effort.placeholder ? "Default" : `Default · ${effort.label}`;
}

// Kept apart by kind as the Model menu's are: a level a provider names "default" is a level of its own, never the
// Default row that stores no effort.
export type SettingsEffortRow =
  | { kind: "unset"; value: string; label: "Default"; selected: boolean }
  | { kind: "level"; value: string; id: string; label: string; selected: boolean };
export interface SettingsEffortMenu { value: string; rows: SettingsEffortRow[] }
const levelValue = (id: string) => `effort:${id}`;

export function settingsEffortMenu(effort: EffortView): SettingsEffortMenu {
  const chosen = effort.options.find(item => item.selected) ?? null;
  return {
    value: chosen ? levelValue(chosen.id) : UNSET_VALUE,
    rows: [
      { kind: "unset", value: UNSET_VALUE, label: "Default", selected: !chosen },
      ...effort.options.map((item): SettingsEffortRow => ({ kind: "level", value: levelValue(item.id), id: item.id, label: item.label, selected: item.selected })),
    ],
  };
}

// null stores none (the Default row, or a value no row carries).
export function settingsEffortPick(menu: SettingsEffortMenu, value: string): string | null {
  const row = menu.rows.find(item => item.value === value);
  return row?.kind === "level" ? row.id : null;
}


// Validates a fixed preference snapshot against the same public account and model choices shown in Settings.
export function controlDefaultChoice(context: { auth: AuthSnapshot | null | undefined; preferences: PreferencesSnapshot | null; project: { root: string; name: string } | null; list: ModelsState }, expected: string | undefined, change: Exclude<ControlDefaultChange, { kind: "inspect" }>): NewConversationPreference | null | undefined {
  const pref = context.preferences?.preferences.newConversation ?? null;
  if (!context.preferences || context.preferences.notice === "newer" || JSON.stringify(pref) !== expected) return undefined;
  if (change.kind === "provider") {
    if (change.value === null) return null;
    const status = context.auth?.providers.find(item => item.provider === change.value);
    if (!status?.account || !selectableProvider(status) || status.generation !== change.generation) return undefined;
    return { provider: change.value, ...(pref?.provider === change.value && pref.permissionMode ? { permissionMode: pref.permissionMode } : {}) };
  }
  const provider = pref?.provider, status = context.auth?.providers.find(item => item.provider === provider);
  if (!provider || !status || !selectableProvider(status) || !context.project || !context.list || context.list === "loading" || !("models" in context.list)) return undefined;
  const keepMode = pref.permissionMode ? { permissionMode: pref.permissionMode } : {}, menu = settingsModelMenu(provider, context.list, pref.model);
  if (change.kind === "model") {
    if (change.value !== null && !menu.rows.some(row => row.kind === "model" && row.id === change.value)) return undefined;
    return { provider, ...(change.value === null ? {} : { model: change.value }), ...keepMode };
  }
  const model = menu.pinned ?? context.list.models.find(item => item.default)?.id;
  const effort = model ? modelPickerView(context.auth, { [provider]: context.list }, { provider, model, effort: pref.effort ?? null }).effort : null;
  if (!effort || (change.value !== null && !effort.options.some(option => option.id === change.value))) return undefined;
  return { provider, ...(menu.pinned ? { model: menu.pinned } : {}), ...(change.value === null ? {} : { effort: change.value }), ...keepMode };
}
