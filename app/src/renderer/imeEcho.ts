// macOS Chromium sends the key that ends a composition twice: a composing keydown (229), then, right after
// compositionend, the same key as an ordinary keydown (POSTMORTEM 2026-12-06). A field acting on Enter or Escape skips both.
export interface ImeEcho { key: string | null; event: object | null; verdict: "composing" | "echo" | null }
export const imeEcho = (): ImeEcho => ({ key: null, event: null, verdict: null });

// "composing": the IME has the key; "echo": its ordinary repeat, dropped once. A field and its container asking about
// the same native event get the same answer.
export function imeKey(own: ImeEcho, key: string, native: { isComposing: boolean; keyCode: number }): "composing" | "echo" | null {
  if (own.event === native) return own.verdict;
  own.event = native;
  if (native.isComposing || native.keyCode === 229) {
    if (key === "Enter" || key === "Escape") own.key = key;
    return own.verdict = "composing";
  }
  own.verdict = own.key !== null && key === own.key ? "echo" : null;
  own.key = null;
  return own.verdict;
}

// An input method that does not echo the ending key must not cost the next real press.
export function imeEnded(own: ImeEcho): void { setTimeout(() => { own.key = null; }, 0); }
