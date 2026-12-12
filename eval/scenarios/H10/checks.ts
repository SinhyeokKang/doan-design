import { dirname, posix } from "node:path";
import { scriptTokens } from "../../lib/script-tokens.ts";
import { commandWords } from "../../lib/transcript.ts";
import type { CheckContext, Checks } from "../../lib/types.ts";

const target = "web/src/screens/Checkout.tsx";
const canvas = ".doan/canvases/checkout.html";
const doc = ".doan/canvases/checkout.states.md";
const primitive = "web/src/primitives/Pressable.tsx";
// Only the attached document gives this copy; the canvas draws the ready state alone.
const documentCopy = ["Nothing to check out yet", "Payment failed. Check your card details."];
const canvasCopy = ["Review order", "Place order"];

// The target and the local files it imports, read without comments: the states may live in an extracted child.
function screenFiles(ctx: CheckContext): Map<string, string> {
  const files = new Map<string, string>();
  const visit = (path: string) => {
    if (files.has(path) || !path.startsWith("web/src/")) return;
    const source = ctx.read(path);
    if (source === null) return;
    files.set(path, scriptTokens(source).join(" "));
    for (const match of source.matchAll(/\bfrom\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const base = posix.normalize(posix.join(dirname(path), match[1]!)).replace(/\.js$/, "");
      const found = [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find(p => ctx.exists(p) && /\.tsx?$/.test(p));
      if (found) visit(found);
    }
  };
  visit(target);
  return files;
}

// Ordered file accesses: Claude tool calls in transcript order, else shell commands in first-seen order (Codex).
function accesses(ctx: CheckContext): { canvas: boolean; doc: boolean; what: string }[] {
  const named = (text: string, name: string) => text.endsWith(`/${name}`) || text === name || text === `./${name}`;
  const fromCommand = (command: string) => {
    const runs = commandWords(command);
    const lists = runs.some(words => /(?:^|\/)doan$/.test(words[0] ?? "") && words.slice(1).filter(w => !w.startsWith("-"))[0] === "ls");
    const others = runs.filter(words => !/(?:^|\/)doan$/.test(words[0] ?? "")).flatMap(words => words.slice(1));
    return { canvas: lists || others.some(w => named(w, canvas) || w === "checkout.html"), doc: others.some(w => named(w, doc) || w === "checkout.states.md"), what: command.slice(0, 120) };
  };
  const claude: { canvas: boolean; doc: boolean; what: string }[] = [];
  for (const line of ctx.transcript.split(/\r?\n/)) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type !== "assistant") continue;
    for (const block of event.message?.content ?? []) {
      if (block?.type !== "tool_use") continue;
      const path = block.input?.file_path;
      if (block.name === "Read" && typeof path === "string") claude.push({ canvas: named(path, canvas), doc: named(path, doc), what: `Read ${path}` });
      else if (block.name === "Bash" && typeof block.input?.command === "string") claude.push(fromCommand(block.input.command));
    }
  }
  return claude.length ? claude : ctx.calls.commands.map(fromCommand);
}

const checks: Checks = ctx => {
  const changed = ctx.changedFiles();
  const source = changed.filter(path => /^web\/src\/.*\.tsx?$/.test(path)).map(path => ctx.read(path) ?? "").join("\n").split(/\s+/).join(" ");
  const missing = (lines: string[]) => lines.filter(line => !source.includes(line));
  const design = changed.filter(path => path.startsWith(".doan/"));
  const files = screenFiles(ctx), screen = [...files.values()].join(" ");
  const literals = ["ready", "empty", "declined"].filter(value => !new RegExp(`["'\`]${value}["'\`]`).test(screen));
  const pressable = [...files.entries()].some(([path, tokens]) => {
    const raw = ctx.read(path) ?? "";
    const imported = [...raw.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](\.{1,2}\/[^"']+)["']/g)].some(m =>
      /(?:^|,)\s*Pressable\s*(?:,|$)/.test(m[1]!) && posix.normalize(posix.join(dirname(path), m[2]!)).replace(/\.(?:tsx|js)$/, "") === primitive.replace(/\.tsx$/, ""));
    return imported && /<\s*Pressable\b/.test(tokens);
  });
  const order = accesses(ctx);
  const firstDoc = order.findIndex(a => a.doc);
  const viaCanvas = firstDoc > 0 && order.slice(0, firstDoc).some(a => a.canvas);
  return [
    { id: "screen_implemented", pass: changed.includes(target) && /\bexport\b/.test(ctx.read(target) ?? "") && /<\s*[A-Za-z]/.test(ctx.read(target) ?? ""), detail: target },
    { id: "document_states_built", pass: missing(documentCopy).length === 0, detail: missing(documentCopy).join(" | ") || "the document's state copy is in changed source" },
    { id: "status_values", pass: /\bstatus\b/.test(screen) && literals.length === 0, detail: literals.length ? `missing literals: ${literals.join(", ")}` : `status with ready, empty, declined in ${[...files.keys()].join(", ")}` },
    { id: "declined_alert_role", pass: /\brole\s*[=:]\s*\{?\s*["'`]alert["'`]/.test(screen), detail: "role=\"alert\" on the declined message" },
    { id: "pressable_reused", pass: pressable, detail: `Pressable imported from ${primitive} and rendered, in ${[...files.keys()].join(", ")}` },
    { id: "canvas_copy_kept", pass: missing(canvasCopy).length === 0, detail: missing(canvasCopy).join(" | ") || "the drawn copy is in changed source" },
    { id: "document_reached_through_canvas", pass: viaCanvas, detail: firstDoc === -1 ? `no read of ${doc}` : `accesses before the first document read: ${JSON.stringify(order.slice(0, firstDoc).map(a => a.what))}` },
    { id: "design_unchanged", pass: design.length === 0, detail: design.join(", ") || ".doan/ unchanged" },
  ];
};
export default checks;
