import files from "virtual:doan-doc-bundle";
import { DOC_FONT, DOC_STYLE, type DocBundle } from "./serve/docPage";

// The document page's files as built into main (docPage/bundlePlugin.ts).
export const DOC_BUNDLE: DocBundle = new Map([
  ...Object.entries(files.scripts).map(([name, body]) => [name, { type: "text/javascript; charset=utf-8", body }] as const),
  [DOC_STYLE, { type: "text/css; charset=utf-8", body: files[DOC_STYLE] }],
  [DOC_FONT, { type: "font/woff2", body: new Uint8Array(Buffer.from(files[DOC_FONT], "base64")) }],
]);
