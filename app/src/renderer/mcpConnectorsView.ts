import type { AuthSnapshot } from "../main/agentAuth/ipc";
import type { AuthStatusDto } from "../main/agentAuth/types";
import type { McpAddReply, McpFailure, McpRowDto, McpServerDto, McpSnapshot } from "../main/mcpConnectors/service";
import type { ConnectorAction, ConnectorStatus } from "../main/mcpConnectors/state";
import { MCP_PROVIDERS, PRESETS, type McpProvider } from "../main/mcpConnectors/presets";
import type { PreferencesNotice, PreferencesSnapshot } from "../main/preferences";
import { PROVIDER_NAMES, type Button, type Notice } from "./agentAuthView";
import { windowPlatform } from "./windowPlatform";

// States come from main (service.ts, state.ts connectorState), never re-judged here; this only words them.

export type McpCommand = "connect" | "disconnect" | "cancel" | "openLink" | "check" | "remove";
// The button stays focusable so the reason can be read.
export type McpButton = Button<McpCommand> & { tooltip?: string };
export interface McpRowView {
  provider: McpProvider; name: string; label: string;
  // Presets show no url.
  url: string | null; logo: string | null;
  group: string; status: string;
  button: McpButton | null; helper: string | null; notice: Notice<McpCommand> | null;
  // removeDisabled: an agent connects it.
  menu: { label: string; disabled: boolean; removeDisabled: boolean } | null;
}
export interface McpSectionView { provider: McpProvider; title: string; header: { reason: string; action: Button<"openAgents"> } | null; rows: McpRowView[] }
export interface McpPageView { notice: Notice<never> | null; addDisabled: boolean; sections: McpSectionView[] }

export type AntigravityMcpConfigState = "ok" | "missing" | "empty" | "invalid";
export type AntigravityMcpTransport = "http";
export interface AntigravityMcpServerInfo { name: string; transport: AntigravityMcpTransport; target: string }
export interface AntigravityMcpSnapshot { enabled: boolean; configState: AntigravityMcpConfigState | null; servers: AntigravityMcpServerInfo[]; configPath: string }

interface AntigravityMcpSectionView {
  enabled: boolean;
  disabled: boolean;
  header: McpSectionView["header"];
  preferencesNotice: PreferencesNotice;
  state: "off" | "ready" | Exclude<AntigravityMcpConfigState, "ok"> | null;
  configPath: string;
  configMessage: string | null;
  servers: (AntigravityMcpServerInfo & { logo: string | null })[];
  saveError: { body: string; retryValue: boolean; action: Button<"retry"> } | null;
}

// Sources are in public/mcp-logos/README.md. Relative, as the provider marks.
const LOGOS: Record<string, string> = { "doan-notion": "mcp-logos/notion.png", "doan-atlassian": "mcp-logos/atlassian.svg", "doan-figma": "mcp-logos/figma.svg" };
const PRESET_LOGOS = new Map(PRESETS.map(preset => [new URL(preset.url).hostname, LOGOS[preset.name]]));
const STATUS: Record<ConnectorStatus, string> = {
  checking: "Checking", not_connected: "Not connected", connecting: "Connecting", connected: "Connected",
  disconnecting: "Disconnecting", removing: "Removing", reconnect_needed: "Reconnect needed", check_failed: "Couldn’t check",
};
// Said the same way as the Agents sign-in row (agentAuthView).
export const OPEN_FAILED_TEXT = "Couldn’t open your browser. Try again.";
export const BLOCKED_LINE = "Doan is still disconnecting the previous account. Try again later.";
// URL servers are one list for every agent, so what happens to one is said for all of them.
const EVERY_AGENT = "Doan’s agents";
export const MCP_HIDDEN_ANNOUNCEMENT = "MCP Connectors is available while Claude Code, Codex, Grok Build or Antigravity is signed in.";

// null: agent-auth not read yet. An unreadable account store (null) has nobody signed in.
export function mcpAvailable(auth: AuthSnapshot | null | undefined): boolean | null {
  if (auth === undefined) return null;
  return (auth?.providers ?? []).some(status => status.account !== null &&
    (status.provider === "antigravity" || MCP_PROVIDERS.some(provider => provider === status.provider)));
}

