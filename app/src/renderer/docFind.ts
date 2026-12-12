import { DOC_MESSAGE, type DocPageCommand, type DocPageMessage } from "../docPage/protocol";
import type { CanvasRect } from "./canvasMessage";
import { findQuery } from "./canvasFind";
import type { FindHost, FindResult } from "./FindBar";

const NO_FRAME = { frame: null };
const ACCENT = /^#[0-9a-f]{6}$/i;

// The find bar's host for the document page (docPage/find.ts finds and paints inside it). It keeps the query, so a page
// that says ready (a new document, or the same one loaded again) is sent it again (POSTMORTEM 2026-12-07 srcdoc), and it
// takes only the answer for the query it last sent.
export class DocFindHost implements FindHost {
  private query: string | null = null;
  private send: ((command: DocPageCommand) => void) | null = null;
  private listener: ((view: FindResult) => void) | null = null;

  // `accent`: the app's accent colour as the board paints matches; anything but `#rrggbb` leaves the page's own.
  constructor(private readonly accent: () => string) {}

  connect(send: (command: DocPageCommand) => void): void {
    this.send = send;
    if (this.query !== null) this.sendFind(this.query);
  }

  // The page went away (another document, or none): its count must not stay on the bar, and steps have nowhere to go
  // until the next page answers.
  disconnect(send: (command: DocPageCommand) => void): void {
    if (this.send === send) this.send = null;
    if (this.query !== null) this.listener?.({ query: this.query, matches: [], current: -1, pending: true });
  }

  receive(message: Extract<DocPageMessage, { kind: "found" }>): void {
    if (message.query !== this.query) return;
    this.listener?.({ query: message.query, matches: Array.from({ length: message.total }, () => NO_FRAME), current: message.current });
  }

  find(query: string, _safe: CanvasRect): void {
    const wanted = findQuery(query);
    if (wanted === null) { this.clearFind(); return; }
    this.query = wanted;
    this.sendFind(wanted);
  }

  findStep(direction: 1 | -1, _safe: CanvasRect): void {
    if (this.query !== null) this.send?.({ type: DOC_MESSAGE, kind: "find-step", direction });
  }

  // ⌘Return selects a board element; a document has none to select.
  selectFindMatch(): boolean { return false; }

  clearFind(): void {
    const had = this.query !== null;
    this.query = null;
    this.send?.({ type: DOC_MESSAGE, kind: "find-clear" });
    if (had) this.listener?.({ query: null, matches: [], current: -1 });
  }

  onFind(listener: (view: FindResult) => void): () => void {
    this.listener = listener;
    return () => { if (this.listener === listener) this.listener = null; };
  }

  private sendFind(query: string): void {
    if (this.send === null) return;
    const accent = this.accent().trim();
    this.send({ type: DOC_MESSAGE, kind: "find", query, accent: ACCENT.test(accent) ? accent : "" });
  }
}
