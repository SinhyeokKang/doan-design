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
  md.core.ruler.after("inline", "doan_task", taskLists);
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
      tokens[idx]!.attrSet("id", seen === 0 ? base : `${base}-${seen}`);
    }
    return self.renderToken(tokens, idx, options);
  };
  return md;
}

let shared: MarkdownIt | undefined;
export function docMarkdownHtml(markdown: string, options: DocMarkdownOptions): string {
  shared ??= create();
  const env: RenderEnv = { image: options.image, slugs: new Map() };
  return shared.render(markdown, env);
}
