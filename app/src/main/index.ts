import { ControlAttachments } from "./controlAttachments";
import { AppControl, contextView, shownCanvasAfter } from "./controlTools";
import { ControlAuthority } from "./controlAuthority";
import { ControlOperations, controlRaisesWindow } from "./controlOperations";
import { startControlTransport, type ControlTransport } from "./controlTransport";
import { groupRoots as removalGroup } from "../renderer/homeCards";
import { parseActivityRoots, readShellActivity, type ActivityCache } from "./shellActivity";
import { ConversationService, resolveListedCanvas, type Prepare } from "./conversation/service";
import { ConversationStore } from "./conversation/store";
import { connectorFacts, createAccountPrepare, routePrepare, wireAccountPrepare } from "./conversation/prepare";
import { listModels, listSkills, openRunner } from "./conversation/runners";
import { ModelCatalog } from "./conversation/models";
import { SkillCatalog } from "./conversation/skills";
import { AttachmentStore, captureRequest, type AttachmentResult } from "./attachments";
import { createAttachmentHandlers, type AttachmentOwner } from "./attachmentHandlers";
import { conversationHandler, conversationMethods, queueFiles } from "./conversation/ipc";
import { DraftStore } from "./conversation/drafts";
import { folderRefreshes } from "./conversation/refreshes";
import { AuthManager, authTempDir, prepareTempDir, shellLocator, spawnAuthProcess } from "./agentAuth/manager";
import { AuthStorage } from "./agentAuth/storage";
import { electronCipher } from "./agentAuth/cipher";
import { removeLegacyAntigravity } from "./agentAuth/antigravity";
import { AUTH_CHANNELS, AuthIpc } from "./agentAuth/ipc";
import { sharedShell, toolFacts } from "./agentAuth/facts";
import { readUsage } from "./agentAuth/usageRead";
import { conversationFence, outerFence } from "./agentAuth/fenceGate";
import { UsageService, withTurnUsage } from "./agentAuth/usageService";
import { clockArgument, clockHour12 } from "./clockHourCycle";
import { USAGE_CHANNELS, usageRequest } from "./agentAuth/usageIpc";
import { probeShell, runProcess } from "./onboarding/machine";
import { osascriptAdmin, runAgentSetup, setupEligibility } from "./agentSetup/runner";
import type { SetupItem } from "./agentSetup/notice";
import { ONBOARDING_CHANNELS, OnboardingService, rendererRequest } from "./onboarding/service";
import { projectLocks, type AdderProjects } from "./onboarding/projectAdder";
import { ADD_PAGE_CHANNELS, AddPageSession } from "./addPage";
import { addPageRequest } from "./addPageRequest";
import { onboardingComplete, readCompletion, writeCompletion } from "./onboarding/completion";
import { cloneEnv, locateGit } from "./onboarding/clone";
import { gitDirs } from "./onboarding/gitConfig";
import { PullRunner, runPull, worktreeTop, type PullOutcome } from "./onboarding/gitPull";
import { pullAgentState, pullDecision, worktreeRoots, type PullState } from "./worktreePull";
import type { SeparatePreview } from "./onboarding/separatePlan";
import { parseGitHubUrl, repositoryKey } from "./onboarding/repository";
import { previewSeparate, selectSeparate } from "./onboarding/separate";
import { readGitRemotes } from "./onboarding/gitConfig";
import { canonicalFolder, cloneCheckout, cloneDestination, cloneProject, confirmProject, inspectPath, leftoverPresent, inspectUrl, newFolderTarget, selectProject, separateSetupFailure, type NewFolderTarget, type ProjectDeps } from "./onboarding/projects";
import { groupRoots, projectKeepsLocal } from "./storage";
import { DocumentBindings } from "./document/bindings";
import { restoreLaunchdCaCerts, trustExtraCaCerts } from "./launchEnv";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, screen, session, shell as electronShell, systemPreferences, webContents, webFrameMain, type BaseWindow, type IpcMainInvokeEvent, type MenuItemConstructorOptions, type Session } from "electron";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants as fsConstants, lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_SELECTIONS, type PrototypeRequest, type PrototypeResponse, type Selection } from "../formats/types";
import { validateSelection } from "../formats/validate";
import { childOfTopFrame, frameNavigationAllowed, fromAppFrame, isCanvasFrame } from "./canvasFrame";
import { editHistoryRoute, editMenuInput, editMenuTemplate } from "./editMenu";
import { canvasScriptSource } from "./canvasScript";
import { createAddFlow, type AddFlow } from "./addProjects";
import { setCliRuntimePath, runInit, cliCommand, cliEnv, runConfig, runDesignSkill, runExport, runLs, type CliEnv } from "./cli";
import { BOARD_EXPORT_CHANNELS, createBoardExport, createCanvasExport, createPrototypeExport, EXPORT_REFUSED } from "./canvasExport";
import { createCanvasTrash, TRASH_REFUSED, trashBusy } from "./canvasTrash";
import { createConfigBridge, THUMBNAIL_DIALOG, type ConfigBridge } from "./configBridge";
import { projectImageRequest } from "./projectImage";
import { linkedSources } from "./source";
import { aboutCli, aboutText, aboutTool, type AboutRead } from "./about";
import { PROVIDERS } from "./agentAuth/types";
import { MCP_CHANNELS, McpIpc } from "./mcpConnectors/ipc";
import { MCP_PROVIDERS } from "./mcpConnectors/presets";
import { ptySpawner } from "./mcpConnectors/pty";
import { McpService } from "./mcpConnectors/service";
import { ConnectorStore } from "./mcpConnectors/store";
import type { NotificationTarget } from "./notifications";
import { conversationNames, createNotifyService } from "./notifyService";
import { createPreferencesStore, windowBuddy } from "./preferences";
import { buddyIntroShown } from "./buddyIntro";
import { createDockIcon, dockIconDir } from "./dockIcon";
import { answerCliRemove } from "./cliRemove";
import type { BuddyId } from "../renderer/buddies";
import { createLocalSeen, type LocalSeen } from "./canvasSeen";
import { compositingEnabled, createGpuLog } from "./gpuLog";
import { createOpaqueFallback } from "./opaqueFallback";
import { logRendererFailures } from "./bootLog";
import { PLATFORM } from "./platform";
import { APP_USER_MODEL_ID, MENU_ANCHOR, overlayFor, windowChrome, windowsFrame, type ChromeSurface } from "./windowChrome";
import { createReadState, parseMarkRead, type ReadState } from "./readState";
import { copyCanvasPath } from "./canvasCopyPath";
import { createFingerprints } from "./seenFingerprint";
import { canvasFrameUrls, shownDocument } from "./seenProof";
import { readSeen } from "./seenRecords";
import { readGitSignal } from "./gitSignal";
import { DESIGN_SKILL_CHANNELS, DESIGN_SKILL_REFUSED, designSkillGetRequest, fillWithin, interpretGet, interpretList, presetMemo } from "./designSkills";
import { initOutcome, folderState, realHome } from "./folderState";
import { revealTarget, type FolderEntry } from "./view";
import { createWindowDebugger, type WindowDebugger } from "./windowDebugger";
import { createInspector, parseInspectRequest, type InspectBatchReply, type InspectRefused, type Inspector } from "./inspector";
import { CONVERSATION_RUNTIME, startRuntime, type Runtime } from "./runtime";
import { menuState, SCREENS, updateMenu, type Screen } from "./menuState";
import { electronUpdater, hasFeedConfig, releaseNotesUrl, UpdateService, windowsUpdater } from "./update/service";
import { updateEligibility, windowsInstallEligibility } from "./update/eligibility";
import { installGate } from "./update/gate";
import { REPOSITORY_URL } from "./repository";
import { creditLinkUrl } from "./credit";
import { createStarPrompt, type StarPromptStore } from "./starPromptStore";
import { updateView, type UpdateMenuView } from "./update/view";
import { senderAllowed, type WindowKind } from "./senderAllowed";
import { usagePublisher, usageVisible } from "./usageWindows";
import { INSTALL_URLS, notificationSettingsUrl, parseExternalTarget, type SettingsPageTarget } from "./settings";
import { createInstallOpener } from "./installCommand";
import { docFile, startShell, type Shell, type ProjectInitResult } from "./shell";
import { guardLoopback } from "./serve/loopback";
import { underDocSegment } from "./serve/docPage";
import { refusesRemoteDebugging } from "./remoteDebugging";
import { createThrottle } from "./throttle";
import { createThumbnails, type ThumbnailReply, type Thumbnails } from "./thumbnails";
import { createWindowCapturer } from "./thumbnailWindow";
import { renderCheckRequests } from "./renderCheckRequests";
import { createRenderCheck, createRenderLock, createRenderTarget, createWindowRenderer, type Renderer } from "./renderWindow";
import { createPlaySessions, type PlaySessionManager } from "./playSession/playWindow";
import { renderRequests } from "./renderRequests";
import { launchedInBackground, revealFor } from "./backgroundReveal";
import { createUiStateStore, moveUiStateRoots, type UiStateStore } from "./uiState";
import { linkTarget } from "./openLink";
import { DOC_BUNDLE } from "./docBundle";
import { docFrameProven, docLinkDecision, docLinkRequest, docOfLink, type DocLinkAnswer } from "./docChannel";
import { activeDoc, listedShownDoc, sendViewing, shownDocReport, type ShownDocReport } from "./shownDoc";
import { promptViewing } from "./conversation/prompt";
import { linksInArgv, openLinkQueue, openRequests, resolveOpenLink } from "./deepLinks";
import { sidebarSection } from "./sidebarSnapshot";
import { applyWork, expireWork, nextWorkExpiry, retainWorkRoots, workItems, workItemsChanged, type WorkState } from "./workState";
import { applyConversationWork, conversationWorkAccepted, endConversationWork, type ConversationWork } from "./conversationWork";
import { othersOnCanvas } from "./workOthers";
import { PROTOTYPE_CHANNELS, PROTOTYPE_WINDOW_REQUESTS } from "./prototype/ipc";
import {
  prototypeAuthSnapshot, prototypeConversationListed, prototypeConversationScope, prototypeEntry, prototypeListElsewhere, prototypeListRows, prototypeReceives, prototypeRememberedConversation, prototypeRevealRequest,
  type ConversationBroadcast, type ScopedConversation,
} from "./prototype/conversationScope";
import { prototypeThumbnailRoot } from "./prototype/thumbnailScope";
import { parseComposerChoice, parseRevealRequest } from "./prototype/requests";
import { createPrototypeShowing } from "./prototype/showing";
import { createTargetRelay } from "./prototype/targetRelay";
import { parseUiState } from "../restore/uiState";
import { createComposerSettings } from "./prototype/composerSettings";
import { createPrototypeWindow } from "./prototypeWindow";
import { answerCliPlay } from "./prototype/cliPlay";

// Exits synchronously: `app.exit` would let the rest of this module run first.
if (refusesRemoteDebugging(app.commandLine, app.isPackaged)) {
  process.stderr.write("Doan does not start with Chromium remote-debugging switches.\n");
  process.exit(1);
}

// Before `ready`, so every GPU and renderer process gets it: with the default budget a large canvas runs out of tile
// memory while zooming and parts of it stay blank (ARCHITECTURE §3 'Canvas rendering').
app.commandLine.appendSwitch("force-gpu-mem-available-mb", "4096");

// Before `ready`: userData (~/Library/Application Support/doan/, ARCHITECTURE §4) is derived from the name. A
// `--user-data-dir` switch still wins, which keeps e2e off the real one.
app.setName("doan");

// storage "local" keeps the Doan files out of Git; null follows the root's current mode. gitInit: the Set Up form
// showed the .git/ its Keep out of Git setup creates.
export interface ProjectInitRequest { root: string; choiceId: string | null; storage: "local" | null; gitInit?: true }
export type TokenCssChoice = { kind: "selected"; choiceId: string; path: string } | { kind: "cancelled" } | { kind: "unavailable"; message: string };

export type ViewCommand = "zoomIn" | "zoomOut" | "actualSize" | "fit" | "zoomSelection" | "reload";
// Menu items whose work belongs to the renderer's screen state.
export type MenuCommand = "home" | "quickOpen" | "newConversation" | "pickFromCanvas" | "find" | "findNext" | "findPrevious" | "toggleSidebar" | "toggleUi" | "toggleDocuments" | "collapseAll" | "undoSelection" | "redoSelection";
// What the renderer reports so main can enable menu items. `projectSettings`: the "settings" screen is Project Settings,
// which enables the menu as Settings does except Collapse All Projects (`collapsible`: the sidebar has a row to fold).
export interface MenuInputs { screen: Screen; modal: boolean; choose?: boolean; locked?: boolean; overview?: boolean; pickerAvailable?: boolean; sidebarHidden?: boolean; uiHidden?: boolean; projectSettings?: boolean; collapsible?: boolean; documentsAvailable?: boolean; documentsOpen?: boolean }
export type RemoveResult = { kind: "removed" } | { kind: "unavailable" } | { kind: "busy" } | { kind: "loading" } | { kind: "groupChanged"; paths: string[] };
export type LocateResult = { kind: "located"; root: string } | { kind: "refused"; message: string } | { kind: "cancelled" } | { kind: "unavailable" };
// The onboarding Project step's folder picker: a path only. Inspection, registration and setup go through the
// onboarding session, so picking a folder changes nothing.
export type FolderPurpose = "project" | "destination";
// New folder's answer: newFolderTarget's judgment of the panel's path, or cancelled when the panel was, or the step or
// window that asked went first.
export type NewFolderResult = NewFolderTarget;
// New folder requests in flight, by the Project step's token, with the sending webContents id (only its top frame
// may). The step cancels its own when it goes while the window stays, so a Create that returns later makes nothing.
const folderRequests = new Map<string, number>();
function dropFolderRequests(contentsId: number): void {
  for (const [token, owner] of folderRequests) if (owner === contentsId) folderRequests.delete(token);
}

// The window only ever shows the bundled UI; canvases live in a sandboxed iframe whose navigation stays on the local
// server. Anything else a page tries to open or navigate to is refused.
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-navigate", (event) => event.preventDefault());
  // Before the shell is up there is no token base, and every checked frame is refused.
  contents.on("will-frame-navigate", (details) => {
    if (!frameNavigationAllowed(details, shell?.tokenBase ?? "")) details.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
});

