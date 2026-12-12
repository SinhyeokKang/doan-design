import { chmodSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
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

// The project image an agent names (doan_change_project_config thumbnail_set): checked when asked and again before the write.
it("takes a project image inside the project or its sources, relative or absolute, and answers its resolved path", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-control-image-")));
  try {
    const root = join(dir, "repo"), source = join(dir, "source");
    mkdirSync(join(root, "art"), { recursive: true }); mkdirSync(source);
    writeFileSync(join(root, "art", "cover.png"), "png"); writeFileSync(join(source, "logo.webp"), "webp");
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? [root, source] : null);
    expect(control.imagePath(root, "art/cover.png")).toBe(join(root, "art", "cover.png"));
    expect(control.imagePath(root, "./art/../art/cover.png")).toBe(join(root, "art", "cover.png"));
    expect(control.imagePath(root, join(source, "logo.webp"))).toBe(join(source, "logo.webp"));
    expect(() => control.imagePath("/unregistered", "art/cover.png")).toThrow("project_not_open");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("refuses a project image outside, withheld, linked, missing or not an image", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-control-image-")));
  try {
    const root = join(dir, "repo");
    mkdirSync(join(root, ".env.d"), { recursive: true }); mkdirSync(join(root, "art")); mkdirSync(join(root, "folder.png"));
    writeFileSync(join(dir, "outside.png"), "png"); writeFileSync(join(root, ".env.d", "cover.png"), "png");
    writeFileSync(join(root, "art", "cover.png"), "png"); writeFileSync(join(root, "logo.svg"), "<svg/>");
    symlinkSync(join(root, "art", "cover.png"), join(root, "link.png"));
    symlinkSync(join(root, ".env.d"), join(root, "shown"));
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? [root] : null);
    expect(() => control.imagePath(root, "../outside.png")).toThrow("file_outside_project");
    expect(() => control.imagePath(root, join(dir, "outside.png"))).toThrow("file_outside_project");
    expect(() => control.imagePath(root, ".env.d/cover.png")).toThrow("file_withheld");
    expect(() => control.imagePath(root, "shown/cover.png")).toThrow("file_withheld");
    expect(() => control.imagePath(root, "link.png")).toThrow("file_link");
    expect(() => control.imagePath(root, "gone.png")).toThrow("file_missing");
    expect(() => control.imagePath(root, "logo.svg")).toThrow("image_unsupported");
    expect(() => control.imagePath(root, "folder.png")).toThrow("image_unsupported");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("refuses at the second check a project image that became a symbolic link meanwhile", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-control-image-")));
  try {
    const root = join(dir, "repo"), cover = join(root, "cover.png");
    mkdirSync(root); writeFileSync(cover, "png"); writeFileSync(join(dir, "secret.png"), "secret");
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? [root] : null);
    const path = control.imagePath(root, "cover.png");
    rmSync(cover); symlinkSync(join(dir, "secret.png"), cover);
    expect(() => control.imagePath(root, path)).toThrow("file_link");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A file that is there but cannot be read is not "gone" (POSTMORTEM 2026-12-06 recurrence).
it("refuses a project image it cannot reach as file_unreadable, not file_missing", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-control-image-")));
  const locked = join(dir, "repo", "locked");
  try {
    const root = join(dir, "repo");
    mkdirSync(locked, { recursive: true }); writeFileSync(join(locked, "cover.png"), "png"); chmodSync(locked, 0o000);
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? [root] : null);
    expect(() => control.imagePath(root, "locked/cover.png")).toThrow("file_unreadable");
    expect(() => control.imagePath(root, "gone/cover.png")).toThrow("file_missing");
  } finally { chmodSync(locked, 0o755); rmSync(dir, { recursive: true, force: true }); }
});

it("refuses a withheld project image as file_withheld even when its folder cannot be read or the path cannot be read at all", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-control-image-")));
  const locked = join(dir, "repo", ".git", "locked");
  try {
    const root = join(dir, "repo");
    mkdirSync(locked, { recursive: true }); writeFileSync(join(locked, "cover.png"), "png"); chmodSync(locked, 0o000);
    const store = new AttachmentStore(join(dir, "attachments"), { thumbnail: () => null, reencode: () => null });
    const control = new ControlAttachments(store, requested => requested === root ? [root] : null);
    expect(() => control.imagePath(root, ".git/locked/cover.png")).toThrow("file_withheld");
    expect(() => control.imagePath(root, ".env\0/cover.png")).toThrow("file_withheld");
    expect(() => control.imagePath(root, "a\0.svg")).toThrow("image_unsupported");
  } finally { chmodSync(locked, 0o755); rmSync(dir, { recursive: true, force: true }); }
});
