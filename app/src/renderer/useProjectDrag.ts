import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { IDLE, projectDrag, projectDropSlot, type DragEvent, type DragState, type DragStep } from "./projectOrder";
import { isSecondaryPress } from "../platform/labels";
import { PRIMARY, windowPlatform } from "./windowPlatform";

// The ghost's place while the pointer moves is written straight to its node, so a move does not redraw the sidebar.
export interface ProjectDragView { key: string; slot: number | null; left: number; top: number; width: number }
interface Args {
  host: RefObject<HTMLElement | null>;
  keys: readonly string[];
  // Each shown project's row with its open child rows, in client coordinates, from the sidebar's layout: a block's rows
  // need not be drawn.
  blocks(): { top: number; bottom: number }[];
  locked: boolean;
  settled: boolean;
  menuOpen: boolean;
  // Counts Collapse all projects runs; each one cancels a drag, as ⌘B does.
  collapsed: number;
  drop(key: string, slot: number): void;
}
const EDGE = 24;
const MAX_SCROLL = 16;

// Pointer reordering of the sidebar's project rows (PRODUCT §5 item 1). A pointer drag ends inside the sidebar, so the
// composer and the window's file-drop refusal never see it, unlike the canvas rows' HTML5 chip drag.
export function useProjectDrag(args: Args) {
  const live = useRef(args); live.current = args;
  const state = useRef<DragState>(IDLE);
  const [view, setView] = useState<ProjectDragView | null>(null);
  const ghost = useRef<HTMLDivElement | null>(null);
  const suppress = useRef(false);
  const session = useRef<{ row: HTMLElement; dx: number; dy: number; x: number; y: number; slot: number | null; frame: number; stop(): void } | null>(null);

  const slotAt = (x: number, y: number, key: string): number | null => {
    const host = live.current.host.current, scroller = host?.querySelector<HTMLElement>(".shell-projects");
    if (!host || !scroller) return null;
    const column = host.getBoundingClientRect(), view = scroller.getBoundingClientRect();
    return projectDropSlot({ x, y }, column, view, live.current.blocks(), live.current.keys.indexOf(key));
  };
  const finish = (step: DragStep, before: DragState) => {
    state.current = step.state;
    if (step.outcome === "none" || step.outcome === "start") return;
    const current = session.current;
    session.current = null;
    if (current) { current.stop(); setView(null); } else armed.current?.();
    suppress.current = step.suppressClick;
    if (step.outcome === "drop" && current && before.phase === "dragging" && current.slot !== null) live.current.drop(before.key, current.slot);
  };
  const dispatch = (event: DragEvent) => {
    const before = state.current, step = projectDrag(before, event);
    if (step.outcome === "start" && before.phase === "pressed") { state.current = step.state; start(before); }
    else finish(step, before);
    return step;
  };
  // Escape cancels the drag only: prevented here, the page's own Escape (App) skips it.
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && state.current.phase !== "idle") {
      if (state.current.phase === "dragging") event.preventDefault();
      dispatch({ type: "cancel", reason: "escape" });
    } else if (event[PRIMARY] && event.key.toLowerCase() === "b") dispatch({ type: "cancel", reason: "hideSidebar" });
  };
  const onContextMenu = (event: MouseEvent) => { if (state.current.phase === "dragging") { event.preventDefault(); event.stopPropagation(); } };
  const onMove = (event: PointerEvent) => {
    dispatch({ type: "move", pointerId: event.pointerId, x: event.clientX, y: event.clientY, buttons: event.buttons });
    const current = session.current, drag = state.current;
    if (!current || drag.phase !== "dragging" || event.pointerId !== drag.pointerId) return;
    current.x = event.clientX; current.y = event.clientY;
    place();
  };
  const onUp = (event: PointerEvent) => dispatch({ type: "release", pointerId: event.pointerId });
  const onCancel = () => dispatch({ type: "cancel", reason: "lostCapture" });
  const onBlur = () => dispatch({ type: "cancel", reason: "blur" });
  const armed = useRef<(() => void) | null>(null);
  const arm = () => {
    if (armed.current) return;
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("blur", onBlur);
    armed.current = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("blur", onBlur);
      armed.current = null;
    };
  };
  const place = () => {
    const current = session.current, node = ghost.current;
    if (!current || state.current.phase !== "dragging") return;
    if (node) { node.style.left = `${current.x - current.dx}px`; node.style.top = `${current.y - current.dy}px`; }
    const slot = slotAt(current.x, current.y, state.current.key);
    if (slot !== current.slot) { current.slot = slot; setView(view => view && { ...view, slot }); }
  };
  // Near the scroller's ends, faster closer to (and past) the edge; it runs while the pointer rests.
  const scroll = () => {
    const current = session.current, scroller = live.current.host.current?.querySelector<HTMLElement>(".shell-projects");
    if (!current) return;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      const depth = current.y < rect.top + EDGE ? current.y - (rect.top + EDGE) : current.y > rect.bottom - EDGE ? current.y - (rect.bottom - EDGE) : 0;
      if (depth !== 0) { scroller.scrollTop += Math.sign(depth) * Math.min(1, Math.abs(depth) / EDGE) * MAX_SCROLL; place(); }
    }
    current.frame = requestAnimationFrame(scroll);
  };
  function start(pressed: Exclude<DragState, { phase: "idle" }>) {
    const row = Array.from(live.current.host.current?.querySelectorAll<HTMLElement>(".shell-project-row") ?? []).find(node => node.dataset.key === pressed.key);
    if (!row) { finish({ state: IDLE, outcome: "cancel", suppressClick: true }, state.current); return; }
    const rect = row.getBoundingClientRect();
    try { row.setPointerCapture(pressed.pointerId); } catch { /* The pointer is gone: the next move or release ends the drag. */ }
    const lost = () => dispatch({ type: "cancel", reason: "lostCapture" });
    row.addEventListener("lostpointercapture", lost);
    const current = { row, dx: pressed.x - rect.left, dy: pressed.y - rect.top, x: pressed.x, y: pressed.y, slot: null as number | null, frame: 0,
      stop: () => {
        cancelAnimationFrame(current.frame);
        row.removeEventListener("lostpointercapture", lost);
        if (row.hasPointerCapture(pressed.pointerId)) row.releasePointerCapture(pressed.pointerId);
        armed.current?.();
      } };
    session.current = current;
    setView({ key: pressed.key, slot: null, left: rect.left, top: rect.top, width: rect.width });
    current.frame = requestAnimationFrame(scroll);
  }

  // A press on the row's own body; its buttons (chevron, worktree switch, menu) keep their own presses.
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, key: string) => {
    suppress.current = false;
    const target = event.target instanceof Element ? event.target : null;
    const onControl = !!target && target !== event.currentTarget && !!target.closest("button");
    const { keys, locked, settled, menuOpen } = live.current;
    const step = dispatch({ type: "press", key, pointerId: event.pointerId, x: event.clientX, y: event.clientY, button: event.button, ctrlKey: isSecondaryPress({ button: 0, ctrlKey: event.ctrlKey }, windowPlatform()), onControl, menuOpen, keys, locked, settled });
    if (step.state.phase === "pressed") arm();
    else armed.current?.();
  };
  // The click that follows a started drag (dropped in place or cancelled) is no row press.
  const consumeClick = () => { const was = suppress.current; suppress.current = false; return was; };

  const lock = args.locked, keySignature = args.keys.join("\n");
  const send = useRef(dispatch); send.current = dispatch;
  useEffect(() => { if (lock) send.current({ type: "cancel", reason: "lock" }); }, [lock]);
  useEffect(() => { send.current({ type: "cancel", reason: "collapseAll" }); }, [args.collapsed]);
  useEffect(() => { send.current({ type: "projects", keys: live.current.keys }); }, [keySignature]);
  useEffect(() => () => { session.current?.stop(); session.current = null; armed.current?.(); state.current = IDLE; }, []);
  return { view, ghost, onPointerDown, consumeClick };
}
