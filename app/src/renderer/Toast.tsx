import { useEffect, useReducer, useRef } from "react";
import { createPortal } from "react-dom";
import { FLOATING_EXIT_MS, initialToastState, isToastPaused, toastState, type ToastEvent, type ToastState } from "./toastState";

// The toast's own timers, kept across renders. clock: the countdown running since `from`. watch: a dialog that closes or
// leaves the document sends no event, so the toast in it is watched without rendering.
interface ToastTimers { latest: { current: ToastState }; clock: { timer: ReturnType<typeof setTimeout>; from: number } | null; watch: ReturnType<typeof setInterval> | null; apply(event: ToastEvent): void }
// The time run since the clock started; short of the end, so an event that comes with the timeout due never meets an
// ended toast (its ending would go unseen in the same render).
function charge(t: ToastTimers, expire: boolean): void {
  const running = t.clock;
  if (!running) return;
  clearTimeout(running.timer); t.clock = null;
  const elapsed = performance.now() - running.from, left = t.latest.current.remainingMs;
  t.apply({ type: "tick", elapsedMs: expire ? Math.max(elapsed, left) : Math.min(elapsed, left - 1) });
}
function follow(t: ToastTimers): void {
  const shown = t.latest.current;
  if (shown.toast && !isToastPaused(shown)) {
    const from = performance.now();
    t.clock = { from, timer: setTimeout(() => { charge(t, true); follow(t); }, shown.remainingMs) };
  }
  const inDialog = shown.toast?.dialog !== undefined;
  if (inDialog && t.watch === null) t.watch = setInterval(() => {
    // The toast's dialog as it is now: a replacing toast may sit in another one.
    const host = t.latest.current.toast?.dialog;
    if (host && !(host.isConnected && host.open)) step(t, { type: "leftDialog" });
  }, 100);
  else if (!inDialog && t.watch !== null) { clearInterval(t.watch); t.watch = null; }
}
// Every dispatch re-runs App (useReducer does even when nothing changes), so the remaining time is charged only when an
// event comes and the end is one timeout.
function step(t: ToastTimers, event: ToastEvent): void { charge(t, false); t.apply(event); follow(t); }

// A settled toast's words and, when retrying can help, its Retry: `again` gives the next step at once (a refusal), or the
// words to show while it runs and the step it resolves to.
export interface ToastStep {
  message: string;
  retry?: { label: string; running: string; again(): ToastStep | { busy: string; result: Promise<ToastStep> } };
}

