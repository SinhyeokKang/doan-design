import { SlotMark } from "./SlotMark";
export { projectSlot } from "./canvasNotice";
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactElement } from "react";
import { DropdownMenu } from "radix-ui";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowDownAZ, ArrowDownToLine, ArrowDownZA, ArrowUp, Bell, Bot, CalendarArrowDown, Check, CheckCheck, ChevronDown, ChevronsDownUp, CircleMinus, Copy, Download, Ellipsis, Folder, FolderOpen, GitBranch, House, Info, LayoutGrid, MessageSquarePlus, PanelsTopLeft, Plug, Plus, Search, Settings, SlidersHorizontal, SwatchBook, Trash2 } from "lucide-react";
import type { ConversationSummary } from "../main/conversation/summary";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { ShellProject, SortOrder } from "../restore/uiState";
import { CANVAS_DIRS } from "../formats/canvasPath";
import { effectiveOrder } from "./canvasOrder";
import { contextMenu, returnMenuFocus, type MenuPoint } from "./contextMenu";
import { cardRow, ROW_ACTION_ICONS as icons, ROW_ACTION_LABELS as labels, type HomeCard, type RowAction } from "./homeCards";
import { worktreeLabel, worktreeSwitchModel } from "./worktreeSwitchModel";
import { WorktreeSwitch } from "./WorktreeSwitch";
import { projectExpanded } from "./shellNavigation";
import { ProjectImageThumb } from "./ProjectImageThumb";
import { imageRow } from "./projectImageRules";
import { rowProblem, typeaheadNext } from "./canvasTree";
import { toolShortcut } from "./canvasTool";
import { ResizeHandle } from "./ConversationPanel";
import type { PanelBounds } from "./rightPanelSize";
import { displayPath } from "./projectDisplay";
import { slotKey } from "./homeConversations";
import { canvasStem } from "./canvasRowMessages";
import type { CanvasChipComposer } from "./canvasChip";
import { beginCanvasDrag, endCanvasDrag } from "./canvasChipDrag";
import { canvasExportReason } from "./canvasRowMenu";
import { markReadState, readTargets } from "./sidebarRowActions";
import { projectSlot, type SidebarSlot as Slot } from "./canvasNotice";
import { settingsSectionsShown, type SettingsSection } from "./settingsSections";
import { LOADING_DELAY_MS } from "./ConversationThread";
import { sidebarSlot, unreadableLabel, warnedSlot, type RowSlot } from "./problemView";
import { providerLogo } from "./homeComposer";
import { storedProviderName } from "./agentAuthView";
import { statusLabel } from "./overviewConversation";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";
import { NameTip } from "./NameTip";
import { countDescription, folderArrow, folderPaths, headArrow, sidebarGroups, visibleItems, type FolderNode, type GroupId, type SidebarGroup, type SidebarItem, type SidebarNode } from "./sidebarGroups";
import { DELETE_TOOLTIP, deleteItemLabel } from "./conversationDelete";
import type { DeleteTarget } from "./ConversationDeleteDialog";
import { refocusOnActivation } from "./activationFocus";
import { useProjectDrag } from "./useProjectDrag";
import { canvasArrow, canvasDisclosure, canvasRowMark, conversationArrow, conversationRowKey, deleteFocus, listPlace, viewedCanvasConversations, type SidebarConversation } from "./sidebarConversations";
import { ariaPosition, keptOrder, pinnedRows, rowOffsets, sameLayout, visibleRange, type VirtualRow } from "./sidebarVirtual";
import { FILE_MANAGER, keyLabel, TRASH, windowPlatform } from "./windowPlatform";
import { isSecondaryPress } from "../platform/labels";

