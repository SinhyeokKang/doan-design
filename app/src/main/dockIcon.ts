import { join } from "node:path";
import type { BuddyId } from "../renderer/buddies";

export function dockIconDir(isPackaged: boolean, resources: string, appRoot: string): string {
  return isPackaged ? join(resources, "buddy-icons") : join(appRoot, "resources/buddy-icons");
}

// set(null) restores the bundle's own icon, which is Doany, so Doany has no picture here and an unreadable one
// falls back to it. The Finder icon is the bundle's and never changes.
export function createDockIcon<I>(dir: string, dock: { load: (path: string) => I | null; set: (image: I | null) => void }): (buddy: BuddyId) => void {
  let shown: BuddyId = "doany";
  return buddy => {
    const image = buddy === "doany" ? null : dock.load(join(dir, `${buddy}.png`));
    const next = image === null ? "doany" : buddy;
    if (next === shown) return;
    shown = next;
    dock.set(image);
  };
}
