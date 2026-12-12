import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";
import type { CanvasFrameRect, CanvasRect } from "./canvasMessage";
import type { FindView } from "./CanvasController";
import { findCount, findFrameName, findQuery, findStatus } from "./canvasFind";
import { imeEndingKey } from "./imeEcho";
import { findKey, findSafeArea, findStepReason, type FindAsk, type FindTarget } from "./findRules";
import { ariaKeys, keyLabel } from "./windowPlatform";

// What the bar reads of an answer: the board's FindView, or the document page's (no frame).
// `pending`: the query stands but no answer does yet (the document page changed): no count, and steps wait.
export interface FindResult { query: FindView["query"]; matches: readonly { frame: string | null }[]; current: number; pending?: true }

// The controller's find API (CanvasController), or the document page's (docFind.ts).
export interface FindHost {
  find(query: string, safe: CanvasRect): void;
  findStep(direction: 1 | -1, safe: CanvasRect): void;
  selectFindMatch(): boolean;
  clearFind(): void;
  onFind(listener: (view: FindResult) => void): () => void;
}

const FIND_NAME: Record<FindTarget, string> = { canvas: "Find in canvas", document: "Find in document" };

const TYPING_MS = 150;
// `searched`: the text last sent; `pendingStep`: the opening ⌘G's step, taken at the first answer.
// `clearing`: the bar's own clearFind is telling the listener, which is not the controller ending the find.
// `echo`: the Return or Esc that ended a composition, until that key comes again as an ordinary key (macOS sends it twice,
// as the composer's chip field handles); `dropped`: that echo, once a tooltip's Esc handler has taken it.
interface BarState { value: string; result: FindResult | null; searched: string | null; composing: boolean; clearing: boolean; echo: "Enter" | "Escape" | null; dropped: Event | null; pendingStep: 0 | 1 | -1; closed: boolean; openedAsk: number; timer: ReturnType<typeof setTimeout> | undefined }
// A press keeps focus where it is, so the field keeps typing and Space still pans from the board.
const keepFocus = (event: MouseEvent) => event.preventDefault();

