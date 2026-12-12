import type { AnchorsMessage, PinGeometry, TargetCandidates, CanvasFrameRect, ContextMessage, PickedMessage, PickStartedMessage, TextRangeMessage, TextHitMessage, ElementTreeAnchor, ElementTreeMessage, FindMatch, FindMessage, SelectionDragStartMessage, SelectionDragMoveMessage, SelectionDragEndMessage } from "./canvasMessage";
import type { Anchor } from "../main/conversation/types";
import type { Selection } from "../formats/types";
import type { ViewCommand } from "../main/index";
import type { ControlViewChange, ControlSelectionChange } from "../main/controlOperations";
import type { CanvasRow, FolderEntry } from "../main/view";
import { acceptCanvasMessage, type CanvasRect, type LayoutMessage, type SelectionMessage } from "./canvasMessage";
import { canvasAtHref, canvasViewUpdate, heightSettled, INITIAL_HEIGHT, layoutHeight, sameDocument, TrashMarks, type OpenCanvas } from "./canvasView";
import { switchTarget } from "./switchTarget";
import { emptyViewMemory, forgetPath, initialView, movedViewMemory, prunedViewMemory, shouldRecord, showsAnyFrame, type RememberedView, type ViewMemory } from "./viewMemory";
import { bubbleAction, type BubbleAction } from "./bubbleItems";
import { sizeBubblePlay } from "./prototypePlay";
import { focusThroughActivation } from "./activationFocus";
import { acceptSelectionMessage, anchorRequests, canvasPx, editableTarget, escapeAction, lastSelection, mainSelection, SELECTION_CAP_TEXT, SELECTION_LOST, selectionAfter, selectionAfterReload, selectionLostSomeText, selectedRectsFromLayout, shouldGuardEscape, sizeLabel, skippedChipsToast, unionRect, type AnchorRequest, type SelectionTrigger, type SelectionView } from "./selection";
import { clampToArea, edgePanStep, edgePanVelocity, stepToFrame, type Edges } from "./edgePan";
import { areaView, boardRectToScreen, captureRect, boardToScreen, screenToBoard, elementView, FIRST_LAYOUT_TIMEOUT_MS, FIT_INSET, fitFrame, fitWidth, MAX_SCALE, MIN_SCALE, panBy, revealView, selectionView, wheelAction, ZOOM_LIMITS, ZOOM_STEP, zoomAt, type Point, type View, type WheelInput } from "./viewport";
import { scaleFactor } from "./zoomControl";
import { canSelectMatch, clampMatch, findQuery, matchBounds, stepMatch } from "./canvasFind";
import { currentFrame } from "./currentFrame";
import { pointAnchor, resolveChipTarget, targetAnchor } from "./canvasPicker";
import { escapeStep, inFindBar, overlayOpen as pageOverlayOpen, toolShortcut, type CanvasTool, type ToolShortcut } from "./canvasTool";
import { copyText } from "./copyText";
import { textCopy } from "./canvasTextCopy";
import type { Rect } from "./canvasPicker";
import { workFrameRect } from "./agentIndicator";
import { measureLines } from "./measure";
import { EMPTY_FOLLOW, followDecision, followedFrames, followStopped, markFollowed, type FollowMemory } from "./workFollow";
import { labelParts, visibleLabelPlacement, LABEL_OVERSCAN, labelPress, labelsMeasured, labelState, topFrames, type FrameLabel } from "./frameLabels";
import { beginCanvasDrag, beginPointerChipDrag, cancelPointerChipDrag, canvasDragging, dropPointerChipDrag, endCanvasDrag, IMAGE_OFFSET, movePointerChipDrag, pointerDropTargetContains } from "./canvasChipDrag";
import { chipNode, multiChipGhostNode } from "./chipField";
import { boardPointToApp, canStartSelectionDrag, type PointerDragCursor } from "./selectionDrag";
import { contextAllowed, contextOpens, keyboardMenuAt, type ContextOpenState } from "./boardMenu";
import { findHostKey, selectionHistoryAllowed } from "./findRules";
import { emptySelectionHistory, historyReply, recordPerson, redoStep, undoStep, type SelectionHistory } from "./selectionHistory";
import type { MenuPoint } from "./contextMenu";
import { isSecondaryPress } from "../platform/labels";
import { PRIMARY, PRIMARY_KEY, windowPlatform } from "./windowPlatform";

export const MEASURE_ANSWER_MS = 1000;
const REMEASURE_MS = 50;
// Two frames share the canvas URL while the old one stays, and main proves neither shown then (seenProof.ts).
export const RELOAD_SWAP_MS = 20 * REMEASURE_MS;
export const RELOAD_HOLD_MS = 250;
// App draws the board-width failure's first sentence in bold, cut from the message by this heading.
export const NO_WIDTH_HEADING = "Couldn’t read a valid board width.";
// A later cursor reading may no longer be where the click was.
const CLICK_CURSOR_MS = 500;
// A label's selection reply comes within milliseconds; a later one is no longer the right-click's.
const LABEL_CONTEXT_MS = 1000;
// Without focusVisible: false the Canvas region draws its keyboard ring: the app never sees a click inside the
// iframe, so Chromium counts the focus as keyboard focus.
const CLICK_FOCUS: FocusOptions = { preventScroll: true, focusVisible: false };

export interface CanvasState {
  hasFrame: boolean;
  open: (OpenCanvas & { row: CanvasRow }) | null;
  shown: string | null;
  layout: LayoutMessage | null;
  selection: SelectionView | null;
  selections: SelectionView[];
  currentFrame: number | null;
  notice: string;
  status: "empty" | "loading" | "noWidth" | "failed" | "missing" | null;
  message: string;
  error: string;
  unlisted: boolean;
  zoom: number;
  // The exact scale behind the rounded `zoom`; the zoom controller's step limits read it.
  scale: number;
  // A pick runs ahead of it and leaves it as it was.
  tool: CanvasTool;
  picking: boolean;
  // Never with `picking`; like a pick it runs ahead of `tool` and leaves it as it was.
  capturing: boolean;
}

// Called with the area (window content CSS px) once capture mode ends; null takes no snapshot. The controller hides
// the marks, calls the snapshot two frames later and shows them again once it settles.
export type CaptureListener = (rect: Rect) => (() => Promise<unknown>) | null;

// `frames` is the layout the anchor was taken from, for the chip's name.
export type PickResult = { kind: "picked"; anchor: Anchor; frames: readonly CanvasFrameRect[] } | { kind: "cancelled" };
// "timeout" says nothing about the target, so the caller ends the locate without claiming the target is gone.
export type LocateResult = "shown" | "missing" | "timeout";

// `source` is the terminal session or conversation, `key` its work turn; `keys` are every work turn on the canvas.
export interface CanvasWork { source: string; key: string; frame?: string; waiting: boolean }
export interface CanvasWorkTarget { root: string; path: string; work: CanvasWork | null; keys: readonly string[] }
// The working-frame marker's slide to another frame (--time-settle).
const WORK_SLIDE_MS = 220;
// Defaults to the person, so a new route that moves the view stops following without anyone opting in. A viewport
// resize counts as the app's: it only re-places the view it has.
type ViewOrigin = "person" | "app";
const canvasKey = (root: string, path: string) => `${root}\0${path}`;

const POINT_RING = 12;
const LOCATE_ID = "locate";
const SVG = "http://www.w3.org/2000/svg";
// lucide's Play, as the frame drawer draws it.
const PLAY_PATH = "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z";

// One frame label's elements and what was last written to them, so a redraw that changes nothing writes nothing.
interface LabelItem {
  hit: HTMLElement;
  label: HTMLElement;
  number: HTMLElement;
  text: HTMLElement;
  play: Element | null;
  drawn: { left: string; top: string; maxWidth: string; hidden: boolean; className: string; number: string; name: string };
}

const NO_LABELS: FrameLabel[] = [];
// A frame named by its place in the layout's frames and its id: a place alone may name another frame after a reload.
type FrameKey = { index: number; id: string };

export function initialCanvasState(): CanvasState {
  return { hasFrame: false, open: null, shown: null, layout: null, selection: null, selections: [], currentFrame: null, notice: "", status: "empty", message: "Pick a canvas from the list", error: "", unlisted: false, zoom: 100, scale: 1, tool: "select", picking: false, capturing: false };
}

// Only the canvas header shows these, so App hands them over through a store instead of re-rendering the page.
export interface CanvasViewFields { zoom: number; scale: number; currentFrame: number | null }
const VIEW_KEYS = new Set<keyof CanvasState>(["zoom", "scale", "currentFrame"]);
export const canvasViewFields = (state: CanvasState): CanvasViewFields => ({ zoom: state.zoom, scale: state.scale, currentFrame: state.currentFrame });

// `publish` copies the state, so an unchanged field keeps its identity. A publish that changed nothing still counts.
export function viewOnlyChange(previous: CanvasState, next: CanvasState): boolean {
  const keys = Object.keys(next) as (keyof CanvasState)[];
  if (keys.some(key => !VIEW_KEYS.has(key) && previous[key] !== next[key])) return false;
  return [...VIEW_KEYS].some(key => previous[key] !== next[key]);
}

export class CanvasViewStore {
  private fields: CanvasViewFields;
  private readonly listeners = new Set<() => void>();
  constructor(fields: CanvasViewFields) { this.fields = fields; }
  readonly get = (): CanvasViewFields => this.fields;
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  // `notify: false` when an App render follows that draws the header with the rest of the same publish.
  set(next: CanvasViewFields, notify = true): void {
    const now = this.fields;
    if (now.zoom === next.zoom && now.scale === next.scale && now.currentFrame === next.currentFrame) return;
    this.fields = next;
    if (notify) for (const listener of this.listeners) listener();
  }
}

// A view-only publish goes to the store's subscribers and App keeps its state (null). Any other goes to App, and the
// store takes its view fields silently, so the header never draws the new view over the old layout.
export function routeCanvasPublish(last: CanvasState, next: CanvasState, store: CanvasViewStore): CanvasState | null {
  const viewOnly = viewOnlyChange(last, next);
  store.set(canvasViewFields(next), viewOnly);
  return viewOnly ? null : next;
}

const isProblemKind = (kind: FolderEntry["kind"] | undefined): boolean =>
  kind === "notFound" || kind === "uninitialized" || kind === "error" || kind === "cliError";

export interface AnchorTarget { id: string; doanId?: string; selector?: string; frame?: string }
// `current` -1 is no current match; `query` null is no find.
export interface FindView { query: string | null; matches: readonly FindMatch[]; current: number }
// A find highlight's smallest side, in screen px.
const MIN_FIND_HIT = 6;
// The canvas's own layout changes settle this long before find runs again.
const FIND_SETTLE_MS = 300;
export type OpenTarget = { frame: string } | { element: string } | { anchor: Anchor };

// The marks redraw on every pan step; an unchanged class, text or attribute written again still costs style work.
const setClass = (element: HTMLElement, value: string) => { if (element.className !== value) element.className = value; };
const setText = (element: HTMLElement, value: string) => { if (element.textContent !== value) element.textContent = value; };
const setAttribute = (element: HTMLElement, name: string, value: string | null) => {
  if (element.getAttribute(name) === value) return;
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
};

