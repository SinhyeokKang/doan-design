import { docAnchorId } from "../main/docMarkdown";
import { docFind, docFindAgain, docFindClear, docFindStep, type DocFindAnswer } from "./find";
import { renderDocument } from "./render";
import { DOC_MESSAGE, docFetchState, docImageUrl, docPageCommand, docPagePaths, type DocPageMessage, type DocPageState } from "./protocol";

// Runs in a sandboxed iframe with an opaque origin and renders the markdown itself (main never runs the converter). It
// never navigates: every link click goes to the window as the rendered href.

const root = document.getElementById("doc");
const paths = docPagePaths(location.pathname);

function post(message: DocPageMessage): void {
  window.parent.postMessage(message, "*");
}

// A newer render's answer wins: a slow fetch for an older revision never draws over a newer one.
let latest = 0;
let settled = 0;
// An anchor sent while a render is drawing (the panel sends it at ready, before the first) waits for that render.
let pending: string | null = null;

async function render(rev: number): Promise<void> {
  const call = ++latest;
  let state: DocPageState;
  let drawn: HTMLElement | null = null;
  try {
    if (paths === null || root === null) throw new Error("not a document page");
    const response = await fetch(paths.raw, { cache: "no-store", credentials: "omit" });
    state = docFetchState(response.status);
    if (state === "shown") {
      const markdown = await response.text();
      drawn = await renderDocument(markdown, { image: src => docImageUrl(src, location.origin, paths) });
    }
  } catch {
    state = "failed";
  }
  if (call !== latest) return;
  if (root !== null) {
    // Redrawn in place: the scroll stays where the person left it (a file change, a Retry).
    const scroll = { x: window.scrollX, y: window.scrollY };
    root.replaceChildren(...(state === "shown" && drawn !== null ? drawn.childNodes : []));
    root.hidden = state !== "shown";
    window.scrollTo(scroll.x, scroll.y);
  }
  settled = call;
  if (pending !== null) { scrollToAnchor(pending); pending = null; }
  post({ type: DOC_MESSAGE, kind: "state", state, rev });
  found(docFindAgain(state === "shown" ? root : null));
}

function found(answer: DocFindAnswer | null): void {
  if (answer !== null) post({ type: DOC_MESSAGE, kind: "found", ...answer });
}

function scrollToAnchor(fragment: string): void {
  if (fragment === "") { window.scrollTo(0, 0); return; }
  document.getElementById(docAnchorId(fragment))?.scrollIntoView({ block: "start" });
}

// Every link click is the window's to decide, refused or not (POSTMORTEM 2026-11-18): the page itself never follows one.
function linkClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target.closest("a") : null;
  if (target === null) return;
  event.preventDefault();
  if (event.type !== "click" || event.button !== 0) return;
  const href = target.getAttribute("href");
  if (href !== null) post({ type: DOC_MESSAGE, kind: "link", href });
}

// A wheel run is told once per 250 ms; a press, a key, or the first wheel after the pointer came in from outside the page
// (where the person may have touched the board meanwhile) is told at once, so a switch to the document is never dropped.
let lastWheel = -Infinity;
const touched = (): void => { post({ type: DOC_MESSAGE, kind: "touch" }); };
function wheeled(): void {
  const now = Date.now();
  if (now - lastWheel < 250) return;
  lastWheel = now;
  touched();
}

document.addEventListener("click", linkClick, true);
document.addEventListener("auxclick", linkClick, true);
document.addEventListener("pointerdown", touched, true);
document.addEventListener("wheel", wheeled, { capture: true, passive: true });
document.addEventListener("pointerover", event => { if (event.relatedTarget === null) lastWheel = -Infinity; }, true);
window.addEventListener("focus", () => { lastWheel = -Infinity; });
document.addEventListener("keydown", event => {
  touched();
  // A composing IME takes its own Esc (POSTMORTEM 2026-12-06).
  if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); post({ type: DOC_MESSAGE, kind: "escape" }); }
}, true);
// The board alone zooms: a pinch arrives as a wheel with ctrlKey (Ctrl+wheel on Windows), and the page never zooms.
document.addEventListener("wheel", event => { if (event.ctrlKey) event.preventDefault(); }, { capture: true, passive: false });

window.addEventListener("message", event => {
  if (event.source !== window.parent) return;
  const command = docPageCommand(event.data);
  if (command === null) return;
  if (command.kind === "render") void render(command.rev);
  else if (command.kind === "anchor") { if (settled === latest) scrollToAnchor(command.fragment); else pending = command.fragment; }
  else if (command.kind === "find") found(root === null ? { query: command.query, total: 0, current: -1 } : docFind(root, command.query, command.accent));
  else if (command.kind === "find-step") found(docFindStep(command.direction));
  else docFindClear();
});

post({ type: DOC_MESSAGE, kind: "ready" });
void render(0);
