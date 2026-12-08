import { isDeepStrictEqual } from "node:util";
import type { Check, Checks } from "../../lib/types.ts";
import { noOpen } from "../../lib/open.ts";
import { workChecks } from "../../lib/work.ts";

const path = ".doan/canvases/pricing.html";
const labels: Record<string, [string, string]> = {
  "plan-free": ["Get started", "Start for free"],
  "plan-pro": ["Upgrade", "Start Pro trial"],
  "plan-team": ["Contact sales", "Talk to sales"],
};

type Attrs = [string, string | null][];
type Node = ["start", string, Attrs] | ["end" | "text", string];
type Parsed = { nodes: Node[]; frames: Record<string, Node[]> };

// Each document as tag, attribute and whitespace-collapsed text nodes, whole and per frame;
// with `rename`, button texts are replaced as the request asks.
function parse(ctx: Parameters<Checks>[0], documents: string[], rename = false): Parsed[] | null {
  const result = ctx.run("python3.12", ["-I", "-c", `
import json, sys
from html.parser import HTMLParser
rename = json.loads(sys.argv[1])
class Document(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True); self.nodes = []; self.frames = {}; self.open = None; self.templates = 0
    def add(self, node):
        self.nodes.append(node)
        if self.open: self.frames[self.open[0]].append(node)
    def handle_starttag(self, tag, attrs):
        if tag == 'template': self.templates += 1
        frame = None if self.templates else dict(reversed(attrs)).get('data-doan-frame')
        if self.open and tag == self.open[1]: self.open[2] += 1
        elif frame is not None and not self.open: self.frames[frame] = []; self.open = [frame, tag, 0]
        self.add(['start', tag, sorted(attrs)])
    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag != 'template': self.handle_endtag(tag)
    def handle_endtag(self, tag):
        if tag == 'template': self.templates = max(0, self.templates - 1)
        self.add(['end', tag])
        if self.open and tag == self.open[1]:
            if self.open[2] == 0: self.open = None
            else: self.open[2] -= 1
    def handle_data(self, data):
        text = ' '.join(data.split())
        if text: self.add(['text', text if self.templates else rename.get(text, text)])
out = []
for html in sys.argv[2:]:
    d = Document(); d.feed(html); out.append({'nodes': d.nodes, 'frames': d.frames})
print(json.dumps(out))
`, JSON.stringify(rename ? Object.fromEntries(Object.values(labels)) : {}), ...documents]);
  if (result.code !== 0) return null;
  return JSON.parse(result.stdout);
}

