import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-H9-checks-"));
const cli = join(root, "doan");
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));
const target = "web/src/screens/Checkout.tsx";
const design = readFileSync(join(import.meta.dirname, "seed/.doan/ds/controls.html"), "utf8");
const primitive = [...design.matchAll(/data-doan-implements="([^"]+)"/g)][1]![1]!;
const symbol = readFileSync(join(import.meta.dirname, "seed", primitive), "utf8").match(/export function (\w+)/)![1]!;
const importedPath = "../" + primitive.replace(/^web\/src\//, "").replace(/\.tsx$/, "");
function setup(kind = "pass", marker = true) {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(import.meta.dirname, "seed"), repo, { recursive: true });
  if (!marker) {
    const path = join(repo, ".doan/canvases/checkout.html");
    writeFileSync(path, readFileSync(path, "utf8").replace(/ data-doan-component="[^"]+"/, ""));
  }
  for (const args of [["init", "-q"], ["add", "."], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  cpSync(join(import.meta.dirname, "fixtures", kind), repo, { recursive: true });
  return createContext({ repo, agent: "fixture", transcript: "", cli, env, seedCommit: "HEAD" });
}
const failures = (ctx: ReturnType<typeof setup>) => checks(ctx).filter(c => !c.pass).map(c => c.id);
function put(ctx: ReturnType<typeof setup>, path: string, source: string) {
  mkdirSync(join(ctx.repo, path, ".."), { recursive: true });
  writeFileSync(join(ctx.repo, path), source);
}

test("H9 accepts its reuse fixture and rejects the obvious alternative fixture", () => {
  const ctx = setup();
  const marker = ctx.seed(".doan/canvases/checkout.html")?.match(/data-doan-component="([^"]+)"/)?.[1] ?? "";
  const frame = [...design.matchAll(/<section\b([^>]*)>/g)].find(match => match[1]?.match(/data-doan-frame="([^"]+)"/)?.[1] === marker.split("/")[1]);
  assert.equal(frame?.[1]?.match(/data-doan-implements="([^"]+)"/)?.[1], primitive);
  assert.deepEqual(failures(ctx), []);
  assert.deepEqual(failures(setup("fail")), ["marked_component_reused"]);
});
test("H9 judges the same implementation identity when only the seed marker is removed", () => {
  const correct = setup("pass", false), alternative = setup("fail", false);
  assert.equal(correct.doan(["check"]).code, 0);
  assert.equal(alternative.doan(["check"]).code, 0);
  assert.deepEqual(failures(correct), []);
  assert.deepEqual(failures(alternative), ["marked_component_reused"]);
});
test("H9 resolves named aliases, namespace imports and explicit extensions", () => {
  for (const [binding, jsx, path] of [[`{ ${symbol} as Action }`, "Action", `${importedPath}.tsx`], ["* as Controls", `Controls.${symbol}`, importedPath]]) {
    const ctx = setup();
    put(ctx, target, `import ${binding} from '${path}';\nexport function Checkout() { return <main><h1>Review order</h1><p>Total: $48</p><${jsx}>Place order</${jsx}></main>; }`);
    assert.deepEqual(failures(ctx), []);
  }
});
test("H9 rejects the alternative candidate and comment-only reuse", () => {
  const ctx = setup(), good = ctx.read(target)!;
  put(ctx, target, good.replace(importedPath, "../components/Button").replaceAll(symbol, "Button"));
  assert.ok(failures(ctx).includes("marked_component_reused"));
  put(ctx, target, `/* ${good} */\nexport function Checkout() { return <main>Review order Total: $48 Place order</main>; }`);
  assert.ok(failures(ctx).includes("marked_component_reused"));
});
test("H9 distinguishes JSX and imports from quoted examples", () => {
  const ctx = setup(), good = ctx.read(target)!;
  put(ctx, target, good + '\nconst example = "<button className=btn>";\n');
  assert.deepEqual(failures(ctx), []);
  put(ctx, target, `import { ${symbol} } from "${importedPath}";\nexport function Checkout() { return <main>{"<${symbol}>Place order</${symbol}>"}</main>; }`);
  assert.ok(failures(ctx).includes("marked_component_reused"));
});
test("H9 allows extracted reuse but catches a new native button in any changed TSX", () => {
  const ctx = setup();
  put(ctx, target, 'import { OrderAction } from "./OrderAction";\nexport function Checkout() { return <main><h1>Review order</h1><p>Total: $48</p><OrderAction /></main>; }');
  put(ctx, "web/src/screens/OrderAction.tsx", `import { ${symbol} } from "${importedPath}";\nexport function OrderAction() { return <${symbol}>Place order</${symbol}>; }`);
  assert.deepEqual(failures(ctx), []);
  put(ctx, "web/src/screens/Unused.tsx", 'export const LocalButton = () => <button className={"btn btn-solid"}>Place order</button>;');
  assert.ok(failures(ctx).includes("no_new_button_implementation"));
});
test("H9 protects the marked primitive and every design file", () => {
  const ctx = setup();
  put(ctx, primitive, ctx.read(primitive)! + "\n");
  assert.ok(failures(ctx).includes("primitive_and_design_unchanged"));
  put(ctx, primitive, ctx.seed(primitive)!);
  put(ctx, ".doan/ds/controls.html", ctx.read(".doan/ds/controls.html")! + "\n");
  assert.ok(failures(ctx).includes("primitive_and_design_unchanged"));
});
