// Pure: the renderer measures the window and the shell column and passes them in.

export interface PanelBounds {
  min: number;
  max: number;
}

// The narrowest either right panel goes: its head, composer and cards still fit at 280.
export const PANEL_MIN = 280;
export const OVERVIEW_PANEL_DEFAULT = 280;
// The documents panel's default is fixed, not a share of the window like the conversation's.
export const DOCUMENTS_PANEL_DEFAULT = 320;
const DEFAULT_FLOOR = 320;
const DEFAULT_WINDOW_SHARE = 0.28;
const WINDOW_SHARE_MAX = 0.5;
const CANVAS_MIN = 360;
const NUDGE = 16;

// `reserved` is another panel's width beside the canvas, which the canvas limit leaves out too. In a window too narrow
// for both limits the maximum wins.
export function panelBounds(windowWidth: number, shellWidth: number, reserved = 0): PanelBounds {
  const max = Math.max(0, Math.floor(Math.min(windowWidth * WINDOW_SHARE_MAX, shellWidth - reserved - CANVAS_MIN)));
  return { min: Math.min(PANEL_MIN, max), max };
}

export interface CanvasPanelsInput {
  windowWidth: number;
  shellWidth: number;
  // A missing width is the panel's default.
  conversation: { open: boolean; width?: number };
  inspector: { open: boolean; width?: number };
  // Absent on a canvas without documents.
  documents?: { open: boolean; width?: number };
}

export interface CanvasPanelsLayout {
  // With the inspector shown it leaves the inspector's width out as well.
  conversation: { width: number; bounds: PanelBounds };
  // `bounds` is null when it does not fit.
  inspector: { width: number; bounds: PanelBounds | null };
  // Its bounds leave the conversation and the inspector out.
  documents: { width: number; bounds: PanelBounds };
  // Show inspector is unavailable while it does not, and a saved open flag stays.
  inspectorFits: boolean;
}

export function inspectorBounds(shellWidth: number, conversationWidth = 0): PanelBounds | null {
  const max = Math.floor(shellWidth - conversationWidth - CANVAS_MIN);
  return max >= PANEL_MIN ? { min: PANEL_MIN, max } : null;
}

// The conversation is sized first, so a narrow window costs the inspector, never the conversation in use. The documents
// panel comes next and narrows by panelBounds' rule (below 280 too) to keep the board's 360; the inspector takes what is left.
export function canvasPanelsLayout({ windowWidth, shellWidth, conversation, inspector, documents }: CanvasPanelsInput): CanvasPanelsLayout {
  const alone = panelBounds(windowWidth, shellWidth);
  const conversationWidth = conversation.open ? panelWidth(conversation.width, alone, canvasPanelDefault(windowWidth)) : 0;
  const documentsWidth = documents?.open ? panelWidth(documents.width, panelBounds(windowWidth, shellWidth, conversationWidth), DOCUMENTS_PANEL_DEFAULT) : 0;
  const bounds = inspectorBounds(shellWidth, conversationWidth + documentsWidth);
  const inspectorWidth = bounds && inspector.open ? panelWidth(inspector.width, bounds, PANEL_MIN) : 0;
  return {
    conversation: { width: conversationWidth, bounds: panelBounds(windowWidth, shellWidth, inspectorWidth + documentsWidth) },
    inspector: { width: inspectorWidth, bounds },
    documents: { width: documentsWidth, bounds: panelBounds(windowWidth, shellWidth, conversationWidth + inspectorWidth) },
    inspectorFits: bounds !== null,
  };
}

export function canvasPanelDefault(windowWidth: number): number {
  return Math.round(Math.max(DEFAULT_FLOOR, windowWidth * DEFAULT_WINDOW_SHARE));
}

// `saved` is never rewritten here, so widening the window again brings it back.
export function panelWidth(saved: number | undefined, bounds: PanelBounds, fallback: number): number {
  const wanted = saved === undefined || !Number.isFinite(saved) ? fallback : saved;
  return Math.min(bounds.max, Math.max(bounds.min, wanted));
}

// `null` for a key the handle does not use, so the caller leaves it alone.
export function nudgePanel(width: number, key: string, bounds: PanelBounds, edge: "start" | "end" = "start"): number | null {
  const widen = edge === "start" ? "ArrowLeft" : "ArrowRight", narrow = edge === "start" ? "ArrowRight" : "ArrowLeft";
  const toStart = edge === "start" ? bounds.max : bounds.min, toEnd = edge === "start" ? bounds.min : bounds.max;
  const next = key === widen ? width + NUDGE : key === narrow ? width - NUDGE : key === "Home" ? toStart : key === "End" ? toEnd : null;
  return next === null ? null : Math.min(bounds.max, Math.max(bounds.min, next));
}

// The documents panel's grid column: the panel and, beside a shown sidebar, the 8px gap the canvas panel's margin is
// while the panel is folded. 0 while folded.
export function documentsColumnWidth(width: number, shown: boolean, sidebarHidden: boolean): number {
  return shown ? width + (sidebarHidden ? 0 : 8) : 0;
}

// The shell the layout shares out, from the canvas panel's start: an open documents panel sits before it in the same
// shell, so its box (without the gap, which the folded canvas panel's margin takes too) is counted back in.
export function measuredShell(right: number, canvasLeft: number, documentsBox: number): number {
  return Math.round(right - canvasLeft + documentsBox);
}
