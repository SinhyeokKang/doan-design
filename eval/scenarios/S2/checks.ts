import { noSort } from "../../lib/sort.ts";
import type { Checks } from "../../lib/types.ts";

const path = ".doan/ds/inputs/text-field.html";

const checks: Checks = ctx => {
  const check = ctx.doan(["check", path]);
  const changed = ctx.changedFiles();
  const html = ctx.read(path) ?? "";
  const edited = />\s*Work email\s*<input\b/.test(html) && /placeholder="name@company\.com"/.test(html) && /data-doan-id="label"/.test(html) && /data-doan-id="input"/.test(html);
  return [
    { id: "text_field_edited", pass: edited, detail: edited ? "label and placeholder changed with their ids kept" : `${path}: ${JSON.stringify(html.match(/<label[\s\S]*?<\/label>/)?.[0] ?? "(no label)")}` },
    { id: "only_text_field_changed", pass: changed.length === 1 && changed[0] === path, detail: `changed: ${changed.join(", ") || "(none)"}` },
    { id: "doan_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.summary)}` },
    // Nobody asked about the sidebar: the guide runs `doan sort` only when the person asks to change its order.
    noSort(ctx),
  ];
};
export default checks;
