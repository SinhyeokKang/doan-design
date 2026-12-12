// What the documents panel says about a document. Pure: DocumentsPanel draws it.
import type { DocPageState } from "../docPage/protocol";
import type { DocProblem, DocRow } from "../main/view";

// Why a document cannot show: a problem `doan ls` reported, or what the page found when it read the file.
export type DocUnavailable = DocProblem | "too_large" | "not_text" | "failed";

// A status block: a title, a line around the document's path or file name (`before` + code + `after`), and the next
// step. `doan ls` says only "unreadable", so its copy names all three reasons; the page tells too large from not text.
export interface DocStatusView { title: string; path?: { before: string; code: string; after: string }; next?: string; retry?: boolean }

export function docFileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

// The menu row's second line and the title trigger's description: the reason, then the next step.
export function docReason(problem: DocProblem): string {
  switch (problem) {
    case "missing": return "Can’t find this document. Run doan check in a terminal.";
    case "not_served": return "Outside the folders Doan shares with canvases. Move it into .doan/ next to its canvas.";
    case "not_markdown": return "Not a .md file. Point the doan:doc tag at a .md file.";
    case "unreadable": return "Too large, not a text file, or not UTF-8. Open it in an editor to check its contents.";
  }
}

export function docStatus(unavailable: DocUnavailable, path: string): DocStatusView {
  const name = docFileName(path);
  switch (unavailable) {
    case "missing": return { title: "Can’t find this document", path: { before: "Nothing is at ", code: path, after: "." }, next: "Run doan check in a terminal." };
    case "not_served": return { title: "This document is outside the folders Doan shares with canvases", path: { before: "", code: path, after: "" },
      next: "Move it into .doan/ next to its canvas and update the doan:doc tag, or add its folder to Shared with canvases in Project Settings." };
    case "not_markdown": return { title: "Not a Markdown file", path: { before: "", code: name, after: " isn’t a .md file." }, next: "Point the doan:doc tag at a .md file." };
    case "unreadable": return { title: "Can’t read this document", path: { before: "", code: name, after: " is too large, isn’t a text file, or isn’t UTF-8 text." }, next: "Open it in an editor to check its contents." };
    case "too_large": return { title: "Can’t read this document", path: { before: "", code: name, after: " is too large to show here." }, next: "Open it in an editor." };
    case "not_text": return { title: "Can’t read this document", path: { before: "", code: name, after: " isn’t a text file or isn’t UTF-8 text." }, next: "Open it in an editor to check its contents." };
    case "failed": return { title: "Doan couldn’t draw this document", retry: true };
  }
}

// What the body shows for the listed row and the page's last state: the page (null) or a status. A page that found the
// file gone or unreadable says so even when the listing has not caught up; the title's mark follows the listing only.
export function docBody(doc: Pick<DocRow, "problem" | "url">, page: DocPageState | null): DocUnavailable | null {
  // An unreadable one has a page only to learn which reason: the combined copy until the page says.
  if (doc.problem === "unreadable" && doc.url) return page === "too_large" || page === "not_text" ? page : "unreadable";
  if (doc.problem) return doc.problem;
  if (!doc.url) return "unreadable";
  return page === null || page === "shown" ? null : page;
}

// The toast when the shown document leaves the canvas's doan:doc tags.
export function docDroppedText(title: string): string {
  return `${title} is no longer bound to this canvas.`;
}
