import type { ProjectImageWriteReply } from "../main/configBridge";
import type { ProjectImage } from "../main/projectImage";
import type { FolderEntry } from "../main/view";
import { displayPath } from "./projectDisplay";

// What a `.shell-thumbnail` draws for a folder: the hue and initial, an empty tile while bytes it knows of are on their
// way (never the hue and initial, which would flash into the photo), or the image.
export type ThumbnailView = { kind: "initial" } | { kind: "pending" } | { kind: "image"; url: string };
// The last read of a thumbnail root: its hash and Blob URL, both null when main had no valid file.
export interface ImageBlob { hash: string | null; url: string | null }

const INITIAL: ThumbnailView = { kind: "initial" }, PENDING: ThumbnailView = { kind: "pending" };

// firstRead: the folder has no listing yet, so whether it has an image is not known.
// A new hash keeps the last image until its bytes arrive, so a change swaps one photo for the other.
export function thumbnailView(image: ProjectImage | undefined, firstRead: boolean, blob: ImageBlob | undefined): ThumbnailView {
  if (!image) return firstRead ? PENDING : INITIAL;
  if (image.kind !== "available" || image.hash === undefined) return INITIAL;
  if (!blob) return PENDING;
  return blob.url === null ? INITIAL : { kind: "image", url: blob.url };
}

// A project's worktrees share one thumbnail root, but a row never listed since launch carries no image state, so a
// project reads its first row that does.
export function imageRow(rows: readonly FolderEntry[]): FolderEntry | undefined {
  return rows.find(row => row.projectImage !== undefined) ?? rows[0];
}

// The folder a worktree's own thumbnail reads: itself, or the project's image row while its own row carries no state.
export function imageRoot(rows: readonly FolderEntry[], root: string): string {
  return rows.find(row => row.path === root)?.projectImage ? root : imageRow(rows)?.path ?? root;
}

export type WellView =
  // A problem worktree, or one not listed yet: the thumbnail as elsewhere, not a control.
  | { kind: "static" }
  // description: the tooltip's second line and the button's description, the reason when it is unavailable.
  | { kind: "button"; label: "Add project image" | "Project image"; description: string; menu: boolean; disabled: boolean; busy: boolean };

// locked: the page is locked by other work; working: the well's own pick or write.
export function imageWellView(state: { image: ProjectImage | undefined; readonly: boolean; locked: boolean; working: boolean; home: string | null }): WellView {
  const { image } = state;
  if (!image || state.readonly) return { kind: "static" };
  const has = image.kind === "available" && image.hash !== undefined;
  const label = has ? "Project image" : "Add project image";
  if (image.kind === "unavailable") {
    const main = image.main === undefined ? null : displayPath(image.main, state.home);
    const description = main === null ? "Doan can’t find the main checkout, so you can’t add a project image."
      : image.reason === "mainNotSetUp" ? `Set up the main checkout (${main}) to add a project image.`
      : `Doan can’t find the main checkout (${main}), so you can’t add a project image.`;
    return { kind: "button", label, description, menu: false, disabled: true, busy: false };
  }
  const description = `Shown for every worktree. Saved in ${displayPath(image.path, state.home)}.`;
  return { kind: "button", label, description, menu: has, disabled: state.locked || state.working, busy: state.working };
}

export const IMAGE_MENU_ITEMS = [{ action: "change", label: "Change Image…" }, { action: "remove", label: "Remove Image" }] as const;

const IMAGE_FAILURES: Record<string, string> = {
  image_unsupported: "Couldn’t use this image. Choose a PNG, JPEG, WebP or GIF file.",
  image_too_large: "Couldn’t use this image because it’s larger than 20 MB.",
  image_too_many_pixels: "Couldn’t use this image because it’s larger than 8192 × 8192 pixels.",
  image_animated: "Couldn’t use this image because it’s animated. Choose a still image.",
  image_unreadable: "Couldn’t read this image. Choose another file.",
};

export function projectImageFailure(op: "set" | "clear", reply: Exclude<ProjectImageWriteReply, { kind: "thumbnail" }>): string {
  // As the other sections: the opened worktree changed under the request (writeErrorMessage).
  if (reply.kind === "unavailable") return "This worktree changed. Choose again.";
  const fixed = reply.code === undefined ? undefined : IMAGE_FAILURES[reply.code];
  if (fixed) return fixed;
  return `${op === "set" ? "Couldn’t save" : "Couldn’t remove"} the project image: ${reply.message}`;
}

// A drag's items as the header sees them while dragging; a folder is a file item with no type.
export interface DragItem { kind: string; type: string }
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

// While dragging only the MIME type is known; size, pixels, animation and decoding are the CLI's after the drop.
export function imageDragAccepted(items: readonly DragItem[], blocked: boolean): boolean {
  return !blocked && items.length === 1 && items[0]!.kind === "file" && IMAGE_TYPES.has(items[0]!.type);
}

// The path a drop writes, or null for anything the drag would have refused.
export function imageDropFile(files: readonly { type: string; isDirectory: boolean; path: string }[], items: readonly DragItem[], blocked: boolean): string | null {
  if (!imageDragAccepted(items, blocked) || files.length !== 1) return null;
  const file = files[0]!;
  return file.isDirectory || !IMAGE_TYPES.has(file.type) || file.path === "" ? null : file.path;
}
