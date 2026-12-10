import { useEffect, useRef, useState, type ReactNode } from "react";
import { useActivationFocus } from "./activationFocus";
import { SettingsAbout } from "./SettingsAbout";
import { SettingsAgents, type SettingsAgentsProps } from "./SettingsAgents";
import { SettingsMcpConnectors, type SettingsMcpConnectorsProps } from "./SettingsMcpConnectors";
import { SettingsNotifications } from "./SettingsNotifications";
import { SettingsGeneral, type BuddyControlRequest } from "./SettingsGeneral";
import type { BuddySelection } from "./buddySelection";
import { SETTINGS_SECTIONS, type settingsArrival, type SettingsSection } from "./settingsSections";
import { DEVICE, windowPlatform } from "./windowPlatform";

// What App asks the page to focus on arrival; seq makes a repeated arrival (⌘, again) distinct.
export interface SettingsArrival { focus: ReturnType<typeof settingsArrival>["focus"]; seq: number }

const OS = windowPlatform() === "win32" ? "Windows" : "macOS";
const LEADS: Record<SettingsSection, string> = {
  general: `Choices that apply across Doan on this ${DEVICE}.`,
  agents: "Doan signs in to each agent with its own connection, separate from your terminal. One account per agent. Agents you run in a terminal use Doan without any setup.",
  mcp: "MCP servers that Claude Code, Codex and Grok Build can use in Doan conversations, connected separately from your terminal. Claude Code also uses the servers connected to your claude.ai account. Antigravity can optionally reuse the MCP servers configured in your Antigravity app. GitHub Copilot can’t use MCP servers yet.",
  notifications: `${OS} notifications for when an agent needs you while you work in another app.`,
  about: `Versions on this ${DEVICE}, for checking an update or reporting a problem.`,
};

// Home's white panel scrolls a 48rem column of the category's title, lead and sections. App owns navigation, the lock and the
// queue; a category only reports whether it holds a confirmation or a write.
export function SettingsPage({ header, sidebar, section, arrival, onState, agents, buddy, mcp, announcement, buddyControl }: {
  header: ReactNode; sidebar: ReactNode; section: SettingsSection; arrival: SettingsArrival | null;
  onState(report: { locked: boolean }): void;
  // Notifications saves the same preferences snapshot as Agents' New conversations.
  agents: Omit<SettingsAgentsProps, "arrival" | "onLock">;
  // General's Buddy group: App's buddy selection, shared with first run and Home.
  buddy: BuddySelection;
  buddyControl?: BuddyControlRequest;
  mcp?: Pick<SettingsMcpConnectorsProps, "watch" | "openAgents" | "setAntigravityReuse" | "antigravityTurnDeferred" | "control">;
  // Read once by the page: MCP Connectors turning into Agents while shown.
  announcement?: string | undefined;
}) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  // The header's actions slot (Copy details): the category that owns the action renders it there.
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const [mcpAnnouncement, setMcpAnnouncement] = useState("");
  useEffect(() => { if (section !== "mcp") setMcpAnnouncement(""); }, [section]);
  const onLock = (locked: boolean) => onState({ locked });
  // Arrival and ⌘, on the page focus the title; a category picked in the sidebar brings no arrival, so focus stays on
  // its row. A frame later, after the menu or picker that led here has returned its own focus. Main shows a hidden
  // window before the arrival, so the focus is made again on activation.
  const arrived = useRef(0);
  const handFocus = useActivationFocus();
  useEffect(() => {
    if (!arrival || arrival.seq === arrived.current) return;
    arrived.current = arrival.seq;
    if (arrival.focus.kind === "heading") requestAnimationFrame(() => handFocus(() => heading.current?.focus()));
  });
  const title = SETTINGS_SECTIONS.find(item => item.id === section)?.title ?? "";
  const provider = arrival?.focus.kind === "provider" ? { provider: arrival.focus.provider, seq: arrival.seq } : null;
  return <div className="app-shell home-shell settings-shell">
    {header}
    {sidebar}
    <main className="home-panel settings-panel doan-scroll" aria-labelledby="settings-title">
      <div className="settings-page">
        <div className="settings-header"><div className="settings-header-copy">
          <h1 className="settings-title" id="settings-title" tabIndex={-1} ref={node => { heading.current = node; }}>{title}</h1>
          <p className="settings-lead">{LEADS[section]}</p>
        </div><div className="settings-header-actions" ref={setActions} /></div>
        <div className="settings-sections">
          {section === "general" && <SettingsGeneral key="general" preferences={agents.preferences} buddy={buddy} onLock={onLock} save={agents.save} {...(buddyControl ? { control: buddyControl } : {})} />}
          {section === "agents" && <SettingsAgents key="agents" {...agents} arrival={provider} onLock={onLock} />}
          {section === "mcp" && mcp && <SettingsMcpConnectors key="mcp" {...mcp} signIn={agents.signIn} preferences={agents.preferences}
            onLock={onLock} actions={actions} onAnnouncement={setMcpAnnouncement} />}
          {section === "notifications" && <SettingsNotifications key="notifications" preferences={agents.preferences} save={agents.save} />}
          {section === "about" && <SettingsAbout key="about" actions={actions} preferences={agents.preferences} save={agents.save} />}
        </div>
        {/* Keep the live region mounted when a sign-out replaces MCP Connectors with Agents. */}
        {(section === "mcp" || announcement !== undefined) && <p className="ob-live" role="status">{announcement ?? mcpAnnouncement}</p>}
      </div>
    </main>
  </div>;
}
