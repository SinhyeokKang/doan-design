import { lstatSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { AttachmentStore, MAX_ATTACHMENTS, attachmentsWithinRoots } from "./attachments";
import type { StartAttachments } from "./conversation/service";
import { imagePathFor, judgeImageName, judgeImagePath, type ImagePathFacts } from "./controlImagePath";

// Issues file references only inside current registered roots and rechecks the original entries before acceptance.
export class ControlAttachments {
  constructor(private store: AttachmentStore, private roots: (root: string) => readonly string[] | null) {}

  // A reference's disposal releases only its temporary store entry; referenced files remain in their original folders.
  // A relative path is read against the request's root, then passes the same scope checks as an absolute one.
  read(root: string, paths: readonly string[]): { files: StartAttachments; dispose(): void } {
    if (!paths.length || paths.length > MAX_ATTACHMENTS) throw new Error("bad_request");
    const fixed = paths.map(path => resolve(root, path)); this.checkScope(root, fixed);
    const results = this.store.addPaths({ paths: fixed });
    const ids = (results ?? []).flatMap(result => result.ok ? [result.attachment.id] : []);
    const dispose = (): void => { for (const id of ids) this.store.remove({ id }); };
    if (!results || results.some(result => !result.ok)) {
      dispose();
      // Only a file gone or replaced is missing; one that is there but cannot be attached must be dropped, not looked for.
      const unreadable = results?.some(result => !result.ok && result.error !== "not_found" && result.error !== "replaced");
      throw new Error(unreadable ? "attachment_unreadable" : "attachment_missing");
    }
    // Rechecks current scope and held file identities before supplying attachment records.
    const records = (): ReturnType<StartAttachments["recheck"]> => {
      this.checkScope(root, fixed);
      const fresh = this.store.resolve(ids.map(id => ({ id })));
      if (!fresh.ok) throw new Error("attachment_missing");
      return fresh.records;
    };
    return { files: { recheck: records, sent: () => this.store.markSent(ids.map(id => ({ id }))) }, dispose };
  }

  // The project image an agent names (doan_change_project_config thumbnail_set), checked when asked and again as the write
  // starts; answers the resolved path, which is what the CLI is given.
  imagePath(root: string, path: string): string {
    const roots = this.roots(root); if (!roots) throw new Error("project_not_open");
    const scope = roots.flatMap(written => { try { return [{ written, real: realpathSync.native(written) }]; } catch { return []; } });
    const typed = imagePathFor(root, path), named = judgeImageName(typed, scope);
    if (named) throw new Error(named);
    let facts: ImagePathFacts = { real: null, link: false, file: false };
    try { const link = lstatSync(typed).isSymbolicLink(), real = realpathSync.native(typed); facts = { real, link, file: statSync(real).isFile() }; }
    catch (error) {
      // Only a file not there is missing; one that is there but unreachable must not send the agent looking for it.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw new Error("file_unreadable");
    }
    const judged = judgeImagePath(typed, facts, scope);
    if (!judged.ok) throw new Error(judged.code);
    return judged.path;
  }

  // Canonical path checks precede file reads, and current source membership is checked again on every recheck.
  private checkScope(root: string, paths: readonly string[]): void {
    const roots = this.roots(root); if (!roots) throw new Error("project_not_open");
    const canonical = roots.flatMap(path => { try { return [realpathSync.native(path)]; } catch { return []; } });
    for (const path of paths) {
      let reached: string;
      try { reached = realpathSync.native(path); } catch { throw new Error("attachment_missing"); }
      if (!attachmentsWithinRoots(canonical, [reached])) throw new Error("file_outside_project");
    }
  }
}
