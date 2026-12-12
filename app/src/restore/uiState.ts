// `<userData>/ui-state.json`. Pure and shared:
// main validates what the renderer saves, and the restore plan reads the result.

import { validProvider, type Provider } from "../main/agentAuth/types";
import { readPermissionMode, type PermissionModeId } from "../main/conversation/permissionMode";
import { parseSettingsSection, type SettingsSection } from "../renderer/settingsSections";
import { CANVAS_DIRS, canvasDir } from "../formats/canvasPath";

export interface UiView {
  scale: number;
  x: number;
  y: number;
}

export interface ShellProject {
  roots: string[];
  selectedRoot?: string;
  selectedAt?: number;
  expanded: boolean;
  // The loaded project folded by its chevron. Saved but not read back, so a relaunch shows it unfolded.
  collapsed?: boolean;
  // The sidebar groups the person closed, by fixed id; a missing one is open.
  groups?: { ds?: false; canvases?: false };
  // The sidebar folders the person opened, as repo-relative paths below a canvas directory; a missing one is closed.
  folders?: string[];
  // Sidebar sort orders, keyed by a canvas directory or a repo-relative folder below one. When the person chooses an order
  // for a key, it is stored only if it differs from what that key inherits; a missing one follows its parent (a group: last edited).
  sort?: SortOrders;
}

export type SortOrder = "name" | "name-desc" | "edited";
export type SortOrders = Record<string, SortOrder>;

export interface HomeModel {
  model: string;
  effort?: string;
}

// The Home composer's last choices on this device. Readiness and
// model lists are only known at run time, so their users ignore stale values.
export interface HomeMemory {
  lastRoot?: string;
  lastProvider?: Provider;
  models?: Partial<Record<Provider, HomeModel>>;
  // Each provider's last permission mode, apart from `models`: a mode is kept even when no model was read.
  // Default is no entry.
  permissions?: Partial<Record<Provider, PermissionModeId>>;
  // Each provider's last Fast, apart from `models` like `permissions`. Off is no entry.
  fast?: Partial<Record<Provider, true>>;
}

export interface UiState {
  shellProjects?: Record<string, ShellProject>;
  screen: "home" | "workspace";
  root?: string;
  canvas?: string;
  // The open canvas's id, so a restart follows a canvas moved while the app was closed.
  canvasId?: string;
  view?: UiView;
  expanded: Record<string, string[]>;
  lastByRoot: Record<string, { canvas: string; view: UiView }>;
  home?: HomeMemory;
  // The Settings page's last category. The page itself is not restored; only where it opens next.
  settingsSection?: SettingsSection;
  // The project conversation last shown in each root's Overview. Top-level, not in
  // `shellProjects`: those entries are rebuilt per group on every save and would drop it.
  conversationByRoot?: Record<string, string>;
  // The canvas conversation last seen on each canvas of a root (PRODUCT's Seen), by conversationCanvasKey. Written only
  // by the main window: main replaces this file on every save, so a second writer would overwrite the first.
  conversationByCanvas?: Record<string, Record<string, string>>;
  // The canvas page's conversation panel, one per device. A missing `width` is the
  // window-relative default, which only the renderer can compute.
  rightPanel?: { open: boolean; width?: number };
  // The canvas page's inspector, one per device like the conversation panel. Unlike it, a missing or unusable
  // `open` is closed: only the person opens the inspector. A missing `width` is the inspector's default.
  inspector?: { open: boolean; width?: number };
  // The canvas page's documents panel, one per device for every canvas, read like the inspector: only the person,
  // `doan open --doc` or doan_change_panels opens it, so anything but `open: true` is closed. A missing `width` is 320.
  documents?: { open: boolean; width?: number };
  // The Overview's Conversations panel, apart from the canvas panel's. Missing is
  // its default.
  overviewPanel?: { width: number };
  // The sidebar, one per device: width (missing is default; the renderer clamps it), hidden and conversations folded.
  // Only `true` is stored for the flags; each is read on its own, and with none the field is left out.
  sidebar?: { width?: number; hidden?: true; conversationsFolded?: true };
  // The canvas tool last chosen on this device. Only Hand is stored; a missing
  // field is Select.
  canvasTool?: "hand";
}

export const UI_STATE_MAX_BYTES = 64 * 1024;
// No window is wider; the renderer clamps a kept width (the panel's or the sidebar's) to its own bounds.
const RIGHT_PANEL_MAX_SAVED_WIDTH = 10_000;

