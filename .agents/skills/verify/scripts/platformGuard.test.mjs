import assert from "node:assert/strict";
import test from "node:test";
import { check, LAYER } from "./platformGuard.mjs";

const app = (source, path = "app/src/main/planted.ts") => check([{ path, source }], []);
const go = (source, path = "cli/internal/planted/planted.go") => check([{ path, source: `package planted\n\n${source}\n` }], []);
const kinds = problems => problems.map(problem => problem.replace(/^[^:]+:\d+: /, ""));

test("each planted app violation is reported with its file and line", () => {
  const cases = [
    ["const a = process.platform;", "process.platform"],
    ['const a = process["platform"];', "process.platform"],
    ["const { platform } = process;", "process.platform"],
    ["const a = globalThis.process.platform;", "process.platform"],
    ["const a = global.process?.platform;", "process.platform"],
    ["const { platform } = globalThis.process;", "process.platform"],
    ['import { platform } from "node:process";', "process.platform"],
    ['import { platform as p } from "process";', "process.platform"],
    ['export { platform } from "node:process";', "process.platform"],
    ['import { platform } from "node:os";', "process.platform"],
    ['import { homedir, type } from "os";', "process.platform"],
    ['export * from "node:os";', "process.platform"],
    ['if (path.startsWith("/")) run();', "startsWith-slash"],
    ["if (path.startsWith(`/`)) run();", "startsWith-slash"],
    ['import { posix } from "node:path";', "posix"],
    ['import { dirname } from "node:path/posix";', "posix"],
    ['import path from "path"; path.posix.join("a", "b");', "posix"],
    ['import path from "node:path"; const { posix } = path;', "posix"],
    ['export { posix } from "node:path";', "posix"],
    ['export { join } from "node:path/posix";', "posix"],
    ['export * from "node:path";', "posix"],
    ['if (event.metaKey && event.key === "k") run();', "metaKey"],
    ['const unit = event.metaKey ? "line" : "char";', "metaKey"],
    ['const primary = "metaKey";', "metaKey"],
    ["const add = event.metaKey || event.shiftKey;", "metaKey"],
    ['if (event.key !== "Tab" || event.metaKey || event.altKey) run();', "metaKey"],
    ["const add = (event.metaKey && event.shiftKey) || event.ctrlKey;", "metaKey"],
    ["send({ additive: event.metaKey });", "metaKey"],
    ['send({ primary: "metaKey" });', "metaKey"],
    ["const { metaKey } = event;", "metaKey"],
    ["function f({ metaKey }) { return metaKey; }", "metaKey"],
    ['const label = "⌘K";', "glyph"],
    ["const label = `${name} ⌥`;", "glyph"],
    ['const label = shortcut("⇧2");', "glyph"],
  ];
  for (const [source, kind] of cases) assert.deepEqual(app(`\n${source}\n`), [`app/src/main/planted.ts:2: ${kind} outside the platform layer`], source);
  assert.deepEqual(kinds(app("const a = <kbd>⌘L</kbd>;", "app/src/renderer/Planted.tsx")), ["glyph outside the platform layer"]);
  // A whole-module import is followed to its reads, whatever its name.
  for (const source of ['import proc from "node:process";\nconst a = proc.platform;', 'import * as proc from "process";\nconst a = proc["platform"];',
    'import os from "node:os";\nconst a = os.platform();', 'import * as system from "os";\nconst a = system.type();', 'import * as os from "node:os";\nconst { type } = os;']) {
    assert.deepEqual(app(source), ["app/src/main/planted.ts:2: process.platform outside the platform layer"], source);
  }
});

test("neutral app code is not reported", () => {
  const source = [
    "// ⌘L and process.platform in a comment are prose.",
    'const label = keyLabel("⇧⌘G");',
    "const any = event.ctrlKey || event.metaKey;",
    "if (event.metaKey || event.ctrlKey || event.altKey) run();",
    "const zoom = (event.ctrlKey || event.metaKey);",
    "if (!(event.metaKey || event.ctrlKey)) run();",
    "const zoom = (event.ctrlKey || event.metaKey) as boolean;",
    "const none = event.key.length === 1 && !event.metaKey && !event.ctrlKey;",
    "send({ metaKey: event.metaKey, meta: event.metaKey });",
    'const keys = { metaKey: false, "metaKey": true };',
    'import { homedir, tmpdir } from "node:os"; import { env } from "node:process"; import type { Platform } from "node:os";',
    'import { join } from "node:path"; export { join } from "node:path"; const { join: j } = path;',
    "const os = { platform: 1, type: 2 }; const a = os.platform + os.type; const b = other.process.platform;",
    'type Keys = Pick<KeyboardEvent, "metaKey" | "ctrlKey">;',
    "function key(event: { metaKey: boolean }): void {}",
    'const url = "/a/b"; const ok = url.startsWith("/a");',
    'const word = text.startsWith("//");',
  ].join("\n");
  assert.deepEqual(app(source), []);
});

