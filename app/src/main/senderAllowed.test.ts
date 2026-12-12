import { describe, expect, test } from "vitest";
import { senderAllowed } from "./senderAllowed";
import { AUTH_CHANNELS } from "./agentAuth/ipc";
import { ONBOARDING_CHANNELS } from "./onboarding/service";
const mainOnly = [
  "app:home", "work:get", "deep-link:ready", "doan-open:answer", "sidebar:state",
  // An app conversation's work content; conversation-work:changed is an event main sends, not a request.
  "conversation-work:get",
  "project:choose-token-css", "project:init",
  "folders:remove", "folders:locate", "folders:reveal", "folders:open", "folders:reopen",
  // The canvas page's shown document and the document panel's link channel.
  "documents:shown", "doc:link",
  "selection:set", "inspect:get", "thumbnails:get", "thumbnails:visible", "menu:state", "shell:activity", "ui-state:get", "ui-state:save",
  "onboarding:choose-folder", "folders:get",
  // The Retry of a failed project-list save.
  "folders:save-again", "folders:reorder",
  // New folder on the Project step: the save panel and the folder it makes.
  "onboarding:separate-preview", "onboarding:choose-doan-folder", "onboarding:new-folder", "onboarding:new-folder-cancel",
  // The canvas page says which canvas it shows, the read-state toast's Retry, and the sidebar's Mark all as read and Copy path.
  "read-state:showing", "read-state:retry", "read-state:mark-read", "canvas:copy-path",
  "pull:run", "pull:get",
  // Toasts need native visibility.
  "window:visible",
  // The header drops the traffic-light space in fullscreen.
  "window:fullscreen",
  // The session the CLI shares; the prototype window has no first run.
  "onboarding:start", "onboarding:status", "onboarding:cancel", "onboarding:inspect", "onboarding:select", "onboarding:clone", "onboarding:complete",
  // Preset reads for the home (the prototype window's composer has its own entry).
  "design-skills:list", "design-skills:get",
  // Home attachments.
  "attachments:choose", "attachments:add-paths", "attachments:add-pasted", "attachments:remove", "attachments:recheck", "attachments:release",
  // Re-issued attachments from recorded paths, and https links from agent replies.
  "attachments:fromPaths", "shell:openLink",
  // The canvas page captures an area of the board.
  "attachments:capture",
  // Where the OS cursor is, for a canvas click's focus.
  "pointer:get",
  // Move to Trash and Export from the sidebar's canvas row menu.
  "canvas:trashPlan", "canvas:trash", "canvas:export", "canvas:revealExport",
  // Export as WebP… and Export prototype… from the board context menu.
  "board:exportWebp", "board:exportPrototype",
  // The existing-user buddy screen.
  "buddy-intro:read", "buddy-intro:close",
];
const setupAndAuth = ["setup:open-external", "setup:open-install",
  "agent-auth:read", "agent-auth:check", "agent-auth:sign-in", "agent-auth:cancel", "agent-auth:submit-code", "agent-auth:open-link", "agent-auth:sign-out",
  "config:read", "config:write", "config:choose",
  // A project image's bytes: the prototype window shows no project image.
  "projectImage:get"];
