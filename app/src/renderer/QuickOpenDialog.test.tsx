import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { renderToStaticMarkup as serverMarkup } from "react-dom/server";
import { TooltipProvider } from "./components/ui/tooltip";
// Names and details show in the shared tooltip, which needs the app's provider.
const renderToStaticMarkup = (node: ReactNode) => serverMarkup(<TooltipProvider>{node}</TooltipProvider>);
import { expect, test } from "vitest";
import type { ConversationSummary } from "../main/conversation/summary";
import type { CanvasRow, FolderEntry } from "../main/view";
import { activeIndex, activeScroll, closesOnClick, conversationIndex, optionId, quickOpenTabKey, projectWhere, quickOpenKey, QuickOpen, QuickOpenList } from "./QuickOpenDialog";
import { groupResults, outsideDialog, resultKey, searchIndex, searchMatch, type ConversationLists, type SearchFolder, type SearchResult } from "./quickOpen";
import { projectHue } from "./shellNavigation";

const row = (path: string, extra: Partial<CanvasRow> = {}): CanvasRow => ({ path, id: path, url: "u", ...extra });
const git = (branch: string) => ({ common: "/code/acme-web/.git", main: "/code/acme-web", branch, worktrees: [] });
const entries: FolderEntry[] = [
  { kind: "list", path: "/code/acme-web", servedRev: 0, git: git("main"), canvases: [row(".doan/canvases/settings/billing.html", { frames: [{ id: "plans" }, { id: "card-declined", title: "Card declined" }] }), row(".doan/canvases/tokens.html")] },
  { kind: "list", path: "/code/worktrees/feat-billing/acme-web", servedRev: 0, git: git("feat-billing"), canvases: [row(".doan/canvases/settings/billing.html", {})] },
  { kind: "list", path: "/Users/alex/Documents/brand-kit", servedRev: 0, canvases: [row(".doan/canvases/research/card-decline-patterns.html", {})] },
  { kind: "loading", path: "/code/reading" },
];
const render = (currentRoot: string | null) => renderToStaticMarkup(<QuickOpen entries={entries} currentRoot={currentRoot} pick={() => {}} close={() => {}} />);
const options = (html: string) => [...html.matchAll(/role="option"[^>]*aria-label="([^"]*)"/g)].map(match => match[1]!);
const optionIds = (html: string) => [...html.matchAll(/role="option" id="([^"]+)"/g)].map(match => match[1]!);
const rows = (list: readonly FolderEntry[], query: string, currentRoot: string | null) =>
  groupResults(searchMatch(searchIndex(list as readonly SearchFolder[]), query, currentRoot, () => undefined), projectWhere(list)).flatMap(group => group.rows);

test("a modal dialog with a combobox over a listbox, the placeholder and no key hint", () => {
  const html = render("/code/acme-web");
  expect(html).toMatch(/^<dialog class="doan-dialog doan-scroll qo" data-ui-presentation="search" aria-label="Quick Open"/);
  expect(html).toMatch(/<input[^>]*role="combobox"[^>]*>/);
  expect(html).toContain('aria-label="Search canvases, frames and conversations"');
  expect(html).toContain('placeholder="Search canvases, frames and conversations"');
  expect(html).toContain('aria-expanded="true"');
  const controls = html.match(/aria-controls="([^"]+)"/)?.[1];
  expect(html).toContain(`role="listbox" id="${controls}"`);
  expect(html).toContain('aria-label="Results"');
  expect(html).toContain(`aria-activedescendant="${optionIds(html)[0]}"`);
  expect(html).not.toContain("qo-foot");
  expect(html).not.toContain("doan-kbd");
  expect(html).not.toContain(">esc<");
});

