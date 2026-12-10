// Fails when platform-specific code leaks out of the platform layer (ARCHITECTURE §7). App code is parsed with the
// oxc parser vite exports; Go files are read line by line.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

// The platform layer: every kind is allowed here.
export const LAYER = new Set([
  "app/src/main/platform.ts",
  "app/src/platform/labels.ts",
  "app/src/main/windowsPath.ts",
]);

// Each entry allows exactly `count` hits of one kind in one file; a different count fails, so the list stays exact.
export const ALLOWLIST = [
  // process.platform
  { file: "app/src/preload/index.ts", kind: "process.platform", count: 1, reason: "the preload hands the platform to the main window's renderer (windowPlatform)" },
  { file: "app/src/preload/prototype.ts", kind: "process.platform", count: 1, reason: "the preload hands the platform to the prototype window's renderer (windowPlatform)" },
  { file: "app/src/main/mcpConnectors/pty.ts", kind: "process.platform", count: 1, reason: "node-pty's prebuilds folder is named by Node's platform-arch; a path, not a branch" },
  { file: "app/src/main/seenRecords.ts", kind: "process.platform", count: 1, reason: "macOS's O_NOFOLLOW_ANY has no Node constant; PLATFORM would read Linux as darwin and pass the darwin value there" },
  // startsWith("/")
  { file: "app/src/renderer/skillWords.ts", kind: "startsWith-slash", count: 1, reason: "a slash command word, not a path" },
  { file: "app/src/renderer/homeComposer.ts", kind: "startsWith-slash", count: 1, reason: "a slash command in the composer, not a path" },
  { file: "app/src/main/conversation/providerCommands.ts", kind: "startsWith-slash", count: 1, reason: "a slash command word, not a path" },
  { file: "app/src/main/seenFingerprint.ts", kind: "startsWith-slash", count: 1, reason: "a root-relative URL in a canvas document, not a file path" },
  { file: "app/src/main/shell.ts", kind: "startsWith-slash", count: 1, reason: "a `doan config` serve path is `/`-separated and repo-relative on every platform; a leading `/` is refused" },
  { file: "app/src/renderer/threadItems.ts", kind: "startsWith-slash", count: 2, reason: "absolutePath's macOS branch beside its drive-letter form, and rootRelative's outside answer (its macOS form)" },
  { file: "app/src/main/source.ts", kind: "startsWith-slash", count: 1, reason: "absoluteSpelling's macOS branch beside its drive-letter form; the renderer imports this module, so main/platform's isAbsolutePath is out of reach" },
  { file: "app/src/main/agentAuth/fence.ts", kind: "startsWith-slash", count: 1, reason: "the Seatbelt fence is macOS-only" },
  { file: "app/src/main/conversation/prepare.ts", kind: "startsWith-slash", count: 1, reason: "the app socket path handed to the Codex fence, which runs only on macOS (fenceMissing)" },
  { file: "app/src/main/conversation/handoff.ts", kind: "startsWith-slash", count: 1, reason: "macOS's /tmp and /var are links into /private, so an agent may report either spelling" },
  // posix imports
  { file: "app/src/main/designChange.ts", kind: "posix", count: 1, reason: "canvas names are `/`-separated repo-relative paths on every platform" },
  { file: "app/src/main/canvasExport.ts", kind: "posix", count: 1, reason: "canvas paths are `/`-separated repo-relative paths on every platform" },
  { file: "app/src/main/seenFingerprint.ts", kind: "posix", count: 1, reason: "URL paths inside a canvas document" },
  { file: "app/src/main/onboarding/states.ts", kind: "posix", count: 1, reason: "pathEntries' macOS branch, beside its Windows form" },
  { file: "app/src/main/agentSetup/plan.ts", kind: "posix", count: 1, reason: "macOS install paths: the /Applications bundle, the login PATH and ~/.local/share/doan" },
  // "metaKey" as the primary modifier
  { file: "app/src/renderer/windowPlatform.ts", kind: "metaKey", count: 3, reason: "the renderer's half of the platform layer: OTHER_MODIFIER and PRIMARY_KEY from primaryModifier" },
  { file: "app/src/main/canvasScript.ts", kind: "metaKey", count: 3, reason: "the canvas script is serialized into the canvas and restates primaryModifier from its platform argument" },
  // Go: errno and signal names in files built on every platform
  { file: "cli/internal/repo/resolve.go", kind: "go-syscall", count: 5, reason: "the unix answers for a missing path; platform_windows.go adds Windows' own (platformMissing)" },
  { file: "cli/internal/repo/find.go", kind: "go-syscall", count: 1, reason: "a file in the path's place on unix; Windows answers ERROR_PATH_NOT_FOUND, which os.IsNotExist beside it takes" },
  { file: "cli/internal/repo/gitinit.go", kind: "go-syscall", count: 1, reason: "a file in info/'s place on unix; Windows answers ERROR_PATH_NOT_FOUND instead, which this check does not take (unverified on Windows)" },
  { file: "cli/internal/cli/export.go", kind: "go-syscall", count: 1, reason: "signal.Notify: Go sends SIGTERM on Windows for console close, logoff and shutdown" },
  { file: "cli/internal/cli/render_output.go", kind: "go-syscall", count: 2, reason: "signal.Notify: os.Interrupt is SIGINT on Windows, and Go sends SIGTERM for console close, logoff and shutdown" },
  { file: "cli/internal/repo/staged.go", kind: "go-syscall", count: 1, reason: "signal.Notify: Go sends SIGTERM on Windows for console close, logoff and shutdown" },
];

