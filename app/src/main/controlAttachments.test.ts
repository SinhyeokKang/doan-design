import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { AttachmentStore } from "./attachments";
import { ControlAttachments } from "./controlAttachments";

it("admits only registered root/source files and rechecks identity and source membership before delivery", () => {
  const dir = mkdtempSync(join(tmpdir(), "doan-control-files-"));
  try {
    const root = join(dir, "repo"), source = join(dir, "source"), outside = join(dir, "outside.txt");
    mkdirSync(root); mkdirSync(source); writeFileSync(outside, "private");
    const file = join(root, "brief.txt"), linked = join(source, "screen.txt");
    writeFileSync(file, "brief"); writeFileSync(linked, "source");
    let roots = [root, source];
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? roots : null);
    symlinkSync(outside, join(root, "link.txt"));
    expect(() => control.read(root, [outside])).toThrow("file_outside_project");
    expect(() => control.read(root, [join(root, "link.txt")])).toThrow("file_outside_project");
    const first = control.read(root, [file, linked]);
    expect(first.files.recheck()).toHaveLength(2);
    renameSync(file, file + ".old"); writeFileSync(file, "replacement");
    expect(() => first.files.recheck()).toThrow("attachment_missing"); first.dispose();
    const second = control.read(root, [linked]); roots = [root];
    expect(() => second.files.recheck()).toThrow("file_outside_project"); second.dispose();
    expect(() => control.read("/unregistered", [file])).toThrow("project_not_open");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