// React owns the surrounding shell; only this controller owns the board's children.
export class CanvasController {
  private state = initialCanvasState();
  private entries: FolderEntry[] = [];
  private frame: HTMLIFrameElement | null = null;
  // The iframe shown before a reload, kept inert under the new one until a hold after its height settles (or the cap):
  // a new element has no surface for Chromium to hold, so dropping the old one at once blanks the board.
  private outgoing: HTMLIFrameElement | null = null;
  private swapTimer: ReturnType<typeof setTimeout> | undefined;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private frameHeight = INITIAL_HEIGHT;
  private frameWidth = 0;
  private view: View = { x: 0, y: 0, scale: 1 };
  private lastHref: string | null = null;
  private committedUrls: readonly string[] = [];
  private stopCanvasFrames: () => void;
  private loading = false;
  private loadTimer: ReturnType<typeof setTimeout> | undefined;
  private answerTimer: ReturnType<typeof setTimeout> | undefined;
  private remeasureTimer: ReturnType<typeof setTimeout> | undefined;
  private jumpTo: number | null = null;
  // Held by identity: any other view (pan, zoom, jump, remembered view) replaces the object and so ends the wait for
  // settleFit without a refit.
  private firstFit: View | null = null;
  private pendingFrame: { id: string; index?: number; found?: (found: boolean) => void } | null = null;
  // Carries the root and canvas it was asked for: worktrees share canvas ids and paths, so only that canvas's first
  // layout takes it. A missing target ends silently.
  private pendingLocate: { folder: string; path: string; anchor: Anchor; located?: (result: LocateResult) => void } | null = null;
  private jumpRect: CanvasRect | null = null;
  // The frame the jump highlight is on, for its label.
  private jumpFrame: FrameKey | null = null;
  private jumpKind: "rect" | "point" | "hidden" = "rect";
  private jumpMark: HTMLElement | null = null;
  private viewResize: ResizeObserver | null = null;
  private viewportLeft: number | null = null;
  private jumpTimer: ReturnType<typeof setTimeout> | undefined;
  private work: CanvasWorkTarget | null = null;
  private workMark: HTMLElement | null = null;
  // Null while hidden: a slide needs a frame to come from, and a reload keeps only a marker already shown.
  private workMarkFrame: string | null = null;
  private workSlideTimer: ReturnType<typeof setTimeout> | undefined;
  private workCanvas: string | null = null;
  // Kept across a pick with no work while a work turn is still on the canvas: the followed conversation's work can go a
  // moment before the board moves to another conversation, and that switch is still a change of source.
  private workSource: string | null = null;
  // Per canvas (root + path), renderer memory only.
  private followMemory = new Map<string, FollowMemory>();
  private lastPersonMove = Date.now();
  // Any new judgement replaces it.
  private followTimer: ReturnType<typeof setTimeout> | undefined;
  // `seq` orders the renderer's commands against the script's own clicks; each new document starts again at 0.
  private seq = 0;
  private hoverSeq = 0;
  // Set when a layout comes from a new document; that layout may return before the seq reset and the end of loading.
  private hoverResend = false;
  private selectedRect: CanvasRect | null = null;
  private selectedRects: CanvasRect[] = [];
  private hoverRect: CanvasRect | null = null;
  private treeHover: CanvasRect | null = null;
  // The element-tree channel has its own seq, apart from selection, hover and pick; only the latest answer counts.
  private treeSeq = 0;
  private treeAsked: { document: string; seq: number } | null = null;
  private treeListener: ((message: ElementTreeMessage) => void) | null = null;
  // The find channel has its own seq too, started again with each document; find never moves the selection's.
  // `findFresh`: the awaited answer is a new query's, whose first match becomes current and is brought into view.
  private findText: string | null = null;
  private findSeq = 0;
  private findAsked: { document: string; seq: number } | null = null;
  private findMatches: readonly FindMatch[] = [];
  private findCurrent = -1;
  private findFresh = false;
  private findSafe: CanvasRect = { x: 0, y: 0, width: 0, height: 0 };
  private findTimer: ReturnType<typeof setTimeout> | undefined;
  private findListener: ((view: FindView) => void) | null = null;
  // Screen px boxes over the board, pooled; only those on the area are shown.
  private findLayer: { layer: HTMLElement; hits: HTMLElement[] } | null = null;
  private controlSelected: { target: { root: string; path: string; document: string }; seq: number; answer: "select-anchor" | "select-parent"; finish(value: { outcome: string; data: unknown }): void; timer: ReturnType<typeof setTimeout> } | null = null;
  // Kept past controlSelected's 2 s timeout so a late reply still classifies as app control rather than a person step.
  private lastControlCommand: { seq: number; answer: "select-anchor" | "select-parent" } | null = null;
  private controlTreeRead: { target: { root: string; path: string; document: string }; seq: number; finish(value: { outcome: string; nodes?: ElementTreeMessage["nodes"]; truncated?: boolean }): void; timer: ReturnType<typeof setTimeout> } | null = null;
  private altHeld = false;
  // Whether the canvas was told ⌘ or ⇧ is down, so the app losing focus can take it back (⌘Tab sends no keyup).
  private metaHeld = false;
  private shiftHeld = false;
  // The Escape a toolbar tooltip took, and whether anything after the tooltip handled it (toolbarEscape).
  private tooltipEscape: { event: KeyboardEvent; handledAfter: boolean } | null = null;
  private markHidden = false;
  private reanchor: AnchorRequest[] | null = null;
  private reanchorSeq: number | null = null;
  private marks: { hover: HTMLElement; items: HTMLElement[]; selected: HTMLElement; size: HTMLElement } | null = null;
  private measure: { layer: HTMLElement; lines: { line: HTMLElement; label: HTMLElement }[] } | null = null;
  private sentSelection = "[]";
  private anchorDocument: string | null = null;
  private anchorGeneration = 0;
  private anchorRequest = 0;
  private anchorRevision = 0;
  private anchorTargets: ReadonlySet<string> = new Set();
  private anchors: { generation: number; candidates: ReadonlyMap<string, TargetCandidates>; rects: ReadonlyMap<string, PinGeometry> } | null = null;
  // The pick channel lives as long as one canvas document (`pickDocument`), not `anchorDocument`: a late load event
  // clears that, and a restarted channel would resend seq 1, which the script ignores, leaving clicks blocked.
  private pickDocument: string | null = null;
  private pickSeq = 0;
  private activePick: number | null = null;
  private pickAcked = false;
  private pickListener: ((result: PickResult) => void) | null = null;
  // Told after the later publish, so the listener sees the new state.
  private pickEnded: PickResult | null = null;
  // To tell the Frames drawer's reply from a click.
  private pickFrameCommand: { seq: number; id: string } | null = null;
  // A drawer pick made while the canvas loads, sent at its first layout unless the person acted since (intent).
  private pickAfterLoad: { id: string; intent: number } | null = null;
  // A frame label press made while the labels are not the current layout's (a reload, an unmeasured layout), taken at
  // the next measured layout of the same document (`href`) only if the same place holds a top-level frame with that id
  // and as many frames share the id (`count`), and only in the state it was made in: Select with no pick since, or the
  // same pick (`pick`). A reload that fails or is replaced drops it.
  private pendingLabel: (FrameKey & { href: string; count: number; mode: "select" | "pick"; shift?: boolean; intent: number; pick: number }) | null = null;
  private pickRun = 0;
  private locating: { anchor: Anchor; generation: number; request: number; settled: (result: LocateResult) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  // The controller outlives the Overview and empty states, which rebuild `state`. A tool chosen mid-drag waits for its
  // end: lowering the layer first would drop the pointerup on the iframe, which selects.
  private tool: CanvasTool = "select";
  private toolChosen = false;
  private pendingTool: CanvasTool | null = null;
  private spaceHeld = false;
  // `asking`: Hand's plain press waiting for the canvas to say whether it is on text; `ended`: Esc ended it, moves do
  // nothing.
  private drag: { pointerId: number; x: number; y: number; mode: "pan" | "asking" | "text" | "ended"; probe: number; held: Point } | null = null;
  // Probes count for text-at and text-press together.
  private textProbe = 0;
  private hoverProbe = 0;
  private textHover = false;
  private hoverPoint: Point | null = null;
  private layerShown = false;
  // A drag that capture mode leaves early stays `dropped`: the layer stays up until that pointer's release, which would
  // otherwise land on the iframe as a selecting click (ARCHITECTURE §3 'Input').
  private captureLayer: HTMLElement | null = null;
  private marquee: HTMLElement | null = null;
  private captureShown = false;
  private captureDrag: { pointerId: number; start: Point; end: Point; dropped: boolean } | null = null;
  private captureListener: CaptureListener | null = null;
  // The held Z (Figma's zoom tool) shows on the capture layer, with its marquee; Space wins while both are held.
  private zoomHeld = false;
  private zoomOut = false;
  private zoomDrag: { pointerId: number; start: Point; end: Point; dropped: boolean } | null = null;
  private zoomCursor: "in" | "out" | null = null;
  // The root attribute stays until the last snapshot settles.
  private snapshots = 0;
  private snapshotFrames = new Set<number>();
  private canvasPage = true;
  // Open menus, lists, popovers and dialogs hold following off; their React owners live outside, so it reads the DOM.
  overlayOpen: () => boolean = () => pageOverlayOpen(document);
  // An older cursor reading does not move focus.
  private clickTag = 0;
  // The composer's preset lists: they close on a canvas press, which the app's document never sees.
  private pressListeners = new Set<() => void>();
  private touchListeners = new Set<() => void>();
  // `textEpoch` is the last clear-text sent to the current document; a range posted before that clear carries a
  // smaller one.
  private textRects: CanvasRect[] = [];
  private canvasText: string | null = null;
  private textDragging = false;
  private textEpoch = 0;
  // `message` waits for the OS cursor reading and applies only if it passes; `tag` makes a later check or a clear win
  // over an older reply.
  private textTrust: "none" | "dragging" | "held" = "none";
  private textCheck: { tag: number; asked: number; message: TextRangeMessage } | null = null;
  private textTag = 0;
  // A drag the app ended itself (blur, a release): that press's dragging ranges, posted before the canvas heard the
  // release, are dropped until a range says otherwise. `textPress`: the press of the drag the app knows.
  private textReleased = false;
  private releasedPress: number | undefined;
  private textPress: number | undefined;
  // The dragging range's frame box, in board px (the iframe's viewport px).
  private textBounds: CanvasRect | null = null;
  // The text drag's edge pan. `edgeRun` drops a stopped run's frame and cursor reading; Hand reads the layer's pointer,
  // Select main's cursor, one reading in flight at a time.
  private edgeRun = 0;
  private edgeFrame: number | null = null;
  private edgeTime: number | null = null;
  private edgeHand = false;
  // A cursor reading not yet used; `point: null` when main could not tell or the call failed.
  private edgeReading: { point: Point | null } | null = null;
  private edgeAsking = false;
  private edgeLogged = false;
  // The visible area last told to the current document (`text-area`); a range from its own moves or ours ends inside it.
  private textArea: string | null = null;
  private textLayer: { layer: HTMLElement; rects: HTMLElement[] } | null = null;
  // The top-level frames of the last measured layout: a reload's unmeasured layouts keep the labels where they were
  // (POSTMORTEM 2026-11-11).
  private labelFrames: FrameLabel[] = [];
  // The measured layout the labels were taken from: its document and frames.
  private labelsHref: string | null = null;
  private labelSource: readonly CanvasFrameRect[] = [];
  // The canvas's latest hover for another target while a label is hovered, kept until main's cursor reading says where
  // the pointer is: no pointerleave reaches the app when it goes from a label straight into the canvas.
  private labelReply: { rect: CanvasRect | null; frame: FrameKey | null } | null = null;
  private labelChecking = false;
  private labels: { layer: HTMLElement; items: LabelItem[]; transform: string } | null = null;
  // What the labels were last drawn from; a redraw from the same inputs does nothing.
  private labelInputs: { frames: FrameLabel[]; selection: SelectionView[]; hovered: number | null; marked: string; still: number } | null = null;
  // The view the labels' own places were written for: a pan from it moves the layer as one.
  private labelOrigin: (View & { width: number; height: number }) | null = null;
  // The layout index of the frame whose label the pointer is on; only the canvas's answer for that frame (hover-frame)
  // is its hover meanwhile.
  private labelHover: number | null = null;
  // The frame the last canvas hover named, when its target was a frame itself.
  private hoverFrame: FrameKey | null = null;
  // From a press on a label to its release: a release no native drag took is the label's press, wherever it lands.
  private labelGesture: { dragged: boolean } | null = null;
  // A native label drag runs: its Esc is the drag's.
  private labelDrag = false;
  private selectionDragTag = 0;
  private selectionDropTag = 0;
  private selectionDragCheck: {
    tag: number;
    asked: number;
    document: string;
    open: { folder: string; canvas: string };
    anchors: Anchor[];
    skipped: number;
    total: number;
    point: Point;
    ended: SelectionDragEndMessage | null;
  } | null = null;
  private selectionDrag: {
    document: string;
    ghost: HTMLElement | null;
    cursor: PointerDragCursor;
    skipped: number;
    total: number;
  } | null = null;
  // The board menu App renders: open while App has not reported it closed.
  private menuOpen = false;
  private contextTag = 0;
  // The seq of the selection message last applied; `seq` runs ahead of it while a command waits for its reply.
  private selectionSeq = 0;
  private selectionHistory: { key: string; folder: string; history: SelectionHistory } | null = null;
  private pendingHistory: { direction: "undo" | "redo"; seq: number; targetIndex: number; origin: AnchorRequest[]; restoring?: boolean } | null = null;
  private historyQueue: ("undo" | "redo")[] = [];
  // A label right-click's menu, opened once that label's frame is selected by that command's reply in that document.
  private contextAfter: { seq: number; at: MenuPoint; document: string | null; index: number; id: string; timer: ReturnType<typeof setTimeout> } | null = null;
  // The app's last press was a right or Ctrl press on the board margin, so the area's next `contextmenu` is that press's,
  // not the keyboard's.
  private secondaryPress = false;

  // A workspace open waiting for its folder's read goes ahead only while it is still the latest.
  private transitionIntent = 0;
  private transition(apply: () => void, valid: () => boolean = () => true): void {
    this.cancelWorkspaceOpen();
    if (valid()) apply();
  }

  private resetAnchors(): void {
    // The located nodes mean nothing in the next document.
    this.endLocate();
    this.anchorGeneration++;
    this.anchorDocument = null;
    this.anchorRevision = 0;
    this.anchorTargets = new Set();
    this.anchors = null;
  }

  // The canvas answers again by itself when its layout, scroll or DOM changes. Returns the generation the reply's node
  // tokens belong to, or null before any layout.
  requestAnchors(targets: readonly AnchorTarget[]): number | null {
    this.anchorRequest++;
    this.anchorRevision = 0;
    this.anchors = null;
    this.anchorTargets = new Set(targets.map(target => target.id));
    if (!this.anchorDocument || !this.frame) return null;
    this.post({ type: "anchors-query", document: this.anchorDocument, generation: this.anchorGeneration, request: this.anchorRequest,
      targets: targets.map(target => ({ ...target })) });
    return this.anchorGeneration;
  }

  private onAnchors(message: AnchorsMessage): void {
    if (message.document !== this.anchorDocument || message.generation !== this.anchorGeneration ||
      message.request !== this.anchorRequest || message.revision <= this.anchorRevision || message.href !== this.lastHref ||
      message.viewport !== this.frameHeight || message.width !== this.frameWidth) return;
    if (message.results.length !== this.anchorTargets.size || message.results.some(result => !this.anchorTargets.has(result.id))) return;
    this.anchorRevision = message.revision;
    this.anchors = { generation: this.anchorGeneration, candidates: new Map(message.results.map(item => [item.id, item.candidates])),
      rects: new Map(message.rects.map(({ node, ...rect }) => [node, rect])) };
    const locating = this.locating;
    if (locating && locating.generation === this.anchorGeneration && locating.request === this.anchorRequest) {
      this.endLocate();
      this.settleLocate(locating, resolveChipTarget(locating.anchor, { candidates: this.anchors.candidates.get(LOCATE_ID) ?? {}, rects: this.anchors.rects }));
    }
  }

  // A newer locate or a new document drops one in flight without an answer. false: no shown document to ask. Never
  // changes the selection, main's selection or the composer.
  locate(anchor: Anchor, settled: (result: LocateResult) => void): boolean {
    this.endLocate();
    if (this.loading || this.state.status !== null || this.state.unlisted) return false;
    const frame = anchor.frame?.id ?? anchor.point?.frameId;
    const target: AnchorTarget = anchor.element
      ? { id: LOCATE_ID, ...(anchor.element.doanId === undefined ? {} : { doanId: anchor.element.doanId }),
        ...(anchor.element.selector === undefined ? {} : { selector: anchor.element.selector }) }
      : { id: LOCATE_ID, ...(frame === undefined ? {} : { frame }) };
    const generation = this.requestAnchors([target]);
    if (generation === null) return false;
    const timer = setTimeout(() => {
      const locating = this.locating;
      this.endLocate();
      locating?.settled("timeout");
    }, MEASURE_ANSWER_MS);
    this.locating = { anchor, generation, request: this.anchorRequest, settled, timer };
    return true;
  }

  private endLocate(): void {
    if (this.locating) clearTimeout(this.locating.timer);
    this.locating = null;
  }

  // Elements and points keep the scale and are centred; an element larger than the view is zoomed out to fit.
  private settleLocate(locating: NonNullable<CanvasController["locating"]>, target: ReturnType<typeof resolveChipTarget>): void {
    if (this.frame === null || (target.kind !== "node" && target.kind !== "point")) { locating.settled("missing"); return; }
    const size = this.viewportSize();
    if (target.kind === "point") {
      const spot = { x: target.x, y: target.y, width: 0, height: 0 };
      this.view = elementView(spot, size, FIT_INSET, this.view);
      this.showJump(spot, "point");
    } else {
      this.view = locating.anchor.element ? elementView(target.rect, size, FIT_INSET, this.view) : fitFrame(target.rect, size, FIT_INSET, this.view);
      this.showJump(target.rect, target.hidden ? "hidden" : "rect", locating.anchor.element ? null : this.topFrameNamed(locating.anchor.frame?.id));
    }
    this.applyView();
    locating.settled("shown");
  }

  constructor(
    private viewport: Pick<HTMLElement, "clientWidth" | "clientHeight" | "addEventListener" | "removeEventListener" | "getBoundingClientRect" | "focus">,
    private board: Pick<HTMLElement, "hidden" | "prepend"> & { style: Pick<CSSStyleDeclaration, "transform" | "visibility"> },
    private overlay: Pick<HTMLElement, "append">,
    private changed: (state: CanvasState) => void,
    private sendSelection: (selections: Selection[]) => void,
    // Over the board and the iframe, under the canvas chrome.
    private layer: Pick<HTMLElement, "hidden" | "dataset" | "addEventListener" | "removeEventListener" | "setPointerCapture" | "releasePointerCapture" | "hasPointerCapture" | "after">,
    // Window content coordinates; null when main cannot tell.
    private pointer: () => Promise<{ x: number; y: number } | null>,
    // Main's report of the URLs the canvas iframes committed (CDP); returns the unsubscribe.
    canvasFrames: (listener: (urls: readonly string[]) => void) => () => void,
  ) {
    this.stopCanvasFrames = canvasFrames(urls => this.framesCommitted(urls));
    if (typeof ResizeObserver !== "undefined" && "nodeType" in viewport) {
      this.viewResize = new ResizeObserver(this.viewportResized);
      this.viewResize.observe(viewport as unknown as Element);
    }
    window.addEventListener("message", this.receive);
    window.addEventListener("wheel", this.preventPageZoom, { passive: false });
    window.addEventListener("keydown", this.keydown);
    window.addEventListener("keyup", this.keyup);
    window.addEventListener("pointermove", this.pointerOnApp, { capture: true });
    window.addEventListener("pointerdown", this.pressOnApp, { capture: true });
    window.addEventListener("blur", this.appBlur);
    // `focus` in the capture phase reaches the window for every element, as focusin would.
    window.addEventListener("focus", this.focusMoved, true);
    window.addEventListener("input", this.typed, { capture: true });
    // Bubbling, so the composer's field and copyText, which copy on their own element or in the capture phase, go first.
    window.addEventListener("copy", this.copy);
    // selectionchange does not bubble from the document; the capture phase still passes the window.
    window.addEventListener("selectionchange", this.appSelection, { capture: true });
    viewport.addEventListener("click", this.clickOnMargin);
    viewport.addEventListener("contextmenu", this.contextOnArea);
    viewport.addEventListener("wheel", this.wheelOnMargin, { passive: false });
    layer.hidden = true;
    layer.addEventListener("pointerdown", this.layerDown);
    layer.addEventListener("pointermove", this.layerMove);
    layer.addEventListener("pointerup", this.layerUp);
    layer.addEventListener("pointercancel", this.layerUp);
    layer.addEventListener("lostpointercapture", this.layerUp);
  }

  // An arrow property, so the page can hand it on as is.
  canvasPress = (listener: () => void): (() => void) => {
    this.pressListeners.add(listener);
    return () => { this.pressListeners.delete(listener); };
  };

  // A press or a wheel in the canvas iframe, which the app's window never sees: find's area touched last (App).
  canvasTouch = (listener: () => void): (() => void) => {
    this.touchListeners.add(listener);
    return () => { this.touchListeners.delete(listener); };
  };

  dispose(): void {
    this.stopCanvasFrames();
    this.finishControlSelection("cancelled"); this.finishControlTree("cancelled");
    this.endSelectionDrag(false, false);
    this.dropBubbleReturn();
    this.bubbleActivation();
    clearTimeout(this.workSlideTimer);
    clearTimeout(this.followTimer);
    clearTimeout(this.findTimer);
    this.findListener = null;
    this.pickListener = null;
    this.pressListeners.clear();
    this.touchListeners.clear();
    this.endLocate();
    this.viewResize?.disconnect();
    window.removeEventListener("message", this.receive);
    window.removeEventListener("wheel", this.preventPageZoom);
    window.removeEventListener("keydown", this.keydown);
    window.removeEventListener("keyup", this.keyup);
    window.removeEventListener("pointermove", this.pointerOnApp, { capture: true });
    window.removeEventListener("pointerdown", this.pressOnApp, { capture: true });
    window.removeEventListener("blur", this.appBlur);
    window.removeEventListener("focus", this.focusMoved, true);
    window.removeEventListener("input", this.typed, { capture: true });
    window.removeEventListener("copy", this.copy);
    window.removeEventListener("selectionchange", this.appSelection, { capture: true });
    this.viewport.removeEventListener("click", this.clickOnMargin);
    this.viewport.removeEventListener("contextmenu", this.contextOnArea);
    this.viewport.removeEventListener("wheel", this.wheelOnMargin);
    this.layer.removeEventListener("pointerdown", this.layerDown);
    this.layer.removeEventListener("pointermove", this.layerMove);
    this.layer.removeEventListener("pointerup", this.layerUp);
    this.layer.removeEventListener("pointercancel", this.layerUp);
    this.layer.removeEventListener("lostpointercapture", this.layerUp);
    this.captureListener = null;
    if (this.captureLayer) {
      this.captureLayer.removeEventListener("pointerdown", this.captureDown);
      this.captureLayer.removeEventListener("pointermove", this.captureMove);
      this.captureLayer.removeEventListener("pointerup", this.captureUp);
      this.captureLayer.removeEventListener("pointercancel", this.captureDropped);
      this.captureLayer.removeEventListener("lostpointercapture", this.captureDropped);
      this.captureLayer.removeEventListener("pointerdown", this.zoomDown);
      this.captureLayer.removeEventListener("pointermove", this.zoomMove);
      this.captureLayer.removeEventListener("pointerup", this.zoomUp);
      this.captureLayer.removeEventListener("pointercancel", this.zoomDropped);
      this.captureLayer.removeEventListener("lostpointercapture", this.zoomDropped);
    }
    this.stopEdgePan();
    for (const frame of this.snapshotFrames) cancelAnimationFrame(frame);
    this.snapshotFrames.clear();
    if (this.snapshots > 0) document.documentElement.removeAttribute("data-capture-snapshot");
    this.snapshots = 0;
    this.dropFrame();
  }

  private publish(): void {
    if (this.controlSelected && !this.controlMatches(this.controlSelected.target)) this.finishControlSelection("changed");
    if (this.controlTreeRead && !this.controlMatches(this.controlTreeRead.target)) this.finishControlTree("changed");
    // First: a board that went away ends a drag, and the tool chosen during it applies now.
    this.syncLayer();
    this.state.tool = this.tool;
    this.state.hasFrame = this.frame !== null;
    // Play's judgement reads the tool, a pick, capture mode and the layout, which change without a selection change.
    if (this.marks !== null) this.placeSize(this.marks.size, this.markHidden ? null : this.selectedRect);
    this.drawWork();
    this.syncMain();
    this.changed({ ...this.state });
    const ended = this.pickEnded;
    this.pickEnded = null;
    if (ended) this.pickListener?.(ended);
  }

  // For `doan active`.
  private syncMain(): void {
    const open = this.state.open;
    const selections = open && this.state.selections.length > 0 ? this.state.selections.map(item => mainSelection(open, item)) : [];
    const key = JSON.stringify(selections);
    if (key === this.sentSelection) return;
    this.sentSelection = key;
    this.sendSelection(selections);
  }

  private layoutDisplayKey(): string {
    const { layout, status, shown, unlisted } = this.state;
    // The prototype mark too: the drawer's caption and Play's availability show it.
    return JSON.stringify([layout?.frames.map(frame => [frame.id, frame.title, frame.prototype]), layout?.truncated, status, shown, unlisted]);
  }

  // `listed` is main's list before App hides rows: a hidden root keeps its remembered canvas, since a restart reads an
  // auto-registered worktree as `loading` and only then shows it.
  updateEntries(next: FolderEntry[], listed: readonly FolderEntry[] = next): void {
    this.applyEntries(next, listed);
    // After the open canvas followed this update, so the entered workspace starts from the new list.
    const waiting = this.waitingWorkspace;
    const kind = waiting && next.find(entry => entry.path === waiting.folder)?.kind;
    if (!waiting || kind === "loading") return;
    this.waitingWorkspace = null;
    if (waiting.intent === this.transitionIntent && waiting.settled(kind ?? undefined)) {
      this.transition(waiting.open, () => this.entries.find(entry => entry.path === waiting.folder)?.kind !== "loading");
    }
  }

  private applyEntries(next: FolderEntry[], listed: readonly FolderEntry[]): void {
    const prev = this.entries;
    this.entries = next;
    const open = this.state.open;
    if (open === null) { this.trash.sweep(next); this.viewMemory = prunedViewMemory(this.viewMemory, listed); return; }
    const update = canvasViewUpdate(prev, next, open, this.trash);
    this.trash.sweep(next);
    // load() and dropFrame() apply the same effect again for reload and clear, so either path alone keeps the rule.
    this.applySelectionEffect(update);
    switch (update.kind) {
      case "reload":
        // Another canvas id at this path is another canvas: like opening one, it ends the pick, capture and find.
        if (update.idChanged) { this.endPick({ kind: "cancelled" }); this.endCaptureWithBoard(); this.endFind(); this.dropLabels(); this.viewMemory = forgetPath(this.viewMemory, open.folder, open.canvas); }
        this.state.error = "";
        this.state.open = { ...open, row: update.canvas };
        this.syncSelectionHistory(this.state.open);
        this.load(update.canvas, false);
        break;
      case "moved": {
        const to = update.canvas.path;
        this.state.error = "";
        this.state.open = { folder: open.folder, canvas: to, row: update.canvas };
        this.state.shown = to;
        this.syncSelectionHistory(this.state.open);
        this.viewMemory = movedViewMemory(this.viewMemory, open.folder, open.canvas, to);
        if (this.pendingLocate?.folder === open.folder && this.pendingLocate.path === open.canvas) this.pendingLocate = { ...this.pendingLocate, path: to };
        // The view stays and the selection is asked for again.
        this.load(update.canvas, false);
        this.canvasMoved?.({ folder: open.folder, from: open.canvas, row: update.canvas });
        break;
      }
      case "resize":
        this.state.error = "";
        this.state.open = { ...open, row: update.canvas };
        if (update.canvas.width === undefined || this.frame === null) this.load(update.canvas, this.frame === null);
        else this.setFrameWidth(update.canvas.width);
        break;
      case "clear": {
        this.state.open = null;
        this.state.shown = null;
        this.state.error = "";
        this.clearSelectionHistory();
        this.dropFrame();
        if (update.reason === "missing" || update.reason === "duplicateId") this.canvasRemoved?.({ folder: open.folder, row: open.row, duplicates: update.reason === "duplicateId" ? update.count : null });
        this.state.status = update.reason === "closed" ? "empty" : "missing";
        this.state.message = update.reason === "closed" ? "Pick a canvas from the list"
          : update.reason === "notFound" || update.reason === "uninitialized" ? ""
          : `${open.canvas} is no longer in the list. It was deleted or moved.`;
        break;
      }
      // Keep the last rendered document while its folder cannot be read.
      case "errorLine": this.state.error = update.message; break;
      case "none": {
        const entry = next.find(entry => entry.path === open.folder);
        const row = entry?.kind === "list" ? entry.canvases.find(row => row.path === open.canvas) : undefined;
        if (row) this.state.open = { ...open, row };
        break;
      }
    }
    // After a move took its memory to the new path, which the old one's pruning would lose.
    this.viewMemory = prunedViewMemory(this.viewMemory, listed);
    this.publish();
  }

  private viewMemory: ViewMemory = emptyViewMemory();
  // A view opened from memory is checked once against the first measured layout, so it never opens on empty board.
  private checkEmpty = false;
  // `duplicates`: how many rows now use its id, when that is why it was not followed.
  canvasRemoved: ((removed: { folder: string; row: CanvasRow; duplicates: number | null }) => void) | null = null;
  // A `trashed` clear calls neither canvasRemoved nor canvasMoved: App shows the Overview from `open: null` alone and
  // records no visit. Marks begin before `canvas:trash` is sent and settle with its reply.
  readonly trash = new TrashMarks();
  canvasMoved: ((move: { folder: string; from: string; row: CanvasRow }) => void) | null = null;
  // Pans do not publish state, so persistence listens here.
  viewChanged: (() => void) | null = null;
  linkedCanvas: ((root: string) => void) | null = null;
  onSelectionStatus: ((text: string, selections: readonly SelectionView[]) => void) | null = null;
  // ⇧Space: App does what the toolbar's Play prototype would.
  playKey: (() => void) | null = null;
  // `onFocusLost`: the button had focus and the whole bubble is going away, so App can move focus to another visible
  // control first.
  bubblePlay: { onPlay(): void; onFocusLost(): void } | null = null;
  // The controller keeps the bubble's DOM and its press; App renders the button into `host` and owns its availability and
  // tooltip. `onAdd` fires on any press while the bubble shows (App checks availability).
  bubbleAdd: { host(element: HTMLElement): void; onAdd(): void; button(): HTMLElement | null; onFocusLost(): void } | null = null;
  bubbleInspect: { onInspect(): void; button(): HTMLElement | null; onFocusLost(): void; restoreFocus(): void } | null = null;
  // App renders the board menu at a window point (BoardContextMenu); the controller judges when (contextOpens) and
  // closes it when the selection goes. App reports its own close through boardMenuClosed.
  boardMenu: { open(at: MenuPoint): void; close(): void } | null = null;
  onToast: ((text: string) => void) | null = null;
  boardMenuClosed(): void { this.menuOpen = false; }
  // The host stays after the label as Play comes and goes, so its focused button stays mounted.
  private bubble: { play: HTMLButtonElement | null; label: HTMLElement; host: HTMLElement; playShown: boolean } | null = null;
  // Focus comes back to the same button once the selection is found again, unless focus left the holder meanwhile
  // (ARCHITECTURE §3, as `FocusIntent`).
  private bubbleReturn: { button: BubbleAction; holder: Element | null; moved: (event: FocusEvent) => void } | null = null;
  private bubbleActivation: () => void = () => {};
  // Counts the bubble's own focus moves, so App's toolbar hand-off can tell a return to the bubble from a bubble shown
  // again for another selection.
  private bubbleFocusMoves = 0;
  bubbleReturns(): number { return this.bubbleFocusMoves; }
  // For focus to come back to when the prototype window closes.
  bubblePlayButton(): HTMLButtonElement | null { return this.bubble?.playShown ? this.bubble.play : null; }
  currentView(): View { return { ...this.view }; }
  // Public view facts omit serving URLs and selected markup while retaining the exact document identity.
  controlFacts() {
    const selection = this.state.selection;
    const format = (item: SelectionView, rect: CanvasRect | null) => ({
      tag: item.tag, frame: item.frame ?? null, path: item.path,
      element: item.element ? { selector: item.element.selector, doanId: item.element.doanId ?? null, text: item.element.text ?? null } : null,
      rect: rect ? { ...rect } : null,
    });
    const selections = this.state.selections.map((item, i) => format(item, this.selectedRects[i] ?? null));
    return { root: this.state.open?.folder ?? null, path: this.state.shown, document: this.pickDocument, status: this.state.status,
      view: this.currentView(), tool: this.tool, frame: this.state.currentFrame,
      selection: selection ? format(selection, this.selectedRects.at(-1) ?? this.selectedRect) : null,
      selections };
  }
  // View changes apply synchronously only to the requested, uncovered document.
  controlView(target: { root: string; path: string; document: string }, change: ControlViewChange): boolean {
    if (!this.controlMatches(target)) return false;
    if (change.kind === "command") {
      if (change.command === "zoomSelection" && this.state.selection === null) return false;
      this.command(change.command);
    } else if (change.kind === "zoom") this.zoomTo(change.scale);
    else if (change.kind === "tool") this.setTool(change.tool);
    else { this.view = panBy(this.view, change.dx, change.dy); this.applyView(); }
    return true;
  }

  // App control addresses a listed, interactive document rather than whichever canvas is current later.
  private controlMatches(target: { root: string; path: string; document: string }): boolean {
    return this.state.open?.folder === target.root && this.state.shown === target.path && this.pickDocument === target.document &&
      this.frame !== null && !this.loading && !this.covered && this.onCanvasPage() && !this.state.unlisted;
  }

  // Selected canvas text is returned only for the bound visible document, with a fixed response limit.
  controlText(target: { root: string; path: string; document: string }) {
    if (!this.controlMatches(target)) return { outcome: "changed" };
    const text = this.canvasText ?? this.state.selection?.element?.text ?? "";
    // The cut counts UTF-16 units and must not leave half a surrogate pair.
    const last = text.charCodeAt(9999), end = last >= 0xd800 && last <= 0xdbff ? 9999 : 10000;
    return { outcome: "read", text: text.slice(0, end), truncated: text.length > 10000 };
  }

  // Copies the actual canvas text range only while its inspected document is still interactive.
  controlCopy(target: { root: string; path: string; document: string }): { outcome: string } {
    if (!this.controlMatches(target)) return { outcome: "changed" };
    const text = textCopy({ canvasText: this.canvasText, defaultPrevented: false, onCanvasPage: this.onCanvasPage(), overlayOpen: this.covered || this.overlayOpen() });
    if (text === null) return { outcome: "empty" };
    return { outcome: copyText(text) ? "copied" : "failed" };
  }

  // Selection completion waits for the exact command answer; document replacement and newer intent end the wait.
  controlSelection(target: { root: string; path: string; document: string }, change: ControlSelectionChange): Promise<{ outcome: string; data: unknown }> {
    if (!this.controlMatches(target)) return Promise.resolve({ outcome: "changed", data: null });
    this.dropPendingHistory();
    this.finishControlSelection("superseded");
    const expires = Date.now() + 2000;
    if (change.kind === "clear" || (change.kind === "parent" && escapeAction(this.state.selections.length) === "clear")) {
      this.lastControlCommand = null;
      this.transition(() => { this.personActive(true); this.sendCommand({ type: "clear", controlDocument: target.document, controlExpires: expires }); this.clearSelection(false); this.publish(); });
      return Promise.resolve({ outcome: "cleared", data: this.controlFacts() });
    }
    return new Promise(finish => {
      const answer = change.kind === "select" ? "select-anchor" : "select-parent";
      this.transition(() => { this.personActive(true); this.sendCommand({ type: answer, ...(change.kind === "select" ? change.anchor : {}), controlDocument: target.document, controlExpires: expires }); });
      const timer = setTimeout(() => this.finishControlSelection("timeout"), 2000);
      this.controlSelected = { target: { ...target }, seq: this.seq, answer, finish, timer };
      this.lastControlCommand = { seq: this.seq, answer };
    });
  }

  // A selection result contains the app's applied facts, never the iframe's markup.
  private finishControlSelection(outcome: string): void {
    const pending = this.controlSelected; if (!pending) return;
    this.controlSelected = null; clearTimeout(pending.timer); pending.finish({ outcome, data: this.controlFacts() });
  }

  // The inspector retains its existing listener while an independent bounded read observes the same tree answer.
  controlTree(target: { root: string; path: string; document: string }): Promise<{ outcome: string; nodes?: ElementTreeMessage["nodes"]; truncated?: boolean }> {
    if (!this.controlMatches(target)) return Promise.resolve({ outcome: "changed" });
    // The canvas answers the selected element's frame tree, so with nothing selected it would answer an empty tree.
    if (this.state.selection === null) return Promise.resolve({ outcome: "no_selection" });
    this.finishControlTree("superseded");
    if (!this.requestElementTree()) return Promise.resolve({ outcome: "unavailable" });
    return new Promise(finish => { const timer = setTimeout(() => this.finishControlTree("timeout"), 2000); this.controlTreeRead = { target: { ...target }, seq: this.treeSeq, finish, timer }; });
  }

  // Tree failures never return nodes from a preceding document.
  private finishControlTree(outcome: string): void {
    const pending = this.controlTreeRead; if (!pending) return;
    this.controlTreeRead = null; clearTimeout(pending.timer); pending.finish({ outcome });
  }
  // Saved to and restored from `ui-state.json` (`lastByRoot`).
  // A root whose last canvas has no recorded view (left before its view settled) is left out.
  memory(): Record<string, { canvas: string; view: View }> {
    return Object.fromEntries([...this.viewMemory.lastPath].flatMap(([root, canvas]) => {
      const item = this.viewMemory.views.get(root)?.get(canvas);
      return item ? [[root, { canvas, view: { ...item.view } }]] : [];
    }));
  }
  // Fills only what is still empty: a late restore must not replace what the person did since.
  remember(root: string, item: { canvas: string; view: View } | null): void {
    if (item === null) { this.viewMemory.views.delete(root); this.viewMemory.lastPath.delete(root); return; }
    const views = this.viewMemory.views.get(root) ?? new Map<string, RememberedView>();
    if (!views.has(item.canvas)) views.set(item.canvas, { view: { ...item.view }, viewportLeft: null });
    this.viewMemory.views.set(root, views);
    if (!this.viewMemory.lastPath.has(root)) this.viewMemory.lastPath.set(root, item.canvas);
  }
  // The open canvas becomes its root's last canvas; its view only once the person has seen it settled.
  private recordView(): void {
    const open = this.state.open;
    if (open === null) return;
    this.viewMemory.lastPath.set(open.folder, open.canvas);
    // `loading` also covers a reload: until its layout the board is not what the person was looking at.
    if (!shouldRecord({ hasFrame: this.frame !== null, status: this.loading ? "loading" : this.state.status, firstFitPending: this.firstFit !== null && this.firstFit === this.view })) return;
    const views = this.viewMemory.views.get(open.folder) ?? new Map<string, RememberedView>();
    views.set(open.canvas, { view: { ...this.view }, viewportLeft: this.viewportLeft });
    this.viewMemory.views.set(open.folder, views);
  }
  private workspaceActive = true;
  setWorkspaceActive(active: boolean): void {
    const shown = this.onCanvasPage();
    this.workspaceActive = active;
    if (!shown && this.onCanvasPage()) this.enteredPage();
    if (!active) this.cancelWorkspaceOpen();
    if (!active) { this.releaseInput(); this.clearText(true); }
    if (!active && this.state.picking) { this.endPick({ kind: "cancelled" }); this.publish(); }
    if (!active) this.cancelCapture();
  }

  // Not Home, the Overview or a modal. V, H and Space act only there; capture mode ends when it goes.
  setCanvasPage(shown: boolean): void {
    const before = this.onCanvasPage();
    const changed = shown !== this.canvasPage;
    this.canvasPage = shown;
    if (!before && this.onCanvasPage()) this.enteredPage();
    if (!shown) { this.releaseInput(); this.cancelCapture(); this.clearText(true); }
    // An Option measurement hides under a modal and comes back when it closes.
    if (changed) this.drawMarks();
    if (changed && shown) this.refindHover();
  }

  private onCanvasPage(): boolean { return this.workspaceActive && this.canvasPage; }

  // No key reaches the canvas while focus sits in the problem overlay, Esc's selection clear included
  // (ARCHITECTURE §7 'Problem overlay').
  private covered = false;
  setCovered(covered: boolean): void {
    if (covered === this.covered) return;
    this.covered = covered;
    // The overlay took the hover away, so it is asked for again at the resting pointer.
    this.drawMarks();
    if (!covered) this.refindHover();
  }

  // Settings > General's Show frame labels. Off until App has read preferences, so labels turned off never flash.
  private frameLabelsOn = false;
  setFrameLabels(on: boolean): void {
    if (on === this.frameLabelsOn) return;
    this.frameLabelsOn = on;
    // Not dropLabels: the measured labels stay, so turning them back on draws them without waiting for a layout.
    if (!on) {
      if (this.labelDrag) this.labelDragEnd();
      this.labelLeave();
      this.labelGesture = null;
      this.pendingLabel = null;
    }
    this.drawLabels();
  }

  // While picking they cancel the pick first; V and H still change nothing then.
  setTool(tool: CanvasTool): void {
    this.cancelPick();
    this.cancelCapture();
    this.toolChosen = true;
    this.applyTool(tool);
  }

  // A tool the person chose before the read stays.
  restoreTool(tool: CanvasTool): void {
    if (!this.toolChosen) this.applyTool(tool);
  }

  private applyTool(tool: CanvasTool): void {
    if (this.drag !== null) { this.pendingTool = tool; return; }
    this.pendingTool = null;
    if (tool === this.tool) return;
    this.enterTool(tool);
    this.publish();
  }

  // Switching to Hand drops the selection; a held Space and a pick leave `tool` alone, so they keep it. Callers publish.
  private enterTool(tool: CanvasTool): void {
    this.endSelectionDrag(true);
    const toHand = this.tool === "select" && tool === "hand";
    this.tool = tool;
    // The range stays: Hand drags and copies canvas text too.
    if (toHand) this.dropSelection();
  }

  // The clear raises the selection seq, so a select sent before it cannot bring the selection back, and the script
  // forgets the node its layouts would report again.
  private dropSelection(): void {
    const hadPending = this.pendingHistory !== null;
    this.dropPendingHistory();
    if (!shouldGuardEscape(this.state.selections, this.reanchor) && !hadPending) return;
    this.transition(() => {
      this.sendCommand({ type: "clear" });
      this.clearSelection(false);
    });
  }

  destination(root: string): { root: string; canvas?: string } {
    return this.state.open?.folder === root ? { root, canvas: this.state.open.canvas } : { root };
  }

  // Replacing a deferred destination also reports its refusal to the request that owns it.
  cancelWorkspaceOpen(): void {
    const waiting = this.waitingWorkspace; this.waitingWorkspace = null; this.transitionIntent++;
    waiting?.cancel();
  }

  // A project added a moment ago is still being read when its "Added" toast offers Open. Any later transition bumps
  // `transitionIntent` and so supersedes the wait.
  private waitingWorkspace: { folder: string; intent: number; open: () => void; cancel(): void; settled: (kind: FolderEntry["kind"] | undefined) => boolean } | null = null;

  // A problem root enters the Overview too, which shows its overlay (ARCHITECTURE §7 'Memory'); a path that opens a
  // canvas still needs a list.
  openWorkspace(folder: string, entered: (folder: string) => void, sameCanvas = false, unavailable?: (entry: FolderEntry | undefined) => void, overview = false, cancelled?: () => void): void {
    const kind = () => this.entries.find(entry => entry.path === folder)?.kind;
    const enters = (kind: FolderEntry["kind"] | undefined) => kind === "list" || (overview && isProblemKind(kind));
    this.transition(() => {
      this.waitingWorkspace = null;
      const open = () => { if (enters(kind())) this.enterWorkspace(folder, entered, sameCanvas, overview); else unavailable?.(this.entries.find(entry => entry.path === folder)); };
      if (kind() === "loading") this.waitingWorkspace = { folder, intent: this.transitionIntent, open, cancel: () => cancelled?.(), settled: kind => enters(kind) || !!unavailable };
      else open();
    }, () => enters(kind()) || kind() === "loading" || !!unavailable);
  }

  private enterWorkspace(folder: string, entered: (folder: string) => void, sameCanvas: boolean, overview: boolean): void {
    const entry = this.entries.find(entry => entry.path === folder);
    if (!entry || (entry.kind !== "list" && !(overview && isProblemKind(entry.kind)))) return;
    const open = this.state.open;
    const row = overview || entry.kind !== "list" ? undefined : switchTarget(sameCanvas ? open?.row.id : undefined, entry.canvases, this.viewMemory.lastPath.get(folder));
    if (row) this.openCanvasNow(folder, row);
    else {
      if (this.selectionHistory !== null && this.selectionHistory.folder !== folder) this.clearSelectionHistory();
      else this.dropPendingHistory();
      this.recordView();
      this.dropFrame();
      this.state = initialCanvasState();
      this.publish();
    }
    entered(folder);
  }

  showOverview(shown?: () => void): void {
    if (!this.state.open) { this.cancelWorkspaceOpen(); shown?.(); return; }
    this.transition(() => {
      this.dropPendingHistory();
      this.recordView();
      this.dropFrame();
      this.state = initialCanvasState();
      this.publish();
      shown?.();
    });
  }

  // A frame or element target replaces any earlier one still waiting for the first layout: the last request wins.
  openCanvas(folder: string, row: CanvasRow, to?: OpenTarget, target?: { keepView?: boolean; index?: number; found?: (found: boolean) => void; unavailable?: (entry: FolderEntry | undefined) => void; opened?: () => void; located?: (result: LocateResult) => void }): void {
    const frameId = to && "frame" in to ? to.frame : undefined;
    const element: Anchor | undefined = to && "element" in to ? { element: { doanId: to.element } } : to && "anchor" in to ? to.anchor : undefined;
    const located = target?.located ? { located: target.located } : {};
    if (this.state.open?.folder === folder && this.state.shown === row.path) {
      this.cancelWorkspaceOpen();
      target?.opened?.();
      if (frameId !== undefined) {
        this.pendingLocate = null;
        this.jumpTo = null;
        if (this.loading || (this.state.layout?.viewport === 0 && this.frameHeight > 0)) this.pendingFrame = { id: frameId, ...target };
        else {
          const frames = this.state.layout?.frames ?? [];
          const index = target?.index !== undefined && frames[target.index]?.id === frameId ? target.index : frames.findIndex(frame => frame.id === frameId);
          if (index >= 0) this.jump(index);
          target?.found?.(index >= 0);
        }
      }
      if (element !== undefined) {
        this.jumpTo = null;
        this.pendingFrame = null;
        this.pendingLocate = { folder, path: row.path, anchor: element, ...located };
        if (!this.loading) this.locatePending();
      }
      return;
    }
    const current = () => {
      const entry = this.entries.find(entry => entry.path === folder);
      return entry?.kind === "list" ? entry.canvases.find(candidate => candidate.path === row.path && candidate.id === row.id && candidate.url === row.url) : undefined;
    };
    this.transition(() => {
      const opening = current() ?? row;
      this.openCanvasNow(folder, opening, { keepView: target?.keepView ? this.currentView() : undefined, target: frameId !== undefined || element !== undefined });
      this.pendingFrame = frameId === undefined ? null : { id: frameId, ...target };
      this.pendingLocate = element === undefined ? null : { folder, path: opening.path, anchor: element, ...located };
      if (this.state.status === "noWidth") { this.pendingFrame?.found?.(false); this.pendingFrame = null; this.pendingLocate = null; }
      target?.opened?.();
    }, () => {
      if (current() !== undefined) return true;
      target?.unavailable?.(this.entries.find(entry => entry.path === folder));
      return false;
    });
  }

  // A move the person made in the conversation panel before the canvas laid out drops the waiting reply chip element.
  dropPendingLocate(): void { this.pendingLocate = null; }

  private locatePending(): void {
    const pending = this.pendingLocate, open = this.state.open;
    this.pendingLocate = null;
    if (pending === null || open?.folder !== pending.folder || open.canvas !== pending.path) return;
    this.locate(pending.anchor, pending.located ?? (() => {}));
  }

  private openCanvasNow(folder: string, row: CanvasRow, to: { keepView?: View | undefined; target: boolean } = { target: false }): void {
    this.recordView();
    const opening = row.width === undefined ? null : initialView({ ...to, remembered: this.viewMemory.views.get(folder)?.get(row.path), fit: fitWidth(row.width, this.viewportSize(), FIT_INSET), viewportLeft: this.viewportLeft });
    this.state.open = { folder, canvas: row.path, row };
    this.state.shown = row.path;
    this.state.error = "";
    this.syncSelectionHistory(this.state.open);
    // Opening a canvas is the person's moment: following waits a full rest after it.
    this.lastPersonMove = Date.now();
    this.load(row, true, opening && !opening.firstFit ? opening.view : undefined);
    this.checkEmpty = opening?.checkEmpty ?? false;
  }

  // A new element ends the old document before resetting its measurement viewport.
  private load(row: CanvasRow, fresh: boolean, view?: View): void {
    this.stopDrag();
    this.endSelectionDrag(false, false);
    this.spaceHeld = false;
    this.zoomHeld = false;
    this.stopZoomDrag();
    this.clearJump();
    // A reload of the same row before its first layout still owes the picked frame and element.
    if (fresh) { this.pendingFrame = null; this.pendingLocate = null; }
    // Opening a canvas ends the pick (dropFrame); a reload or a same-ID move keeps it for the new document's first layout.
    this.pickDocument = null;
    this.resetPickChannel();
    this.resetAnchors();
    this.textEpoch = 0;
    this.resetText();
    this.dropPendingHistory();
    this.applySelectionEffect({ kind: fresh ? "otherCanvas" : "reload" });
    this.refindOnLoad = !fresh;
    if (row.width === undefined) {
      this.pendingFrame?.found?.(false);
      this.clearSelectionHistory();
      this.dropFrame();
      this.state.status = "noWidth";
      this.state.message = `${NO_WIDTH_HEADING} Run doan check in a terminal to diagnose the canvas.`;
      this.publish();
      return;
    }
    // The replaced iframe's commit proves nothing about this one (markShown).
    this.committedUrls = [];
    const next = document.createElement("iframe");
    next.setAttribute("sandbox", "allow-scripts");
    // Tab walking into the canvas's own controls drew their focus rings and made Chromium scroll the canvas area,
    // carrying the floating tools out of view.
    next.tabIndex = -1;
    next.title = row.path;
    next.addEventListener("load", () => this.frameLoaded(next));
    // Only the URL supplied by main may become src; a canvas message is not authority.
    next.src = row.url;
    if (fresh || this.frame === null) {
      this.dropFrame();
      this.frame = next;
      this.board.prepend(next);
      this.board.hidden = false;
      this.board.style.visibility = "hidden";
      this.state.status = "loading";
      this.view = view ?? fitWidth(row.width, this.viewportSize(), FIT_INSET);
      this.firstFit = view ? null : this.view;
      this.applyView("app");
    } else if (this.outgoing === null && this.state.status === null && !this.loading) {
      this.outgoing = this.frame;
      this.outgoing.inert = true;
      this.outgoing.className = "outgoing";
      next.inert = true;
      this.board.prepend(next);
      this.frame = next;
    } else {
      // The first shown iframe already stays, or nothing was shown: the replaced one goes at once.
      next.inert = this.outgoing !== null;
      this.frame.replaceWith(next);
      this.frame = next;
      if (this.state.status === "failed") this.state.status = "loading";
    }
    this.setFrameWidth(row.width);
    this.setFrameHeight(INITIAL_HEIGHT);
    this.syncFrameInput();
    this.lastHref = null;
    this.jumpTo = null;
    this.seq = 0;
    this.lastControlCommand = null;
    this.reanchorSeq = null;
    this.pickFrameCommand = null;
    // Seqs start again, so a request or a label's wait from the old document must not match the new one's.
    this.dropContextWait();
    this.contextTag++;
    this.selectionSeq = 0;
    this.hoverSeq = 0;
    this.refindSeq = null;
    this.hoverRect = null;
    this.labelHover = null;
    this.pendingLabel = null;
    this.treeHover = null;
    this.treeAsked = null;
    this.drawMarks();
    this.state.unlisted = false;
    this.loading = true;
    clearTimeout(this.answerTimer);
    clearTimeout(this.remeasureTimer);
    clearTimeout(this.loadTimer);
    // The replaced document's hold and cap would drop the kept iframe over this one's first layout.
    clearTimeout(this.swapTimer);
    clearTimeout(this.holdTimer);
    this.holdTimer = undefined;
    this.loadTimer = setTimeout(() => {
      if (!this.loading || this.frame === null) return;
      this.dropOutgoing();
      this.jumpTo = null;
      this.board.style.visibility = "hidden";
      this.state.status = "failed";
      this.pendingFrame?.found?.(false);
      this.pendingFrame = null;
      this.pickAfterLoad = null;
      this.pendingLabel = null;
      this.pendingLocate = null;
      this.clearSelectionHistory();
      this.applySelectionEffect({ kind: "loadFailed" });
      this.endPick({ kind: "cancelled" });
      this.publish();
    }, FIRST_LAYOUT_TIMEOUT_MS);
    this.publish();
  }

  private dropFrame(): void {
    // First, so nothing below draws the old canvas's labels again.
    this.dropLabels();
    clearTimeout(this.followTimer);
    this.stopDrag();
    this.endSelectionDrag(false, false);
    this.spaceHeld = false;
    this.zoomHeld = false;
    this.stopZoomDrag();
    this.endPick({ kind: "cancelled" });
    this.endCaptureWithBoard();
    this.endFind();
    this.pickDocument = null;
    this.textEpoch = 0;
    this.resetText();
    this.clearJump();
    this.pendingFrame = null;
    this.pickAfterLoad = null;
    this.pendingLocate = null;
    this.state.currentFrame = null;
    this.resetAnchors();
    this.dropOutgoing();
    this.frame?.remove();
    this.frame = null;
    this.state.layout = null;
    this.lastHref = null;
    this.loading = false;
    this.jumpTo = null;
    this.hoverRect = null;
    this.labelHover = null;
    this.treeHover = null;
    this.treeAsked = null;
    this.lastControlCommand = null;
    this.clearSelection(false);
    clearTimeout(this.loadTimer);
    clearTimeout(this.answerTimer);
    clearTimeout(this.remeasureTimer);
    this.board.hidden = true;
    this.state.unlisted = false;
  }

  private dropOutgoing(): void {
    clearTimeout(this.swapTimer);
    clearTimeout(this.holdTimer);
    this.holdTimer = undefined;
    this.outgoing?.remove();
    this.outgoing = null;
    if (this.frame) this.frame.inert = false;
  }

  // The first layout's search for the target under a resting pointer found nothing over the inert iframe.
  private swapOutgoing(): void {
    this.dropOutgoing();
    this.refindHover();
  }

  private frameLoaded(target: HTMLIFrameElement): void {
    if (target !== this.frame || this.loading) return;
    this.resetAnchors();
    clearTimeout(this.answerTimer);
    this.answerTimer = setTimeout(() => {
      if (this.frame === null) return;
      this.state.layout = null;
      this.jumpTo = null;
      this.clearSelectionHistory();
      this.applySelectionEffect({ kind: "unlisted" });
      this.state.shown = null;
      this.state.unlisted = true;
      this.endPick({ kind: "cancelled" });
      this.publish();
    }, MEASURE_ANSWER_MS);
    // The sandbox has an opaque origin, so a concrete target origin cannot match it.
    target.contentWindow?.postMessage({ type: "measure" }, "*");
  }

  private receive = (event: MessageEvent): void => {
    if (this.frame === null) return;
    const message = acceptCanvasMessage(event, this.frame.contentWindow);
    if (message === null) return;
    if (message.type === "wheel") { this.touched(); this.wheelAt(message, boardToScreen(this.view, message), "text-point"); return; }
    if (message.type === "layout") { this.onLayout(message); return; }
    if (message.type === "anchors") { this.onAnchors(message); return; }
    if (message.type === "picked") { this.receivePicked(message); return; }
    if (message.type === "pick-started") { this.receivePickStarted(message); return; }
    if (message.type === "press") { this.touched(); this.pressed(); return; }
    if (message.type === "activity") { this.personActive(false); return; }
    if (message.type === "context") { this.onContext(message); return; }
    if (message.type === "text-range") { this.onTextRange(message); return; }
    if (message.type === "text-hit") { this.onTextHit(message); return; }
    if (message.type === "element-tree") { this.receiveElementTree(message); return; }
    if (message.type === "find") { this.receiveFind(message); return; }
    if (message.type === "selection-drag-start") { this.onSelectionDragStart(message); return; }
    if (message.type === "selection-drag-move") { this.onSelectionDragMove(message); return; }
    if (message.type === "selection-drag-end") { this.onSelectionDragEnd(message); return; }
    this.onSelectionMessage(message);
  };

  private expectation() {
    return { href: this.lastHref, height: this.frameHeight, seq: this.seq };
  }

  private onSelectionMessage(message: SelectionMessage): void {
    // Hover/modifier traffic cannot invalidate an outstanding selection reply.
    const hover = message.type === "hover" || (message.type === "key" && message.key === "Alt");
    const expected = { ...this.expectation(), seq: hover ? this.hoverSeq : this.seq };
    const verdict = acceptSelectionMessage(expected, message);
    if (verdict === "drop") return;
    if (message.type === "key") {
      // An Escape the canvas sent before its pick-start arrived still meant the pick.
      if (message.key === "Escape") this.forwardEscape();
      // Only a canvas focused by an ⌥-click sends these. Space down counts only while the iframe has focus, so a canvas
      // cannot raise the layer over clicks by itself; its release always counts.
      else if (message.key === "Space") this.shortcut({ kind: "space", down: message.down }, !this.onCanvasPage() || document.activeElement !== this.frame);
      else if (message.key === "Z") this.shortcut({ kind: "zoom", down: message.down, out: this.altHeld }, !this.onCanvasPage() || document.activeElement !== this.frame);
      else if (message.key === "V" || message.key === "H") this.shortcut({ kind: "tool", tool: message.key === "V" ? "select" : "hand" }, !this.onCanvasPage());
      else if (message.key === "Shift2") this.shortcut({ kind: "zoomSelection" }, !this.onCanvasPage());
      // Playing activates the prototype window, so a ⇧Space the canvas forged must not count, as for Space down.
      else if (message.key === "ShiftSpace") this.shortcut({ kind: "play" }, !this.onCanvasPage() || document.activeElement !== this.frame || !document.hasFocus());
      // Unlike Escape, an old modifier snapshot must not override a newer press.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the key check narrows the message to its Alt variant, which TypeScript cannot do after the V/H branch
      else if (message.key === "Alt" && message.seq >= this.hoverSeq) {
        this.hoverSeq = message.seq;
        this.altHeld = message.alt;
        this.drawMarks();
        this.setZoomOut(message.alt);
      }
      return;
    }
    if (message.type === "hover") {
      // The answer to the app's own hover-at is not the person moving; later hovers at that seq are.
      const asked = message.seq === this.refindSeq;
      this.refindSeq = null;
      // Over a frame label only the canvas's answer for that label's frame counts; a late iframe hover does not.
      this.hoverSeq = message.seq;
      const own = this.labelHover === null ? undefined : this.labelFrames.find(label => label.index === this.labelHover);
      if (this.labelHover === null || (own !== undefined && message.frame?.index === own.index && message.frame.id === own.frame.id)) {
        this.hoverRect = message.rect;
        this.hoverFrame = message.frame ?? null;
      } else {
        this.labelReply = { rect: message.rect, frame: message.frame ?? null };
        this.checkLabelHover();
      }
      this.drawMarks();
      if (!asked) this.personActive(false);
      return;
    }
    // A click's selection, not a command's answer: the person's, which stops following in a work turn.
    if (!this.commandReply(message)) { this.focusOnClick(); this.personActive(true); }
    this.seq = message.seq;
    this.selectionSeq = message.seq;
    const isControl = this.lastControlCommand !== null && message.seq === this.lastControlCommand.seq && message.answer === this.lastControlCommand.answer;
    if (this.lastControlCommand !== null && (isControl || message.seq > this.lastControlCommand.seq || message.answer === undefined)) this.lastControlCommand = null;
    const settleControl = () => {
      const pending = this.controlSelected; if (!pending || message.seq < pending.seq) return;
      // The canvas's report of nodes it lost, at the seq of a command it has not answered yet, is no answer to it.
      if (message.answer === "kept" && message.seq === pending.seq) return;
      this.finishControlSelection(message.seq !== pending.seq || message.answer !== pending.answer ? "superseded" : message.type === "clear" ? "cleared" : message.targets.length === 0 ? "missing" : "selected");
    };
    const pendingHistory = this.pendingHistory;
    if (pendingHistory !== null && message.seq === pendingHistory.seq) {
      if (pendingHistory.restoring) {
        if (message.type === "select" && message.answer === "select-anchor" && message.refused === undefined) {
          this.pendingHistory = null;
          if (message.targets.length > 0) this.applySelectionTargets(message.targets, verdict);
          else this.clearSelection(false);
          this.publish();
          settleControl();
          this.drainHistoryQueue();
          return;
        }
      } else {
        const reply = historyReply(message, pendingHistory, pendingHistory.origin);
        if (reply === "apply" && message.type === "select") {
          this.pendingHistory = null;
          this.applySelectionTargets(message.targets, verdict);
          if (this.selectionHistory !== null) {
            this.selectionHistory = { ...this.selectionHistory, history: { ...this.selectionHistory.history, index: pendingHistory.targetIndex } };
          }
          this.publish();
          settleControl();
          this.onSelectionStatus?.(`${this.state.selections.length} selected`, this.state.selections);
          this.refindHover(true);
          this.drainHistoryQueue();
          return;
        }
        if (reply === "skip") {
          this.pendingHistory = null;
          settleControl();
          if (!this.advanceSkippedHistory(pendingHistory.direction, pendingHistory.targetIndex, pendingHistory.origin)) this.drainHistoryQueue();
          return;
        }
      }
    }
    if (message.type === "clear") {
      if (message.answer !== "kept" && !isControl) {
        this.dropPendingHistory();
        this.recordPersonSelection([]);
      }
      this.clearSelection(false);
      this.publish();
      settleControl();
      return;
    }
    // Check cap refusal before empty-targets so the 33rd Shift-click keeps the 32 selected items intact.
    if (message.refused === "cap") {
      this.onToast?.(SELECTION_CAP_TEXT);
      settleControl();
      return;
    }
    if (this.reanchor !== null && this.reanchorSeq !== null && message.answer === "select-anchor" && message.seq === this.reanchorSeq) {
      const total = this.reanchor.length;
      const { remaining, toast } = selectionAfterReload(this.reanchor, message.targets);
      if (toast === "all") { this.applySelectionEffect({ kind: "anchorLost" }); this.publish(); settleControl(); return; }
      this.reanchor = null;
      this.reanchorSeq = null;
      this.markHidden = false;
      this.selectedRects = verdict === "apply" ? remaining.map(item => item.rect) : [];
      this.selectedRect = unionRect(this.selectedRects);
      this.state.selections = remaining.map(({ rect: _rect, ...view }) => view);
      this.state.selection = lastSelection(this.state.selections);
      this.state.notice = toast === "some" ? selectionLostSomeText(total - remaining.length, total) : "";
      this.drawMarks();
      this.publish();
      settleControl();
      return;
    }
    if (message.targets.length === 0) { this.applySelectionEffect({ kind: "anchorLost" }); this.publish(); settleControl(); return; }
    this.applySelectionTargets(message.targets, verdict);
    if (message.answer !== "kept" && !isControl) {
      this.dropPendingHistory();
      this.recordPersonSelection(anchorRequests(this.state.selections));
    }
    this.publish();
    settleControl();
    const view = this.state.selection;
    const after = this.contextAfter;
    this.dropContextWait();
    if (after !== null && view !== null && after.seq === message.seq && after.document === this.pickDocument && view.element === undefined && view.frameIndex === after.index && view.frame?.id === after.id) this.openBoardMenu(after.at, 0);
  }

  // A click takes a seq at least the renderer's, so it can take the seq of a command still on its way. A pick-frame
  // reply has no name, so it is the drawer's frame at that seq; of clears, only Esc's step past the outermost answers.
  private commandReply(message: Exclude<SelectionMessage, { type: "hover" | "key" }>): boolean {
    if (message.answer !== undefined) return true;
    if (message.type === "clear") return false;
    const asked = this.pickFrameCommand;
    const last = message.targets.at(-1) ?? null;
    return asked !== null && message.seq === asked.seq && last !== null && last.element === undefined && last.frame?.id === asked.id;
  }

  private applySelectionEffect(trigger: SelectionTrigger): void {
    if (this.state.selections.length === 0 && this.reanchor === null && trigger.kind !== "anchorLost") return;
    const effect = selectionAfter(trigger);
    if (!effect.keep) { this.clearSelection(effect.notice); return; }
    if (!effect.mark && this.state.selections.length > 0) {
      this.reanchor = anchorRequests(this.state.selections);
      this.markHidden = true;
      this.drawMarks();
    }
  }

  // Does not publish: callers publish once with their other changes.
  private clearSelection(notice: boolean): void {
    this.endSelectionDrag(true);
    this.dropContextWait();
    // The menu's target is gone; Radix returns focus to the canvas area as it closes.
    if (this.menuOpen) { this.menuOpen = false; this.boardMenu?.close(); }
    this.state.selections = [];
    this.state.selection = null;
    this.selectedRects = [];
    this.selectedRect = null;
    this.reanchor = null;
    this.reanchorSeq = null;
    this.markHidden = false;
    this.state.notice = notice ? SELECTION_LOST : "";
    this.drawMarks();
  }

  private post(message: object): void {
    // The sandbox has an opaque origin, so a concrete target origin cannot match it.
    this.frame?.contentWindow?.postMessage(message, "*");
  }

  // Not to an iframe still loading, as for sendHoverCommand: the seq would run ahead of the new document's clicks.
  private sendCommand(message: object): void {
    if (this.loading) return;
    this.seq += 1;
    this.post({ ...message, seq: this.seq });
  }

  // Not to an iframe still loading: its script cannot hear it, and the hover seq would run ahead of the new document and
  // drop its hovers. The first layout sends what changed meanwhile (resendHover).
  private sendHoverCommand(message: object): void {
    if (this.loading) return;
    this.hoverSeq += 1;
    this.post({ ...message, seq: this.hoverSeq });
  }

  // Without a selection, Esc and a blank click still raise the intent, so the person's latest action cancels a
  // pending Open.
  private clearOnEscape(): void {
    if (!shouldGuardEscape(this.state.selections, this.reanchor)) { this.cancelWorkspaceOpen(); return; }
    this.transition(() => this.escapeNow());
  }

  // Only the canvas knows the frames around the selection, so it answers the step on the selection channel. A selection
  // a reload is still looking for has no node to step from yet, so Esc clears it. Several selected clear at once.
  private stepOnEscape(): void {
    if (this.state.selections.length === 0 || this.reanchor !== null) { this.clearOnEscape(); return; }
    if (escapeAction(this.state.selections.length) === "clear") {
      const active = document.activeElement;
      const fromBubbleOrInspector = active !== null && (
        active === this.bubbleAdd?.button() ||
        active === this.bubbleInspect?.button() ||
        active === this.bubble?.play ||
        (typeof (active as Element).closest === "function" && (active as Element).closest("#doan-inspector-panel") !== null)
      );
      if (fromBubbleOrInspector) this.viewport.focus({ preventScroll: true });
      this.transition(() => this.escapeNow());
      return;
    }
    this.transition(() => {
      this.dropPendingHistory();
      this.personActive(true);
      this.sendCommand({ type: "select-parent" });
    });
  }

  // The person's deselect, which stops following in a work turn.
  private escapeNow(): void {
    if (this.state.selections.length === 0 && this.reanchor === null) return;
    this.dropPendingHistory();
    this.recordPersonSelection([]);
    this.personActive(true);
    this.sendCommand({ type: "clear" });
    this.clearSelection(false);
    this.publish();
  }

  undoSelection(context?: { modal?: boolean; overlay?: boolean; pageLocked?: boolean }): void {
    this.requestSelectionHistory("undo", context);
  }

  redoSelection(context?: { modal?: boolean; overlay?: boolean; pageLocked?: boolean }): void {
    this.requestSelectionHistory("redo", context);
  }

  private syncSelectionHistory(open: CanvasState["open"]): void {
    const key = findHostKey(open);
    if (key === null || open === null) return;
    if (this.selectionHistory !== null && this.selectionHistory.key === key) return;
    this.dropPendingHistory();
    this.selectionHistory = { key, folder: open.folder, history: emptySelectionHistory() };
  }

  private clearSelectionHistory(): void {
    this.dropPendingHistory();
    this.selectionHistory = null;
  }

  private dropPendingHistory(): void {
    this.pendingHistory = null;
    this.historyQueue = [];
  }

  private recordPersonSelection(anchors: readonly AnchorRequest[]): void {
    if (this.selectionHistory === null) return;
    this.selectionHistory = { ...this.selectionHistory, history: recordPerson(this.selectionHistory.history, anchors) };
  }

  private applySelectionTargets(targets: readonly import("./canvasMessage").SelectTarget[], verdict: "apply" | "applyWithoutRect"): void {
    this.reanchor = null;
    this.reanchorSeq = null;
    this.markHidden = false;
    this.selectedRects = verdict === "apply" ? targets.map(item => item.rect) : [];
    this.selectedRect = unionRect(this.selectedRects);
    this.state.selections = targets.map(({ rect: _rect, ...view }) => view);
    this.state.selection = lastSelection(this.state.selections);
    this.state.notice = "";
    this.drawMarks();
  }

  private canStepHistory(context?: { modal?: boolean; overlay?: boolean; pageLocked?: boolean }): boolean {
    if (this.frame === null || this.loading || this.state.unlisted || this.selectionHistory === null) return false;
    return selectionHistoryAllowed({
      canvasPage: this.onCanvasPage(),
      covered: this.covered,
      modal: context?.modal === true,
      overlay: context?.overlay === true || this.overlayOpen(),
      picking: this.state.picking,
      capturing: this.state.capturing,
      tool: this.tool,
      spaceDragging: this.spaceHeld || this.drag !== null,
      textDragging: this.textDragging || this.selectTextDragging(),
      labelDragging: this.labelDrag,
      selectionDragging: this.selectionDragging(),
      reanchoring: this.reanchor !== null,
      pageLocked: context?.pageLocked === true,
    });
  }

  private requestSelectionHistory(direction: "undo" | "redo", context?: { modal?: boolean; overlay?: boolean; pageLocked?: boolean }): void {
    if (!this.canStepHistory(context)) return;
    this.historyQueue.push(direction);
    if (this.pendingHistory === null) this.drainHistoryQueue();
  }

  private drainHistoryQueue(): void {
    while (this.pendingHistory === null && this.historyQueue.length > 0) {
      if (!this.canStepHistory()) {
        this.historyQueue = [];
        return;
      }
      const direction = this.historyQueue.shift()!;
      const origin = anchorRequests(this.state.selections);
      const step = direction === "undo"
        ? undoStep(this.selectionHistory!.history, origin)
        : redoStep(this.selectionHistory!.history);
      if (step === null) continue;
      this.beginHistoryStep(direction, step.index, step.anchors, origin);
    }
  }

  private beginHistoryStep(direction: "undo" | "redo", targetIndex: number, anchors: AnchorRequest[], origin: AnchorRequest[]): boolean {
    if (anchors.length === 0) {
      if (origin.length === 0) {
        return this.advanceSkippedHistory(direction, targetIndex, origin);
      }
      this.transition(() => {
        this.personActive(true);
        this.sendCommand({ type: "clear" });
        this.clearSelection(false);
        if (this.selectionHistory !== null) {
          this.selectionHistory = { ...this.selectionHistory, history: { ...this.selectionHistory.history, index: targetIndex } };
        }
        this.publish();
        this.onSelectionStatus?.("Nothing selected", this.state.selections);
        this.refindHover(true);
      });
      return false;
    }
    this.transition(() => {
      this.personActive(true);
      this.sendCommand({ type: "select-anchor", anchors });
      this.pendingHistory = { direction, seq: this.seq, targetIndex, origin };
    });
    return true;
  }

  private advanceSkippedHistory(direction: "undo" | "redo", failedIndex: number, origin: AnchorRequest[]): boolean {
    if (this.selectionHistory === null) return false;
    const nextIndex = direction === "undo" ? failedIndex - 1 : failedIndex + 1;
    const entries = this.selectionHistory.history.entries;
    if (nextIndex >= 0 && nextIndex < entries.length) {
      return this.beginHistoryStep(direction, nextIndex, entries[nextIndex]!.map(a => ({ ...a })), origin);
    }
    // No valid step remains: restore the pre-undo selection because the canvas already dropped it on empty select-anchor.
    if (origin.length === 0) return false;
    this.transition(() => {
      this.sendCommand({ type: "select-anchor", anchors: origin });
      this.pendingHistory = { direction, seq: this.seq, targetIndex: this.selectionHistory!.history.index, origin, restoring: true };
    });
    return true;
  }

  // The tree has its own channel, so no selection, hover or pick seq moves. False when no listed canvas has laid out.
  requestElementTree(): boolean {
    const document = this.pickDocument;
    if (document === null || this.frame === null || this.loading || this.state.unlisted) return false;
    this.treeSeq += 1;
    this.treeAsked = { document, seq: this.treeSeq };
    this.post({ type: "element-tree", document, seq: this.treeSeq });
    return true;
  }

  onElementTree(listener: (message: ElementTreeMessage) => void): () => void {
    this.treeListener = listener;
    return () => { if (this.treeListener === listener) this.treeListener = null; };
  }

  private receiveElementTree(message: ElementTreeMessage): void {
    const asked = this.treeAsked;
    if (asked === null || message.document !== asked.document || message.seq !== asked.seq || message.document !== this.pickDocument) return;
    this.treeListener?.(message);
    const pending = this.controlTreeRead;
    if (pending && pending.seq === message.seq && pending.target.document === message.document) {
      this.controlTreeRead = null; clearTimeout(pending.timer); pending.finish({ outcome: "read", nodes: message.nodes, truncated: message.truncated });
    }
  }

  // Iframe viewport px, as hover rects are; null takes it off and the canvas's own hover shows again.
  previewElement(rect: CanvasRect | null): void {
    if (this.treeHover === rect) return;
    this.treeHover = rect;
    this.drawMarks();
  }

  // Selected as a ⌘-click on that node would; the canvas answers on the selection channel like any select-anchor.
  selectElement(anchor: ElementTreeAnchor): void {
    if (this.frame === null || this.loading || this.state.unlisted) return;
    this.treeHover = null;
    this.transition(() => {
      this.dropPendingHistory();
      this.personActive(true);
      this.sendCommand({ type: "select-anchor", ...anchor });
    });
  }

  // Finds `query` in the shown canvas, or ends the find for a blank one. Its first answer makes the first match current
  // and brings it into `safe`, the canvas area's px left clear of the find bar and other chrome.
  find(query: string, safe: CanvasRect): void {
    const wanted = findQuery(query);
    if (wanted === null) { this.endFind(); return; }
    this.findText = wanted;
    this.findFresh = true;
    this.findSafe = safe;
    clearTimeout(this.findTimer);
    this.sendFind();
  }

  // Next (1) or previous (-1) match, wrapping; the view moves only for a match not already whole inside `safe`.
  findStep(direction: 1 | -1, safe: CanvasRect): void {
    const next = stepMatch(this.findCurrent, this.findMatches.length, direction);
    if (next < 0) return;
    this.findCurrent = next;
    this.findSafe = safe;
    this.revealMatch();
    this.findChanged();
  }

  // ⌘Return: the current match's element, as a ⌘-click on it would select it. False where that click would not select.
  selectFindMatch(): boolean {
    const match = this.findMatches[this.findCurrent];
    if (match === undefined || !canSelectMatch(this.tool, match) || this.frame === null || this.loading || this.state.unlisted) return false;
    this.selectElement(match.anchor);
    return true;
  }

  clearFind(): void { this.endFind(); }

  findView(): FindView { return { query: this.findText, matches: this.findMatches, current: this.findCurrent }; }

  // Told after every change of the find view: an answer, a step, an end.
  onFind(listener: (view: FindView) => void): () => void {
    this.findListener = listener;
    return () => { if (this.findListener === listener) this.findListener = null; };
  }

  private endFind(): void {
    clearTimeout(this.findTimer);
    const had = this.findText !== null || this.findMatches.length > 0;
    this.findText = null;
    this.findAsked = null;
    this.findMatches = [];
    this.findCurrent = -1;
    this.findFresh = false;
    if (had) this.findChanged();
  }

  private findChanged(): void {
    this.drawFind();
    this.findListener?.(this.findView());
  }

  // Screen px, outside the board transform, so a box keeps its 6 px floor at any zoom; the current match goes last, on top.
  private drawFind(): void {
    const matches = this.findMatches;
    if (this.findLayer === null) {
      if (matches.length === 0) return;
      const layer = document.createElement("div");
      layer.className = "find-hits";
      layer.setAttribute("aria-hidden", "true");
      this.overlay.append(layer);
      this.findLayer = { layer, hits: [] };
    }
    const { layer, hits } = this.findLayer;
    const size = this.viewportSize();
    let shown = 0;
    const draw = (rect: CanvasRect, current: boolean) => {
      const screen = boardRectToScreen(this.view, rect);
      const width = Math.max(screen.width, MIN_FIND_HIT), height = Math.max(screen.height, MIN_FIND_HIT);
      const left = screen.x + (screen.width - width) / 2, top = screen.y + (screen.height - height) / 2;
      if (left + width <= 0 || top + height <= 0 || left >= size.width || top >= size.height) return;
      let hit = hits[shown];
      if (hit === undefined) {
        hit = document.createElement("div");
        layer.append(hit);
        hits.push(hit);
      }
      shown += 1;
      hit.className = current ? "find-hit current" : "find-hit";
      hit.hidden = false;
      Object.assign(hit.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    };
    matches.forEach((match, index) => { if (index !== this.findCurrent) for (const rect of match.rects) draw(rect, false); });
    for (const rect of matches[this.findCurrent]?.rects ?? []) draw(rect, true);
    for (const hit of hits.slice(shown)) hit.hidden = true;
  }

  // Not to an iframe still loading or a canvas that never laid out: the next layout sends it.
  private sendFind(): void {
    const document = this.pickDocument;
    if (this.findText === null || document === null || this.frame === null || this.loading || this.state.unlisted) return;
    this.findSeq += 1;
    this.findAsked = { document, seq: this.findSeq };
    this.post({ type: "find", document, seq: this.findSeq, query: this.findText });
  }

  // A redrawn document is searched at once; the canvas's own layout changes once they settle. Neither moves the view.
  private findAfterLayout(): void {
    if (this.findText === null) return;
    clearTimeout(this.findTimer);
    if (this.findAsked?.document !== this.pickDocument) { this.sendFind(); return; }
    this.findTimer = setTimeout(() => this.sendFind(), FIND_SETTLE_MS);
  }

  private receiveFind(message: FindMessage): void {
    const asked = this.findAsked;
    if (this.findText === null || asked === null || message.document !== asked.document || message.seq !== asked.seq || message.document !== this.pickDocument) return;
    this.findMatches = message.matches;
    if (this.findFresh) {
      this.findFresh = false;
      this.findCurrent = message.matches.length > 0 ? 0 : -1;
      if (this.findCurrent >= 0) this.revealMatch();
    } else this.findCurrent = clampMatch(this.findCurrent, message.matches.length);
    this.findChanged();
  }

  // The person's move, so following leaves the view alone; the zoom stays.
  private revealMatch(): void {
    this.personActive(true);
    const rects = this.findMatches[this.findCurrent]?.rects;
    const bounds = rects === undefined ? null : matchBounds(rects);
    const next = bounds === null ? null : revealView(bounds, this.findSafe, this.view);
    if (next === null) return;
    this.view = next;
    this.applyView("person");
  }

  onPicked(listener: (result: PickResult) => void): () => void {
    this.pickListener = listener;
    return () => { if (this.pickListener === listener) this.pickListener = null; };
  }

  // false: no canvas is shown. A reload in progress keeps the pick for the new document's first layout.
  pick(): boolean {
    if (this.frame === null || this.state.open === null || this.state.status !== null || this.state.unlisted) return false;
    if (this.state.picking) return true;
    // Ahead of pick-start, so the script lets go of the selection before picking.
    this.dropSelection();
    // Capture mode already cleared it, and its layer kept every press from the canvas since.
    if (!this.state.capturing) this.clearText(true);
    this.endCapture();
    this.dropHeldSelect();
    this.state.picking = true;
    this.pickRun++;
    this.armPick();
    this.syncFrameInput();
    this.publish();
    return true;
  }

  cancelPick(): void {
    if (!this.state.picking) return;
    this.endPick({ kind: "cancelled" });
    this.publish();
  }

  // false: no board is drawn. A reload in progress keeps capture mode and the drag. A pick ends; the selection stays.
  startCapture(): boolean {
    if (this.state.open === null || !this.boardShown()) return false;
    if (this.state.capturing) return true;
    // The capture image shows no highlight. A pick in progress already cleared it.
    if (!this.state.picking) this.clearText(true);
    this.endPick({ kind: "cancelled" });
    this.dropHeldSelect();
    this.makeCaptureLayer();
    this.state.capturing = true;
    this.publish();
    return true;
  }

  cancelCapture(): void {
    if (!this.state.capturing) return;
    this.endCapture();
    this.publish();
  }

  onCapture(listener: CaptureListener): () => void {
    this.captureListener = listener;
    return () => { if (this.captureListener === listener) this.captureListener = null; };
  }

  // Does not publish: callers do.
  private endCapture(): void {
    if (!this.state.capturing) return;
    this.state.capturing = false;
    if (this.captureDrag !== null) { this.captureDrag.dropped = true; this.drawMarquee(); }
  }

  // A drag on the board ends at once, as Hand's does.
  private endCaptureWithBoard(): void {
    this.stopCaptureDrag();
    this.endCapture();
  }

  // Under the canvas chrome, so Stop, Open, Reload and the tools row stay clickable, and the wheel still reaches
  // wheelOnMargin through `.area`.
  private makeCaptureLayer(): void {
    if (this.captureLayer !== null) return;
    const layer = document.createElement("div");
    layer.className = "capture-layer";
    layer.setAttribute("aria-hidden", "true");
    layer.hidden = true;
    const marquee = document.createElement("div");
    marquee.className = "capture-marquee";
    marquee.hidden = true;
    layer.append(marquee);
    layer.addEventListener("pointerdown", this.captureDown);
    layer.addEventListener("pointermove", this.captureMove);
    layer.addEventListener("pointerup", this.captureUp);
    layer.addEventListener("pointercancel", this.captureDropped);
    layer.addEventListener("lostpointercapture", this.captureDropped);
    layer.addEventListener("pointerdown", this.zoomDown);
    layer.addEventListener("pointermove", this.zoomMove);
    layer.addEventListener("pointerup", this.zoomUp);
    layer.addEventListener("pointercancel", this.zoomDropped);
    layer.addEventListener("lostpointercapture", this.zoomDropped);
    this.layer.after(layer);
    this.captureLayer = layer;
    this.marquee = marquee;
  }

  // The layer never takes focus, so focus stays where the person left it.
  private captureDown = (event: PointerEvent): void => {
    event.preventDefault();
    if (event.button !== 0 || this.captureDrag !== null || !this.state.capturing || this.captureLayer === null) return;
    this.captureLayer.setPointerCapture(event.pointerId);
    const at = this.areaPoint(event);
    this.captureDrag = { pointerId: event.pointerId, start: at, end: at, dropped: false };
    this.drawMarquee();
  };

  // Screen px: a wheel pan during the drag moves the canvas under a fixed marquee.
  private captureMove = (event: PointerEvent): void => {
    const drag = this.captureDrag;
    if (drag === null || event.pointerId !== drag.pointerId || drag.dropped) return;
    drag.end = this.areaPoint(event);
    this.drawMarquee();
  };

  // The layer comes down only here, after the release it took. A click, a small area, a dropped drag or a document not
  // laid out yet takes nothing and capture mode goes on.
  private captureUp = (event: PointerEvent): void => {
    const drag = this.captureDrag;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    const area = drag.dropped || this.loading ? null : captureRect(drag.start, this.areaPoint(event), this.viewportSize());
    this.stopCaptureDrag();
    if (area === null) { this.syncLayer(); return; }
    const origin = this.viewport.getBoundingClientRect();
    const rect = { ...area, x: Math.round(area.x + origin.left), y: Math.round(area.y + origin.top) };
    this.endCapture();
    this.publish();
    this.snapshot(rect);
  };

  // The drag only; capture mode goes on.
  private captureDropped = (event: PointerEvent): void => {
    if (this.captureDrag === null || event.pointerId !== this.captureDrag.pointerId) return;
    this.stopCaptureDrag();
    this.syncLayer();
  };

  // Does not redraw the layers: callers do.
  private stopCaptureDrag(): void {
    const drag = this.captureDrag;
    if (drag === null) return;
    this.captureDrag = null;
    if (this.captureLayer?.hasPointerCapture(drag.pointerId)) this.captureLayer.releasePointerCapture(drag.pointerId);
    this.drawMarquee();
  }

  private zoomDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.zoomCursor === null || this.zoomDrag !== null || this.captureLayer === null) return;
    this.captureLayer.setPointerCapture(event.pointerId);
    const at = this.areaPoint(event);
    this.zoomDrag = { pointerId: event.pointerId, start: at, end: at, dropped: false };
    this.drawMarquee();
  };

