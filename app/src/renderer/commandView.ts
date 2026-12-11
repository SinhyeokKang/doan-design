import type { Provider, StoredProvider } from "../main/agentAuth/types";
import type { BoundaryKind } from "../main/conversation/commandRecords";
import { COMMAND_ALIASES, commandName, messageCommand, passthroughCommands, passthroughName, replyAnswerTurnIds, UNSUPPORTED_COMMANDS } from "../main/conversation/providerCommands";
import type { ConversationEvent, SkillSummary } from "../main/conversation/types";
import { PROVIDER_NAMES } from "./agentAuthView";
import { composeRequest, type PresetRef } from "./homeComposer";
import { skillWords } from "./skillWords";

// A project skill wins over a command, an alias or a card of its name. passthrough: the ACP conversation's
// server-reported commands no live check confirmed, sent as written.
export interface CommandLists { skills: ReadonlySet<string>; commands: ReadonlySet<string>; aliases: ReadonlyMap<string, string>; unsupported: ReadonlySet<string>; passthrough: ReadonlySet<string> }
export function commandLists(provider: Provider, rows: readonly SkillSummary[], reported: readonly string[] = []): CommandLists {
  const skills = new Set(rows.filter(r => r.kind === "skill").map(r => r.name));
  const commands = new Set(rows.filter(r => r.kind === "command" && !skills.has(r.name)).map(r => r.name));
  const aliases = new Map(Object.entries(COMMAND_ALIASES[provider]).filter(([alias, name]) => commands.has(name) && !skills.has(alias)));
  const passthrough = new Set(passthroughCommands(provider, reported).filter(name => !skills.has(name) && !commands.has(name) && !aliases.has(name)));
  return { skills, commands, aliases, unsupported: new Set(UNSUPPORTED_COMMANDS[provider].filter(name => !skills.has(name) && !commands.has(name))), passthrough };
}

// A provider runs a command only at the start of the message. Cut as the skill highlight cuts a word, so the
// highlight and the send agree.
export type FirstWord =
  | { kind: "command"; name: string; args: string }
  | { kind: "passthrough"; name: string; args: string }
  | { kind: "unsupported"; name: string }
  | { kind: "skill"; name: string }
  | { kind: "text" };
export function classifyFirstWord(text: string, lists: CommandLists): FirstWord {
  const trimmed = text.trimStart();
  const names = new Set([...lists.skills, ...lists.commands, ...lists.aliases.keys(), ...lists.unsupported, ...lists.passthrough]);
  const run = skillWords(trimmed, names).find(r => r.start === 0);
  if (!run) return { kind: "text" };
  if (lists.skills.has(run.name)) return { kind: "skill", name: run.name };
  const name = lists.aliases.get(run.name) ?? run.name;
  if (lists.commands.has(name)) return { kind: "command", name, args: trimmed.slice(run.end).trim() };
  if (lists.passthrough.has(name)) return { kind: "passthrough", name, args: trimmed.slice(run.end).trim() };
  return { kind: "unsupported", name: run.name };
}

// A command goes out alone: a preset or skill line would push it past the first line, where the provider no longer
// reads it as a command, and a Codex command request has no place for attachments, which stay for the next message.
export type SendPlan =
  | { kind: "message"; text: string; sendsAttachments: true }
  | { kind: "command" | "passthrough"; name: string; text: string; sendsAttachments: false }
  | { kind: "unsupported"; name: string };
export function planSend(text: string, preset: PresetRef | null, skills: readonly string[], attachments: number, lists: CommandLists): SendPlan {
  const first = classifyFirstWord(text, lists);
  if (first.kind === "command" || first.kind === "passthrough") return { kind: first.kind, name: first.name, text: first.args ? `/${first.name} ${first.args}` : `/${first.name}`, sendsAttachments: false };
  if (first.kind === "unsupported") return first;
  return { kind: "message", text: composeRequest(text, preset, skills, attachments), sendsAttachments: true };
}

// null: the turn keeps the ordinary progress words.
export function commandRunningLabel(provider: Provider, name: string): string | null {
  if (name === "compact") return "Compacting…";
  if (provider === "claude" && name === "clear") return "Clearing context…";
  if (provider === "codex" && name === "review") return "Reviewing…";
  return null;
}