test("filter tabs: All, Canvases, Frames and Conversations, All chosen and the one Tab stop, each controlling the results", () => {
  const html = render("/code/acme-web");
  const listbox = html.match(/role="listbox" id="([^"]+)"/)?.[1];
  expect(html).toContain('role="tablist" aria-label="Result types"');
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>.*?<\/button>/g)].map(match => match[0]);
  expect(tabs.map(tab => tab.replace(/<[^>]+>/g, ""))).toEqual(["All", "Canvases", "Frames", "Conversations"]);
  expect(tabs.map(tab => tab.match(/aria-selected="(\w+)"/)?.[1])).toEqual(["true", "false", "false", "false"]);
  // The Canvases tab holds both kinds of canvas, so it takes the plain canvas icon.
  expect(tabs[1]).toMatch(/lucide-panels-top-left/);
  // MessageCircle already marks a finished, unread conversation, so Conversations takes MessagesSquare.
  expect(tabs[3]).toMatch(/lucide-messages-square/);
  expect(tabs.map(tab => tab.match(/tabindex="(-?\d)"/)?.[1])).toEqual(["0", "-1", "-1", "-1"]);
  for (const tab of tabs) expect(tab).toContain(`aria-controls="${listbox}"`);
  // The list scrolls but is not a Tab stop: the input and the tab list are.
  expect(html).toMatch(/role="listbox"[^>]*tabindex="-1"/);
});

test("an empty query lists the current project's canvases in a workspace and every project's on Home", () => {
  expect(options(render("/code/acme-web"))).toEqual([
    "billing — settings/billing.html · acme-web · main",
    "tokens — tokens.html · acme-web · main",
  ]);
  expect(options(render(null))).toEqual([
    "billing — settings/billing.html · acme-web · main",
    "tokens — tokens.html · acme-web · main",
    "billing — settings/billing.html · acme-web · feat-billing",
    "card-decline-patterns — research/card-decline-patterns.html · brand-kit",
  ]);
  // The first row is active.
  expect(render(null)).toMatch(/role="option" id="[^"]+" aria-selected="true"/);
  expect(render(null).match(/role="option"[^>]*aria-selected="true"/g)).toHaveLength(1);
});

test("result rows: an icon, the name with its matched letters underlined, and a second line with the canvas path or canvas and number", () => {
  const frame: SearchResult = { kind: "frame", root: "/code/acme-web", path: ".doan/canvases/settings/billing.html", canvasLabel: "billing", label: "Card declined", frameId: "card-declined", frameIndex: 3, number: "4", ancestors: [] };
  const canvas: SearchResult = { kind: "canvas", root: "/code/acme-web", path: ".doan/canvases/reports/team-scorecard.html", canvasLabel: "team-scorecard", label: "team-scorecard" };
  const groups = groupResults([frame, canvas], projectWhere(entries));
  const html = renderToStaticMarkup(<QuickOpenList id="r" query="card" groups={groups} active={0} pick={() => {}} activate={() => {}} />);
  const [first, second] = [...html.matchAll(/<div class="qo-item"[^>]*>.*?<\/span><\/span><\/span><\/div>/g)].map(match => match[0]);
  expect(first).toContain('aria-label="Card declined — billing › 4 · acme-web · main"');
  expect(first).toMatch(/<span class="qo-icon" aria-hidden="true"><svg[^>]*lucide-hash/);
  expect(first).toContain('<span class="qo-name" data-state="closed" data-slot="tooltip-trigger"><mark class="qo-match">Card</mark> declined</span>');
  expect(first).toContain('<span class="qo-detail" data-state="closed" data-slot="tooltip-trigger"><span class="qo-context">billing › 4</span></span>');
  expect(second).toContain('aria-label="team-scorecard — reports/team-scorecard.html · acme-web · main"');
  expect(second).toMatch(/<span class="qo-icon" aria-hidden="true"><svg[^>]*lucide-panels-top-left/);
  expect(second).toContain('<span class="qo-name" data-state="closed" data-slot="tooltip-trigger">team-score<mark class="qo-match">card</mark></span>');
  expect(second).toContain('<span class="qo-context">reports/team-scorecard.html</span>');
});

