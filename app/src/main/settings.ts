import type { Provider } from "./agentAuth/types";
import type { Platform } from "./platform";

// The Settings page's categories, and the target main sends with its open-Settings command.
export type SettingsSection = "agents" | "notifications" | "about";
export interface SettingsPageTarget { section?: SettingsSection; provider?: Provider }

// The system's notification settings: macOS's Notifications pane, Windows's Settings › System › Notifications. The
// settings button opens this and nothing else.
export const NOTIFICATION_SETTINGS_URL = "x-apple.systempreferences:com.apple.Notifications-Settings.extension";
export function notificationSettingsUrl(platform: Platform): string {
  return platform === "win32" ? "ms-settings:notifications" : NOTIFICATION_SETTINGS_URL;
}

// The only pages `setup:open-external` opens; the renderer names one by enum. The Codex CLI page is where
// developers.openai.com/codex/cli redirects.
export const INSTALL_URLS: Record<Provider, string> = {
  claude: "https://code.claude.com/docs/en/setup",
  codex: "https://learn.chatgpt.com/docs/codex/cli",
  // The providers' install pages also explain updating, so Install and Update share them.
  grok: "https://x.ai/build",
  antigravity: "https://antigravity.google/docs/getting-started?tab=cli",
  copilot: "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli",
};

function exact(value: unknown, required: string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return required.every(key => keys.includes(key)) && keys.every(key => required.includes(key));
}

export function parseExternalTarget(value: unknown): Provider | null {
  return exact(value, ["target"]) && typeof value.target === "string" && Object.hasOwn(INSTALL_URLS, value.target) ? value.target as Provider : null;
}