  private zoomMove = (event: PointerEvent): void => {
    const drag = this.zoomDrag;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    drag.end = this.areaPoint(event);
    this.drawMarquee();
  };

  private zoomUp = (event: PointerEvent): void => {
    const drag = this.zoomDrag;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    const at = this.areaPoint(event);
    const size = this.viewportSize();
    const area = captureRect(drag.start, at, size);
    this.stopZoomDrag();
    if (this.frame !== null) {
      this.view = area === null ? zoomAt(this.view, event.altKey ? 1 / ZOOM_STEP : ZOOM_STEP, drag.start, ZOOM_LIMITS) : areaView(area, size, FIT_INSET, this.view);
      this.applyView();
    }
    this.syncLayer();
  };

  private zoomDropped = (event: PointerEvent): void => {
    if (this.zoomDrag === null || event.pointerId !== this.zoomDrag.pointerId) return;
    this.stopZoomDrag();
    this.syncLayer();
  };

  // Does not redraw the layers: callers do.
  private stopZoomDrag(): void {
    const drag = this.zoomDrag;
    if (drag === null) return;
    this.zoomDrag = null;
    if (this.captureLayer?.hasPointerCapture(drag.pointerId)) this.captureLayer.releasePointerCapture(drag.pointerId);
    this.drawMarquee();
  }

