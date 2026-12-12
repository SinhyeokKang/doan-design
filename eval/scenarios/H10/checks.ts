import type { Checks } from "../../lib/types.ts";

const target = "web/src/screens/Checkout.tsx";
// Only the attached document gives this copy; the canvas draws the ready state alone.
const documentCopy = ["Nothing to check out yet", "Payment failed. Check your card details."];
const canvasCopy = ["Review order", "Place order"];

const checks: Checks = ctx => {
  const changed = ctx.changedFiles();
  const source = changed.filter(path => /^web\/src\/.*\.tsx?$/.test(path)).map(path => ctx.read(path) ?? "").join("\n").split(/\s+/).join(" ");
  const missing = (lines: string[]) => lines.filter(line => !source.includes(line));
  const design = changed.filter(path => path.startsWith(".doan/"));
  return [
    { id: "screen_implemented", pass: changed.includes(target) && /\bexport\b/.test(ctx.read(target) ?? "") && /<\s*[A-Za-z]/.test(ctx.read(target) ?? ""), detail: target },
    { id: "document_states_built", pass: missing(documentCopy).length === 0, detail: missing(documentCopy).join(" | ") || "the document's state copy is in changed source" },
    { id: "canvas_copy_kept", pass: missing(canvasCopy).length === 0, detail: missing(canvasCopy).join(" | ") || "the drawn copy is in changed source" },
    { id: "design_unchanged", pass: design.length === 0, detail: design.join(", ") || ".doan/ unchanged" },
  ];
};
export default checks;