test("a nested frame found by its enclosing frame underlines that name in the detail line, and its own name carries none", () => {
  const frame: SearchResult = { kind: "frame", root: "/code/acme-web", path: ".doan/canvases/survey.html", canvasLabel: "survey", label: "설문 폼", frameId: "form", frameIndex: 4, number: "2.1.3", ancestors: ["설문조사", "응답"] };
  const html = renderToStaticMarkup(<QuickOpenList id="r" query="응답" groups={groupResults([frame], projectWhere(entries))} active={0} pick={() => {}} activate={() => {}} />);
  expect(html).toContain('aria-label="설문 폼 — survey › 설문조사 › 응답 › 2.1.3 · acme-web · main"');
  expect(html).toContain('<span class="qo-name" data-state="closed" data-slot="tooltip-trigger">설문 폼</span>');
  expect(html).toContain('<span class="qo-context">survey › 설문조사 › <mark class="qo-match">응답</mark> › 2.1.3</span>');
});

test("a canvas result takes its directory's icon: SwatchBook under .doan/ds/, PanelsTopLeft under .doan/canvases/", () => {
  const ds: SearchResult = { kind: "canvas", root: "/code/acme-web", path: ".doan/ds/button.html", canvasLabel: "Button", label: "Button" };
  const canvas: SearchResult = { kind: "canvas", root: "/code/acme-web", path: ".doan/canvases/ds/button.html", canvasLabel: "Button draft", label: "Button draft" };
  const html = renderToStaticMarkup(<QuickOpenList id="r" query="" groups={groupResults([ds, canvas], projectWhere(entries))} active={0} pick={() => {}} activate={() => {}} />);
  const icons = [...html.matchAll(/<span class="qo-icon" aria-hidden="true"><svg[^>]*class="([^"]*)"/g)].map(match => match[1]);
  expect(icons[0]).toContain("lucide-swatch-book");
  expect(icons[1]).toContain("lucide-panels-top-left");
  expect(html).not.toContain("lucide-palette");
});

test("projects are named by their repository with the branch; a folder outside git by its name", () => {
  expect([...projectWhere(entries)]).toEqual([
    ["/code/acme-web", { name: "acme-web", title: "acme-web · main" }],
    ["/code/worktrees/feat-billing/acme-web", { name: "acme-web", title: "acme-web · feat-billing" }],
    ["/Users/alex/Documents/brand-kit", { name: "brand-kit", title: "brand-kit" }],
    ["/code/reading", { name: "reading", title: "reading" }],
  ]);
});

test("results are grouped by project under a title of the thumbnail and project name", () => {
  const html = render(null);
  const groups = [...html.matchAll(/<div class="qo-group" role="group" aria-labelledby="([^"]+)"><div class="qo-group-title" id="([^"]+)">(.*?)<\/div>/g)];
  expect(groups.map(group => group[1] === group[2])).toEqual([true, true, true]);
  expect(groups.map(group => group[3])).toEqual([
    `<span class="shell-thumbnail hue-${projectHue("acme-web")}" aria-hidden="true">A</span><span class="qo-group-name">acme-web · main</span>`,
    `<span class="shell-thumbnail hue-${projectHue("acme-web")}" aria-hidden="true">A</span><span class="qo-group-name">acme-web · feat-billing</span>`,
    `<span class="shell-thumbnail hue-${projectHue("brand-kit")}" aria-hidden="true">B</span><span class="qo-group-name">brand-kit</span>`,
  ]);
  // Titles are not headings: a listbox and its groups own only options.
  expect(html).not.toMatch(/<h\d/);
});

test("same-named folders outside git get different group title ids", () => {
  const same: FolderEntry[] = [
    { kind: "list", path: "/a/design", servedRev: 0, canvases: [row(".doan/canvases/card.html")] },
    { kind: "list", path: "/b/design", servedRev: 0, canvases: [row(".doan/canvases/card.html")] },
  ];
  const html = renderToStaticMarkup(<QuickOpen entries={same} currentRoot={null} pick={() => {}} close={() => {}} />);
  const ids = [...html.matchAll(/class="qo-group-title" id="([^"]+)"/g)].map(match => match[1]);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
});