// `onWindowVisible`: the window's native visibility, the main window's by default; the prototype window passes its own.
export function useToast(restoreFocus?: (previous: HTMLElement | null) => void, onWindowVisible: (listener: (visible: boolean) => void) => () => void = listener => window.doan.onWindowVisible(listener)) {
  const previousFocus = useRef<HTMLElement | null>(null);
  const restore = useRef(restoreFocus);
  restore.current = restoreFocus;
  const actionRef = useRef((node: HTMLButtonElement | null) => {
    if (!node) return;
    return () => {
      if (node !== document.activeElement) return;
      const previous = previousFocus.current;
      queueMicrotask(() => restore.current?.(previous));
    };
  });
  const [state, react] = useReducer(toastState, initialToastState);
  // Follows the state without a render, for the timers.
  const latest = useRef(initialToastState);
  const timers = useRef<ToastTimers | null>(null);
  timers.current ??= { latest, clock: null, watch: null, apply: event => { latest.current = toastState(latest.current, event); react(event); } };
  const dispatch = (event: ToastEvent) => step(timers.current!, event);
  const handlers = useRef(new Map<string, { run?: () => void; expire?: () => void; press?: () => void }>());
  // Read once, at mount, as the subscription is.
  const visibleSource = useRef(onWindowVisible);
  useEffect(() => {
    // Pause until the initial invoke or a newer native push establishes visibility.
    let nativeVisible = false;
    const visibility = () => dispatch({ type: "hidden", on: document.hidden || !nativeVisible });
    visibility(); document.addEventListener("visibilitychange", visibility);
    const stop = visibleSource.current(visible => { nativeVisible = visible; visibility(); });
    return () => {
      stop(); document.removeEventListener("visibilitychange", visibility);
      const running = timers.current!;
      if (running.clock) clearTimeout(running.clock.timer);
      if (running.watch !== null) clearInterval(running.watch);
      running.clock = null; running.watch = null;
    };
  }, []);
  // The exit motion (styles.css `[data-closing]`) runs on the element still drawn as leaving.
  useEffect(() => {
    if (!state.leaving) return;
    const timer = setTimeout(() => dispatch({ type: "left" }), FLOATING_EXIT_MS);
    return () => clearTimeout(timer);
  }, [state.leaving]);
  useEffect(() => {
    if (!state.ended) return;
    const handler = handlers.current.get(state.ended.id);
    handlers.current.delete(state.ended.id);
    if (state.ended.reason === "action") handler?.run?.(); else handler?.expire?.();
  }, [state.ended]);
  // Re-checked on every render, and `watch` checks it without one: a dialog that closed or was removed drops the toast
  // back to its usual place, where an App modal holds it again.
  const host = state.toast?.dialog;
  const dialog = host?.isConnected && host.open ? host : null;
  const leftDialog = host !== undefined && dialog === null;
  useEffect(() => { if (leftDialog) dispatch({ type: "leftDialog" }); }, [leftDialog]);
  // A new toast, or the same one drawn again outside its dialog, is a new element under a pointer or focus that may
  // already be there: no mouseenter or focus event comes for that, so both are read from it.
  const placed = state.toast !== null && !leftDialog && dialog === null;
  useEffect(() => {
    const node = document.querySelector(".toast");
    if (node?.matches(":hover")) dispatch({ type: "hover", on: true });
    if (node?.contains(document.activeElement)) dispatch({ type: "focus", on: true });
  }, [state.toast?.id, placed]);
  // A Retry-style action runs in place: it keeps the toast (and focus on its button) until it settles.
  const action = () => {
    const current = state.toast;
    const press = current ? handlers.current.get(current.id)?.press : undefined;
    if (current && press) { if (!current.busy) press(); return; }
    dispatch({ type: "action" });
  };
  // A leaving toast whose dialog has gone is not drawn again in the usual place: that would be a new element entering.
  const leavingHost = state.leaving?.dialog;
  const leaving = state.toast === null && state.leaving !== null && (leavingHost === undefined || (leavingHost.isConnected && leavingHost.open)) ? state.leaving : null;
  const shown = state.toast ?? leaving;
  const portal = shown === leaving ? leavingHost : dialog ?? undefined;
  // Keyed by the slot, so a replacement does not enter again. The action is keyed by its toast: a focused action that goes takes
  // focus back out through `actionRef`, and a new toast's action is never the old one's focus. The prefix keeps the key apart from
  // App's counter-keyed page siblings: a shared key makes React mount the page again without removing the old copy.
  const element = shown && <div key={`toast:${state.slot}`} className="toast doan-floating doan-toast" role="status" {...(portal ? { "data-placement": "dialog" } : {})}
    {...(leaving ? { "data-closing": "", inert: true } : {})}
    ref={node => {
      if (!node) return;
      return () => {
        if (node.contains(document.activeElement)) {
          const previous = previousFocus.current;
          queueMicrotask(() => restoreFocus?.(previous));
        }
      };
    }}
    onMouseEnter={() => dispatch({ type: "hover", on: true })} onMouseLeave={() => dispatch({ type: "hover", on: false })}
    onFocus={event => { if (!event.currentTarget.contains(event.relatedTarget)) previousFocus.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null; dispatch({ type: "focus", on: true }); }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) dispatch({ type: "focus", on: false }); }}>
    <span className="msg selectable">{shown.message}</span>{shown.action && <button key={leaving ? `${shown.id}:leaving` : shown.id} ref={actionRef.current} className="doan-button" data-ui-variant="prominent" data-ui-size="sm" onClick={action}
      // Not `disabled`: that would drop focus from the button while it runs, and the button's focus decides where focus
      // goes when the toast leaves.
      {...(shown.busy ? { "aria-disabled": true, "data-disabled": "" } : {})}>{shown.busy ? <><span className="doan-spinner" aria-hidden="true" />{shown.action}</> : shown.action}</button>}
  </div>;
  return {
    toast: state.toast,
    show(message: string, label?: string, run?: () => void, expire?: () => void) {
      const id = crypto.randomUUID();
      handlers.current.set(id, { ...(run ? { run } : {}), ...(expire ? { expire } : {}) });
      dispatch({ type: "show", toast: { id, message, ...(label ? { action: label } : {}) } });
    },
    // An actionless toast drawn inside `dialog`, the open modal dialog, when there is one: outside it the toast would
    // sit inert behind the modal, unseen and unread (ARCHITECTURE §7 'Toasts'). Without one it is an ordinary toast.
    showIn(dialog: HTMLDialogElement | null, message: string) {
      dispatch({ type: "show", toast: { id: crypto.randomUUID(), message, ...(dialog ? { dialog } : {}) } });
    },
    // While `attempt` runs the toast shows `busy` and a `running` button that does nothing; it goes when `attempt` resolves null, else
    // shows the resolved text with the action again. A toast that replaced it meanwhile is left alone.
    retry(message: string, label: string, busy: string, running: string, attempt: () => Promise<string | null>) {
      const id = crypto.randomUUID();
      handlers.current.set(id, {
        press: () => {
          dispatch({ type: "update", id, message: busy, action: running, busy: true });
          attempt().then(next => {
            if (next === null) dispatch({ type: "dismiss", id });
            else dispatch({ type: "update", id, message: next, action: label, busy: false });
          }, () => dispatch({ type: "update", id, message, action: label, busy: false }));
        },
      });
      dispatch({ type: "show", toast: { id, message, action: label } });
    },
    // A busy toast with no action and no timer, whose words the step `result` resolves to replace in place. A step's
    // Retry runs `again`, and whatever it resolves to brings an action only if it offers one itself.
    pending(message: string, result: Promise<ToastStep>) {
      const id = crypto.randomUUID();
      const settle = (step: ToastStep) => {
        const retry = step.retry;
        if (retry && latest.current.toast?.id === id) handlers.current.set(id, { press: () => {
          const next = retry.again();
          if (!("result" in next)) { settle(next); return; }
          dispatch({ type: "update", id, message: next.busy, action: retry.running, busy: true });
          next.result.then(settle, () => settle(step));
        } });
        else handlers.current.delete(id);
        dispatch({ type: "update", id, message: step.message, ...(retry ? { action: retry.label } : {}), busy: false });
      };
      dispatch({ type: "show", toast: { id, message, busy: true } });
      void result.then(settle);
    },
    action,
    setModal(on: boolean) { dispatch({ type: "modal", on }); },
    element: element && portal ? createPortal(element, portal) : element,
  };
}
