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
