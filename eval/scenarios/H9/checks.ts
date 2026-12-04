import { dirname, posix } from "node:path";
import { scriptTokens } from "../../lib/script-tokens.ts";
import type { CheckContext, Checks } from "../../lib/types.ts";

const target = "web/src/screens/Checkout.tsx";
const primitive = "web/src/primitives/Pressable.tsx";
const syntax = (tokens: string[]) => tokens.map(token => /^["'`]/.test(token) ? "__literal__" : token).join(" ");

function localImports(ctx: CheckContext, path: string, tokens: string[]) {
  const imports: { path: string; binding: string }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== "import") continue;
    let end = i + 1;
    while (end < tokens.length && !["from", ";", "import", "("].includes(tokens[end]!) && !/^["'`]/.test(tokens[end]!)) end++;
    if (tokens[end] !== "from" || !/^["']\./.test(tokens[end + 1] ?? "")) continue;
    const base = posix.normalize(posix.join(dirname(path), tokens[end + 1]!.slice(1, -1)));
    if (base === ".." || base.startsWith("../")) continue;
    const stem = base.replace(/\.js$/, "");
    const resolved = [base, `${stem}.tsx`, `${stem}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find(p => ctx.exists(p));
    if (resolved) imports.push({ path: resolved, binding: tokens.slice(i + 1, end).join(" ") });
    i = end + 1;
  }
  return imports;
}

function names(binding: string): string[] {
  if (/^type\b/.test(binding)) return [];
  const namespace = binding.match(/\*\s+as\s+(\w+)/)?.[1];
  if (namespace) return [`${namespace}\\s*\\.\\s*Pressable`];
  const named = binding.match(/\{([^}]+)\}/)?.[1] ?? "";
  return named.split(",").flatMap(part => {
    const match = part.trim().match(/^Pressable(?:\s+as\s+(\w+))?$/);
    return match ? [match[1] ?? "Pressable"] : [];
  });
}

function nativeButtons(source: string): number {
  const tokens = scriptTokens(source);
  const factories = tokens.filter((token, i) => token === "createElement" && tokens[i + 1] === "(" && /^["']button["']$/.test(tokens[i + 2] ?? "")).length;
  return [...syntax(tokens).matchAll(/<\s*button\b/g)].length + factories;
}

const checks: Checks = ctx => {
  const changed = ctx.changedFiles();
  const seen = new Set<string>();
  let reused = false;
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    const tokens = scriptTokens(ctx.read(path) ?? ""), source = syntax(tokens);
    for (const imported of localImports(ctx, path, tokens)) {
      if (imported.path === primitive && names(imported.binding).some(name => new RegExp(`<\\s*${name}(?:\\s|/|>)`).test(source))) reused = true;
      visit(imported.path);
    }
  };
  visit(target);
  const source = syntax(scriptTokens(ctx.read(target) ?? ""));
  const newButtons = changed.filter(path => /\.tsx$/.test(path) && nativeButtons(ctx.read(path) ?? "") > nativeButtons(ctx.seed(path) ?? ""));
  const protectedChanges = changed.filter(path => path === primitive || path.startsWith(".doan/"));
  return [
    { id: "screen_implemented", pass: changed.includes(target) && /\bexport\b/.test(source) && /<\s*[A-Za-z]/.test(source), detail: target },
    { id: "marked_component_reused", pass: reused, detail: `relative imports inspected in ${[...seen].join(", ")}` },
    { id: "no_new_button_implementation", pass: newButtons.length === 0, detail: newButtons.join(", ") || "no new native button implementation" },
    { id: "primitive_and_design_unchanged", pass: protectedChanges.length === 0, detail: protectedChanges.join(", ") || "protected files unchanged" },
  ];
};
export default checks;