// The Settings page's own requests, and the two events main sends it.
const settingsPage = ["preferences:read", "preferences:write", "notifications:test", "notifications:open-settings", "about:read", "about:copy", "config:session-start", "config:session-end"];
const settingsPageEvents = ["notifications:click", "settings-page:open"];
// Settings > About's update row, the header button and the Doan menu item; update:state and update:popover are events
// main sends, not requests.
const updates = ["update:get", "update:check", "update:install", "update:openNotes"];
test.each(updates)("restricts %s to main", channel => {
  expect(senderAllowed(channel, "main")).toBe(true);
  expect(senderAllowed(channel, "settings")).toBe(false);
  for (const kind of [undefined, null, "thumbnail", ""]) expect(senderAllowed(channel, kind)).toBe(false);
});
// The GitHub star card: Star on GitHub ↗ opens main's fixed URL, the dismissal and the busy read carry no data;
// star:moment is an event main sends, not a request.
const star = ["star:open", "star:dismiss", "star:busy"];
test.each(star)("restricts %s to main", channel => {
  expect(senderAllowed(channel, "main")).toBe(true);
  expect(senderAllowed(channel, "settings")).toBe(false);
  for (const kind of [undefined, null, "thumbnail", ""]) expect(senderAllowed(channel, kind)).toBe(false);
});
// Home's credit line opens main's fixed repository URL; the request carries no data.
test("restricts credit:open to main, and the old repository channel is gone", () => {
  expect(senderAllowed("credit:open", "main")).toBe(true);
  expect(senderAllowed("credit:open", "settings")).toBe(false);
  for (const kind of [undefined, null, "thumbnail", "", "prototype"]) expect(senderAllowed("credit:open", kind)).toBe(false);
  expect(senderAllowed("repository:open", "main")).toBe(false);
});
test("the star moment is not a request", () => {
  for (const channel of ["star:moment", "star:", "star:done"]) expect(senderAllowed(channel, "main")).toBe(false);
});
test("the update events are not requests", () => {
  for (const channel of ["update:state", "update:popover", "update:"]) expect(senderAllowed(channel, "main")).toBe(false);
});
test.each(mainOnly)("restricts %s to main", channel => {
  expect(senderAllowed(channel, "main")).toBe(true);
  expect(senderAllowed(channel, "settings")).toBe(false);
});
test.each(setupAndAuth)("restricts %s to main", channel => {
  expect(senderAllowed(channel, "main")).toBe(true);
  expect(senderAllowed(channel, "settings")).toBe(false);
});
test("restricts every agent-auth request channel to main, so new channels cannot be refused silently", () => {
  const events: string[] = [AUTH_CHANNELS.changed, AUTH_CHANNELS.prompt];
  const requests = Object.values(AUTH_CHANNELS).filter(channel => !events.includes(channel));
  expect(requests.filter(channel => !setupAndAuth.includes(channel))).toEqual([]);
  for (const channel of requests) {
    expect(senderAllowed(channel, "main")).toBe(true);
    expect(senderAllowed(channel, "settings")).toBe(false);
  }
});
test("rejects unknown channels and every unregistered window", () => {
  for (const channel of [...mainOnly, ...setupAndAuth, ...settingsPage, "", "setup:delete", "comments:evil", "toString", "__proto__", "settings:", "projects:", "setup:"]) {
    for (const kind of [undefined, null, "thumbnail", "unknown", "", 1, {}]) expect(senderAllowed(channel, kind)).toBe(false);
  }
  // Built from the operation names so a search for the channel literals finds only live code.
  const removed = ["read", "run", "answer", "check-again", "status"].map(op => `setup:${op}`);
  removed.push(...["list", "begin", "mutate", "status", "author", "copy", "guard", "transition-answer"].map(op => `comments:${op}`), "review-state:get", "review-state:raise");
  for (const kind of ["main", "settings"]) for (const channel of [...removed, "", "setup:delete", "comments:evil", "toString", "__proto__", "agent-auth:changed", "agent-auth:prompt", "agent-auth:delete"]) expect(senderAllowed(channel, kind)).toBe(false);
});
test("restricts every onboarding session request channel to main", () => {
  const unsent: string[] = [ONBOARDING_CHANNELS.changed];
  const requests = Object.values(ONBOARDING_CHANNELS).filter(channel => !unsent.includes(channel));
  expect(requests.filter(channel => !mainOnly.includes(channel))).toEqual([]);
  for (const channel of requests) expect(senderAllowed(channel, "settings")).toBe(false);
});
// An agent check reaches the session from the CLI over the app socket only.
test("opens the onboarding check to no window", () => {
  for (const kind of ["main", "prototype", "settings"]) expect(senderAllowed("onboarding:check", kind), kind).toBe(false);
});
// The Add Projects page's session is the main window's.
test("restricts every Add Projects page request channel to main", async () => {
  const { ADD_PAGE_CHANNELS } = await import("./addPage");
  const requests = Object.values(ADD_PAGE_CHANNELS).filter(channel => channel !== ADD_PAGE_CHANNELS.changed && channel !== ADD_PAGE_CHANNELS.open);
  expect(requests).toEqual(["add-projects:read", "add-projects:inspect", "add-projects:select", "add-projects:clone", "add-projects:cancel"]);
  for (const channel of requests) {
    expect(senderAllowed(channel, "main"), channel).toBe(true);
    expect(senderAllowed(channel, "settings"), channel).toBe(false);
  }
  for (const event of [ADD_PAGE_CHANNELS.changed, ADD_PAGE_CHANNELS.open]) for (const kind of ["main", "settings"]) expect(senderAllowed(event, kind)).toBe(false);
});
describe("settings page channels", () => {
  test.each(settingsPage)("restricts %s to the main window", channel => {
    expect(senderAllowed(channel, "main")).toBe(true);
    expect(senderAllowed(channel, "settings")).toBe(false);
  });
  test.each(settingsPageEvents)("%s is an event main sends, never a request", channel => {
    for (const kind of ["main", "settings"]) expect(senderAllowed(channel, kind)).toBe(false);
  });
});
// The Settings > MCP Connectors requests; :changed is an event main sends, never a request.
test("restricts every MCP Connectors request channel to main and refuses its event", async () => {
  const { MCP_CHANNELS } = await import("./mcpConnectors/ipc");
  const requests = Object.values(MCP_CHANNELS).filter(channel => channel !== MCP_CHANNELS.changed);
  expect(requests).toEqual(["mcp-connectors:list", "mcp-connectors:add", "mcp-connectors:connect", "mcp-connectors:disconnect", "mcp-connectors:remove", "mcp-connectors:cancel", "mcp-connectors:open-link", "mcp-connectors:set-antigravity-reuse"]);
  for (const channel of requests) {
    expect(senderAllowed(channel, "main"), channel).toBe(true);
    expect(senderAllowed(channel, "settings"), channel).toBe(false);
  }
  for (const kind of ["main", "settings"]) for (const channel of [MCP_CHANNELS.changed, "mcp-connectors:delete", "mcp-connectors:"]) expect(senderAllowed(channel, kind)).toBe(false);
});
// The usage read belongs to the main window's header and to the context ring's drawer in either window's composer;
// :changed is an event main sends, never a request. A canvas iframe has no window kind (senderKind) and is refused.
test("opens the agent usage read to the main and prototype windows only and refuses its event", async () => {
  const { USAGE_CHANNELS } = await import("./agentAuth/usageIpc");
  expect(USAGE_CHANNELS).toEqual({ read: "agent-usage:read", changed: "agent-usage:changed" });
  expect(senderAllowed(USAGE_CHANNELS.read, "main")).toBe(true);
  expect(senderAllowed(USAGE_CHANNELS.read, "prototype")).toBe(true);
  for (const kind of ["settings", "capture", "thumbnail", "", null, undefined]) expect(senderAllowed(USAGE_CHANNELS.read, kind)).toBe(false);
  for (const kind of ["main", "prototype", "settings"]) for (const channel of [USAGE_CHANNELS.changed, "agent-usage:", "agent-usage:refresh"]) expect(senderAllowed(channel, kind)).toBe(false);
});
// The prototype window's main frame: its own run, and, scoped to the playing canvas by main, the conversation panel's
// composer channels. The main window's set is not widened for it.
describe("prototype window", () => {
  const composer = [
    "design-skills:list", "design-skills:get",
    "attachments:choose", "attachments:add-paths", "attachments:add-pasted", "attachments:remove", "attachments:recheck", "attachments:release", "attachments:fromPaths",
    "shell:openLink",
  ];
  test("may call its own requests, and those are not the main window's", async () => {
    const { PROTOTYPE_WINDOW_REQUESTS } = await import("./prototype/ipc");
    for (const channel of PROTOTYPE_WINDOW_REQUESTS) {
      expect(senderAllowed(channel, "prototype"), channel).toBe(true);
      expect(senderAllowed(channel, "main"), channel).toBe(false);
    }
  });
  test("its own requests include the panel, the conversation it shows, a reveal in the main window and the composer's narrow reads", async () => {
    const { PROTOTYPE_CHANNELS, PROTOTYPE_WINDOW_REQUESTS } = await import("./prototype/ipc");
    for (const channel of [PROTOTYPE_CHANNELS.panel, PROTOTYPE_CHANNELS.showing, PROTOTYPE_CHANNELS.reveal, PROTOTYPE_CHANNELS.auth, PROTOTYPE_CHANNELS.composer, PROTOTYPE_CHANNELS.remember, PROTOTYPE_CHANNELS.entry]) {
      expect(PROTOTYPE_WINDOW_REQUESTS, channel).toContain(channel);
    }
    // Events main sends, in either window, are never requests.
    for (const channel of [PROTOTYPE_CHANNELS.authChanged, PROTOTYPE_CHANNELS.composerChanged, PROTOTYPE_CHANNELS.entryChanged, PROTOTYPE_CHANNELS.revealRequest, PROTOTYPE_CHANNELS.lastUsed]) {
      for (const kind of ["main", "prototype"]) expect(senderAllowed(channel, kind), `${channel} ${kind}`).toBe(false);
    }
  });
  test.each(composer)("%s is open to the composer of both windows", channel => {
    expect(senderAllowed(channel, "main")).toBe(true);
    expect(senderAllowed(channel, "prototype")).toBe(true);
  });
  // Thread cards in either window show thumbnails; main answers the prototype window for its playing root only
  // (prototype/thumbnailScope.ts).
  test.each(["thumbnails:get", "thumbnails:visible"])("%s is open to both windows", channel => {
    expect(senderAllowed(channel, "main")).toBe(true);
    expect(senderAllowed(channel, "prototype")).toBe(true);
    for (const kind of ["settings", "capture", "thumbnail", "", null, undefined]) expect(senderAllowed(channel, kind)).toBe(false);
  });
  test("thumbnails:changed is an event main sends, never a request", () => {
    for (const kind of ["main", "prototype"]) expect(senderAllowed("thumbnails:changed", kind)).toBe(false);
  });
  test("account, settings, terminal work, capture and the main window's own requests stay closed to it", () => {
    for (const channel of [
      "agent-auth:read", "agent-auth:sign-in", "agent-auth:sign-out", "preferences:read", "preferences:write", "work:get", "conversation-work:get",
      "attachments:capture", "ui-state:get", "ui-state:save", "selection:set", "inspect:get", "folders:get", "pointer:get", "window:visible", "prototype:play",
      "conversation:delete", "conversation:newDesign", "canvas:trash", "config:write",
    ]) expect(senderAllowed(channel, "prototype"), channel).toBe(false);
  });
});

