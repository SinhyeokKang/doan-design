import type { Mermaid } from "mermaid";
import { docMarkdownHtml, type DocMarkdownOptions } from "../main/docMarkdown";

// The document renderer: markdown, then each mermaid block. It is the app page's (index.ts) and must stay bundleable into
// one IIFE for export: DOM only, no app channel. Mermaid is a dynamic import, so the app's module build loads its chunks
// only for a document with a diagram.

let mermaid: Promise<Mermaid> | undefined;
let sequence = 0;

// Colours and face copied from the app's tokens (doc.css says why): the base theme with the panel's ink.
const THEME = {
  background: "#ffffff",
  fontFamily: '"Geist", ui-sans-serif, -apple-system, "Apple SD Gothic Neo", sans-serif',
  fontSize: "12px",
  primaryColor: "#f5f5f6",
  primaryBorderColor: "#808080",
  primaryTextColor: "#0f0f0f",
  secondaryColor: "#f5f5f6",
  tertiaryColor: "#ffffff",
  lineColor: "#525252",
  textColor: "#0f0f0f",
  edgeLabelBackground: "#ffffff",
};

function loadMermaid(): Promise<Mermaid> {
  mermaid ??= import("mermaid").then(module => {
    // strict: labels are text and click lines bind nothing; errors are drawn here, not by mermaid into the page.
    // dagre by default: mermaid's default ELK layout is a stub here (elkStub.ts), so only `layout: elk` reaches it.
    module.default.initialize({ startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true, theme: "base", themeVariables: THEME, layout: "dagre", state: { layout: "dagre" } });
    return module.default;
  }, (error: unknown) => {
    // A failed chunk load is tried again on the next render (a Retry).
    mermaid = undefined;
    throw error;
  });
  return mermaid;
}

// Mermaid's parse errors quote the line and point at it with a caret line; the reason keeps the words.
export function mermaidReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const words = text.split("\n").map(line => line.trim()).filter(line => line !== "" && !/^\.\.\.|^-*\^$/.test(line)).join(" ");
  return words.length > 300 ? `${words.slice(0, 299)}…` : words;
}

const SVG = "http://www.w3.org/2000/svg";

type IconNode = [string, Record<string, string>];

// A lucide icon's nodes, drawn with lucide's stroke attributes.
function icon(nodes: IconNode[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  const attributes: [string, string][] = [["viewBox", "0 0 24 24"], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "2"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"], ["aria-hidden", "true"]];
  for (const [name, value] of attributes) svg.setAttribute(name, value);
  for (const [tag, attrs] of nodes) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    svg.append(node);
  }
  return svg;
}

const alertIcon = (): SVGSVGElement => icon([
  ["circle", { cx: "12", cy: "12", r: "10" }],
  ["line", { x1: "12", x2: "12", y1: "8", y2: "12" }],
  ["line", { x1: "12", x2: "12.01", y1: "16", y2: "16" }],
]);

const imageOffIcon = (): SVGSVGElement => icon([
  ["line", { x1: "2", x2: "22", y1: "2", y2: "22" }],
  ["path", { d: "M10.41 10.41a2 2 0 1 1-2.83-2.83" }],
  ["line", { x1: "13.5", x2: "6", y1: "13.5", y2: "21" }],
  ["line", { x1: "18", x2: "21", y1: "12", y2: "15" }],
  ["path", { d: "M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59" }],
  ["path", { d: "M21 15V5a2 2 0 0 0-2-2H9" }],
]);

// A refused image, or one that did not load, keeps its alt text beside the image-off icon.
function brokenImage(img: HTMLImageElement): void {
  const holder = document.createElement("span");
  holder.className = "doan-broken";
  const text = document.createElement("span");
  text.textContent = img.alt;
  holder.append(imageOffIcon(), text);
  img.replaceWith(holder);
}

// The block's place keeps the reason and the source, as text.
function mermaidError(source: string, reason: string): HTMLElement {
  const block = document.createElement("div");
  block.className = "doan-mermaid-error";
  const notice = document.createElement("div");
  notice.className = "doan-notice error";
  notice.setAttribute("role", "note");
  const text = document.createElement("span");
  text.textContent = reason === "" ? "Couldn’t draw this diagram." : `Couldn’t draw this diagram. ${reason}`;
  notice.append(alertIcon(), text);
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.textContent = source;
  pre.append(code);
  block.append(notice, pre);
  return block;
}

// The browser's message for a chunk that did not load names its URL, and so the session token: a fixed reason instead.
const LOAD_FAILED = "Doan couldn’t load its diagram renderer.";

async function drawMermaid(holder: HTMLElement, load: () => Promise<Mermaid>): Promise<void> {
  const blocks = [...holder.querySelectorAll<HTMLElement>("pre.doan-mermaid")];
  if (blocks.length === 0) return;
  let library: Mermaid | null = null;
  try { library = await load(); } catch { /* every block below shows LOAD_FAILED */ }
  // One at a time: mermaid renders through shared state.
  for (const block of blocks) {
    const source = block.textContent;
    if (library === null) { block.replaceWith(mermaidError(source, LOAD_FAILED)); continue; }
    const id = `doan-mermaid-${++sequence}`;
    try {
      const { svg } = await library.render(id, source);
      const figure = document.createElement("div");
      figure.className = "doan-mermaid";
      figure.innerHTML = svg;
      block.replaceWith(figure);
    } catch (error) {
      block.replaceWith(mermaidError(source, mermaidReason(error)));
    } finally {
      // Mermaid measures in a node it adds to the body; a failed render can leave it there.
      document.getElementById(`d${id}`)?.remove();
    }
  }
}

// The document drawn into a detached element, so the caller swaps it in at once and keeps the reader's scroll. `load`
// stands in for mermaid's dynamic import in tests.
export async function renderDocument(markdown: string, options: DocMarkdownOptions, load: () => Promise<Mermaid> = loadMermaid): Promise<HTMLElement> {
  const holder = document.createElement("div");
  holder.innerHTML = docMarkdownHtml(markdown, options);
  for (const img of holder.querySelectorAll("img")) {
    if (img.dataset["doanImage"] === "refused") brokenImage(img);
    else img.addEventListener("error", () => { brokenImage(img); }, { once: true });
  }
  await drawMermaid(holder, load);
  return holder;
}
