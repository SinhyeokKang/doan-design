declare module "virtual:doan-doc-bundle" {
  // Geist.woff2 as base64: the virtual module is JavaScript text.
  // `scripts`: the module entry doc.js and its chunks, by file name.
  const files: { scripts: Record<string, string>; "doc.css": string; "Geist.woff2": string };
  export default files;
}