let win: BrowserWindow | undefined;
let configBridge: ConfigBridge | undefined;
let shell: Shell | undefined;
let runtime: Runtime | undefined;
let controlTransport: ControlTransport | undefined;
const controlAuthority = new ControlAuthority();
const controlOperations = new ControlOperations({
  // Requires the exact live grant that admitted the operation’s caller.
  authorize: caller => controlAuthority.requireActive(caller),
  // Presents a private request only to the registered, ready main renderer.
  present(request) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed() || !linksRendererReady) return false;
    win.webContents.send("control:request", request); if (controlRaisesWindow(request.action)) showWindow(win); return true;
  },
  // Withdraws the matching app-owned UI request from the main renderer.
  cancel(id) { send("control:cancelled", id); },
});
let workState: WorkState = { roots: [], sessions: [] };
const workChanges = new Map<string, Map<string, number>>();
let workTimer: ReturnType<typeof setTimeout> | undefined;
const workLastChange = (root: string, path: string): number => workChanges.get(root)?.get(path) ?? 0;
function armWorkTimer(): void {
  if (workTimer !== undefined) clearTimeout(workTimer);
  workTimer = undefined;
  const deadline = nextWorkExpiry(workState, workLastChange);
  if (deadline === undefined) return;
  workTimer = setTimeout(() => {
    workTimer = undefined;
    updateWork(expireWork(workState, Date.now(), workLastChange));
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- updateWork can re-arm the timer
    if (workTimer === undefined) armWorkTimer();
  }, Math.max(0, deadline - Date.now()));
  workTimer.unref();
}
function updateWork(next: WorkState): void {
  if (next === workState) return;
  const previous = workItems(workState);
  workState = next;
  const items = workItems(next);
  for (const [root, paths] of workChanges) {
    for (const path of paths.keys()) if (!items.some(item => item.root === root && item.path === path)) paths.delete(path);
    if (paths.size === 0) workChanges.delete(root);
  }
  armWorkTimer();
  if (workItemsChanged(previous, items)) send("work:changed", items);
}
// App conversations' work updates, kept apart from terminal work so they never count as a terminal.
let conversationWork: readonly ConversationWork[] = [];
function updateConversationWork(next: readonly ConversationWork[]): void {
  if (next === conversationWork) return;
  conversationWork = next;
  send("conversation-work:changed", next);
}
// The main renderer has applied the launch restore; its replacement must report again. A renderer-free request (v6,
// v10, v11, v13) needs only the first one, since main never reloads a crashed window.
let linksRendererReady = false;
let launchRestored = false;
const openLinks = openLinkQueue(url => {
  if (!win || win.isDestroyed()) return;
  if (appHidden) app.show();
  showWindow(win);
  send("deep-link:open", resolveOpenLink(url, shell?.entries() ?? []));
});
function listsReady(): boolean {
  return shell !== undefined && shell.entries().every(entry => entry.kind !== "loading");
}
function openLinksReady(): boolean {
  return linksRendererReady && listsReady();
}
function restoredReady(): boolean {
  return launchRestored && listsReady();
}
function readyOpenLinks(): void {
  if (openLinksReady()) openLinks.ready();
}
// `doan open`: not queued like a link; each request is answered on its own (deepLinks.ts).
const openCanvasRequests = openRequests({
  ready: openLinksReady,
  entries: () => shell?.entries() ?? [],
  ask(request) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return false;
    win.webContents.send("doan-open:request", request);
    return true;
  },
  opened() {
    if (!win || win.isDestroyed()) return;
    if (appHidden) app.show();
    showWindow(win);
  },
});
// Electron 45 delivers a launch URL before ready; restoring the renderer must finish before it is consumed.
app.on("open-url", (event, url) => { event.preventDefault(); openLinks.receive(url); });
// Every way Doan becomes the frontmost app (Dock, ⌘Tab, Spotlight, Mission Control) ends here; ⌘Tab emits no
// `activate`. Without a window yet, createWindow reads app.isActive() instead.
app.on("did-become-active", () => {
  if (revealPending && win && !win.isDestroyed()) bringForward(win);
});
let conversations: ConversationService | undefined;
let updates: UpdateService | undefined;
let starPrompt: StarPromptStore | undefined;
// The menu item's view as last built, so a snapshot that leaves it alone does not rebuild the menu.
let updateMenuKey = "";
let agentAuth: AuthManager | undefined;
let authIpc: AuthIpc | undefined;
let usage: UsageService | undefined;
let mcp: McpService | undefined;
let onboarding: OnboardingService | undefined;
let addPage: AddPageSession | undefined;
// The socket may take a v2 request before start() has the service and the main window that owns CLI sign-ins.
let onboardingReady: (service: OnboardingService) => void = () => {};
const onboardingStarted = new Promise<OnboardingService>(resolve => { onboardingReady = resolve; });
// Each listed folder's canvas rows as last handed to the conversation service (conversation/refreshes.ts).
let conversationLists = new Map<string, readonly { path: string; rev?: number }[]>();
let windowDebugger: WindowDebugger | undefined;
let inspector: Inspector | undefined;
// One selection list app-wide; the socket answers it only for
// its own project. Memory only, never written to disk.
let selections: Selection[] = [];
// The canvas page's shown document (shownDoc.ts), for `doan active`, the turn prompt's `viewing` and the link channel.
let shownDocState: ShownDocReport = null;
const clearSelection = (): void => { selections = []; };
// The canvas page's canvas as read state accepted it (read-state:showing).
let shownCanvas: { root: string; path: string } | null = null;
// The main window's last sidebar snapshot, sanitized when read (sidebarSnapshot.ts); null until it reports one.
let sidebarState: unknown = null;
const documents = new DocumentBindings();
// The canvas frame URLs last sent to the renderer; a renderer that reloaded or a new window has none.
let canvasFramesSent: string | null = null;
// First run is open from a launch without a v1 completion record (the legacy `{}` is not one) until the session
// reports completion. Settings and the menu wait for it.
let onboardingOpen = false;
// The existing-user buddy screen, decided once at launch (buddyIntro.ts). It holds first run's lock until the renderer
// reports it closed; a reloaded renderer reads it again and shows it again while it is still open.
let buddyIntroOpen = false;
let quitting = false;
let quitScheduled = false;
let cancelPendingHide = () => {};
// A Close Window waiting for fullscreen to end: the window is about to hide, so onboarding start treats it as hidden.
let hidingAfterFullScreen = false;
let addFlow: AddFlow | undefined;
let uiState: UiStateStore | undefined;
let canvasSeen: LocalSeen | undefined;
let readState: ReadState | undefined;
let thumbnails: Thumbnails | undefined;
let renderer: Renderer | undefined;
// Agent play sessions; not reachable from the app socket yet.
let playSessions: PlaySessionManager | undefined;
// The app always starts on Home.
const HOME: MenuInputs = { screen: "home", modal: false };
let menuInputs: MenuInputs = HOME;
// The prototype window has focus: the main window's own menu items go off (menuState `prototypeFocused`).
let prototypeFocused = false;
let prototypeEntrySent: string | null = null;
// Set once the draft store exists. A removal or a Move to Trash can reach main before then (the runtime socket and the
// IPC handlers start earlier in `start`), so they reach the store through this rather than its later const.
let conversationDraftStore: DraftStore | undefined;
// Set once the attachment store exists: forget the draft attachments the closed prototype window still holds.
let prototypeAttachmentsClosed: (owner: AttachmentOwner) => void = () => {};
const PRESET_FILL_WAIT_MS = 2_000;
const FULLSCREEN_EXIT_WAIT_MS = 2000;

// Nothing is captured while the window is hidden (closed, or the app hidden with ⌘H). Tracked here because macOS
// emits no window `hide`/`show` for these; createWindow starts shown, except a hidden background launch.
let windowShown = true;
let appHidden = false;
// onboarding start while another app is in front: the window waits for Doan to become active (backgroundReveal.ts).
let revealPending = false;
let revealBounced = false;
function syncThumbnailPause(): void {
  if (windowShown && !appHidden) thumbnails?.resume();
  else thumbnails?.pause();
}
// The first prompt's arrival shows a toast rather than opening a canvas while the window is hidden;
// document.hidden stays false after hide().
function visibilityChanged(): void {
  syncThumbnailPause();
  usage?.visibilityChanged();
  send("window:visible", { visible: windowShown && !appHidden });
}

function showWindow(window: BrowserWindow): void {
  cancelPendingHide();
  // Any other way of showing the window ends the wait, so a stale one cannot show it again later.
  revealPending = false;
  revealBounced = false;
  window.show();
  windowShown = true;
  visibilityChanged();
}

function hideWindow(window: BrowserWindow): void {
  window.hide();
  windowShown = false;
  visibilityChanged();
}

function isOpen(root: string): boolean {
  return shell?.entries().some((entry) => entry.path === root) ?? false;
}

function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args);
}

// What main holds from the main renderer's ready and visibility reports goes with that renderer.
function rendererReplaced(): void {
  linksRendererReady = false;
  openLinks.pause();
  thumbnails?.viewerClosed("main");
}
function fromWindow(event: IpcMainInvokeEvent): boolean {
  return win !== undefined && !win.isDestroyed() && fromAppFrame(event, win);
}

// `doan open --prototype` (app-socket v6): the same readiness as `doan open`, but only first run and the buddy screen
// block it, since the prototype window plays apart from the main window's pages and dialogs.
function playPrototype(request: PrototypeRequest): PrototypeResponse {
  return answerCliPlay(request, {
    quitting: () => quitting,
    ready: restoredReady,
    firstRun: () => onboardingOpen || buddyIntroOpen,
    entries: () => shell?.entries() ?? [],
    play: target => prototype.controller.playFromCli(target),
  });
}

// The single-frame prototype window: made on the first Play, apart from `win`'s lifecycle and sender guard.
const opaqueFallback = createOpaqueFallback();
// Windows has no sidebar material: every window takes the opaque fallback's look from the start.
if (PLATFORM === "win32") opaqueFallback.trigger();
const prototype = createPrototypeWindow({
  entries: () => shell?.entries() ?? [],
  vibrancyWindow: window => opaqueFallback.adopt(window),
  framed: window => { if (PLATFORM === "win32") windowsFrame(window, () => void popupAppMenu(window)); },
  mainWindow: () => win,
  closed: (contents, replaced) => {
    prototypeAttachmentsClosed(`prototype:${contents}`);
    thumbnails?.viewerClosed(`prototype:${contents}`);
    if (replaced) return;
    prototypeShowing.closed();
    prototypeEntrySent = null;
    send(PROTOTYPE_CHANNELS.closed);
    prototypeRelay.changed();
  },
  buddy: () => prototypeBuddy(),
  clockHour12: systemClockHour12,
  viewSent: () => prototypeRelay.changed(),
  canvasChanged: () => prototypeRelay.changed(),
  denyPermissions,
  reread: root => shell?.reread([root]),
  appHidden: () => appHidden,
  // A skipped usage trigger is made up when a window shows again, and a closed prototype window stops counting as one.
  shownChanged: () => usage?.visibilityChanged(),
  focusChanged(focused) {
    if (focused === prototypeFocused) return;
    prototypeFocused = focused;
    setMenu();
  },
});

// The conversation index for the prototype window's scope, once the conversation store exists.
let indexedConversations: () => ScopedConversation[] = () => [];
// The conversation the prototype window's open panel shows, for notifications (showing.ts).
const prototypeShowing = createPrototypeShowing({ playing: () => prototype.controller.playing(), generation: () => prototype.controller.canvasGeneration(), conversations: () => indexedConversations(), entries: () => shell?.entries() ?? [] });

// The playing-frame push to the main window (targetRelay.ts).
const prototypeRelay = createTargetRelay({
  playing: () => prototype.controller.playing(), frame: () => prototype.controller.playingFrame(),
  sendPlaying: playing => send(PROTOTYPE_CHANNELS.playing, playing),
});

// The buddy a new prototype window's page starts with; the saved one once preferences are read.
let prototypeBuddy: () => BuddyId = () => "doany";

function sendPrototypeEntry(): void {
  if (prototype.window() === undefined) return;
  const entry = prototypeEntry(shell?.entries() ?? [], prototype.controller.playing());
  const text = JSON.stringify(entry);
  if (text === prototypeEntrySent) return;
  prototypeEntrySent = text;
  prototype.send(PROTOTYPE_CHANNELS.entryChanged, entry);
}

// The URL a listed canvas's iframe shows, which the inspector's shown-document check needs; null for a canvas that is
// not listed.
function listedCanvasUrl(canvas: { root: string; path: string }): string | null {
  const entry = shell?.entries().find((item) => item.path === canvas.root);
  return entry?.kind === "list" ? entry.canvases.find((row) => row.path === canvas.path)?.url ?? null : null;
}

// A registered window's main frame, or nothing: iframes, the capture window
// and windows that are gone are not senders.
function senderKind(event: IpcMainInvokeEvent): WindowKind | undefined {
  if (fromWindow(event)) return "main";
  if (prototype.owns(event)) return "prototype";
  return undefined;
}

// Every channel goes through the main-frame allowlist; `refused` is what a
// sender that may not call it gets, the same as a forged request.
function handle(channel: string, refused: unknown, handler: (event: IpcMainInvokeEvent, value: unknown, kind: WindowKind) => unknown): void {
  ipcMain.handle(channel, (event, value: unknown) => {
    const kind = senderKind(event);
    return kind !== undefined && senderAllowed(channel, kind) ? handler(event, value, kind) : refused;
  });
}

const canvasScriptText = canvasScriptSource(PLATFORM);

// Canvases get the script on every navigation, reloads included: the render
// frame can be replaced, so the frame is looked up again each time.
function injectCanvasScript(window: BrowserWindow): void {
  window.webContents.on("did-frame-navigate", (_event, _url, _code, _text, isMainFrame, processId, routingId) => {
    const base = shell?.tokenBase;
    if (isMainFrame || base === undefined) return;
    // A frame gone by now throws on access or rejects the script; its next
    // navigation injects again.
    try {
      const frame = webFrameMain.fromId(processId, routingId);
      if (frame === undefined || !isCanvasFrame(frame.url, base, childOfTopFrame(frame))) return;
      frame.executeJavaScript(canvasScriptText).catch(() => undefined);
    } catch {
      return;
    }
  });
}

const EDIT_FOCUS_TIMEOUT_MS = 250;
const FRAME_EDITABLE_SCRIPT = `(() => { const el = document.activeElement; if (!el) return false;
  const tag = el.tagName; return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true; })()`;

// Timeout and script failure fail safe to native undo so a busy canvas never turns field undo into selection undo.
function frameEditable(frame: Electron.WebFrameMain): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    const timer = setTimeout(() => resolve(true), EDIT_FOCUS_TIMEOUT_MS);
    try {
      void frame.executeJavaScript(FRAME_EDITABLE_SCRIPT).then(
        value => { clearTimeout(timer); resolve(value === true); },
        () => { clearTimeout(timer); resolve(true); },
      );
    } catch {
      clearTimeout(timer);
      resolve(true);
    }
  });
}

// The chip field keeps its own undo history and refuses Chromium's, so the Redo role never reached it; editable fields
// (including OOPIF canvas frames and nested iframes) run WebContents undo/redo; non-editable focus in the main window
// steps canvas selection history; a key the page handles is no menu key.
function editHistory(kind: "undo" | "redo"): NonNullable<MenuItemConstructorOptions["click"]> {
  const inputType = kind === "undo" ? "historyUndo" : "historyRedo";
  const topScript = `(() => { const el = document.activeElement;
    if (el instanceof HTMLElement && el.hasAttribute("data-chip-field") && el.isContentEditable) {
      el.dispatchEvent(new InputEvent("beforeinput", { inputType: "${inputType}", bubbles: true, cancelable: true })); return "chip";
    }
    if (!el) return "other";
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true ? "editable" : "other";
  })()`;
  const command: MenuCommand = kind === "undo" ? "undoSelection" : "redoSelection";
  return (_item, window: BaseWindow | undefined) => {
    const contents = window instanceof BrowserWindow ? window.webContents : webContents.getFocusedWebContents();
    if (!contents || contents.isDestroyed()) return;
    const mainWindow = win !== undefined && !win.isDestroyed() && contents === win.webContents;
    void (async () => {
      let top: unknown;
      try { top = await contents.executeJavaScript(topScript); } catch { if (!contents.isDestroyed()) contents[kind](); return; }
      if (contents.isDestroyed()) return;
      const chipField = top === "chip";
      let editableFocus = top === "editable";
      if (!chipField && !editableFocus && mainWindow) {
        let focused: Electron.WebFrameMain | null = null;
        try { focused = contents.focusedFrame; } catch { editableFocus = true; }
        if (!editableFocus && focused && focused !== contents.mainFrame) editableFocus = await frameEditable(focused);
        if (contents.isDestroyed()) return;
      }
      const route = editHistoryRoute({ chipField, editableFocus, mainWindow });
      if (route === "chip") return;
      if (route === "selection") { send("menu-command", command); return; }
      contents[kind]();
    })();
  };
}

// Page zoom and reload roles would act on the whole window; the view commands go to the renderer, which zooms the
// board and reloads only the canvas. The menu is rebuilt whenever its enablement changes.
function menuEnabledNow() {
  return menuState(menuInputs.screen, menuInputs.modal, { wizardOpen: onboardingOpen || buddyIntroOpen, choose: menuInputs.choose === true, locked: menuInputs.locked === true, overview: menuInputs.overview === true, pickerAvailable: menuInputs.pickerAvailable === true, prototypeFocused, collapsible: menuInputs.collapsible === true, projectSettings: menuInputs.projectSettings === true, documentsAvailable: menuInputs.documentsAvailable === true });
}

function setMenu(): void {
  const view = (command: ViewCommand) => () => send("view-command", command);
  const command = (name: MenuCommand) => () => send("menu-command", name);
  const enabled = menuEnabledNow();
  // Before the service exists the item can only open About.
  const updateItem = updateMenu(updates ? updateView(updates.snapshot(), Date.now()).menu : { label: "Check for Updates…", action: "openAbout", enabled: true }, enabled);
  updateMenuKey = JSON.stringify(updateItem);
  const windows = PLATFORM === "win32";
  const updateEntry: MenuItemConstructorOptions = { label: updateItem.label, enabled: updateItem.enabled, click: () => updateMenuClick(updateItem.action) };
  const settingsEntry: MenuItemConstructorOptions = { label: "Settings…", accelerator: "CmdOrCtrl+,", enabled: enabled.settings, click: () => openSettingsPage() };
  const fileCommands: MenuItemConstructorOptions[] = [
    { label: "New Conversation", accelerator: "CmdOrCtrl+N", enabled: enabled.newConversation, click: command("newConversation") },
    { label: "Add Projects…", accelerator: "CmdOrCtrl+O", enabled: enabled.addProject, click: openAddProjects },
    { type: "separator" },
  ];
  // The focused window: from the prototype window it closes only that window. On Windows the main window's close quits.
  const closeEntry: MenuItemConstructorOptions = { label: "Close Window", accelerator: "CmdOrCtrl+W", click: (_item, focused) => {
    if (prototype.ownsWindow(focused)) prototype.close();
    else if (win && !win.isDestroyed()) win.close();
  } };
  // Windows keeps its own layout: Settings and Exit in File, About and updates in Help, and none of the macOS-only
  // roles (services, hide, speech, the Window menu).
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(windows ? [] : [
        // Role labels would read "About doan" from app.name, which stays "doan" for userData.
        { label: "Doan", submenu: [
          { role: "about", label: "About Doan" },
          updateEntry,
          settingsEntry,
          { type: "separator" }, { role: "services" }, { type: "separator" },
          { role: "hide", label: "Hide Doan" }, { role: "hideOthers" }, { role: "unhide" },
          { type: "separator" }, { role: "quit", label: "Quit Doan" },
        ] } satisfies MenuItemConstructorOptions,
      ]),
      { label: "File", submenu: windows
        ? [...fileCommands, settingsEntry, { type: "separator" }, closeEntry, { type: "separator" }, { label: "Exit", click: () => app.quit() }]
        : [...fileCommands, closeEntry] },
      // The `editMenu` role's items, spelled out so Undo and Redo reach the composer's chip field.
      {
        label: "Edit",
        submenu: [
          { label: "Undo", accelerator: "CmdOrCtrl+Z", click: editHistory("undo") }, { label: "Redo", accelerator: "Shift+CmdOrCtrl+Z", click: editHistory("redo") }, { type: "separator" },
          { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "pasteAndMatchStyle" }, { role: "delete" }, { role: "selectAll" },
          { type: "separator" },
          { label: "Find…", accelerator: "CmdOrCtrl+F", enabled: enabled.find, click: command("find") },
          { label: "Find Next", accelerator: "CmdOrCtrl+G", enabled: enabled.find, click: command("findNext") },
          { label: "Find Previous", accelerator: "Shift+CmdOrCtrl+G", enabled: enabled.find, click: command("findPrevious") },
          { type: "separator" },
          { label: "Pick from Canvas", accelerator: "CmdOrCtrl+L", enabled: enabled.pickFromCanvas, click: command("pickFromCanvas") },
          ...(windows ? [] : [{ type: "separator" }, { label: "Speech", submenu: [{ role: "startSpeaking" }, { role: "stopSpeaking" }] }] satisfies MenuItemConstructorOptions[]),
        ],
      },
      {
        label: "View",
        submenu: [
          // Their names follow the renderer's columns, which is why `sidebarHidden` and `uiHidden` are menu inputs.
          { label: menuInputs.sidebarHidden === true ? "Show Sidebar" : "Hide Sidebar", accelerator: "CmdOrCtrl+B", enabled: enabled.toggleSidebar, click: command("toggleSidebar") },
          { label: menuInputs.documentsOpen === true ? "Hide Documents" : "Show Documents", accelerator: "Shift+CmdOrCtrl+D", enabled: enabled.toggleDocuments, click: command("toggleDocuments") },
          // No key equivalent: on macOS it would take ⌥L's "¬" from text fields, so the renderer handles ⌥L itself.
          { label: "Collapse All Projects", enabled: enabled.collapseAll, click: command("collapseAll") },
          { label: menuInputs.uiHidden === true ? "Show UI" : "Hide UI", accelerator: "CmdOrCtrl+\\", enabled: enabled.toggleUi, click: command("toggleUi") },
          { type: "separator" },
          { label: "Zoom In", accelerator: "CmdOrCtrl+=", enabled: enabled.canvasView, click: view("zoomIn") },
          { label: "Zoom Out", accelerator: "CmdOrCtrl+-", enabled: enabled.canvasView, click: view("zoomOut") },
          { label: "Actual Size", accelerator: "CmdOrCtrl+0", enabled: enabled.canvasView, click: view("actualSize") },
          // A bare Shift+1 would also run fit while typing "!" in an input.
          { label: "Fit", accelerator: "CmdOrCtrl+1", enabled: enabled.canvasView, click: view("fit") },
          { type: "separator" },
          { label: "Reload Canvas", accelerator: "CmdOrCtrl+R", enabled: enabled.canvasView, click: view("reload") },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      // Finder's place for Home. Quick Open is a menu item so ⌘K is never only a hidden key.
      { label: "Go", submenu: [
        { label: "Home", accelerator: "Shift+CmdOrCtrl+H", enabled: enabled.home, click: command("home") },
        { label: "Quick Open…", accelerator: "CmdOrCtrl+K", enabled: enabled.quickOpen, click: command("quickOpen") },
      ] },
      windows
        ? { label: "Help", submenu: [{ label: "About Doan", click: () => { openSettingsPage({ section: "about" }); } }, updateEntry] }
        : { role: "windowMenu" },
    ]),
  );
}

