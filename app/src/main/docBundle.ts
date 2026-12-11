import files from "virtual:doan-doc-bundle";
import { DOC_SCRIPT, DOC_STYLE, type DocBundle } from "./serve/docPage";

// The document page's files as built into main (docPage/bundlePlugin.ts).
export const DOC_BUNDLE: DocBundle = new Map([
  [DOC_SCRIPT, { type: "text/javascript; charset=utf-8", body: files[DOC_SCRIPT] }],
  [DOC_STYLE, { type: "text/css; charset=utf-8", body: files[DOC_STYLE] }],
]);