function button(command: McpCommand, label: string, variant: Button["variant"], ariaLabel: string, disabled = false): McpButton {
  return { command, label, variant, disabled, ariaLabel };
}
const alert = (body: string, actions: McpButton[]): Notice<McpCommand> => ({ role: "alert", spinner: false, body, actions });

// The row's Remove failure, also said inside the Remove alert while that is open.
export const removeFailedText = (label: string) => `Couldn’t remove ${label} from Doan’s agents. Try again.`;

export function mcpFailureText(failure: McpFailure, provider: McpProvider, label: string): string {
  const agent = PROVIDER_NAMES[provider];
  switch (failure) {
    case "busy": return `${agent} is busy signing in or out. Try again in a moment.`;
    case "not_ready": return `${agent} can’t run right now. Check it in Agents, then try again.`;
    case "pending_logout": return BLOCKED_LINE;
    case "no_link": return provider === "grok" ? `${agent} didn’t give a sign-in link. Try again.`
      : `${agent} didn’t send a sign-in link. If a browser is set in ${agent}’s settings, remove it, then try again.`;
    case "approval_timeout": return `${agent} stopped waiting for ${label} to allow access. Try again, and allow access in the browser tab that opens.`;
    case "storage_failed": return provider === "grok" || windowPlatform() === "win32" ? "Couldn’t save this connection securely. Try again."
      : `Couldn’t save this connection securely. Allow ${agent} to use your Keychain, then try again.`;
    case "disconnect_failed": return `Couldn’t disconnect ${label} from ${agent}. Try again.`;
    case "failed": return `${agent} couldn’t connect to ${label}. Check your connection and try again.`;
  }
}

function sectionHeader(status: AuthStatusDto): McpSectionView["header"] {
  if (status.readiness.ready || (status.provider !== "antigravity" && status.readiness.cause === "busy")) return null;
  const agent = PROVIDER_NAMES[status.provider], cause = status.readiness.cause;
  const antigravity = status.provider === "antigravity";
  const purpose = antigravity ? "reuse its MCP servers" : "connect or disconnect its servers";
  let reason = `${agent} can’t run right now. Check it in Agents to ${purpose}.`;
  if (cause === "reauth_required" && (antigravity || status.phase === "reauthRequired")) {
    reason = `${agent}’s sign-in expired. Sign in again to ${purpose}.`;
  } else if (cause === "version_unsupported" || cause === "version_incompatible") {
    reason = `${agent} needs an update. Update it to ${purpose}.`;
  } else if (cause === "unverified") {
    reason = `Doan hasn’t checked ${agent}’s connection yet. Check it in Agents to ${purpose}.`;
  }
  return { reason, action: { command: "openAgents", label: "Open Agents settings", variant: "prominent", disabled: false, ariaLabel: `Open Agents settings for ${agent}` } };
}

export function antigravityMcpLogo({ target }: Pick<AntigravityMcpServerInfo, "transport" | "target">): string | null {
  const url = URL.parse(target);
  if (url?.protocol !== "https:" && url?.protocol !== "http:") return null;
  return PRESET_LOGOS.get(url.hostname) ?? null;
}

