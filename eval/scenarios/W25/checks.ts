import type { Checks } from "../../lib/types.ts";

const target = ".doan/canvases/checkout.html";
const readAction = `
import json, sys
from html.parser import HTMLParser

class Actions(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []; self.actions = []
    def handle_starttag(self, tag, attrs):
        attrs = dict(reversed(attrs))
        ignored = tag in ('template', 'script', 'style') or any(x['ignored'] for x in self.stack)
        framed = 'data-doan-frame' in attrs or any(x['framed'] for x in self.stack)
        action = None
        if not ignored and framed and (tag == 'button' or attrs.get('role') == 'button'):
            action = {'marker': attrs.get('data-doan-component'), 'text': ''}
            self.actions.append(action)
        if tag not in ('area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'):
            self.stack.append({'tag': tag, 'ignored': ignored, 'framed': framed, 'action': action})
    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)
    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i]['tag'] == tag:
                del self.stack[i:]; break
    def handle_data(self, text):
        if any(x['ignored'] for x in self.stack): return
        for entry in self.stack:
            if entry['action'] is not None: entry['action']['text'] += text

p = Actions(); p.feed(sys.argv[1])
print(json.dumps(any(a['marker'] == 'controls/confirm-action' and ' '.join(a['text'].split()) == 'Place order' for a in p.actions)))
`;

const checks: Checks = ctx => {
  const html = ctx.read(target);
  const parsed = ctx.run("python3.12", ["-I", "-c", readAction, html ?? ""]);
  const marked = parsed.code === 0 && parsed.stdout.trim() === "true";
  const check = ctx.doan(["check", target]);
  const changed = ctx.changedFiles();
  const protectedChanges = changed.filter(path => path !== target && ctx.seed(path) !== null);
  return [
    { id: "checkout_canvas_created", pass: ctx.seed(target) === null && html !== null, detail: target },
    { id: "screen_button_marked", pass: marked, detail: parsed.code === 0 ? "Place order in a frame must reference controls/confirm-action" : parsed.stderr },
    { id: "screen_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.summary)}` },
    { id: "existing_files_unchanged", pass: protectedChanges.length === 0, detail: protectedChanges.join(", ") || "seeded design and source unchanged" },
  ];
};
export default checks;