// Check for Updates… opens About (and checks, where the copy updates). A blocked Restart to Update does not quit: the
// window comes forward and the renderer opens the header button's popover with the reason.
function updateMenuClick(action: UpdateMenuView["action"]): void {
  if (action !== "restart") {
    openSettingsPage({ section: "about" });
    if (action === "check") updates?.check();
    return;
  }
  if (updates?.install()?.kind !== "blocked" || !win || win.isDestroyed()) return;
  bringForward(win);
  send("update:popover");
}

// What Home shortens project paths against; Settings rows get the result.
const homeDirectory = (): string => process.env.HOME ?? app.getPath("home");
// The home folder read through any symlink: saved roots are real paths, so where Doan creates no repository (at HOME or
// above it) and how project paths shorten are judged against this spelling.
const realHomeDirectory = (): string => realHome(homeDirectory());

function setMenuInputs(next: MenuInputs): void {
  if (next.screen === menuInputs.screen && next.modal === menuInputs.modal &&
    next.choose === menuInputs.choose && next.locked === menuInputs.locked && next.overview === menuInputs.overview &&
    next.pickerAvailable === menuInputs.pickerAvailable && next.sidebarHidden === menuInputs.sidebarHidden && next.uiHidden === menuInputs.uiHidden && next.projectSettings === menuInputs.projectSettings && next.collapsible === menuInputs.collapsible &&
    next.documentsAvailable === menuInputs.documentsAvailable && next.documentsOpen === menuInputs.documentsOpen) return;
  menuInputs = next;
  setMenu();
}

const MENU_FLAGS = ["choose", "locked", "overview", "pickerAvailable", "sidebarHidden", "uiHidden", "projectSettings", "collapsible", "documentsAvailable", "documentsOpen"] as const;
function parseMenuInputs(value: unknown): MenuInputs | null {
  if (typeof value !== "object" || value === null || !("screen" in value) || !("modal" in value)) return null;
  const flags = MENU_FLAGS.filter(flag => flag in value);
  if (Object.keys(value).length !== 2 + flags.length || flags.some(flag => { const set: unknown = Reflect.get(value, flag); return set !== undefined && typeof set !== "boolean"; })) return null;
  const { screen, modal } = value;
  const known = SCREENS.find(item => item === screen);
  if (known === undefined || typeof modal !== "boolean") return null;
  const inputs: MenuInputs = { screen: known, modal };
  for (const flag of flags) if (Reflect.get(value, flag) === true) inputs[flag] = true;
  return inputs;
}

// Without handlers Electron grants permissions to the app's own main frame; canvas iframes are already stopped by
// Permissions Policy. The prototype window's session gets the same.
function denyPermissions(target: Session = session.defaultSession): void {
  guardLoopback(target, loopbackHosts);
  target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  target.setDevicePermissionHandler(() => false);
  // Chromium turns an ⌥-clicked canvas link into a download, and the iframe
  // sandbox without `allow-downloads` does not stop it.
  target.on("will-download", (event) => event.preventDefault());
}

// The loopback origins the app's sessions may reach: the canvas server and, in a dev run, the renderer's dev server.
function loopbackHosts(): string[] {
  const hosts = shell ? [new URL(shell.tokenBase).host] : [];
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devUrl && URL.canParse(devUrl)) hosts.push(new URL(devUrl).host);
  return hosts;
}

// Windows has no forced setting to read here: the locale's own hour cycle decides.
function systemClockHour12(): boolean {
  return clockHour12(PLATFORM === "win32" ? { force24: false, force12: false } : {
    force24: systemPreferences.getUserDefault("AppleICUForce24HourTime", "boolean") === true,
    force12: systemPreferences.getUserDefault("AppleICUForce12HourTime", "boolean") === true,
  }, app.getSystemLocale());
}

// buddy: the saved buddy, passed in the renderer's query for the first paint.
// The main window's caption buttons' surface (Windows), as main last set it.
let captionSurface: ChromeSurface = "app";
function setCaptionSurface(window: BrowserWindow, surface: ChromeSurface): void {
  captionSurface = surface;
  window.setTitleBarOverlay(overlayFor(surface));
}

function createWindow(buddy: BuddyId): BrowserWindow {
  // Launched by `onboarding start` behind the app in use: create hidden and wait, unless Doan became active during
  // startup (a Dock click or ⌘Tab), which shows it as usual.
  const hidden = launchedInBackground(process.argv) && !appActive();
  if (hidden) {
    revealPending = true;
    windowShown = false;
    syncThumbnailPause();
  }
  const window = new BrowserWindow({
    show: !hidden,
    width: 1238,
    height: 780,
    minWidth: 960,
    minHeight: 600,
    // The native controls over the 56px shell header.
    ...windowChrome(PLATFORM),
    title: "Doan Design",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // CJS: a sandboxed preload cannot load ESM, and package.json is "type": "module".
      preload: fileURLToPath(new URL("../preload/index.cjs", import.meta.url)),
      additionalArguments: [clockArgument(systemClockHour12())],
    },
  });
  captionSurface = "app";
  window.webContents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) controlOperations.rendererGone(); });
  window.webContents.on("render-process-gone", () => controlOperations.rendererGone());
  logRendererFailures(window.webContents);
  window.webContents.on("destroyed", () => controlOperations.rendererGone());
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devUrl) {
    const url = new URL(devUrl);
    url.searchParams.set("buddy", buddy);
    void window.loadURL(url.toString());
  } else void window.loadFile(fileURLToPath(new URL("../renderer/index.html", import.meta.url)), { query: { buddy } });
  injectCanvasScript(window);
  // Main window only: the thumbnail capture window shows no text a person can reach. Sidebar rows with a menu prevent
  // the DOM `contextmenu`, so this event never comes from them; a preventDefault elsewhere would stop this menu.
  window.webContents.on("context-menu", (_event, params) => {
    const template = editMenuTemplate(editMenuInput(params), window.webContents);
    // No `frame`: Electron uses it to add OS items such as Writing Tools, and the menu holds only Doan's items.
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window });
  });
  const debuggerOf = createWindowDebugger(window.webContents.debugger, documents);
  windowDebugger = debuggerOf;
  canvasFramesSent = null;
  inspector = createInspector({ debugger: window.webContents.debugger, window: debuggerOf, documents, canvasUrl: listedCanvasUrl });
  // A reloaded or crashed renderer has lost the selection it reported, and starts on Home with no toast up; an in-page
  // navigation is not a new document.
  window.webContents.on("render-process-gone", () => { clearSelection(); shownCanvas = null; shownDocState = null; sidebarState = null; readState?.showing(null); documents.clear(); setMenuInputs(HOME); rendererReplaced(); });
  window.webContents.on("did-navigate", () => { clearSelection(); shownCanvas = null; shownDocState = null; sidebarState = null; readState?.showing(null); canvasFramesSent = null; documents.clear(); setMenuInputs(HOME); rendererReplaced(); });
  // Only the renderer showed and could cancel the Add Projects page's clone. First run's may belong to the CLI, so
  // it keeps running.
  window.webContents.on("render-process-gone", () => addPage?.rendererGone());
  window.webContents.on("did-navigate", () => addPage?.rendererGone());
  // A reloaded or crashed renderer never disposes its Project step, so it cannot cancel a New folder request whose
  // save panel is still open; its requests go with it, and a Create that returns later makes nothing.
  const contentsId = window.webContents.id;
  window.webContents.on("render-process-gone", () => dropFolderRequests(contentsId));
  window.webContents.on("did-navigate", () => dropFolderRequests(contentsId));
  // Read after destroy, webContents throws, so the id is kept now.
  const owner = window.webContents.id;
  // A sign-in belongs to the renderer that started it; a lost renderer cannot cancel it any more.
  window.webContents.on("render-process-gone", () => { configBridge?.clear(); void agentAuth?.ownerClosed(owner); });
  // A reloaded renderer has no Project Settings page left to answer.
  window.webContents.on("did-navigate", () => { configBridge?.clear(); });
  // The watcher's git signal does not re-run `doan ls`, so a branch switched
  // elsewhere shows when the human comes back to the window.
  const reread = createThrottle(60_000);
  window.on("focus", () => {
    if (reread()) shell?.rereadAll();
    else if (shell) shell.reread(shell.entries().flatMap(entry => entry.kind === "list" && entry.sources ? [entry.path] : []));
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    // Windows closes the app with its window (X, Alt+F4, Ctrl+W), through Quit's own steps.
    if (PLATFORM === "win32") { app.quit(); return; }
    cancelPendingHide();
    if (window.isFullScreen()) {
      // macOS cannot hide until the transition ends; a later open cancels this close.
      const hide = () => { cancelPendingHide(); if (!window.isDestroyed()) hideWindow(window); };
      const timeout = setTimeout(() => cancelPendingHide(), FULLSCREEN_EXIT_WAIT_MS);
      hidingAfterFullScreen = true;
      cancelPendingHide = () => {
        clearTimeout(timeout);
        window.removeListener("leave-full-screen", hide);
        hidingAfterFullScreen = false;
        cancelPendingHide = () => {};
      };
      window.once("leave-full-screen", hide);
      window.setFullScreen(false);
    } else hideWindow(window);
  });
  // The traffic lights are gone in fullscreen, so the header gives back their space.
  window.on("enter-full-screen", () => send("window:fullscreen", { fullScreen: true }));
  window.on("leave-full-screen", () => send("window:fullscreen", { fullScreen: false }));
  window.on("closed", () => {
    void agentAuth?.ownerClosed(owner);
    cancelPendingHide();
    if (win === window) { win = undefined; sidebarState = null; rendererReplaced(); }
    folderRequests.clear();
  });
  opaqueFallback.adopt(window);
  if (PLATFORM === "win32") windowsFrame(window, () => void popupAppMenu(window));
  // A page loaded again starts on Home, and the page it replaced never ran Welcome's cleanup. Only after the new page
  // commits, and only off Welcome's surface: a setTitleBarOverlay while the first page loads left the window blank.
  if (PLATFORM === "win32") window.webContents.on("did-navigate", () => { if (captionSurface === "panel" && !window.isDestroyed()) setCaptionSurface(window, "app"); });
  // A background launch on Windows shows the window behind the app in use and flashes its taskbar button.
  if (hidden && PLATFORM === "win32") { window.showInactive(); window.flashFrame(true); windowShown = true; revealPending = false; syncThumbnailPause(); }
  else if (PLATFORM === "win32") focusOnLaunch(window);
  return window;
}

// Windows can open a launched window, or one a notification click shows, behind the app in use, where Chromium does not paint it. The foreground lock may
// refuse focus to a process another one started (the installer's auto-launch); the taskbar button then flashes instead.
const LAUNCH_FOCUS_CHECK_MS = 1000;
function focusOnLaunch(window: BrowserWindow): void {
  window.focus();
  setTimeout(() => {
    if (window.isDestroyed() || window.isFocused()) return;
    window.flashFrame(true);
    window.once("focus", () => { if (!window.isDestroyed()) window.flashFrame(false); });
  }, LAUNCH_FOCUS_CHECK_MS);
}

// Windows: the header's menu button and F10 open the application menu as a popup under the button. Settles when the
// menu closes, so the button keeps its pressed fill while it is open.
function popupAppMenu(window: BrowserWindow, at: { x: number; y: number } = MENU_ANCHOR): Promise<void> {
  const menu = Menu.getApplicationMenu();
  if (window.isDestroyed() || !menu) return Promise.resolve();
  return new Promise(resolve => menu.popup({ window, x: Math.round(at.x), y: Math.round(at.y), callback: () => resolve() }));
}

function menuPoint(value: unknown): { x: number; y: number } | null {
  if (typeof value !== "object" || value === null || Object.keys(value).length !== 2) return null;
  const x: unknown = Reflect.get(value, "x"), y: unknown = Reflect.get(value, "y");
  const coordinate = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100_000;
  return coordinate(x) && coordinate(y) ? { x, y } : null;
}

// Doan is the frontmost app. app.isActive() is macOS-only; on Windows one of Doan's windows has focus.
function appActive(): boolean {
  return PLATFORM === "win32" ? BrowserWindow.getFocusedWindow() !== null : app.isActive();
}

// The open-Settings command: a hidden window is shown first, then the renderer
// moves to the page. Not while first run or the buddy screen is open, like Settings….
export function openSettingsPage(target: SettingsPageTarget = {}): boolean {
  const window = win;
  if (onboardingOpen || buddyIntroOpen || !window || window.isDestroyed()) return false;
  showWindow(window);
  send("settings-page:open", target);
  return true;
}

// A notification's click: the window comes forward even from a hidden app or the Dock, then the renderer decides
// where to go (notificationTarget). The test notification only shows the window.
function showFromNotification(target: NotificationTarget | null): void {
  const window = win;
  if (!window || window.isDestroyed()) return;
  if (appHidden) app.show();
  if (window.isMinimized()) window.restore();
  showWindow(window);
  if (PLATFORM === "win32") focusOnLaunch(window); else window.focus();
  if (target) send("notifications:click", target);
}

function bringForward(window: BrowserWindow): void {
  if (appHidden) app.show();
  if (window.isMinimized()) window.restore();
  showWindow(window);
}

// Neither app.show() nor window.show() runs while another app is in front: both activate Doan.
function revealForStart(window: BrowserWindow): void {
  const reveal = revealFor({
    appActive: appActive(),
    windowVisible: windowShown && !appHidden && !window.isMinimized() && !hidingAfterFullScreen,
    bounced: revealPending && revealBounced,
  });
  if (reveal.show === "now") bringForward(window);
  // Windows emits no activation to wait for: the flashing taskbar button is the whole reveal.
  if (reveal.show === "on-activate" && PLATFORM === "darwin") revealPending = true;
  if (reveal.bounce) {
    if (PLATFORM === "win32") window.flashFrame(true);
    else app.dock?.bounce("informational");
    if (reveal.show === "on-activate") revealBounced = true;
  }
}

// Resolves to the stored root, or null when the dialog was cancelled or the folder refused.
async function openProject(): Promise<string | null> {
  const window = win;
  const ready = shell;
  if (!window || window.isDestroyed() || !ready) return null;
  showWindow(window);
  const picked = await dialog.showOpenDialog(window, { title: "Open Project…", properties: ["openDirectory"] });
  const path = picked.filePaths[0];
  if (picked.canceled || path === undefined) return null;
  const opened = await ready.open(path);
  if ("root" in opened) return opened.root;
  // Not awaited: the open call has finished; the message box only informs.
  if (!window.isDestroyed()) void dialog.showMessageBox(window, { type: "error", message: "Can’t open project", detail: opened.refused });
  return null;
}

async function chooseFolder(purpose: unknown): Promise<string | null> {
  const window = win;
  if (!window || window.isDestroyed() || (purpose !== "project" && purpose !== "destination")) return null;
  showWindow(window);
  const picked = await dialog.showOpenDialog(window, {
    title: purpose === "project" ? "Choose Project Folder" : "Choose Where to Clone",
    properties: ["openDirectory", "createDirectory"],
  });
  const path = picked.filePaths[0];
  return picked.canceled || path === undefined ? null : path;
}

// File > Add Projects…: the Add Projects page, which the renderer opens (its Choose folder, when the page already shows
// its choose phase). A hidden window is shown first, as for every other way of reaching the window.
function openAddProjects(): void {
  const window = win;
  if (!window || window.isDestroyed()) return;
  showWindow(window);
  send(ADD_PAGE_CHANNELS.open);
}

// Whether anything is at the path, a link included; nothing is read.
function exists(path: string): boolean {
  try { lstatSync(path); return true; } catch { return false; }
}