// Mounted while open; unmounting ends the controller's find. `ask` changes for ⌘F and ⌘G while open; its value at mount
// is the opening one, whose step waits for the first answer. `ended`: the controller ended the find itself (a link to
// another document in the canvas iframe), so the bar closes as for another canvas. `target` names the area it searches.
export function FindBar({ target = "canvas", host, initial, ask, frames, remember, close, ended, boardEscape }: {
  target?: FindTarget; host: FindHost; initial: string; ask: FindAsk; frames: readonly Pick<CanvasFrameRect, "id" | "title">[];
  remember(query: string): void; close(): void; ended(): void; boardEscape(event: KeyboardEvent): void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  // The last settled answer; null before one and after the find ends.
  const [result, setResult] = useState<FindResult | null>(null);
  const reasonId = useId();
  const state = useRef<BarState>({ value: initial, result: null, searched: null, composing: false, clearing: false, echo: null, dropped: null, pendingStep: 0, closed: false, openedAsk: ask.seq, timer: undefined });
  state.current.value = value;
  state.current.result = result;
  const asked = useRef(ask);
  asked.current = ask;
  const live = useRef({ host, remember, close, ended });
  live.current = { host, remember, close, ended };

  const safe = (): CanvasRect => {
    const area = bar.current?.closest(".area");
    if (!area) return { x: 0, y: 0, width: 0, height: 0 };
    const origin = area.getBoundingClientRect();
    const place = (element: Element | null | undefined): CanvasRect | null => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return rect.width === 0 || rect.height === 0 ? null : { x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height };
    };
    return findSafeArea({ width: origin.width, height: origin.height }, { bar: place(bar.current), top: place(area.querySelector(".doan-canvas-top")), bottom: place(area.querySelector(".doan-canvas-bottom")) });
  };
  const run = (text: string) => {
    const own = state.current;
    clearTimeout(own.timer);
    if (findQuery(text) === null) {
      own.searched = null;
      own.clearing = true;
      try { live.current.host.clearFind(); } finally { own.clearing = false; }
      return;
    }
    own.searched = text;
    live.current.remember(text);
    live.current.host.find(text, safe());
  };
  const later = (text: string) => {
    clearTimeout(state.current.timer);
    state.current.timer = setTimeout(() => run(text), TYPING_MS);
  };
  // Text not searched yet is searched first: its first match is the next one, its last the previous one.
  const stepBy = (direction: 1 | -1) => {
    const own = state.current;
    if (findQuery(own.value) === null) return;
    if (own.value !== own.searched) { own.pendingStep = direction; run(own.value); return; }
    if ((own.result?.matches.length ?? 0) > 0) live.current.host.findStep(direction, safe());
  };
  const finish = () => {
    if (state.current.closed) return;
    state.current.closed = true;
    live.current.close();
  };

  useEffect(() => {
    const own = state.current;
    const off = live.current.host.onFind(view => {
      if (view.query === null) {
        setResult(null);
        // Closed with focus in it, the bar hands focus to the canvas area, as Esc does.
        if (!own.clearing && !own.closed) { own.closed = true; if (bar.current?.contains(document.activeElement)) live.current.close(); else live.current.ended(); }
        return;
      }
      if (view.pending) { setResult(null); return; }
      setResult(view);
      const step = own.pendingStep;
      own.pendingStep = 0;
      if (step === -1 && view.matches.length > 0) live.current.host.findStep(-1, safe());
    });
    field.current?.focus();
    field.current?.select();
    if (findQuery(own.value) !== null) { own.pendingStep = asked.current.step; run(own.value); }
    return () => { off(); clearTimeout(own.timer); live.current.host.clearFind(); };
    // The opening ask is handled here once per mount; later asks below.
  }, []);
  useEffect(() => {
    const { seq, step } = asked.current;
    if (seq === state.current.openedAsk) return;
    state.current.openedAsk = seq;
    field.current?.focus();
    if (step === 0) field.current?.select();
    else stepBy(step);
  }, [ask.seq]);

  // Esc anywhere in the bar closes it and never reaches the canvas's Esc steps (POSTMORTEM 2026-10-25).
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const own = state.current, native = event.nativeEvent;
    if (native.isComposing || native.keyCode === 229) {
      own.echo = imeEndingKey(native.key, native.code);
      // A search field's Esc would clear the query under the composition; the IME has already taken the key.
      if (own.echo === "Escape") event.preventDefault();
      return;
    }
    if (own.dropped === native || (own.echo !== null && native.key === own.echo)) {
      own.echo = null; own.dropped = null;
      event.preventDefault(); event.stopPropagation();
      return;
    }
    own.echo = null;
    const key = findKey(native);
    if (key === "close") { event.preventDefault(); event.stopPropagation(); finish(); return; }
    if (key === null || event.target !== field.current) return;
    event.preventDefault();
    if (key === "select") live.current.host.selectFindMatch();
    else stepBy(key === "next" ? 1 : -1);
  };
  // An open tooltip takes Esc first (POSTMORTEM 2026-11-07): from the bar it closes the bar, from the board it is the board's.
  const tooltipEscape = (event: KeyboardEvent) => {
    const own = state.current;
    if (event.isComposing || event.keyCode === 229) { own.echo = "Escape"; return; }
    if (own.echo === "Escape") { own.echo = null; own.dropped = event; return; }
    if (bar.current?.contains(document.activeElement)) finish();
    else boardEscape(event);
  };

  const shown = result !== null && value.trim() !== "" ? result : null;
  const reason = findStepReason(value, result !== null && result.query === findQuery(value) ? result.matches.length : null);
  const match = shown?.matches[shown.current];
  const status = shown === null ? "" : findStatus(shown.current, shown.matches.length, findFrameName(frames, match?.frame ?? null));
  const stepButton = (direction: 1 | -1, label: string, key: string, shortcut: string, Icon: typeof ArrowUp) => <Tooltip><TooltipTrigger asChild>
    <button type="button" onMouseDown={keepFocus} className="doan-icon-button doan-find-step" aria-label={label} aria-keyshortcuts={shortcut}
      {...(reason !== null ? { "aria-disabled": true, "aria-describedby": reasonId } : {})} onClick={() => { if (reason === null) stepBy(direction); }}><Icon aria-hidden="true" /></button>
  </TooltipTrigger>{reason !== null
    ? <TooltipContent onEscapeKeyDown={tooltipEscape}>{reason}</TooltipContent>
    : <TooltipContent className="has-key" onEscapeKeyDown={tooltipEscape}>{label}<span className="doan-kbd" data-ui-variant="on-prominent" data-ui-size="sm">{key}</span></TooltipContent>}</Tooltip>;

  const name = FIND_NAME[target];
  return <div ref={bar} className="doan-floating doan-find" role="search" aria-label={name} onKeyDown={onKeyDown}>
    <span className="doan-find-field"><Search aria-hidden="true" /><span className="doan-input" data-ui-trailing="">
      <input ref={field} type="search" className="doan-input-control" aria-label={name} placeholder={name} spellCheck={false} value={value}
        onChange={event => { setValue(event.target.value); if (!state.current.composing) later(event.target.value); }}
        onCompositionStart={() => { state.current.composing = true; clearTimeout(state.current.timer); }}
        onCompositionEnd={event => {
          const own = state.current;
          own.composing = false;
          setValue(event.currentTarget.value);
          later(event.currentTarget.value);
          // An input method that does not echo the ending key must not cost the next real press.
          setTimeout(() => { own.echo = null; }, 0);
        }} />
      {shown !== null && <span className="doan-input-label" aria-hidden="true">{findCount(shown.current, shown.matches.length)}</span>}
    </span></span>
    <span className="doan-find-steps">
      {stepButton(-1, "Previous match", keyLabel("⇧⌘G"), ariaKeys("Shift+Meta+G"), ArrowUp)}
      {stepButton(1, "Next match", keyLabel("⌘G"), ariaKeys("Meta+G"), ArrowDown)}
      <Tooltip><TooltipTrigger asChild>
        <button type="button" onMouseDown={keepFocus} className="doan-icon-button" aria-label="Close find" aria-keyshortcuts="Escape" onClick={finish}><X aria-hidden="true" /></button>
      </TooltipTrigger><TooltipContent className="has-key" onEscapeKeyDown={tooltipEscape}>Close find<span className="doan-kbd" data-ui-variant="on-prominent" data-ui-size="sm">Esc</span></TooltipContent></Tooltip>
    </span>
    {reason !== null && <span className="sr-only" id={reasonId}>{reason}</span>}
    <span className="sr-only" role="status">{status}</span>
  </div>;
}