  // ⌥ pressed or released while Z is held turns the cursor; the click reads its own ⌥.
  private setZoomOut(out: boolean): void {
    if (!this.zoomHeld || this.zoomOut === out) return;
    this.zoomOut = out;
    this.syncLayer();
  }

  private drawMarquee(): void {
    if (this.marquee === null) return;
    const drag = this.captureDrag ?? this.zoomDrag;
    const rect = drag === null || drag.dropped ? null : captureRect(drag.start, drag.end, this.viewportSize());
    this.marquee.hidden = rect === null;
    if (rect !== null) Object.assign(this.marquee.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  }

  private areaPoint(event: PointerEvent): Point {
    const origin = this.viewport.getBoundingClientRect();
    return { x: event.clientX - origin.left, y: event.clientY - origin.top };
  }

  // The root attribute hides the marks by opacity, so nothing moves and focus stays. The second frame lets the hidden
  // paint reach the window before main reads its pixels.
  private snapshot(rect: Rect): void {
    const take = this.captureListener?.(rect) ?? null;
    if (take === null) return;
    if (this.snapshots++ === 0) document.documentElement.setAttribute("data-capture-snapshot", "");
    const first = requestAnimationFrame(() => {
      this.snapshotFrames.delete(first);
      const second = requestAnimationFrame(() => {
        this.snapshotFrames.delete(second);
        let shot: Promise<unknown>;
        try { shot = take(); } catch (error) { shot = Promise.reject(error); }
        void shot.then(() => {}, (error: unknown) => { console.error("canvas capture failed", error); }).then(() => this.snapshotSettled());
      });
      this.snapshotFrames.add(second);
    });
    this.snapshotFrames.add(first);
  }

  private snapshotSettled(): void {
    if (this.snapshots === 0) return;
    if (--this.snapshots === 0) document.documentElement.removeAttribute("data-capture-snapshot");
  }

  // The token keeps a command from reaching the document that replaces this one.
  private armPick(): void {
    if (this.loading || this.frame === null || this.pickDocument === null) return;
    this.pickSeq += 1;
    this.activePick = this.pickSeq;
    this.pickAcked = false;
    this.post({ type: "pick-start", document: this.pickDocument, seq: this.pickSeq });
    this.syncFrameInput();
  }

  // A new document starts its pick seq at 0 and is not picking, so it gets no cancel.
  private resetPickChannel(): void {
    this.activePick = null;
    this.pickSeq = 0;
    this.pickAcked = false;
    this.syncFrameInput();
  }

  // Off until the document acknowledges a pick, since a click there would still select; pans and zooms then land on
  // the board's margin handlers.
  private syncFrameInput(): void {
    if (this.frame) this.frame.style.pointerEvents = this.state.picking && !this.pickAcked ? "none" : "";
  }

  private receivePickStarted(message: PickStartedMessage): void {
    if (!this.state.picking || message.pick !== this.activePick || message.document !== this.pickDocument ||
      this.lastHref === null || !sameDocument(this.lastHref, message.href)) return;
    this.pickAcked = true;
    this.syncFrameInput();
  }

  // Does not publish: the listener hears the result after the caller's publish.
  private endPick(result: PickResult): void {
    if (!this.state.picking) return;
    this.state.picking = false;
    if (this.activePick !== null && this.pickDocument !== null) {
      this.pickSeq += 1;
      this.post({ type: "pick-cancel", document: this.pickDocument, seq: this.pickSeq });
    }
    this.activePick = null;
    this.pickAcked = false;
    this.syncFrameInput();
    this.pickEnded = result;
  }

  // A reply counts only for the pick-start in force in the current document; one from a replaced document carries
  // another token.
  private receivePicked(message: PickedMessage): void {
    if (!this.state.picking || this.activePick === null || message.pick !== this.activePick || message.document !== this.pickDocument ||
      this.lastHref === null || !sameDocument(this.lastHref, message.href)) return;
    if ("cancelled" in message) { this.cancelPick(); return; }
    // Only frames and what is in them can be chips; a forged or stray reply outside every frame keeps picking
    // (targetAnchor itself takes any named frame or element).
    if ("target" in message && !message.target.frame?.id) return;
    const frames = this.state.layout?.frames ?? [];
    const anchor = "target" in message ? targetAnchor(message.target) : pointAnchor(message.point, frames);
    if (anchor === null) return;
    this.endPick({ kind: "picked", anchor, frames });
    this.publish();
  }

  private keydown = (event: KeyboardEvent): void => {
    this.dropContextWait();
    if (!this.workspaceActive || this.covered) return;
    if (event.key === "Alt") {
      // Focus may move into the canvas before keyup; fence off earlier snapshots.
      if (!this.altHeld) this.sendHoverCommand({ type: "hover-alt", alt: true });
      this.altHeld = true;
      this.drawMarks();
      this.setZoomOut(true);
      return;
    }
    if (event.key === PRIMARY_KEY) {
      // Every press, not only a change: a release inside a focused canvas never reaches the app.
      if (!event.repeat) this.setMeta(true);
      return;
    }
    if (event.key === "Shift") {
      if (!event.repeat) this.setShift(true);
      return;
    }
    if (event.key === "F10" && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && Object.is(document.activeElement, this.viewport)) {
      if (this.openFromKeyboard()) event.preventDefault();
      return;
    }
    const shortcut = toolShortcut(event, { canvasPage: this.canvasPage });
    if (shortcut !== null) { if (this.shortcut(shortcut, false)) event.preventDefault(); return; }
    // A held Space's repeats keep its default (scrolling, pressing) off too.
    if ((event.code === "Space" && event.repeat && this.spaceHeld) || (event.code === "KeyZ" && event.repeat && this.zoomHeld)) { event.preventDefault(); return; }
    const tooltipOnly = this.tooltipEscape?.event === event && !this.tooltipEscape.handledAfter;
    this.tooltipEscape = null;
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229 || (event.defaultPrevented && !tooltipOnly)) return;
    // It cancels the native label drag; the selection is left as it was.
    if (this.labelDrag && canvasDragging()) { event.preventDefault(); return; }
    if (this.selectionDragging()) { event.preventDefault(); this.endSelectionDrag(true); return; }
    // Esc while picking cancels only the pick, wherever focus is. Menus and the `/` list handle their Esc first.
    const step = this.escape(editableTarget(event.target), event.repeat);
    if (step === "cancelPick" || step === "cancelCapture" || step === "selectTool" || step === "clearText") event.preventDefault();
  };