test("option ids and the active row follow the screen order of the groups", () => {
  const a1: SearchResult = { kind: "canvas", root: "/a", path: ".doan/canvases/one.html", canvasLabel: "one", label: "one" };
  const b1: SearchResult = { kind: "canvas", root: "/b", path: ".doan/canvases/one.html", canvasLabel: "one", label: "one" };
  const a2: SearchResult = { kind: "canvas", root: "/a", path: ".doan/canvases/two.html", canvasLabel: "two", label: "two" };
  const names = new Map([["/a", { name: "a", title: "a" }], ["/b", { name: "b", title: "b" }]]);
  const groups = groupResults([a1, b1, a2], names);
  const screen = groups.flatMap(group => group.rows);
  // ↓ from the last row of the first group lands on the second group's first row.
  const step = quickOpenKey("ArrowDown", 1, screen.length);
  expect(step).toEqual({ kind: "move", active: 2 });
  const html = renderToStaticMarkup(<QuickOpenList id="r" query="" groups={groups} active={2} pick={() => {}} activate={() => {}} />);
  expect(optionIds(html)).toEqual([optionId("r", a1), optionId("r", a2), optionId("r", b1)]);
  expect(html).toContain(`role="option" id="${optionId("r", b1)}" aria-selected="true"`);
  expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
});

test("option ids come from the result key: stable across lists, distinct down to the frame index", () => {
  const frame = (frameIndex: number): SearchResult => ({ kind: "frame", root: "/a", path: ".doan/canvases/one.html", canvasLabel: "one", label: "dup", frameId: "dup", frameIndex, number: String(frameIndex + 1), ancestors: [] });
  expect(optionId("r", frame(0))).toBe(optionId("r", { ...frame(0) }));
  expect(optionId("r", frame(0))).not.toBe(optionId("r", frame(1)));
  expect(optionId("r", frame(0))).toMatch(/^r-[\w-]+$/);
});

test("the active row stays on the same result when the entries change, and falls back to the first row when it is gone", () => {
  const before = rows(entries, "", null);
  const key = resultKey(before[2]!);
  const added: FolderEntry[] = entries.map(entry => entry.kind === "list" && entry.path === "/code/acme-web"
    ? { ...entry, canvases: [row(".doan/canvases/added.html", {}), ...entry.canvases] } : entry);
  const after = rows(added, "", null);
  expect(activeIndex(after, key)).toBe(3);
  expect(resultKey(after[activeIndex(after, key)]!)).toBe(key);
  const removed = entries.filter(entry => entry.path !== "/code/worktrees/feat-billing/acme-web");
  expect(activeIndex(rows(removed, "", null), key)).toBe(0);
  expect(activeIndex(after, null)).toBe(0);
});

test("keys: arrows move and wrap, Enter picks, Escape closes", () => {
  expect(quickOpenKey("ArrowDown", 0, 3)).toEqual({ kind: "move", active: 1 });
  expect(quickOpenKey("ArrowDown", 2, 3)).toEqual({ kind: "move", active: 0 });
  expect(quickOpenKey("ArrowUp", 0, 3)).toEqual({ kind: "move", active: 2 });
  expect(quickOpenKey("ArrowUp", 0, 0)).toBeNull();
  expect(quickOpenKey("Enter", 1, 3)).toEqual({ kind: "pick" });
  expect(quickOpenKey("Enter", 0, 0)).toBeNull();
  expect(quickOpenKey("Escape", 0, 0)).toEqual({ kind: "close" });
  expect(quickOpenKey("a", 0, 3)).toBeNull();
});

test("no match shows the spec's sentence instead of options", () => {
  const html = renderToStaticMarkup(<QuickOpenList id="r" query="zzz" groups={[]} active={0} pick={() => {}} activate={() => {}} />);
  expect(html).toContain('<p class="qo-none" role="status">No canvases, frames or conversations match</p>');
  expect(html).not.toContain('role="option"');
});

test("empty query distinguishes no available canvases from no search matches", () => {
  const empty = renderToStaticMarkup(<QuickOpen entries={[]} currentRoot={null} pick={() => {}} close={() => {}} />);
  expect(empty).toContain("No canvases to show");
  const problem = renderToStaticMarkup(<QuickOpen entries={[{ kind: "notFound", path: "/repo" }]} currentRoot="/repo" pick={() => {}} close={() => {}} />);
  expect(problem).toContain("Project is unavailable. Fix it from its menu in the sidebar.");
});

