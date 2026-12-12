// Fails when platform-specific code leaks out of the platform layer (ARCHITECTURE §7). App code is parsed with the
// oxc parser vite exports; Go files are tokenized.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
  { file: "app/src/main/docLinks.ts", kind: "startsWith-slash", count: 1, reason: "a root-relative href in a Markdown document, refused as a link; not a file path" },
  { file: "app/src/main/shell.ts", kind: "startsWith-slash", count: 1, reason: "a `doan config` serve path is `/`-separated and repo-relative on every platform; a leading `/` is refused" },
  { file: "app/src/renderer/threadItems.ts", kind: "startsWith-slash", count: 1, reason: "absolutePath's macOS branch beside its drive-letter form" },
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
  { file: "app/src/renderer/ComposerParts.tsx", kind: "metaKey", count: 1, reason: "fieldTabKey leaves Tab with ⌘/Win or ⌥ to the system; Ctrl+Tab moves focus on both platforms, so metaKey is the literal key, not the primary modifier" },
  { file: "app/src/renderer/windowPlatform.ts", kind: "metaKey", count: 3, reason: "the renderer's half of the platform layer: OTHER_MODIFIER and PRIMARY_KEY from primaryModifier" },
  { file: "app/src/main/canvasScript.ts", kind: "metaKey", count: 3, reason: "the canvas script is serialized into the canvas and restates primaryModifier from its platform argument" },
  // Go: errno and signal names in files built on every platform
  { file: "cli/internal/repo/resolve.go", kind: "go-syscall", count: 5, reason: "the unix answers for a missing path; platform_windows.go adds Windows' own (platformMissing)" },
  { file: "cli/internal/repo/find.go", kind: "go-syscall", count: 1, reason: "a file in the path's place on unix; Windows answers ERROR_PATH_NOT_FOUND, which os.IsNotExist beside it takes" },
  { file: "cli/internal/repo/gitinit.go", kind: "go-syscall", count: 1, reason: "a file in info/'s place on unix; platform_windows.go adds Windows' own (platformNotDir)" },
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
const keyName = key => key.name ?? key.value;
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

const isOr = node => node.type === "LogicalExpression" && node.operator === "||";
const orOperands = node => { node = unwrap(node); return isOr(node) ? [...orOperands(node.left), ...orOperands(node.right)] : [node]; };

// An `||` chain with this read and ctrlKey as operands takes either platform's primary modifier; shiftKey or altKey
// beside metaKey (⌘- or ⇧-click to add) is still macOS's primary.
function eitherPrimary(parents) {
  let chain;
  for (let k = parents.length - 1; k >= 0 && (isOr(parents[k]) || unwrap(parents[k]) !== parents[k]); k--) if (isOr(parents[k])) chain = parents[k];
  return chain ? orOperands(chain).some(node => isMember(node, "ctrlKey")) : false;
}

// A metaKey read is neutral when negated, copied under its own name or written; otherwise it acts as a modifier.
function metaKeyRead(node, parents) {
  const parent = parents.at(-1);
  if (parent.type === "UnaryExpression" && parent.operator === "!") return false;
  if (parent.type === "Property" && parent.value === node && ["metaKey", "meta"].includes(keyName(parent.key))) return false;
  return !eitherPrimary(parents);
}

const PROCESS = /^(node:)?process$/;
const OS = /^(node:)?os$/;
const PATH = /^(node:)?path(\/posix)?$/;
const OS_PLATFORM = ["platform", "type"];

// Names a module binds to node:process or node:os as a whole (default or namespace import).
function moduleNames(program) {
  const names = { process: new Set(["process"]), os: new Set() };
  for (const node of program.body) {
    if (node.type !== "ImportDeclaration" || node.importKind === "type") continue;
    const into = PROCESS.test(node.source.value) ? names.process : OS.test(node.source.value) ? names.os : undefined;
    for (const s of node.specifiers) if (into && s.type !== "ImportSpecifier") into.add(s.local.name);
  }
  return names;
}

// The kinds an import or re-export from node:process, node:os or node:path brings in: the names it takes, or
// everything for `export *`.
function moduleKinds(node) {
  if (!node.source || node.importKind === "type" || node.exportKind === "type") return [];
  const source = node.source.value;
  const all = node.type === "ExportAllDeclaration";
  const names = all ? [] : node.specifiers.filter(s => s.type === "ImportSpecifier" || s.type === "ExportSpecifier")
    .filter(s => s.importKind !== "type" && s.exportKind !== "type").map(s => keyName(s.imported ?? s.local));
  if (PROCESS.test(source) && (all || names.includes("platform"))) return ["process.platform"];
  if (OS.test(source) && (all || names.some(name => OS_PLATFORM.includes(name)))) return ["process.platform"];
  if (PATH.test(source) && (all || /\/posix$/.test(source) || names.includes("posix"))) return ["posix"];
  return [];
}