interface Props {
  // What the header's sidebar button points at with aria-controls.
  id?: string;
  // The sidebar's width handle, drawn after the sidebar as a sibling in the shell grid (see .doan-sidebar-handle).
  resize?: { width: number; bounds: PanelBounds; onResize(width: number | undefined): void; preview(width: number): void };
  cards: HomeCard[];
  projects: Record<string, ShellProject>;
  loaded: string | null;
  canvas: string | undefined;
  unlisted?: boolean;
  homeDirectory: string | null;
  search(): void;
  toggle(key: string): void;
  // The project row's chevron and ←/→: fold or unfold without moving.
  disclose(key: string): void;
  // Opens or closes a project's group; allowed while the page is locked, as project disclosure is.
  toggleGroup(key: string, group: GroupId): void;
  // Opens or closes a project's folders by path, as toggleGroup does a group.
  setFolders(key: string, paths: string[], open: boolean): void;
  // A group head's or folder row's Sort by choice; `path` is the group directory or the folder.
  sort(key: string, path: string, order: SortOrder): void;
  worktree(root: string): void;
  // `listed`: the row's conversation list shows under it, so the row carries no conversation signal and its press must
  // act as an empty slot's. Only the sidebar knows where the list shows (it can hold it under a previous canvas).
  open(root: string, row: CanvasRow, listed?: boolean): void;
  overview(root: string): void;
  action(action: RowAction, root: string): void | Promise<void>;
  remove(roots: string[]): Promise<void>;
  // Moves a project to a place among the shown cards (before card `slot`, or the end); false when nothing moved.
  reorder?(key: string, slot: number, via: "pointer" | "menu"): Promise<boolean>;
  // False while a reading root's card is not known yet: an order sent then could split its project.
  reorderable?: boolean;
  // The project menu's Project Settings: the page for the worktree the menu shows. It is a move, so a locked page shows
  // it unavailable.
  projectSettings(root: string): void;
  // On Home and the pages the sidebar marks no current project or canvas.
  home?: boolean;
  // The canvas page is shown, where a focused row leaves the tool keys to the canvas (PRODUCT §5 item 2 'Toolbar').
  toolKeys?: boolean;
  // The Home row is current only on Home itself, not on a page that shows Home's sidebar (PRODUCT §5 item 3).
  homeCurrent?: boolean;
  // The Home row above the projects.
  goHome?(): void;
  // Home-conversation states by slotKey and roots to flash after an add.
  slots?: ReadonlyMap<string, Slot>;
  highlight?: readonly string[];
  // A page holds work (Add Projects selecting or cloning; Settings or Project Settings a confirmation or a write): moves away are
  // shown unavailable (aria-disabled, kept in the focus order) and App ignores them.
  locked?: boolean;
  // Why, while locked: the unavailable menu and delete buttons give it in their tooltip and description.
  lockReason?: string | null;
  // The Settings page: the project tree gives way to its categories, a plain list of buttons; choosing one leaves focus on its row.
  // mcp: MCP Connectors is listed only while an MCP-capable agent (MCP_PROVIDERS or Antigravity) is signed in.
  settings?: { section: SettingsSection; select(section: SettingsSection): void; mcp?: boolean };
  canvasMenu: CanvasMenu;
  // A canvas row drags as a chip only where the row menu could add it (reason null); judge is App's reason for that row
  // against a composer the drag reaches. add: the menu's Add to message, returning the composer's focus for after the
  // menu closes, or null when nothing went in.
  chipDrag?: { reason(root: string, row: CanvasRow): string | null; judge(root: string, row: CanvasRow, composer: CanvasChipComposer): string | null; add(root: string, row: CanvasRow): (() => void) | null };
  // The viewed canvas's conversations under its row (PRODUCT §5 item 1).
  conversations?: SidebarConversations;
  // The project menu's Mark all as read: `saving` while a mark for the root is on its way; `mark` gets the targets fixed
  // when the item was chosen.
  markRead?: { saving(root: string): boolean; mark(root: string, canvases: string[], conversations: string[]): void };
  // The project menu's Pull of the worktree the menu shows: `item` is null where it is not drawn, else whether it is
  // unavailable and its line (the upstream, or why not); `press` answers null once the pull started, else why it cannot.
  pull?: { item(root: string): { disabled: boolean; line: string | null } | null; press(root: string): string | null };
  // The Projects heading's actions. `collapsible`: a shown row outside the kept path is unfolded; `collapsed` counts the
  // collapses App ran (button, ⌥L, View menu), each announced in the status line. Allowed while the page is locked.
  collapseAll?: { collapsible: boolean; collapsed: number; run(): void };
  // The header's Add Projects tab: a move, so a locked page shows it unavailable.
  addProjects?(): void;
}
// `shown`: the panel's conversation, or the one it would show. `bare`: slots without conversation states, for a row whose list
// carries them. `folded` is device-wide. `remove`'s `target.after`: focus after the delete, computed before the alert.
export interface SidebarConversations {
  list(root: string): readonly ConversationSummary[] | "loading" | "error";
  shown: string | null;
  seen: ReadonlySet<string>;
  now: number;
  folded: boolean;
  bare: ReadonlyMap<string, Slot>;
  fold(folded: boolean): void;
  open(root: string, row: CanvasRow, conversationId: string): void;
  remove(target: Extract<DeleteTarget, { from: "sidebar" }>, trash: HTMLElement | null): void;
}
// `blocked`: an agent works on the canvas (trashBlock), so Move to Trash is unavailable; `exporting`: that canvas's export is
// running. `trash` gets the row's button, where focus goes back when the dialog closes.
export interface CanvasMenu {
  blocked(root: string, row: CanvasRow): boolean;
  exporting(root: string, path: string): boolean;
  exportCanvas(root: string, row: CanvasRow): void;
  copyPath(root: string, row: CanvasRow): void;
  trash(root: string, row: CanvasRow, button: HTMLElement | null): void;
}
// One open menu at a time, keyed by its row; `at`: the right-clicked point, absent when its button opened it.
export type OpenMenu = { kind: "project" | "canvas" | "head" | "folder"; key: string; at?: MenuPoint };
// `canvas` and `conversation` rows hand a lost focus to their siblings, then their parent; `folder` rows to the row before
// them (recoveryKey).
export interface TreeRow { key: string; parent?: string; canvas?: boolean; conversation?: boolean; folder?: boolean }
// A menu closes when, by kind: the project menu's root left its card, or the card's selected worktree moved since it
// opened (`selected`), so its items never act for a worktree they were not drawn for; any other row's menu when its row
// left the tree or the page locked (POSTMORTEM 2026-11-01). A row menu is never judged by the project rule, which would
// close it at once.
export function staleMenu(menu: OpenMenu | null, cards: readonly HomeCard[], menuRoot: string | null, rows: readonly TreeRow[], locked: boolean, selected?: { opened: string | null; now: string | undefined }): boolean {
  if (!menu) return false;
  if (menu.kind === "project") return !cards.some(card => card.key === menu.key && card.rows.some(row => row.path === menuRoot)) || (selected !== undefined && selected.opened !== null && selected.opened !== selected.now);
  return locked || !rows.some(row => row.key === menu.key);
}
// The worktree a project row shows: the loaded one, else the saved selection, else its first.
function selectedRoot(card: HomeCard, project: ShellProject | undefined, loaded: string | null): string | undefined {
  return (card.rows.some(row => row.path === loaded) ? loaded : card.rows.some(row => row.path === project?.selectedRoot) ? project?.selectedRoot : undefined) ?? card.rows[0]?.path;
}
// On macOS a Ctrl-click is the right-click: the row's menu opens from `contextmenu`, and its click is no press. On Windows
// it is a press with Ctrl.
const contextClick = (event: MouseEvent | undefined) => event !== undefined && isSecondaryPress({ button: 0, ctrlKey: event.ctrlKey }, windowPlatform());
// When the focused row leaves the tree: a canvas row hands focus to the next row of its folder or group, else the previous,
// else its nearest parent still shown (a folder closed over it, else the head); a conversation row does the same within its
// list, else goes to its canvas row. A folder row goes to the row before it, a group head to its project row while shown.
// Any other row: the row now at its place.
export function recoveryKey(previous: readonly TreeRow[], current: readonly TreeRow[], lost: string): string | undefined {
  const index = previous.findIndex(row => row.key === lost);
  const parent = previous[index]?.parent;
  const shown = (key: string) => current.some(item => item.key === key);
  const kept = (row: TreeRow) => row.parent === parent && shown(row.key);
  if ((previous[index]?.canvas || previous[index]?.conversation) && parent !== undefined) {
    const target = previous.slice(index + 1).find(kept) ?? previous.slice(0, index).reverse().find(kept);
    if (target) return target.key;
    for (let at: string | undefined = parent; at !== undefined; at = previous.find(row => row.key === at)?.parent) if (shown(at)) return at;
  }
  if (previous[index]?.folder) {
    const before = previous.slice(0, index).reverse().find(row => shown(row.key));
    if (before) return before.key;
  }
  for (let at: string | undefined = parent; at !== undefined; at = previous.find(row => row.key === at)?.parent) if (shown(at)) return at;
  return current[Math.min(Math.max(0, index), current.length - 1)]?.key;
}
const SECTION_ICONS: Record<SettingsSection, typeof Bot> = { general: SlidersHorizontal, agents: Bot, mcp: Plug, notifications: Bell, about: Info };
// A closed group's head or folder row stands for every canvas below it, ranked as on the project row.
export function groupSlot(slots: ReadonlyMap<string, Slot>, root: string, group: { open: boolean; rows: readonly CanvasRow[] }): RowSlot | undefined {
  if (group.open) return undefined;
  const keys = group.rows.map(row => slotKey(root, row.path));
  const slot = projectSlot(new Map([...slots].filter(([key]) => keys.includes(key))), [root], []);
  return warnedSlot(slot ?? null, groupUnreadable(group)) ?? undefined;
}
// What a closed group head or folder row says of the unreadable canvases below it.
function groupUnreadable(group: { open: boolean; rows: readonly CanvasRow[] }): string | null {
  return group.open ? null : unreadableLabel(group.rows.filter(row => row.error).map(row => row.path));
}
const NO_SLOTS: ReadonlyMap<string, Slot> = new Map();
// A problem icon or the reading spinner is hidden from assistive technology; the row's description names it (PRODUCT §5
// item 1). No `tip` on a head or folder: hover gives the mark's place to the row's menu.
export function RowSlotMark({ slot, tip = true }: { slot: RowSlot | null | undefined; tip?: boolean }) {
  if (slot?.kind === "problem") {
    const Icon = slot.icon, mark = <span className="row-slot problem" aria-hidden="true"><Icon aria-hidden="true" /></span>;
    return tip ? <Tooltip><TooltipTrigger asChild>{mark}</TooltipTrigger><TooltipContent>{slot.label}</TooltipContent></Tooltip> : mark;
  }
  if (slot?.kind === "reading") return <Tooltip><TooltipTrigger asChild><span className="row-slot reading" aria-hidden="true"><span className="doan-spinner" aria-hidden="true" /></span></TooltipTrigger><TooltipContent>{slot.label}</TooltipContent></Tooltip>;
  return <SlotMark slot={slot ?? undefined} />;
}
// The roots that have been `loading` for LOADING_DELAY_MS, each timed from its own start so a root that starts later
// does not restart the others'. A root that stops loading leaves the set, so its next read waits again.
function useSlowRoots(loading: readonly string[]): ReadonlySet<string> {
  const [slow, setSlow] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const key = loading.join("\n");
  useEffect(() => {
    const roots = new Set(key ? key.split("\n") : []);
    for (const [root, timer] of timers.current) if (!roots.has(root)) { clearTimeout(timer); timers.current.delete(root); }
    for (const root of roots) if (!timers.current.has(root)) timers.current.set(root, setTimeout(() => setSlow(previous => new Set(previous).add(root)), LOADING_DELAY_MS));
    setSlow(previous => { const kept = [...previous].filter(root => roots.has(root)); return kept.length === previous.size ? previous : new Set(kept); });
  }, [key]);
  // Emptied too, so an effect run again after this cleanup (React's strict-mode remount) starts the timers again.
  useEffect(() => () => { for (const timer of timers.current.values()) clearTimeout(timer); timers.current.clear(); }, []);
  return slow;
}
interface RowMenu {
  menu: CanvasMenu; root: string; row: CanvasRow; name: string; reasonId: string; open: boolean; at: MenuPoint | null; locked: boolean; tabIndex: number;
  // The page lock's reason and its sr-only line, for the button's tooltip and description while locked.
  lock: { reason: string; id: string } | null;
  setOpen(open: boolean): void;
  rowNode(): HTMLElement | undefined;
  // The row as the list holds it now: an item chosen for a row that left the list does nothing.
  current(): CanvasRow | undefined;
  // Focus for a menu whose row left the tree while it was open.
  lostFocus(): void;
  // Add to message's reason and action (Props `chipDrag`); `afterClose` holds the composer's focus for the menu's close.
  chip: { reason: string | null; add(current: CanvasRow): (() => void) | null } | null;
  afterClose: { current: (() => void) | null };
}
// Canvas row menu: unavailable items keep `aria-disabled`, not Radix `disabled`, so arrows reach them and their reason is read
// (docs/design/onboarding.md 'Locked Back'). While locked its button is unavailable too, unlike the project menu's.
function canvasRowMenu(args: RowMenu): ReactElement {
  const { menu, root, row, locked } = args;
  const exportReason = canvasExportReason(row, menu.exporting(root, row.path), false);
  const trashReason = menu.blocked(root, row) ? "An agent is working on this canvas." : null;
  // pressJudged: the reason shown may be stale, so the press goes to `act`, which returns false to keep the menu open.
  const item = (label: string, Icon: typeof Download, reason: string | null, id: string, act: (current: CanvasRow) => boolean | void, pressJudged = false) =>
    <DropdownMenu.Item className={`doan-menu-item${reason ? " shell-menu-reasoned" : ""}`} aria-label={reason ? label : undefined} aria-disabled={reason ? true : undefined} aria-describedby={reason ? id : undefined} onSelect={event => {
      if (reason && !pressJudged) { event.preventDefault(); return; }
      const current = args.current();
      if (current && act(current) === false) event.preventDefault();
    }}><Icon aria-hidden="true" />{reason ? <span className="shell-menu-text"><span>{label}</span><small id={id} className="shell-menu-reason">{reason}</small></span> : label}</DropdownMenu.Item>;
  return contextMenu({ open: args.open, at: args.at, setOpen: args.setOpen, locked, className: "shell-canvas-menu shell-side-menu", compact: true,
    trigger: { button: <button className="doan-icon-button shell-more" aria-label={`${args.name} menu`} tabIndex={args.tabIndex} draggable={false} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}><Ellipsis aria-hidden="true" /></button>,
      tooltip: locked && args.lock ? args.lock.reason : "Canvas menu", describedBy: locked && args.lock ? args.lock.id : undefined },
    onCloseAutoFocus: event => {
      const after = args.afterClose.current;
      args.afterClose.current = null;
      if (after) { event.preventDefault(); after(); return; }
      // A dialog the menu opened owns focus (App returns it to this button when it closes), as does a control focus
      // already moved to (POSTMORTEM 2026-10-30: a dialog is found by its rendered element, not a styling class).
      const active = document.activeElement;
      if (document.querySelector('[role="dialog"], dialog[open]') || (active instanceof HTMLElement && active !== document.body && !active.closest(".shell-canvas-menu, .shell-more"))) event.preventDefault();
      else if (!args.rowNode()) { event.preventDefault(); if (document.activeElement === document.body || document.activeElement?.closest(".shell-canvas-menu")) args.lostFocus(); }
    },
    children: <>
      {/* App judges the press again; a refusal keeps the menu open and draws it again with the reason now. */}
      {args.chip && item("Add to message", MessageSquarePlus, args.chip.reason, `${args.reasonId}-add`, current => {
        args.afterClose.current = args.chip?.add(current) ?? null;
        if (args.afterClose.current) return;
        args.setOpen(true);
        return false;
      }, true)}
      {item("Copy path", Copy, null, `${args.reasonId}-copy`, current => menu.copyPath(root, current))}
      {item("Export…", Download, exportReason, `${args.reasonId}-export`, current => menu.exportCanvas(root, current))}
      {item(`Move to ${TRASH}`, Trash2, trashReason, `${args.reasonId}-trash`, current => menu.trash(root, current, args.rowNode()?.querySelector<HTMLElement>(".shell-more") ?? null))}
    </> });
}
// A group head's or folder row's menu: Sort by, the order in effect checked, inherited or not. Like the canvas row's
// button, it is unavailable while the page is locked.
interface SortMenu {
  name: string; tooltip: string; order: SortOrder; open: boolean; at: MenuPoint | null; locked: boolean; tabIndex: number;
  lock: { reason: string; id: string } | null;
  setOpen(open: boolean): void;
  choose(order: SortOrder): void;
  rowNode(): HTMLElement | undefined;
  // Focus for a menu whose row left the tree while it was open.
  lostFocus(): void;
}
const SORT_ITEMS: readonly { order: SortOrder; label: string; Icon: typeof Check }[] = [
  { order: "edited", label: "Last edited", Icon: CalendarArrowDown }, { order: "name", label: "Name (A–Z)", Icon: ArrowDownAZ }, { order: "name-desc", label: "Name (Z–A)", Icon: ArrowDownZA },
];
function sortMenu(args: SortMenu): ReactElement {
  const { locked } = args;
  return contextMenu({ open: args.open, at: args.at, setOpen: args.setOpen, locked, className: "shell-canvas-menu sort-menu shell-side-menu", compact: true,
    trigger: { button: <button className="doan-icon-button shell-more" aria-label={`${args.name} menu`} tabIndex={args.tabIndex} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}><Ellipsis aria-hidden="true" /></button>,
      tooltip: locked && args.lock ? args.lock.reason : args.tooltip, describedBy: locked && args.lock ? args.lock.id : undefined },
    onCloseAutoFocus: event => {
      const row = args.rowNode();
      if (row) { returnMenuFocus(event, row.querySelector<HTMLElement>(":scope > .shell-more")); return; }
      event.preventDefault();
      if (document.activeElement === document.body || document.activeElement?.closest(".sort-menu")) args.lostFocus();
    },
    children: <>
      <DropdownMenu.Label className="doan-menu-head">Sort by</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={args.order} aria-label="Sort by">
        {SORT_ITEMS.map(item => <DropdownMenu.RadioItem key={item.order} value={item.order} className="doan-menu-item sort-item" onSelect={() => args.choose(item.order)}>
          <item.Icon aria-hidden="true" /><span className="sort-name">{item.label}</span><span className="check-slot">{item.order === args.order && <Check className="check" aria-hidden="true" />}</span>
        </DropdownMenu.RadioItem>)}
      </DropdownMenu.RadioGroup>
    </> });
}
// Canvas paths start with `.doan/`, so a head's key never equals a canvas row's; a folder's ends in `/`, which no file's does.
const headKey = (root: string, group: GroupId) => `${root}\n#${group}`;
const folderKey = (root: string, path: string) => `${root}\n${path}/`;
const nodeKey = (root: string, node: SidebarNode) => "kind" in node ? folderKey(root, node.path) : `${root}\n${node.path}`;
// A row directly in its group keeps the markup it had without folders; styles.css reads `--sidebar-depth` for the indent.
const depthStyle = (depth: number): CSSProperties | undefined => depth > 1 ? { "--sidebar-depth": depth } as CSSProperties : undefined;
// One drawn unit of the virtual list: a row (a canvas row with its read error), an empty group's line or the conversation
// list. `pad`: the space above and below it, which the nested tree's margins gave (styles.css keeps the rows' own
// vertical margins at zero); `size`: its height until measured.
type ItemKind = "project" | "head" | "empty" | "folder" | "canvas" | "conversations";
interface Item extends VirtualRow { kind: ItemKind; card: number; group: boolean; size: number; pad: [number, number]; draw(): ReactElement }
function itemPads(items: Item[]): void {
  items.forEach((item, index) => {
    const before = items[index - 1]?.kind, last = index === items.length - 1;
    const top = item.kind === "project" ? (index ? 8 : 0) : item.kind === "head" ? (before === "project" ? 2 : before === "empty" ? 8 : 0) : item.kind === "empty" ? 2 : 0;
    const bottom = last && item.kind === "empty" ? 8 : 0;
    item.pad = [top, bottom]; item.gap = top + bottom;
  });
}
// Before the list is measured (and without a DOM) the view is taken to be this tall; the overscan is 1.5 views a side
// and a scroll redraws once it has moved half a view.
const VIEW_GUESS = 1000;
// A drawn item's content, drawn again only when `version` moves: a render that changed only the drawn range or the
// measured heights (a scroll) leaves the rows that stay drawn as they were.
const DrawnItem = memo(function DrawnItem({ draw }: { version: number; draw(): ReactElement }) { return draw(); }, (before, now) => before.version === now.version);
export function ShellSidebar(props: Props) {
  const { cards, projects, loaded, canvas } = props;
  const descriptionPrefix = useId();
  const host = useRef<HTMLElement>(null);
  const search = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const collapseHeld = useRef<HTMLButtonElement | null>(null);
  const [focused, setFocused] = useState("");
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [repairRoot, setRepairRoot] = useState<string | null>(null);
  // A Pull press main or the renderer refused since the menu opened: the menu stays open and the item says why.
  const [pullRefused, setPullRefused] = useState<{ root: string; reason: string } | null>(null);
  const menuIndex = useRef(0);
  const menuRoot = useRef<string | null>(null);
  // The selected worktree when the project menu opened.
  const menuSelected = useRef<string | null>(null);
  // Where a row menu's focus goes when its row left the tree while it was open.
  const rowMenuFocus = useRef<string | undefined>(undefined);
  const ownedFocus = useRef<string | null>(null);
  // Cancels the wait for the window's activation after a recovery made in the background.
  const activationFocus = useRef<() => void>(() => {});
  useEffect(() => () => activationFocus.current(), []);
  const previousRows = useRef<TreeRow[]>([]);
  const previousProjects = useRef<string[]>([]);
  const elements = useRef(new Map<string, HTMLElement>());
  const chevrons = useRef(new Map<string, HTMLElement>());
  const buffer = useRef({ text: "", at: 0 });
  const live = useRef(props); live.current = props;
  // The conversation list's place and order. While the pointer or focus is in the list its rows hold their order; after a
  // press on a canvas row below, the list holds its place until the pointer leaves the sidebar (POSTMORTEM 2026-11-06).
  const [sidebarPointer, setSidebarPointer] = useState(false);
  // Each hold names the canvas row whose list the pointer or focus is in, so it never passes to another canvas's list.
  const [listPointer, setListPointer] = useState<string | null>(null);
  const [listFocus, setListFocus] = useState<string | null>(null);
  // Where an unfolded list showed last, and the canvas row the pointer pressed while it stays in the sidebar.
  const placed = useRef<string | null>(null);
  // `arrived`: the press's move reached its canvas; leaving that canvas (keyboard, Back/Forward) ends the press, so a
  // later move to the same canvas never reuses it.
  const pressedRow = useRef<{ key: string; arrived: boolean } | null>(null);
  const drawn = useRef<string[] | null>(null);
  // The viewed canvas's list and what it was computed from: it reads every conversation of the root against every canvas,
  // so a render with the same inputs (a scroll, a pointer entering) reuses it. App sends a new seen set each render.
  const viewedList = useRef<{ list: unknown; root: string; path: string; canvases: readonly CanvasRow[]; seen: ReadonlySet<string>; now: number; frozen: string | null; value: SidebarConversation[] } | null>(null);
  const canvasMenuAfter = useRef<(() => void) | null>(null);
  // The element last focused in the sidebar and the orders last drawn: a sort that moves the focused row keeps its focus.
  const lastFocus = useRef<HTMLElement | null>(null);
  const drawnSort = useRef<string | null>(null);
  const rows: { key: string; parent?: string; canvas?: boolean; conversation?: boolean; folder?: boolean; level: number; name: string; activate(): void; right(alt: boolean): void; left(alt: boolean): void }[] = [];
  // Each listed canvas row on screen, for the conversation list placed under one of them.
  const canvasRows = new Map<string, { root: string; row: CanvasRow; canvases: readonly CanvasRow[]; depth: number }>();
  // Set once the rows are built: the canvas row the list sits under, whether it has a list, and the list's first row.
  let listAt: string | null = null, listFirst: string | undefined;
  // Each listed, expanded project's groups and visible rows, built once for the keyboard order and the render. `state`: the root's
  // own problem or reading state, which describes the row even while a conversation state wins the slot.
  const layouts = new Map<string, { groups: SidebarGroup[]; items: SidebarItem[]; mark: RowSlot | null; state: RowSlot | null }>();
  const slowRoots = useSlowRoots(cards.flatMap(card => card.rows.filter(row => row.kind === "loading").map(row => row.path)));
  // The virtual list: the scroller's scroll and height as last drawn, each item's measured height, and the row a focus
  // waits to be drawn for.
  const scroller = useRef<HTMLDivElement | null>(null);
  const tree = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState<number | null>(null);
  const [, setMeasures] = useState(0);
  // The row holding DOM focus (a row's own button included), drawn wherever the view is.
  const [within, setWithin] = useState<string | null>(null);
  const measured = useRef(new Map<string, number>());
  const observer = useRef<ResizeObserver | null>(null);
  const observed = useRef(new Map<string, (node: HTMLDivElement | null) => void>());
  // The list's top in the scroller's content (below the Projects heading), and the layout last drawn, for the scroll
  // anchor and the drag's blocks.
  const listTop = useRef(32);
  const model = useRef<{ items: Item[]; offsets: number[]; index: Map<string, number>; projects: number[] } | null>(null);
  const anchored = useRef<{ keys: string[]; offsets: number[] } | null>(null);
  // A row the keyboard or a recovery moved to while it was not drawn: `focused` pins it, and it takes focus once drawn.
  const pendingFocus = useRef<string | null>(null);
  // The scroll the drawn range was taken at and the view's height: a scroll redraws once it has moved half a view.
  const drawnScroll = useRef({ top: 0, view: VIEW_GUESS });
  // What a drawn item's content can read besides the drawn range and measured heights; a change draws every item again.
  // The conversation list's place is listed itself: it follows refs too (`placed`, `pressedRow`), so a scroll can move it.
  const contentVersion = useRef<{ inputs: unknown[]; count: number }>({ inputs: [], count: 0 });
  // Each drawn item's height without its pad, keyed by the item; a change redraws.
  const measure = () => {
    if (observer.current || typeof ResizeObserver === "undefined") return observer.current;
    observer.current = new ResizeObserver(entries => {
      let changed = false;
      for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.item, height = entry.contentBoxSize[0]?.blockSize ?? entry.contentRect.height;
        if (key !== undefined && Math.abs((measured.current.get(key) ?? -1) - height) >= 0.5) { measured.current.set(key, height); changed = true; }
      }
      if (changed) setMeasures(count => count + 1);
    });
    return observer.current;
  };
  // One ref callback per item, kept while it is drawn, so a redraw neither unobserves nor observes it again.
  const observe = (key: string) => {
    let callback = observed.current.get(key);
    if (callback) return callback;
    let drawn: HTMLDivElement | null = null;
    callback = node => {
      if (drawn) observer.current?.unobserve(drawn);
      drawn = node;
      if (node) measure()?.observe(node); else observed.current.delete(key);
    };
    observed.current.set(key, callback);
    return callback;
  };
  const scrollerCleanup = useRef<(() => void) | null>(null);
  // The scroller's height and the list's top follow its size; its scroll redraws the range once it has moved half a view.
  const attachScroller = useRef((node: HTMLDivElement | null) => {
    scrollerCleanup.current?.();
    scrollerCleanup.current = null;
    scroller.current = node;
    if (!node) return;
    const size = () => {
      setViewport(node.clientHeight);
      if (tree.current) listTop.current = tree.current.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop;
    };
    const onScroll = () => { if (Math.abs(node.scrollTop - drawnScroll.current.top) >= drawnScroll.current.view / 2) setScrollTop(node.scrollTop); };
    node.addEventListener("scroll", onScroll, { passive: true });
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(size);
    sizes?.observe(node);
    size();
    scrollerCleanup.current = () => { node.removeEventListener("scroll", onScroll); sizes?.disconnect(); };
  });
  useEffect(() => () => { observer.current?.disconnect(); scrollerCleanup.current?.(); }, []);
  const rowElement = (key: string) => Array.from(host.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []).find(row => row.dataset.key === key);
  // The one way a row takes focus. Chromium's focus() centres a partly hidden row; scroll only as far as it takes
  // (POSTMORTEM 2026-11-29), then draw the rows around the new place before the paint.
  const redraw = (top: number) => setScrollTop(top);
  const show = (element: HTMLElement) => {
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest" });
    if (scroller.current) setScrollTop(scroller.current.scrollTop);
  };
  // A row out of the drawn range is pinned by `focused` and focused once drawn (a layout effect below).
  const focus = (key: string | undefined) => {
    if (!key) { search.current?.focus(); return; }
    setFocused(key);
    const element = rowElement(key);
    if (element) show(element); else pendingFocus.current = key;
  };
  // A recovery from a change made outside the window (`doan remove`, `doan open`, a file change) can run in the
  // background; activation would restore focus to the row that went, so the move is made again then.
  const recover = (target: string | undefined) => {
    focus(target);
    activationFocus.current();
    activationFocus.current = refocusOnActivation(window, () => document.hasFocus(), () => {
      const element = target === undefined ? undefined : rowElement(target);
      if (element?.isConnected && document.activeElement !== element && !document.querySelector('[role="dialog"], dialog[open]')) show(element);
    });
  };
  const fallback = () => {
    const next = live.current.cards[Math.min(menuIndex.current, live.current.cards.length - 1)];
    recover(next?.key);
  };
  // A right-click (or Ctrl-click) on a row with a menu button opens that menu at the pointer; it opens nothing where the
  // button would open nothing (`locked`), and the native menu never shows on such a row. One from a menu portalled out
  // of the row (its worktree menu) reaches it through React's tree only, and is not the row's.
  const openAt = (event: MouseEvent<HTMLElement>, kind: OpenMenu["kind"], key: string, locked: boolean, before?: () => void) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.preventDefault();
    if (locked) return;
    before?.();
    setMenu({ kind, key, at: { x: event.clientX, y: event.clientY } });
  };
  useLayoutEffect(() => {
    if (menu?.kind !== "project") return;
    const card = cards.find(item => item.key === menu.key);
    const gone = staleMenu(menu, cards, menuRoot.current, [], false);
    if (!gone && !staleMenu(menu, cards, menuRoot.current, [], false, { opened: menuSelected.current, now: card && selectedRoot(card, projects[card.key], loaded) })) return;
    setMenu(null);
    // A moved selection keeps the row: the menu's close returns focus to its button.
    if (gone && (document.activeElement === document.body || document.activeElement?.closest(".shell-project-menu"))) fallback();
  }, [cards, menu, projects, loaded]);
  const keyboard = (event: KeyboardEvent, key: string) => {
    if (event.target !== event.currentTarget) return;
    const index = rows.findIndex(row => row.key === key), row = rows[index];
    if (!row) return;
    const next = event.key === "ArrowDown" ? rows[Math.min(index + 1, rows.length - 1)] : event.key === "ArrowUp" ? rows[Math.max(index - 1, 0)] : event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1) : undefined;
    if (next) { event.preventDefault(); focus(next.key); }
    else if (event.key === "ArrowRight") { event.preventDefault(); row.right(event.altKey); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); row.left(event.altKey); }
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); row.activate(); }
    else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey && !(props.toolKeys && toolShortcut(event.nativeEvent, { canvasPage: true }))) {
      const now = Date.now(); buffer.current = { text: (now - buffer.current.at < 500 ? buffer.current.text : "") + event.key.toLowerCase(), at: now };
      const match = typeaheadNext(rows.map(row => row.name), index, buffer.current.text);
      if (match !== null) { event.preventDefault(); focus(rows[match]?.key); }
    }
  };
  for (const card of cards) {
    const project: ShellProject = { ...(projects[card.key] ?? { expanded: false }), roots: card.rows.map(row => row.path) };
    const root = (card.rows.some(row => row.path === loaded) ? loaded : card.rows.some(row => row.path === project.selectedRoot) ? project.selectedRoot : undefined) ?? card.rows[0]?.path;
    const entry = card.rows.find(row => row.path === root);
    const expanded = projectExpanded(project, loaded);
    const groups = expanded && entry?.kind === "list" ? sidebarGroups(entry.canvases, project.groups, project.folders, project.sort) : [];
    const items = visibleItems(groups);
    // Every listed canvas of an expanded project is carried by its own row or its closed group's head.
    const covered = groups.flatMap(group => group.rows.map(row => slotKey(root!, row.path)));
    const slot = props.slots && projectSlot(props.slots, [entry!.path], covered);
    const slow = slowRoots.has(entry!.path);
    // A folded project row stands for its unreadable canvases; expanded, their rows or closed heads carry them.
    const unreadable = !expanded && entry!.kind === "list" ? entry!.canvases.filter(row => row.error).map(row => row.path) : [];
    const mark = sidebarSlot(entry!, card.name, slot ?? null, slow, unreadable);
    layouts.set(card.key, { groups, items, mark, state: sidebarSlot(entry!, card.name, null, slow, unreadable) });
    // A project that is not listed has no groups to fold, so its row is not expandable (no aria-expanded).
    const listed = entry!.kind === "list";
    rows.push({ key: card.key, level: 1, name: card.name, activate: () => props.toggle(card.key), right: () => { if (!listed) return; if (expanded) focus(groups[0] ? headKey(root!, groups[0].id) : card.key); else props.disclose(card.key); }, left: () => { if (listed && expanded) props.disclose(card.key); } });
    for (const item of items) {
      const group = item.group, head = headKey(root!, group.id);
      if (item.kind === "head") {
        const step = (key: "ArrowLeft" | "ArrowRight") => {
          const target = headArrow(group, key);
          if (target === "toggle") props.toggleGroup(card.key, group.id);
          else if (target === "firstRow") focus(nodeKey(root!, group.nodes[0]!));
          else if (target === "project") focus(card.key);
        };
        rows.push({ key: head, parent: card.key, level: 2, name: group.label, activate: () => props.toggleGroup(card.key, group.id), right: () => step("ArrowRight"), left: () => step("ArrowLeft") });
        continue;
      }
      const parent = item.parent === null ? head : folderKey(root!, item.parent);
      if (item.kind === "folder") {
        const folder = item.folder, key = folderKey(root!, folder.path);
        // Option reaches every folder below; focus stays on this row either way.
        const step = (arrow: "ArrowLeft" | "ArrowRight", alt: boolean) => {
          if (alt) { props.setFolders(card.key, folderPaths(folder, true), arrow === "ArrowRight"); return; }
          const action = folderArrow(folder, arrow);
          if (action === "toggle") props.setFolders(card.key, [folder.path], !folder.open);
          else if (action === "firstChild") focus(nodeKey(root!, folder.children[0]!));
          else focus(parent);
        };
        rows.push({ key, parent, folder: true, level: 2 + item.depth, name: folder.name, activate: () => props.setFolders(card.key, [folder.path], !folder.open), right: alt => step("ArrowRight", alt), left: alt => step("ArrowLeft", alt) });
        continue;
      }
      const row = item.row;
      const key = `${root}\n${row.path}`;
      if (entry!.kind === "list") canvasRows.set(key, { root: entry!.path, row, canvases: entry!.canvases, depth: item.depth });
      const step = (arrow: "ArrowLeft" | "ArrowRight") => {
        const action = canvasArrow(key === listAt, !!props.conversations?.folded, arrow);
        if (action === "unfold" || action === "fold") props.conversations?.fold(action === "fold");
        else if (action === "firstConversation") focus(listFirst);
        else if (action === "head") focus(parent);
      };
      rows.push({ key, parent, canvas: true, level: 2 + item.depth, name: canvasStem(row.path), activate: () => { pressedRow.current = null; openCanvasRow(entry!.path, row, key); }, right: () => step("ArrowRight"), left: () => step("ArrowLeft") });
    }
  }
  const conversations = props.conversations;
  const viewedKey = conversations && !props.home && !props.unlisted && loaded && canvas !== undefined && canvasRows.has(`${loaded}\n${canvas}`) ? `${loaded}\n${canvas}` : null;
  const press = pressedRow.current;
  if (press && viewedKey === press.key) press.arrived = true;
  else if (press?.arrived) pressedRow.current = null;
  const at = conversations ? listPlace(placed.current, viewedKey, rows.map(row => row.key), sidebarPointer ? pressedRow.current?.key ?? null : null) : null;
  const placedRow = at === null ? undefined : canvasRows.get(at);
  const holding = at !== null && (listPointer === at || listFocus === at);
  const listItems: SidebarConversation[] = conversations && placedRow ? (() => {
    const list = conversations.list(placedRow.root), frozen = holding ? drawn.current : null, last = viewedList.current;
    if (last && last.list === list && last.root === placedRow.root && last.path === placedRow.row.path && last.canvases === placedRow.canvases && last.now === conversations.now
      && last.frozen === (frozen?.join("\n") ?? null) && last.seen.size === conversations.seen.size && [...last.seen].every(id => conversations.seen.has(id))) return last.value;
    const value = viewedCanvasConversations(list, placedRow.root, placedRow.row.path, placedRow.canvases, conversations.seen, conversations.now, frozen);
    viewedList.current = { list, root: placedRow.root, path: placedRow.row.path, canvases: placedRow.canvases, seen: conversations.seen, now: conversations.now, frozen: frozen?.join("\n") ?? null, value };
    return value;
  })() : [];
  drawn.current = listItems.length ? listItems.map(c => c.conversationId) : null;
  if (at !== null && canvasDisclosure(true, listItems.length)) listAt = at;
  const listShown = listAt !== null && !conversations?.folded;
  placed.current = listShown ? listAt : null;
  // A list that left (folded, emptied, moved to another canvas) takes no pointerleave or blur with it.
  const owner = listShown ? listAt : null;
  if (listPointer !== null && listPointer !== owner) setListPointer(null);
  if (listFocus !== null && listFocus !== owner) setListFocus(null);
  const conversationKeys = placedRow && listShown ? listItems.map(c => conversationRowKey(placedRow.root, placedRow.row.path, c.conversationId)) : [];
  listFirst = conversationKeys[0];
  // Read at press time, when the list's place is settled; `listed` goes only to a row whose list shows.
  const chipDrag = props.chipDrag;
  const draggable = (root: string, row: CanvasRow) => !props.locked && !!chipDrag && !!row.id && chipDrag.reason(root, row) === null;
  // The reason can change after the draw (the composer's draft, an IME), so the start asks again.
  const startDrag = (event: DragEvent<HTMLElement>, root: string, row: CanvasRow) => {
    if (!chipDrag || !row.id || !draggable(root, row)) { event.preventDefault(); return; }
    beginCanvasDrag({ root, path: row.path, id: row.id, judge: composer => chipDrag.judge(root, row, composer) }, event.dataTransfer, event.currentTarget.ownerDocument);
  };
  function openCanvasRow(root: string, row: CanvasRow, key: string) { if (key === listAt && listShown) props.open(root, row, true); else props.open(root, row); }
  const openConversation = (c: SidebarConversation) => { if (!props.locked && placedRow) conversations?.open(placedRow.root, placedRow.row, c.conversationId); };
  if (listAt !== null && conversationKeys.length) {
    const canvasKey = listAt;
    const arrow = (key: "ArrowLeft" | "ArrowRight") => { if (conversationArrow(key) === "canvas") focus(canvasKey); };
    rows.splice(rows.findIndex(row => row.key === canvasKey) + 1, 0, ...listItems.map((c, index) => ({
      key: conversationKeys[index]!, parent: canvasKey, conversation: true, level: 3 + (placedRow?.depth ?? 1), name: c.heading, activate: () => openConversation(c), right: () => arrow("ArrowRight"), left: () => arrow("ArrowLeft"),
    })));
  }
  // Before the recovery below, which moves `previousRows` on: the place the vanished row had is read from them.
  useLayoutEffect(() => {
    if (!menu || menu.kind === "project" || !staleMenu(menu, cards, null, rows, !!props.locked)) return;
    rowMenuFocus.current = rows.some(row => row.key === menu.key) ? undefined : recoveryKey(previousRows.current, rows, menu.key);
    setMenu(null);
  });
  useLayoutEffect(() => {
    const lost = ownedFocus.current;
    if (lost && !rows.some(row => row.key === lost) && !document.querySelector('[role="dialog"], dialog[open]')) {
      const projectIndex = previousProjects.current.indexOf(lost);
      const target = projectIndex >= 0 ? cards[Math.min(projectIndex, cards.length - 1)]?.key : recoveryKey(previousRows.current, rows, lost);
      if (document.activeElement === document.body || !document.activeElement?.isConnected) recover(target);
      ownedFocus.current = null;
    }
    if (lost && rows.some(row => row.key === lost)) ownedFocus.current = null;
    previousRows.current = rows.map(row => ({ key: row.key, ...(row.parent !== undefined ? { parent: row.parent } : {}), ...(row.canvas ? { canvas: true } : {}), ...(row.conversation ? { conversation: true } : {}), ...(row.folder ? { folder: true } : {}) }));
    previousProjects.current = cards.map(card => card.key);
  });
  // A row waiting for focus is drawn in the commit after the one that asked (a recovery asks from a layout effect).
  useLayoutEffect(() => {
    const key = pendingFocus.current;
    if (key === null) return;
    const element = rowElement(key);
    if (element || !rows.some(row => row.key === key)) pendingFocus.current = null;
    if (element) show(element);
  });
  // Chromium's scroll anchoring cannot see rows that are not drawn (styles.css turns it off for the list): an item in view
  // keeps its place when items above it are measured, open, close or move — the item holding focus, so a row the keyboard
  // just reached stays in view while the rows around it are measured, else the first from the top. An item a data change
  // moved is never followed. While the list's top (the Projects heading) shows, the view stays. Before the sort's own
  // scroll.
  useLayoutEffect(() => {
    const node = scroller.current, now = model.current;
    if (!node || !now) return;
    const before = anchored.current;
    // A render a scroll alone caused moved nothing above the view: no layout read, and no second render (the user's
    // scroll has its own redraw from its scroll event).
    if (before && sameLayout(before, now.items, now.offsets)) return;
    anchored.current = { keys: now.items.map(item => item.key), offsets: now.offsets };
    const top = node.scrollTop - listTop.current;
    if (!before || top <= 0) return;
    anchor(node, before, now, top);
    // A shift or a clamp of half a view or more redraws the range in this frame, before the paint, not after its
    // scroll event.
    if (Math.abs(node.scrollTop - drawnScroll.current.top) >= drawnScroll.current.view / 2) redraw(node.scrollTop);
  });
  function anchor(node: HTMLElement, before: { keys: string[]; offsets: number[] }, now: { offsets: number[]; index: Map<string, number> }, top: number) {
    const kept = keptOrder(before.keys, now.index);
    let index = 0, high = before.keys.length;
    while (index < high) { const mid = (index + high) >> 1; if (before.offsets[mid + 1]! > top) high = mid; else index = mid + 1; }
    const bottom = top + node.clientHeight, candidates: number[] = [];
    const active = document.activeElement, holder = active && node.contains(active) ? active.closest<HTMLElement>("[data-item]")?.dataset.item : undefined;
    const held = holder === undefined ? -1 : before.keys.indexOf(holder);
    if (held >= 0 && before.offsets[held + 1]! > top && before.offsets[held]! < bottom) candidates.push(held);
    for (; index < before.keys.length && before.offsets[index]! < bottom; index++) candidates.push(index);
    for (const index of candidates) {
      const key = before.keys[index]!, at = now.index.get(key);
      if (at === undefined || (kept && !kept.has(key))) continue;
      const shift = now.offsets[at]! - before.offsets[index]!;
      if (Math.abs(shift) >= 0.5) node.scrollTop += shift;
      return;
    }
    // No item in view is left (a collapse took them): the scroll stays, clamped by the browser if the list got shorter.
  }
  // Moving a focused row in the DOM drops its focus to the page; after a sort it goes back, and the row is scrolled only
  // as far as it takes to show (POSTMORTEM 2026-11-29).
  const sortKey = JSON.stringify([cards.map(card => card.key), cards.flatMap(card => { const sort = projects[card.key]?.sort; return sort ? [[card.key, sort]] : []; })]);
  // Read before the commit moves rows, so a focus that was already elsewhere is never pulled back.
  const heldFocus = typeof document !== "undefined" && lastFocus.current !== null && document.activeElement === lastFocus.current;
  useLayoutEffect(() => {
    const changed = drawnSort.current !== null && drawnSort.current !== sortKey;
    drawnSort.current = sortKey;
    if (!changed) return;
    const was = lastFocus.current;
    if (heldFocus && was?.isConnected && (document.activeElement === null || document.activeElement === document.body)) was.focus({ preventScroll: true });
    const now = document.activeElement;
    if (now instanceof HTMLElement && host.current?.contains(now)) (now.closest<HTMLElement>('[role="treeitem"]') ?? now).scrollIntoView({ block: "nearest" });
  });
  // The chevron sits inside its canvas row, which stays when the chevron goes, so the row recovery never sees it; with focus on it,
  // focus would fall to the page body (POSTMORTEM 2026-11-03). Checked after the commit, when nothing else took focus.
  const chevronRef = (key: string) => (node: HTMLButtonElement | null) => {
    if (node) { chevrons.current.set(key, node); return; }
    const gone = chevrons.current.get(key);
    chevrons.current.delete(key);
    if (!gone || gone !== document.activeElement) return;
    queueMicrotask(() => {
      const now = document.activeElement;
      // A re-render replaces the ref callback too (null, then the same node): a chevron still on the page keeps focus.
      if (!now || now === document.body || !now.isConnected) elements.current.get(key)?.focus();
    });
  };
  // Add Projects keeps its place at the row's end, so focus on a Collapse all button that goes (whatever ran the collapse)
  // moves to it. A re-render detaches and attaches the same node; a button still on the page keeps focus.
  const collapseButton = (node: HTMLButtonElement | null) => {
    if (node) { collapseHeld.current = node; return; }
    const gone = collapseHeld.current;
    collapseHeld.current = null;
    if (!gone || gone !== document.activeElement) return;
    queueMicrotask(() => {
      const now = document.activeElement;
      if (!now || now === document.body || !now.isConnected) addButton.current?.focus();
    });
  };
  const rowRef = (key: string) => (node: HTMLDivElement | null) => {
    if (node) elements.current.set(key, node);
    else { if (elements.current.get(key)?.contains(document.activeElement)) ownedFocus.current = key; elements.current.delete(key); }
  };
  // A move is announced once main's list shows it; a refused one is forgotten.
  const cardKeys = cards.map(card => card.key), order = cardKeys.join("\n");
  const moved = useRef<{ key: string; before: string } | null>(null);
  const [status, setStatusLine] = useState({ text: "", seq: 0 });
  const setStatus = (text: string) => setStatusLine(previous => ({ text, seq: previous.seq + 1 }));
  const reorderable = !!props.reorder && props.reorderable !== false && !props.locked && cards.length > 1;
  const moveProject = (key: string, slot: number, via: "pointer" | "menu") => {
    if (!props.reorder) return;
    moved.current = { key, before: order };
    void props.reorder(key, slot, via).then(done => { if (!done && moved.current?.key === key) moved.current = null; });
  };
  // Each project's block (its row and the items drawn under it) in client coordinates, from the layout, drawn or not.
  const blocks = () => {
    const now = model.current, list = tree.current;
    if (!now || !list) return [];
    const top = list.getBoundingClientRect().top, end = now.offsets.at(-1)! - (now.items.at(-1)?.pad[1] ?? 0);
    return now.projects.map((at, index) => {
      const next = now.projects[index + 1];
      return { top: top + now.offsets[at]! + now.items[at]!.pad[0], bottom: top + (next === undefined ? end : now.offsets[next]!) };
    });
  };
  const collapsedCount = props.collapseAll?.collapsed ?? 0;
  const announcedCollapse = useRef(collapsedCount);
  useEffect(() => {
    if (collapsedCount === announcedCollapse.current) return;
    announcedCollapse.current = collapsedCount;
    setStatus("Projects collapsed.");
  }, [collapsedCount]);
  const drag = useProjectDrag({ host, keys: cardKeys, blocks, locked: !!props.locked, settled: !!props.reorder && props.reorderable !== false, menuOpen: menu !== null, collapsed: collapsedCount,
    drop: (key, slot) => { focus(key); moveProject(key, slot, "pointer"); } });
  useEffect(() => {
    const move = moved.current;
    if (!move || move.before === order) return;
    moved.current = null;
    const shown = live.current.cards, index = shown.findIndex(card => card.key === move.key);
    if (index >= 0) setStatus(`${shown[index]!.name} moved to position ${index + 1} of ${shown.length}.`);
  }, [order]);
  const active = rows.some(row => row.key === focused) ? focused : rows[0]?.key;
  // Explicit, since the tree is flat and only partly drawn: each item's place among its siblings over every row.
  const positions = ariaPosition(rows);
  const place = (key: string) => { const at = positions.get(key); return { "aria-setsize": at?.setsize, "aria-posinset": at?.posinset }; };
  // Radix spreads props over the aria-disabled it derives from `disabled`, so Overview repeats its own disabled state.
  const locked = props.locked || undefined;
  const lock = props.locked && props.lockReason ? { reason: props.lockReason, id: `${descriptionPrefix}-lock` } : null;
  const withHandle = (aside: ReactElement) => props.resize ? <>{aside}<ResizeHandle edge="end" className="doan-sidebar-handle" label="Resize sidebar" {...props.resize} /></> : aside;
  if (props.settings) {
    const { section, select, mcp = false } = props.settings;
    return withHandle(<aside className="side shell-side" id={props.id} ref={host} aria-label="Settings">
      <button ref={search} className="shell-search" aria-disabled={locked} onClick={props.search}><Search aria-hidden="true" />Search</button>
      <div className="shell-projects doan-scroll">
        <h2 className="shell-projects-heading">Settings</h2>
        <nav className="shell-settings-nav" aria-label="Settings">{settingsSectionsShown(mcp).map(item => {
          const Icon = SECTION_ICONS[item.id], current = item.id === section;
          return <button key={item.id} type="button" className="shell-settings-row row" aria-current={current ? "page" : undefined} aria-disabled={locked && !current ? true : undefined} onClick={() => select(item.id)}><Icon aria-hidden="true" /><span>{item.title}</span></button>;
        })}</nav>
      </div>
    </aside>);
  }
  // A conversation row: the panel shows it on press. Its Delete sits on the row's tab stop only, as the canvas row menu
  // button does, and is hidden visually at rest (POSTMORTEM 2026-11-03); an unavailable one stays reachable and reads why.
  const conversationRow = (c: SidebarConversation, index: number) => {
    const key = conversationKeys[index]!, stateId = `${descriptionPrefix}-conv-${c.conversationId}`, reasonId = `${stateId}-reason`;
    const reason = c.deletable.available ? null : c.deletable.reason, current = c.conversationId === conversations?.shown;
    const depth = placedRow?.depth ?? 1;
    return <div key={key} ref={rowRef(key)} className="shell-conv-row row" style={depthStyle(depth)} role="treeitem" aria-level={3 + depth} aria-label={c.heading} aria-describedby={stateId} aria-current={current ? "true" : undefined}
      aria-disabled={locked} tabIndex={active === key ? 0 : -1} {...place(key)} data-key={key} onFocus={() => setFocused(key)} onKeyDown={event => keyboard(event, key)} onClick={() => openConversation(c)}>
      {current && <span className="shell-conv-check" aria-hidden="true"><Check aria-hidden="true" /></span>}
      <img className="logo" src={providerLogo(c.provider)} alt="" />
      <NameTip text={c.heading}><span className="shell-conv-title">{c.heading}</span></NameTip>
      <SlotMark slot={c.slot ?? undefined} described />
      <span className="sr-only" id={stateId}>{storedProviderName(c.provider)}{c.slot && `, ${statusLabel(c.slot)}`}</span>
      <Tooltip><TooltipTrigger asChild><button type="button" className="doan-icon-button shell-more conv-trash" aria-label={deleteItemLabel(c.title)} tabIndex={active === key ? 0 : -1}
        aria-disabled={reason || locked ? true : undefined} aria-describedby={reason ? reasonId : locked && lock ? lock.id : undefined} onKeyDown={event => event.stopPropagation()} onClick={event => {
          event.stopPropagation();
          if (reason || props.locked || !placedRow || listAt === null) return;
          conversations?.remove({ conversationId: c.conversationId, root: placedRow.root, title: c.title, provider: c.provider, from: "sidebar", after: deleteFocus(conversationKeys, key, listAt), canvasRow: listAt }, event.currentTarget);
        }}><Trash2 aria-hidden="true" /></button></TooltipTrigger><TooltipContent>{reason ?? (locked && lock ? lock.reason : DELETE_TOOLTIP)}</TooltipContent></Tooltip>
      {reason && <span className="sr-only" id={reasonId}>{reason}</span>}
    </div>;
  };
  // The project menu's Mark all as read for the worktree the menu shows, judged from the rows and conversation lists the
  // sidebar draws. Chosen, the targets are read again; a worktree switched since the menu opened is not this menu's.
  const readState = (entry: FolderEntry, saving: boolean) => markReadState(readTargets(entry, props.conversations?.list(entry.path) ?? [], props.conversations?.seen ?? new Set()), saving);
  const markReadItem = (markRead: NonNullable<Props["markRead"]>, root: string, state: ReturnType<typeof markReadState>, id: string) => {
    if (!state) return null;
    const { reason } = state;
    return <DropdownMenu.Item className={`doan-menu-item${reason ? " shell-menu-reasoned" : ""}`} aria-label={reason ? "Mark all as read" : undefined} aria-disabled={reason ? true : undefined} aria-describedby={reason ? id : undefined} onSelect={event => {
      if (reason) { event.preventDefault(); return; }
      const current = live.current, entry = current.cards.flatMap(card => card.rows).find(row => row.path === root);
      const targets = entry && root === menuRoot.current ? readTargets(entry, current.conversations?.list(root) ?? [], current.conversations?.seen ?? new Set()) : null;
      if (targets?.kind === "ready" && !current.markRead?.saving(root)) markRead.mark(root, targets.canvases, targets.conversations);
    }}><CheckCheck aria-hidden="true" />{reason ? <span className="shell-menu-text"><span>Mark all as read</span><small id={id} className="shell-menu-reason">{reason}</small></span> : "Mark all as read"}</DropdownMenu.Item>;
  };
  // The line is the item's description whether it names the upstream or a reason; only a reason wraps.
  const pullMenuItem = (pull: NonNullable<Props["pull"]>, root: string, id: string) => {
    const item = pull.item(root);
    if (!item) return null;
    const refused = pullRefused?.root === root ? pullRefused.reason : null;
    const disabled = item.disabled || refused !== null, line = refused || item.line;
    return <DropdownMenu.Item className={`doan-menu-item${line ? " shell-menu-reasoned" : ""}`} aria-label={line ? "Pull" : undefined} aria-disabled={disabled || undefined} aria-describedby={line ? id : undefined} onSelect={event => {
      if (disabled || root !== menuRoot.current) { event.preventDefault(); return; }
      const reason = live.current.pull?.press(root) ?? null;
      if (reason !== null) { event.preventDefault(); setPullRefused({ root, reason }); }
    }}><ArrowDownToLine aria-hidden="true" />{line ? <span className="shell-menu-text"><span>Pull</span><small id={id} className={`shell-menu-reason${disabled ? "" : " pull-upstream"}`}>{line}</small></span> : "Pull"}</DropdownMenu.Item>;
  };
  // A group head's or folder row's Sort by menu, for the group directory or folder at `path`.
  const rowSort = (kind: "head" | "folder", project: string, key: string, path: string, sort: ShellProject["sort"]) => ({
    order: effectiveOrder(path, sort), open: menu?.kind === kind && menu.key === key, at: menu?.kind === kind && menu.key === key ? menu.at ?? null : null,
    locked: !!locked, lock, tabIndex: active === key ? 0 : -1,
    setOpen: (open: boolean) => setMenu(open ? { kind, key } : null),
    choose: (order: SortOrder) => props.sort(project, path, order),
    rowNode: () => elements.current.get(key), lostFocus: () => recover(rowMenuFocus.current),
  });
  // A folder row: a press opens or closes it as a group head does, Option with every folder below. The chevron takes the
  // folder icon's place on hover or keyboard focus and never takes focus, so it cannot drop it to the page.
  const folderRow = (project: string, root: string, folder: FolderNode, depth: number, countId: string, sort: ShellProject["sort"]) => {
    const key = folderKey(root, folder.path);
    const toggle = (alt: boolean) => props.setFolders(project, folderPaths(folder, alt), !folder.open);
    const unreadable = groupUnreadable(folder), unreadableId = `${countId}-unreadable`;
    return <div key={key} ref={rowRef(key)} className="shell-folder-row row" style={depthStyle(depth)} role="treeitem" data-key={key} aria-label={folder.name} aria-describedby={unreadable ? `${countId} ${unreadableId}` : countId} aria-disabled={locked} aria-level={2 + depth} aria-expanded={folder.open}
      tabIndex={active === key ? 0 : -1} {...place(key)} onFocus={event => { if (event.target === event.currentTarget) setFocused(key); }} onKeyDown={event => keyboard(event, key)} onClick={event => { if (!contextClick(event)) toggle(event.altKey); }}
      onContextMenu={event => openAt(event, "folder", key, !!locked)}>
      <span className="shell-lead folder-lead">{folder.open ? <FolderOpen className="folder-icon" aria-hidden="true" /> : <Folder className="folder-icon" aria-hidden="true" />}
        <button type="button" className="shell-disclosure" aria-label={`${folder.open ? "Collapse" : "Expand"} ${folder.name}`} tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); if (!contextClick(event)) toggle(event.altKey); }}><ChevronDown aria-hidden="true" /></button></span>
      <NameTip text={folder.name}><span className="shell-folder-name">{folder.name}</span></NameTip>
      <span className="doan-chip shell-group-count" data-ui-variant="translucent" aria-hidden="true">{folder.rows.length}</span>
      <RowSlotMark slot={groupSlot(props.slots ?? NO_SLOTS, root, folder)} tip={false} />
      {sortMenu({ ...rowSort("folder", project, key, folder.path, sort), name: folder.name, tooltip: "Folder menu" })}
      <span id={countId} className="sr-only">{countDescription(folder.rows.length)}</span>
      {unreadable && <span id={unreadableId} className="sr-only">{unreadable}</span>}
    </div>;
  };
  // The tree as one flat list of items, each in a wrapper that holds its pad and is measured; only the items near the
  // view and the pinned ones are drawn, spacers standing for the rest.
  const items: Item[] = [];
  const add = (key: string, kind: ItemKind, card: number, group: boolean, size: number, draw: () => ReactElement) => { items.push({ key, kind, card, group, size, gap: 0, pad: [0, 0], draw }); };
  const projectItems: number[] = [];
  const listItem = listAt === null ? null : `${listAt}#conversations`;
  cards.forEach((card, index) => {
    const project: ShellProject = { ...(projects[card.key] ?? { expanded: false }), roots: card.rows.map(row => row.path) };
    const selected = selectedRoot(card, project, loaded);
    const entry = card.rows.find(row => row.path === selected) ?? card.rows[0]!;
    const expanded = projectExpanded(project, loaded), current = !props.home && card.rows.some(row => row.path === loaded);
    const layout = layouts.get(card.key) ?? { groups: [], items: [], mark: null, state: null };
    const listed = entry.kind === "list", stateId = `${descriptionPrefix}-${index}-state`;
    const worktrees = worktreeSwitchModel(card.rows, entry.path, props.homeDirectory, undefined, props.slots);
    const projectMenu = menu?.kind === "project" && menu.key === card.key;
    const menuEntry = (projectMenu && card.rows.find(row => row.path === repairRoot)) || entry;
    const menuInfo = cardRow(menuEntry, loaded, null);
    const target = () => live.current.cards.find(item => item.key === card.key)?.rows.find(row => row.path === menuEntry.path);
    const run = (action: () => void) => { if (target()) action(); };
    const openingProject = () => { setRepairRoot(null); setPullRefused(null); menuIndex.current = index; menuRoot.current = entry.path; menuSelected.current = entry.path; };
    projectItems.push(items.length);
    add(card.key, "project", index, false, 32, () =>
          <div ref={rowRef(card.key)} onPointerDown={event => drag.onPointerDown(event, card.key)} className={`shell-project-row row${card.rows.some(row => props.highlight?.includes(row.path)) ? " flash" : ""}`} role="treeitem" data-key={card.key} aria-label={card.name} aria-describedby={layout.state ? stateId : undefined} aria-disabled={locked} aria-level={1} aria-expanded={listed ? expanded : undefined} aria-current={current && !canvas && !props.unlisted ? "location" : undefined} tabIndex={active === card.key ? 0 : -1} {...place(card.key)} onFocus={event => { if (event.target === event.currentTarget) setFocused(card.key); }} onKeyDown={event => keyboard(event, card.key)} onClick={event => { if (!drag.consumeClick() && !contextClick(event)) props.toggle(card.key); }}
            onContextMenu={event => openAt(event, "project", card.key, false, openingProject)}>
            {/* The chevron takes the thumbnail's place on hover and focus; tabIndex -1 because the row is the tree's stop and ←/→ fold it. */}
            <span className="shell-lead"><ProjectImageThumb name={card.name} root={imageRow(card.rows)?.path} />
              {listed && <button type="button" className="shell-disclosure" aria-label={`${expanded ? "Collapse" : "Expand"} ${card.name}`} tabIndex={-1} onClick={event => { event.stopPropagation(); if (!contextClick(event)) props.disclose(card.key); }}><ChevronDown aria-hidden="true" /></button>}</span>
            <NameTip text={card.name}><span className="shell-project-name">{card.name}</span></NameTip>
            {worktrees && <WorktreeSwitch sidebar model={worktrees} reason={lock?.reason ?? null}
              tabIndex={active === card.key ? 0 : -1} onWorktree={props.worktree} recovery={{ action: props.action, projectSettings: props.projectSettings }} />}
            <RowSlotMark slot={layout.mark} />
            {layout.state && <span id={stateId} className="sr-only">{layout.state.label}</span>}
            {contextMenu({ open: projectMenu, at: projectMenu ? menu.at ?? null : null, className: "shell-project-menu shell-side-menu",
              setOpen: open => { setMenu(open ? { kind: "project", key: card.key } : null); if (open) openingProject(); },
              trigger: { button: <button className="doan-icon-button shell-more" aria-label={`${card.name} menu`} tabIndex={active === card.key ? 0 : -1} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}><Ellipsis aria-hidden="true" /></button>, tooltip: "Project menu" },
              onCloseAutoFocus: event => {
                const active = document.activeElement;
                if (document.querySelector('[role="dialog"], dialog[open]') || (active instanceof HTMLElement && active !== document.body && !active.closest(".shell-project-menu, .shell-more"))) event.preventDefault();
                else if (!live.current.cards.some(item => item.key === card.key)) { event.preventDefault(); if (document.activeElement === document.body || document.activeElement?.closest(".shell-project-menu")) fallback(); }
              },
              children: <>
                <DropdownMenu.Label className="doan-menu-head">Worktrees</DropdownMenu.Label>
                {card.rows.map(row => {
                  const slot = props.slots && projectSlot(props.slots, [row.path], []);
                  const Icon = row.path === menuEntry.path ? Check : GitBranch;
                  return <DropdownMenu.Item aria-description={slot?.label} className="doan-menu-item shell-worktree" aria-current={row.path === menuEntry.path ? "true" : undefined} aria-disabled={locked} key={row.path} onSelect={event => {
                    const current = live.current.cards.find(item => item.key === card.key)?.rows.find(item => item.path === row.path);
                    if (!current) return;
                    if (current.kind === "list" || current.kind === "loading") props.worktree(current.path);
                    else { event.preventDefault(); setRepairRoot(current.path); menuRoot.current = current.path; }
                  }}>
                    <Icon aria-hidden="true" /><span><span>{worktreeLabel(row)}</span><small>{displayPath(row.path, props.homeDirectory)}</small></span>
                    <SlotMark slot={slot} described />
                  </DropdownMenu.Item>;
                })}
                <DropdownMenu.Separator className="doan-menu-sep" />
                <DropdownMenu.Item className="doan-menu-item" aria-disabled={locked} onSelect={() => run(() => props.overview(menuEntry.path))}><LayoutGrid />Overview</DropdownMenu.Item>
                {props.markRead && projectMenu && markReadItem(props.markRead, menuEntry.path, readState(menuEntry, props.markRead.saving(menuEntry.path)), `${descriptionPrefix}-${index}-read`)}
                {props.pull && projectMenu && pullMenuItem(props.pull, menuEntry.path, `${descriptionPrefix}-${index}-pull`)}
                <DropdownMenu.Item className="doan-menu-item" onSelect={() => run(() => void props.action("showInFinder", menuEntry.path))}><FolderOpen />Show in {FILE_MANAGER}</DropdownMenu.Item>
                <DropdownMenu.Item className="doan-menu-item" aria-disabled={locked} onSelect={() => run(() => props.projectSettings(menuEntry.path))}><Settings />Project Settings</DropdownMenu.Item>
                <DropdownMenu.Separator className="doan-menu-sep" />
                {([["Move Up", ArrowUp, index === 0, index - 1], ["Move Down", ArrowDown, index === cards.length - 1, index + 2]] as const).map(([label, Icon, end, slot]) =>
                  <DropdownMenu.Item key={label} className="doan-menu-item" aria-disabled={!reorderable || end ? true : undefined} onSelect={() => { if (reorderable && !end) moveProject(card.key, slot, "menu"); }}><Icon aria-hidden="true" />{label}</DropdownMenu.Item>)}
                <DropdownMenu.Separator className="doan-menu-sep" />
                {menuInfo.actions.filter(action => action !== "remove" && action !== "showInFinder").map(action => {
                  const Icon = icons[action];
                  return <DropdownMenu.Item className="doan-menu-item" key={action} onSelect={() => run(() => void props.action(action, menuEntry.path))}>{Icon && <Icon />}{labels[action]}</DropdownMenu.Item>;
                })}
                <DropdownMenu.Item className="doan-menu-item" onSelect={() => {
                  const current = live.current.cards.find(item => item.key === card.key);
                  if (current) void props.remove(current.rows.map(row => row.path));
                }}><CircleMinus />Remove from Doan</DropdownMenu.Item>
              </> })}
          </div>);
    if (!expanded || !listed) return;
    for (const group of layout.groups) {
      const key = headKey(entry.path, group.id), countId = `${descriptionPrefix}-${index}-${group.id}`;
      const Icon = group.id === "ds" ? SwatchBook : PanelsTopLeft;
      const unreadable = groupUnreadable(group), unreadableId = `${countId}-unreadable`;
      add(key, "head", index, true, 32, () =>
        <div ref={rowRef(key)} className="shell-group-head row" role="treeitem" data-key={key} aria-label={group.label} aria-describedby={unreadable ? `${countId} ${unreadableId}` : countId} aria-disabled={locked} aria-level={2} aria-expanded={group.open} tabIndex={active === key ? 0 : -1} {...place(key)} onFocus={event => { if (event.target === event.currentTarget) setFocused(key); }} onKeyDown={event => keyboard(event, key)} onClick={event => { if (!contextClick(event)) props.toggleGroup(card.key, group.id); }}
          onContextMenu={event => openAt(event, "head", key, !!locked)}><ChevronDown aria-hidden="true" /><span className="shell-group-label">{group.label}</span><span className="doan-chip shell-group-count" data-ui-variant="translucent" aria-hidden="true">{group.rows.length}</span><RowSlotMark slot={groupSlot(props.slots ?? NO_SLOTS, entry.path, group)} tip={false} />
          {sortMenu({ ...rowSort("head", card.key, key, CANVAS_DIRS[group.id], project.sort), name: group.label, tooltip: "Group menu" })}
          <span id={countId} className="sr-only">{countDescription(group.rows.length)}</span>{unreadable && <span id={unreadableId} className="sr-only">{unreadable}</span>}</div>);
      if (!group.open) continue;
      if (!group.nodes.length) { add(`${key}#empty`, "empty", index, true, 42, () => <p className="shell-empty">{group.empty}</p>); continue; }
      // Description ids by visible order within the group.
      const order = new Map(layout.items.filter(item => item.kind !== "head" && item.group === group).map((item, index) => [item.kind === "folder" ? folderKey(entry.path, item.folder.path) : `${entry.path}\n${item.kind === "canvas" ? item.row.path : ""}`, index]));
      const canvasItem = (row: CanvasRow, depth: number, descriptionId: string) => {
        const key = `${entry.path}\n${row.path}`, problem = rowProblem(row), name = canvasStem(row.path);
        // The canvas row the conversation list sits under: its icon gives way to the chevron on hover or keyboard focus, and its slot drops
        // the signals the list's rows carry. The chevron never takes focus, so it cannot drop it to the page.
        const here = key === listAt, folded = !!conversations?.folded;
        const conversationSlot = here && conversations ? canvasRowMark(props.slots ?? new Map(), conversations.bare, key, !folded) : props.slots?.get(slotKey(entry.path, row.path));
        const slot = warnedSlot(conversationSlot ?? null, problem?.sentence ?? null);
        add(key, "canvas", index, true, 32, () => <div ref={rowRef(key)} className="shell-canvas-row row" style={depthStyle(depth)} aria-describedby={problem ? descriptionId : undefined} aria-label={name} data-key={key} role="treeitem" aria-disabled={locked} aria-level={2 + depth} aria-current={!props.home && entry.path === loaded && row.path === canvas && !props.unlisted ? "location" : undefined} aria-expanded={here ? !folded : undefined} tabIndex={active === key ? 0 : -1} {...place(key)} onFocus={() => setFocused(key)} onKeyDown={event => keyboard(event, key)} onClick={event => { if (contextClick(event)) return; pressedRow.current = { key, arrived: false }; openCanvasRow(entry.path, row, key); }}
          onContextMenu={event => openAt(event, "canvas", key, !!locked)}
          draggable={draggable(entry.path, row)} onDragStart={event => startDrag(event, entry.path, row)} onDragEnd={endCanvasDrag}>
          {here ? <span className="shell-lead canvas-lead"><Icon className="canvas-icon" aria-hidden="true" /><button ref={chevronRef(key)} type="button" className="shell-disclosure" aria-label={`${folded ? "Expand" : "Collapse"} ${name}`} tabIndex={-1} draggable={false}
            onMouseDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); if (!contextClick(event)) conversations?.fold(!folded); }}><ChevronDown aria-hidden="true" /></button></span> : <Icon aria-hidden="true" />}
          <NameTip text={name}><span>{name}</span></NameTip><RowSlotMark slot={slot} />
          {canvasRowMenu({ menu: props.canvasMenu, root: entry.path, row, name, reasonId: descriptionId, open: menu?.kind === "canvas" && menu.key === key, at: menu?.kind === "canvas" && menu.key === key ? menu.at ?? null : null, locked: !!locked, lock, tabIndex: active === key ? 0 : -1,
            setOpen: open => setMenu(open ? { kind: "canvas", key } : null), rowNode: () => elements.current.get(key),
            current: () => { const listed = live.current.cards.flatMap(item => item.rows).find(item => item.path === entry.path); return listed?.kind === "list" ? listed.canvases.find(item => item.path === row.path) : undefined; },
            lostFocus: () => recover(rowMenuFocus.current), afterClose: canvasMenuAfter,
            chip: chipDrag ? { reason: chipDrag.reason(entry.path, row), add: current => chipDrag.add(entry.path, current) } : null })}
          {problem && <span className="sr-only" id={descriptionId}>{problem.sentence}</span>}</div>);
        // The list is the canvas row's sibling, so the row's own focus rules and press never reach it.
        if (here && listShown) add(`${key}#conversations`, "conversations", index, true, 32 * listItems.length, () =>
          <div role="group" className="shell-conv-list" aria-label="Conversations" onPointerEnter={() => setListPointer(key)} onPointerLeave={() => setListPointer(null)}
            onFocus={() => setListFocus(key)} onBlur={event => { if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) setListFocus(null); }}>{listItems.map(conversationRow)}</div>);
      };
      const level = (nodes: readonly SidebarNode[], depth: number) => {
        for (const node of nodes) {
          if (!("kind" in node)) { canvasItem(node, depth, `${countId}-${order.get(`${entry.path}\n${node.path}`)}`); continue; }
          const key = folderKey(entry.path, node.path);
          add(key, "folder", index, true, 32, () => folderRow(card.key, entry.path, node, depth, `${countId}-${order.get(key)}`, project.sort));
          if (node.open) level(node.children, depth + 1);
        }
      };
      level(group.nodes, 1);
    }
  });
  itemPads(items);
  const offsets = rowOffsets(items, measured.current, item => item.size);
  const itemIndex = new Map(items.map((item, index) => [item.key, index]));
  model.current = { items, offsets, index: itemIndex, projects: projectItems };
  // The drawn range around the view, and the pinned items wherever they are. A conversation row is drawn with its list.
  const view = viewport ?? VIEW_GUESS;
  drawnScroll.current = { top: scrollTop, view };
  const range = visibleRange(offsets, scrollTop - listTop.current, view, view * 1.5);
  const itemOf = (key: string) => listItem !== null && conversationKeys.includes(key) ? listItem : key;
  const pinned = pinnedRows({ roving: active && itemOf(active), focused: within && itemOf(within), menu: menu && itemOf(menu.key), dragged: drag.view?.key, viewed: [viewedKey, listAt, listItem].filter((key): key is string => key !== null) });
  const drawnIndexes = [...new Set([...Array.from({ length: range.end - range.start }, (_, index) => range.start + index), ...[...pinned].flatMap(key => { const at = itemIndex.get(key); return at === undefined ? [] : [at]; })])].sort((a, b) => a - b);
  const draggedCard = drag.view ? cards.findIndex(card => card.key === drag.view!.key) : -1;
  const contentInputs = [props, focused, menu, repairRoot, pullRefused, sidebarPointer, listPointer, listFocus, within, status, drag.view, slowRoots, listAt];
  if (contentInputs.some((input, index) => !Object.is(input, contentVersion.current.inputs[index]))) contentVersion.current = { inputs: contentInputs, count: contentVersion.current.count + 1 };
  const drawnItems: ReactElement[] = [];
  let drawnEnd = 0;
  for (const at of drawnIndexes) {
    const item = items[at]!;
    if (offsets[at]! > drawnEnd) drawnItems.push(<div key={`gap ${item.key}`} className="shell-tree-gap" style={{ height: offsets[at]! - drawnEnd }} aria-hidden="true" />);
    drawnItems.push(<div key={item.key} ref={observe(item.key)} data-item={item.key} className={`shell-tree-item${item.kind === "project" ? " shell-project" : ""}${item.group ? " shell-group" : ""}${item.card === draggedCard ? " is-drag-source" : ""}`}
      style={item.pad[0] || item.pad[1] ? { paddingTop: item.pad[0] || undefined, paddingBottom: item.pad[1] || undefined } : undefined}><DrawnItem version={contentVersion.current.count} draw={item.draw} /></div>);
    drawnEnd = offsets[at + 1]!;
  }
  if (offsets.at(-1)! > drawnEnd) drawnItems.push(<div key="gap end" className="shell-tree-gap" style={{ height: offsets.at(-1)! - drawnEnd }} aria-hidden="true" />);
  // The insertion line, centred in the gap before its place (the first project's is the 8px under the heading), or 4px
  // under the last block at the end.
  const lineSlot = drag.view?.slot ?? null;
  const lineTop = lineSlot === null || !projectItems.length ? null
    : lineSlot < projectItems.length ? offsets[projectItems[lineSlot]!]! + (lineSlot ? items[projectItems[lineSlot]!]!.pad[0] / 2 : -4)
    : offsets.at(-1)! - (items.at(-1)?.pad[1] ?? 0) + 4;
  return withHandle(<aside className="side shell-side" id={props.id} ref={host} aria-label="Projects" onFocus={event => {
    if (!(event.target instanceof HTMLElement)) return;
    lastFocus.current = event.target;
    const row = event.target.closest<HTMLElement>('[role="treeitem"]')?.dataset.key ?? null;
    if (row !== within) setWithin(row);
  }} onPointerEnter={() => setSidebarPointer(true)} onPointerLeave={() => { pressedRow.current = null; setSidebarPointer(false); }}>
    <button ref={search} className="shell-search" aria-disabled={locked} onClick={props.search}><Search aria-hidden="true" />Search</button>
    <button type="button" className="shell-home-row row" aria-current={props.homeCurrent ? "page" : undefined} aria-disabled={locked} onClick={() => props.goHome?.()}><House aria-hidden="true" /><span>Home</span></button>
    {lock && <span className="sr-only" id={lock.id}>{lock.reason}</span>}
    <div ref={attachScroller.current} className="shell-projects doan-scroll">
      <div className="shell-projects-head">
        <h2 className="shell-projects-heading">Projects</h2>
        {props.collapseAll?.collapsible && <Tooltip><TooltipTrigger asChild>
          <button ref={collapseButton} type="button" className="doan-icon-button shell-projects-action" data-ui-size="xs" aria-label="Collapse all projects" onClick={() => props.collapseAll?.run()}><ChevronsDownUp aria-hidden="true" /></button>
        </TooltipTrigger><TooltipContent className="has-key">Collapse all projects<span className="doan-kbd" data-ui-variant="on-prominent" data-ui-size="sm">{keyLabel("⌥L")}</span></TooltipContent></Tooltip>}
        {props.addProjects && <Tooltip><TooltipTrigger asChild>
          <button ref={addButton} type="button" className="doan-icon-button shell-projects-action" data-ui-size="xs" aria-label="Add Projects" aria-disabled={locked} aria-describedby={locked && lock ? lock.id : undefined} onClick={() => { if (!props.locked) props.addProjects?.(); }}><Plus aria-hidden="true" /></button>
        </TooltipTrigger><TooltipContent>{locked && lock ? lock.reason : "Add Projects"}</TooltipContent></Tooltip>}
      </div>
      <div ref={tree} role="tree" className="shell-tree" aria-label="Projects and canvases">
        {drawnItems}
        {lineTop !== null && <div className="project-drop-line" style={{ top: lineTop }} aria-hidden="true" />}
      </div>
    </div>
    <div className="sr-only" role="status"><span key={status.seq}>{status.text}</span></div>
    {drag.view && createPortal(<>
      <div className="project-drag-cover" aria-hidden="true" />
      {(() => {
        const card = cards.find(item => item.key === drag.view!.key);
        return card && <div ref={drag.ghost} className="project-drag-ghost" aria-hidden="true" style={{ left: drag.view.left, top: drag.view.top, width: drag.view.width }}>
          <ProjectImageThumb name={card.name} root={imageRow(card.rows)?.path} /><span className="shell-project-name">{card.name}</span></div>;
      })()}
    </>, document.body)}
  </aside>);
}