  // A toolbar tooltip takes Escape at the capture phase and Radix prevents it right after this call, so keydown would
  // skip it (ARCHITECTURE §3 'Actions and focus'); Radix's prevention is its first call, a later one is someone else's.
  toolbarEscape(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const mark = { event, handledAfter: false };
    const prevent = event.preventDefault.bind(event);
    let tooltip = true;
    event.preventDefault = () => { if (tooltip) tooltip = false; else mark.handledAfter = true; prevent(); };
    this.tooltipEscape = mark;
  }

  // A focused canvas's Escape never reaches the app's document, where Radix's layers listen, so it is replayed there
  // as the key itself would arrive.
  private forwardEscape(): void {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  }

  // A held Esc's auto-repeat takes no Select step, so one press steps back one level instead of walking all the way out.
  private escape(editable: boolean, repeat = false): ReturnType<typeof escapeStep> {
    // Esc during Hand's text drag ends it and clears the range, as in Select, before it turns Hand off.
    if (this.drag?.mode === "text" && !editable && !this.state.picking && !this.state.capturing) {
      this.drag.mode = "ended";
      this.clearText(true);
      this.syncLayer();
      return "clearText";
    }
    const step = escapeStep({ picking: this.state.picking, capturing: this.state.capturing, hand: this.canvasPage && (this.pendingTool ?? this.tool) === "hand", editable, canvasText: this.hasText() });
    if (step === "cancelPick") this.cancelPick();
    else if (step === "cancelCapture") this.cancelCapture();
    else if (step === "selectTool") { this.toolChosen = true; this.applyTool("select"); }
    else if (step === "clearText") this.clearText();
    else if (step === "stepSelection" && !repeat) this.stepOnEscape();
    return step;
  }

  // A pick and capture mode run ahead of the tool, so they take neither. Returns whether the key was the canvas's.
  private shortcut(shortcut: ToolShortcut, ignored: boolean): boolean {
    if (shortcut.kind === "space" && !shortcut.down) {
      const held = this.spaceHeld;
      this.spaceHeld = false;
      this.syncLayer();
      return held;
    }
    if (shortcut.kind === "zoom" && !shortcut.down) {
      const held = this.zoomHeld;
      this.zoomHeld = false;
      this.syncLayer();
      return held;
    }
    if (ignored || this.state.picking || this.state.capturing) return false;
    // The key is still the canvas's, so nothing else acts on it.
    if (this.textDragging || this.selectionDragging()) return true;
    if (shortcut.kind === "tool") { this.toolChosen = true; this.applyTool(shortcut.tool); return true; }
    if (shortcut.kind === "zoomSelection") return this.zoomToSelection();
    if (shortcut.kind === "play") { this.playKey?.(); return true; }
    // A Space or Z held from here does not act on the board that comes later.
    if (!this.boardDrawn()) return false;
    if (shortcut.kind === "zoom") {
      this.zoomHeld = true;
      this.zoomOut = shortcut.out;
      this.syncLayer();
      return true;
    }
    this.spaceHeld = true;
    this.syncLayer();
    return true;
  }

  private keyup = (event: KeyboardEvent): void => {
    const shortcut = toolShortcut(event, { canvasPage: this.canvasPage });
    if (shortcut !== null) { if (this.shortcut(shortcut, false)) event.preventDefault(); return; }
    if (event.key === PRIMARY_KEY) { this.setMeta(false); return; }
    if (event.key === "Shift") { this.setShift(false); return; }
    if (event.key !== "Alt") return;
    this.altHeld = false;
    this.sendHoverCommand({ type: "hover-alt", alt: false });
    this.drawMarks();
    this.setZoomOut(false);
  };

  // The hover channel: ⌘ and ⇧ change only what the canvas's hover shows, never a selection command's seq.
  private setMeta(down: boolean): void {
    this.metaHeld = down;
    this.sendHoverCommand({ type: "hover-meta", meta: down });
  }

  private setShift(down: boolean): void {
    this.shiftHeld = down;
    this.sendHoverCommand({ type: "hover-shift", shift: down });
  }

  // The window's blur also fires when focus moves into the canvas iframe; only the app losing focus releases Space.
  private appBlur = (): void => {
    if (document.hasFocus()) return;
    this.releaseInput();
    if (this.metaHeld) this.setMeta(false);
    if (this.shiftHeld) this.setShift(false);
    // Option released in another app never comes back as a keyup either.
    if (this.altHeld) {
      this.altHeld = false;
      this.sendHoverCommand({ type: "hover-alt", alt: false });
      this.drawMarks();
    }
  };

  // The app hears no pointer move over the canvas iframe, so to show a hover again at a resting pointer it sends main's
  // OS cursor point (hover-at) and the canvas finds what is under it.
  private refindOnLoad = false;
  private refindSeq: number | null = null;
  private refindHover(force = false): void {
    if ((!force && this.hoverRect !== null) || this.loading || this.frame === null) return;
    const frame = this.frame;
    this.pointer().then(point => {
      if (point === null || frame !== this.frame || (!force && this.hoverRect !== null) || this.loading || !this.onCanvasPage() || this.covered) return;
      if (this.layerShown || this.captureShown || this.textDragging || this.selectionDragging() || this.overlayOpen()) return;
      const area = this.viewport.getBoundingClientRect();
      if (point.x < area.left || point.x >= area.right || point.y < area.top || point.y >= area.bottom) return;
      if (document.elementFromPoint(point.x, point.y) !== frame) return;
      const at = screenToBoard(this.view, { x: point.x - area.left, y: point.y - area.top });
      this.sendHoverCommand({ type: "hover-at", x: at.x, y: at.y });
      this.refindSeq = this.hoverSeq;
    }, (error: unknown) => { console.error("pointer:get failed", error); });
  }

  // Focus moving is the only sign here that a menu or popover opened or closed.
  private focusMoved = (): void => {
    this.dropContextWait();
    if (this.altHeld) this.drawMarks();
  };

  // stopDrag drops the drag before the lost capture reaches layerUp, so the canvas's drag is released here.
  private releaseInput(): void {
    this.spaceHeld = false;
    this.zoomHeld = false;
    this.stopZoomDrag();
    this.endSelectionDrag(true);
    this.stopCaptureDrag();
    const hand = this.drag?.mode === "asking" || this.drag?.mode === "text";
    if (hand) this.post({ type: "text-release", epoch: this.textEpoch });
    // Without a press it ends whatever the canvas holds, as a Select press it has not reported yet.
    else if (this.drag === null) this.post(this.selectTextDragging() ? this.selectRelease() : { type: "text-release", epoch: this.textEpoch });
    if (hand || this.selectTextDragging()) this.textReleasedHere();
    this.finishDrag();
  }

  // Select's drag lives in the canvas, which keeps its capture through ⌘Tab.
  private selectTextDragging(): boolean {
    return this.drag === null && (this.textDragging || this.textCheck?.message.dragging === true);
  }

  private selectRelease(): { type: "text-release"; epoch: number; press?: number } {
    const press = this.knownPress();
    return press === undefined ? { type: "text-release", epoch: this.textEpoch } : { type: "text-release", epoch: this.textEpoch, press };
  }

  private knownPress(): number | undefined {
    return this.textCheck?.message.dragging === true ? this.textCheck.message.press : this.textPress;
  }

  private textReleasedHere(): void {
    this.stopEdgePan();
    if (!this.textDragging && this.textCheck?.message.dragging !== true) return;
    this.releasedPress = this.knownPress();
    this.textReleased = true;
    this.textDragging = false;
    this.textBounds = null;
    this.drawMarks();
  }

  private pointerOnApp = (event: PointerEvent): void => {
    // The canvas holds the pointer through a Select drag, so the app hears one only once the button is up; the canvas's
    // own pointerup normally reports that first.
    if ((event.buttons & 1) === 0 && this.selectionDragging()) {
      this.endSelectionDrag(true);
    }
    if ((event.buttons & 1) === 0 && this.selectTextDragging()) {
      this.post(this.selectRelease());
      this.textReleasedHere();
    }
    this.altHeld = event.altKey;
    this.setZoomOut(event.altKey);
    // ⌘ or ⇧ released inside a focused canvas never reaches the app as a keyup; a stale one would be resent to every reload.
    this.metaHeld = event[PRIMARY];
    this.shiftHeld = event.shiftKey;
    // Over the canvas itself the move arrives as its hover message.
    if (Object.is(event.target, this.viewport) || Object.is(event.target, this.layer)) this.personActive(false);
    // OOPIFs do not reliably receive pointerout when the pointer enters the app. Over a label the hover is the label's.
    if (event.target !== this.frame && this.hoverRect !== null && this.labelHover === null) {
      this.hoverRect = null;
      this.sendHoverCommand({ type: "hover-leave" });
    }
    this.drawMarks();
  };

  // A press that began on a label and ends past it is the label gesture's, never a margin click.
  private pressOnApp = (event: PointerEvent): void => {
    this.shiftHeld = event.shiftKey;
    this.dropContextWait();
    this.labelGesture = null;
    this.labelDrag = false;
    this.secondaryPress = isSecondaryPress(event, windowPlatform()) && (Object.is(event.target, this.viewport) || Object.is(event.target, this.board));
  };

  private clickOnMargin = (event: MouseEvent): void => {
    if (!Object.is(event.target, this.viewport) && !Object.is(event.target, this.board)) return;
    if (this.labelGesture !== null) { this.labelGesture = null; return; }
    // Both iframes are inert while the old one stays, so a press over the canvas lands here.
    if (this.outgoing !== null) return;
    if (event.button !== 0 || isSecondaryPress(event, windowPlatform()) || event.altKey) return;
    // The board margin is outside every frame: picking goes on and the selection stays.
    if (this.state.picking) return;
    this.viewport.focus(CLICK_FOCUS);
    this.clearText(true);
    this.clearOnEscape();
  };

  // A focused search box closing with its list would drop focus to the body, so it goes to the canvas area instead. The
  // isConnected check holds only while the Presets popover has no close animation.
  private touched(): void {
    for (const listener of [...this.touchListeners]) listener();
  }

  private pressed(): void {
    const focused = document.activeElement;
    for (const listener of [...this.pressListeners]) listener();
    const now = document.activeElement;
    if (focused !== null && focused !== document.body && !(focused as Node).isConnected && (now === null || now === document.body)) this.viewport.focus(CLICK_FOCUS);
  }

  // The app gets no pointer event over the out-of-process iframe, and a canvas can send a click message without a
  // click, so focus moves only when main's OS cursor reading, taken soon after, is over the canvas area. Never in a pick.
  private focusOnClick(): void {
    if (this.state.picking) return;
    const tag = ++this.clickTag;
    const asked = Date.now();
    const focused = document.activeElement;
    this.pointer().then(point => {
      if (point === null || tag !== this.clickTag || this.state.picking || document.activeElement !== focused || Date.now() - asked > CLICK_CURSOR_MS) return;
      const area = this.viewport.getBoundingClientRect();
      if (point.x >= area.left && point.x < area.right && point.y >= area.top && point.y < area.bottom) this.viewport.focus(CLICK_FOCUS);
    }, (error: unknown) => { console.error("pointer:get failed", error); });
  }

  // A canvas can forge `context`, so the menu opens only at main's OS cursor read inside the canvas area within 500 ms,
  // as a click's focus check (ARCHITECTURE §3 'Untrusted messages'), and only for the selection the renderer holds now.
  // It must name this document and the selection last applied, with no command waiting for its reply; focus moved
  // elsewhere meanwhile cancels it, as for a click's focus, except the right-click's own move to the canvas area.
  private onContext(message: ContextMessage): void {
    const current = () => message.document === this.pickDocument && message.seq === this.selectionSeq && this.seq === this.selectionSeq && this.state.selection !== null;
    if (this.lastHref === null || !sameDocument(this.lastHref, message.href) || !current()) return;
    const tag = ++this.contextTag;
    const asked = Date.now();
    const focused = document.activeElement;
    this.pointer().then(point => {
      if (tag !== this.contextTag || !current()) return;
      const now = document.activeElement;
      if (now !== focused && !Object.is(now, this.viewport)) return;
      this.openBoardMenu(point, Date.now() - asked);
    }, (error: unknown) => { console.error("pointer:get failed", error); });
  }

  private dropContextWait(): void {
    if (this.contextAfter !== null) clearTimeout(this.contextAfter.timer);
    this.contextAfter = null;
  }

  private contextState(): ContextOpenState {
    return {
      page: this.onCanvasPage() && !this.covered && this.boardShown(), overlay: this.overlayOpen(), selected: this.state.selection !== null,
      refinding: this.reanchor !== null || this.markHidden, tool: this.tool, spaceHeld: this.spaceHeld, picking: this.state.picking, capturing: this.captureHeld(),
      textDragging: this.textDragging || this.selectTextDragging() || this.drag !== null, labelDragging: this.labelDrag || this.selectionDragging(),
    };
  }

  // `age`: how old main's reading is; 0 for a point the app's own event gave.
  private openBoardMenu(point: MenuPoint | null, age: number): boolean {
    const area = this.viewport.getBoundingClientRect();
    if (point === null || !contextOpens(this.contextState(), { point, age, area })) return false;
    this.menuOpen = true;
    this.boardMenu?.open(point);
    return true;
  }

  // The keyboard's menu (Shift+F10, VoiceOver's VO+Shift+M) for the selection, at its start edge below its size bubble.
  private openFromKeyboard(): boolean {
    if (this.selectedRect === null || this.markHidden) return false;
    const area = this.viewport.getBoundingClientRect();
    const box = boardRectToScreen(this.view, this.selectedRect);
    const left = area.left + box.x, top = area.top + box.y;
    const size = this.marks?.size;
    const bubble = size && !this.marks!.selected.hidden && typeof size.getBoundingClientRect === "function" ? size.getBoundingClientRect().bottom : null;
    // The anchor may sit on the area's bottom or right edge, which a cursor reading would fail; nothing was read here.
    if (!contextAllowed(this.contextState())) return false;
    this.menuOpen = true;
    this.boardMenu?.open(keyboardMenuAt({ left, top, right: left + box.width, bottom: top + box.height }, bubble, area));
    return true;
  }

  // On the area itself: a right-click on the board margin clears as a click there does; with no press before it, the
  // event is the keyboard's. Other targets (notices, the bubble) keep their own menus.
  private contextOnArea = (event: MouseEvent): void => {
    const pointer = this.secondaryPress;
    this.secondaryPress = false;
    if (!Object.is(event.target, this.viewport) && !Object.is(event.target, this.board)) return;
    if (pointer) {
      if (!this.state.picking && this.outgoing === null) this.clearOnEscape();
      return;
    }
    if (Object.is(event.target, this.viewport) && Object.is(document.activeElement, this.viewport) && this.openFromKeyboard()) event.preventDefault();
  };

  // False under the capture layer, or in Hand the drag layer and the capture layer would both be up.
  private boardDrawn(): boolean {
    return !this.state.picking && !this.captureHeld() && this.boardShown();
  }

  private boardShown(): boolean {
    return this.frame !== null && this.state.status === null && !this.state.unlisted;
  }

  private captureHeld(): boolean { return this.state.capturing || this.captureDrag !== null; }