export function scanSource(path, source) {
  const hits = [];
  if (!/\.(m?[jt]sx?)$/.test(path)) return hits;
  const { parseSync } = sourceParser();
  const result = parseSync(path, source);
  if (result.errors.length) throw new Error(`${path}: cannot parse: ${result.errors[0].message}`);
  const line = offset => source.slice(0, offset).split("\n").length;
  const hit = (kind, node) => hits.push({ file: path, kind, line: line(node.start) });
  const names = moduleNames(result.program);
  const named = (node, set) => { node = unwrap(node); return node.type === "Identifier" && set.has(node.name); };
  // process itself, or globalThis.process / global.process.
  const isProcess = node => named(node, names.process) || (unwrap(node).type === "MemberExpression" && propName(unwrap(node)) === "process" && named(unwrap(node).object, new Set(["globalThis", "global"])));
  const patternKeys = pattern => pattern.type === "ObjectPattern" ? pattern.properties.filter(p => p.type === "Property").map(p => keyName(p.key)) : [];
  walk(result.program, (node, parents) => {
    const parent = parents.at(-1);
    if (node.type === "MemberExpression" && propName(node) === "platform" && isProcess(node.object)) hit("process.platform", node);
    if (node.type === "MemberExpression" && OS_PLATFORM.includes(propName(node)) && named(node.object, names.os)) hit("process.platform", node);
    if (node.type === "VariableDeclarator" && node.init && ((isProcess(node.init) && patternKeys(node.id).includes("platform"))
      || (named(node.init, names.os) && patternKeys(node.id).some(key => OS_PLATFORM.includes(key))))) hit("process.platform", node);
    if (node.type === "CallExpression" && isMember(node.callee, "startsWith") && node.arguments[0] && stringValue(node.arguments[0]) === "/") hit("startsWith-slash", node);
    if (/^(Import|ExportNamed|ExportAll)Declaration$/.test(node.type)) for (const kind of moduleKinds(node)) hit(kind, node);
    if (node.type === "MemberExpression" && propName(node) === "posix") hit("posix", node);
    if (patternKeys(node).includes("posix")) hit("posix", node);
    if (node.type === "MemberExpression" && propName(node) === "metaKey" && !(parent.type === "AssignmentExpression" && parent.left === node) && metaKeyRead(node, parents)) hit("metaKey", node);
    if (patternKeys(node).includes("metaKey")) hit("metaKey", node);
    if (stringValue(node) === "metaKey" && !(parent.type === "MemberExpression" && parent.property === node) && !(parent.type === "Property" && parent.key === node)) hit("metaKey", node);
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
const GO_SYSCALL = /^(E[A-Z0-9]+|SIG[A-Z0-9]+)$/;
const GO_IDENT = /[\p{L}_][\p{L}\p{N}_]*/uy;
const GO_NUMBER = /[0-9][0-9A-Za-z_]*/y;

// Identifiers, string contents and single-character operators with their line; comments are dropped. A `/*` or `//`
// inside a string stays in the string.
function goTokens(source) {
  const tokens = [];
  const newlines = (from, to) => { for (let k = from; k < to; k++) if (source[k] === "\n") line++; };
  let i = 0;
  let line = 1;
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (source.startsWith("//", i)) { const end = source.indexOf("\n", i); i = end < 0 ? source.length : end; continue; }
    if (source.startsWith("/*", i)) { const end = source.indexOf("*/", i + 2); const stop = end < 0 ? source.length : end + 2; newlines(i, stop); i = stop; continue; }
    if (c === "`") { const end = source.indexOf("`", i + 1); const stop = end < 0 ? source.length : end; tokens.push({ type: "string", value: source.slice(i + 1, stop), line }); newlines(i, stop); i = stop + 1; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== c && source[j] !== "\n") j += source[j] === "\\" && source[j + 1] !== "\n" ? 2 : 1;
      if (c === '"') tokens.push({ type: "string", value: source.slice(i + 1, j), line });
      i = source[j] === c ? j + 1 : j;
      continue;
    }
    const word = [["ident", GO_IDENT], ["number", GO_NUMBER]].find(([, pattern]) => { pattern.lastIndex = i; return pattern.test(source); });
    const value = word ? source.slice(i, word[1].lastIndex) : c;
    tokens.push({ type: word ? word[0] : "op", value, line });
    i += value.length;
  }
  return tokens;
}

export function scanGo(path, source) {
  if (!path.endsWith(".go") || path.endsWith("_test.go") || GO_FILENAME.test(path)) return [];
  const lines = source.split("\n");
  const pkg = lines.findIndex(text => /^package\s/.test(text));
  if (lines.slice(0, pkg < 0 ? lines.length : pkg).some(text => /^\/\/go:build\s/.test(text))) return [];
  const tokens = goTokens(source);
  // syscall under its own name or an import alias (`sc "syscall"`).
  const syscall = new Set(["syscall"]);
  tokens.forEach((token, k) => { if (token.type === "string" && token.value === "syscall" && tokens[k - 1]?.type === "ident") syscall.add(tokens[k - 1].value); });
  const hits = [];
  tokens.forEach((token, k) => {
    if (token.type === "string" && token.value === "golang.org/x/sys/unix") hits.push({ file: path, kind: "go-unix", line: token.line });
    const [dot, name] = [tokens[k + 1], tokens[k + 2]];
    if (token.type === "ident" && syscall.has(token.value) && dot?.value === "." && dot.type === "op" && name?.type === "ident" && GO_SYSCALL.test(name.value)) {
      hits.push({ file: path, kind: "go-syscall", line: token.line, name: `${token.value}.${name.value}` });
    }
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
  // A file deleted from the working tree but still in the index is not there to scan.
  const files = tracked.filter(path => inScope(path) && existsSync(join(ROOT, path))).map(path => ({ path, source: readFileSync(join(ROOT, path), "utf8") }));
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