export function antigravityMcpSectionView(snapshot: AntigravityMcpSnapshot | null | undefined, status: AuthStatusDto | undefined,
  preferences: PreferencesSnapshot | null | undefined, failedValue: boolean | null = null): AntigravityMcpSectionView | null {
  if (status?.provider !== "antigravity" || status.account === null) return null;
  const header = sectionHeader(status);
  const enabled = snapshot?.enabled ?? preferences?.preferences.antigravityReuseMcp ?? false;
  const disabled = !preferences || preferences.notice === "newer" || !status.readiness.ready;
  const configPath = snapshot?.configPath ?? "~/.gemini/config/mcp_config.json";
  const configState = snapshot?.configState ?? null;
  const savedServers = snapshot?.servers ?? [];
  let state: AntigravityMcpSectionView["state"] = "off";
  if (enabled) {
    if (configState === "ok") state = savedServers.length > 0 ? "ready" : "empty";
    else state = configState;
  }
  let configMessage: string | null = null;
  if (state === "missing") configMessage = `No Antigravity MCP config found at ${configPath}. Add servers in Antigravity.`;
  if (state === "empty") configMessage = `No enabled URL servers in ${configPath}. Add one in Antigravity.`;
  if (state === "invalid") configMessage = `Couldn’t read ${configPath}. Fix the file in Antigravity and reopen this page.`;
  const servers = state === "ready" ? savedServers.map(server => ({ ...server, logo: antigravityMcpLogo(server) })) : [];
  const saveError: AntigravityMcpSectionView["saveError"] = failedValue === null ? null : {
    body: "Couldn’t save your setting. Try again.", retryValue: failedValue,
    action: { command: "retry", label: "Retry", variant: "subtle", disabled, ariaLabel: "Retry saving Antigravity MCP reuse" },
  };
  return { enabled, disabled, header, preferencesNotice: preferences?.notice ?? null, state, configPath, configMessage, servers, saveError };
}

function busyReason(rows: readonly McpRowDto[], labels: ReadonlyMap<string, string>): string {
  const running = rows.find(row => row.view.status === "connecting" || row.view.status === "disconnecting" || row.view.status === "removing");
  const label = running ? labels.get(running.name) ?? running.name : "other";
  if (running?.view.status === "disconnecting") return `Wait until ${label} is disconnected.`;
  if (running?.view.status === "removing") return `Wait until ${label} is removed.`;
  return `Finish or cancel the ${label} connection first.`;
}

// openFailed: the browser did not open.
function rowView(provider: McpProvider, server: McpServerDto, row: McpRowDto, busy: string, remembered: ConnectorAction | null, openFailed: boolean): McpRowView {
  const agent = PROVIDER_NAMES[provider], label = server.label, of = `${label} for ${agent}`, { view } = row;
  const off = view.disabled !== null;
  const settled = (action: ConnectorAction | null, disabled: boolean): McpButton | null => {
    if (action === "connect") return button("connect", "Connect", "prominent", `Connect ${of}`, disabled);
    if (action === "reconnect") return button("connect", "Reconnect", "prominent", `Reconnect ${of}`, disabled);
    if (action === "disconnect") return button("disconnect", "Disconnect", "subtle", `Disconnect ${of}`, disabled);
    return null;
  };
  let rowButton: McpButton | null = null, notice: Notice<McpCommand> | null = null, helper: string | null = null;
  switch (view.status) {
    case "checking": rowButton = settled("connect", true); break;
    case "disconnecting": rowButton = settled("disconnect", true); break;
    case "removing": rowButton = settled(remembered ?? "connect", true); break;
    case "connecting": {
      const cancel = button("cancel", "Cancel", "subtle", `Cancel connecting ${of}`);
      // The Agents sign-in row's alert for the same failure; Open browser keeps Open again's command.
      if (provider !== "codex" && openFailed) { notice = alert(OPEN_FAILED_TEXT, [cancel, button("openLink", "Open browser", "prominent", `Open browser to connect ${of}`, !row.link)]); break; }
      notice = provider !== "codex"
        ? { role: "status", spinner: true, title: `Finish connecting to ${label}`, body: `Allow access to ${label} in your browser, then return here.`, actions: [cancel, button("openLink", "Open again", "subtle", `Open ${label}’s sign-in again for ${agent}`, !row.link)] }
        // Codex opens the default browser itself; Doan has no link to open again.
        : { role: "status", spinner: true, title: `Finish connecting to ${label}`, body: `Codex opened your default browser. Allow access to ${label} there, then return here.`, actions: [cancel] };
      break;
    }
    case "check_failed":
      if (view.action === "retry") notice = alert("The status check failed or took too long. Try again.", [button("check", "Retry", "prominent", `Retry checking ${of}`, off)]);
      else rowButton = settled(view.action, off);
      break;
    default: rowButton = settled(view.action, off);
  }
  if (view.status === "reconnect_needed" && !view.blocked) helper = `${agent} was connected to ${label} before, and that access has ended. Reconnect to use it again.`;
  if (view.blocked) helper = BLOCKED_LINE;
  // While a Remove runs, an earlier failure's alert stays with its Retry disabled. A running attempt's own actions win
  // over the Remove failure, which shows again once it ends.
  if (server.removeFailed && view.status !== "removing" && view.status !== "connecting") notice = alert(removeFailedText(label), [button("remove", "Retry", "prominent", `Retry removing ${label} from ${EVERY_AGENT}`)]);
  // A failed attempt keeps the row it returned to and puts the reason and Retry in place of the row's button.
  else if (row.failure) {
    rowButton = null;
    const retry = row.failure === "disconnect_failed" ? "disconnect" : "connect";
    notice = alert(mcpFailureText(row.failure, provider, label), [button(retry, "Retry", "prominent", `Retry ${of}`, off || view.status === "removing")]);
  }
  if (rowButton && view.disabled === "busy") rowButton = { ...rowButton, tooltip: busy };
  return {
    provider, name: server.name, label, url: server.preset ? null : server.url, logo: LOGOS[server.name] ?? null, group: of,
    status: STATUS[view.status], button: rowButton, helper, notice,
    menu: server.preset ? null : { label: `${label} menu for ${agent}`, disabled: view.status === "removing", removeDisabled: !server.removable },
  };
}

