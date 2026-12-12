import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { ChevronDown, FileText, FileWarning, PanelLeftClose, Search } from "lucide-react";
import { DOC_MESSAGE, docPageMessage, type DocPageCommand, type DocPageState } from "../docPage/protocol";
import type { DocRow } from "../main/view";
import { AlertIcon } from "./AlertIcon";
import { ResizeHandle } from "./ConversationPanel";
import type { DocFindHost } from "./docFind";
import { docBody, docReason, docStatus } from "./docPanel";
import { LOADING_DELAY_MS } from "./ConversationThread";
import { retryButton } from "./ListRetryButton";
import { SlotMark } from "./SlotMark";
import { NameTip } from "./NameTip";
import type { PanelBounds } from "./rightPanelSize";
import { Tooltip, TooltipContent, TooltipEscape, TooltipTrigger } from "./components/ui/tooltip";
import { ariaKeys, keyLabel } from "./windowPlatform";

// The id Show documents and Hide documents point at with aria-controls.
export const DOCUMENTS_PANEL_ID = "doan-docs-panel";
export const DOCUMENTS_KEYS = "Shift+Meta+D";

export interface DocumentsPanelProps {
  open: boolean; width: number; bounds: PanelBounds; onHide(): void; onResize(width: number | undefined): void; preview(width: number): void;
  root: string; canvas: string; canvasName: string; docs: readonly DocRow[]; shown: DocRow;
  // Changes when the shown document's file or a file it shows changed: the page reads and draws it again in place.
  revision: string;
  onChoose(path: string): void;
  // A link to another canvas (and frame), as main answered it.
  onCanvasLink(path: string, frame?: string): void;
  // Esc in the panel outside its menu, or in the document: focus goes to the board.
  onEscape(): void;
  // Under the problem overlay, which spans this column too: out of the Tab order and the pointer's reach.
  covered?: boolean;
  // Find in the document page. onTouch: a press, scroll or key in the column or the page, after which ⌘F finds there.
  findHost: DocFindHost; findOpen: boolean; findBar: ReactNode; onFind(): void; onTouch(): void;
  // Whether the shown document has a drawn page to search: false while it shows a status (a problem, too large, not text,
  // a failure), when ⌘F goes to the board.
  onFindable(findable: boolean): void;
}

type PageReport = { url: string | null; state: DocPageState | null };

// The documents panel: a column between the sidebar and the board. While folded it stays in the DOM, out of the Tab
// order, so Show documents' aria-controls resolves.
export function DocumentsPanel(props: DocumentsPanelProps) {
  const { open, width, bounds, onHide, onResize, preview, docs, shown, canvasName, onChoose, covered = false, findOpen, onFind, onTouch, onFindable } = props;
  const reasonId = useId();
  // The last state the page reported for the shown url; null until its first render answers.
  const url = shown.url ?? null;
  const [page, setPage] = useState<PageReport>({ url, state: null });
  if (page.url !== url) setPage({ url, state: null });
  const unavailable = docBody(shown, page.url === url ? page.state : null);
  const findable = unavailable === null;
  useEffect(() => { onFindable(findable); }, [findable, onFindable]);
  const reason = shown.problem ? docReason(shown.problem) : null;
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The title menu is portalled but its keys bubble here through React; its Escape is the menu's own.
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    props.onEscape();
  };
  return <div className="doan-docs-column" data-collapsed={open ? undefined : ""} inert={!open || covered} onPointerDownCapture={onTouch} onWheelCapture={onTouch} onKeyDownCapture={onTouch}>
    <aside className="right ov-right doan-docs-panel" id={DOCUMENTS_PANEL_ID} role="region" aria-label="Documents" onKeyDown={keyDown}>
      <div className="doan-conv-head doan-docs-head">
        <DocumentsTitle panelOpen={open} docs={docs} shown={shown} canvasName={canvasName} onChoose={onChoose} {...(reason ? { describedBy: reasonId } : {})} />
        {reason && <span className="sr-only" id={reasonId}>{reason}</span>}
        {/* Always the document's find, so no ⌘F chip: ⌘F follows the area touched last. */}
        {/* No page to search while a status shows: the bar would only ever count nothing. */}
        <Tooltip><TooltipTrigger asChild><button type="button" className="doan-icon-button doan-docs-find" aria-label="Find in document" aria-expanded={findOpen} disabled={!findable} onClick={onFind}>
          <Search aria-hidden="true" /></button></TooltipTrigger><TooltipContent>Find in document</TooltipContent></Tooltip>
        <IconTip label="Hide documents" shortcut={keyLabel("⇧⌘D")}><button type="button" className="doan-icon-button doan-panel-hide" aria-label="Hide documents" aria-expanded={open} aria-controls={DOCUMENTS_PANEL_ID}
          aria-keyshortcuts={ariaKeys(DOCUMENTS_KEYS)} onClick={onHide}><PanelLeftClose aria-hidden="true" /></button></IconTip>
      </div>
      <DocumentBody {...props} page={page} setPage={setPage} unavailable={unavailable} />
    </aside>
    <ResizeHandle className="doan-docs-handle" edge="end" label="Resize documents" width={width} bounds={bounds} onResize={onResize} preview={preview} />
  </div>;
}

