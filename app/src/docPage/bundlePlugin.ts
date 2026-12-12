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

export async function buildDocBundle(): Promise<{ "doc.js": string; "doc.css": string; "Geist.woff2": string }> {
  const result = await build({
    configFile: false,
    logLevel: "warn",
    publicDir: false,
    build: { write: false, minify: true, emptyOutDir: false, lib: { entry: ENTRY, formats: ["iife"], name: "doanDocPage", fileName: () => "doc.js" } },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const chunk = outputs.flatMap(output => output.output).find((item): item is Rollup.OutputChunk => item.type === "chunk" && item.isEntry);
  if (chunk === undefined) throw new Error("document page bundle has no entry chunk");
  return { "doc.js": chunk.code, "doc.css": await readFile(STYLE, "utf8"), "Geist.woff2": (await readFile(FONT)).toString("base64") };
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
      return `export default ${JSON.stringify(await buildDocBundle())};`;
    },
  };
}