// remembered: the action a row offered before it started Removing, kept disabled meanwhile. openFailed is drawn only
// while the row is connecting.
export function mcpPageView(snapshot: McpSnapshot | null, auth: AuthSnapshot | null | undefined, remembered: (provider: McpProvider, name: string) => ConnectorAction | null = () => null,
  openFailed: (provider: McpProvider, name: string) => boolean = () => false): McpPageView {
  if (!snapshot) return { notice: null, addDisabled: true, sections: [] };
  const labels = new Map(snapshot.servers.map(server => [server.name, server.label]));
  const sections = MCP_PROVIDERS.flatMap(provider => {
    const status = auth?.providers.find(item => item.provider === provider);
    const dto = snapshot.providers.find(item => item.provider === provider);
    if (!status || status.account === null || !dto) return [];
    const busy = busyReason(dto.rows, labels);
    const rows = snapshot.servers.flatMap(server => {
      const row = dto.rows.find(item => item.name === server.name);
      return row ? [rowView(provider, server, row, busy, remembered(provider, server.name), openFailed(provider, server.name))] : [];
    });
    return [{ provider, title: PROVIDER_NAMES[provider], header: sectionHeader(status), rows }];
  });
  // An unreadable file is not read as empty, and a newer one is never written.
  const notice: Notice<never> | null = snapshot.file === "broken"
    ? { role: "alert", spinner: false, body: "Doan couldn’t read its saved servers, so you can’t add or remove servers by URL.", actions: [] }
    : snapshot.file === "newer" ? { role: "status", spinner: false, title: "These servers were saved by a newer version of Doan", body: "You can’t add or remove servers by URL here. Update Doan to change them.", actions: [] } : null;
  return { notice, addDisabled: snapshot.file !== "ok", sections };
}

export function addError(reply: McpAddReply): string | null {
  if (reply.ok) return null;
  switch (reply.reason) {
    case "duplicate": return `Already added as ${reply.name ?? "another server"}.`;
    case "empty": return "Enter the server’s URL.";
    case "too_long": return "This URL is too long.";
    case "not_https": return "Enter a URL that starts with https://.";
    case "credentials": return "Remove the user name and password from the URL.";
    case "fragment": return "Remove the part after # from the URL.";
    case "file_unreadable": return "Doan couldn’t read its saved servers, so it can’t add this one.";
    case "write_failed": return "Couldn’t save this server. Try again.";
    default: return "Enter a valid URL, such as https://mcp.example.com/mcp.";
  }
}