// The conversation panel's title menu, aligned to the trigger's start (the panel is on the left), in doan:doc order.
function DocumentsTitle({ panelOpen, docs, shown, canvasName, onChoose, describedBy }: { panelOpen: boolean; docs: readonly DocRow[]; shown: DocRow; canvasName: string; onChoose(path: string): void; describedBy?: string }) {
  const [menuOpen, setMenuOpen] = useState(false);
  // The folded panel stays mounted, so whatever folds it (every path only flips `open`) closes the menu here; left open
  // it floats over the board and Radix keeps the page modal.
  if (!panelOpen && menuOpen) setMenuOpen(false);
  const Lead = shown.problem ? FileWarning : FileText;
  // The shown document is seen as it shows; the title carries another document's change.
  const another = docs.some(doc => doc.path !== shown.path && doc.unseen);
  return <span className="ov-title-wrap doan-conv-title">
    <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <NameTip text={shown.title}><DropdownMenu.Trigger asChild><button type="button" className="ov-title doan-button doan-docs-title" data-ui-size="sm" data-ui-variant="trigger" aria-describedby={describedBy}>
        <Lead className={shown.problem ? "lead warn" : "lead"} aria-hidden="true" /><span>{shown.title}</span>
        {another && <SlotMark slot={{ kind: "canvas", label: "Another document changed" }} />}<ChevronDown className="chev" aria-hidden="true" /></button></DropdownMenu.Trigger></NameTip>
      <TooltipEscape value={() => setMenuOpen(false)}><DropdownMenu.Portal><DropdownMenu.Content className="doan-floating doan-menu conv-menu doan-docs-menu" aria-label={`Documents on ${canvasName}`} align="start" sideOffset={4} collisionPadding={8}>
        <DropdownMenu.Label className="doan-menu-head">{`Documents on ${canvasName}`}</DropdownMenu.Label>
        <DropdownMenu.RadioGroup value={shown.path} onValueChange={onChoose}>
          <div className="conv-list">{docs.map(doc => {
            const Mark = doc.problem ? FileWarning : FileText;
            return <div key={doc.path} className="conv-row">
              <DropdownMenu.RadioItem value={doc.path} textValue={doc.title} className={`doan-menu-item conv-item${doc.path === shown.path ? " current" : ""}`}>
                <span className="cv-head"><Mark className={doc.problem ? "warn" : undefined} aria-hidden="true" /><b className="t">{doc.title}</b>
                  {doc.unseen && doc.path !== shown.path && <SlotMark slot={{ kind: "canvas", label: doc.unseen === "new" ? `${doc.title} is new` : `${doc.title} changed since you last viewed it` }} />}</span>
                <span className={doc.problem ? "conv-preview warn" : "conv-preview"}>{doc.problem ? docReason(doc.problem) : doc.path}</span>
              </DropdownMenu.RadioItem>
            </div>;
          })}</div>
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content></DropdownMenu.Portal></TooltipEscape>
    </DropdownMenu.Root>
  </span>;
}