// The reading row is a polite status after the listbox, never an option inside it.
const readingRow = (html: string) => html.match(/<\/div><div role="status" class="qo-live">(.*?)<\/div><\/div>(?:<\/dialog>)?$/)?.[1];
const listbox = (html: string) => html.match(/role="listbox"[\s\S]*?(?=<div role="status" class="qo-live">)/)?.[0] ?? "";

test("a reading project adds the reading row after the results on Home and in a workspace, with or without a query", () => {
  const row = '<p class="qo-reading"><span class="doan-spinner" aria-hidden="true"></span>Still reading 1 project</p>';
  // Home: the listed projects' canvases and the reading row.
  const home = render(null);
  expect(options(home).length).toBeGreaterThan(0);
  expect(readingRow(home)).toBe(row);
  expect(listbox(home)).not.toContain("Still reading");
  // A workspace without a query searches only its own project, which is listed.
  expect(readingRow(render("/code/acme-web"))).toBe("");
  // The reading workspace itself: the row and no empty sentence beside it.
  const own = render("/code/reading");
  expect(readingRow(own)).toBe(row);
  expect(own).not.toContain("qo-none");
  expect(own).not.toContain("Project is still being read");
  expect(own).not.toContain("No canvases to show");
  const two = renderToStaticMarkup(<QuickOpen entries={[...entries, { kind: "loading", path: "/code/other" }]} currentRoot={null} pick={() => {}} close={() => {}} />);
  expect(readingRow(two)).toContain("Still reading 2 projects");
});

test("a query that matches nothing shows its sentence and the reading row together", () => {
  const html = renderToStaticMarkup(<QuickOpenList emptyText="No canvases match" id="r" query="zzz" groups={[]} active={0} pick={() => {}} activate={() => {}} reading={3} />);
  expect(html).toContain('<p class="qo-none" role="status">No canvases match</p>');
  expect(readingRow(html)).toBe('<p class="qo-reading"><span class="doan-spinner" aria-hidden="true"></span>Still reading 3 projects</p>');
  // Nothing to say and nothing reading: no sentence, and the status stays in place, empty.
  const quiet = renderToStaticMarkup(<QuickOpenList emptyText={null} id="r" query="" groups={[]} active={0} pick={() => {}} activate={() => {}} reading={0} />);
  expect(quiet).not.toContain("qo-none");
  expect(readingRow(quiet)).toBe("");
});

test("the reading row takes its height from the list, so the dialog keeps its size", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.qo-height:has\(\.qo-reading\) \{ --qo-reading-row: var\(--size-control-sm\); \}/);
  expect(css).toMatch(/:root \{ --qo-reading-row: 0px; \}/);
  expect(css).toMatch(/\.qo-list \{[^}]*height: calc\(min\([^;]*\) - var\(--qo-reading-row\)\);/);
  expect(css).toMatch(/\.qo-list \{[^}]*min-height: calc\(min\([^;]*\) - var\(--qo-reading-row\)\);/);
});

test("a row click that already closed the dialog does not dismiss it again on the way up", () => {
  const rect = { left: 100, top: 128, right: 740, bottom: 600 };
  const dialog = { open: true, getBoundingClientRect: () => rect };
  const row = {};
  const at = { x: 300, y: 300 };
  // A closed dialog measures as an empty box at 0,0, so every point looks outside it.
  const closed = { open: false, getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0 }) };
  expect(outsideDialog(closed.getBoundingClientRect(), { ...at, button: 0 }, at)).toBe(true);
  expect(closesOnClick(row, closed, { ...at, button: 0 }, at)).toBe(false);
  expect(closesOnClick(closed, closed, { ...at, button: 0 }, at)).toBe(false);
  // Backdrop and padding clicks report the dialog itself; only geometry tells them apart.
  expect(closesOnClick(dialog, dialog, { x: 50, y: 50, button: 0 }, { x: 50, y: 50 })).toBe(true);
  expect(closesOnClick(dialog, dialog, { ...at, button: 0 }, at)).toBe(false);
  expect(closesOnClick(row, dialog, { x: 50, y: 50, button: 0 }, { x: 50, y: 50 })).toBe(false);
  expect(closesOnClick(dialog, dialog, null, { x: 50, y: 50 })).toBe(false);
});

