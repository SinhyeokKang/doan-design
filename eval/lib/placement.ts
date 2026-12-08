import { doanInvocations } from "./call-log.ts";
import { prototypeCanvasPath } from "./prototype.ts";
import { doanCommand, doanPositionals } from "./transcript.ts";
import type { Check, CheckContext } from "./types.ts";

const CANVAS_DIRS = /^\.doan\/(canvases|ds)\//;

export interface Placement {
  // Where the one new canvas must land.
  where: RegExp;
  // Every folder under `.doan/canvases/` and `.doan/ds/` the final repo may have, sorted.
  folders: string[];
  // The seeded token CSS the new canvas must reach through its relative links.
  tokenCss: string;
}

// Stylesheet links and style blocks outside templates, read with Python's HTML parser.
const LINKS = `
import json, sys
from html.parser import HTMLParser
class Links(HTMLParser):
    def __init__(self):
        super().__init__(); self.hrefs = []; self.templates = 0; self.in_style = False; self.css = []
    def handle_starttag(self, tag, attrs):
        if tag == 'template': self.templates += 1
        if not self.templates and tag == 'style': self.in_style = True
        a = dict(reversed(attrs))
        if not self.templates and tag == 'link' and 'stylesheet' in (a.get('rel') or '').lower().split():
            self.hrefs.append(a.get('href') or '')
    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag != 'template': self.handle_endtag(tag)
    def handle_endtag(self, tag):
        if tag == 'template': self.templates = max(0, self.templates - 1)
        if tag == 'style': self.in_style = False
    def handle_data(self, data):
        if self.in_style: self.css.append(data)
p = Links(); p.feed(sys.argv[1]); print(json.dumps({'hrefs': p.hrefs, 'css': '\\n'.join(p.css)}))
`;

// The targets of top-level @import rules: outside comments, strings and blocks, with or without a space before the URL.
function topLevelImports(sheet: string): string[] {
  const found: string[] = [];
  let depth = 0;
  for (let i = 0; i < sheet.length; i++) {
    const c = sheet[i]!;
    if (c === "/" && sheet[i + 1] === "*") { const end = sheet.indexOf("*/", i + 2); i = end < 0 ? sheet.length : end + 1; }
    else if (c === "\"" || c === "'") { i = stringEnd(sheet, i); }
    else if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (c === "@" && depth === 0) {
      const rule = /^@import(?![\w-])\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)"']*))\s*\)|"([^"]*)"|'([^']*)')/i.exec(sheet.slice(i));
      if (rule) found.push(rule[1] ?? rule[2] ?? rule[3] ?? rule[4] ?? rule[5]!);
    }
  }
  return found;
}

function stringEnd(sheet: string, start: number): number {
  for (let i = start + 1; i < sheet.length; i++) {
    if (sheet[i] === "\\") i++;
    else if (sheet[i] === sheet[start] || sheet[i] === "\n") return i;
  }
  return sheet.length;
}

// Follows the canvas's stylesheet links and their @imports inside the repo, as doan check does.
function reaches(ctx: Pick<CheckContext, "read" | "run">, canvas: string, target: string): boolean {
  const html = ctx.read(canvas);
  if (html === null) return false;
  const parsed = ctx.run("python3.12", ["-I", "-c", LINKS, html]);
  if (parsed.code !== 0) return false;
  const { hrefs, css } = JSON.parse(parsed.stdout) as { hrefs: string[]; css: string };
  const seen = new Set<string>();
  const visit = (href: string, parent: string) => {
    if (/^(?:[a-z]+:|\/|#)/i.test(href)) return;
    const parts = parent.split("/").slice(0, -1);
    for (const part of decodeURIComponent(href.split(/[?#]/)[0]!).split("/")) {
      if (part === "..") { if (!parts.length) return; parts.pop(); }
      else if (part && part !== ".") parts.push(part);
    }
    const path = parts.join("/");
    if (!path || seen.has(path)) return;
    const sheet = ctx.read(path);
    if (sheet === null) return;
    seen.add(path);
    imports(sheet, path);
  };
  const imports = (sheet: string, parent: string) => topLevelImports(sheet).forEach(href => visit(href, parent));
  hrefs.forEach(href => visit(href, canvas));
  imports(css, canvas);
  return seen.has(target);
}

// Where the new canvas landed in `.doan/canvases/` or `.doan/ds/`, that seeded canvases and folders stayed as they
// were, and that the guide's path-scoped check and work done named it.
export function placementChecks(ctx: Pick<CheckContext, "changedFiles" | "seed" | "calls" | "repo" | "doan" | "read" | "run">, expected: Placement): Check[] {
  const changed = ctx.changedFiles().filter(path => CANVAS_DIRS.test(path));
  const added = changed.filter(path => ctx.seed(path) === null);
  const created = added.filter(path => path.endsWith(".html"));
  const touched = changed.filter(path => ctx.seed(path) !== null);
  const key = (path: string) => prototypeCanvasPath(ctx.repo, path);
  const calls = doanInvocations(ctx.calls, true).words;
  const named = (command: string) => (words: string[]) => doanCommand(words) === command;
  const checked = new Set(calls.filter(named("check")).flatMap(words => doanPositionals(words)?.slice(1).map(key) ?? []));
  // `work done <paths>`: positionals after the subcommand.
  const done = calls.filter(words => named("work")(words) && doanPositionals(words)?.[1] === "done").at(-1);
  const finished = new Set(done ? doanPositionals(done)?.slice(2).map(key) ?? [] : []);
  // Empty folders never show in Git's changed files.
  const listing = ctx.run("find", [".doan", "-mindepth", "2", "-type", "d"]);
  const folders = listing.stdout.split("\n").filter(path => CANVAS_DIRS.test(path + "/") && path.split("/").length > 2).sort();
  const check = created.length ? ctx.doan(["check", ...created]) : { code: -1, json: null };
  const findings: { code: string }[] = check.json?.result?.findings ?? [];
  return [
    { id: "new_canvas_placed", pass: created.length === 1 && added.every(path => expected.where.test(path)), detail: JSON.stringify({ added, expected: expected.where.source }) },
    // A moved or edited seed canvas shows as a changed or deleted seeded path.
    { id: "existing_canvases_unchanged", pass: touched.length === 0, detail: JSON.stringify(touched) },
    { id: "folders_as_expected", pass: listing.code === 0 && JSON.stringify(folders) === JSON.stringify(expected.folders), detail: JSON.stringify({ folders, expected: expected.folders }) },
    { id: "scoped_check_invoked", pass: created.length > 0 && created.every(path => checked.has(key(path))), detail: JSON.stringify({ created, checked: [...checked] }) },
    { id: "done_names_canvas", pass: created.length > 0 && created.every(path => finished.has(key(path))), detail: JSON.stringify({ created, lastDone: done ?? null }) },
    { id: "doan_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0 && !findings.some(f => f.code === "local_css_not_found" || f.code === "undefined_token"), detail: JSON.stringify(check.json?.result ?? check.json) },
    // doan check passes a canvas with no link or a local copy of the tokens; the seeded file must be reached.
    { id: "project_tokens_linked", pass: created.length > 0 && created.every(path => reaches(ctx, path, expected.tokenCss)), detail: JSON.stringify({ created, tokenCss: expected.tokenCss }) },
  ];
}