// The document page in a sandboxed iframe (no allow-same-origin), whose src is only the url main made; its messages
// count only from that iframe's window.
function DocumentBody({ root, canvas, docs, shown, revision, onChoose, onCanvasLink, onEscape, findHost, findBar, onTouch, page, setPage, unavailable }: DocumentsPanelProps & { page: PageReport; setPage(page: PageReport): void; unavailable: ReturnType<typeof docBody> }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const url = shown.url ?? null;
  const pageState = page.url === url ? page.state : null;
  const [retrying, setRetrying] = useState(false);
  const revs = useRef(0);
  // A heading to scroll to once the page that shows it is ready (a link to another document with a fragment).
  const anchor = useRef<{ url: string; fragment: string } | null>(null);
  // The url whose page said ready, and a render asked before it did: a page whose listener was not up yet missed it.
  const ready = useRef<string | null>(null);
  const renderMissed = useRef(false);
  // The iframe element that said ready, and a count that mounts a new one: Retry loads a page that never answered again.
  const readyFrame = useRef<HTMLIFrameElement | null>(null);
  const [loads, setLoads] = useState(0);
  const silence = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(silence.current), [url, loads]);
  // One function for the panel's life: DocFindHost tells a disconnect from a later page's connect by it.
  const post = useRef((command: DocPageCommand) => frame.current?.contentWindow?.postMessage(command, "*")).current;
  const render = () => {
    const command: DocPageCommand = { type: DOC_MESSAGE, kind: "render", rev: ++revs.current };
    if (ready.current !== url) renderMissed.current = true;
    post(command);
  };
  const focusAfter = useRef(false);

  const latest = useRef({ root, canvas, url, docs, onChoose, onCanvasLink, onEscape, findHost, onTouch });
  latest.current = { root, canvas, url, docs, onChoose, onCanvasLink, onEscape, findHost, onTouch };
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (frame.current === null || event.source !== frame.current.contentWindow) return;
      const message = docPageMessage(event.data);
      const current = latest.current;
      if (message === null || current.url === null) return;
      if (message.kind === "ready") {
        ready.current = current.url;
        readyFrame.current = frame.current;
        // A find that is on goes to every page that starts listening (another document, or this one loaded again).
        current.findHost.connect(post);
        if (renderMissed.current) { renderMissed.current = false; post({ type: DOC_MESSAGE, kind: "render", rev: ++revs.current }); }
        if (anchor.current?.url === current.url) { post({ type: DOC_MESSAGE, kind: "anchor", fragment: anchor.current.fragment }); anchor.current = null; }
      } else if (message.kind === "state") {
        setPage({ url: current.url, state: message.state });
        setRetrying(false);
        if (focusAfter.current && message.state === "shown") frame.current.focus();
        focusAfter.current = false;
      } else if (message.kind === "escape") current.onEscape();
      else if (message.kind === "touch") current.onTouch();
      else if (message.kind === "found") current.findHost.receive(message);
      else {
        const pageUrl = current.url;
        void window.doan.docLink({ root: current.root, canvas: current.canvas, url: pageUrl, href: message.href }).then(answer => {
          if (latest.current.url !== pageUrl) return;
          if (answer.kind === "anchor") post({ type: DOC_MESSAGE, kind: "anchor", fragment: answer.fragment });
          else if (answer.kind === "doc") {
            // The fragment waits for the target's own page; a target without one (a problem document) drops it.
            const target = latest.current.docs.find(doc => doc.path === answer.path);
            anchor.current = answer.fragment !== undefined && target?.url ? { url: target.url, fragment: answer.fragment } : null;
            if (target?.url === pageUrl && anchor.current) { post({ type: DOC_MESSAGE, kind: "anchor", fragment: anchor.current.fragment }); anchor.current = null; }
            else if (target) latest.current.onChoose(answer.path);
          } else if (answer.kind === "canvas") latest.current.onCanvasLink(answer.path, answer.frame);
        }).catch(console.error);
      }
    };
    window.addEventListener("message", receive);
    const findHost = latest.current.findHost;
    return () => { window.removeEventListener("message", receive); findHost.disconnect(post); };
  }, [post, setPage]);
  // Another document's page starts fresh; a fragment meant for a document the person did not go to is dropped. The find
  // waits for the new page's answer (DocFindHost.disconnect), which comes after its ready.
  const firstUrl = useRef(url);
  useEffect(() => {
    if (firstUrl.current !== url) { firstUrl.current = url; latest.current.findHost.disconnect(post); }
    renderMissed.current = false;
    if (anchor.current?.url !== url) anchor.current = null;
  }, [url, post]);
  // A changed file draws again in place, keeping the scroll: no Loading line.
  const firstRevision = useRef(revision);
  useEffect(() => {
    if (revision === firstRevision.current) return;
    firstRevision.current = revision;
    render();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new revision asks the page to draw again.
  }, [revision]);

  const status = unavailable ? docStatus(unavailable, shown.path) : null;
  const retry = () => {
    setRetrying(true);
    focusAfter.current = true;
    if (readyFrame.current !== null && readyFrame.current === frame.current) render();
    else { setPage({ url, state: null }); setLoads(count => count + 1); }
  };
  // A page that loaded but never said ready (its file 404'd or its script failed) fails with Retry instead of loading forever.
  const loaded = () => {
    const element = frame.current;
    clearTimeout(silence.current);
    if (element === null || readyFrame.current === element) return;
    silence.current = setTimeout(() => {
      if (readyFrame.current === element) return;
      setPage({ url, state: "failed" });
      setRetrying(false);
      focusAfter.current = false;
    }, READY_AFTER_LOAD_MS);
  };
  return <div className="doan-docs-body">
    {url !== null && <iframe key={`${loads}\n${url}`} ref={frame} onLoad={loaded} className="doc-frame" title={shown.title} src={url} sandbox="allow-scripts" data-pending={pageState === "shown" ? undefined : ""} />}
    {status ? <div className="canvas-status"><div className="canvas-status-block" role="alert"><AlertIcon size={20} /><h2>{status.title}</h2>
        {status.path && <p>{status.path.before}<code className="status-path">{status.path.code}</code>{status.path.after}</p>}
        {status.next && <p>{status.next}</p>}
        {status.retry && retryButton({ running: retrying, variant: "subtle", onRetry: retry })}</div></div>
      : pageState === null && <div className="canvas-status" role="status"><DocumentLoading /></div>}
    {findBar}
  </div>;
}

// The page says ready while its script runs, before load; this only bounds the message's trip.
export const READY_AFTER_LOAD_MS = 2000;

// The first read's line waits LOADING_DELAY_MS, as the app's other first-load lines do; its status region is drawn at once.
function DocumentLoading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), LOADING_DELAY_MS); return () => clearTimeout(timer); }, []);
  return slow ? <p><span className="doan-spinner" aria-hidden="true" />Reading document</p> : null;
}

function IconTip({ label, shortcut, children }: { label: string; shortcut: string; children: ReactElement }) {
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent className="has-key">{label}<span className="doan-kbd" data-ui-variant="on-prominent" data-ui-size="sm">{shortcut}</span></TooltipContent></Tooltip>;
}