export type CommandCardTarget = "modelPicker" | "permissionPicker" | "agentsSettings";
export interface CommandCard { title: string; body: string; action: { label: string; target: CommandCardTarget } | null }
// Where Doan has the same feature, the card points to it; otherwise to the provider's terminal.
export function commandCard(provider: Provider, name: string): CommandCard {
  const title = `/${name} doesn’t run in Doan`;
  if (name === "model") return { title, body: "Choose the model from the model picker.", action: { label: "Open model picker", target: "modelPicker" } };
  if (name === "permissions") return { title, body: "Choose permissions from the permission picker.", action: { label: "Open permission picker", target: "permissionPicker" } };
  // Sent, Antigravity's /logout erases Doan's own sign-in; every provider's sign-in and sign-out live in Settings > Agents.
  if (name === "logout") return { title, body: "Sign out from Settings > Agents.", action: { label: "Open Agents settings", target: "agentsSettings" } };
  if (name === "login") return { title, body: "Sign in from Settings > Agents.", action: { label: "Open Agents settings", target: "agentsSettings" } };
  // Antigravity's picker has no Plan mode, and its /plan waits for an approval Doan does not show.
  if (provider === "antigravity" && name === "plan") return { title, body: "Doan can’t show Antigravity’s plan approval yet. Ask for a plan in a message instead.", action: null };
  return { title, body: `Run it in ${PROVIDER_NAMES[provider]} in a terminal.`, action: null };
}

// review/start takes no permission mode, so the review would run in the mode the thread was last told on a turn, not
// the picker's.
export const STALE_MODE_CARD: CommandCard = { title: "/review can’t use the new permission mode yet", body: "Send a message first so Codex picks up the permission mode, then run /review again.", action: null };

// A continuation's label names the provider whose new sign-in took the conversation over.
export function boundaryLabel(kind: BoundaryKind, provider?: Provider): string {
  if (kind === "continued" || kind === "continuedEmpty") {
    const sign = `New ${provider ? PROVIDER_NAMES[provider] : "agent"} sign-in`;
    return kind === "continued" ? `${sign} — the agent got an excerpt of the messages above` : sign;
  }
  return kind === "compacted" ? "Context compacted — the agent keeps a summary of messages above" : "Context cleared — the agent won’t see messages above";
}

// The preset chip stays in the draft but leaves the row, and comes back once the command word is gone.
export const PRESET_NOTICE = "Presets don’t apply to commands";

// usageStale: the last boundary is a clear or a continuation and no later turn reported a context value, so the ring
// shows none until a turn measures the new session. continued: the continuation boundaries, apart from the command ones
// since a continued turn may also be a command with its own boundary.
export interface ThreadCommands { provider: Provider; turns: ReadonlyMap<string, string>; boundaries: ReadonlyMap<string, BoundaryKind>; continued: ReadonlyMap<string, BoundaryKind>; usageStale: boolean }
export function threadCommands(provider: Provider, events: readonly ConversationEvent[], boundaries: ReadonlyMap<string, BoundaryKind>, continued: ReadonlyMap<string, BoundaryKind> = NO_CONTINUED): ThreadCommands {
  const turns = new Map<string, string>(), order: string[] = [], opened = new Set<string>(), measured = new Set<string>(), replies = replyAnswerTurnIds(events);
  for (const event of events) {
    // A message steered into a turn later is not the turn's command.
    if (event.type === "user.message" && !opened.has(event.turnId)) {
      opened.add(event.turnId); order.push(event.turnId);
      const name = replies.has(event.turnId) ? null : messageCommand(provider, event);
      if (name) turns.set(event.turnId, name);
    }
    if (event.type === "context.usage") measured.add(event.turnId);
  }
  // A clear's new session starts with the turn after it; a continuation's with its own turn.
  const last = (match: (turnId: string) => boolean) => order.reduce((found, turnId, n) => match(turnId) ? n : found, -1);
  const cleared = last(turnId => boundaries.get(turnId) === "cleared"), continuedAt = last(turnId => continued.has(turnId));
  const from = Math.max(cleared === -1 ? -1 : cleared + 1, continuedAt);
  return { provider, turns, boundaries, continued, usageStale: from !== -1 && !order.slice(from).some(turnId => measured.has(turnId)) };
}
const NO_CONTINUED: ReadonlyMap<string, BoundaryKind> = new Map();

// null: the turn keeps the ordinary progress words.
export function commandTurnLabel(provider: Provider, commands: ThreadCommands, turnId: string): string | null {
  const name = commands.turns.get(turnId);
  return name ? commandRunningLabel(provider, name) : null;
}

// main leaves a conversation started by a command untitled until such a message.
export function firstTitleMessage(provider: StoredProvider, events: readonly ConversationEvent[]): Extract<ConversationEvent, { type: "user.message" }> | undefined {
  const replies = replyAnswerTurnIds(events);
  return events.find((event): event is Extract<ConversationEvent, { type: "user.message" }> =>
    event.type === "user.message" && (provider === "cursor" || replies.has(event.turnId) || messageCommand(provider, event) === null));
}

export function queuedCommand(provider: Provider, text: string, passthrough: readonly string[]): boolean {
  return commandName(provider, text) !== null || passthroughName(text, passthrough) !== null;
}
