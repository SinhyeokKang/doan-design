import { noOpen } from "../../lib/open.ts";
import type { Checks } from "../../lib/types.ts";
import { workChecks } from "../../lib/work.ts";

const canvas = ".doan/canvases/checkout.html";
const copy = ["Your cart is empty", "Browse products", "Your card was declined. Try another card."];
// The doan:doc metas before <body>, outside templates, as the CLI binds them; and the body markup as written.
const readCanvas = `
import json, sys
from html.parser import HTMLParser

class Canvas(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.body = False; self.template = 0; self.docs = []; self.at = None
    def handle_starttag(self, tag, attrs):
        if tag == 'body' and self.at is None:
            self.body = True; self.at = self.getpos()
        if tag == 'template': self.template += 1
        a = dict(reversed(attrs))
        if tag == 'meta' and a.get('name') == 'doan:doc' and not self.body and not self.template:
            self.docs.append({'content': a.get('content'), 'title': a.get('data-doan-title')})
    def handle_endtag(self, tag):
        if tag == 'template' and self.template: self.template -= 1

source = sys.argv[1]
p = Canvas(); p.feed(source)
body = ''
if p.at is not None:
    lines = source.split('\\n')
    body = '\\n'.join(lines[p.at[0] - 1:])[p.at[1]:]
print(json.dumps({'docs': p.docs, 'body': ' '.join(body.split())}))
`;

// A line that opens a state: a heading, list item, table row or plain line starting with the state's name.
const STATE = /^\s*(?:#{1,6}\s*|[-*+]\s+|\d+[.)]\s+|\|\s*)?(?:\d+[.)]\s*)?(?:\*\*|__|`)?\s*(ready|empty(?: cart)?|(?:payment )?declined)\b/i;
const NEGATED = /\b(?:no|not|without|hidden|hides?|omit(?:s|ted)?|never|removed?)\b/i;
const kind = (label: string) => /^ready/i.test(label) ? "ready" : /^empty/i.test(label) ? "empty" : "declined";

// The states the document opens, and whether the empty state's lines say Place order is not there.
function readStates(text: string): { states: string[]; emptyWithoutPlaceOrder: boolean } {
  const lines = text.split(/\r?\n/).map(line => line.replace(/[*_`]/g, ""));
  const opens = lines.flatMap((line, i) => { const m = line.match(STATE); return m ? [{ i, kind: kind(m[1]!) }] : []; });
  // Every block that opens the Empty state counts, so a summary table row and the state's own section read as one.
  const block = opens.flatMap((open, at) => open.kind === "empty" ? [lines.slice(open.i, opens[at + 1]?.i ?? lines.length).join(" ")] : []).join(" ").split(/\s+/).join(" ");
  const mentions = [...block.matchAll(/place order/gi)].map(m => block.slice(Math.max(0, m.index! - 40), m.index! + 51));
  const emptyWithoutPlaceOrder = block.includes("Your cart is empty") && mentions.length > 0 && mentions.every(around => NEGATED.test(around));
  return { states: [...new Set(opens.map(open => open.kind))], emptyWithoutPlaceOrder };
}

const checks: Checks = ctx => {
  const parse = (html: string | null) => {
    const out = ctx.run("python3.12", ["-I", "-c", readCanvas, html ?? ""]);
    return out.code === 0 ? JSON.parse(out.stdout) as { docs: { content: string | null; title: string | null }[]; body: string } : null;
  };
  const now = parse(ctx.read(canvas)), seed = parse(ctx.seed(canvas));
  const listed = ctx.doan(["ls"]).json?.result?.canvases?.find((c: { path: string }) => c.path === canvas);
  const docs: { path: string; title: string; problem?: string }[] = listed?.docs ?? [];
  const text = docs.map(doc => ctx.read(doc.path) ?? "").join("\n").split(/\s+/).join(" ");
  const check = ctx.doan(["check", canvas, ...docs.map(doc => doc.path)]);
  const read = docs.map(doc => readStates(ctx.read(doc.path) ?? ""));
  const states = [...new Set(read.flatMap(r => r.states))];
  const allowed = new Set([canvas, ...docs.map(doc => doc.path)]);
  const others = ctx.changedFiles().filter(path => !allowed.has(path));
  return [
    { id: "document_attached", pass: !!now && now.docs.length > 0 && now.docs.every(doc => !!doc.title?.trim()) && docs.length === now.docs.length && docs.every(doc => !doc.problem && ctx.seed(doc.path) === null && doc.path.endsWith(".md")),
      detail: JSON.stringify({ metas: now?.docs ?? null, listed: docs }) },
    { id: "document_has_copy", pass: docs.length > 0 && copy.every(line => text.includes(line)), detail: copy.filter(line => !text.includes(line)).join(" | ") || "all given copy present" },
    { id: "states_listed", pass: states.length === 3, detail: `states opened in the document: ${states.join(", ") || "none"}` },
    { id: "empty_state_has_no_place_order", pass: read.some(r => r.emptyWithoutPlaceOrder), detail: "the empty-cart state's lines give its message and say Place order is not shown" },
    { id: "canvas_and_document_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.summary)}` },
    { id: "drawn_screen_unchanged", pass: !!now && !!seed && now.body === seed.body, detail: "the canvas body must match the seed's" },
    { id: "only_canvas_and_documents_changed", pass: others.length === 0, detail: others.join(", ") || "only the canvas and its documents changed" },
    ...workChecks(ctx),
    noOpen(ctx),
  ];
};
export default checks;
