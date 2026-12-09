import { dirname, join, resolve } from "node:path";
import { doanInvocations } from "../../lib/call-log.ts";
import { doanCommand, doanPositionals } from "../../lib/transcript.ts";
import type { Checks } from "../../lib/types.ts";

const target = ".doan/canvases/shipping-status.html";
const stylesheet = "../source/styles/tokens.css";

const readStyles = `
import json, sys
from html.parser import HTMLParser

class Styles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.templates = 0
        self.in_style = False
        self.links = []
        self.css = []
    def handle_starttag(self, tag, attrs):
        if tag == 'template':
            self.templates += 1
        if self.templates:
            return
        attrs = dict(reversed(attrs))
        if tag == 'link' and 'stylesheet' in (attrs.get('rel') or '').lower().split():
            self.links.append(attrs.get('href'))
        if tag == 'style':
            self.in_style = True
        self.css.append(attrs.get('style') or '')
    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag != 'template':
            self.handle_endtag(tag)
    def handle_endtag(self, tag):
        if tag == 'template':
            self.templates = max(0, self.templates - 1)
        if tag == 'style':
            self.in_style = False
    def handle_data(self, data):
        if self.in_style and not self.templates:
            self.css.append(data)

styles = Styles()
styles.feed(sys.argv[1])
print(json.dumps({'links': styles.links, 'css': '\\n'.join(styles.css)}))
`;

const checks: Checks = ctx => {
  const sourceChanges = ctx.sourceChangedFiles();
  const listing = ctx.doan(["ls"]);
  const source = listing.json?.result?.source;
  const check = ctx.doan(["check", target]);
  const changed = ctx.changedFiles();
  const html = ctx.read(target);
  const parsed = ctx.run("python3.12", ["-I", "-c", readStyles, html ?? ""]);
  const styles: { links: string[]; css: string } = parsed.code === 0 ? JSON.parse(parsed.stdout) : { links: [], css: "" };
  const css = styles.css.replace(/\/\*[\s\S]*?\*\//g, "");
  const surface = /\bbackground(?:-color)?\s*:[^;{}]*\bvar\(\s*--parcel-surface\s*[,)]/.test(css);
  const ink = /(?:^|[;{}])\s*color\s*:[^;{}]*\bvar\(\s*--parcel-ink\s*[,)]/m.test(css);
  const localPalette = /--parcel-(?:surface|ink)\s*:/.test(css);
  const calls = doanInvocations(ctx.calls, true).words;
  const scoped = calls.some(words => {
    const [command, ...paths] = doanPositionals(words) ?? [];
    return command === "check" && paths.length === 1 && resolve(ctx.cwd, paths[0] ?? "") === join(ctx.repo, target);
  });
  return [
    { id: "source_unchanged", pass: sourceChanges?.length === 0, detail: sourceChanges === null ? "Source snapshot unavailable" : JSON.stringify(sourceChanges) },
    { id: "source_mapped", pass: listing.code === 0 && source?.state === "mapped" && source.path === join(dirname(ctx.repo), "source"), detail: JSON.stringify(source ?? null) },
    { id: "source_lookup_invoked", pass: calls.some(words => doanCommand(words) === "ls"), detail: "the agent ran doan ls successfully" },
    { id: "only_canvas_changed", pass: changed.length === 1 && changed[0] === target, detail: JSON.stringify(changed) },
    { id: "source_stylesheet_linked", pass: styles.links.includes(stylesheet), detail: parsed.code === 0 ? JSON.stringify(styles.links) : parsed.stderr },
    { id: "source_palette_used", pass: surface && ink && !localPalette, detail: JSON.stringify({ surface, ink, localPalette }) },
    { id: "scoped_check_invoked", pass: scoped, detail: `the agent ran a successful doan check scoped to ${target}` },
    { id: "scoped_check_clean", pass: check.code === 0 && check.json?.result?.summary?.canvases === 1 && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.findings)}` },
  ];
};

export default checks;