test("a click on the header strip, read from the page at click time, does not close Quick Open", () => {
  const dialog = { open: true, getBoundingClientRect: () => ({ left: 299, top: 128, right: 939, bottom: 679 }) };
  const strip = { left: 0, top: 0, right: 1238, bottom: 56 };
  expect(closesOnClick(dialog, dialog, { x: 619, y: 28, button: 0 }, { x: 619, y: 28 }, strip)).toBe(false);
  expect(closesOnClick(dialog, dialog, { x: 100, y: 700, button: 0 }, { x: 100, y: 700 }, strip)).toBe(true);
});

test("tab list keys: Tab and Shift+Tab go back to the input keeping the active row, ↓ goes back to the first row, ←/→ choose a tab", () => {
  expect(quickOpenTabKey("Tab", "canvas")).toEqual({ kind: "input", first: false });
  expect(quickOpenTabKey("ArrowDown", "canvas")).toEqual({ kind: "input", first: true });
  expect(quickOpenTabKey("ArrowRight", "all")).toEqual({ kind: "select", tab: "canvas" });
  expect(quickOpenTabKey("ArrowLeft", "all")).toEqual({ kind: "select", tab: "conversation" });
  expect(quickOpenTabKey("ArrowRight", "frame")).toEqual({ kind: "select", tab: "conversation" });
  expect(quickOpenTabKey("ArrowRight", "conversation")).toEqual({ kind: "select", tab: "all" });
  expect(quickOpenTabKey("ArrowLeft", "conversation")).toEqual({ kind: "select", tab: "frame" });
  expect(quickOpenTabKey("Tab", "conversation")).toEqual({ kind: "input", first: false });
  expect(quickOpenTabKey("ArrowUp", "all")).toBeNull();
  expect(quickOpenTabKey("Enter", "all")).toBeNull();
});

test("the first row scrolls the list to its top so the first group title shows; other rows scroll only as far as needed", () => {
  expect(activeScroll(0)).toBe("top");
  expect(activeScroll(1)).toBe("nearest");
  expect(activeScroll(49)).toBe("nearest");
});

test("the result-type tabs fill their row like the preset drawer's, without changing the shared tab rule", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.qo-tabs\.group-tabs\.shell-modes \{[^}]*width: auto;/);
  expect(css).toContain(".qo-tabs.group-tabs.shell-modes button { flex: 1 1 auto; justify-content: center; min-width: 0; }");
  expect(css).toContain(".group-tabs.shell-modes { position: static; transform: none; display: flex; width: max-content; max-width: 100%;");
});

// The list sits 4px outside its clipping box (negative inline margin) so rows meet the field's edges; clipping both axes would
// cut 4px off the list's scrollbar.
test("the results box clips only the block axis so the list's scrollbar is not cut", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.qo-height \{[^}]*overflow-x: visible; overflow-y: clip;/);
  expect(css).toMatch(/\.qo-list \{[^}]*margin-inline: calc\(-1 \* var\(--space-1\)\);/);
});

const NOW = Date.parse("2026-11-13T12:00:00.000Z");
const MIN = 60_000;
const talk = (conversationId: string, patch: Partial<ConversationSummary> = {}): ConversationSummary => ({
  conversationId, title: conversationId, owner: "doan", provider: "claude", fromHome: false,
  phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: new Date(NOW - 12 * MIN).toISOString(), preview: "", ...patch,
});
const conversationRows = (list: readonly FolderEntry[], conversations: ConversationLists, query: string, currentRoot: string | null) =>
  groupResults(searchMatch([...searchIndex(list as readonly SearchFolder[]), ...conversationIndex(list, conversations)], query, currentRoot, () => undefined), projectWhere(list));

