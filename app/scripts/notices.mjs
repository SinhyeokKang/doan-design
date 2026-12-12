import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

// The license texts of the npm packages a bundle holds, for the generated scripts (docViewerBundle.mjs) and the app's
// document page (src/docPage/bundlePlugin.ts): minifying strips legal comments.

// A package offered under a choice of licenses is used under the one named here.
const CHOSEN_LICENSE = { dompurify: "Apache-2.0" };
// License texts of packages bundled inside another package's dist and not installed at that version: <name>@<version>/
// holds a trimmed package.json and the package's license file as published.
const VENDORED = fileURLToPath(new URL("./notices/", import.meta.url));
// langium's maps name vscode-uri's webpack build only as webpack://LIB/; versions from langium 4.4.0's and vscode-uri
// 3.1.0's ranges, so a newer langium fails until checked again.
const WEBPACK_LIB = { host: "langium@4.4.0", packages: { "vscode-uri": "3.1.0", "path-browserify": "1.0.1" } };

function packageRoot(id) {
  const at = id.lastIndexOf(`${sep}node_modules${sep}`);
  if (at < 0) return null;
  const parts = id.slice(at + 14).split(sep);
  return id.slice(0, at + 14) + parts.slice(0, parts[0].startsWith("@") ? 2 : 1).join(sep);
}

// A pnpm path segment: `<name>@<version>` with `/` in a scope written `+`, then peers as `_<name>@<version>` suffixes.
// `_` is legal inside a name, so only the text after the version's own `@` is cut at it. `.pnpm/node_modules` (the
// hoisted links) is no package; any other segment without a version throws rather than drop a package from the notices.
function pnpmPackage(segment) {
  if (segment === "node_modules") return null;
  const at = segment.indexOf("@", 1);
  if (at < 0) throw new Error(`Cannot read the package in pnpm path segment "${segment}". Teach pnpmPackage in app/scripts/notices.mjs.`);
  return { name: segment.slice(0, at).replace("+", "/"), version: segment.slice(at + 1).split("_")[0] };
}

// Packages a dist file holds already bundled: its source map's `sources` (or, without a map, its text) name their paths.
function bundledIn(sources, own) {
  const found = new Map();
  const unversioned = new Set();
  for (const source of sources) {
    const pnpm = /node_modules\/\.pnpm\/([^/]+)\//.exec(source);
    if (pnpm) {
      const pkg = pnpmPackage(pnpm[1]);
      if (pkg && pkg.name !== own) found.set(`${pkg.name}@${pkg.version}`, pkg);
      continue;
    }
    if (source.startsWith("webpack://LIB/")) {
      unversioned.add("webpack://LIB/");
      continue;
    }
    const plain = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(source);
    if (plain && plain[1] !== own) unversioned.add(plain[1]);
  }
  if (unversioned.size > 0) {
    if (!found.has(WEBPACK_LIB.host)) throw new Error(`${own} bundles ${[...unversioned].join(", ")} with no version in its source paths. Identify them in app/scripts/notices.mjs.`);
    for (const name of unversioned) {
      if (name === "webpack://LIB/") continue;
      if (!(name in WEBPACK_LIB.packages)) throw new Error(`${own} bundles ${name} with no version. Identify it in app/scripts/notices.mjs.`);
    }
    for (const [name, version] of Object.entries(WEBPACK_LIB.packages)) found.set(`${name}@${version}`, { name, version });
  }
  return [...found.values()];
}

async function distSources(id) {
  if (existsSync(id + ".map")) return JSON.parse(await readFile(id + ".map", "utf8")).sources ?? [];
  if (!/\.[cm]?js$/.test(id)) return [];
  return [...(await readFile(id, "utf8")).matchAll(/node_modules\/\.pnpm\/[^/\s"'`]+\//g)].map(match => match[0]);
}

// Every package root a bundle's module ids reach, and every package those roots' dist files hold pre-bundled: each
// is a directory with package.json and license files, installed or vendored. Throws for a package with neither.
export async function noticePackages(moduleIds) {
  const roots = new Map();
  for (const id of moduleIds) {
    const root = packageRoot(id);
    if (root === null) continue;
    const { name, version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    roots.set(`${name}@${version}`, root);
    for (const pkg of bundledIn(await distSources(id), name)) {
      const key = `${pkg.name}@${pkg.version}`;
      if (roots.has(key)) continue;
      const installed = installedAt(root, pkg);
      const vendored = join(VENDORED, key.replace("/", "+"));
      if (installed !== null) roots.set(key, installed);
      else if (existsSync(join(vendored, "package.json"))) roots.set(key, vendored);
      else throw new Error(`${name} bundles ${key}, which is not installed at that version and has no notice in app/scripts/notices/. Vendor its license.`);
    }
  }
  return roots;
}

// Node's lookup from the bundling package; not require.resolve, which an `exports` map without package.json refuses.
function installedAt(from, { name, version }) {
  for (let dir = from; dir !== dirname(dir); dir = dirname(dir)) {
    const root = join(dir, "node_modules", name);
    if (existsSync(join(root, "package.json"))) return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version === version ? root : null;
  }
  return null;
}

export async function noticesText(file, generator, moduleIds) {
  const roots = await noticePackages(moduleIds);
  if (roots.size === 0) return null;
  const sections = [];
  for (const root of roots.values()) {
    const { name, version, license } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    const names = (await readdir(root)).filter(entry => /^(licen[cs]e|copying|notice)([-._][a-z0-9.-]+)?$/i.test(entry)).sort();
    if (names.length === 0) throw new Error(`${file}: ${name} ships no license file. Vendor its notice in app/scripts/notices/.`);
    const texts = await Promise.all(names.map(entry => readFile(join(root, entry), "utf8")));
    const terms = CHOSEN_LICENSE[name] ? `${CHOSEN_LICENSE[name]}, chosen from ${license.replace(/^\((.*)\)$/, "$1")}` : license ?? "license below";
    sections.push(`${name} ${version} (${terms})\n\n${texts.map(text => text.trim()).join("\n\n")}`);
  }
  sections.sort();
  const text = `Third-party notices for ${file}, generated by ${generator}.\n\n${sections.join("\n\n" + "=".repeat(72) + "\n\n")}\n`;
  if (/-->|--!>|<!--/.test(text)) throw new Error(file + " notices hold an HTML comment delimiter.");
  return text;
}