// A folder, or a link to one, is at the path.
function isFolder(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

// The project menu's Pull, one per repository. The menu reads which registered roots it holds up.
const pulls = new PullRunner(() => send("pull:changed", pullStates()));
// Real paths, so two worktrees reaching one repository through different links share one pull.
function pullKey(top: string): { top: string; common: string } | null {
  const dirs = gitDirs(top);
  if (!("commonDir" in dirs)) return null;
  try { return { top: realpathSync.native(top), common: realpathSync.native(dirs.commonDir) }; } catch { return null; }
}
function pullStates(): PullState[] {
  const running = pulls.pulling();
  if (running.length === 0) return [];
  return (shell?.entries() ?? []).flatMap((entry): PullState[] => {
    const top = worktreeTop(entry.path), key = top === null ? null : pullKey(top);
    if (!key) return [];
    if (running.some(item => item.top === key.top)) return [{ root: entry.path, state: "pulling" as const }];
    return running.some(item => item.common === key.common) ? [{ root: entry.path, state: "otherPulling" as const }] : [];
  });
}

function storedPath(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Object.keys(value).length !== 1 || !("path" in value) || typeof value.path !== "string") return null;
  const path = value.path;
  return shell?.entries().some((entry) => entry.path === path) ? path : null;
}

// Initializes main-owned services, registered renderer IPC and the app window lifecycle.
async function start(): Promise<void> {
  // The UI has one light theme. Native controls, scrollbars and the canvas iframe's
  // prefers-color-scheme follow this instead of the macOS appearance.
  nativeTheme.themeSource = "light";
  denyPermissions();
  // Served files cached by an earlier run sit under its token URLs, so they are never reused.
  session.defaultSession.clearCache().catch((error: unknown) => console.error("doan: cannot clear the HTTP cache", error));
  setMenu();
  const userData = app.getPath("userData");
  setCliRuntimePath(join(userData, "runtime.json"));
  // folderStore writes beside folders.json but does not create the directory.
  await mkdir(userData, { recursive: true });
  const gpuLog = createGpuLog(join(userData, "gpu.log"));
  app.on("child-process-gone", (_event, details) => gpuLog.processGone(details));
  app.on("gpu-info-update", () => {
    const status = app.getGPUFeatureStatus().gpu_compositing;
    gpuLog.compositing(status);
    if (!compositingEnabled(status)) opaqueFallback.trigger();
  });
  const choices = new Map<string, { id: string; path: string; epoch: number }>();
  // Only the window's copy of the list carries `unseen`; thumbnails and conversations read the shell's own entries.
  const seenStore = createLocalSeen(join(userData, "canvas-seen.json"));
  canvasSeen = seenStore;
  const fingerprints = createFingerprints();
  let shellEntries: () => FolderEntry[] = () => [];
  const docFingerprint = (root: string, path: string): Promise<string | null> => {
    const entry = shellEntries().find(item => item.path === root);
    return fingerprints.ofDoc(docFile(root, entry?.kind === "list" ? entry.sources ?? [] : [], path));
  };
  const seen = createReadState({
    local: seenStore,
    fingerprint: (root, path) => fingerprints.of(root, path),
    read: readSeen,
    gitSignal: readGitSignal,
    entries: () => shellEntries(),
    // Only the main window's own canvas iframe proves a canvas shown (seenProof.ts).
    async shown(root, row) {
      const main = await windowDebugger?.mainFrame();
      if (!main) return null;
      return shownDocument(documents.frames(), (frame, url) => documents.current(frame, url), main, { url: row.url, root, path: row.path })?.hash ?? null;
    },
    // Main's own read of the file, as the raw route finds it (a source's `.doan/source/` path in that source's folder).
    docFingerprint: (root, path) => docFingerprint(root, path),
    // The panel's report counts only once main proves the window's document iframe committed that document's page.
    async shownDoc() {
      const shown = listedShownDoc(shownDocState, shellEntries());
      const report = shownDocState;
      const entry = shellEntries().find(item => item.path === shown?.root);
      const url = entry?.kind === "list" ? entry.canvases.find(row => row.path === report?.canvas)?.docs?.find(doc => doc.path === shown?.path)?.url : undefined;
      const main = url === undefined ? null : await windowDebugger?.mainFrame();
      if (shown === null || report === null || url === undefined || !main || !docFrameProven(documents.frames(), main, url)) return null;
      return { root: shown.root, canvas: report.canvas, doc: shown.path };
    },
    changed: () => send("folders", seen.decorate(shellEntries())),
    problem: (root, problem) => send("read-state:problem", { root, problem }),
  });
  readState = seen;
  documents.onChange(() => seen.documentsChanged());
  documents.onChange(() => void windowDebugger?.mainFrame().then(main => {
    const base = shell?.tokenBase, urls = main ? canvasFrameUrls(documents.frames(), main, url => base !== undefined && underDocSegment(url, base)) : [], text = JSON.stringify(urls);
    if (text !== canvasFramesSent) { canvasFramesSent = text; send("canvas:frames", urls); }
  }));
  // One login-shell probe at a time, shared by agent facts, clone and the CLI's git (read only when first needed).
  const shellForFacts = sharedShell(() => probeShell(process.env));
  // Before startShell: its first folder reads can find a vanished auto-registered worktree and call rootsLeft, which
  // must reach the drafts' starts.
  const conversationStore = new ConversationStore(userData);
  // After the store, which made and checked the conversations directory.
  const conversationDrafts = new DraftStore(join(userData, "conversations"));
  conversationDraftStore = conversationDrafts;
  // What main keeps for roots that left the list, by Remove, Locate, a vanished auto-registered worktree or an upward
  // re-root (shell.ts `left`): one place, so a store keyed by root is wired into all of them at once. `before`: the list before.
  function rootsLeft(paths: string[], before: FolderEntry[]): void {
    if (selections.some(item => paths.includes(item.root))) clearSelection();
    // Background work a done turn left in a removed project stops without asking, as on sign-out.
    conversations?.stopBackground(paths);
    prototype.controller.rootsRemoved(paths);
    conversationDraftStore?.discardRootStarts(paths);
    void thumbnails?.removed(paths, before);
  }
  // The CLI's git for Keep out of Git outside Git is found as clone finds its git (cli.ts CliEnv).
  const gitEnv = async (): Promise<CliEnv> => { const probe = await shellForFacts(); return cliEnv(probe.ok ? probe.path : null, process.env); };
  const ready = await startShell(join(userData, "folders.json"), cliCommand(process.env, app.isPackaged, process.resourcesPath), (entries, focus) => {
    const refreshes = folderRefreshes(conversationLists, entries);
    conversationLists = refreshes.next;
    updateWork(retainWorkRoots(workState, entries.map(entry => entry.path)));
    const activeWork = workItems(workState);
    const changedAt = Date.now();
    for (const { root, changed } of refreshes.calls) {
      for (const path of changed) {
        if (!activeWork.some(item => item.root === root && item.path === path)) continue;
        let paths = workChanges.get(root);
        if (!paths) { paths = new Map(); workChanges.set(root, paths); }
        paths.set(path, changedAt);
      }
    }
    armWorkTimer();
    for (const { root } of refreshes.calls) {
      try { conversations?.refreshed(root); } catch (error) { console.error("doan: conversation handoff check failed", error); }
    }
    for (const root of choices.keys()) {
      if (!entries.some(entry => entry.path === root && entry.kind === "uninitialized")) choices.delete(root);
    }
    thumbnails?.entriesChanged(entries);
    // A source change reloads the prototype, a gone canvas or root shows it unavailable, and it comes back on restore.
    prototype.controller.listChanged();
    playSessions?.listChanged();
    sendPrototypeEntry();
    seen.listed(entries);
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send("folders", seen.decorate(entries), focus);
    readyOpenLinks();
  }, {
    response: record => documents.response(record),
    git: root => seen.gitChanged(root),
    saveFailed: () => send("folders:save-failed"),
    // A vanished auto-registered worktree or a re-rooted stored root is cleaned up as Remove's roots are; work items go
    // with the list's retainWorkRoots above.
    left: rootsLeft,
    // A root saved through a symlink is read as its real path once its seen canvases and UI memory have moved to it,
    // in this order and before the renderer reads ui-state.json (folderStore RootMigration).
    migrate: async aliases => seenStore.copyRoots(aliases) && await moveUiStateRoots(join(userData, "ui-state.json"), aliases),
    home: realHomeDirectory(),
    cliEnv: gitEnv,
    docBundle: DOC_BUNDLE,
  });
  shell = ready;
  shellEntries = () => ready.entries();
  updateWork(retainWorkRoots(workState, ready.entries().map(entry => entry.path)));
  handle("work:get", [], (_event, value: unknown) => value === undefined ? workItems(workState) : []);
  handle("conversation-work:get", [], (_event, value: unknown) => value === undefined ? conversationWork : []);
  handle("deep-link:ready", undefined, (_event, value: unknown) => {
    if (value !== undefined) return;
    linksRendererReady = true;
    launchRestored = true;
    readyOpenLinks();
  });
  handle("doan-open:answer", undefined, (_event, value: unknown) => { openCanvasRequests.answer(value); });
  handle("control:decision", undefined, (_event, value: unknown) =>
    typeof value === "object" && value !== null && "phase" in value && value.phase === "confirm" && "receipt" in value && value.receipt === true
      ? controlOperations.confirmResult(value) : controlOperations.answer(value));
  // The main window names a frame of a listed canvas; main builds the URL itself. Each window request is checked again
  // for the prototype role inside the controller.
  handle(PROTOTYPE_CHANNELS.play, undefined, (_event, value: unknown, kind) => { prototype.controller.play(kind, value); });
  // Export and visibility are the window host's, not the run controller's (handled with the CLI below), and so are the
  // conversation panel's requests other than its open state, which reach the main window, settings and work state.
  const hostRequests: ReadonlySet<string> = new Set([
    PROTOTYPE_CHANNELS.export, PROTOTYPE_CHANNELS.revealExport, PROTOTYPE_CHANNELS.visible, PROTOTYPE_CHANNELS.showing, PROTOTYPE_CHANNELS.reveal,
    PROTOTYPE_CHANNELS.auth, PROTOTYPE_CHANNELS.composer, PROTOTYPE_CHANNELS.remember, PROTOTYPE_CHANNELS.entry,
    PROTOTYPE_CHANNELS.rememberedConversation, PROTOTYPE_CHANNELS.conversationListed,
  ]);
  handle(PROTOTYPE_CHANNELS.visible, null, (_event, value: unknown) => value === undefined ? { visible: prototype.visible() } : null);
  for (const channel of PROTOTYPE_WINDOW_REQUESTS) {
    if (hostRequests.has(channel)) continue;
    const refused = channel === PROTOTYPE_CHANNELS.read ? null : undefined;
    handle(channel, refused, (_event, value: unknown, kind) => prototype.controller.request(channel, kind, value));
  }
  // The capture window is made on the first capture and stays out of the
  // app window's lifecycle: `win` alone is shown, closed and trusted for IPC.
  const thumbs = createThumbnails({
    dir: join(userData, "thumbnails"), appVersion: app.getVersion(),
    entries: () => ready.entries(), scope: (root) => ready.scope(root),
    capturer: createWindowCapturer(), changed: (target) => {
      send("thumbnails:changed", target);
      if (prototypeThumbnailRoot(target.root, prototype.controller.playing())) prototype.send("thumbnails:changed", target);
    },
  });
  thumbnails = thumbs;
  // Electron has no app hide event. AppKit posts these at the end of
  // NSApplication's hide:/unhide:, which the `hide` role item (⌘H) sends.
  if (PLATFORM === "darwin") {
    systemPreferences.subscribeLocalNotification("NSApplicationDidHideNotification", () => { appHidden = true; visibilityChanged(); prototype.visibilityChanged(); });
    systemPreferences.subscribeLocalNotification("NSApplicationDidUnhideNotification", () => { appHidden = false; visibilityChanged(); prototype.visibilityChanged(); });
  }
  // Starts the once-per-launch cache cleanup even when no folder update follows.
  thumbs.entriesChanged(ready.entries());
  const cli = cliCommand(process.env, app.isPackaged, process.resourcesPath);
  // Read-only preset lookups through the bundled CLI: the page names an id, never a command or argument.
  handle(DESIGN_SKILL_CHANNELS.list, DESIGN_SKILL_REFUSED, async (_event, value: unknown) =>
    value === undefined ? presetMemo.remember(interpretList(await runDesignSkill(cli))) : DESIGN_SKILL_REFUSED);
  handle(DESIGN_SKILL_CHANNELS.get, DESIGN_SKILL_REFUSED, async (_event, value: unknown) => {
    const id = designSkillGetRequest(value);
    return id === null ? DESIGN_SKILL_REFUSED : interpretGet(await runDesignSkill(cli, id), id);
  });
  // Move to Trash and Export act only on rows of main's own list. Busy is judged on main's grounds:
  // this root's conversations, its starts not accepted yet and terminal work.
  const canvasTrash = createCanvasTrash({
    entries: () => ready.entries(),
    busy: target => trashBusy(target, conversations?.list(target.root) ?? [], workItems(workState), conversations?.startingCanvases(target.root) ?? []),
    trashItem: path => electronShell.trashItem(path),
    trashed: (root, canvas) => conversationDraftStore?.discardCanvasStarts(root, canvas),
  });
  handle("canvas:trashPlan", TRASH_REFUSED, (_event, value: unknown) => canvasTrash.plan(value));
  handle("canvas:trash", TRASH_REFUSED, (_event, value: unknown) => canvasTrash.trash(value));
  const canvasExport = createCanvasExport({
    entries: () => ready.entries(),
    // A name only: the panel opens where macOS last saved, and the app remembers no folder.
    async choose(name) {
      if (!win || win.isDestroyed()) return null;
      const picked = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: "HTML", extensions: ["html"] }] });
      return picked.canceled || !picked.filePath ? null : picked.filePath;
    },
    running: (root, path) => send("canvas:exportRunning", { root, path }),
    run: (root, path, output) => runExport(cli, root, path, output),
    reveal: path => electronShell.showItemInFolder(path),
  });
  handle("canvas:export", EXPORT_REFUSED, (_event, value: unknown) => canvasExport.export(value));
  // The prototype window's Export: its own lock (one export per window) and Show in Finder ids, and its own save panel.
  const prototypeExport = createPrototypeExport({
    target: (kind, value) => prototype.controller.exportTarget(kind, value),
    async choose(name) {
      const parent = prototype.window();
      if (parent === undefined) return null;
      const picked = await dialog.showSaveDialog(parent, { defaultPath: name, filters: [{ name: "HTML", extensions: ["html"] }] });
      return picked.canceled || !picked.filePath ? null : picked.filePath;
    },
    running: target => prototype.send(PROTOTYPE_CHANNELS.exportRunning, target),
    run: (target, output) => runExport(cli, target.root, target.path, output, { frame: target.frame }),
    reveal: path => electronShell.showItemInFolder(path),
  });
  handle(PROTOTYPE_CHANNELS.export, EXPORT_REFUSED, (_event, value: unknown, kind) => prototypeExport.export(kind, value));
  // The board context menu's exports. The render window opens per render, like the capture window outside the app
  // window's lifecycle; the app writes only the file chosen in its own panel.
  // One renderer for the board menu and app-socket v10, and the play sessions' renders, under the one render lock: one
  // render at a time whoever asked.
  const renderLock = createRenderLock();
  const webpRenderer = createWindowRenderer(renderLock);
  renderer = webpRenderer;
  playSessions = createPlaySessions({ entries: () => ready.entries(), lock: renderLock, denyPermissions });
  const socketChecks = renderCheckRequests({ ready: restoredReady, entries: () => ready.entries(), render: createRenderCheck(() => ready.entries(), webpRenderer), ...playSessions });
  const renderTarget = createRenderTarget(() => ready.entries(), webpRenderer);
  const socketRenders = renderRequests({ ready: restoredReady, entries: () => ready.entries(), busy: () => webpRenderer.busy(), render: renderTarget });
  const boardExport = createBoardExport({
    entries: () => ready.entries(),
    async choose(name, kind) {
      if (!win || win.isDestroyed()) return null;
      const filters = kind === "webp" ? [{ name: "WebP Image", extensions: ["webp"] }] : [{ name: "HTML", extensions: ["html"] }];
      const picked = await dialog.showSaveDialog(win, { defaultPath: name, filters });
      return picked.canceled || !picked.filePath ? null : picked.filePath;
    },
    async chooseFolder(count) {
      if (!win || win.isDestroyed()) return null;
      const picked = await dialog.showOpenDialog(win, {
        message: `Choose a folder for ${count} WebP images.`,
        buttonLabel: "Export",
        properties: ["openDirectory", "createDirectory"],
      });
      const path = picked.filePaths[0];
      return picked.canceled || path === undefined ? null : path;
    },
    running: running => send(BOARD_EXPORT_CHANNELS.running, running),
    render: renderTarget,
    run: (root, path, frame, output) => runExport(cli, root, path, output, { frame }),
    reveal: path => electronShell.showItemInFolder(path),
  });
  handle(BOARD_EXPORT_CHANNELS.webp, EXPORT_REFUSED, (_event, value: unknown) => boardExport.webp(value));
  handle(BOARD_EXPORT_CHANNELS.prototype, EXPORT_REFUSED, (_event, value: unknown) => boardExport.prototype(value));
  // Show in Finder ids are random, so one channel serves the row menu's and the board's exports.
  handle("canvas:revealExport", undefined, (_event, value: unknown) => { canvasExport.reveal(value); boardExport.reveal(value); });
  handle(PROTOTYPE_CHANNELS.revealExport, undefined, (_event, value: unknown) => { prototypeExport.reveal(value); });
  // `doan active` is an extra; the app works without it, and the CLI then
  // reports that the app is not running.
  runtime = await startRuntime(userData, {
    isOpen, selection: () => selections.at(-1) ?? null, selections: () => selections,
    doc: root => activeDoc(shownDocState, ready.entries(), root),
    openDoc: request => openCanvasRequests.openDoc(request),
    work(request) { updateWork(applyWork(workState, request, Date.now())); },
    // Before the conversation service exists no turn runs, so every update is dropped.
    conversationWork(request) {
      const live = conversations?.liveTurns() ?? new Map();
      updateConversationWork(applyConversationWork(conversationWork, request, live, Date.now()));
      return conversationWorkAccepted(request, live);
    },
    workOthers: request => request.action === "done" ? []
      : othersOnCanvas({ request, now: Date.now(), work: workItems(workState), conversationWork, liveTurns: conversations?.liveTurns() ?? new Map() }),
    roots: () => ready.entries().map(entry => entry.path),
    // Only runLs's default 10 s timeout applies, not the answer deadline: a start past it still registers
    // (runtime.ts AUTO_REGISTER_WAIT_MS).
    readRoot: async root => folderState(await runLs(cli, { repo: root })),
    // The shell publishes the list synchronously, so the work state holds the root before the start's work applies.
    adopt(root, view) { ready.adopt(root, view); },
    open: request => openCanvasRequests.open(request),
    renderCheck: socketChecks.answer,
    render: request => socketRenders.answer(request),
    playPrototype,
    // Main judges and removes without asking the renderer; the window learns which roots went afterwards and tidies its
    // own state for them. The window does not come forward.
    remove: request => answerCliRemove(request, {
      ready: openLinksReady,
      firstRun: () => onboardingOpen || buddyIntroOpen,
      entries: () => ready.entries(),
      menu: () => menuInputs,
      liveTurns: () => conversations?.liveTurns() ?? new Map(),
      pendingRoots: () => conversations?.pendingRoots() ?? new Set(),
      async removeRoots(roots) {
        const removed = await removeRoots(roots);
        if (removed.kind === "removed") send("folders:removed", { paths: removed.paths });
        return removed;
      },
    }),
    async onboarding(request) {
      const service = await onboardingStarted;
      // start keeps the session and its input; the window comes forward only when Doan is
      // already in front.
      if (request.op === "start" && win && !win.isDestroyed()) revealForStart(win);
      return service.answer(request);
    },
  }).catch((error: unknown) => {
    console.error("doan: cannot start the runtime socket", error);
    return undefined;
  });

  prepareTempDir(authTempDir(userData));
  try { removeLegacyAntigravity(userData); } catch (error) { console.error("doan: could not remove the obsolete Antigravity runtime", error); }
  const preferences = createPreferencesStore(join(userData, "preferences.json"));
  // Windows has no Dock: the taskbar shows the exe's own icon.
  const dockIcon = PLATFORM === "win32" ? () => {} : createDockIcon(dockIconDir(app.isPackaged, process.resourcesPath, app.getAppPath()), {
    load: path => {
      const image = nativeImage.createFromPath(path);
      if (!image.isEmpty()) return image;
      console.error("doan: cannot read the Dock icon", path);
      return null;
    },
    set: image => app.dock?.setIcon(image ?? nativeImage.createEmpty()),
  });
  dockIcon(windowBuddy(preferences.read()));
  const authStorage = new AuthStorage(join(userData, "agent-auth"), electronCipher);
  // Absent on Windows, which runs agents unfenced: the options' fence is optional, so it is left out rather than undefined.
  const runFence = outerFence(userData);
  const fenced = runFence ? { fence: runFence } : {};
  const auth = new AuthManager({ storage: authStorage, spawn: spawnAuthProcess, inherited: process.env, appRuntime: join(userData, CONVERSATION_RUNTIME), ...fenced, locate: shellLocator(process.env),
    // The onboarding tap comes after AuthIpc stored the link, so the link it opens is this prompt's.
    onChange: () => authIpc?.changed(), onPrompt: prompt => { authIpc?.prompted(prompt); onboarding?.prompted(prompt); },
    // A sign-out or replacement also stops the provider's usage read, whose lease it waits for like a run's.
    stopRuns: provider => Promise.all([conversations?.stopRuns(provider), usage?.stop(provider)]).then(() => {}),
    // Every sign-in or sign-out write first stops the provider's MCP connector work, lease or not.
    stopMcp: provider => mcp?.stopProvider(provider) ?? Promise.resolve(),
    mcpLogout: (provider, request) => mcp ? mcp.logoutForAuth(provider, request) : Promise.resolve({ failed: [] }) });
  // Unreadable metadata leaves sign-in unavailable rather than letting a later save erase other connections.
  try { await auth.load(); agentAuth = auth; } catch (error) { console.error("doan: agent sign-in storage is unreadable", error); }
  const executable = (path: string) => { try { accessSync(path, fsConstants.X_OK); return statSync(path).isFile(); } catch { return false; } };
  // Agent setup (ARCHITECTURE §7 'Agent setup') runs once per launch, beside the window. About waits for its result; a
  // run that throws becomes a crashed item, so About never shows it as "every agent was set up".
  const agentSetup = shellForFacts().then(probe => runAgentSetup({
    home: homeDirectory(), resources: process.resourcesPath, isPackaged: app.isPackaged, loginPath: probe.ok ? probe.path : null,
    shell: process.env.SHELL ?? "", userData, runAdmin: osascriptAdmin,
  })).catch((error: unknown) => {
    console.error("doan: agent setup failed", error);
    const crashed: SetupItem = { target: "setup", providers: [...PROVIDERS], reason: "crashed" };
    return { home: homeDirectory(), items: [crashed] };
  });
  if (agentAuth) {
    authIpc = new AuthIpc({
      backend: agentAuth, openExternal: url => electronShell.openExternal(url),
      probe: provider => toolFacts(provider, { shell: shellForFacts, run: runProcess, executable, inherited: process.env, cli }),
      // MCP Connectors follows every auth change: readiness, a new verified connection (pending logouts, reconcile and
      // status reads) or a lost one. Claude's prompt suggestions go with a signed-out or replaced Claude connection.
      publish: snapshot => { send(AUTH_CHANNELS.changed, snapshot); prototype.send(PROTOTYPE_CHANNELS.authChanged, prototypeAuthSnapshot(snapshot)); onboarding?.authChanged(snapshot); for (const provider of [...MCP_PROVIDERS, "antigravity"] as const) mcp?.authChanged(provider); usage?.authChanged(); for (const provider of PROVIDERS) conversations?.connectionChanged(provider, agentAuth?.state(provider).connection?.connectionId); },
      prompt: (owner, event) => { if (win && !win.isDestroyed() && win.webContents.id === owner) send(AUTH_CHANNELS.prompt, event); },
    });
  }
  // Agent usage (ARCHITECTURE §7): read on fixed triggers into main memory only, shown only while a window is.
  if (agentAuth && authIpc) {
    const auth = agentAuth, ipc = authIpc;
    usage = new UsageService({
      auth,
      readiness: provider => ipc.latest().providers.find(status => status.provider === provider)?.readiness ?? { ready: false, cause: "not_connected", action: "signIn" },
      read: (provider, lease, signal) => readUsage(provider, lease, { spawn: spawnAuthProcess, ...fenced }, signal),
      visible: () => usageVisible({ mainShown: windowShown, appHidden, prototypeShown: prototype.visible() }),
      publish: usagePublisher({ main: send, prototype: (channel, value) => prototype.send(channel, value) }),
    });
    // App start: once the tool facts are read, which readiness needs. A failed probe also ends the pre-facts hold, or
    // blocked providers would read "Reading usage" forever.
    const started = usage;
    void ipc.read().then(() => started.trigger({ kind: "start" }), (error: unknown) => {
      console.error("doan: agent usage could not start", error);
      started.trigger({ kind: "start" });
    });
  }
  handle(USAGE_CHANNELS.read, [], (_event, value) => usage ? usageRequest(usage, value) : []);
  // MCP Connectors: provider CLIs register, sign in and keep the tokens in the Doan profiles; Doan
  // keeps the server list. It needs agent sign-in storage: without it every MCP call is refused like a forged one.
  if (agentAuth) {
    const auth = agentAuth;
    mcp = new McpService({
      store: new ConnectorStore(userData), auth, preferences, realHome: realHomeDirectory(), userDataDir: userData,
      antigravityProfileDir: profile => join(authStorage.root, "profiles", profile),
      readiness: provider => authIpc?.latest().providers.find(status => status.provider === provider)?.readiness ?? { ready: false, cause: "not_connected", action: "signIn" },
      spawn: spawnAuthProcess, spawnPty: ptySpawner({ packaged: app.isPackaged }),
      openExternal: url => electronShell.openExternal(url),
      publish: snapshot => send(MCP_CHANNELS.changed, snapshot), ...fenced,
    });
  }
  const mcpIpc = mcp ? new McpIpc(mcp) : null;
  for (const channel of [MCP_CHANNELS.list, MCP_CHANNELS.add, MCP_CHANNELS.connect, MCP_CHANNELS.disconnect, MCP_CHANNELS.remove, MCP_CHANNELS.cancel, MCP_CHANNELS.openLink, MCP_CHANNELS.setAntigravityReuse]) {
    const refused = channel === MCP_CHANNELS.list ? null : { ok: false, reason: "invalid" };
    handle(channel, refused, (_event, value) => mcpIpc ? mcpIpc.handle(channel, value) : refused);
  }
  for (const provider of [...MCP_PROVIDERS, "antigravity"] as const) mcp?.authChanged(provider);
  // Without readable account storage every auth call is refused like a forged one; reads answer null.
  for (const channel of [AUTH_CHANNELS.read, AUTH_CHANNELS.check, AUTH_CHANNELS.signIn, AUTH_CHANNELS.cancel, AUTH_CHANNELS.submitCode, AUTH_CHANNELS.openLink, AUTH_CHANNELS.signOut]) {
    const refused = channel === AUTH_CHANNELS.read ? null : { ok: false, reason: "invalid" };
    handle(channel, refused, (event, value) => authIpc ? authIpc.handle(channel, value, event.sender.id) : refused);
  }
  // A write of the shared exclude file changes the mode of every worktree of the project, so all of them are read
  // again, as after a Project Settings write.
  const rereadGroup = (root: string) => ready.reread(groupRoots(ready.entries(), root));
  const initializeProject = async (root: string, tokenCss: string | null, storage: "local" | null, gitInit = false): Promise<ProjectInitResult> => {
    const outcome = await ready.initialize(root, tokenCss, storage, gitInit);
    if (outcome.kind === "success" && storage === "local") rereadGroup(root);
    return outcome;
  };
  // Registration goes through Add Project's judgement; a folder that only a confirmation would store is confirmed
  // here because the request already carried the user's explicit setup intent.
  const projectDeps: ProjectDeps = {
    userData,
    ls: async target => folderState(await runLs(cli, target)),
    registered: () => ready.entries().map(entry => entry.path),
    savedRoots: () => ready.savedRoots(),
    saveRoot: (path, worktreeRoot) => ready.saveProjectRoot(path, worktreeRoot),
    async add(path) {
      const flow = addFlow;
      if (!flow) return null;
      const outcome = await flow.add(path);
      // A duplicate may be an auto-registered worktree; choosing it by hand makes it hand-added.
      if (outcome.duplicate) await ready.store([outcome.duplicate]);
      const stored = outcome.added[0] ?? outcome.duplicate;
      if (stored) return stored;
      const confirm = outcome.confirm;
      if (!confirm) return null;
      const confirmed = await flow.confirm({ confirmId: confirm.confirmId });
      return confirmed.kind === "added" && ready.entries().some(entry => entry.path === confirm.path) ? confirm.path : null;
    },
    initialize: (root, storage, gitInit) => initializeProject(root, null, storage, gitInit),
    home: realHomeDirectory,
    remotes: root => readGitRemotes(root, homeDirectory()),
    keepsLocal: path => projectKeepsLocal(ready.entries(), path),
  };
  const realOrNull = (path: string) => { try { return realpathSync.native(path); } catch { return null; } };
  // The developer directory xcode-select would use, read without running it (see locateGit).
  const developerDir = () => { if (process.env.DEVELOPER_DIR) return process.env.DEVELOPER_DIR; try { return readlinkSync("/var/db/xcode_select_link"); } catch { return null; } };
  // First run and the Add Projects page add projects with the same folder work and locks.
  const locks = projectLocks();
  const setupSeparate: NonNullable<AdderProjects["selectSeparate"]> = (plan, requiredRemote) => selectSeparate(plan, projectDeps, async (current, remote) => {
    const createGit = current.changes.includes(".git/");
    const outcome = initOutcome(await runInit(cli, current.doanFolder, null, null, {
      source: { path: current.path, remote, existing: current.existingProject }, gitInit: createGit, ...(createGit ? { env: await gitEnv() } : {}),
    }));
    if (outcome.kind !== "success") return separateSetupFailure(outcome, current.doanFolder, projectDeps);
    rereadGroup(current.doanFolder);
    return { ok: true, root: current.doanFolder };
  }, requiredRemote);
  const cloneGit = async () => {
    const probe = await shellForFacts();
    const path = probe.ok ? probe.path : null;
    const git = locateGit({ path, executable, realpath: realOrNull, developerDir });
    return git !== null && path !== null ? { git, env: cloneEnv(process.env, path) } : null;
  };
  const projectWork: AdderProjects = {
    folder: canonicalFolder, destination: path => cloneDestination(path, projectDeps),
    inspectPath: (real, repo, storage) => inspectPath(real, projectDeps, repo, storage), inspectUrl: (repo, storage) => inspectUrl(repo, projectDeps, storage),
    select: (path, initialize, repo, storage, gitInit, selection) => selectProject(path, initialize, repo, projectDeps, storage, gitInit, selection),
    previewSeparate: (path, folder, selected, cloneRemote) => previewSeparate(path, folder, selected, projectDeps, cloneRemote),
    selectSeparate: setupSeparate,
    present: leftoverPresent,
    clone: (url, destination, signal, commit, storage, separate, allRoots) => cloneProject(url, destination, signal, {
      ...projectDeps, allRoots: allRoots === true, aside: authTempDir(userData),
      ...(separate ? { setupSeparate: () => setupSeparate(separate) } : {}),
      git: cloneGit,
    }, commit, storage),
    checkout: (url, destination, signal, commit) => cloneCheckout(url, destination, signal, { git: cloneGit, aside: authTempDir(userData) }, commit),
  };
  // New folder: the path comes from the save panel and main makes it, so no path the renderer sends is created; it
  // registers nothing. No createDirectory: a New Folder made in this panel would move it inside and nest the project.
  handle("onboarding:separate-preview", null, async (event, value: unknown): Promise<SeparatePreview | null> => {
    if (!fromWindow(event) || !value || typeof value !== "object" || !("path" in value) || typeof value.path !== "string" || !isAbsolute(value.path)) return null;
    const folder: unknown = Reflect.get(value, "doanFolder"), remote: unknown = Reflect.get(value, "remote");
    if ((folder !== undefined && (typeof folder !== "string" || !isAbsolute(folder))) || (remote !== undefined && typeof remote !== "string")) return null;
    const cloneUrl: unknown = Reflect.get(value, "cloneUrl");
    if (cloneUrl !== undefined) {
      const repo = typeof cloneUrl === "string" && parseGitHubUrl(cloneUrl);
      if (!repo) return null;
      const destination = await cloneDestination(value.path, projectDeps);
      return destination.state === "absent" ? previewSeparate(destination.path, folder, remote, projectDeps, repositoryKey(repo)) : null;
    }
    const path = await canonicalFolder(value.path);
    return path ? previewSeparate(path, folder, remote, projectDeps) : null;
  });
  handle("onboarding:choose-doan-folder", null, async (event, value: unknown) => {
    const window = win;
    if (!fromWindow(event) || !window || !value || typeof value !== "object" || !("path" in value) || typeof value.path !== "string" || !isAbsolute(value.path) || !("kind" in value)) return null;
    if (value.kind === "new") {
      const pick = await dialog.showSaveDialog(window, { message: "Name the folder for this project’s Doan files and choose where to create it.", defaultPath: value.path, buttonLabel: "Create", nameFieldLabel: "Name:", showsTagField: false });
      if (pick.canceled || !pick.filePath || !fromWindow(event)) return null;
      const directory = await canonicalFolder(pick.filePath);
      if (directory || await leftoverPresent(pick.filePath)) return { kind: "exists" as const, path: pick.filePath, directory: directory !== null };
      return { kind: "new" as const, path: pick.filePath };
    }
    if (value.kind !== "existing") return null;
    const pick = await dialog.showOpenDialog(window, { title: "Choose Existing Folder", properties: ["openDirectory"], defaultPath: value.path });
    const path = pick.filePaths[0];
    return pick.canceled || !fromWindow(event) || !path ? null : { kind: "existing" as const, path };
  });
  const cancelled: NewFolderResult = { kind: "cancelled" };
  handle("onboarding:new-folder", cancelled, async (event, value: unknown): Promise<NewFolderResult> => {
    const window = win;
    if (!fromWindow(event) || !window || typeof value !== "object" || value === null || Object.keys(value).length !== 2 || !("parent" in value) || typeof value.parent !== "string"
      || !("token" in value) || typeof value.token !== "string" || value.token === "" || value.token.length > 200 || folderRequests.has(value.token)) return cancelled;
    const token = value.token;
    folderRequests.set(token, event.sender.id);
    try {
      const at = isAbsolute(value.parent) && isFolder(value.parent) ? value.parent : realHomeDirectory();
      showWindow(window);
      const picked = await dialog.showSaveDialog(window, { message: "Name your new project folder and choose where to create it.", buttonLabel: "Create", nameFieldLabel: "Name:", defaultPath: at, showsTagField: false });
      // The step that asked, or the window, may have gone while the panel was open or while the location is checked.
      const wanted = () => folderRequests.has(token) && fromWindow(event);
      if (picked.canceled || !picked.filePath || !wanted()) return cancelled;
      return await newFolderTarget(picked.filePath, projectDeps, wanted);
    } finally { folderRequests.delete(token); }
  });
  // true: that request was still open and now makes nothing. Only the frame that sent it may cancel it.
  handle("onboarding:new-folder-cancel", false, (event, value: unknown) => {
    if (!fromWindow(event) || typeof value !== "object" || value === null || Object.keys(value).length !== 1 || !("token" in value) || typeof value.token !== "string") return false;
    return folderRequests.get(value.token) === event.sender.id && folderRequests.delete(value.token);
  });
  const onboardingService = new OnboardingService({
    auth: authIpc ?? null,
    mainOwner: () => win && !win.isDestroyed() ? win.webContents.id : null,
    completed: () => onboardingComplete(readCompletion(userData)),
    publish: state => {
      send(ONBOARDING_CHANNELS.changed, state);
      // Completion saved (from the window or the CLI): first run is over for this launch too.
      if (state.completed && onboardingOpen) { onboardingOpen = false; setMenu(); }
    },
    projects: { ...projectWork, confirm: (root, allowConfigError) => confirmProject(root, projectDeps, allowConfigError), saveCompletion: root => writeCompletion(userData, root) },
    locks,
  });
  onboarding = onboardingService;
  const sessionRefused = { v: 2, ok: false, error: { code: "bad_request", message: "Doan could not handle this request." } };
  const sessionOps = { start: "start", status: "status", cancel: "cancel", inspect: "project_inspect", select: "project_select", clone: "project_clone", complete: "complete" } as const;
  for (const [name, op] of Object.entries(sessionOps) as [keyof typeof sessionOps, (typeof sessionOps)[keyof typeof sessionOps]][]) {
    handle(ONBOARDING_CHANNELS[name], sessionRefused, (event, value: unknown) => {
      const request = rendererRequest(op, value);
      // A malformed request logs only its channel: its values may name the person's paths.
      if (request === null) console.error(`doan: ${ONBOARDING_CHANNELS[name]} request refused as malformed`);
      return fromWindow(event) && request !== null ? onboardingService.answerWindow(request) : sessionRefused;
    });
  }
  const page = new AddPageSession({ projects: projectWork, locks, publish: state => send(ADD_PAGE_CHANNELS.changed, state) });
  addPage = page;
  for (const op of ["read", "inspect", "select", "clone", "cancel"] as const) {
    handle(ADD_PAGE_CHANNELS[op], sessionRefused, (event, value: unknown) => {
      const request = addPageRequest(op, value);
      if (request === null) console.error(`doan: ${ADD_PAGE_CHANNELS[op]} request refused as malformed`);
      return fromWindow(event) && request !== null ? page.answer(request) : sessionRefused;
    });
  }
  // Runs read the MCP connectors' generation and names when they ask.
  const accountPrepare = createAccountPrepare(auth, cli, provider => void authIpc?.refreshTools(provider), authIpc, connectorFacts(() => mcp), conversationFence(userData, () => runtime?.socket));
  // Without readable account storage a doan-account run is refused.
  const prepareBase = routePrepare(wireAccountPrepare(accountPrepare, () => !!agentAuth, prepared => usage ? withTurnUsage(prepared, usage) : prepared));
  const sources = (root: string) => {
    const entry = ready.entries().find(item => item.path === root);
    return linkedSources(entry?.kind === "list" ? entry.sources : undefined);
  };
  const prepareConversation: Prepare = async (request, stored, use, reusing) => {
    // A run's events name a preset read only by an id the memo holds; filling it never fails a run and delays one by
    // PRESET_FILL_WAIT_MS at most.
    const [prepared] = await Promise.all([prepareBase(request, stored, use, reusing), use === "listing" ? undefined : fillWithin(presetMemo, async () => interpretList(await runDesignSkill(cli)), PRESET_FILL_WAIT_MS)]);
    // A source whose folder moved since the listing is left out until the next read; the others still go.
    const linked = use === "listing" ? [] : sources(request.root).filter(source => realOrNull(source.path) === source.path);
    return linked.length ? { ...prepared, sources: linked } : prepared;
  };
  const notify = createNotifyService({
    preferences: () => preferences.current().notifications,
    visibility: () => ({
      focused: win !== undefined && !win.isDestroyed() && win.isFocused(), shown: windowShown, minimized: win !== undefined && !win.isDestroyed() && win.isMinimized(), appHidden,
      // The person sees that conversation in the prototype window's open panel while the window is in front.
      prototypeShows: prototypeFocused && prototype.visible() && prototype.controller.panelOpen() ? prototypeShowing.shown() : null,
    }),
    names(conversationId) {
      // An unreadable conversation index fails the conversation calls themselves, which report it; here it only
      // leaves the event without a notification.
      try { return conversationNames(conversationStore.list(), ready.entries(), conversationId); } catch { return null; }
    },
    create(content) {
      const notification = new Notification(content);
      return { show: () => notification.show(), close: () => notification.close(), on: (event, listener) => notification.on(event as "click", listener) };
    },
    clicked: showFromNotification,
    log: (message, detail) => console.error(message, detail),
  });
  // A toast whose Notification is gone (collected, or shown by an earlier run) reaches only this callback, without
  // naming its conversation: the click shows the window.
  if (PLATFORM === "win32") Notification.handleActivation(() => showFromNotification(null));
  const attachments = new AttachmentStore(join(userData, "attachments"), {
    thumbnail: bytes => {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes)); if (image.isEmpty()) return null;
      const { width, height } = image.getSize();
      return new Uint8Array(image.resize(width >= height ? { width: Math.min(width, 160) } : { height: Math.min(height, 160) }).toPNG());
    },
    // Re-encoding keeps only pixels: whatever else the pasted bytes carried is not written to disk.
    reencode: bytes => { const image = nativeImage.createFromBuffer(Buffer.from(bytes)); return image.isEmpty() ? null : new Uint8Array(image.toPNG()); },
  });
  let modelCatalog: ModelCatalog | undefined;
  // Every conversation event and end of a turn's work may start or end a turn or question, which Restart to Update waits
  // for. Events stream many times a second, so the prototype scope keeps the index in memory until a list or binding change.
  const indexed = (): ScopedConversation[] => { try { return conversationStore.list(); } catch { return []; } };
  indexedConversations = indexed;
  let known: ScopedConversation[] | null = null;
  const knownFor = (id: string): ScopedConversation[] => {
    known ??= indexed();
    if (!known.some(conversation => conversation.conversationId === id)) known = indexed();
    return known;
  };
  // Every conversation broadcast goes to the main window, and to the prototype window when it is about the canvas that
  // plays there (prototypeReceives).
  const broadcast = (message: ConversationBroadcast): void => {
    send(message.channel, message.value);
    if (message.channel === "conversation:listChanged") known = null;
    if (prototype.window() === undefined) return;
    const list = message.channel === "conversation:event" || message.channel === "conversation:stage" || message.channel === "conversation:boundary" || message.channel === "conversation:tasks" ? knownFor(message.value.conversationId) : known ?? [];
    if (prototypeReceives(message, prototype.controller.playing(), list)) prototype.send(message.channel, message.value);
  };
  let control: AppControl | undefined;
  // Credentials are issued only after the services are wired; a failed control socket leaves the ordinary app available.
  if (runtime) try {
    controlTransport = await startControlTransport(runtime.controlSocket, controlAuthority, (server, caller) => {
      if (!control) throw new Error("not_ready"); control.register(server, caller);
    });
  } catch (error) { console.error("doan: app control unavailable", error); }
  const conversationService = new ConversationService(conversationStore, prepareConversation, openRunner, (event, deferNotice) => { broadcast({ channel: "conversation:event", value: event }); if (!deferNotice) notify.event(event); updates?.conversationsChanged(); starPrompt?.event(event); }, (root, canvas, start) => {
    const project = ready.entries().find(entry => entry.path === root);
    if (!project) throw new Error("project_not_open");
    // Every new start, a handoff's or a canvas send's included, is refused while a source is unavailable; sends are not.
    if (start && project.kind === "list" && project.sources?.some(source => source.state !== "mapped")) throw new Error("project_not_open");
    if (canvas) {
      if (project.kind !== "list") throw new Error("canvas_not_found");
      return resolveListedCanvas(canvas, project.canvases);
    }
  }, undefined, root => {
    const project = ready.entries().find(entry => entry.path === root);
    return project?.kind === "list" ? project.canvases : [];
  // A send or start before acceptance holds Restart to Update without an event, so the gate is asked on list changes too.
  }, root => { broadcast({ channel: "conversation:listChanged", value: { root } }); updates?.conversationsChanged(); }, { sources, drafts: conversationDrafts, files: queueFiles(attachments), defaultEffort: (root, provider, model) => modelCatalog?.defaultEffort(root, provider, model), models: (root, provider, connectionId) => modelCatalog?.listed(root, provider, connectionId), fast: (root, provider, model) => modelCatalog?.fast(root, provider, model) === true,
    limitWindows: (provider, connectionId) => usage ? usage.limitWindows(provider, connectionId) : Promise.resolve([]), resumed: listener => { powerMonitor.on("resume", listener); }, notice: event => notify.event(event) }, id => notify.close(id),
  // A stage is a live signal beside the events, never one of them: its own channel, sent to the same windows as events.
  id => { updateConversationWork(endConversationWork(conversationWork, id)); updates?.conversationsChanged(); }, notice => broadcast({ channel: "conversation:handoff", value: notice }), signal => broadcast({ channel: "conversation:stage", value: signal }),
  // A command turn's boundary, as a stage: its own channel to the same windows as events, never written to the history.
  signal => broadcast({ channel: "conversation:boundary", value: signal }), signal => broadcast({ channel: "conversation:tasks", value: signal }), controlTransport ? {
    // Issues a runner's credential for the bundled proxy and private control socket.
    issue(runner, turn) {
      if (!controlTransport) throw new Error("session_unavailable");
      const issued = controlAuthority.issue(runner, turn);
      return { command: cli, args: ["_control"], env: { DOAN_CONTROL_SOCKET: controlTransport.socket, DOAN_CONTROL_KEY: issued.key } };
    },
    revokeRunner(runnerId) { controlAuthority.revokeRunner(runnerId); },
    // Settles the turn's source-dependent operations once its terminal reason is known.
    turnEnded(id, turnId, stopped) { controlOperations.turnEnded(id, turnId, stopped); },
  } : undefined);
  conversations = conversationService;
  // Mark all as read (the sidebar's project menu): the root and every target are checked again here.
  handle("read-state:mark-read", false, async (event, value: unknown) => {
    const request = fromWindow(event) ? parseMarkRead(value) : null;
    if (!request) return false;
    const canvases = await seen.markRead(request.root, request.canvases);
    return canvases && { canvases, conversations: conversationService.markEndingsSeen(request.root, request.conversations) };
  });
  attachments.cleanup();
  modelCatalog = new ModelCatalog((root, runtime) => conversationService.prepareListing(root, runtime), input => conversationService.readListing(input, listModels));
  const skillCatalog = new SkillCatalog((root, provider) => conversationService.prepareListing(root, provider), input => conversationService.readListing(input, listSkills));
  const conversationRequest = conversationHandler(conversationService, () => ready.entries(), { models: modelCatalog, skills: skillCatalog, attachments });
  // The main window's panel at Send, for a send in the shown canvas's project (shownDoc.ts).
  const mainViewing = (root: string) => {
    const doc = sendViewing(shownDocState, ready.entries(), root);
    return promptViewing({ window: "main", documentsOpen: doc !== undefined, doc: doc ?? null });
  };
  control = new AppControl({ attachments: new ControlAttachments(attachments, root => {
      const entry = ready.entries().find(item => item.path === root); if (entry?.kind !== "list") return null;
      return [entry.path, ...(entry.sources ?? []).flatMap(source => source.state === "mapped" && source.path ? [source.path] : [])];
    }), conversations: conversationService, operations: controlOperations, models: modelCatalog, skills: skillCatalog, entries: () => seen.decorate(ready.entries()),
    fingerprint: (root, path) => fingerprints.of(root, path), docFingerprint, markCanvas: (root, path, fingerprint, docs) => seen.markInspected(root, path, fingerprint, docs),
    trash: canvasTrash,
    prototype: prototype.controller,
    // Reveals only handles recognized by the canvas or prototype export service.
    revealExport(reveal) { canvasExport.reveal(reveal); boardExport.reveal(reveal); },
    settings: { preferences: () => preferences.read(), providers: async () => await authIpc?.read() ?? null, connectors: () => mcp?.snapshot() ?? null,
      usage: () => usage?.entries() ?? [], about: () => readAbout(), update: () => updates?.snapshot() ?? null, config: root => bridge.read({ root }) },
    projectWorkflow: () => { const state = page.state(); return { revision: state.revision, project: state.project, operations: state.operations }; },
    work: root => ({ terminal: workItems(workState).filter(item => item.root === root), conversations: conversationWork.filter(item => item.root === root) }),
    connectors: { connectorTarget: (provider, name) => mcp?.connectorTarget(provider, name) ?? null, control: async (target, action) => await mcp?.control(target, action) ?? { status: "blocked", data: { reason: "not_ready" } },
      controlReuse: async (generation, enabled) => await mcp?.controlReuse(generation, enabled) ?? { status: "blocked", data: { reason: "not_ready" } },
      removalTarget: name => mcp?.removalTarget(name) ?? null, controlRemove: async target => await mcp?.controlRemove(target) ?? { status: "blocked", data: { reason: "not_ready" } } },
    updates: { snapshot: () => updates?.snapshot() ?? null, check: () => updates?.check(), install: () => updates?.install() ?? null },
    // Returns evidence only for the requested canvas’s currently shown main-frame document.
    async document(root, path) {
      const main = await windowDebugger?.mainFrame(); if (!main) return null;
      const entry = ready.entries().find(entry => entry.path === root), row = entry?.kind === "list" ? entry.canvases.find(row => row.path === path) : undefined;
      if (!row) return null;
      const shown = shownDocument(documents.frames(), (frame, url) => documents.current(frame, url), main, { root, path, url: row.url });
      return shown ? { generation: shown.generation, fingerprint: shown.hash } : null;
    },
    inspect: (root, path, selector) => inspector?.inspect({ canvas: { root, path }, selector, seq: 0 }) ?? Promise.resolve({ ok: false, reason: "unavailable" }),
    view: () => contextView(menuInputs, shownCanvas, selections), sidebar: () => sidebarSection(sidebarState, ready.entries()) });
  // A start, send or queue carries the sender's draft attachments, which main checks are that window's own and, once
  // accepted, takes from its draft (attachmentHandlers.ts).
  const carriesAttachments = (method: string): boolean => method === "start" || method === "send" || method === "queue";
  // A returned queue's attachment ids belong to the window that took the draft (attachmentHandlers.ts).
  const draftTaken = (taker: AttachmentOwner, reply: unknown): void => {
    const ids = typeof reply === "object" && reply !== null && "ids" in reply && Array.isArray(reply.ids) ? reply.ids.filter((id: unknown): id is string => typeof id === "string") : [];
    if (ids.length) attachmentHandlers.taken(taker, ids);
  };
  // The prototype window's main frame is a second sender, kept to the playing canvas: the scope is judged against the
  // target and the index as they are when the request arrives, and its list keeps that canvas's conversations only.
  for (const method of conversationMethods) {
    ipcMain.handle(`conversation:${method}`, async (event, value: unknown) => {
      const kind = senderKind(event);
      if (kind !== "prototype") {
        const reply = carriesAttachments(method) && kind === "main"
          ? await attachmentHandlers.conversation("main", value, () => conversationRequest(true, method, value, undefined, mainViewing))
          : await conversationRequest(kind === "main", method, value, undefined, mainViewing);
        if (kind === "main" && method === "takeDraft") draftTaken("main", reply);
        return reply;
      }
      const playing = prototype.controller.playing();
      const entries = ready.entries();
      const allowed = prototypeConversationScope(method, value, playing, indexed(), entries);
      const run = () => !allowed && method === "list" && prototypeListElsewhere(value, playing)
        ? Promise.resolve({ error: "not_playing" })
        : conversationRequest(allowed, method, value, all => prototypeListRows(all, playing, entries));
      const reply = allowed && carriesAttachments(method) ? await attachmentHandlers.conversation(`prototype:${event.sender.id}`, value, run) : await run();
      if (allowed && method === "takeDraft") draftTaken(`prototype:${event.sender.id}`, reply);
      return reply;
    });
  }

  // Composer attachments from both windows (senderAllowed): main checks and keeps the paths the person chose; the page
  // never names a path main did not give it. Each draft attachment belongs to the window that holds it.
  const attachmentHandlers = createAttachmentHandlers(attachments, {
    async pick(owner) {
      // The dialog opens over the window that asked.
      const parent = owner === "main" ? win : prototype.window();
      if (!parent || parent.isDestroyed()) return [];
      // Windows opens only a folder picker when both are asked for, so it picks files and folders come by drag and drop.
      const picked = await dialog.showOpenDialog(parent, PLATFORM === "win32"
        ? { title: "Attach Files", properties: ["openFile", "multiSelections"] }
        : { title: "Attach Files or Folders", properties: ["openFile", "openDirectory", "multiSelections"] });
      return picked.canceled ? [] : picked.filePaths;
    },
    alive: owner => owner === "main" || owner === `prototype:${prototype.window()?.webContents.id ?? -1}`,
  });
  prototypeAttachmentsClosed = owner => attachmentHandlers.closed(owner);
  const owner = (event: IpcMainInvokeEvent, kind: WindowKind): AttachmentOwner => kind === "main" ? "main" : `prototype:${event.sender.id}`;
  handle("attachments:choose", [], (event, _value, kind) => attachmentHandlers.choose(owner(event, kind)));
  handle("attachments:add-paths", null, (event, value: unknown, kind) => attachmentHandlers.addPaths(owner(event, kind), value));
  handle("attachments:add-pasted", null, (event, value: unknown, kind) => attachmentHandlers.addPasted(owner(event, kind), value));
  handle("attachments:add-pasted-text", null, (event, value: unknown, kind) => attachmentHandlers.addPastedText(owner(event, kind), value));
  handle("attachments:remove", false, (event, value: unknown, kind) => attachmentHandlers.remove(owner(event, kind), value));
  handle("attachments:recheck", null, (event, value: unknown, kind) => attachmentHandlers.recheck(owner(event, kind), value));
  handle("attachments:release", false, (event, value: unknown, kind) => attachmentHandlers.release(owner(event, kind), value));
  handle("attachments:fromPaths", null, (event, value: unknown, kind) => attachmentHandlers.fromPaths(owner(event, kind), value));
  // The pixels the person sees in a rect of the window, read by main; the renderer names only the rect and never sends
  // image bytes.
  handle("attachments:capture", null, async (event, value: unknown): Promise<AttachmentResult | null> => {
    if (!fromWindow(event) || !win || win.isDestroyed()) return null;
    const rect = captureRequest(value, win.getContentSize() as [number, number]);
    if (!rect) return null;
    const failed: AttachmentResult = { ok: false, name: "Canvas capture", error: "capture_failed" };
    try {
      const image = await win.webContents.capturePage(rect);
      return image.isEmpty() ? failed : attachments.addCaptured(new Uint8Array(image.toPNG()));
    } catch { return failed; }
  });

  const unavailable = { kind: "unavailable" as const, message: "The project setup request is no longer valid." };
  const canSetUp = (root: string) => ready.entries().some(entry => entry.path === root && entry.kind === "uninitialized");
  handle("project:choose-token-css", unavailable, async (event, value: unknown): Promise<TokenCssChoice> => {
    if (!fromWindow(event) || !win || typeof value !== "object" || value === null ||
      Object.keys(value).length !== 1 || !("root" in value) || typeof value.root !== "string" || !canSetUp(value.root)) return unavailable;
    const root = value.root;
    const epoch = ready.epoch(root);
    if (epoch === null) return unavailable;
    const picked = await dialog.showOpenDialog(win, { properties: ["openFile"], defaultPath: root, filters: [{ name: "CSS", extensions: ["css"] }] });
    if (!fromWindow(event) || !canSetUp(root) || ready.epoch(root) !== epoch) return unavailable;
    if (picked.canceled || !picked.filePaths[0]) return { kind: "cancelled" };
    const choice = { id: randomUUID(), path: picked.filePaths[0], epoch };
    choices.set(root, choice);
    return { kind: "selected", choiceId: choice.id, path: choice.path };
  });
  // gitInit: the form showed the .git/ this setup creates; only ever true, only with Keep out of Git, and only for a
  // folder main itself published as outside Git (notGit), which is when the form shows that line.
  handle("project:init", unavailable, async (event, value: unknown): Promise<ProjectInitResult> => {
    const gitInit = typeof value === "object" && value !== null && "gitInit" in value;
    if (!fromWindow(event) || typeof value !== "object" || value === null || Object.keys(value).length !== (gitInit ? 4 : 3) ||
      !("root" in value) || typeof value.root !== "string" || !("choiceId" in value) ||
      (value.choiceId !== null && typeof value.choiceId !== "string") || !("storage" in value) ||
      (value.storage !== null && value.storage !== "local") || (gitInit && (value.storage !== "local" || value.gitInit !== true)) || !canSetUp(value.root)) return unavailable;
    const root = value.root;
    if (gitInit && !ready.entries().some(entry => entry.path === root && entry.kind === "uninitialized" && entry.notGit === true)) return unavailable;
    let tokenCss: string | null = null;
    if (value.choiceId !== null) {
      const choice = choices.get(value.root);
      if (!choice || choice.id !== value.choiceId || choice.epoch !== ready.epoch(value.root)) return unavailable;
      tokenCss = choice.path;
    }
    return initializeProject(value.root, tokenCss, value.storage, gitInit);
  });
  handle("app:home", null, event => fromWindow(event) ? realHomeDirectory() : null);
  handle("window:visible", null, event => fromWindow(event) ? { visible: windowShown && !appHidden } : null);
  handle("window:fullscreen", null, event => fromWindow(event) ? { fullScreen: win!.isFullScreen() } : null);
  handle("folders:get", [], (event) => (fromWindow(event) ? seen.decorate(ready.entries()) : []));
  handle("folders:save-again", false, (event) => (fromWindow(event) ? ready.saveAgain() : false));
  handle("read-state:showing", false, (event, value: unknown) => {
    if (!fromWindow(event)) return false;
    const accepted = seen.showing(value); shownCanvas = shownCanvasAfter(value, accepted);
    return accepted;
  });
  handle("read-state:retry", false, (event, value: unknown) => fromWindow(event) ? seen.retry(value) : false);
  handle("pull:get", [], (event, value: unknown) => fromWindow(event) && value === undefined ? pullStates() : []);
  handle("pull:run", { kind: "refused", reason: "unavailable" }, async (event, value: unknown): Promise<PullOutcome> => {
    const root = storedPath(value);
    if (!fromWindow(event) || root === null) return { kind: "refused", reason: "unavailable" };
    const entries = shellEntries(), entry = entries.find(item => item.path === root);
    const group = worktreeRoots(root, entries.map(item => item.path), worktreeTop);
    const key = group && pullKey(group.top);
    const running = pulls.pulling();
    const inFlight = !key ? null : running.some(item => item.top === key.top) ? "pulling" : running.some(item => item.common === key.common) ? "otherPulling" : null;
    const agent = pullAgentState(group?.roots ?? [root], { pending: conversationService.pendingRoots(), conversations: at => conversationService.list(at), work: workItems(workState) });
    const refused = pullDecision({ entry, agent, inFlight });
    if (refused) return { kind: "refused", reason: refused };
    if (!group || !key) return { kind: "failed", code: "pull_failed" };
    const run = pulls.run(key, async (signal): Promise<PullOutcome> => {
      const git = await cloneGit();
      return git ? runPull({ git: git.git, env: git.env, top: key.top, home: homeDirectory(), signal }) : { kind: "failed", code: "git_missing" };
    });
    if (run === "busy") return { kind: "refused", reason: "pulling" };
    const outcome = await run;
    if (outcome.kind === "pulled") ready.reread(group.roots);
    return outcome;
  });
  handle("canvas:copy-path", { kind: "stale" }, (event, value: unknown) => fromWindow(event) ? copyCanvasPath(shellEntries(), value, text => clipboard.writeText(text)) : { kind: "stale" });
  const flow = createAddFlow({
    ls: async target => folderState(await runLs(cli, target)),
    saved: () => ready.entries().map((entry) => entry.path),
    store: (paths) => ready.store(paths),
  });
  addFlow = flow;
  // Every path that takes stored roots out by request (Remove from Doan, `doan remove`) comes here, so state keyed by
  // those roots is cleared in one place. The store reads its list before the first await.
  async function removeRoots(roots: readonly string[]): Promise<{ kind: "removed"; paths: string[] } | { kind: "unavailable" }> {
    const before = ready.entries();
    if (selections.some(item => roots.includes(item.root))) clearSelection();
    const removed = await ready.remove(roots);
    if (removed.paths.length === 0) return { kind: "unavailable" };
    rootsLeft(removed.paths, before);
    return { kind: "removed", paths: removed.paths };
  }
  // The shell accepts only the stored roots in a new order; this only checks the shape.
  handle("folders:reorder", false, (event, value: unknown) => {
    if (!fromWindow(event) || !Array.isArray(value) || value.length === 0 || !value.every(path => typeof path === "string") || new Set(value).size !== value.length) return false;
    return ready.reorder(value.map(String));
  });
  // A row or a whole card.
  handle("folders:remove", { kind: "unavailable" }, (event, value: unknown): Promise<RemoveResult> | RemoveResult => {
    if (!fromWindow(event) || typeof value !== "object" || value === null || !("paths" in value) || Object.keys(value).some(key => key !== "paths" && key !== "group") || ("group" in value && value.group !== true)) return { kind: "unavailable" };
    const paths: unknown = value.paths;
    const stored = ready.entries();
    if (!Array.isArray(paths) || paths.length === 0 || new Set(paths).size !== paths.length ||
      !paths.every(path => typeof path === "string")) return { kind: "unavailable" };
    if ("group" in value) {
      const anchor = paths.find(path => stored.some(entry => entry.path === path));
      if (!anchor) return { kind: "unavailable" };
      const current = removalGroup(stored, [anchor]);
      if (!current) return { kind: "loading" };
      if (current.length !== paths.length || current.some(root => !paths.includes(root))) return { kind: "groupChanged", paths: current };
    }
    if (!paths.every(path => stored.some(entry => entry.path === path))) return { kind: "unavailable" };
    if (conversationService.projectRemovalBusy(paths)) return { kind: "busy" };
    return removeRoots(paths.map(String)).then((removed): RemoveResult => removed.kind === "removed" ? { kind: "removed" } : removed);
  });
  const CONVERSATIONS_NOT_MOVED = "Couldn’t move this project’s conversations to the new folder. Try Locate again.";
  handle("folders:locate", { kind: "unavailable" }, async (event, value: unknown): Promise<LocateResult> => {
    const from = storedPath(value);
    if (!fromWindow(event) || from === null || !win) return { kind: "unavailable" };
    const picked = await dialog.showOpenDialog(win, { title: "Locate", properties: ["openDirectory"] });
    const path = picked.filePaths[0];
    if (picked.canceled || path === undefined) return { kind: "cancelled" };
    const judged = await flow.judge(path);
    if ("refused" in judged) return { kind: "refused", message: judged.refused };
    // The row may have been removed while the picker was open.
    if (!fromWindow(event) || storedPath(value) === null) return { kind: "unavailable" };
    // The conversations move before the old row goes: a failed move keeps it Missing, so Locate again finishes the move.
    if (judged.root !== from) {
      try { conversationService.relocate(from, judged.root); }
      catch (error) { console.error("doan: conversations not moved to the located folder", error); return { kind: "refused", message: CONVERSATIONS_NOT_MOVED }; }
    }
    // The old row leaves the list, as on Remove.
    const before = ready.entries();
    if (selections.some(item => item.root === from)) clearSelection();
    await ready.replace(from, judged.root);
    if (judged.root !== from) rootsLeft([from], before);
    return { kind: "located", root: judged.root };
  });
  // The renderer names the root only; the file a Config error selects is the one the CLI named (revealTarget), never a
  // path TS builds.
  handle("folders:reveal", undefined, (event, value: unknown) => {
    const path = storedPath(value);
    if (!fromWindow(event) || path === null) return;
    const entry = shell?.entries().find(item => item.path === path);
    electronShell.showItemInFolder(entry ? revealTarget(entry, exists) : path);
  });
  // Validated against the saved roots in main; the renderer's copy is not trusted.
  const store = createUiStateStore(join(userData, "ui-state.json"), () => ready.entries().map((entry) => entry.path), undefined, undefined, () => ready.spellings());
  uiState = store;
  const activityCache: ActivityCache = new Map();
  handle("shell:activity", null, (event, value: unknown) => {
    if (!fromWindow(event)) return null;
    const roots = parseActivityRoots(value, ready.entries().map(entry => entry.path));
    return roots === null ? null : readShellActivity(conversationStore, roots, activityCache);
  });
  // A canvas click reaches the renderer only as the canvas's own message, and the renderer gets no pointer events over
  // the canvas's out-of-process iframe, so it asks where the OS cursor is before moving focus to the canvas.
  handle("pointer:get", null, (event) => {
    if (!fromWindow(event) || win === undefined) return null;
    const cursor = screen.getCursorScreenPoint(), content = win.getContentBounds(), zoom = event.sender.getZoomFactor();
    return { x: (cursor.x - content.x) / zoom, y: (cursor.y - content.y) / zoom };
  });
  handle("ui-state:get", null, (event) => (fromWindow(event) ? store.read() : null));
  // The prototype window's composer reads Last used from the main window's saves (composerSettings.ts).
  const composerSettings = createComposerSettings({
    read: () => store.read(), preferences: () => preferences.current(), open: () => prototype.window() !== undefined,
    send: settings => prototype.send(PROTOTYPE_CHANNELS.composerChanged, settings),
  });
  // The main window's last accepted save, as it sent it: its write to disk may still wait for the debounce, and main's
  // own parse would drop a field it does not know yet.
  let lastUiSave: unknown;
  handle("ui-state:save", false, (event, value: unknown) => {
    if (!fromWindow(event) || !store.save(value)) return false;
    lastUiSave = value;
    // No root spellings: the composer settings leave out Home's last project, the one field they would change.
    void composerSettings.saved(parseUiState(JSON.stringify(value), ready.entries().map(entry => entry.path)));
    return true;
  });
  // The Settings page's preferences, notifications and About. Main fixes the URL, the notification
  // and the clipboard text; the renderer sends a change or nothing.
  handle("preferences:read", null, () => preferences.read());
  handle("buddy-intro:read", false, () => buddyIntroOpen);
  handle("buddy-intro:close", undefined, (_event, value: unknown) => {
    if (value !== undefined || !buddyIntroOpen) return;
    buddyIntroOpen = false;
    setMenu();
  });
  handle("preferences:write", null, async (_event, value: unknown) => {
    if (typeof value === "object" && value !== null && "antigravityReuseMcp" in value) {
      return { ok: false, reason: "invalid", snapshot: preferences.read() };
    }
    const reply = await preferences.update(value);
    // The choice in effect, which a refused or failed write leaves as it was.
    updates?.setAutoCheck(reply.snapshot.preferences.updates.autoCheck);
    void composerSettings.changed();
    dockIcon(windowBuddy(reply.snapshot));
    return reply;
  });
  prototypeBuddy = () => windowBuddy(preferences.read());
  // The prototype window's conversation panel (hostRequests above). Each request was allowed for the prototype role
  // only; the parsers check the role again.
  handle(PROTOTYPE_CHANNELS.showing, undefined, (_event, value: unknown, kind) => { prototypeShowing.set(kind, value); });
  // The playing frame: the main window's read (mainOnly).
  handle(PROTOTYPE_CHANNELS.playing, null, (_event, value: unknown) => value === undefined ? prototypeRelay.playingTarget() : null);
  // A chip or a main-window-only button: the main window comes forward as for a notification's click, then decides
  // what it can show (a dialog, a page lock or first run keeps everything as it is).
  handle(PROTOTYPE_CHANNELS.reveal, undefined, (_event, value: unknown, kind) => {
    const payload = parseRevealRequest(kind, value);
    const request = payload === null ? null : prototypeRevealRequest(payload, prototype.controller.playing(), indexed(), ready.entries());
    const window = win;
    if (request === null || !window || window.isDestroyed()) return;
    bringForward(window);
    window.focus();
    send(PROTOTYPE_CHANNELS.revealRequest, request);
  });
  // An index that cannot be read answers nothing rather than "not listed", which the card would draw as deleted.
  handle(PROTOTYPE_CHANNELS.conversationListed, null, (_event, value: unknown) => {
    let conversations: ScopedConversation[] | null;
    try { conversations = conversationStore.list(); } catch { conversations = null; }
    return prototypeConversationListed(value, prototype.controller.playing(), conversations);
  });
  handle(PROTOTYPE_CHANNELS.auth, null, async (_event, value: unknown) => value === undefined && authIpc ? prototypeAuthSnapshot(await authIpc.read()) : null);
  handle(PROTOTYPE_CHANNELS.entry, null, (_event, value: unknown) => {
    if (value !== undefined) return null;
    const entry = prototypeEntry(ready.entries(), prototype.controller.playing());
    prototypeEntrySent = JSON.stringify(entry);
    return entry;
  });
  handle(PROTOTYPE_CHANNELS.composer, null, (_event, value: unknown) => value === undefined ? composerSettings.read() : null);
  // The main window's remembered conversation of the playing canvas: its last save in this run, else ui-state.json as
  // the previous run left it. Only that one id leaves ui-state (conversationScope.ts prototypeRememberedConversation).
  handle(PROTOTYPE_CHANNELS.rememberedConversation, null, async (_event, value: unknown) => {
    if (value !== undefined) return null;
    const saved = lastUiSave !== undefined ? lastUiSave : await readFile(join(userData, "ui-state.json"), "utf8").then(text => JSON.parse(text) as unknown, () => null);
    return prototypeRememberedConversation(saved, prototype.controller.playing(), ready.entries());
  });
  // Last used is the main window's ui-state: it remembers the pick as its own composer's, so its next whole-file save
  // keeps it.
  handle(PROTOTYPE_CHANNELS.remember, undefined, (_event, value: unknown, kind) => {
    const choice = parseComposerChoice(kind, value);
    if (choice !== null) send(PROTOTYPE_CHANNELS.lastUsed, choice);
  });
  handle("notifications:test", null, (_event, value: unknown) => value === undefined ? notify.test() : null);
  // Windows: the header's menu button; the point is in the sender window's coordinates.
  handle("app-menu:popup", null, async (event, value: unknown) => {
    const at = menuPoint(value);
    const window = PLATFORM === "win32" && at ? BrowserWindow.fromWebContents(event.sender) : null;
    if (window && at) await popupAppMenu(window, at);
    return null;
  });
  handle("window:chrome-surface", null, (_event, value: unknown) => {
    if (PLATFORM === "win32" && (value === "panel" || value === "app") && win && !win.isDestroyed()) setCaptionSurface(win, value);
    return null;
  });
  handle("notifications:open-settings", false, async (_event, value: unknown) => {
    if (value !== undefined) return false;
    try { await electronShell.openExternal(notificationSettingsUrl(PLATFORM)); return true; } catch { return false; }
  });
  // A saved root and a listed canvas only; main reads the bytes from its cache. The prototype window asks for its
  // playing root only. Visibility is kept per window, so closing a replaced prototype window drops only its own marks.
  handle("thumbnails:get", { kind: "unavailable" }, (event, value: unknown, kind): Promise<ThumbnailReply> | ThumbnailReply => {
    if (typeof value !== "object" || value === null || Object.keys(value).length !== 3 ||
      !("root" in value) || typeof value.root !== "string" || !("path" in value) || typeof value.path !== "string" ||
      !("visible" in value) || typeof value.visible !== "boolean") return { kind: "unavailable" };
    if (kind === "prototype" && !prototypeThumbnailRoot(value.root, prototype.controller.playing())) return { kind: "unavailable" };
    return thumbs.get(value.root, value.path, value.visible, owner(event, kind));
  });
  // A prototype window that left a root still withdraws its own marks there: that changes only its share of the
  // visibility and answers nothing.
  handle("thumbnails:visible", undefined, (event, value: unknown, kind) => {
    if (typeof value !== "object" || value === null || Object.keys(value).length !== 3 ||
      !("root" in value) || typeof value.root !== "string" || !("path" in value) || typeof value.path !== "string" ||
      !("visible" in value) || typeof value.visible !== "boolean") return;
    if (kind === "prototype" && value.visible && !prototypeThumbnailRoot(value.root, prototype.controller.playing())) return;
    thumbs.visible(value.root, value.path, value.visible, owner(event, kind));
  });
  handle("sidebar:state", undefined, (event, value: unknown) => { if (fromWindow(event)) sidebarState = value; });
  handle("menu:state", undefined, (event, value: unknown) => {
    const next = parseMenuInputs(value);
    if (fromWindow(event) && next !== null) setMenuInputs(next);
  });
  handle("folders:open", null, async (event) => (fromWindow(event) ? openProject() : null));
  handle("folders:reopen", undefined, async (event, path: unknown) => {
    if (!fromWindow(event) || typeof path !== "string") return;
    await ready.reopen(path);
  });
  // Invalid input or a project that is not open clears rather than keeping an
  // older selection the human no longer sees.
  handle("selection:set", undefined, (event, value: unknown) => {
    if (!fromWindow(event)) return;
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SELECTIONS) { clearSelection(); return; }
    const validated: Selection[] = [];
    let owner: string | null = null;
    for (const item of value) {
      if (!validateSelection(item) || !isOpen(item.root)) { clearSelection(); return; }
      if (owner === null) owner = item.root;
      else if (item.root !== owner) { clearSelection(); return; }
      validated.push(item);
    }
    selections = validated;
  });
  // Main reads the shown canvas with CDP; values and token names are canvas text. A request refused for its sender or
  // shape has nothing to echo and gets a bare unavailable.
  handle("inspect:get", { ok: false, reason: "unavailable" }, async (event, value: unknown): Promise<InspectBatchReply | InspectRefused> => {
    const request = parseInspectRequest(value);
    if (!fromWindow(event) || request === null) return { ok: false, reason: "unavailable" };
    const result = inspector ? await inspector.inspect(request) : { ok: false as const, reason: "unavailable" as const };
    return { ...request, ...result } as InspectBatchReply;
  });

  const command = cliCommand(process.env, app.isPackaged, process.resourcesPath);
  // First run and Agents' Open install page: the provider's fixed install page.
  handle("setup:open-external", false, async (_event, value: unknown) => {
    const target = parseExternalTarget(value);
    if (target === null) return false;
    try { await electronShell.openExternal(INSTALL_URLS[target]); return true; } catch { return false; }
  });
  // First run and Agents' Install/Update: main picks a command, or the page, from its own tool facts.
  const openInstall = createInstallOpener({ dir: join(userData, "terminal"), openPath: path => electronShell.openPath(path), openExternal: url => electronShell.openExternal(url) });
  handle("setup:open-install", "failed", async (_event, value: unknown) => {
    const target = parseExternalTarget(value);
    return target === null ? "failed" : openInstall(target, authIpc?.toolFacts(target) ?? null);
  });
  // The canvas page reports the document its open panel shows; a malformed report reads as nothing shown.
  handle("documents:shown", undefined, (event, value: unknown) => {
    if (!fromWindow(event)) return;
    shownDocState = shownDocReport(value) ?? null;
    readState?.documentsChanged();
  });
  // A link the document iframe posted (docChannel.ts): acted on only for a page main made for that canvas's listed
  // document and committed by exactly one of the window's iframes. External links open only from main's own read of the file.
  handle("doc:link", { kind: "refused" }, async (event, value: unknown): Promise<DocLinkAnswer> => {
    const request = docLinkRequest(value);
    if (!fromWindow(event) || request === null) return { kind: "refused" };
    const doc = docOfLink(ready.entries(), request);
    const main = await windowDebugger?.mainFrame();
    if (doc === null || !main || !docFrameProven(documents.frames(), main, request.url)) return { kind: "refused" };
    const text = await ready.docText(request.url);
    const answer = docLinkDecision(request.href, doc, () => text);
    if (answer.kind !== "external") return answer;
    try { await electronShell.openExternal(answer.url); return answer; } catch { return { kind: "refused" }; }
  });
  // Links in agent replies: https only, rebuilt by main from the request.
  handle("shell:openLink", false, async (_event, value: unknown) => {
    const url = linkTarget(value);
    if (url === null) return false;
    try { await electronShell.openExternal(url); return true; } catch { return false; }
  });
  const copy = async (text: string) => {
    try { await clipboard.writeText(text); return { kind: "success" as const }; }
    catch (error) { return { kind: "error" as const, message: error instanceof Error ? error.message : String(error) }; }
  };
  // Tool facts come from AuthIpc's cache (its first read probes once); only the doan version runs the CLI.
  let lastAbout: AboutRead | null = null;
  const readAbout = async (): Promise<AboutRead> => {
    const [run, setup] = await Promise.all([runDesignSkill(command), agentSetup, authIpc?.read()]);
    const ipc = authIpc;
    const tools = ipc ? PROVIDERS.flatMap(provider => { const facts = ipc.toolFacts(provider); return facts ? [aboutTool(provider, facts)] : []; }) : null;
    lastAbout = { version: app.getVersion(), cli: aboutCli(command, run), tools, setup: { home: setup.home, items: setup.items, ...("pathAdded" in setup ? { pathAdded: setup.pathAdded } : {}) } };
    return lastAbout;
  };
  handle("about:read", null, (_event, value: unknown) => value === undefined ? readAbout() : null);
  // App updates (ARCHITECTURE §7). Eligibility is agent setup's for this bundle (on Windows, the per-user install
  // folder), asked without waiting for setup's login-shell probe, plus the release feed file; a copy that doesn't update
  // never makes an updater.
  const releaseEligibility = updateEligibility({
    isPackaged: app.isPackaged, hasFeedConfig: hasFeedConfig(process.resourcesPath),
    install: PLATFORM === "win32"
      ? windowsInstallEligibility({ exePath: process.execPath, localAppData: process.env.LOCALAPPDATA, isPackaged: app.isPackaged })
      : setupEligibility({ home: homeDirectory(), resources: process.resourcesPath, isPackaged: app.isPackaged }),
  });
  const updateService = new UpdateService({
    version: app.getVersion(),
    eligibility: releaseEligibility,
    autoCheck: preferences.current().updates.autoCheck,
    ...(PLATFORM === "win32" ? windowsUpdater() : electronUpdater()),
    gate: () => installGate(conversationService.restartHolds()),
    publish: snapshot => {
      send("update:state", snapshot);
      if (JSON.stringify(updateMenu(updateView(snapshot, Date.now()).menu, menuEnabledNow())) !== updateMenuKey) setMenu();
    },
    quit: () => app.quit(),
    relaunch: () => app.relaunch(),
    log: (message, detail) => { if (detail === undefined) console.log(message); else console.error(message, detail); },
    now: () => Date.now(),
  });
  updates = updateService;
  handle("update:get", null, (_event, value: unknown) => value === undefined ? updateService.snapshot() : null);
  handle("update:check", undefined, (_event, value: unknown) => { if (value === undefined) updateService.check(); });
  handle("update:install", null, (_event, value: unknown) => value === undefined ? updateService.install() : null);
  // Main builds the URL from the version it holds; the renderer names nothing.
  handle("update:openNotes", false, async (_event, value: unknown) => {
    const url = value === undefined ? releaseNotesUrl(updateService.snapshot()) : null;
    if (url === null) return false;
    try { await electronShell.openExternal(url); return true; } catch { return false; }
  });
  // The GitHub star card counts and asks only in a copy that updates, the release builds people install. The renderer
  // names nothing: main opens its own fixed URL, and a dismissal or the busy read carry no data.
  starPrompt = createStarPrompt({ file: join(userData, "star-prompt.json"), enabled: releaseEligibility.kind === "enabled", now: () => Date.now(), moment: moment => send("star:moment", moment) });
  const stars = starPrompt;
  handle("star:open", false, async (_event, value: unknown) => {
    if (value !== undefined) return false;
    try { await electronShell.openExternal(REPOSITORY_URL); } catch { return false; }
    stars.opened();
    return true;
  });
  // Home's credit line names one of main's fixed addresses by key, without touching the star card's state.
  handle("credit:open", false, async (_event, value: unknown) => {
    const url = creditLinkUrl(value);
    if (url === null) return false;
    try { await electronShell.openExternal(url); return true; } catch { return false; }
  });
  handle("star:dismiss", undefined, (_event, value: unknown) => { if (value === undefined) stars.dismissed(); });
  // A conversation running or waiting for an answer puts the card off.
  handle("star:busy", true, (_event, value: unknown) => {
    if (value !== undefined) return true;
    const holds = conversationService.restartHolds();
    return holds.liveTurns > 0 || holds.pendingAnswers > 0;
  });
  // Copies what About last showed, so the text matches the page.
  handle("about:copy", { kind: "stale" }, async (_event, value: unknown) => value === undefined ? copy(aboutText(lastAbout ?? await readAbout(), updateService.snapshot())) : { kind: "stale" });
  handle("onboarding:choose-folder", null, (event, value: unknown) => fromWindow(event) ? chooseFolder(value) : null);

  const bridge = createConfigBridge({
    sources,
    run: (root, args, env) => env === undefined ? runConfig(command, root, args) : runConfig(command, root, args, env),
    gitEnv,
    // Every worktree of the project shows the mode, and an unset-up one's Not set up notice depends on it.
    storageWritten: root => ready.reread(groupRoots(ready.entries(), root)),
    thumbnailWritten: root => ready.projectImageWritten(root),
    epoch: root => ready.entries().some(entry => entry.path === root && entry.kind === "list") ? ready.epoch(root) : null,
    async pick(root, kind, serve) {
      const window = win;
      if (!window || window.isDestroyed()) return null;
      const picked = await dialog.showOpenDialog(window, kind === "thumbnail" ? THUMBNAIL_DIALOG : kind === "tokenCss"
        ? { title: "Choose Token CSS", properties: ["openFile"], defaultPath: root, filters: [{ name: "CSS", extensions: ["css"] }] }
        : kind === "source" ? { title: "Choose Source Folder", properties: ["openDirectory"], defaultPath: root }
        : serve === "file" ? { title: "Add File", properties: ["openFile"], defaultPath: root }
        : serve === "folder" ? { title: "Add Folder", properties: ["openDirectory"], defaultPath: root }
        : { title: "Add File or Folder", properties: ["openFile", "openDirectory"], defaultPath: root });
      return picked.canceled ? null : picked.filePaths[0] ?? null;
    },
  });
  configBridge = bridge;
  handle("config:read", { kind: "unavailable" }, (_event, value: unknown) => bridge.read(value));
  handle("config:choose", { kind: "unavailable" }, async (event, value: unknown, kind) => {
    const choice = await bridge.choose(value);
    return senderKind(event) === kind ? choice : { kind: "unavailable" };
  });
  handle("config:write", { kind: "unavailable" }, (_event, value: unknown) => bridge.write(value));
  // A Project Settings page mounted or unmounted: a new session, and late replies of the old one answer unavailable.
  // Opening the page reads the project group again: a mode changed outside Doan shows without waiting for focus.
  handle("config:session-start", undefined, (_event, value: unknown) => {
    bridge.clear();
    if (typeof value === "object" && value !== null && "root" in value && typeof value.root === "string" && ready.entries().some(entry => entry.path === value.root)) ready.reread(groupRoots(ready.entries(), value.root));
  });
  handle("config:session-end", undefined, () => { bridge.clear(); });
  // The project image's bytes, read now, for a thumbnail root a stored folder shows (FolderEntry.projectImage.root);
  // never served, so canvases cannot reach it.
  handle("projectImage:get", null, (_event, value: unknown) => {
    const root = projectImageRequest(value);
    return root === null ? null : ready.projectImage(root);
  });

  const completed = onboardingComplete(readCompletion(userData));
  onboardingOpen = !completed;
  const launchPreferences = preferences.read();
  buddyIntroOpen = buddyIntroShown({ completed, notice: launchPreferences.notice, buddyKey: preferences.buddyKey(), onboardingOpen });
  setMenu();
  win = createWindow(windowBuddy(launchPreferences));
  onboardingReady(onboardingService);
  updateService.start();
}

