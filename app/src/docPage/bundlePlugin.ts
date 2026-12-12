import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build, type Plugin, type Rollup } from "vite";

// Builds the document page (index.ts, doc.css, the app's Geist file) into `virtual:doan-doc-bundle` for main, which serves it from a fixed
// name table (serve/docPage.ts): no file is read at run time, so it serves the same from an asar or on Windows.
export const DOC_BUNDLE_ID = "virtual:doan-doc-bundle";
const RESOLVED = `\0${DOC_BUNDLE_ID}`;
const ENTRY = fileURLToPath(new URL("./index.ts", import.meta.url));
const STYLE = fileURLToPath(new URL("./doc.css", import.meta.url));
const FONT = fileURLToPath(new URL("../renderer/public/fonts/geist/Geist.woff2", import.meta.url));
// Mermaid's ELK layout imports elkjs (EPL-2.0 or GPL-3.0); the page ships a stub that refuses it (elkStub.ts).
export const ELK_STUB = { find: /^elkjs(\/.*)?$/, replacement: fileURLToPath(new URL("./elkStub.ts", import.meta.url)) };

// A module entry `doc.js` and its chunks (mermaid and its diagrams, imported only for a document with a diagram), each
// named by one plain path segment for the table.
type DocBundleFiles = { scripts: Record<string, string>; "doc.css": string; "Geist.woff2": string };

// With the module ids the chunks hold, whose packages' notices the app ships (docViewerBundle.test.mjs).
export async function buildDocBundle(): Promise<{ files: DocBundleFiles; moduleIds: string[] }> {
  const result = await build({
    configFile: false,
    logLevel: "warn",
    publicDir: false,
    resolve: { alias: [ELK_STUB] },
    build: {
      write: false,
      minify: true,
      emptyOutDir: false,
      modulePreload: false,
      // Not lib mode, which keeps an ES build's whitespace: the entry and chunks are minified like the app.
      rolldownOptions: { input: ENTRY, preserveEntrySignatures: false, output: { format: "es", entryFileNames: "doc.js", chunkFileNames: "c-[hash].js" } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const chunks = outputs.flatMap(output => output.output).filter((item): item is Rollup.OutputChunk => item.type === "chunk");
  if (!chunks.some(chunk => chunk.isEntry && chunk.fileName === "doc.js")) throw new Error("document page bundle has no entry chunk");
  const scripts: Record<string, string> = {};
  for (const chunk of chunks) {
    if (!/^[A-Za-z0-9_-]+\.js$/.test(chunk.fileName)) throw new Error(`document page chunk ${chunk.fileName} is not one plain path segment`);
    scripts[chunk.fileName] = chunk.code;
  }
  const files = { scripts, "doc.css": await readFile(STYLE, "utf8"), "Geist.woff2": (await readFile(FONT)).toString("base64") };
  return { files, moduleIds: chunks.flatMap(chunk => chunk.moduleIds) };
}

export function docBundlePlugin(): Plugin {
  return {
    name: "doan-doc-bundle",
    resolveId(source) { return source === DOC_BUNDLE_ID ? RESOLVED : null; },
    async load(id) {
      if (id !== RESOLVED) return null;
      this.addWatchFile(ENTRY);
      this.addWatchFile(STYLE);
      this.addWatchFile(FONT);
      return `export default ${JSON.stringify((await buildDocBundle()).files)};`;
    },
  };
}
