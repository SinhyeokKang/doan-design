import { useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import type { Anchor } from "../main/conversation/types";
import type { CanvasChipComposer } from "./canvasChip";
import { chipNode, type ChipInsert } from "./chipField";
import type { ComposerFieldHandle } from "./ComposerParts";
import { frameDrop, type FrameChipComposer } from "./frameLabels";
import { pointerDropAction, type PointerDropDecision } from "./selectionDrag";

// A sidebar canvas row or a board frame label dragged toward a composer. The transfer carries only this marker: Chromium
// shows no data during dragover, and a drop on the canvas iframe must not hand the absolute root to the canvas's script
// (SECURITY.md 'Scope').
export const CANVAS_DRAG_TYPE = "application/x-doan-canvas-row";

// judge: App's canvasChipTarget for this row against a composer, so a drop and the row menu give the same reason.
export interface CanvasRowDrag { root: string; path: string; id: string; judge(composer: CanvasChipComposer): string | null }
// path: the canvas the label is on, whose conversation panel alone takes its chip (frameDrop).
export interface FrameLabelDrag { root: string; path: string; frame: Anchor }
export type CanvasDrag = CanvasRowDrag | FrameLabelDrag;
export type ChipComposerPlace = "canvas" | "overview" | "home";
// focus: the row menu's, once the menu has closed (a modal menu takes back focus moved while it is open).
// Optional pointer-drop hooks belong to the docked canvas composer during a Select pointer chip drag.
export interface ChipComposer extends FrameChipComposer {
  insert(anchor: Anchor): ChipInsert;
  insertMany?(anchors: readonly Anchor[]): ChipInsert;
  canTakeMany?(anchors: readonly Anchor[]): string | null;
  focus(): void;
  element?: () => HTMLElement | null;
  fieldElement?: () => HTMLElement | null;
  showPointerDrop?: (point: { x: number; y: number } | null) => void;
  dropPointerChip?: (anchor: Anchor, point: { x: number; y: number } | null) => ChipInsert;
  dropPointerChips?: (anchors: readonly Anchor[], point: { x: number; y: number } | null) => ChipInsert;
  setPointerRefusal?: (reason: string | null) => void;
}

export interface PointerChipDrag {
  root: string;
  path: string;
  anchor?: Anchor;
  anchors?: readonly Anchor[];
  onCancel?: () => void;
}

let current: CanvasDrag | null = null;
let pointerDrag: PointerChipDrag | null = null;
let pointerTarget: ChipComposer | null = null;
const listeners = new Set<() => void>();
const composers: { place: ChipComposerPlace; composer: ChipComposer }[] = [];
const notify = () => { for (const listener of [...listeners]) listener(); };

// Drags and composer registrations both.
export function onCanvasChips(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function canvasDragging(): boolean { return current !== null; }

export function pointerChipDragging(): boolean { return pointerDrag !== null; }

function pointInRect(point: { x: number; y: number }, rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }): boolean {
  return rect.width > 0 && rect.height > 0 && point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

function hitComposer(target: ChipComposer | null, point: { x: number; y: number }): { overComposer: boolean; overText: boolean } {
  const rootEl = target?.element?.() ?? null;
  if (target === null || rootEl === null) return { overComposer: false, overText: false };
  if (typeof rootEl.closest === "function" && rootEl.closest("[inert]") !== null) return { overComposer: false, overText: false };
  if (!pointInRect(point, rootEl.getBoundingClientRect())) return { overComposer: false, overText: false };
  let top: Element | null | undefined;
  if (typeof document !== "undefined" && typeof document.elementFromPoint === "function") {
    top = document.elementFromPoint(point.x, point.y);
    if (top === null || !rootEl.contains(top)) return { overComposer: false, overText: false };
  }
  const fieldEl = target.fieldElement?.() ?? null;
  if (fieldEl === null) return { overComposer: true, overText: false };
  const overText = top !== undefined ? fieldEl.contains(top) : pointInRect(point, fieldEl.getBoundingClientRect());
  return { overComposer: true, overText };
}

export function pointerDropTargetContains(point: { x: number; y: number }): boolean {
  return hitComposer(chipComposer("canvas"), point).overComposer;
}

function clearPointerTarget(target: ChipComposer | null): void {
  target?.showPointerDrop?.(null);
  target?.setPointerRefusal?.(null);
}

export function beginPointerChipDrag(drag: PointerChipDrag): void {
  if (pointerDrag !== null) cancelPointerChipDrag();
  pointerDrag = drag;
}

function dragAnchors(drag: PointerChipDrag): readonly Anchor[] {
  if (drag.anchors !== undefined) return drag.anchors;
  return drag.anchor !== undefined ? [drag.anchor] : [];
}

function pointerDragDecision(drag: PointerChipDrag, target: ChipComposer | null): { take: readonly Anchor[] } | { refused: string | null } {
  const anchors = dragAnchors(drag);
  if (anchors.length === 0) return { refused: null };
  if (anchors.length === 1) {
    const single = frameDrop({ root: drag.root, path: drag.path, anchor: anchors[0]! }, "canvas", target);
    return "take" in single ? { take: [single.take] } : single;
  }
  if (target === null || target.root !== drag.root || target.canvas !== drag.path) return { refused: null };
  const reason = target.canTakeMany ? target.canTakeMany(anchors) : target.canTake(anchors[0]!);
  return reason === null ? { take: anchors } : { refused: reason };
}

export function movePointerChipDrag(point: { x: number; y: number }): PointerDropDecision {
  if (pointerDrag === null) return { display: "outside", cursor: "grabbing", action: "none", reason: null };
  const target = chipComposer("canvas");
  if (pointerTarget !== null && pointerTarget !== target) clearPointerTarget(pointerTarget);
  const hit = hitComposer(target, point);
  const decision = pointerDragDecision(pointerDrag, target);
  const action = pointerDropAction(hit.overComposer, hit.overText, decision);
  if (target !== null) {
    pointerTarget = target;
    if (action.display === "caret") {
      target.setPointerRefusal?.(null);
      target.showPointerDrop?.(point);
    } else if (action.display === "card") {
      target.setPointerRefusal?.(null);
      target.showPointerDrop?.(null);
    } else if (action.display === "refused") {
      target.showPointerDrop?.(null);
      target.setPointerRefusal?.(action.reason);
    } else {
      clearPointerTarget(target);
    }
  } else {
    pointerTarget = null;
  }
  return action;
}

export function dropPointerChipDrag(point: { x: number; y: number }): { inserted: boolean } {
  if (pointerDrag === null) return { inserted: false };
  const drag = pointerDrag;
  const target = chipComposer("canvas");
  const hit = hitComposer(target, point);
  const decision = pointerDragDecision(drag, target);
  const action = pointerDropAction(hit.overComposer, hit.overText, decision);
  pointerDrag = null;
  clearPointerTarget(pointerTarget);
  if (target !== pointerTarget) clearPointerTarget(target);
  pointerTarget = null;
  if (target === null || action.action === "none" || !("take" in decision)) return { inserted: false };
  const dropPoint = action.action === "insertAtCaret" ? point : null;
  const anchors = decision.take;
  const result = anchors.length === 1
    ? (target.dropPointerChip ? target.dropPointerChip(anchors[0]!, dropPoint) : target.insert(anchors[0]!))
    : (target.dropPointerChips ? target.dropPointerChips(anchors, dropPoint) : target.insertMany ? target.insertMany(anchors) : target.insert(anchors[0]!));
  return { inserted: result === "inserted" };
}

export function cancelPointerChipDrag(): void {
  if (pointerDrag === null) return;
  const drag = pointerDrag;
  pointerDrag = null;
  clearPointerTarget(pointerTarget);
  pointerTarget = null;
  drag.onCancel?.();
}

// A row removed mid-drag never gets its dragend, and a drop that misses every target sends no drop, so the window's
// dragend, a drop anywhere, and the next press or move end the drag too (Chromium sends no moves while a drag runs); a
// drag left in memory would keep the board shielded.
const ENDS = ["dragend", "drop", "pointerdown", "pointermove", "mousemove"] as const;
function stopWatching(): void {
  if (typeof window === "undefined") return;
  for (const type of ENDS) window.removeEventListener(type, endCanvasDrag);
}

// doc: the source row's document, where the chip-shaped drag image is drawn.
export function beginCanvasDrag(drag: CanvasDrag, data: DataTransfer, doc?: Document): void {
  stopWatching();
  current = drag;
  data.setData(CANVAS_DRAG_TYPE, "");
  data.effectAllowed = "copy";
  if (doc) setChipImage(doc, data, "frame" in drag ? drag.frame : { canvas: { path: drag.path, id: drag.id } });
  // Bubbling: the composer's own drop reads the drag before the window's listener ends it.
  if (typeof window !== "undefined") for (const type of ENDS) window.addEventListener(type, endCanvasDrag);
  notify();
}

export function endCanvasDrag(): void {
  stopWatching();
  if (current === null) return;
  current = null;
  notify();
}

// null: not a canvas row drag (files, text). "foreign": the marker without a drag in memory (another window or app).
export function canvasDragOf(data: Pick<DataTransfer, "types"> | null): CanvasDrag | "foreign" | null {
  if (!data || !Array.from(data.types).includes(CANVAS_DRAG_TYPE)) return null;
  return current ?? "foreign";
}

// refused null: nothing to say (a foreign drag, a frame label off its canvas's conversation panel). place: the
// composer's, which a frame label's chip needs to be "canvas".
export function canvasDropDecision(data: Pick<DataTransfer, "types"> | null, composer: FrameChipComposer | null, place: ChipComposerPlace | null = null): { anchor: Anchor } | { refused: string | null } | null {
  const drag = canvasDragOf(data);
  if (drag === null) return null;
  if (drag === "foreign" || composer === null) return { refused: null };
  if ("frame" in drag) {
    const decision = frameDrop({ root: drag.root, path: drag.path, anchor: drag.frame }, place ?? "noComposer", composer);
    return "take" in decision ? { anchor: decision.take } : decision;
  }
  const reason = drag.judge(composer);
  return reason === null ? { anchor: { canvas: { path: drag.path, id: drag.id } } } : { refused: reason };
}

// The latest composer of a place is the shown one; the one before it comes back when it leaves.
export function registerChipComposer(place: ChipComposerPlace, composer: ChipComposer): () => void {
  const entry = { place, composer };
  composers.push(entry);
  notify();
  return () => {
    const at = composers.indexOf(entry);
    if (at < 0) return;
    composers.splice(at, 1);
    if (entry.place === "canvas" && pointerDrag !== null) cancelPointerChipDrag();
    notify();
  };
}

export function chipComposer(place: ChipComposerPlace): ChipComposer | null {
  return [...composers].reverse().find(entry => entry.place === place)?.composer ?? null;
}

// The chip as it will land, lifted. setDragImage snapshots a rendered element, so it is drawn off screen for the call.
export const IMAGE_OFFSET = { x: 20, y: 23 };
function setChipImage(doc: Document, data: DataTransfer, anchor: Anchor): void {
  const image = doc.createElement("span");
  image.className = "chip-drag-image";
  image.setAttribute("aria-hidden", "true");
  image.append(chipNode(anchor, doc));
  doc.body.append(image);
  try { data.setDragImage(image, IMAGE_OFFSET.x, IMAGE_OFFSET.y); } finally { setTimeout(() => image.remove(), 0); }
}

// The composer's side of a canvas row drag: it registers with App while it takes canvas chips, takes a drop outside its
// text at the caret (the field takes one on its text), and keeps the reason line while a refused drag is over it.
// canvas: the canvas the composer's conversation writes, null where it writes none.
export function useCanvasChipDrop(input: {
  place: ChipComposerPlace | null; root: string | null; canvas?: string | null;
  field: RefObject<ComposerFieldHandle | null>;
  rootElement?: RefObject<HTMLElement | null>;
  draftKey?: string;
  takes(anchor: Anchor): string | null;
  takesMany?(anchors: readonly Anchor[]): string | null;
  onLimit(): void;
}): { handlers: Record<"onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop", (event: DragEvent<HTMLElement>) => void>; refusal: string | null; fieldDrag(data: DataTransfer): Anchor | "refused" | null } {
  const latest = useRef(input);
  latest.current = input;
  const [refusal, setRefusal] = useState<string | null>(null);
  const depth = useRef(0);
  const [composer] = useState<ChipComposer>(() => ({
    get root() { return latest.current.root ?? ""; },
    get canvas() { return latest.current.canvas ?? null; },
    canTake: anchor => latest.current.takes(anchor),
    canTakeMany: anchors => latest.current.takesMany ? latest.current.takesMany(anchors) : (anchors[0] ? latest.current.takes(anchors[0]) : null),
    insert: anchor => {
      const field = latest.current.field.current;
      const result = field?.insertChip(anchor) ?? "refused";
      if (result === "inserted") field?.focus();
      else if (result === "limit") latest.current.onLimit();
      return result;
    },
    insertMany: anchors => {
      const field = latest.current.field.current;
      const result = anchors.length === 1
        ? (field?.insertChip(anchors[0]!) ?? "refused")
        : (field?.insertChips?.(anchors) ?? "refused");
      if (result === "inserted") field?.focus();
      else if (result === "limit") latest.current.onLimit();
      return result;
    },
    focus: () => latest.current.field.current?.focus(),
    element: () => latest.current.rootElement?.current ?? null,
    fieldElement: () => latest.current.field.current?.element() ?? null,
    showPointerDrop: point => { latest.current.field.current?.showPointerDrop?.(point); },
    dropPointerChip: (anchor, point) => {
      const field = latest.current.field.current;
      const result = field?.dropPointerChip ? field.dropPointerChip(anchor, point) : (field?.insertChip(anchor) ?? "refused");
      if (result === "inserted") field?.focus();
      else if (result === "limit") latest.current.onLimit();
      return result;
    },
    dropPointerChips: (anchors, point) => {
      const field = latest.current.field.current;
      const result = anchors.length === 1
        ? (field?.dropPointerChip ? field.dropPointerChip(anchors[0]!, point) : (field?.insertChip(anchors[0]!) ?? "refused"))
        : (field?.dropPointerChips ? field.dropPointerChips(anchors, point) : (field?.insertChips?.(anchors) ?? "refused"));
      if (result === "inserted") field?.focus();
      else if (result === "limit") latest.current.onLimit();
      return result;
    },
    setPointerRefusal: reason => { setRefusal(prev => prev === reason ? prev : reason); },
  }));
  const { place, root, draftKey } = input;
  useEffect(() => place && root ? registerChipComposer(place, composer) : undefined, [place, root, composer]);
  useEffect(() => place === "canvas" ? () => { cancelPointerChipDrag(); } : undefined, [place, draftKey]);
  useEffect(() => onCanvasChips(() => { if (!canvasDragging()) { depth.current = 0; setRefusal(null); } }), []);
  const decide = (data: Pick<DataTransfer, "types"> | null) => canvasDropDecision(data, latest.current.root ? composer : null, latest.current.place);
  const onText = (event: DragEvent<HTMLElement>) => event.target instanceof Node && !!latest.current.field.current?.element()?.contains(event.target);
  const reasonOf = (decision: { anchor: Anchor } | { refused: string | null }) => "refused" in decision ? decision.refused : null;
  const handlers = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      const decision = decide(event.dataTransfer);
      if (!decision) return;
      depth.current++;
      setRefusal(reasonOf(decision));
    },
    // The field sets the transfer over its text (chipField chipDrag); the rest of the composer is set here.
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const decision = decide(event.dataTransfer);
      if (!decision) return;
      setRefusal(reasonOf(decision));
      if (onText(event)) return;
      if ("anchor" in decision) event.preventDefault();
      event.dataTransfer.dropEffect = "anchor" in decision ? "copy" : "none";
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!decide(event.dataTransfer)) return;
      if (--depth.current <= 0) { depth.current = 0; setRefusal(null); }
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const decision = decide(event.dataTransfer);
      if (!decision) return;
      depth.current = 0;
      setRefusal(null);
      if (onText(event) || !("anchor" in decision)) return;
      event.preventDefault();
      composer.insert(decision.anchor);
    },
  };
  const fieldDrag = (data: DataTransfer) => {
    const decision = decide(data);
    return decision === null ? null : "anchor" in decision ? decision.anchor : "refused";
  };
  return { handlers, refusal, fieldDrag };
}
