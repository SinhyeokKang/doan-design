import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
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

it("resolves a relative path against the request's project root and keeps every scope check", () => {
  const dir = mkdtempSync(join(tmpdir(), "doan-control-files-"));
  try {
    const root = join(dir, "repo"), outside = join(dir, "outside.txt");
    mkdirSync(join(root, "docs"), { recursive: true }); writeFileSync(outside, "private");
    writeFileSync(join(root, "notes.txt"), "notes"); writeFileSync(join(root, "docs", "brief.txt"), "brief");
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? [root] : null);
    const read = control.read(root, ["notes.txt", "./docs/brief.txt"]);
    expect(read.files.recheck().map(record => record.name)).toEqual(["notes.txt", "brief.txt"]); read.dispose();
    expect(() => control.read(root, ["../outside.txt"])).toThrow("file_outside_project");
    expect(() => control.read(root, ["gone.txt"])).toThrow("attachment_missing");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A file that is there but cannot be attached is not "gone": the agent must drop it, not look for its current path.
it("refuses a file that exists but cannot be attached as attachment_unreadable, not attachment_missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "doan-control-files-"));
  try {
    const root = join(dir, "repo");
    mkdirSync(root); writeFileSync(join(root, "fake.png"), "not an image"); writeFileSync(join(root, "locked.txt"), "secret");
    chmodSync(join(root, "locked.txt"), 0o000);
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? [root] : null);
    expect(() => control.read(root, ["fake.png"])).toThrow("attachment_unreadable");
    expect(() => control.read(root, ["locked.txt"])).toThrow("attachment_unreadable");
    expect(() => control.read(root, ["gone.txt"])).toThrow("attachment_missing");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
