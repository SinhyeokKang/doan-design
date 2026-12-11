import { useSyncExternalStore } from "react";
import type { ProjectImage, ProjectImageFile } from "../main/projectImage";
import type { FolderEntry } from "../main/view";
import { thumbnailView, type ImageBlob, type ThumbnailView } from "./projectImageRules";

export interface ProjectImageDeps {
  get(root: string): Promise<ProjectImageFile | null>;
  createUrl(bytes: Uint8Array): string;
  revokeUrl(url: string): void;
}

// One read and one Blob URL per thumbnail root (shared by a project's worktrees), for every surface; the renderer's CSP
// takes `blob:` images, not data URLs. A URL is revoked once its root shows another image or none.
export function createProjectImageStore(deps: ProjectImageDeps) {
  let images = new Map<string, ProjectImage | undefined>(), firstRead = new Set<string>();
  const blobs = new Map<string, ImageBlob & { view: ThumbnailView }>();
  // The hash each root's read in flight was asked for.
  const reading = new Map<string, string>();
  const listeners = new Set<() => void>();
  // The hash each thumbnail root's folders list now.
  let wanted = new Map<string, string>();
  const notify = () => { for (const listener of listeners) listener(); };
  const drop = (root: string) => {
    const blob = blobs.get(root);
    if (blob?.url) deps.revokeUrl(blob.url);
    blobs.delete(root);
  };

  function read(root: string, hash: string) {
    reading.set(root, hash);
    const settle = (file: ProjectImageFile | null) => {
      if (reading.get(root) !== hash) return;
      reading.delete(root);
      if (!wanted.has(root)) return;
      drop(root);
      const url = file ? deps.createUrl(file.bytes) : null;
      blobs.set(root, { hash: file?.hash ?? null, url, view: url === null ? { kind: "initial" } : { kind: "image", url } });
      notify();
      // The file changed again while this read was out.
      const now = wanted.get(root);
      if (now !== undefined && now !== (file?.hash ?? null) && now !== hash) read(root, now);
    };
    deps.get(root).then(settle, (error: unknown) => { console.error("projectImage:get failed", error); settle(null); });
  }

  return {
    setFolders(entries: readonly FolderEntry[]) {
      images = new Map(entries.map(entry => [entry.path, entry.projectImage]));
      firstRead = new Set(entries.filter(entry => entry.kind === "loading" && entry.projectImage === undefined).map(entry => entry.path));
      wanted = new Map();
      for (const entry of entries) {
        const image = entry.projectImage;
        if (image?.kind === "available" && image.hash !== undefined) wanted.set(image.root, image.hash);
      }
      for (const root of [...blobs.keys()]) if (!wanted.has(root)) drop(root);
      for (const root of [...reading.keys()]) if (!wanted.has(root)) reading.delete(root);
      for (const [root, hash] of wanted) if (blobs.get(root)?.hash !== hash && reading.get(root) !== hash) read(root, hash);
      notify();
    },
    // folder: a stored folder's path (FolderEntry.path).
    view(folder: string | undefined): ThumbnailView {
      if (folder === undefined) return thumbnailView(undefined, false, undefined);
      const image = images.get(folder);
      const blob = image?.kind === "available" ? blobs.get(image.root) : undefined;
      const view = thumbnailView(image, firstRead.has(folder), blob);
      return view.kind === "image" && blob ? blob.view : view;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const projectImages = createProjectImageStore({
  get: root => window.doan.getProjectImage(root),
  createUrl: bytes => URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" })),
  revokeUrl: url => URL.revokeObjectURL(url),
});

export function useProjectImage(folder: string | undefined): ThumbnailView {
  const view = () => projectImages.view(folder);
  return useSyncExternalStore(projectImages.subscribe, view, view);
}