// A second launch only brings the first window back, so two apps never
// overwrite each other's runtime.json.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  if (PLATFORM === "win32") {
    app.setAppUserModelId(APP_USER_MODEL_ID);
    // The installer may not register doan://, so the installed app registers itself; a dev run would register electron.exe.
    if (app.isPackaged) app.setAsDefaultProtocolClient("doan");
    for (const url of linksInArgv(process.argv)) openLinks.receive(url);
  }
  // A Windows app inherits the user's environment from Explorer; only a macOS app needs launchd's value.
  if (PLATFORM === "darwin") restoreLaunchdCaCerts(process.env, name => execFileSync("/bin/launchctl", ["getenv", name], { encoding: "utf8", timeout: 2000, maxBuffer: 64 * 1024 }));
  trustExtraCaCerts(process.env.NODE_EXTRA_CA_CERTS, path => readFileSync(path, "utf8"));
  app.whenReady().then(start).catch((error: unknown) => {
    console.error("doan: failed to start", error);
    app.exit(1);
  });
}

// Windows hands a doan:// link and the CLI's background flag to the running app as a new instance's arguments.
app.on("second-instance", (_event, argv: string[]) => {
  if (PLATFORM === "win32") {
    const links = linksInArgv(argv);
    for (const url of links) openLinks.receive(url);
    if (links.length > 0 || launchedInBackground(argv)) return;
  }
  if (win && !win.isDestroyed()) showWindow(win);
});