// The relay channels belong to no window. Whether a handoff's source conversation is listed is the prototype window's
// read.
test("the removed relay channels belong to no window, and the listed-conversation read to the prototype window", async () => {
  const { PROTOTYPE_CHANNELS } = await import("./prototype/ipc");
  for (const kind of ["main", "prototype"]) {
    for (const channel of ["prototype:target", "prototype:readTarget", "prototype:setDrawing", "prototype:drawing", "prototype:drawingChanged", "prototype:promoted", "prototype:promotedChanged"]) expect(senderAllowed(channel, kind), `${channel} ${kind}`).toBe(false);
  }
  expect(senderAllowed(PROTOTYPE_CHANNELS.conversationListed, "prototype")).toBe(true);
  expect(senderAllowed(PROTOTYPE_CHANNELS.conversationListed, "main")).toBe(false);
});
// The playing frame the toolbar's drawer marks: main pushes it to the main window, which may also read it.
test("the playing frame is the main window's read only", async () => {
  const { PROTOTYPE_CHANNELS } = await import("./prototype/ipc");
  expect(senderAllowed(PROTOTYPE_CHANNELS.playing, "main")).toBe(true);
  expect(senderAllowed(PROTOTYPE_CHANNELS.playing, "prototype")).toBe(false);
  expect(senderAllowed(PROTOTYPE_CHANNELS.goto, "prototype")).toBe(true);
  expect(senderAllowed(PROTOTYPE_CHANNELS.goto, "main")).toBe(false);
});
// folders:removed tells the main window which roots `doan remove` took out; it is an event main sends, never a request.
test("folders:removed is an event main sends, never a request", () => {
  for (const kind of ["main", "prototype", "settings", undefined]) expect(senderAllowed("folders:removed", kind)).toBe(false);
  expect(senderAllowed("folders:remove", "main")).toBe(true);
});

test("allows pasted text only from composer windows", () => {
  expect(senderAllowed("attachments:add-pasted-text", "main")).toBe(true);
  expect(senderAllowed("attachments:add-pasted-text", "prototype")).toBe(true);
  for (const kind of ["settings", "canvas", null, undefined]) expect(senderAllowed("attachments:add-pasted-text", kind)).toBe(false);
});

test("the board exports take the main window only, and their running event is not a request", () => {
  for (const channel of ["board:exportWebp", "board:exportPrototype"]) {
    expect(senderAllowed(channel, "main")).toBe(true);
    for (const kind of ["prototype", "settings", undefined, null, ""]) expect(senderAllowed(channel, kind)).toBe(false);
  }
  for (const kind of ["main", "prototype"]) expect(senderAllowed("board:exportRunning", kind)).toBe(false);
});

test("keeps internal control decisions in the registered main frame only", () => {
  expect(senderAllowed("control:decision", "main")).toBe(true);
  expect(senderAllowed("control:decision", "prototype")).toBe(false);
  expect(senderAllowed("control:decision", "canvas")).toBe(false);
});