// The next item in the section, else the previous one.
export function removeFocus(names: readonly string[], removed: string): string | null {
  const at = names.indexOf(removed);
  if (at === -1) return null;
  return names[at + 1] ?? names[at - 1] ?? null;
}

// A status settling from Checking is not a change; a success is told by its generation, not by a missing failure, so
// a cancel says nothing.
export type McpChange =
  | { kind: "connected" | "disconnected" | "failed" | "disconnectFailed" | "reconnectNeeded" | "checkFailed" | "succeeded"; provider: McpProvider; name: string; label: string }
  | { kind: "added" | "removed" | "removeFailed"; name: string; label: string };

export function mcpChanges(prev: McpSnapshot | null, next: McpSnapshot): McpChange[] {
  if (!prev) return [];
  const changes: McpChange[] = [];
  const label = (name: string) => next.servers.find(server => server.name === name)?.label ?? prev.servers.find(server => server.name === name)?.label ?? name;
  for (const dto of next.providers) {
    const { provider } = dto, before = prev.providers.find(item => item.provider === provider);
    if (!before) continue;
    const succeeded = dto.generation > before.generation ? dto.lastChanged : null;
    if (succeeded) changes.push({ kind: "succeeded", provider, name: succeeded, label: label(succeeded) });
    for (const row of dto.rows) {
      const old = before.rows.find(item => item.name === row.name);
      if (!old) continue;
      const was = old.view.status, now = row.view.status, change = (kind: Exclude<McpChange["kind"], "added" | "removed" | "removeFailed">) => changes.push({ kind, provider, name: row.name, label: label(row.name) });
      if (row.failure && row.failure !== old.failure) change(row.failure === "disconnect_failed" ? "disconnectFailed" : "failed");
      else if (succeeded === row.name && was === "connecting") change("connected");
      else if (succeeded === row.name && was === "disconnecting") change("disconnected");
      // An attempt that ended without a success was cancelled or failed (told by its failure); a first Checking result is
      // not read.
      else if (was === "checking" || was === now || ["connecting", "disconnecting", "removing"].includes(was)) continue;
      else if (now === "connected") change("connected");
      else if (now === "not_connected" && was === "connected") change("disconnected");
      else if (now === "reconnect_needed") change("reconnectNeeded");
      else if (now === "check_failed") change("checkFailed");
    }
  }
  for (const server of next.servers) {
    const old = prev.servers.find(item => item.name === server.name);
    if (!old) changes.push({ kind: "added", name: server.name, label: server.label });
    else if (server.removeFailed && !old.removeFailed) changes.push({ kind: "removeFailed", name: server.name, label: server.label });
  }
  // A newer file hides URL servers; they are not removed.
  if (next.file !== "newer") for (const server of prev.servers) if (!next.servers.some(item => item.name === server.name)) changes.push({ kind: "removed", name: server.name, label: server.label });
  return changes;
}

export function mcpChangeText(change: McpChange): string | null {
  const agent = "provider" in change ? PROVIDER_NAMES[change.provider] : "";
  switch (change.kind) {
    case "connected": return `${change.label} connected for ${agent}`;
    case "disconnected": return `${change.label} disconnected for ${agent}`;
    case "failed": return `${agent} couldn’t connect to ${change.label}`;
    case "disconnectFailed": return `Couldn’t disconnect ${change.label} from ${agent}`;
    case "reconnectNeeded": return `${change.label} needs reconnecting for ${agent}`;
    case "checkFailed": return `Couldn’t check ${change.label} for ${agent}`;
    case "added": return `${change.label} added for ${EVERY_AGENT}`;
    case "removed": return `${change.label} removed from ${EVERY_AGENT}`;
    case "removeFailed": return `Couldn’t remove ${change.label} from ${EVERY_AGENT}`;
    case "succeeded": return null;
  }
}

export function runningNoticeText(provider: McpProvider | "antigravity"): string {
  return `Applies from ${PROVIDER_NAMES[provider]}’s next turn. The running turn keeps its current tools.`;
}