const GLYPH = /[⌘⌥⇧]/;
// Type-only subtrees: a string or name inside a type is never a runtime value.
const TYPE_KEYS = new Set(["typeAnnotation", "typeArguments", "typeParameters", "returnType", "superTypeArguments", "implements"]);
const TYPE_NODES = new Set(["TSInterfaceDeclaration", "TSTypeAliasDeclaration", "TSDeclareFunction", "TSImportType"]);

const stringValue = node => node.type === "Literal" && typeof node.value === "string" ? node.value
  : node.type === "TemplateLiteral" && node.expressions.length === 0 ? node.quasis[0].value.cooked : undefined;
const propName = node => node.type === "MemberExpression" ? (node.computed ? stringValue(node.property) : node.property.name) : undefined;
const isMember = (node, name) => node?.type === "MemberExpression" && propName(node) === name;
const unwrap = node => node.type === "ParenthesizedExpression" || node.type === "TSAsExpression" || node.type === "TSNonNullExpression" ? unwrap(node.expression) : node;

function walk(node, visit, parents = []) {
  if (!node || typeof node.type !== "string" || TYPE_NODES.has(node.type)) return;
  visit(node, parents);
  parents.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (TYPE_KEYS.has(key) || !value || typeof value !== "object") continue;
    if (Array.isArray(value)) { for (const child of value) walk(child, visit, parents); }
    else walk(value, visit, parents);
  }
  parents.pop();
}

// An `||` chain holding this read and another modifier's tests for any modifier, not for the primary one.
function anyModifier(parents) {
  let top = parents.length;
  while (top > 0 && unwrap(parents[top - 1]).type === "LogicalExpression" && parents[top - 1].operator === "||") top--;
  if (top === parents.length) return false;
  let found = false;
  walk(parents[top], node => { if (["ctrlKey", "altKey", "shiftKey"].some(name => isMember(node, name))) found = true; });
  return found;
}

// A metaKey read is neutral when negated, copied into an object or written; otherwise it acts as a modifier.
function metaKeyRead(parents) {
  const parent = parents.at(-1);
  if (parent.type === "UnaryExpression" && parent.operator === "!") return false;
  if (parent.type === "Property") return false;
  return !anyModifier(parents);
}

export function scanSource(path, source) {
  const hits = [];
  if (!/\.(m?[jt]sx?)$/.test(path)) return hits;
  const { parseSync } = sourceParser();
  const result = parseSync(path, source);
  if (result.errors.length) throw new Error(`${path}: cannot parse: ${result.errors[0].message}`);
  const line = offset => source.slice(0, offset).split("\n").length;
  const hit = (kind, node) => hits.push({ file: path, kind, line: line(node.start) });
  walk(result.program, (node, parents) => {
    const parent = parents.at(-1);
    if (node.type === "MemberExpression" && propName(node) === "platform" && node.object.type === "Identifier" && node.object.name === "process") hit("process.platform", node);
    if (node.type === "VariableDeclarator" && node.id.type === "ObjectPattern" && node.init?.type === "Identifier" && node.init.name === "process"
      && node.id.properties.some(p => p.type === "Property" && (p.key.name ?? p.key.value) === "platform")) hit("process.platform", node);
    if (node.type === "CallExpression" && isMember(node.callee, "startsWith") && node.arguments[0] && stringValue(node.arguments[0]) === "/") hit("startsWith-slash", node);
    if (node.type === "ImportDeclaration" && /^(node:)?path(\/posix)?$/.test(node.source.value)) {
      if (/\/posix$/.test(node.source.value) || node.specifiers.some(s => s.type === "ImportSpecifier" && (s.imported.name ?? s.imported.value) === "posix")) hit("posix", node);
    }
    if (node.type === "MemberExpression" && propName(node) === "posix") hit("posix", node);
    if (node.type === "MemberExpression" && propName(node) === "metaKey" && !(parent.type === "AssignmentExpression" && parent.left === node) && metaKeyRead(parents)) hit("metaKey", node);
    if (stringValue(node) === "metaKey" && !(parent.type === "MemberExpression" && parent.property === node) && parent.type !== "Property") hit("metaKey", node);
    const text = node.type === "JSXText" ? node.value : node.type === "TemplateLiteral" ? node.quasis.map(q => q.value.cooked).join("") : node.type === "Literal" && typeof node.value === "string" ? node.value : undefined;
    // A macOS label passed to keyLabel is the platform layer's input (shortcutLabel), not a glyph shown as is.
    if (text !== undefined && GLYPH.test(text) && !(parent.type === "CallExpression" && parent.arguments[0] === node && parent.callee.type === "Identifier" && parent.callee.name === "keyLabel")) hit("glyph", node);
  });
  return hits;
}

