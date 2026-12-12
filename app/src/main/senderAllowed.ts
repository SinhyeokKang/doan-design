import { BOARD_EXPORT_CHANNELS } from "./canvasExport";
import { PROTOTYPE_CHANNELS, PROTOTYPE_WINDOW_REQUESTS } from "./prototype/ipc";

// `prototype` reaches the main window's state only through the composer channels below, conversation requests main
// scopes to the playing canvas (index.ts) and its own reads, so a canvas that escaped into it changes nothing else.
export type WindowKind = "main" | "prototype";

const mainOnly = new Set([
  "app:home", "work:get", "deep-link:ready", "doan-open:answer", "control:decision",
  // The sidebar's state for doan_get_context; main keeps only the last one and drops what its own list does not show.
  "sidebar:state",
  // An app conversation's work content; conversation-work:changed is an event main sends, not a request.
  "conversation-work:get",
  "project:choose-token-css", "project:init",
  "folders:remove", "folders:locate", "folders:reveal", "folders:open", "folders:reopen",
  // The canvas page's shown document and the document panel's link channel (docChannel.ts).
  "documents:shown", "doc:link",
  "selection:set", "inspect:get", "thumbnails:get", "thumbnails:visible", "menu:state", "shell:activity", "ui-state:get", "ui-state:save",
  "onboarding:choose-folder", "folders:get",
  // The Retry of a failed project-list save.
  "folders:save-again", "folders:reorder",
  // New folder on the Project step: the save panel and the folder main makes.
  "onboarding:separate-preview", "onboarding:choose-doan-folder", "onboarding:new-folder", "onboarding:new-folder-cancel",
  // The canvas page says which canvas it shows, the read-state toast's Retry, and the sidebar's Mark all as read and Copy path.
  "read-state:showing", "read-state:retry", "read-state:mark-read", "canvas:copy-path",
  // The project menu's Pull and the roots a running pull holds up.
  "pull:run", "pull:get",
  "window:visible",
  // The header drops the traffic-light space in fullscreen.
  "window:fullscreen",
  // Windows: the caption buttons' colour follows the shown screen's surface.
  "window:chrome-surface",
  // Both windows' header menu button (Windows); main opens the application menu, which it builds itself.
  "app-menu:popup",
  // The first-run session the CLI shares; the prototype window has no first run.
  "onboarding:start", "onboarding:status", "onboarding:cancel", "onboarding:inspect", "onboarding:select", "onboarding:clone", "onboarding:complete",
  // Preset reads for the home (the prototype window's composer has its own entry below).
  "design-skills:list", "design-skills:get",
  // Home attachments (the prototype window's composer has its own entry below).
  "attachments:choose", "attachments:add-paths", "attachments:add-pasted", "attachments:add-pasted-text", "attachments:remove", "attachments:recheck", "attachments:release",
  // Edit on Home re-issues recorded attachment paths, and agent replies open https links.
  "attachments:fromPaths", "shell:openLink",
  // The canvas page captures an area of the board; the prototype window has no board.
  "attachments:capture",
  // Where the OS cursor is, for a canvas click's focus; the prototype window has no board.
  "pointer:get",
  // The Add Projects page's project session.
  "add-projects:read", "add-projects:inspect", "add-projects:select", "add-projects:clone", "add-projects:cancel",
  // The Settings page and the Project Settings page. Main fixes every URL, clipboard text and
  // notification itself; these carry choices and requests only.
  "preferences:read", "preferences:write", "notifications:test", "notifications:open-settings", "about:read", "about:copy",
  "config:session-start", "config:session-end",
  // Settings > About's update row, the header button and the Doan menu item; update:state and update:popover are events
  // main sends, not requests.
  "update:get", "update:check", "update:install", "update:openNotes",
  // The GitHub star card; star:moment is an event main sends, not a request.
  "star:open", "star:dismiss", "star:busy",
  // Home's credit line names one of main's fixed addresses by key.
  "credit:open",
  "setup:open-external",
  // Install and Update name a provider; main picks the command and writes the script.
  "setup:open-install",
  "agent-auth:read", "agent-auth:check", "agent-auth:sign-in", "agent-auth:cancel", "agent-auth:submit-code", "agent-auth:open-link", "agent-auth:sign-out",
  // The header's usage rings and the context ring's drawer; agent-usage:changed is an event main sends, not a request.
  "agent-usage:read",
  // Settings > MCP Connectors; mcp-connectors:changed is an event main sends, not a request.
  "mcp-connectors:list", "mcp-connectors:add", "mcp-connectors:connect", "mcp-connectors:disconnect", "mcp-connectors:remove", "mcp-connectors:cancel", "mcp-connectors:open-link",
  "mcp-connectors:set-antigravity-reuse",
  "config:read", "config:write", "config:choose",
  // A project image's bytes for the main window's surfaces; the prototype window shows no project image.
  "projectImage:get",
  // The sidebar's canvas row menu; Show in Finder takes only an id main gave for a file it wrote.
  "canvas:trashPlan", "canvas:trash", "canvas:export", "canvas:revealExport",
  // The board context menu's exports; board:exportRunning is an event main sends, not a request.
  BOARD_EXPORT_CHANNELS.webp, BOARD_EXPORT_CHANNELS.prototype,
  // The existing-user buddy screen.
  "buddy-intro:read", "buddy-intro:close",
  // Play prototype from the toolbar and the size bubble; prototype:changed is an event main sends the prototype window.
  PROTOTYPE_CHANNELS.play,
  // The frame the prototype window plays, for the toolbar's frame drawer.
  PROTOTYPE_CHANNELS.playing,
]);

// The panel's composer: preset reads, its own attachments (no capture), reply links, the usage read (no account
// identity, usageTypes.ts) and thread-card thumbnails. The main window's own set is not widened for it.
const prototypeComposer = [
  "design-skills:list", "design-skills:get",
  "attachments:choose", "attachments:add-paths", "attachments:add-pasted", "attachments:add-pasted-text", "attachments:remove", "attachments:recheck", "attachments:release", "attachments:fromPaths",
  "shell:openLink",
  "agent-usage:read",
  // Main answers the playing root only (prototype/thumbnailScope.ts).
  "thumbnails:get", "thumbnails:visible",
];

const prototypeOnly: ReadonlySet<string> = new Set([...PROTOTYPE_WINDOW_REQUESTS, ...prototypeComposer, "app-menu:popup"]);

// The caller must first identify a registered window and check its main frame.
export function senderAllowed(channel: string, windowKind: unknown): boolean {
  if (windowKind === "main") return mainOnly.has(channel);
  if (windowKind === "prototype") return prototypeOnly.has(channel);
  return false;
}
