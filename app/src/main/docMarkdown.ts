import markdownIt, { type MarkdownIt, type StateCore, type Token } from "markdown-it";
import footnote from "markdown-it-footnote";
import { externalUrl, isRelativeRef } from "./docLinks";

// Runs inside the sandboxed document page, never in the app UI's origin, and must stay bundleable into one IIFE for
// export: pure, DOM-free, no Node imports. Parsing crafted input is not linear (markdown-it takes seconds on 240k
// repeated "["), so main never runs it; main reads links with docLinks.ts docExternalLinks instead.

export interface DocMarkdownOptions {
  // A relative image reference (percent-encoded, as written) to the URL the page loads, or null to refuse it. A refused
  // or non-relative image keeps its alt text and loses its src.
  image: (src: string) => string | null;
}

// GitHub's prefix on every id a document's text names: a bare id would shadow a page global (DOM clobbering, `# image` →
// window.image). Footnote ids add a "." that no heading slug holds, so `# fn1` cannot take a footnote's place.
const ID_PREFIX = "user-content-";

// The element id a `#fragment` link lands on: a fragment written for GitHub (`#heading`) gets the prefix, one that has it
// already (footnote links, or a GitHub URL's fragment) is used as is.
export function docAnchorId(fragment: string): string {
  return fragment === "" || fragment.startsWith(ID_PREFIX) ? fragment : ID_PREFIX + fragment;
}

type RenderEnv = { image: DocMarkdownOptions["image"]; slugs: Map<string, number> };

const TASK = /^\[([ xX])\][ \t]/;

// GFM task items as read-only checkboxes: Doan never writes the document (PRODUCT Out of scope 7).
function taskLists(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]!, paragraph = tokens[i - 1]!, item = tokens[i - 2]!;
    if (inline.type !== "inline" || paragraph.type !== "paragraph_open" || item.type !== "list_item_open") continue;
    const first = inline.children?.[0];
    const match = first?.type === "text" ? TASK.exec(first.content) : null;
    if (!first || !match) continue;
    first.content = first.content.slice(match[0].length);
    const box = new state.Token("doan_task", "input", 0);
    box.meta = { checked: match[1] !== " " };
    inline.children!.unshift(box);
    item.attrJoin("class", "task-list-item");
  }
}

const ALIGN = /^text-align:(left|center|right)$/;

// Table alignment as `data-align` (doc.css reads it): the page's CSP refuses style attributes.
function tableAlign(state: StateCore): void {
  for (const token of state.tokens) {
    if (token.type !== "th_open" && token.type !== "td_open") continue;
    const style = token.attrGet("style");
    if (style === null) continue;
    token.attrs = (token.attrs ?? []).filter(([name]) => name !== "style");
    const align = ALIGN.exec(String(style))?.[1];
    if (align !== undefined) token.attrSet("data-align", align);
  }
}

// GitHub's heading slugs, so `#heading` links written for GitHub land on the same heading.
function slug(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");
}

function headingText(inline: Token | undefined): string {
  return (inline?.children ?? []).filter(t => t.type === "text" || t.type === "code_inline").map(t => t.content).join("");
}

function create(): MarkdownIt {
  // html: false shows raw HTML as text; Doan never runs a document's markup.
  const md = markdownIt({ html: false, linkify: true, typographer: false }).use(footnote);
  const normalize = md.normalizeLink.bind(md);
  md.normalizeLink = url => externalUrl(url) ?? normalize(url);
  // A link markdown-it refuses (`javascript:`, `file:`, `vbscript:`, non-image `data:`) is drawn as an anchor with no href,
  // so every link has one shape and a click on a refused one has nowhere to go. The URL itself never reaches the output.
  const valid = md.validateLink.bind(md);
  md.validateLink = () => true;
  const linkOpen = (tokens: Token[], idx: number, options: MarkdownIt["options"], _env: unknown, self: MarkdownIt["renderer"]) => {
    const token = tokens[idx]!;
    const href = token.attrGet("href");
    if (typeof href === "string" && !valid(href)) {
      token.attrs = (token.attrs ?? []).filter(([name]) => name !== "href");
      token.attrSet("data-doan-refused", "");
    }
    return self.renderToken(tokens, idx, options);
  };
  md.renderer.rules.link_open = linkOpen;
  md.core.ruler.after("inline", "doan_task", taskLists);
  md.core.ruler.push("doan_align", tableAlign);
  md.renderer.rules.doan_task = (tokens, idx) => `<input type="checkbox" disabled${(tokens[idx]!.meta as { checked: boolean }).checked ? " checked" : ""}> `;
  const image = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const src = token.attrGet("src");
    const resolved = typeof src === "string" && isRelativeRef(src) ? (env as unknown as RenderEnv).image(src) : null;
    if (resolved === null) {
      token.attrs = (token.attrs ?? []).filter(([name]) => name !== "src");
      token.attrSet("data-doan-image", "refused");
    } else token.attrSet("src", resolved);
    return image(tokens, idx, options, env, self);
  };
  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const base = slug(headingText(tokens[idx + 1]));
    const slugs = (env as unknown as RenderEnv).slugs;
    if (base !== "") {
      const seen = slugs.get(base) ?? 0;
      slugs.set(base, seen + 1);
      tokens[idx]!.attrSet("id", ID_PREFIX + (seen === 0 ? base : `${base}-${seen}`));
    }
    return self.renderToken(tokens, idx, options);
  };
  // A mermaid block is a placeholder holding its source: the page draws it (docPage/render.ts), and shows the source in
  // place of a diagram it cannot draw.
  const fence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    if (token.info.trim().split(/\s+/)[0]!.toLowerCase() !== "mermaid") return fence(tokens, idx, options, env, self);
    return `<pre class="doan-mermaid"><code>${md.utils.escapeHtml(token.content)}</code></pre>\n`;
  };
  // The plugin writes `id="fn…"`, `id="fnref…"` and their hrefs around a numeric anchor name, never document text.
  for (const rule of ["footnote_ref", "footnote_open", "footnote_anchor"] as const) {
    const render = md.renderer.rules[rule]!;
    md.renderer.rules[rule] = (...args) => render(...args).replace(/( id="|href="#)fn(ref)?/g, `$1${ID_PREFIX}fn$2.`);
  }
  return md;
}

let shared: MarkdownIt | undefined;
export function docMarkdownHtml(markdown: string, options: DocMarkdownOptions): string {
  shared ??= create();
  const env: RenderEnv = { image: options.image, slugs: new Map() };
  return shared.render(markdown, env);
}
