import type { CheckContext } from "../../lib/types.ts";

interface Element { tag: string; attrs: Record<string, string>; text: string; parent: number; }
export interface Document { nodes: Element[]; css: string; }

// The fixtures are static HTML. HTMLParser handles entities, quote styles and nested labels.
export function inspect(ctx: CheckContext, html: string): Document {
  const result = ctx.run("python3.12", ["-I", "-c", String.raw`
import json, sys
from html.parser import HTMLParser
class Parser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.nodes=[]; self.stack=[]; self.css=[]; self.templates=0
    def handle_starttag(self, tag, attrs):
        if tag=='template': self.templates+=1; return
        if self.templates: return
        self.nodes.append(dict(tag=tag, attrs=dict(reversed(attrs)), text='', parent=self.stack[-1] if self.stack else -1))
        if tag not in ('area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'):
            self.stack.append(len(self.nodes)-1)
    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag!='template': self.handle_endtag(tag)
    def handle_endtag(self, tag):
        if tag=='template':
            if self.templates>0: self.templates-=1
            return
        if self.templates: return
        for i in range(len(self.stack)-1,-1,-1):
            if self.nodes[self.stack[i]]['tag']==tag:
                self.stack=self.stack[:i]; break
    def handle_data(self, data):
        if self.templates: return
        if self.stack and self.nodes[self.stack[-1]]['tag']=='style': self.css.append(data)
        for i in self.stack: self.nodes[i]['text']+=data
p=Parser(); p.feed(sys.argv[1]); print(json.dumps(dict(nodes=p.nodes,css='\n'.join(p.css))))
`, html]);
  if (result.code !== 0) throw new Error(`HTML inspection failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}
export const element = (doc: Document, id: string) => doc.nodes.find(n => n.attrs["data-doan-id"] === id);

function matches(node: Element, selector: string): boolean {
  let rest = selector.trim();
  const tag = rest.match(/^(\*|[a-zA-Z][\w-]*)/);
  if (tag) { if (tag[1] !== "*" && node.tag !== tag[1]!.toLowerCase()) return false; rest = rest.slice(tag[0].length); }
  rest = rest.replace(/\[([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\]/g, (_, key, a, b, c) => {
    const value = a ?? b ?? c;
    return key in node.attrs && (value === undefined || node.attrs[key] === value) ? "" : "!";
  });
  rest = rest.replace(/([.#])([\w-]+)/g, (_, kind, value) => (kind === "#" ? node.attrs.id === value : (node.attrs.class ?? "").split(/\s+/).includes(value)) ? "" : "!");
  return rest === "";
}

// Static declarations, not a browser cascade: simple selectors and inline styles only.
// Unsupported selectors are not treated as proof that a requested token was applied.
export function styles(doc: Document, node: Element | undefined): Record<string, string> {
  if (!node) return {};
  const out: Record<string, string> = {};
  const ranks: Record<string, number> = {};
  const apply = (body: string, rank: number) => {
    for (const declaration of body.split(";")) {
      const split = declaration.indexOf(":");
      if (split < 0) continue;
      const property = declaration.slice(0, split).trim().toLowerCase();
      const key = property === "background" ? "background-color" : property;
      const raw = declaration.slice(split + 1).trim();
      const priority = rank + (/!important\s*$/i.test(raw) ? 100000 : 0);
      if ((ranks[key] ?? -1) <= priority) { out[key] = raw.replace(/\s*!important\s*$/i, "").trim(); ranks[key] = priority; }
    }
  };
  for (const rule of doc.css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const selector of rule[1]!.split(",")) if (matches(node, selector)) {
      const rank = (selector.match(/#/g)?.length ?? 0) * 100 + (selector.match(/[.\[]/g)?.length ?? 0) * 10 + (/^\s*[a-z]/i.test(selector) ? 1 : 0);
      apply(rule[2]!, rank);
    }
  }
  apply(node.attrs.style ?? "", 1000);
  return out;
}
export const hasToken = (value: string | undefined, token: string) => new RegExp(`var\\(\\s*${token}\\s*[,)]`).test(value ?? "");

export function clean(ctx: CheckContext) {
  const result = ctx.doan(["check"]);
  return { id: "doan_check_clean", pass: result.code === 0 && result.json?.result?.summary?.errors === 0, detail: `exit ${result.code}; ${JSON.stringify(result.json?.result?.summary)}` };
}
