// The board's frame labels. DOM-free: the exported viewer bundles this module too.
import { playableFrames } from "../main/prototype/playability";
import type { Anchor } from "../main/conversation/types";
import type { CanvasChipComposer, CanvasChipScreen } from "./canvasChip";
import { clip, type CanvasFrameRect } from "./canvasMessage";
import { targetAnchor } from "./canvasPicker";
import { frameNumbers, frameShownName } from "./canvasTree";
import type { SelectionView } from "./selection";
import { boardRectToScreen, type Point, type Rect, type View } from "./viewport";

// Screen px, the same at every zoom.
export const LABEL_GAP = 6;
export const LABEL_HEIGHT = 16;
export const LABEL_MIN_WIDTH = 56;
const DRAG_PX = 4;
// Screen px kept ready beyond the viewport; small pans still move one layer.
export const LABEL_OVERSCAN = 512;

export interface FrameLabel {
  // The frame's place in the layout's frames.
  index: number;
  frame: CanvasFrameRect;
  // The drawer's hierarchical number.
  number: string;
  // The frame drawer's Play mark.
  playable: boolean;
}

// Every frame, nested ones included, in layout order: a label's place is its frame's index.
export function labelTargets(frames: readonly CanvasFrameRect[]): FrameLabel[] {
  const playable = playableFrames(frames);
  const numbers = frameNumbers(frames);
  return frames.map((frame, index) => ({ index, frame, number: numbers[index]!, playable: playable[index]! }));
}

// The exported viewer's labels, top-level frames only, with the board's numbers.
export function topFrames(frames: readonly CanvasFrameRect[]): FrameLabel[] {
  return labelTargets(frames).filter(label => label.frame.parent === undefined);
}

// The drawer row's words in two parts: an ellipsis cuts only the name, so the number always shows.
export function labelParts(label: Pick<FrameLabel, "frame" | "number">): { number: string; name: string } {
  return { number: `${label.number}.`, name: frameShownName(label.frame) };
}

export function labelText(label: Pick<FrameLabel, "frame" | "number">): string {
  const { number, name } = labelParts(label);
  return `${number} ${name}`;
}

// null: no label, the frame is narrower on screen than a label can be.
export function labelPlacement(rect: Rect, view: View): { x: number; y: number; maxWidth: number } | null {
  const screen = boardRectToScreen(view, rect);
  if (screen.width < LABEL_MIN_WIDTH) return null;
  return { x: screen.x, y: screen.y - LABEL_GAP - LABEL_HEIGHT, maxWidth: screen.width };
}

// Place only labels near the visible area, retaining a screen-space buffer for panning.
export function visibleLabelPlacement(rect: Rect, view: View, area: { width: number; height: number }): ReturnType<typeof labelPlacement> {
  return nearView(labelPlacement(rect, view), area);
}

function nearView(place: ReturnType<typeof labelPlacement>, area: { width: number; height: number }): ReturnType<typeof labelPlacement> {
  if (place === null || place.x > area.width + LABEL_OVERSCAN || place.x + place.maxWidth < -LABEL_OVERSCAN || place.y > area.height + LABEL_OVERSCAN || place.y + LABEL_HEIGHT < -LABEL_OVERSCAN) return null;
  return place;
}

// Board px the guide leaves above every frame for its label.
export const LABEL_ROOM = 32;

type Placement = NonNullable<ReturnType<typeof labelPlacement>>;

// A label and the gap under it, as wide as its frame: the label's widest box and its hit area.
function bandsOverlap(a: Placement, b: Placement): boolean {
  const height = LABEL_HEIGHT + LABEL_GAP;
  return a.x < b.x + b.maxWidth && b.x < a.x + a.maxWidth && a.y < b.y + height && b.y < a.y + height;
}

// visibleLabelPlacement for every label at once. A nested frame's label is left out when the zoom makes its frame's
// room above too short for a label, or when it would overlap a drawn ancestor's label: the outer label stays.
// Top-level labels follow visibleLabelPlacement alone.
export function labelPlacements(labels: readonly FrameLabel[], view: View, area: { width: number; height: number }): ReturnType<typeof labelPlacement>[] {
  const roomy = view.scale * LABEL_ROOM >= LABEL_HEIGHT + LABEL_GAP;
  // The drawn place of each labelled frame by layout index, before the overscan cut, which must not change the result.
  const drawn = new Map<number, Placement>();
  const parentOf = new Map(labels.map(label => [label.index, label.frame.parent]));
  return labels.map(label => {
    const place = labelPlacement(label.frame, view);
    if (place === null) return null;
    if (label.frame.parent !== undefined) {
      if (!roomy) return null;
      // A parent always comes earlier, so a walk that does not go down is malformed and ends.
      for (let at: number | undefined = label.frame.parent, below = label.index; at !== undefined && at < below; below = at, at = parentOf.get(at)) {
        const outer = drawn.get(at);
        if (outer !== undefined && bandsOverlap(outer, place)) return null;
      }
    }
    drawn.set(label.index, place);
    return nearView(place, area);
  });
}

// A layout whose frames are all 0 × 0 has not been measured yet, so the last labels stay; one without frames has none.
export function labelsMeasured(frames: readonly CanvasFrameRect[]): boolean {
  return frames.length === 0 || frames.some(frame => frame.width > 0 || frame.height > 0);
}

// The chip the frame pick reply makes; a frame without an id makes none.
function labelAnchor(label: Pick<FrameLabel, "frame">): Anchor | null {
  const { id, title } = label.frame;
  return targetAnchor({ tag: "", path: [], frame: { id: clip(id).text, ...(title === undefined ? {} : { title: clip(title).text }) } });
}

// Select picks the frame by index and id together, so a shared or cut id still names its own frame.
export function labelPress(label: Pick<FrameLabel, "index" | "frame">, mode: "select" | "pick"): { kind: "pick-frame"; index: number; id: string } | { kind: "chip"; anchor: Anchor } | null {
  if (mode === "select") return { kind: "pick-frame", index: label.index, id: label.frame.id };
  const anchor = labelAnchor(label);
  return anchor === null ? null : { kind: "chip", anchor };
}

export interface LabelInputs {
  selection: readonly SelectionView[];
  // The frame the pointer is on, from its label or from inside it.
  hovered: number | null;
  // Frames carrying the working-frame marker or a jump highlight.
  marked: readonly number[];
}

export function labelState(label: FrameLabel, input: LabelInputs): { selected: boolean; hover: boolean; marked: boolean } {
  return {
    selected: input.selection.some(item => item.element === undefined && item.frameIndex === label.index && item.frame?.id === label.frame.id),
    hover: input.hovered === label.index,
    marked: input.marked.includes(label.index),
  };
}

export function labelDragging(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > DRAG_PX;
}

// canvas: the canvas path whose conversation the composer writes, null when it writes none (Overview, Home).
export interface FrameChipComposer extends CanvasChipComposer { canvas: string | null }

// A frame chip goes only into its own canvas's conversation panel. Elsewhere nothing takes it, so there is no reason
// line; the composer's own state gives the canvas chip's reasons.
export function frameDrop(drag: { root: string; path: string; anchor: Anchor | null }, screen: CanvasChipScreen, composer: FrameChipComposer | null): { take: Anchor } | { refused: string | null } {
  if (drag.anchor === null || screen !== "canvas" || composer === null || composer.root !== drag.root || composer.canvas !== drag.path) return { refused: null };
  const reason = composer.canTake(drag.anchor);
  return reason === null ? { take: drag.anchor } : { refused: reason };
}