// The kebab canvas id rule `doan check` enforces (`cli/internal/canvas/canvas.go` IDPattern).
export const CANVAS_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// The conversation id rule main's history files enforce (`main/conversation/io.ts`).
const CONVERSATION_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

// Broken or oversized is `null`; a bad optional field or entry drops alone, and unsaved roots drop everywhere.
// `spellings` map aliases to listed roots before that filter; scale is left unclamped for restorePlan.
export function parseUiState(text: string, savedRoots: readonly string[], spellings: ReadonlyMap<string, string> = new Map()): UiState | null {
  if (new TextEncoder().encode(text).length > UI_STATE_MAX_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const value = spellings.size > 0 ? renameUiRoots(parsed, spellings) : parsed;
  const screen = value["screen"];
  if (screen !== "home" && screen !== "workspace") return null;
  const saved = new Set(savedRoots);
  const root = typeof value["root"] === "string" && saved.has(value["root"]) ? value["root"] : undefined;
  const canvas = root !== undefined && typeof value["canvas"] === "string" && value["canvas"] !== "" ? value["canvas"] : undefined;
  const view = canvas !== undefined ? parseView(value["view"]) : undefined;
  const canvasId = canvas !== undefined && typeof value["canvasId"] === "string" && CANVAS_ID.test(value["canvasId"]) ? value["canvasId"] : undefined;
  const state: UiState = {
    screen: root === undefined ? "home" : screen,
    expanded: entries(value["expanded"], saved, (item) => (Array.isArray(item) ? item.filter((name) => typeof name === "string") : undefined)),
    lastByRoot: entries(value["lastByRoot"], saved, (item) => {
      if (!isRecord(item) || typeof item["canvas"] !== "string") return undefined;
      const itemView = parseView(item["view"]);
      return itemView === undefined ? undefined : { canvas: item["canvas"], view: itemView };
    }),
  };
  if (isRecord(value["shellProjects"])) {
    const projects: [string, ShellProject][] = [];
    for (const [key, item] of Object.entries(value["shellProjects"])) {
      if (!isRecord(item) || !Array.isArray(item.roots) || typeof item.expanded !== "boolean") continue;
      const roots = [...new Set(item.roots.filter((root): root is string => typeof root === "string" && saved.has(root)))];
      if (!roots.length) continue;
      const project: ShellProject = { roots, expanded: item.expanded };
      if (typeof item.selectedRoot === "string" && roots.includes(item.selectedRoot)) {
        project.selectedRoot = item.selectedRoot;
        if (typeof item.selectedAt === "number" && Number.isFinite(item.selectedAt) && item.selectedAt >= 0 && item.selectedAt <= 8.64e15) project.selectedAt = item.selectedAt;
      }
      const groups = parseGroups(item.groups);
      if (groups) project.groups = groups;
      const folders = parseFolders(item.folders);
      if (folders) project.folders = folders;
      const sort = parseSort(item.sort);
      if (sort) project.sort = sort;
      projects.push([key, project]);
    }
    state.shellProjects = Object.fromEntries(projects);
  }
  if (isRecord(value["conversationByRoot"])) state.conversationByRoot = entries(value["conversationByRoot"], saved, (item) => (typeof item === "string" && CONVERSATION_ID.test(item) ? item : undefined));
  if (isRecord(value["conversationByCanvas"])) state.conversationByCanvas = entries(value["conversationByCanvas"], saved, (item) => {
    if (!isRecord(item)) return undefined;
    const kept = Object.entries(item).filter((entry): entry is [string, string] => entry[0] !== "" && typeof entry[1] === "string" && CONVERSATION_ID.test(entry[1]));
    return kept.length ? Object.fromEntries(kept) : undefined;
  });
  const rightPanel = parseRightPanel(value["rightPanel"]);
  if (rightPanel !== undefined) state.rightPanel = rightPanel;
  if (isRecord(value["inspector"])) state.inspector = parseInspectorState(value["inspector"]);
  if (isRecord(value["documents"])) state.documents = parseInspectorState(value["documents"]);
  const overviewWidth = isRecord(value["overviewPanel"]) ? value["overviewPanel"]["width"] : undefined;
  if (savedWidth(overviewWidth)) state.overviewPanel = { width: overviewWidth };
  if (isRecord(value["sidebar"])) {
    const width = value["sidebar"]["width"], hidden = value["sidebar"]["hidden"] === true, folded = value["sidebar"]["conversationsFolded"] === true;
    if (savedWidth(width) || hidden || folded) state.sidebar = { ...(savedWidth(width) ? { width } : {}), ...(hidden ? { hidden: true } : {}), ...(folded ? { conversationsFolded: true } : {}) };
  }
  if (value["canvasTool"] === "hand") state.canvasTool = "hand";
  if (isRecord(value["home"])) state.home = parseHome(value["home"], saved);
  // `settingsTab` is the older field, read until `settingsSection` is saved; a stored "connections" opens About.
  const restored = (stored: unknown) => stored === "connections" ? "about" : parseSettingsSection(stored);
  const section = restored(value["settingsSection"]) ?? restored(value["settingsTab"]);
  if (section !== null) state.settingsSection = section;
  if (root !== undefined) state.root = root;
  if (canvas !== undefined) state.canvas = canvas;
  if (canvasId !== undefined) state.canvasId = canvasId;
  if (view !== undefined) state.view = view;
  return state;
}

// Rewrites every root this file keys or names from an alias to its target, on the raw value so parseUiState still
// validates it. Where both spellings hold a value the target wins; the alias only fills what it lacks.
export function renameUiRoots(value: Record<string, unknown>, aliases: ReadonlyMap<string, string>): Record<string, unknown> {
  const real = (root: unknown) => typeof root === "string" ? aliases.get(root) ?? root : root;
  const rekey = (map: unknown, merge: (kept: unknown, alias: unknown) => unknown = kept => kept): unknown => {
    if (!isRecord(map)) return map;
    const next: Record<string, unknown> = Object.fromEntries(Object.entries(map).filter(([key]) => !aliases.has(key)));
    for (const [key, item] of Object.entries(map)) {
      const to = aliases.get(key);
      if (to === undefined) continue;
      next[to] = Object.hasOwn(next, to) ? merge(next[to], item) : item;
    }
    return next;
  };
  const project = (item: unknown): unknown => !isRecord(item) ? item : {
    ...item,
    ...(Array.isArray(item.roots) ? { roots: item.roots.map(real) } : {}),
    ...("selectedRoot" in item ? { selectedRoot: real(item.selectedRoot) } : {}),
  };
  const next: Record<string, unknown> = { ...value, root: real(value["root"]) };
  if (!("root" in value)) delete next["root"];
  for (const key of ["expanded", "lastByRoot", "conversationByRoot"]) if (key in value) next[key] = rekey(value[key]);
  // Per canvas, like `shellProjects` per field: a canvas only the alias remembered keeps its conversation.
  if ("conversationByCanvas" in value) next["conversationByCanvas"] = rekey(value["conversationByCanvas"], (kept, alias) => isRecord(kept) && isRecord(alias) ? { ...alias, ...kept } : kept);
  if (isRecord(value["shellProjects"])) {
    const projects = Object.fromEntries(Object.entries(value["shellProjects"]).map(([key, item]) => [key, project(item)]));
    next["shellProjects"] = rekey(projects, (kept, alias) => isRecord(kept) && isRecord(alias) ? { ...alias, ...kept } : kept);
  }
  if (isRecord(value["home"])) next["home"] = { ...value["home"], ...("lastRoot" in value["home"] ? { lastRoot: real(value["home"]["lastRoot"]) } : {}) };
  return next;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Only a closed flag under a known id is kept; anything else reads as open.
function parseGroups(value: unknown): ShellProject["groups"] {
  if (!isRecord(value)) return undefined;
  const groups: NonNullable<ShellProject["groups"]> = {};
  if (value["ds"] === false) groups.ds = false;
  if (value["canvases"] === false) groups.canvases = false;
  return Object.keys(groups).length ? groups : undefined;
}

// A folder below a canvas directory, by the listing's segment rule (`canvasKind`).
function isFolderPath(path: unknown): path is string {
  const kind = typeof path === "string" ? canvasDir(path) : null;
  return kind !== null && (path as string).length > CANVAS_DIRS[kind].length && (path as string).slice(CANVAS_DIRS[kind].length + 1).split("/").every(segment => segment !== "" && !segment.startsWith("."));
}

// Anything but a folder is dropped.
function parseFolders(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const folders = [...new Set(value.filter(isFolderPath))];
  return folders.length ? folders : undefined;
}

const isGroupDir = (path: string) => Object.values(CANVAS_DIRS).includes(path);

// A known order under a canvas directory or a folder below one; anything else drops alone.
function parseSort(value: unknown): SortOrders | undefined {
  if (!isRecord(value)) return undefined;
  const kept = Object.entries(value).filter((entry): entry is [string, SortOrder] => (entry[1] === "name" || entry[1] === "name-desc" || entry[1] === "edited") && (isGroupDir(entry[0]) || isFolderPath(entry[0])));
  return kept.length ? Object.fromEntries(kept) : undefined;
}

// Open folders without those that left the project. Only when every worktree was read (none `null`) and none has a canvas
// below the folder, so a folder on another branch keeps its state while a different worktree is selected.
export function withoutVanishedFolders(open: string[] | undefined, worktrees: readonly (readonly { path: string }[] | null)[]): string[] | undefined {
  const read = worktrees.filter(listing => listing !== null);
  if (!open || read.length < worktrees.length) return open;
  const kept = open.filter(folder => read.some(listing => listing.some(row => row.path.startsWith(`${folder}/`))));
  return kept.length === open.length ? open : kept.length ? kept : undefined;
}

// Sort orders without the folders that left the project, by withoutVanishedFolders' rule; a group's order always stays.
export function withoutVanishedSort(sort: SortOrders | undefined, worktrees: readonly (readonly { path: string }[] | null)[]): SortOrders | undefined {
  const folders = Object.keys(sort ?? {}).filter(path => !isGroupDir(path));
  if (!sort || !folders.length) return sort;
  const kept = withoutVanishedFolders(folders, worktrees);
  if (kept === folders) return sort;
  const next = Object.fromEntries(Object.entries(sort).filter(([path]) => isGroupDir(path) || kept?.includes(path)));
  return Object.keys(next).length ? next : undefined;
}

function parseHome(value: Record<string, unknown>, saved: ReadonlySet<string>): HomeMemory {
  const home: HomeMemory = {};
  if (typeof value["lastRoot"] === "string" && saved.has(value["lastRoot"])) home.lastRoot = value["lastRoot"];
  if (validProvider(value["lastProvider"])) home.lastProvider = value["lastProvider"];
  if (isRecord(value["models"])) {
    const models: [Provider, HomeModel][] = [];
    for (const [provider, item] of Object.entries(value["models"])) {
      if (!validProvider(provider) || !isRecord(item) || !nonEmpty(item["model"])) continue;
      models.push([provider, nonEmpty(item["effort"]) ? { model: item["model"], effort: item["effort"] } : { model: item["model"] }]);
    }
    home.models = Object.fromEntries(models);
  }
  // A mode this build does not know (a later build's, or a damaged entry) reads as Default for that provider only.
  if (isRecord(value["permissions"])) {
    const permissions: [Provider, PermissionModeId][] = [];
    for (const [provider, item] of Object.entries(value["permissions"])) {
      const mode = readPermissionMode(item);
      if (validProvider(provider) && mode !== "default") permissions.push([provider, mode]);
    }
    home.permissions = Object.fromEntries(permissions);
  }
  if (isRecord(value["fast"])) {
    const fast: [Provider, true][] = [];
    for (const [provider, on] of Object.entries(value["fast"])) if (validProvider(provider) && on === true) fast.push([provider, true]);
    home.fast = Object.fromEntries(fast);
  }
  return home;
}

// Read like rightPanel, each field on its own, but anything not a boolean `open` is closed.
export function parseInspectorState(value: unknown): NonNullable<UiState["inspector"]> {
  if (!isRecord(value)) return { open: false };
  const open = value["open"] === true;
  return savedWidth(value["width"]) ? { open, width: value["width"] } : { open };
}

// Each field falls back on its own; a value with neither field usable is dropped so it reads as the default.
function parseRightPanel(value: unknown): UiState["rightPanel"] {
  if (!isRecord(value)) return undefined;
  const open = typeof value["open"] === "boolean" ? value["open"] : undefined;
  const raw = value["width"];
  const width = typeof raw === "number" && Number.isFinite(raw) && raw > 0 && raw <= RIGHT_PANEL_MAX_SAVED_WIDTH ? raw : undefined;
  if (open === undefined && width === undefined) return undefined;
  return width === undefined ? { open: open ?? true } : { open: open ?? true, width };
}

function savedWidth(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= RIGHT_PANEL_MAX_SAVED_WIDTH;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function parseView(value: unknown): UiView | undefined {
  if (!isRecord(value)) return undefined;
  const { scale, x, y } = value;
  if (typeof scale !== "number" || typeof x !== "number" || typeof y !== "number") return undefined;
  if (!Number.isFinite(scale) || !Number.isFinite(x) || !Number.isFinite(y) || scale <= 0) return undefined;
  return { scale, x, y };
}

// `Object.fromEntries` defines own properties, so a `__proto__` key could not
// reach the prototype even if a saved root were named that.
function entries<T>(value: unknown, saved: ReadonlySet<string>, read: (item: unknown) => T | undefined): Record<string, T> {
  if (!isRecord(value)) return {};
  const kept: [string, T][] = [];
  for (const [root, item] of Object.entries(value)) {
    if (!saved.has(root)) continue;
    const parsed = read(item);
    if (parsed !== undefined) kept.push([root, parsed]);
  }
  return Object.fromEntries(kept);
}

// A canvas's key in conversationByCanvas: its id, else its path (the draft key's rule), so a canvas moved under the same
// id keeps the conversation it remembered.
export function conversationCanvasKey(canvas: { path: string; id?: string }): string {
  return canvas.id ?? canvas.path;
}

// A per-root map without the removed roots, so a removed project keeps no memory until the next read prunes it.
export function withoutRoots<T>(map: Readonly<Record<string, T>>, removed: readonly string[]): Record<string, T> {
  const gone = new Set(removed);
  return Object.fromEntries(Object.entries(map).filter(([root]) => !gone.has(root)));
}

// Drops one canvas of `root` (by its remembered key) so memory does not grow past UI_STATE_MAX_BYTES, which
// would refuse every save. The same map when unchanged.
export function withoutCanvas(map: Record<string, Record<string, string>>, root: string, canvas: { path: string; id?: string }): Record<string, Record<string, string>> {
  const key = conversationCanvasKey(canvas), canvases = map[root];
  if (!canvases || !Object.hasOwn(canvases, key)) return map;
  return withoutEmpty({ ...map, [root]: Object.fromEntries(Object.entries(canvases).filter(([at]) => at !== key)) });
}
export function withoutConversation(map: Record<string, Record<string, string>>, conversationId: string): Record<string, Record<string, string>> {
  if (!Object.values(map).some(canvases => Object.values(canvases).includes(conversationId))) return map;
  return withoutEmpty(Object.fromEntries(Object.entries(map).map(([root, canvases]) => [root, Object.fromEntries(Object.entries(canvases).filter(([, id]) => id !== conversationId))])));
}
// Drops entries a read list no longer names; an unread list drops nothing, and a canvas listed without its ID keeps
// its entry (ARCHITECTURE §7 'Navigation persistence and IPC'). The same map when unchanged.
export function withoutUnlisted(map: Record<string, Record<string, string>>, listed: (root: string) => { canvases: readonly { path: string; id?: string }[] | null; conversations: readonly { conversationId: string; canvas?: { path: string } }[] | null }): Record<string, Record<string, string>> {
  const next = Object.fromEntries(Object.entries(map).map(([root, canvases]) => {
    const { canvases: rows, conversations } = listed(root);
    const keys = rows && (conversations || rows.every(row => row.id !== undefined)) ? new Set(rows.map(conversationCanvasKey)) : null, ids = conversations ? new Set(conversations.map(c => c.conversationId)) : null;
    const withoutId = new Set(rows?.filter(row => row.id === undefined).map(row => row.path));
    const atRowWithoutId = (id: string) => { const path = conversations?.find(c => c.conversationId === id)?.canvas?.path; return path !== undefined && withoutId.has(path); };
    return [root, Object.fromEntries(Object.entries(canvases).filter(([key, id]) => (!keys || keys.has(key) || atRowWithoutId(id)) && (!ids || ids.has(id))))];
  }));
  const count = (memory: Record<string, Record<string, string>>) => Object.values(memory).reduce((sum, canvases) => sum + Object.keys(canvases).length, 0);
  return count(next) === count(map) ? map : withoutEmpty(next);
}
function withoutEmpty(map: Record<string, Record<string, string>>): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.entries(map).filter(([, canvases]) => Object.keys(canvases).length > 0));
}