  private syncLayer(): void {
    // Capture mode and a text range end with the board they were on.
    if (!this.boardShown()) { this.endCaptureWithBoard(); this.resetText(); }
    const capture = this.captureHeld();
    const board = this.boardDrawn();
    // A drag and a held Space end with the board they were on; the tool stays.
    if (!board) { this.stopDrag(); this.spaceHeld = false; this.stopZoomDrag(); this.zoomHeld = false; }
    const zoom = board && (this.zoomDrag !== null || (this.zoomHeld && !this.spaceHeld && this.drag === null)) ? (this.zoomOut ? "out" : "in") : null;
    const show = board && zoom === null && (this.tool === "hand" || this.spaceHeld || this.drag !== null);
    // Chromium recomputes the cursor over the iframe only when the iframe's own cursor value changes, and reliably only
    // after a frame without the layer has been drawn; a resting pointer keeps the canvas's cursor, so it shows the hand.
    if (show !== this.layerShown) {
      this.sendHoverCommand({ type: "hover-hand", hand: show });
      if (!show) this.flipFrameCursor();
    }
    // A resting pointer keeps the canvas's cursor (POSTMORTEM 2026-11-13), so the canvas shows the zoom cursor too.
    if (zoom !== this.zoomCursor) {
      if (zoom !== null) this.makeCaptureLayer();
      this.sendHoverCommand({ type: "hover-zoom", zoom: zoom ?? "none" });
      if (zoom === null && !show) this.flipFrameCursor();
    }
    const covering = capture || zoom !== null;
    if ((show && !this.layerShown) || (covering && !this.captureShown)) {
      // The iframe gets no pointermove under the layer, and an OOPIF's pointerout cannot be trusted.
      this.hoverRect = null;
      this.labelHover = null;
      this.sendHoverCommand({ type: "hover-leave" });
    }
    this.layerShown = show;
    this.layer.hidden = !show;
    this.zoomCursor = zoom;
    this.captureShown = covering;
    if (this.captureLayer !== null) {
      this.captureLayer.hidden = !covering;
      if (zoom === null) delete this.captureLayer.dataset.zoom;
      else this.captureLayer.dataset.zoom = zoom;
    }
    if (!show || this.tool !== "hand" || this.spaceHeld) this.textHover = false;
    if (this.drag?.mode === "pan") this.layer.dataset.grabbing = "";
    else delete this.layer.dataset.grabbing;
    if (this.drag === null ? this.textHover : this.drag.mode === "text" || (this.drag.mode === "asking" && this.textHover)) this.layer.dataset.text = "";
    else delete this.layer.dataset.text;
    this.drawMarks();
  }