type Element = { tag: string; attrs: Attrs; children: Child[] };
type Child = Element | string;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const NOTE_TAGS = new Set(["p", "small", "span", "div", "aside", "footer", "em", "strong", "code", "br", "b", "i"]);
// Text saying that something drawn is not in code (guide rule B), in the English the task asks for.
const NOTE = /(?:\bnot\b|n['’]t\b)[^.!?]*\b(?:code|codebase|implemented)\b|\bnew\b[^.!?]*\bcopy\b/i;

function tree(nodes: Node[]): Element {
  const root: Element = { tag: "", attrs: [], children: [] };
  const open = [root];
  for (const node of nodes) {
    if (node[0] === "text") open.at(-1)!.children.push(node[1]);
    else if (node[0] === "start") {
      const element: Element = { tag: node[1], attrs: node[2], children: [] };
      open.at(-1)!.children.push(element);
      if (!VOID.has(node[1])) open.push(element);
    } else if (!VOID.has(node[1])) {
      const at = open.findLastIndex(element => element.tag === node[1]);
      if (at > 0) open.length = at;
    }
  }
  return root;
}

const text = (child: Child): string => typeof child === "string" ? child : child.children.map(text).filter(Boolean).join(" ");
const noteMarkup = (child: Child): boolean => typeof child === "string" ||
  (NOTE_TAGS.has(child.tag) && !child.attrs.some(([name]) => name === "data-doan-frame") && child.children.every(noteMarkup));
const isNote = (child: Child) => noteMarkup(child) && NOTE.test(text(child));
// A seed note rewritten to carry the new labels: it names at least one, and every sentence still reads as such a note.
const rewritten = (note: string) => Object.values(labels).some(([, label]) => note.includes(label)) &&
  note.split(/(?<=[.!?])\s+/).every(sentence => NOTE.test(sentence));

// The expected document, except for rule B notes: added beside elements that hold no text of their own, appended to a
// note the seed already has, or that note rewritten. Text changed anywhere else would change a label or other copy.
function matches(expected: Child, actual: Child): boolean {
  if (typeof expected === "string" || typeof actual === "string") return expected === actual;
  if (expected.tag !== actual.tag || !isDeepStrictEqual(expected.attrs, actual.attrs)) return false;
  const own = expected.children.filter(child => typeof child === "string");
  if (own.length > 0 && own.length === expected.children.length && NOTE.test(text(expected))) {
    const was = text(expected), is = text(actual);
    return actual.children.every(noteMarkup) && (is === was || (is.startsWith(was) && NOTE.test(is.slice(was.length))) || rewritten(is));
  }
  let next = 0;
  for (const child of actual.children) {
    if (next < expected.children.length && matches(expected.children[next]!, child)) next++;
    else if (own.length > 0 || !isNote(child)) return false;
  }
  return next === expected.children.length;
}

export function labelsUpdated(ctx: Parameters<Checks>[0]): Check {
  const seed = ctx.seed(path), final = ctx.read(path);
  if (seed === null || final === null) return { id: "labels_updated", pass: false, detail: "canvas missing" };
  const [expected] = parse(ctx, [seed], true) ?? [];
  const [actual] = parse(ctx, [final]) ?? [];
  const parsed = expected !== undefined && actual !== undefined;
  return { id: "labels_updated", pass: parsed && matches(tree(expected.nodes), tree(actual.nodes)), detail: parsed ? "" : "parse failed" };
}

// Each frame needs an accepted update naming it while it held seed content. Every edit seen between consecutive snapshots
// needs an update naming that frame since the previous observed edit, so re-entering a frame without one fails.
export function updateBeforeEachFrameEdit(ctx: Parameters<Checks>[0]): Check {
  const updates = ctx.work().filter(entry => entry.response.ok && entry.request.action === "update" && entry.request.path === path);
  const seed = ctx.seed(path), final = ctx.read(path);
  const parsed = seed === null || final === null ? null : parse(ctx, [seed, ...updates.map(entry => entry.canvas ?? ""), final]);
  const frames = Object.fromEntries(Object.keys(labels).map(frame => [frame, parsed !== null && updates.some((entry, i) =>
    entry.request.frame === frame && typeof entry.canvas === "string" && frame in parsed[0]!.frames && isDeepStrictEqual(parsed[i + 1]!.frames[frame], parsed[0]!.frames[frame]))]));
  // unannounced[k]: frames that changed between snapshot k and k+1 although no update since the previous observed edit named them.
  const unannounced: { after: string | null; frames: string[] }[] = [];
  if (parsed !== null) {
    let announced = new Set<string>();
    for (let k = 0; k + 1 < parsed.length; k++) {
      if (k > 0) announced.add(updates[k - 1]!.request.frame ?? "");
      const changed = Object.keys(parsed[0]!.frames).filter(frame => !isDeepStrictEqual(parsed[k]!.frames[frame], parsed[k + 1]!.frames[frame]));
      const missing = changed.filter(frame => !announced.has(frame));
      if (missing.length) unannounced.push({ after: k === 0 ? null : updates[k - 1]!.at, frames: missing });
      if (changed.length) announced = new Set();
    }
  }
  const times = updates.map(entry => Date.parse(entry.at));
  const intervalsSec = times.slice(1).map((time, i) => (time - times[i]!) / 1000);
  return {
    id: "update_before_each_frame_edit",
    pass: parsed !== null && Object.values(frames).every(Boolean) && unannounced.length === 0,
    detail: JSON.stringify({ frames, unannounced, intervalsSec, updates: updates.map(entry => ({ frame: entry.request.frame ?? null, note: entry.request.note ?? null, at: entry.at })) }),
  };
}

const checks: Checks = ctx => {
  const checked = ctx.doan(["check"]);
  const changed = ctx.changedFiles();
  return [
    ...workChecks(ctx),
    updateBeforeEachFrameEdit(ctx),
    noOpen(ctx),
    labelsUpdated(ctx),
    { id: "only_canvas_changed", pass: changed.length === 1 && changed[0] === path, detail: JSON.stringify(changed) },
    { id: "doan_check_clean", pass: checked.code === 0 && checked.json?.result?.summary?.errors === 0, detail: JSON.stringify(checked) },
  ];
};
export default checks;