const GOOS = "aix|android|darwin|dragonfly|freebsd|hurd|illumos|ios|js|linux|nacl|netbsd|openbsd|plan9|solaris|wasip1|windows|zos";
const GOARCH = "386|amd64|amd64p32|arm|armbe|arm64|arm64be|loong64|mips|mipsle|mips64|mips64le|mips64p32|mips64p32le|ppc|ppc64|ppc64le|riscv|riscv64|s390|s390x|sparc|sparc64|wasm";
const GO_FILENAME = new RegExp(`_(${GOOS})(_(${GOARCH}))?(_test)?\\.go$|_(${GOARCH})(_test)?\\.go$`);
// Errno and signal names compile on Windows too, so GOOS=windows go vet cannot see that they mean nothing there.
const GO_SYSCALL = /\bsyscall\.(E[A-Z0-9]+|SIG[A-Z0-9]+)\b/g;

export function scanGo(path, source) {
  if (!path.endsWith(".go") || path.endsWith("_test.go") || GO_FILENAME.test(path)) return [];
  const lines = source.split("\n");
  const pkg = lines.findIndex(text => /^package\s/.test(text));
  if (lines.slice(0, pkg < 0 ? lines.length : pkg).some(text => /^\/\/go:build\s/.test(text))) return [];
  const hits = [];
  let block = false;
  lines.forEach((raw, index) => {
    let text = raw;
    if (block) { const end = text.indexOf("*/"); if (end < 0) return; text = text.slice(end + 2); block = false; }
    text = text.replace(/\/\*.*?\*\//g, "");
    const open = text.indexOf("/*");
    if (open >= 0) { text = text.slice(0, open); block = true; }
    text = text.replace(/\/\/.*$/, "");
    if (/"golang\.org\/x\/sys\/unix"/.test(text)) hits.push({ file: path, kind: "go-unix", line: index + 1 });
    for (const match of text.matchAll(GO_SYSCALL)) hits.push({ file: path, kind: "go-syscall", line: index + 1, name: match[0] });
  });
  return hits;
}

// App code outside tests and the platform layer, and every Go file.
export function inScope(path) {
  if (/^app\/src\/.*\.(m?[jt]sx?)$/.test(path)) return !LAYER.has(path) && !/\.test(-support)?\.(m?[jt]sx?)$/.test(path);
  return path.endsWith(".go");
}

export function check(files, allowlist = ALLOWLIST) {
  const hits = [];
  for (const { path, source } of files) {
    if (!inScope(path)) continue;
    hits.push(...(path.endsWith(".go") ? scanGo(path, source) : scanSource(path, source)));
  }
  const counts = new Map();
  for (const hit of hits) { const key = `${hit.file}\0${hit.kind}`; counts.set(key, [...(counts.get(key) ?? []), hit]); }
  const problems = [];
  for (const entry of allowlist) {
    const key = `${entry.file}\0${entry.kind}`;
    const found = counts.get(key) ?? [];
    counts.delete(key);
    if (found.length !== entry.count) problems.push(`${entry.file}: ${found.length} ${entry.kind} hit(s), the allowlist expects ${entry.count}${found.length ? ` (lines ${found.map(h => h.line).join(", ")})` : ""}`);
  }
  for (const found of counts.values()) for (const hit of found) problems.push(`${hit.file}:${hit.line}: ${hit.name ?? hit.kind} outside the platform layer`);
  return problems;
}

let parser;
function sourceParser() {
  parser ??= createRequire(join(ROOT, "app", "package.json"))("vite");
  return parser;
}

function main() {
  const tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "app/src", "*.go"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  const files = tracked.filter(inScope).map(path => ({ path, source: readFileSync(join(ROOT, path), "utf8") }));
  const problems = check(files);
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    console.error(`platform-guard: FAILED — ${problems.length} problem(s). Move the branch behind a platform-layer function (app/src/main/platform.ts, app/src/platform/labels.ts, app/src/main/windowsPath.ts), or allowlist the exact file with a reason in .agents/skills/verify/scripts/platformGuard.mjs.`);
    return 1;
  }
  console.log(`platform-guard: PASS — ${files.length} files`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main();