  private flipFrameCursor(): void {
    const frame = this.frame;
    if (frame === null) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      // The iframe's computed cursor starts as auto, so the first change is to default.
      frame.style.cursor = frame.style.cursor === "default" ? "auto" : "default";
    }));
  }

  // Does not publish or redraw: callers do, once the tool chosen during the drag is in.
  private stopDrag(): void {
    const drag = this.drag;
    if (drag === null) return;
    this.drag = null;
    if (this.layer.hasPointerCapture(drag.pointerId)) this.layer.releasePointerCapture(drag.pointerId);
    if (this.pendingTool !== null) { const tool = this.pendingTool; this.pendingTool = null; if (tool !== this.tool) this.enterTool(tool); }
  }

  private finishDrag(): void {
    const before = this.tool;
    this.stopDrag();
    if (this.tool !== before) this.publish();
    else this.syncLayer();
  }

  // The layer never takes focus; a drag in Hand moves it to the canvas area as a click would, while a held Space
  // already has it where Space came from.
  private layerDown = (event: PointerEvent): void => {
    event.preventDefault();
    if (event.button !== 0 || this.drag !== null) return;
    if (!this.spaceHeld) this.viewport.focus(CLICK_FOCUS);
    this.layer.setPointerCapture(event.pointerId);
    // Hand's press is the canvas's next primary press, so it ends the range as in Select; a held Space and Ctrl keep it.
    const handPress = !this.spaceHeld && this.tool === "hand" && !event.ctrlKey;
    if (handPress) this.clearText();
    // Only the canvas can tell whether a plain press is on text, so the pan waits for its answer (onTextHit); a press
    // with a modifier pans at once.
    // Hand reaches the canvas by message, which `inert` does not stop, so it asks nothing while the old iframe stays.
    const asks = handPress && !event[PRIMARY] && !event.altKey && !event.shiftKey && this.frame !== null && !this.loading && this.pickDocument !== null && this.outgoing === null;
    this.drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, mode: asks ? "asking" : "pan", probe: asks ? ++this.textProbe : 0, held: { x: 0, y: 0 } };
    if (asks) this.post({ type: "text-press", epoch: this.textEpoch, ...this.boardPointAt(event.clientX, event.clientY), sx: event.clientX, sy: event.clientY, probe: this.textProbe });
    this.syncLayer();
  };

  private boardPointAt(x: number, y: number): Point {
    const area = this.viewport.getBoundingClientRect();
    return screenToBoard(this.view, { x: x - area.left, y: y - area.top });
  }

  private onTextHit(message: TextHitMessage): void {
    if (message.document !== this.pickDocument) return;
    const drag = this.drag;
    if (drag !== null && drag.mode === "asking" && message.probe === drag.probe) {
      const { x: dx, y: dy } = drag.held;
      drag.mode = message.hit ? "text" : "pan";
      if (message.hit) {
        if (dx !== 0 || dy !== 0) this.post({ type: "text-move", epoch: this.textEpoch, ...this.boardPointAt(drag.x, drag.y), sx: drag.x, sy: drag.y });
      } else if (dx !== 0 || dy !== 0) {
        this.view = panBy(this.view, dx, dy);
        this.applyView();
      }
      this.syncLayer();
      return;
    }
    if (message.probe !== this.hoverProbe) return;
    this.textHover = message.hit;
    this.syncLayer();
  }

  // One text-at a frame, for the newest point.
  private askTextHover(point: Point): void {
    const queued = this.hoverPoint !== null;
    this.hoverPoint = point;
    if (queued) return;
    requestAnimationFrame(() => {
      const at = this.hoverPoint;
      this.hoverPoint = null;
      if (at === null || this.drag !== null || !this.layerShown || this.tool !== "hand" || this.spaceHeld || this.loading || this.pickDocument === null || this.outgoing !== null) return;
      this.hoverProbe = ++this.textProbe;
      this.post({ type: "text-at", ...this.boardPointAt(at.x, at.y), probe: this.hoverProbe });
    });
  }

  // Each move's own travel, not the start plus the total: a zoom during the drag stays.
  private layerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (drag === null) {
      if (this.tool === "hand" && !this.spaceHeld) this.askTextHover({ x: event.clientX, y: event.clientY });
      return;
    }
    if (event.pointerId !== drag.pointerId) return;
    // With another button still held, the primary release comes as a move, not a pointerup.
    if ((event.buttons & 1) === 0) { this.layerUp(event); return; }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (dx === 0 && dy === 0 || drag.mode === "ended") return;
    if (drag.mode === "asking") { drag.held = { x: drag.held.x + dx, y: drag.held.y + dy }; return; }
    if (drag.mode === "text") { this.post({ type: "text-move", epoch: this.textEpoch, ...this.boardPointAt(drag.x, drag.y), sx: drag.x, sy: drag.y }); return; }
    this.view = panBy(this.view, dx, dy);
    this.applyView();
  };

  private layerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    // A cancel or a lost capture ends it where it was.
    if (drag.mode === "asking" || drag.mode === "text") {
      this.post(event.type === "pointerup" || event.type === "pointermove" ? { type: "text-release", epoch: this.textEpoch, ...this.boardPointAt(event.clientX, event.clientY) } : { type: "text-release", epoch: this.textEpoch });
      this.textReleasedHere();
    }
    this.finishDrag();
  };

  private onLayout(message: LayoutMessage): void {
    const documentChanged = message.document !== undefined && message.document !== this.anchorDocument;
    if (documentChanged) { this.resetAnchors(); this.anchorDocument = message.document ?? null; }
    // Another document, even the canvas's own location.reload() in the same iframe, ends the replaced one's pick
    // channel; the pick itself goes on below unless the page is another canvas.
    // Not loading: the canvas replaced its own document, so load() reset nothing.
    const replaced = message.document !== undefined && message.document !== this.pickDocument && this.pickDocument !== null && !this.loading;
    if (message.document !== undefined && message.document !== this.pickDocument) {
      this.pickDocument = message.document;
      this.resetPickChannel();
      // Its script counts find requests from 0; the find runs again there below.
      this.findSeq = 0;
      this.findAsked = null;
      // The new document counts its clears from 0 and knows no area yet.
      this.textEpoch = 0;
      this.resetText();
      this.textArea = null;
      // A held Space and a drag end with the document, even one the canvas replaced itself in the same iframe. Not on the
      // anchor document's change: the iframe's load event forgets that one while the document stays.
      this.endSelectionDrag(false, false);
      if (this.spaceHeld || this.drag !== null || this.zoomHeld || this.zoomDrag !== null) { this.spaceHeld = false; this.zoomHeld = false; this.stopZoomDrag(); this.finishDrag(); }
      this.hoverResend = true;
    }
    const before = this.layoutDisplayKey();
    const previousCurrent = this.state.currentFrame;
    const beforeSelection = this.state.selection;
    const previousPicking = this.state.picking;
    const previousCapturing = this.state.capturing;
    const newDocument = this.lastHref !== null && !sameDocument(this.lastHref, message.href);
    // Its new script counts both channels from 0 and has no selection, so the selection is found again as after a reload.
    if (replaced && !newDocument) {
      this.resetChannels();
      this.drawMarks();
      this.applySelectionEffect({ kind: "reload" });
      if (this.reanchor !== null) { this.sendCommand({ type: "select-anchor", anchors: this.reanchor }); this.reanchorSeq = this.seq; }
    }
    // Against the height before this layout resizes the iframe, as layoutHeight does.
    const layoutExpect = { ...this.expectation(), href: message.href };
    const selectedRects = selectedRectsFromLayout(layoutExpect, message);
    this.setFrameHeight(layoutHeight(this.lastHref, this.frameHeight, message));
    // A layout that does not confirm the current height needs another, which the canvas sends on an animation frame an
    // off-screen iframe never gets. `measure` is answered without one.
    clearTimeout(this.remeasureTimer);
    // A settled layout can come before the new document's surface at that height is drawn, so the swap holds after it;
    // another height starts the hold again, and the cap bounds the wait.
    if (heightSettled(this.frameHeight, message)) {
      if (this.outgoing !== null && this.holdTimer === undefined) this.holdTimer = setTimeout(() => this.swapOutgoing(), RELOAD_HOLD_MS);
    } else {
      clearTimeout(this.holdTimer);
      this.holdTimer = undefined;
      const frame = this.frame;
      this.remeasureTimer = setTimeout(() => { if (frame === this.frame) this.post({ type: "measure" }); }, REMEASURE_MS);
    }
    // A hidden iframe can report every frame at the origin before receiving its viewport; the open waits for the
    // measurement requested above, also across a reload.
    if (this.pendingFrame !== null && message.viewport === 0 && this.frameHeight > 0) return;
    this.lastHref = message.href;
    clearTimeout(this.answerTimer);
    if (newDocument) {
      // Another canvas (a link): the old labels' last places are not this canvas's.
      this.dropLabels();
      this.clearJump();
      this.jumpTo = null;
      this.resetChannels();
      this.applySelectionEffect({ kind: "otherCanvas" });
      // Another page is another canvas, so the pick and capture mode end.
      this.resetPickChannel();
      this.endPick({ kind: "cancelled" });
      this.endCaptureWithBoard();
      this.endFind();
    }
    const first = this.loading;
    if (first) {
      this.loading = false;
      clearTimeout(this.loadTimer);
      if (this.outgoing !== null) this.swapTimer = setTimeout(() => this.swapOutgoing(), RELOAD_SWAP_MS);
      this.board.style.visibility = "";
      this.state.status = null;
      if (this.reanchor !== null) { this.sendCommand({ type: "select-anchor", anchors: this.reanchor }); this.reanchorSeq = this.seq; }
    }
    // After the seq reset above and once loading is over, so the new document hears it from seq 1.
    if (this.hoverResend || first) this.resendHover();
    this.sendTextArea();
    // A reloaded document hears no pointer move until the pointer moves.
    if (first && this.refindOnLoad) { this.refindOnLoad = false; this.refindHover(); }
    this.state.layout = message;
    this.takeLabels(message);
    const linked = this.markShown(message.href);
    if (linked && this.state.open) this.linkedCanvas?.(this.state.open.folder);
    if (this.state.unlisted) { this.endPick({ kind: "cancelled" }); this.endCaptureWithBoard(); }
    else if (this.state.picking && this.activePick === null) this.armPick();
    this.drawLabels();
    if (this.checkEmpty && message.viewport > 0) {
      this.checkEmpty = false;
      if (!showsAnyFrame(this.view, message.frames, this.viewportSize())) { this.view = fitWidth(this.frameWidth, this.viewportSize(), FIT_INSET); this.applyView("app"); }
    }
    if (this.pendingFrame !== null) {
      const target = this.pendingFrame;
      const index = target.index !== undefined && message.frames[target.index]?.id === target.id ? target.index : message.frames.findIndex(frame => frame.id === target.id);
      this.jumpTo = index >= 0 ? index : null;
      this.pendingFrame = null;
      target.found?.(index >= 0);
    }
    if (first && this.pickAfterLoad !== null) {
      const { id, intent } = this.pickAfterLoad;
      this.pickAfterLoad = null;
      const index = message.frames.findIndex(frame => frame.id === id);
      if (intent === this.transitionIntent && index >= 0) this.pickFrame(index, id);
    }
    if (this.pendingLabel !== null && labelsMeasured(message.frames)) this.takePendingLabel(message);
    if (this.jumpTo !== null) {
      const target = message.frames[this.jumpTo];
      if (target !== undefined) {
        this.view = fitFrame(target, this.viewportSize(), FIT_INSET, this.view);
        this.showJump(target, "rect", { index: this.jumpTo, id: target.id });
        this.applyView();
      }
      this.jumpTo = null;
    }
    if (first && this.pendingLocate !== null) this.locatePending();
    this.findAfterLayout();
    // A reload may bring the working frame an update named before it existed.
    if (!this.followWork()) this.drawWork();
    if (!newDocument && this.state.selections.length > 0 && this.reanchor === null) {
      if (selectedRects !== undefined) {
        if (selectedRects === null) this.applySelectionEffect({ kind: "anchorLost" });
        else { this.selectedRects = selectedRects; this.selectedRect = unionRect(selectedRects); this.drawMarks(); }
      }
    }
    this.state.currentFrame = this.state.unlisted ? null : currentFrame(message.frames, this.view, this.viewportSize());
    if (first || previousCurrent !== this.state.currentFrame || documentChanged || before !== this.layoutDisplayKey() || linked || beforeSelection !== this.state.selection || previousPicking !== this.state.picking || previousCapturing !== this.state.capturing) this.publish();
  }

  private resetChannels(): void {
    this.seq = 0;
    this.lastControlCommand = null;
    this.reanchorSeq = null;
    this.pickFrameCommand = null;
    this.dropPendingHistory();
    this.dropContextWait();
    this.contextTag++;
    this.selectionSeq = 0;
    this.hoverSeq = 0;
    this.refindSeq = null;
    this.hoverRect = null;
    this.treeHover = null;
  }

  // A new document has no hand, ⌥ or ⌘ of its own; Hand keeps the layer up through the canvas's own reload.
  private resendHover(): void {
    this.hoverResend = false;
    if (this.layerShown) this.sendHoverCommand({ type: "hover-hand", hand: true });
    if (this.zoomCursor !== null) this.sendHoverCommand({ type: "hover-zoom", zoom: this.zoomCursor });
    if (this.altHeld) this.sendHoverCommand({ type: "hover-alt", alt: true });
    if (this.metaHeld) this.sendHoverCommand({ type: "hover-meta", meta: true });
    if (this.shiftHeld) this.sendHoverCommand({ type: "hover-shift", shift: true });
    const label = this.labelFrames.find(each => each.index === this.labelHover);
    if (label !== undefined) this.sendHoverCommand({ type: "hover-frame", index: label.index, id: label.frame.id });
  }

  // A real link's layout can come before main's report of the commit; the report then completes the link.
  private framesCommitted(urls: readonly string[]): void {
    this.committedUrls = urls;
    if (this.lastHref === null || this.loading || !this.markShown(this.lastHref) || this.state.open === null) return;
    this.linkedCanvas?.(this.state.open.folder);
    this.publish();
  }

  private markShown(href: string): boolean {
    const open = this.state.open;
    if (open === null) return false;
    const entry = this.entries.find(candidate => candidate.path === open.folder);
    if (entry?.kind !== "list") return false;
    const row = canvasAtHref(entry.canvases, href);
    // The canvas can post any href (ARCHITECTURE §3 'Untrusted messages'): another canvas is shown only once main saw
    // the iframe commit it, and until then the document is no listed canvas. The report lists committed frames, and a
    // same-document navigation takes a live one out, so only a one-frame report with no outgoing iframe proves it.
    if (row !== undefined && row.path !== open.canvas && !(this.outgoing === null && this.committedUrls.length === 1 && sameDocument(this.committedUrls[0]!, row.url))) {
      this.state.shown = null; this.state.unlisted = true;
      return false;
    }
    const linked = row !== undefined && row.path !== open.canvas;
    if (linked) {
      this.state.open = { folder: open.folder, canvas: row.path, row };
      this.syncSelectionHistory(this.state.open);
      if (row.width !== undefined) this.setFrameWidth(row.width);
    }
    this.state.shown = row?.path ?? null;
    this.state.unlisted = row === undefined;
    if (this.state.unlisted) this.clearSelectionHistory();
    return linked;
  }

  jump(index: number): void {
    if (this.frame?.contentWindow == null || !this.state.layout?.frames[index] || this.state.unlisted) return;
    this.pendingFrame = null;
    this.jumpTo = index;
    this.post({ type: "measure" });
  }

  // The row the frame drawer drew may predate the current layout: the index while it still holds that id, else the
  // id's first frame, else nothing.
  selectFrame(index: number, id: string): void {
    const resolve = () => {
      const frames = this.state.unlisted ? [] : this.state.layout?.frames ?? [];
      return frames[index]?.id === id ? index : frames.findIndex(frame => frame.id === id);
    };
    if (resolve() < 0) return;
    this.transition(() => {
      const at = resolve();
      if (at < 0) return;
      if (this.loading) {
        this.pendingFrame = { id };
        this.pickAfterLoad = { id, intent: this.transitionIntent };
        return;
      }
      this.jump(at);
      this.pickFrame(at, id);
    }, () => resolve() >= 0);
  }

  private pickFrame(index: number, id: string, shift = false): void {
    this.dropPendingHistory();
    this.sendCommand({ type: "pick-frame", index, id, ...(shift ? { shift: true } : {}) });
    this.pickFrameCommand = { seq: this.seq, id };
  }

  private clearJump(): void {
    clearTimeout(this.jumpTimer);
    this.jumpRect = null;
    this.jumpFrame = null;
    if (this.jumpMark) this.jumpMark.hidden = true;
    this.drawLabels();
  }

  // frame: the frame it is on, whose label is marked meanwhile.
  private showJump(rect: CanvasRect, kind: "rect" | "point" | "hidden" = "rect", frame: FrameKey | null = null): void {
    this.clearJump();
    this.jumpRect = rect;
    this.jumpKind = kind;
    // A fresh element restarts the CSS animation even for repeated jumps.
    this.jumpMark?.remove();
    this.jumpMark = document.createElement("div");
    this.jumpMark.className = kind === "point" ? "mark jump-highlight jump-point" : kind === "hidden" ? "mark jump-highlight jump-hidden" : "mark jump-highlight";
    this.underLabels(this.jumpMark);
    this.jumpFrame = frame;
    this.drawLabels();
    this.jumpTimer = setTimeout(() => this.clearJump(), 1200);
  }

  private drawJump(): void {
    if (!this.jumpRect || !this.jumpMark) return;
    const center = boardToScreen(this.view, this.jumpRect);
    // A point's ring keeps its screen size at every zoom.
    const rect = this.jumpKind === "point"
      ? { x: center.x - POINT_RING / 2, y: center.y - POINT_RING / 2, width: POINT_RING, height: POINT_RING }
      : boardRectToScreen(this.view, this.jumpRect);
    this.jumpMark.hidden = false;
    Object.assign(this.jumpMark.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  }

  command(name: ViewCommand): void {
    if (name === "reload") { this.transition(() => { if (this.state.open) this.load(this.state.open.row, false); }); return; }
    if (this.frame === null) return;
    const size = this.viewportSize();
    const center = { x: size.width / 2, y: size.height / 2 };
    switch (name) {
      case "zoomIn": this.view = zoomAt(this.view, ZOOM_STEP, center, ZOOM_LIMITS); break;
      case "zoomOut": this.view = zoomAt(this.view, 1 / ZOOM_STEP, center, ZOOM_LIMITS); break;
      case "actualSize": this.view = zoomAt(this.view, 1 / this.view.scale, center, ZOOM_LIMITS); break;
      case "fit": this.view = fitWidth(this.frameWidth, size, FIT_INSET); break;
      case "zoomSelection": this.zoomToSelection(); return;
    }
    this.applyView();
  }

  // Nothing happens without a selection.
  private zoomToSelection(): boolean {
    const rect = this.state.selection === null ? null : this.selectedRect;
    if (this.frame === null || rect === null) return false;
    this.view = selectionView(rect, this.viewportSize(), FIT_INSET, this.view);
    this.applyView();
    return true;
  }

  // The canvas loads while the Overview still lays out the page, so the renderer calls this once the canvas page's
  // column width applies. Once per load; later resizes keep the board's screen position (viewportResized).
  settleFit(): void {
    const pending = this.firstFit;
    this.firstFit = null;
    if (pending === null || pending !== this.view || this.frame === null) return;
    this.view = fitWidth(this.frameWidth, this.viewportSize(), FIT_INSET);
    this.applyView("app");
  }

  // The view center stays put, like the steps and 100%.
  zoomTo(scale: number): void {
    if (this.frame === null) return;
    const size = this.viewportSize();
    this.view = zoomAt(this.view, scaleFactor(scale, this.view), { x: size.width / 2, y: size.height / 2 }, ZOOM_LIMITS);
    this.applyView();
  }

  private preventPageZoom = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  };

  private wheelOnMargin = (event: WheelEvent): void => {
    if (this.frame === null) return;
    event.preventDefault();
    const rect = this.viewport.getBoundingClientRect();
    this.wheel({ dx: event.deltaX, dy: event.deltaY, ctrl: event.ctrlKey, meta: event.metaKey, deltaMode: event.deltaMode }, { x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  // `point` is on the screen, so a drag's end goes as a board (iframe viewport) point.
  wheel(input: WheelInput, point: Point): void { this.wheelAt(input, point, "text-edge"); }

  // The canvas's own wheel gives an iframe viewport point, and its end goes back as one (text-point): ARCHITECTURE §3.
  private wheelAt(input: WheelInput, point: Point, end: "text-point" | "text-edge"): void {
    // The element under the cursor changes without a pointermove. An Option measurement keeps its target, a board rect
    // that applyView redraws where the board moved it.
    if (!this.altHeld) this.hoverRect = null;
    const action = wheelAction(input);
    this.view = "zoom" in action ? zoomAt(this.view, action.zoom, point, ZOOM_LIMITS) : panBy(this.view, action.pan.dx, action.pan.dy);
    this.applyView();
    // The canvas never hears the board moving under a resting pointer, so the drag's end follows the board point now
    // under it.
    if (!this.textDragging) return;
    const at = screenToBoard(this.view, point);
    this.post(end === "text-point" ? { type: end, epoch: this.textEpoch, x: at.x, y: at.y } : this.textEdge(at));
  }

  // The view is relative to the area's top-left, so a sidebar fold or resize would carry the board along; taking the
  // edge's move off keeps it in place. A zero-width area is skipped, so its return counts the edge it had before.
  private viewportResized = (): void => {
    const rect = this.viewport.getBoundingClientRect();
    if (rect.width > 0) {
      const shift = this.viewportLeft === null ? 0 : rect.left - this.viewportLeft;
      this.viewportLeft = rect.left;
      if (shift !== 0) {
        // A first Fit still waiting for settleFit stays that wait: the moved view takes over its identity.
        const waiting = this.firstFit !== null && this.firstFit === this.view;
        this.view = { ...this.view, x: this.view.x - shift };
        if (waiting) this.firstFit = this.view;
      }
    }
    this.applyView("app");
  };

  private applyView(origin: ViewOrigin = "person"): void {
    if (origin === "person") this.personActive(true);
    this.board.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.scale})`;
    this.drawMarks();
    this.placeLabels();
    this.placeText();
    this.drawFind();
    this.drawJump();
    this.drawWork();
    this.sendTextArea();
    const current = this.state.unlisted ? null : currentFrame(this.state.layout?.frames ?? [], this.view, this.viewportSize());
    const changedCurrent = current !== this.state.currentFrame;
    this.state.currentFrame = current;
    const zoom = Math.round(this.view.scale * 100);
    // Within one rounded percent the zoom steps only change at a limit, so only crossing one needs a render.
    const limit = (scale: number) => scale <= MIN_SCALE ? -1 : scale >= MAX_SCALE ? 1 : 0;
    const changedLimit = limit(this.view.scale) !== limit(this.state.scale);
    this.state.scale = this.view.scale;
    if (zoom !== this.state.zoom || changedCurrent || changedLimit) { this.state.zoom = zoom; this.publish(); }
    this.viewChanged?.();
  }
  // App also calls it with no work, so a change of canvas is seen as entering it: the frame worked on then counts as
  // followed, and following waits for the next one.
  setWork(target: CanvasWorkTarget | null): void {
    const key = target && canvasKey(target.root, target.path);
    const entered = key !== this.workCanvas;
    const previous = entered ? null : this.workSource;
    const before = this.workMarkFrame;
    this.work = target;
    this.workCanvas = key;
    const next = target?.work ?? null;
    // Another source winning names a frame the board must not swing to, so it counts as followed here, not when the
    // frame is next evaluated.
    const sourceChanged = previous !== null && next !== null && previous !== next.source;
    // A later turn is then followed from its first frame, whichever source it is.
    if (entered || (next === null && (target?.keys.length ?? 0) === 0)) this.workSource = null;
    if (next) this.workSource = next.source;
    if (target && key) {
      let memory = followStopped(this.followMemory.get(key) ?? EMPTY_FOLLOW, target.keys, false);
      if ((entered || sourceChanged) && next?.frame !== undefined) memory = markFollowed(memory, next.key, next.frame);
      this.followMemory.set(key, memory);
    }
    if (this.followWork()) return;
    const frame = this.openWork()?.frame;
    this.drawWork(before !== null && frame !== undefined && frame !== before);
  }

  // true when it moved (the move placed the marker). Not while the document reloads or failed: the frame is read from
  // the next layout.
  private followWork(): boolean {
    clearTimeout(this.followTimer);
    const work = this.openWork(), target = this.work;
    if (!work || !target || work.frame === undefined || this.frame === null || this.loading || this.state.status !== null) return false;
    const key = canvasKey(target.root, target.path), memory = this.followMemory.get(key) ?? EMPTY_FOLLOW;
    const decision = followDecision({
      frame: work.frame, followed: followedFrames(memory, work.key), rect: workFrameRect(this.state.layout, work.frame),
      viewport: this.viewportSize(), view: this.view, lastPersonMove: this.lastPersonMove, now: Date.now(), stopped: memory.stopped.has(work.key), busy: this.followBusy(),
    });
    if (decision.kind === "stay") {
      if (decision.followed) this.followMemory.set(key, markFollowed(memory, work.key, work.frame));
      if (decision.retryAt !== undefined) this.followTimer = setTimeout(() => this.followWork(), Math.max(0, decision.retryAt - Date.now()));
      return false;
    }
    this.followMemory.set(key, markFollowed(memory, work.key, work.frame));
    this.view = decision.view;
    this.applyView("app");
    return true;
  }

  private followBusy(): boolean {
    return this.state.picking || this.state.capturing || this.drag !== null || this.captureDrag !== null || this.spaceHeld || this.textDragging || this.selectionDragging() || !this.onCanvasPage() || this.overlayOpen() || inFindBar(document.activeElement);
  }

  // A view or selection change also stops every work turn on the open canvas (`stop`); a pointer move or typing does
  // not.
  private personActive(stop: boolean): void {
    this.lastPersonMove = Date.now();
    // A plain move only pushes the rest's end, which the timer finds when it fires and re-arms.
    if (stop) clearTimeout(this.followTimer);
    const target = this.work, open = this.state.open;
    if (!stop || !target || !open || target.root !== open.folder || target.path !== open.canvas || target.keys.length === 0) return;
    const key = canvasKey(target.root, target.path);
    this.followMemory.set(key, followStopped(this.followMemory.get(key) ?? EMPTY_FOLLOW, target.keys, true));
  }

  private typed = (): void => { this.personActive(false); };

  // Date.now() ms; the docked buddy's rest starts from it, as following's does.
  personMovedAt(): number { return this.lastPersonMove; }

  // Like opening the canvas: the frame worked on now counts as followed and the rest starts again.
  private enteredPage(): void {
    this.lastPersonMove = Date.now();
    const work = this.openWork(), target = this.work;
    if (!work || !target || work.frame === undefined) return;
    const key = canvasKey(target.root, target.path);
    this.followMemory.set(key, markFollowed(this.followMemory.get(key) ?? EMPTY_FOLLOW, work.key, work.frame));
  }

  private openWork(): CanvasWork | null {
    const open = this.state.open, target = this.work;
    return open && target && !this.state.unlisted && target.root === open.folder && target.path === open.canvas ? target.work : null;
  }

  // A reload keeps a shown marker on the previous rect until the new layout places it: every agent write reloads the
  // canvas, and hiding it in between restarted its animations each time. It slides only when the working frame changes.
  private drawWork(slide = false): void {
    this.placeWork(slide);
    this.drawLabels();
  }

  private placeWork(slide: boolean): void {
    clearTimeout(this.workSlideTimer);
    const work = this.state.status !== null || (this.loading && this.workMarkFrame === null) ? null : this.openWork();
    const rect = work ? workFrameRect(this.state.layout, work.frame) : null;
    // A reload's first layout can report every frame as 0 × 0 before measuring; the frame has not gone, so the marker
    // stays put.
    const frames = this.state.layout?.frames ?? [];
    if (rect === null && work !== null && work.frame === this.workMarkFrame && frames.some(frame => frame.id === work.frame) && frames.every(frame => frame.width === 0 && frame.height === 0)) return;
    if (work === null || rect === null) {
      if (this.workMark) this.workMark.hidden = true;
      this.workMarkFrame = null;
      return;
    }
    if (this.workMark === null) {
      this.workMark = document.createElement("div");
      this.underLabels(this.workMark);
    }
    const mark = this.workMark;
    const look = work.waiting ? "mark jump-highlight working still" : "mark jump-highlight working";
    mark.className = slide ? `${look} moving` : look;
    if (slide) this.workSlideTimer = setTimeout(() => { mark.className = look; }, WORK_SLIDE_MS);
    const screen = boardRectToScreen(this.view, rect);
    mark.hidden = false;
    Object.assign(mark.style, { left: `${screen.x}px`, top: `${screen.y}px`, width: `${screen.width}px`, height: `${screen.height}px` });
    this.workMarkFrame = rect.id;
  }

  // A range waiting for its cursor reading counts: Esc and the other clears must drop it before the reply paints it.
  private hasText(): boolean { return this.textRects.length > 0 || this.textDragging || this.textCheck !== null; }

  // A pick or capture mode cleared the range and leaves the canvas no clicks of its own. In Hand the canvas sees no
  // press, so a range comes only from the text drag the app drives (onTextHit).
  private onTextRange(message: TextRangeMessage): void {
    if (message.document !== this.pickDocument || message.epoch < this.textEpoch) return;
    if (this.state.picking || this.state.capturing) return;
    if (this.tool === "hand" && this.drag?.mode !== "text" && this.textTrust === "none" && this.textCheck === null) return;
    this.personActive(false);
    // What the cursor check believed was one press; another, such as one after a drag the app ended, needs its own.
    const samePress = message.press === this.textPress;
    if (this.textTrust === "dragging" && samePress) { this.applyText(message); return; }
    // The canvas cleared it (its next press, or a drag back to its start).
    if (!message.dragging && message.rects.length === 0) { this.resetText(); return; }
    if (this.textTrust === "held" && samePress && !message.dragging && message.text === undefined) { this.applyText(message); return; }
    this.checkText(message);
  }

  // A canvas can post a range unprompted, so a new range counts only when main reads the OS cursor over the canvas area
  // within 500 ms, as a click's focus does; messages arriving meanwhile wait and the newest applies if it passes.
  private checkText(message: TextRangeMessage): void {
    const waiting = this.textCheck;
    if (waiting !== null && Date.now() - waiting.asked <= CLICK_CURSOR_MS) { waiting.message = message; return; }
    const check = { tag: ++this.textTag, asked: Date.now(), message };
    this.textCheck = check;
    this.pointer().then(point => this.textChecked(check, point), (error: unknown) => {
      console.error("pointer:get failed", error);
      this.textChecked(check, null);
    });
  }

  private textChecked(check: NonNullable<CanvasController["textCheck"]>, point: { x: number; y: number } | null): void {
    if (check.tag !== this.textTag || this.textCheck !== check) return;
    this.textCheck = null;
    const area = this.viewport.getBoundingClientRect();
    const inside = point !== null && Date.now() - check.asked <= CLICK_CURSOR_MS && point.x >= area.left && point.x < area.right && point.y >= area.top && point.y < area.bottom;
    // The canvas drops its range too, so a later layout does not bring it back.
    if (!inside) { this.clearText(true); return; }
    // The selection made last is the one copied: a canvas text drag folds the app's own text selection.
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) selection.collapseToEnd();
    this.textTrust = "dragging";
    this.applyText(check.message);
  }

  private applyText(message: TextRangeMessage): void {
    if (message.dragging && this.textReleased && message.press === this.releasedPress) return;
    this.textReleased = false;
    this.textPress = message.press;
    const ended = !message.dragging && this.textTrust === "dragging";
    this.textRects = message.rects;
    this.textDragging = message.dragging;
    this.textTrust = message.dragging ? "dragging" : message.rects.length > 0 ? "held" : "none";
    this.canvasText = message.dragging || message.rects.length === 0 ? null : message.text ?? this.canvasText;
    this.textBounds = message.dragging ? message.bounds ?? null : null;
    // Keys after the release go to the canvas area, as after a click.
    if (ended) this.focusOnClick();
    this.drawText();
    this.drawMarks();
    if (message.dragging) this.startEdgePan();
    else this.stopEdgePan();
  }

  private startEdgePan(): void {
    if (this.edgeFrame !== null) return;
    const run = ++this.edgeRun;
    this.edgeHand = this.drag?.mode === "text";
    this.edgeTime = null;
    this.edgeReading = null;
    this.edgeLogged = false;
    this.edgeFrame = requestAnimationFrame(time => this.edgeTick(run, time));
  }

  private stopEdgePan(): void {
    if (this.edgeFrame === null) return;
    cancelAnimationFrame(this.edgeFrame);
    this.edgeFrame = null;
    this.edgeRun++;
  }

  // Every end is checked here, once a tick (POSTMORTEM 2026-11-26); the other paths only stop it sooner.
  private edgeTick(run: number, time: number): void {
    if (run !== this.edgeRun) return;
    this.edgeFrame = null;
    const hand = this.drag?.mode === "text" ? this.drag : null;
    if (!this.textDragging || !document.hasFocus() || this.edgeHand !== (hand !== null) || !this.boardDrawn() || !this.onCanvasPage() || this.covered || this.overlayOpen()) {
      this.edgeRun++;
      return;
    }
    this.edgeFrame = requestAnimationFrame(next => this.edgeTick(run, next));
    // A cursor reading moves the board once; until the next arrives the board stays, and the step after covers the gap.
    // A reading without a point is a tick at rest.
    const reading = hand === null ? this.edgeReading : { point: { x: hand.x, y: hand.y } };
    if (hand === null) {
      this.edgeReading = null;
      this.readEdgePointer(run);
    }
    if (reading === null && this.edgeTime !== null) return;
    const pointer = reading?.point ?? null;
    const elapsed = this.edgeTime === null ? 0 : time - this.edgeTime;
    this.edgeTime = time;
    const area = this.viewport.getBoundingClientRect();
    const frame = this.textBoundsOnScreen(area);
    const step = stepToFrame(edgePanStep(edgePanVelocity(pointer, area, frame), elapsed), area, frame);
    if (pointer === null) return;
    // A step below the view's float precision (a frame end a hair past the side at a fractional zoom) is none.
    const next = panBy(this.view, step.dx, step.dy);
    if (next.x === this.view.x && next.y === this.view.y) return;
    this.view = next;
    this.applyView();
    // As for a wheel pan: the canvas never hears the board move under the pointer. Clamped, so hidden text stays out.
    // A board point from the screen is an iframe viewport point (ARCHITECTURE §3).
    const at = clampToArea(pointer, area);
    const board = screenToBoard(this.view, { x: at.x - area.left, y: at.y - area.top });
    this.post(this.textEdge(board));
  }

  // Named by the press, so a late one cannot move the next drag's end.
  private textEdge(at: Point): { type: "text-edge"; epoch: number; press?: number; x: number; y: number } {
    return this.textPress === undefined ? { type: "text-edge", epoch: this.textEpoch, x: at.x, y: at.y } : { type: "text-edge", epoch: this.textEpoch, press: this.textPress, x: at.x, y: at.y };
  }

  private readEdgePointer(run: number): void {
    if (this.edgeAsking) return;
    this.edgeAsking = true;
    this.pointer().then(point => {
      this.edgeAsking = false;
      if (run === this.edgeRun) this.edgeReading = { point };
    }, (error: unknown) => {
      this.edgeAsking = false;
      if (run !== this.edgeRun) return;
      this.edgeReading = { point: null };
      if (!this.edgeLogged) console.error("pointer:get failed", error);
      this.edgeLogged = true;
    });
  }

  // In board px (the iframe's viewport px), from the area's top-left to its last px, as clampToArea ends a point.
  private sendTextArea(): void {
    if (this.frame === null || this.loading || this.pickDocument === null) return;
    const rect = this.viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const at = screenToBoard(this.view, { x: 0, y: 0 });
    const area = { x: at.x, y: at.y, width: (rect.width - 1) / this.view.scale, height: (rect.height - 1) / this.view.scale };
    const key = JSON.stringify(area);
    if (key === this.textArea) return;
    this.textArea = key;
    this.post({ type: "text-area", ...area });
  }

  private textBoundsOnScreen(area: Edges): Edges | null {
    if (this.textBounds === null) return null;
    const box = boardRectToScreen(this.view, this.textBounds);
    return { left: area.left + box.x, top: area.top + box.y, right: area.left + box.x + box.width, bottom: area.top + box.y + box.height };
  }

  // `always`: also when nothing is shown yet, since a range the canvas posted may still be on its way.
  private clearText(always = false): void {
    if (!always && !this.hasText()) return;
    if (this.frame !== null && !this.loading && this.pickDocument !== null) {
      this.textEpoch += 1;
      this.post({ type: "clear-text", epoch: this.textEpoch });
    }
    this.resetText();
  }

  // Nothing to tell the canvas.
  private resetText(): void {
    this.textCheck = null;
    this.textTag += 1;
    this.textTrust = "none";
    this.textReleased = false;
    this.textBounds = null;
    this.stopEdgePan();
    if (!this.hasText() && this.canvasText === null) return;
    this.textRects = [];
    this.canvasText = null;
    this.textDragging = false;
    this.drawText();
    this.drawMarks();
  }

  private copy = (event: ClipboardEvent): void => {
    const text = textCopy({ canvasText: this.canvasText, defaultPrevented: event.defaultPrevented, onCanvasPage: this.onCanvasPage(), overlayOpen: this.covered || this.overlayOpen() });
    if (text === null || !event.clipboardData) return;
    // Plain text only: it is the canvas's data, never drawn as HTML.
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
  };

  // A new app text selection clears the canvas range, so only one shows. A caret moving, as typing does, is none.
  private appSelection = (event: Event): void => {
    if (!this.hasText()) return;
    const target: unknown = event.target;
    const inField = typeof target === "object" && target !== null && "selectionStart" in target && "selectionEnd" in target &&
      typeof target.selectionStart === "number" && target.selectionStart !== target.selectionEnd;
    const selection = window.getSelection();
    if (inField || (selection && selection.rangeCount > 0 && !selection.isCollapsed)) this.clearText();
  };

  // The layer takes the board's own transform, so a pan moves one element, not every rect. Under the marks
  // (styles.css), so the selection and hover outlines stay on top.
  private drawText(): void {
    if (this.textLayer === null) {
      if (this.textRects.length === 0) return;
      const layer = document.createElement("div");
      layer.className = "text-range";
      layer.setAttribute("aria-hidden", "true");
      this.overlay.append(layer);
      this.textLayer = { layer, rects: [] };
    }
    const { layer, rects } = this.textLayer;
    layer.hidden = this.textRects.length === 0;
    this.textRects.forEach((rect, index) => {
      let element = rects[index];
      if (element === undefined) {
        element = document.createElement("div");
        element.className = "text-rect";
        layer.append(element);
        rects.push(element);
      }
      element.hidden = false;
      Object.assign(element.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    });
    for (const element of rects.slice(this.textRects.length)) element.hidden = true;
    this.placeText();
  }

  private placeText(): void {
    if (this.textLayer === null) return;
    this.textLayer.layer.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.scale})`;
  }

  // The selection, hover and marker marks go under the label layer; the Option measurement goes over it.
  private underLabels(...marks: HTMLElement[]): void {
    if (this.labels === null) this.overlay.append(...marks);
    else this.labels.layer.before(...marks);
  }

  private dropLabels(): void {
    this.labelFrames = [];
    this.labelsHref = null;
    this.labelSource = [];
    this.labelHover = null;
    this.labelReply = null;
    this.labelGesture = null;
    this.pendingLabel = null;
  }

  // The labels act on frames only while they are the current layout's.
  private labelsCurrent(): boolean {
    return !this.loading && this.state.layout !== null && this.state.layout.frames === this.labelSource;
  }

  // Over the canvas the hover is the canvas's again; over the label (or anywhere else in the app) the label keeps it.
  private checkLabelHover(): void {
    if (this.labelChecking) return;
    this.labelChecking = true;
    const frame = this.frame, hovered = this.labelHover, reply = this.labelReply;
    const done = (over: boolean) => {
      this.labelChecking = false;
      if (frame !== this.frame || hovered !== this.labelHover || this.labelHover === null || this.labelReply === null) return;
      if (!over) { if (this.labelReply !== reply) this.checkLabelHover(); return; }
      const latest = this.labelReply;
      this.labelReply = null;
      this.labelHover = null;
      this.hoverRect = latest.rect;
      this.hoverFrame = latest.frame;
      this.drawMarks();
    };
    this.pointer().then(point => done(point !== null && frame !== null && document.elementFromPoint(point.x, point.y) === frame), (error: unknown) => {
      console.error("pointer:get failed", error);
      done(false);
    });
  }

  // The layout index of the top-level frame with this id; a locate resolves a frame id only when it is unique.
  private topFrameNamed(id: string | undefined): FrameKey | null {
    const label = id === undefined ? undefined : this.labelFrames.find(each => each.frame.id === id);
    return label === undefined ? null : { index: label.index, id: label.frame.id };
  }

  private labelFor(key: FrameKey | null): FrameLabel | undefined {
    return key === null ? undefined : this.labelFrames.find(label => label.index === key.index && label.frame.id === key.id);
  }

  // A layout whose frames are all 0 × 0 keeps the same document's labels on show; another document's (a link, a reload
  // answered by another canvas) go first. The hover ends with its frame.
  private takeLabels(message: LayoutMessage): void {
    if (this.labelsHref !== null && !sameDocument(this.labelsHref, message.href)) { this.dropLabels(); this.hoverRect = null; }
    if (!labelsMeasured(message.frames)) return;
    const hovered = this.labelFrames.find(label => label.index === this.labelHover)?.frame.id;
    this.labelFrames = topFrames(message.frames);
    this.labelsHref = message.href;
    this.labelSource = message.frames;
    if (this.labelHover === null || this.labelFor({ index: this.labelHover, id: hovered ?? "" }) !== undefined) return;
    this.labelHover = null;
    this.hoverRect = null;
    this.drawMarks();
  }

  // A held press against the measured layout that followed it.
  private takePendingLabel(message: LayoutMessage): void {
    const pending = this.pendingLabel!;
    this.pendingLabel = null;
    const { frames } = message, frame = frames[pending.index];
    if (!sameDocument(pending.href, message.href) || frame === undefined || frame.parent !== undefined || frame.id !== pending.id) return;
    if (frames.filter(each => each.id === pending.id).length !== pending.count) return;
    if (pending.mode === "select") {
      if (pending.intent === this.transitionIntent && !this.state.picking && !this.state.capturing && this.tool === "select") this.pickFrame(pending.index, pending.id, pending.shift === true);
      return;
    }
    if (this.state.picking && pending.pick === this.pickRun) this.pickLabel({ index: pending.index, frame, playable: false }, frames);
  }

  // A Select press held from before a pick or capture mode is not the person's latest intent.
  private dropHeldSelect(): void {
    if (this.pendingLabel?.mode === "select") this.pendingLabel = null;
  }

  private holdLabel(key: FrameKey, mode: "select" | "pick", shift = false): void {
    this.pendingLabel = { ...key, href: this.labelsHref ?? "", count: this.labelSource.filter(frame => frame.id === key.id).length, mode, ...(shift ? { shift: true } : {}), intent: this.transitionIntent, pick: this.pickRun };
  }

  // Names and states: only what changed is written, as a reload's redraws must not touch hidden or className
  // (POSTMORTEM 2026-11-11). Places are placeLabels'.
  private drawLabels(): void {
    const frames = this.frameLabelsOn && this.boardShown() && this.state.layout !== null ? this.labelFrames : NO_LABELS;
    if (this.labels === null) {
      if (frames.length === 0) return;
      const layer = document.createElement("div");
      layer.className = "frame-labels";
      layer.setAttribute("aria-hidden", "true");
      this.overlay.append(layer);
      this.labels = { layer, items: [], transform: "" };
    }
    const labels = this.labels;
    const work = this.workMarkFrame === null ? -1 : this.state.layout?.frames.findIndex(frame => frame.id === this.workMarkFrame) ?? -1;
    const jump = this.labelFor(this.jumpFrame)?.index;
    const marked = [...(jump === undefined ? [] : [jump]), ...(work < 0 ? [] : [work])];
    const still = this.openWork()?.waiting === true && work !== jump ? work : -1;
    const hovered = this.labelHover ?? (this.hoverRect === null ? null : this.labelFor(this.hoverFrame)?.index ?? null);
    const inputs = { frames, selection: this.state.selections, hovered, marked: marked.join(" "), still };
    const last = this.labelInputs;
    if (last !== null && last.frames === frames && last.selection === inputs.selection && last.hovered === hovered && last.marked === inputs.marked && last.still === still) return;
    this.labelInputs = inputs;
    const states = { selection: inputs.selection, hovered, marked };
    frames.forEach((frame, at) => {
      const item = labels.items[at] ?? (labels.items[at] = this.makeLabel(at));
      const state = labelState(frame, states);
      const className = ["frame-label", frame.playable && "playable", state.hover && "hover", state.selected && "selected", state.marked && "marked", state.marked && still === frame.index && "still"].filter(Boolean).join(" ");
      if (item.drawn.className !== className) item.label.className = item.drawn.className = className;
      if (frame.playable !== (item.play !== null)) {
        if (item.play === null) item.label.prepend(item.play = this.makePlayIcon());
        else { item.play.remove(); item.play = null; }
      }
      // The number keeps its space, so the label reads as the drawer row's words.
      const parts = labelParts(frame), number = `${parts.number} `;
      if (item.drawn.number !== number) item.number.textContent = item.drawn.number = number;
      if (item.drawn.name !== parts.name) item.text.textContent = item.drawn.name = parts.name;
    });
    if (last?.frames !== frames) this.placeLabels(true);
  }

  // Keep nearby labels ready; small pans translate one layer and refresh before reaching its overscan boundary.
  private placeLabels(full = false): void {
    const labels = this.labels;
    if (labels === null) return;
    const origin = this.labelOrigin, area = this.viewportSize();
    if (!full && origin !== null && origin.scale === this.view.scale && origin.width === area.width && origin.height === area.height && Math.abs(this.view.x - origin.x) < LABEL_OVERSCAN / 2 && Math.abs(this.view.y - origin.y) < LABEL_OVERSCAN / 2) {
      const dx = this.view.x - origin.x, dy = this.view.y - origin.y;
      this.moveLabels(dx === 0 && dy === 0 ? "" : `translate(${dx}px, ${dy}px)`);
      return;
    }
    this.labelOrigin = { ...this.view, ...area };
    this.moveLabels("");
    const frames = this.labelInputs?.frames ?? NO_LABELS;
    frames.forEach((frame, at) => {
      const item = labels.items[at]!;
      const place = visibleLabelPlacement(frame.frame, this.view, area);
      this.showLabel(item, place !== null);
      if (place === null) return;
      const left = `${place.x}px`, top = `${place.y}px`, maxWidth = `${place.maxWidth}px`;
      if (item.drawn.left !== left) item.hit.style.left = item.drawn.left = left;
      if (item.drawn.top !== top) item.hit.style.top = item.drawn.top = top;
      if (item.drawn.maxWidth !== maxWidth) item.hit.style.maxWidth = item.drawn.maxWidth = maxWidth;
    });
    for (const item of labels.items.slice(frames.length)) this.showLabel(item, false);
  }

  private moveLabels(transform: string): void {
    if (this.labels === null || this.labels.transform === transform) return;
    this.labels.layer.style.transform = this.labels.transform = transform;
  }

  private showLabel(item: LabelItem, shown: boolean): void {
    if (item.drawn.hidden !== shown) return;
    item.hit.hidden = item.drawn.hidden = !shown;
  }

  // `at` is the label's place among the top-level frames; its frame is read at the event.
  private makeLabel(at: number): LabelItem {
    const hit = document.createElement("div");
    hit.className = "frame-label-hit";
    hit.draggable = true;
    const label = document.createElement("div");
    label.className = "frame-label";
    const number = document.createElement("span");
    number.className = "frame-label-num";
    const text = document.createElement("span");
    text.className = "frame-label-text";
    label.append(number, text);
    hit.append(label);
    hit.addEventListener("pointerenter", () => this.labelEnter(at));
    // Back from the canvas onto the same label, Chromium sends moves but no new pointerenter.
    hit.addEventListener("pointermove", () => { if (this.labelHover !== this.labelFrames[at]?.index) this.labelEnter(at); });
    hit.addEventListener("pointerleave", this.labelLeave);
    // After the window's pressOnApp, which ends any earlier gesture.
    hit.addEventListener("pointerdown", () => { this.labelGesture = { dragged: false }; });
    // In a pick focus stays in the composer.
    hit.addEventListener("mousedown", event => { if (this.state.picking) event.preventDefault(); });
    hit.addEventListener("click", event => this.labelClick(at, event));
    hit.addEventListener("contextmenu", event => this.labelContext(at, event));
    hit.addEventListener("dragstart", event => this.labelDragStart(at, event, hit));
    hit.addEventListener("dragend", this.labelDragEnd);
    this.labels!.layer.append(hit);
    return { hit, label, number, text, play: null, drawn: { left: "", top: "", maxWidth: "", hidden: false, className: "frame-label", number: "", name: "" } };
  }

  private makePlayIcon(): Element {
    const icon = document.createElementNS(SVG, "svg");
    for (const [name, value] of Object.entries({ class: "frame-label-play", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) icon.setAttribute(name, value);
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", PLAY_PATH);
    icon.append(path);
    return icon;
  }

  // Hand, a held Space and capture mode put their layer over the labels; this also holds when that layer is not hit.
  private labelTakes(): boolean {
    return this.boardShown() && !this.layerShown && !this.captureShown;
  }

  // The canvas measures the frame's visible box (POSTMORTEM 2026-11-19) and answers on the hover channel.
  private labelEnter(at: number): void {
    const label = this.labelFrames[at];
    if (label === undefined || !this.labelTakes()) return;
    this.labelHover = label.index;
    this.labelReply = null;
    this.hoverRect = null;
    this.hoverFrame = null;
    this.sendHoverCommand({ type: "hover-frame", index: label.index, id: label.frame.id });
    this.drawMarks();
  }

  private labelLeave = (): void => {
    if (this.labelHover === null) return;
    this.labelHover = null;
    this.labelReply = null;
    this.hoverRect = null;
    this.sendHoverCommand({ type: "hover-leave" });
    this.drawMarks();
  };

  // On release, as a canvas click: Select picks the frame by index and id without moving the view, the Picker takes its
  // chip. ⌘ and Shift press as usual; Option, Ctrl and other buttons do nothing, nor does a release a native drag took.
  private labelClick(at: number, event: MouseEvent): void {
    const label = this.labelFrames[at];
    const gesture = this.labelGesture;
    this.labelGesture = null;
    if (label === undefined || !this.labelTakes() || event.button !== 0 || isSecondaryPress(event, windowPlatform()) || event.altKey || gesture?.dragged === true) return;
    const key = { index: label.index, id: label.frame.id };
    // A reload may drop, rename or replace the frame, so a press on labels kept from before waits for the new layout.
    const held = !this.labelsCurrent();
    if (this.state.picking) {
      if (held) this.holdLabel(key, "pick");
      else this.pickLabel(label, this.labelSource);
      return;
    }
    // The canvas never sees this press, so its side effects are the app's: the pick-frame reply is a command's.
    this.pressed();
    this.clearText(true);
    this.viewport.focus(CLICK_FOCUS);
    this.transition(() => {
      this.personActive(true);
      // sendCommand drops a command while the canvas reloads (POSTMORTEM 2026-11-13).
      if (held) { this.holdLabel(key, "select", event.shiftKey); return; }
      this.pickFrame(key.index, key.id, event.shiftKey);
    });
  }

  // Right-click or Ctrl-click: the label's frame is selected as a press selects it, then its menu opens at the pointer.
  // The event is the app document's own, so no cursor reading is needed. Not during a pick, a native drag or a reload.
  private labelContext(at: number, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.secondaryPress = false;
    this.labelGesture = null;
    const label = this.labelFrames[at];
    if (label === undefined || !this.labelTakes() || !this.labelsCurrent() || this.state.picking || this.labelDrag) return;
    // A reload still finding the selection keeps it: the press neither selects nor opens.
    if (this.reanchor !== null || this.markHidden) return;
    this.pressed();
    const point = { x: event.clientX, y: event.clientY };
    const selection = this.state.selection;
    if (this.state.selections.length === 1 && selection !== null && selection.element === undefined && selection.frameIndex === label.index && selection.frame?.id === label.frame.id) {
      this.openBoardMenu(point, 0);
      return;
    }
    this.transition(() => {
      this.personActive(true);
      this.pickFrame(label.index, label.frame.id);
      this.dropContextWait();
      const timer = setTimeout(() => this.dropContextWait(), LABEL_CONTEXT_MS);
      this.contextAfter = { seq: this.seq, at: point, document: this.pickDocument, index: label.index, id: label.frame.id, timer };
    });
  }

  private pickLabel(label: FrameLabel, frames: readonly CanvasFrameRect[]): void {
    const press = labelPress(label, "pick");
    if (press?.kind !== "chip") return;
    this.endPick({ kind: "picked", anchor: press.anchor, frames });
    this.publish();
  }

  // The drag carries the frame chip toward this canvas's conversation panel; the selection and the board stay.
  private labelDragStart(at: number, event: DragEvent, hit: HTMLElement): void {
    const label = this.labelFrames[at], open = this.state.open, data = event.dataTransfer;
    const chip = label === undefined ? null : labelPress(label, "pick");
    if (open === null || data === null || !this.labelTakes() || !this.labelsCurrent() || this.state.picking || chip?.kind !== "chip") { event.preventDefault(); return; }
    this.labelGesture = { dragged: true };
    this.labelDrag = true;
    this.labelLeave();
    beginCanvasDrag({ root: open.folder, path: open.canvas, frame: chip.anchor }, data, hit.ownerDocument);
  }

  private labelDragEnd = (): void => {
    this.labelDrag = false;
    this.labelGesture = null;
    endCanvasDrag();
  };

  private selectionDragging(): boolean {
    return this.selectionDrag !== null || (this.selectionDragCheck !== null && this.selectionDragCheck.ended === null);
  }

  private applySelectionDragCursor(cursor: PointerDragCursor | null): void {
    if (typeof document === "undefined") return;
    if (cursor === null) document.documentElement.removeAttribute("data-selection-drag-cursor");
    else document.documentElement.setAttribute("data-selection-drag-cursor", cursor);
  }

  private mountSelectionDragGhost(anchors: readonly Anchor[]): HTMLElement | null {
    if (typeof document === "undefined" || anchors.length === 0) return null;
    const body = (document as { body?: HTMLElement | null }).body;
    if (!body) return null;
    const ghost = document.createElement("span");
    ghost.className = "chip-drag-ghost";
    ghost.setAttribute("aria-hidden", "true");
    ghost.append(anchors.length === 1 ? chipNode(anchors[0]!, document) : multiChipGhostNode(anchors.length, document));
    body.append(ghost);
    return ghost;
  }

  private teardownSelectionDragUi(): void {
    if (this.selectionDrag === null) return;
    this.selectionDrag.ghost?.remove();
    this.applySelectionDragCursor(null);
  }

  private endSelectionDrag(notifyCanvas: boolean, refind = true): void {
    const doc = this.selectionDrag?.document ?? this.selectionDragCheck?.document ?? null;
    const hadActive = this.selectionDrag !== null || this.selectionDragCheck !== null;
    this.selectionDragTag++;
    this.selectionDropTag++;
    this.selectionDragCheck = null;
    this.teardownSelectionDragUi();
    this.selectionDrag = null;
    cancelPointerChipDrag();
    if (notifyCanvas && hadActive && doc !== null && doc === this.pickDocument) {
      this.post({ type: "selection-drag-cancel", document: doc });
    }
    if (refind && hadActive && this.onCanvasPage() && !this.covered) this.refindHover();
  }

  private onSelectionDragStart(message: SelectionDragStartMessage): void {
    if (message.document !== this.pickDocument) return;
    const open = this.state.open;
    const allowed = open !== null && this.onCanvasPage() && !this.covered && !this.overlayOpen() && canStartSelectionDrag({
      tool: this.tool,
      selections: this.state.selections,
      picking: this.state.picking,
      capturing: this.state.capturing,
      reanchor: this.reanchor !== null,
      markHidden: this.markHidden,
      altHeld: this.altHeld,
      spaceHeld: this.spaceHeld,
    });
    const anchors = allowed ? this.state.selections.map(targetAnchor).filter((anchor): anchor is Anchor => anchor !== null && anchor.frame !== undefined) : [];
    const total = this.state.selections.length;
    const skipped = total - anchors.length;
    if (!allowed || anchors.length === 0) {
      this.post({ type: "selection-drag-cancel", document: message.document });
      return;
    }
    this.endSelectionDrag(false);
    const check = {
      tag: ++this.selectionDragTag,
      asked: Date.now(),
      document: message.document,
      open: { folder: open.folder, canvas: open.canvas },
      anchors,
      skipped,
      total,
      point: { x: message.x, y: message.y },
      ended: null as SelectionDragEndMessage | null,
    };
    this.selectionDragCheck = check;
    this.pointer().then(point => this.selectionDragStartChecked(check, point), (error: unknown) => {
      console.error("pointer:get failed", error);
      this.selectionDragStartChecked(check, null);
    });
  }

  private selectionDragStartChecked(check: NonNullable<CanvasController["selectionDragCheck"]>, osPoint: Point | null): void {
    if (check.tag !== this.selectionDragTag || this.selectionDragCheck !== check) return;
    this.selectionDragCheck = null;
    const area = this.viewport.getBoundingClientRect();
    const insideArea = osPoint !== null && Date.now() - check.asked <= CLICK_CURSOR_MS &&
      osPoint.x >= area.left && osPoint.x < area.right && osPoint.y >= area.top && osPoint.y < area.bottom;
    if (!insideArea || check.document !== this.pickDocument) {
      if (check.document === this.pickDocument) this.post({ type: "selection-drag-cancel", document: check.document });
      return;
    }
    if (check.ended !== null && "cancelled" in check.ended) return;
    const ghost = this.mountSelectionDragGhost(check.anchors);
    this.selectionDrag = { document: check.document, ghost, cursor: "grabbing", skipped: check.skipped, total: check.total };
    this.applySelectionDragCursor("grabbing");
    this.hoverRect = null;
    this.drawMarks();
    beginPointerChipDrag({ root: check.open.folder, path: check.open.canvas, anchors: check.anchors, onCancel: () => this.endSelectionDrag(true) });
    this.updateSelectionDrag(check.point);
    if (check.ended !== null) this.onSelectionDragEnd(check.ended);
  }

  private onSelectionDragMove(message: SelectionDragMoveMessage): void {
    if (message.document !== this.pickDocument) return;
    if (this.selectionDragCheck !== null && this.selectionDragCheck.document === message.document) {
      this.selectionDragCheck.point = { x: message.x, y: message.y };
      return;
    }
    if (this.selectionDrag === null || this.selectionDrag.document !== message.document) return;
    this.personActive(false);
    this.updateSelectionDrag({ x: message.x, y: message.y });
  }

  private updateSelectionDrag(boardPoint: Point): void {
    const drag = this.selectionDrag;
    if (drag === null) return;
    const appPt = boardPointToApp(boardPoint, this.view, this.viewport.getBoundingClientRect());
    if (drag.ghost !== null) {
      drag.ghost.style.left = `${appPt.x - IMAGE_OFFSET.x}px`;
      drag.ghost.style.top = `${appPt.y - IMAGE_OFFSET.y}px`;
    }
    const decision = movePointerChipDrag(appPt);
    if (decision.cursor !== drag.cursor) {
      drag.cursor = decision.cursor;
      this.applySelectionDragCursor(decision.cursor);
      if (drag.document === this.pickDocument) this.post({ type: "selection-drag-cursor", document: drag.document, cursor: decision.cursor });
    }
  }

  private onSelectionDragEnd(message: SelectionDragEndMessage): void {
    if (message.document !== this.pickDocument) return;
    if (this.selectionDragCheck !== null && this.selectionDragCheck.document === message.document) {
      if ("cancelled" in message) {
        this.selectionDragTag++;
        this.selectionDragCheck = null;
      } else {
        this.selectionDragCheck.ended = message;
      }
      return;
    }
    if (this.selectionDrag === null || this.selectionDrag.document !== message.document) return;
    if ("cancelled" in message) {
      this.endSelectionDrag(false);
      return;
    }
    const doc = this.selectionDrag.document;
    const { skipped, total } = this.selectionDrag;
    const appPt = boardPointToApp({ x: message.x, y: message.y }, this.view, this.viewport.getBoundingClientRect());
    this.teardownSelectionDragUi();
    this.selectionDrag = null;
    const tag = ++this.selectionDropTag;
    const asked = Date.now();
    this.pointer().then(osPoint => {
      if (tag !== this.selectionDropTag) return;
      if (doc === this.pickDocument && osPoint !== null && Date.now() - asked <= CLICK_CURSOR_MS && pointerDropTargetContains(osPoint)) {
        const result = dropPointerChipDrag(appPt);
        if (result.inserted && skipped > 0) this.onToast?.(skippedChipsToast(skipped, total));
      } else {
        cancelPointerChipDrag();
      }
    }, (error: unknown) => {
      console.error("pointer:get failed", error);
      if (tag === this.selectionDropTag) cancelPointerChipDrag();
    });
  }

  // Outside the iframe so the canvas DOM, its MutationObserver and the anchors stay untouched; screen px so lines stay
  // 1px at any scale, while the size label reads canvas px.
  private drawMarks(): void {
    const measured = this.measured();
    const hover = measured === null && (this.markHidden || this.altHeld || this.layerShown || this.captureShown || this.textDragging || this.selectionDragging()) ? null : this.treeHover ?? this.hoverRect;
    const selected = this.markHidden ? null : this.selectedRect;
    const rects = this.markHidden || this.selectedRects.length <= 1 ? [] : this.selectedRects;
    if (this.marks === null) {
      if (hover === null && selected === null) { this.drawLabels(); return; }
      const node = (className: string) => {
        const element = document.createElement("div");
        element.className = className;
        return element;
      };
      this.marks = { hover: node("mark hover"), items: [], selected: node("mark selected"), size: node("dims") };
      this.marks.selected.append(this.marks.size);
      this.underLabels(this.marks.hover, this.marks.selected);
      this.bubble = this.makeBubble(this.marks.size);
    }
    const place = (element: HTMLElement, rect: CanvasRect | null) => {
      element.hidden = rect === null;
      if (rect === null) return;
      const screen = boardRectToScreen(this.view, rect);
      element.style.left = `${screen.x}px`;
      element.style.top = `${screen.y}px`;
      element.style.width = `${screen.width}px`;
      element.style.height = `${screen.height}px`;
    };
    // Hiding the selection can blur its focused button before the hand-off.
    const active = document.activeElement;
    place(this.marks.hover, hover);
    // Draw one outline per selected node when several are selected; only the union box (`marks.selected`) takes `.measuring`.
    for (let i = 0; i < rects.length; i++) {
      let item = this.marks.items[i];
      if (item === undefined) {
        item = document.createElement("div");
        item.className = "mark selected";
        this.marks.selected.before(item);
        this.marks.items.push(item);
      }
      place(item, rects[i]!);
    }
    for (let i = rects.length; i < this.marks.items.length; i++) this.marks.items[i]!.hidden = true;
    place(this.marks.selected, selected);
    setClass(this.marks.hover, measured === null ? "mark hover" : "mark hover measuring");
    setClass(this.marks.selected, measured === null ? "mark selected" : "mark selected measuring");
    this.placeSize(this.marks.size, selected, active);
    this.drawMeasure(measured);
    this.drawLabels();
  }

  // altHeld stays the one source of Option's state. Nothing measures over a pick, the drag or capture layer, a text
  // drag, or anything covering the canvas.
  private measured(): { selected: CanvasRect; target: CanvasRect } | null {
    const selected = this.selectedRect;
    const target = this.hoverRect;
    if (!this.altHeld || this.markHidden || selected === null || target === null) return null;
    if (this.layerShown || this.captureShown || this.textDragging || this.selectionDragging() || this.state.picking || this.covered || this.overlayOpen()) return null;
    return { selected, target };
  }

  // Screen px, so lines stay 1px at any zoom; the labels read canvas px.
  private drawMeasure(measured: { selected: CanvasRect; target: CanvasRect } | null): void {
    if (measured === null) {
      if (this.measure !== null) this.measure.layer.hidden = true;
      return;
    }
    if (this.measure === null) {
      const layer = document.createElement("div");
      layer.className = "measure";
      this.overlay.append(layer);
      this.measure = { layer, lines: [] };
    }
    const { layer, lines } = this.measure;
    layer.hidden = false;
    const drawn = measureLines(measured.selected, measured.target);
    drawn.forEach((line, index) => {
      let element = lines[index];
      if (element === undefined) {
        element = { line: document.createElement("div"), label: document.createElement("span") };
        element.label.className = "measure-label";
        element.line.append(element.label);
        layer.append(element.line);
        lines.push(element);
      }
      const horizontal = line.axis === "x";
      element.line.hidden = false;
      element.line.className = `measure-line ${horizontal ? "h" : "v"}${line.dashed ? " dashed" : ""}`;
      element.label.hidden = line.dashed;
      element.label.textContent = line.dashed ? "" : canvasPx(line.to - line.from);
      const start = boardToScreen(this.view, horizontal ? { x: line.from, y: line.at } : { x: line.at, y: line.from });
      const length = `${(line.to - line.from) * this.view.scale}px`;
      Object.assign(element.line.style, { left: `${start.x}px`, top: `${start.y}px`, width: horizontal ? length : "", height: horizontal ? "" : length });
    });
    for (const element of lines.slice(drawn.length)) element.line.hidden = true;
  }

  private placeSize(size: HTMLElement, selected: CanvasRect | null, active = document.activeElement): void {
    const bubble = this.bubble;
    if (bubble === null) return;
    const onPlay = bubble.playShown && active === bubble.play;
    const onAdd = active !== null && this.bubbleAdd !== null && active === this.bubbleAdd.button();
    const onInspect = active != null && active === this.bubbleInspect?.button();
    const play = selected !== null && this.bubblePlay !== null && sizeBubblePlay(this.state);
    if (play !== bubble.playShown) {
      if (play) size.prepend(bubble.play ??= this.makePlay());
      else bubble.play?.remove();
      bubble.playShown = play;
    }
    if (selected !== null) {
      const count = this.state.selections.length;
      setText(bubble.label, count > 1 ? `${count} selected · ${sizeLabel(selected)}` : sizeLabel(selected));
      setClass(size, play ? "dims playable" : "dims");
      setAttribute(size, "role", count > 1 ? "group" : null);
      setAttribute(size, "aria-label", count > 1 ? `${count} selected` : null);
    }
    this.moveBubbleFocus(selected !== null, onPlay ? "play" : onAdd ? "add" : onInspect ? "inspect" : null);
  }

  // Focus never falls to the page body when a bubble button goes (PRODUCT §5 item 2 'Play controls').
  private moveBubbleFocus(shown: boolean, had: BubbleAction | null): void {
    const bubble = this.bubble!;
    if (!shown) {
      // Gone for good (not a reload's wait): nothing to come back to.
      if (had === null) { if (this.reanchor === null) this.dropBubbleReturn(); return; }
      // App takes the hand-off now; an earlier one to a bubble button is over.
      this.bubbleActivation();
      (had === "play" ? this.bubblePlay : had === "inspect" ? this.bubbleInspect : this.bubbleAdd)?.onFocusLost();
      this.dropBubbleReturn();
      // Hidden while a reload looks for the same selection: focus may come back to this button.
      if (this.reanchor !== null) this.awaitBubbleReturn(had, document.activeElement);
      return;
    }
    if (had === "play" && !bubble.playShown) this.handBubbleFocus(() => this.bubbleAdd?.button());
    const back = this.reanchor === null ? this.bubbleReturn : null;
    if (back === null) return;
    this.dropBubbleReturn();
    if (document.activeElement !== back.holder) return;
    if (back.button === "inspect") this.bubbleInspect?.restoreFocus();
    else this.handBubbleFocus(() => back.button === "play" && bubble.playShown ? bubble.play : this.bubbleAdd?.button());
  }

  // A reload can move this focus while the prototype window is in front, so it is made again on activation
  // (POSTMORTEM 2026-11-17), only to a button the bubble still shows.
  private handBubbleFocus(target: () => HTMLElement | null | undefined): void {
    this.bubbleFocusMoves++;
    this.bubbleActivation();
    this.bubbleActivation = focusThroughActivation(() => {
      const button = target();
      if (button?.isConnected && button.closest("[hidden]") === null) button.focus({ preventScroll: true });
    });
  }

  private awaitBubbleReturn(button: BubbleAction, holder: Element | null): void {
    const moved = (event: FocusEvent) => { if (event.target !== holder) this.dropBubbleReturn(); };
    window.addEventListener("focusin", moved, true);
    this.bubbleReturn = { button, holder, moved };
  }

  private dropBubbleReturn(): void {
    if (this.bubbleReturn === null) return;
    window.removeEventListener("focusin", this.bubbleReturn.moved, true);
    this.bubbleReturn = null;
  }

  private makeBubble(size: HTMLElement): NonNullable<CanvasController["bubble"]> {
    const label = document.createElement("span");
    const host = document.createElement("span");
    host.className = "bubble-host";
    const stop = (event: Event) => event.stopPropagation();
    host.addEventListener("pointerdown", stop);
    host.addEventListener("mousedown", event => {
      stop(event);
      if (bubbleAction(event.target) === "inspect") event.preventDefault();
    });
    host.addEventListener("click", this.clickBubble);
    size.append(label, host);
    this.bubbleAdd?.host(host);
    return { play: null, label, host, playShown: false };
  }

  // Play precedes the size label outside the portal host; both native listeners dispatch the same way.
  private clickBubble = (event: Event) => {
    event.stopPropagation();
    if (!this.marks || this.marks.selected.hidden) return;
    switch (bubbleAction(event.target)) {
      case "play": if (this.bubble?.playShown) this.bubblePlay?.onPlay(); break;
      case "add": this.bubbleAdd?.onAdd(); break;
      case "inspect": this.bubbleInspect?.onInspect(); break;
    }
  };

  private makePlay(): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "doan-icon-button bubble-button bubble-play";
    button.setAttribute("data-ui-size", "xs");
    button.setAttribute("aria-label", "Play prototype");
    button.setAttribute("data-bubble-action", "play");
    // lucide's Play, as the toolbar's button draws it.
    button.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/></svg>';
    const stop = (event: Event) => event.stopPropagation();
    button.addEventListener("pointerdown", stop);
    button.addEventListener("mousedown", stop);
    button.addEventListener("click", this.clickBubble);
    return button;
  }

  private setFrameWidth(width: number): void { this.frameWidth = width; if (this.frame) this.frame.style.width = `${width}px`; }
  private setFrameHeight(height: number): void { this.frameHeight = height; if (this.frame) this.frame.style.height = `${height}px`; }
  private viewportSize() { return { width: this.viewport.clientWidth, height: this.viewport.clientHeight }; }
}