test("a conversation row: the conversations icon, the title with its matched letters, and its canvas or project with the time", () => {
  const conversations: ConversationLists = new Map([["/code/acme-web", [
    talk("c1", { title: "Tighten the checkout copy", canvas: { path: ".doan/canvases/tokens.html", id: ".doan/canvases/tokens.html" } }),
    talk("p1", { title: "Checkout flow", lastActivityAt: "", readError: true }),
  ]]]);
  const groups = conversationRows(entries, conversations, "checkout", "/code/acme-web");
  const html = renderToStaticMarkup(<QuickOpenList id="r" query="checkout" groups={groups} active={0} pick={() => {}} activate={() => {}} now={NOW} />);
  const [first, second] = [...html.matchAll(/<div class="qo-item"[^>]*>.*?<\/span><\/span><\/span><\/div>/g)].map(match => match[0]);
  expect(first).toContain('aria-label="Checkout flow — Project conversation · acme-web · main"');
  expect(first).toMatch(/<span class="qo-icon" aria-hidden="true"><svg[^>]*lucide-messages-square/);
  expect(first).toContain('<span class="qo-name" data-state="closed" data-slot="tooltip-trigger"><mark class="qo-match">Checkout</mark> flow</span>');
  expect(first).toContain('<span class="qo-context">Project conversation</span>');
  expect(second).toContain('aria-label="Tighten the checkout copy — tokens · 12 minutes ago · acme-web · main"');
  expect(second).toContain('<span class="qo-context">tokens · 12m</span>');
});

test("Home finds both projects' conversations by a part of their titles, each in its project's group", () => {
  const conversations: ConversationLists = new Map<string, readonly ConversationSummary[] | "loading" | "error">([
    ["/code/acme-web", [talk("a", { title: "Onboarding welcome copy" })]],
    ["/Users/alex/Documents/brand-kit", [talk("b", { title: "Onboarding illustrations" })]],
    ["/code/reading", "loading"],
  ]);
  const groups = conversationRows(entries, conversations, "boarding", null);
  expect(groups.map(group => [group.title, group.rows.map(result => result.kind === "conversation" ? result.title : result.kind)])).toEqual([
    ["acme-web · main", ["Onboarding welcome copy"]],
    ["brand-kit", ["Onboarding illustrations"]],
  ]);
});

test("the results follow the conversation lists: a deleted conversation goes, a renamed one matches its new title", () => {
  const before: ConversationLists = new Map([["/code/acme-web", [talk("keep", { title: "Checkout copy" }), talk("drop", { title: "Checkout audit" })]]]);
  const titles = (lists: ConversationLists, query: string) => conversationRows(entries, lists, query, "/code/acme-web").flatMap(group => group.rows).map(result => result.kind === "conversation" ? result.title : result.kind);
  expect(titles(before, "checkout")).toEqual(["Checkout copy", "Checkout audit"]);
  expect(titles(new Map([["/code/acme-web", [talk("keep", { title: "Checkout copy" })]]]), "checkout")).toEqual(["Checkout copy"]);
  const renamed: ConversationLists = new Map([["/code/acme-web", [talk("keep", { title: "Pricing copy" }), talk("drop", { title: "Checkout audit" })]]]);
  expect(titles(renamed, "checkout")).toEqual(["Checkout audit"]);
  expect(titles(renamed, "pricing")).toEqual(["Pricing copy"]);
  // The renamed row keeps its key, so the highlight stays on it.
  const key = (lists: ConversationLists, query: string) => resultKey(conversationRows(entries, lists, query, "/code/acme-web")[0]!.rows[0]!);
  expect(key(renamed, "pricing")).toBe(key(before, "checkout copy"));
});

test("a conversation list still loading is not counted on an empty All, which lists canvases only", () => {
  const html = renderToStaticMarkup(<QuickOpen entries={entries.filter(entry => entry.kind === "list")} conversations={new Map([["/code/acme-web", "loading"]])} currentRoot="/code/acme-web" pick={() => {}} close={() => {}} />);
  expect(readingRow(html)).toBe("");
});