app.on("before-quit", (event) => {
  if (quitting) return;
  event.preventDefault();
  if (quitScheduled) return;
  // An inspector quit can interrupt a BrowserWindow constructor before its JS wrapper exists, and Electron then crashes
  // emitting its close event, so the native stack unwinds before disposal or app.quit().
  quitScheduled = true;
  // conversation:delete answers busy while quitting as while working; this lets the renderer tell the two apart. Never
  // taken back: after an aborted quit the conversations stay stopped (the service stays quitting) until a restart.
  send("app:quitting", true);
  // Accepted: onboarding saves no completion, and neither it nor the Add Projects page starts project work from here,
  // before any teardown is awaited.
  onboarding?.closeForQuit();
  addPage?.closeForQuit();
  async function quitInOrder(): Promise<void> {
    // Stop the queue before Electron closes windows so it cannot reopen
    // the capture window and block will-quit. Persist state before teardown.
    try { await conversations?.quit(); } catch (error) {
      quitScheduled = false;
      updates?.quitCancelled();
      onboarding?.reopenAfterAbortedQuit();
      addPage?.reopenAfterAbortedQuit();
      console.error("doan: conversation persistence failed during quit", error);
      return;
    }
    // MCP connector attempts are cancelled and write no result; their leases go before agent sign-in quits.
    try { await mcp?.quit(); } catch (error) {
      console.error("doan: MCP cleanup failed during quit", error);
    }
    // Usage reads are stopped and their leases released before agent sign-in quits.
    try { await usage?.quit(); } catch (error) {
      console.error("doan: usage cleanup failed during quit", error);
    }
    // After conversations: their runs hold auth leases whose working credentials are written back here.
    try { await agentAuth?.quit(); } catch (error) {
      console.error("doan: agent sign-in cleanup failed during quit", error);
    }
    // A fetch stops; a fast-forward already under way finishes, so the worktree is never left half-updated.
    try { await pulls.quit(); } catch (error) {
      console.error("doan: pull cleanup failed during quit", error);
    }
    // Each adder owns only its clones; stopping them removes their temporary directories.
    const projects = await Promise.allSettled([onboarding, addPage].map(async adder => { await adder?.quit(); }));
    for (const result of projects) {
      if (result.status === "rejected") console.error("doan: project cleanup failed during quit", result.reason);
    }
    quitting = true;
    // Accepted state goes to disk before any native teardown: a teardown that throws or crashes must not lose it.
    try { uiState?.flushSync(); canvasSeen?.flushSync(); } catch (error) {
      console.error("doan: final cleanup failed during quit", error);
    }
    try { prototype.destroyForQuit(); } catch (error) {
      console.error("doan: final cleanup failed during quit", error);
    }
    // Each step below runs on its own: a capture, render or play window opened after quit began would keep the app from quitting.
    try { cancelPendingHide(); } catch (error) {
      console.error("doan: final cleanup failed during quit", error);
    }
    try { thumbnails?.dispose(); } catch (error) {
      console.error("doan: final cleanup failed during quit", error);
    }
    try { renderer?.close(); } catch (error) {
      console.error("doan: final cleanup failed during quit", error);
    }
    try { playSessions?.quit(); } catch (error) {
      console.error("doan: final cleanup failed during quit", error);
    }
    // Restart to Update installs only here, after the save and the flush; quitting is set, so the windows the install
    // closes are not turned into hides.
    if (updates?.installPending) updates.quitAndInstall();
    else app.quit();
  }
  setImmediate(() => { void quitInOrder(); });
});
// `open -g` to a running app arrives as a reopen, which Electron emits as `activate` without activating Doan; showing
// then would activate it over the app in use. A Dock click has already made Doan active by now.
app.on("activate", () => {
  if (app.isActive() && win && !win.isDestroyed()) showWindow(win);
});

app.on("will-quit", () => {
  if (workTimer !== undefined) clearTimeout(workTimer);
  workTimer = undefined;
  uiState?.flushSync();
  canvasSeen?.flushSync();
  controlAuthority.close();
  void controlTransport?.close().catch(error => console.error("doan: control transport cleanup failed", error));
  runtime?.disposeSync();
  void shell?.dispose();
});