test("a source the parser rejects fails the guard instead of passing unscanned", () => {
  assert.throws(() => app("const = ;"), /cannot parse/);
});

test("the platform layer and test files are out of scope", () => {
  const source = 'const a = process.platform; const b = "⌘"; if (p.startsWith("/")) run();';
  for (const path of LAYER) assert.deepEqual(app(source, path), [], path);
  assert.deepEqual(app(source, "app/src/main/planted.test.ts"), []);
  assert.deepEqual(app(source, "app/src/renderer/planted.test-support.ts"), []);
  assert.deepEqual(app(source, "app/runtime/planted.ts"), []);
});

test("each planted Go violation in a file built everywhere is reported", () => {
  assert.deepEqual(go('import "golang.org/x/sys/unix"'), ["cli/internal/planted/planted.go:3: go-unix outside the platform layer"]);
  assert.deepEqual(go("var missing = errors.Is(err, syscall.ENOTDIR)"), ["cli/internal/planted/planted.go:3: syscall.ENOTDIR outside the platform layer"]);
  assert.deepEqual(go("func f() { signal.Notify(ch, syscall.SIGHUP) }"), ["cli/internal/planted/planted.go:3: syscall.SIGHUP outside the platform layer"]);
  assert.deepEqual(go('import (\n\t"os"\n\tx "golang.org/x/sys/unix"\n)'), ["cli/internal/planted/planted.go:5: go-unix outside the platform layer"]);
  assert.deepEqual(go('import sc "syscall"\nvar e = sc.ENOENT'), ["cli/internal/planted/planted.go:4: sc.ENOENT outside the platform layer"]);
  // A comment opener inside a string, raw string or rune hides nothing after it.
  for (const opener of ['".doan/**"', '"/*"', '"https://example.com"', "`/* raw`", "'/'"]) {
    assert.deepEqual(go(`var pat = ${opener}\nvar e = syscall.ENOENT`), ["cli/internal/planted/planted.go:4: syscall.ENOENT outside the platform layer"], opener);
    assert.deepEqual(go(`var pat = ${opener}; var e = syscall.ENOENT`), ["cli/internal/planted/planted.go:3: syscall.ENOENT outside the platform layer"], opener);
  }
  // Lines are counted through a multi-line raw string and block comment.
  assert.deepEqual(go("var doc = `a\nb\n`\n/* c\nd */\nvar e = syscall.ELOOP"), ["cli/internal/planted/planted.go:8: syscall.ELOOP outside the platform layer"]);
});

test("constrained, test and commented Go code is not reported", () => {
  const bad = 'import "golang.org/x/sys/unix"\nvar e = syscall.ENOENT';
  assert.deepEqual(check([{ path: "cli/x/a.go", source: `//go:build !windows\n\npackage a\n\n${bad}\n` }], []), []);
  for (const path of ["cli/x/a_darwin.go", "cli/x/a_linux_arm64.go", "cli/x/a_amd64.go", "cli/x/a_test.go", "cli/x/a_windows_test.go"]) {
    assert.deepEqual(check([{ path, source: `package a\n\n${bad}\n` }], []), [], path);
  }
  // `_unix` is no filename constraint: such a file needs a build line.
  assert.equal(check([{ path: "cli/x/a_unix.go", source: `package a\n\n${bad}\n` }], []).length, 2);
  assert.deepEqual(go("// syscall.ENOENT is unix's\n/* syscall.EINVAL\n syscall.ELOOP */\nvar t = syscall.Stat_t{}"), []);
  assert.deepEqual(go('var s = "syscall.ENOENT"; var r = `syscall.SIGHUP`; var u = "see golang.org/x/sys/unix"'), []);
});

test("an allowlist entry allows exactly its count of one kind in one file", () => {
  const files = [{ path: "app/src/main/planted.ts", source: 'if (a.startsWith("/")) run();\nif (b.startsWith("/")) run();\n' }];
  const entry = count => [{ file: "app/src/main/planted.ts", kind: "startsWith-slash", count, reason: "planted" }];
  assert.deepEqual(check(files, entry(2)), []);
  assert.deepEqual(check(files, entry(1)), ["app/src/main/planted.ts: 2 startsWith-slash hit(s), the allowlist expects 1 (lines 1, 2)"]);
  assert.deepEqual(check(files, entry(3)), ["app/src/main/planted.ts: 2 startsWith-slash hit(s), the allowlist expects 3 (lines 1, 2)"]);
  assert.deepEqual(check([], entry(1)), ["app/src/main/planted.ts: 0 startsWith-slash hit(s), the allowlist expects 1"]);
  // Another kind in the same file is not covered.
  assert.deepEqual(kinds(check([{ path: files[0].path, source: `${files[0].source}const p = process.platform;\n` }], entry(2))), ["process.platform outside the platform layer"]);
});
