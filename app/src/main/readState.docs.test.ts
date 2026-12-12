import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { createLocalSeen } from "./canvasSeen";
import { GRACE_MS, readGitSignal } from "./gitSignal";
import { createReadState, parseMarkRead } from "./readState";
import { createFingerprints, docFingerprintOf, fingerprintOf } from "./seenFingerprint";
import { DOC_MAX_BYTES } from "./serve/docPage";
import type { CanvasRow, DocProblem, FolderEntry } from "./view";

// Documents follow the canvases' new and changed rule (canvasSeen.ts): the fingerprint is main's own read of the file
// (never the `.md` response record a canvas can forge with fetch), keyed by the canvas ID and the document's path from
// the canvas's folder, so moving a canvas with its documents lights nothing. Shown means shown in the panel, as main
// proves it (the window's document iframe committed that document's page).
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-read-docs-")));
let count = 0;
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function project(files: Record<string, string>): string {
  const root = join(tmp, `r${count++}`);
  mkdirSync(join(root, ".git/refs/heads"), { recursive: true });
  writeFileSync(join(root, ".git/HEAD"), "ref: refs/heads/main\n");
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  return root;
}
const write = (root: string, path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

type Docs = Record<string, (string | { path: string; problem: DocProblem })[]>;

function app() {
  const userData = join(tmp, `u${count++}`);
  mkdirSync(userData, { recursive: true });
  // `failing` stands in for a canvas-seen.json write that fails.
  let failing = false;
  const local = createLocalSeen(join(userData, "canvas-seen.json"), (file, text) => { if (failing) throw new Error("injected"); writeFileSync(file, text); });
  let entries: FolderEntry[] = [];
  let shownDoc: { root: string; canvas: string; doc: string } | null = null;
  let clock = 1_000_000;
  let timers: { at: number; run: () => void }[] = [];
  const fingerprints = createFingerprints();
  const state = createReadState({
    local,
    fingerprint: fingerprints.of,
    docFingerprint: (root, path) => fingerprints.ofDoc(join(root, path)),
    read: async (root, ids) => (await import("./seenRecords")).readSeen(root, ids),
    gitSignal: readGitSignal,
    entries: () => entries,
    shown: async () => null,
    shownDoc: async () => shownDoc,
    changed: () => {},
    problem: () => {},
    now: () => clock,
    after: (ms, run) => { const timer = { at: clock + ms, run }; timers.push(timer); return () => { timers = timers.filter(item => item !== timer); }; },
  });
  // Every canvas under .doan/canvases, its ID its file name unless `ids` renames it, with the documents `docs` binds.
  const list = async (root: string, docs: Docs, ids: Record<string, string> = {}) => {
    const names = readdirSync(join(root, ".doan/canvases"), { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".html")).sort();
    const canvases: CanvasRow[] = names.map(name => {
      const path = `.doan/canvases/${name}`, stem = basename(name, ".html");
      return { path, id: ids[stem] ?? stem, url: `http://x/${path}`, mtimeMs: statSync(join(root, path)).mtimeMs,
        docs: (docs[path] ?? []).map(doc => typeof doc === "string" ? { path: doc, title: basename(doc), url: `http://x/doc/${doc}` } : { path: doc.path, title: basename(doc.path), problem: doc.problem }) };
    });
    entries = [...entries.filter(item => item.path !== root), { path: root, kind: "list", canvases, servedRev: 0 }];
    state.listed(entries);
    await state.idle();
  };
  const advance = async (ms: number) => {
    clock += ms;
    for (const timer of timers.filter(item => item.at <= clock)) { timers = timers.filter(item => item !== timer); timer.run(); }
    await state.idle();
  };
  // Every document mark as `<canvas path> <doc path>: verdict`.
  const marks = (root: string) => {
    const entry = state.decorate(entries).find(item => item.path === root);
    return Object.fromEntries((entry?.kind === "list" ? entry.canvases : []).flatMap(row => (row.docs ?? []).flatMap(doc => doc.unseen ? [[`${row.path} ${doc.path}`, doc.unseen]] : [])));
  };
  // The panel shows `value`; the canvas page shows its canvas unless `covered` (the problem overlay: no canvas intent).
  const show = async (value: typeof shownDoc, covered = false) => {
    shownDoc = value;
    state.showing(value === null || covered ? null : { root: value.root, path: value.canvas });
    state.documentsChanged();
    await state.idle();
  };
  return { state, local, list, advance, marks, show, entries: () => entries, fail: (value: boolean) => { failing = value; } };
}

const CANVAS = ".doan/canvases/checkout.html";
const SPEC = ".doan/canvases/checkout.spec.md";
const NOTES = ".doan/canvases/checkout.notes.md";
const sha = (text: string) => docFingerprintOf(Buffer.from(text));

test("the first listing is the baseline; a document bound later lights new after the grace, an edit lights changed", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n", [NOTES]: "# Notes\n" });
  const { state, list, advance, marks, local, entries } = app();
  await list(root, { [CANVAS]: [SPEC] });
  expect(marks(root)).toEqual({});
  expect(local.root(root)?.docs).toEqual({ checkout: { "checkout.spec.md": { md: sha("# Spec\n") } } });
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  expect(marks(root)).toEqual({});
  await advance(GRACE_MS);
  expect(marks(root)).toEqual({ [`${CANVAS} ${NOTES}`]: "new" });
  write(root, SPEC, "# Spec 2\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed", [`${CANVAS} ${NOTES}`]: "new" });
  // The canvas itself stays seen: its own mark is apart from its documents'.
  const listed = state.decorate(entries()).find(item => item.path === root);
  expect(listed?.kind === "list" && listed.canvases.map(row => row.unseen)).toEqual([undefined]);
});

test("a document bound right after a branch switch lights nothing", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n" });
  const { state, list, advance, marks } = app();
  await list(root, { [CANVAS]: [] });
  writeFileSync(join(root, ".git/HEAD"), "ref: refs/heads/other\n");
  state.gitChanged(root);
  await list(root, { [CANVAS]: [SPEC] });
  await advance(GRACE_MS);
  expect(marks(root)).toEqual({});
});

test("shown in the open panel with main's proof is seen at the file's content; folded, another document or another canvas is not", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n", [NOTES]: "# Notes\n" });
  const { list, marks, show, local } = app();
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  write(root, SPEC, "# Spec 2\n");
  write(root, NOTES, "# Notes 2\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  await show(null);
  await show({ root, canvas: ".doan/canvases/other.html", doc: SPEC });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed", [`${CANVAS} ${NOTES}`]: "changed" });
  await show({ root, canvas: CANVAS, doc: NOTES });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
  expect(local.root(root)?.docs?.checkout?.["checkout.notes.md"]).toEqual({ md: sha("# Notes 2\n") });
  // While it stays shown, an edit is seen as the page draws it again.
  write(root, NOTES, "# Notes 3\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
});

test("a document the panel shows as a problem is never marked seen, and one over the size limit keeps its mark", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n", [NOTES]: "# Notes\n" });
  const { list, marks, show } = app();
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  write(root, SPEC, "# Spec 2\n");
  rmSync(join(root, NOTES));
  await list(root, { [CANVAS]: [SPEC, { path: NOTES, problem: "missing" }] });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
  await show({ root, canvas: CANVAS, doc: NOTES });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
  // Over DOC_MAX_BYTES the file is not hashed: the changed mark stays, shown or not.
  write(root, SPEC, "x".repeat(DOC_MAX_BYTES + 1));
  await list(root, { [CANVAS]: [SPEC, { path: NOTES, problem: "missing" }] });
  await show({ root, canvas: CANVAS, doc: SPEC });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
});

test("moving a canvas with its documents lights nothing; a shared document left where it was reads as newly bound", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n", ".doan/assets/shared.md": "# Shared\n" });
  const { list, advance, marks } = app();
  await list(root, { [CANVAS]: [SPEC, ".doan/assets/shared.md"] });
  mkdirSync(join(root, ".doan/canvases/03-checkout"), { recursive: true });
  renameSync(join(root, CANVAS), join(root, ".doan/canvases/03-checkout/checkout.html"));
  renameSync(join(root, SPEC), join(root, ".doan/canvases/03-checkout/checkout.spec.md"));
  await list(root, { ".doan/canvases/03-checkout/checkout.html": [".doan/canvases/03-checkout/checkout.spec.md", ".doan/assets/shared.md"] });
  await advance(GRACE_MS);
  // The shared document's path from the canvas's folder changed: a limit (handoff), it reads as newly bound.
  expect(marks(root)).toEqual({ [".doan/canvases/03-checkout/checkout.html .doan/assets/shared.md"]: "new" });
});

test("Mark all as read marks a canvas's documents at the content judged, even when the canvas itself is seen", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n" });
  const { state, list, marks, local } = app();
  await list(root, { [CANVAS]: [SPEC] });
  write(root, SPEC, "# Spec 2\n");
  await list(root, { [CANVAS]: [SPEC] });
  expect(await state.markRead(root, [{ path: CANVAS }])).toEqual([]);
  expect(marks(root)).toEqual({});
  expect(local.root(root)?.docs?.checkout?.["checkout.spec.md"]).toEqual({ md: sha("# Spec 2\n") });
});

test("an explicit mark-read marks documents only at their inspected content", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n", [NOTES]: "# Notes\n" });
  const { state, list, marks } = app();
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  write(root, SPEC, "# Spec 2\n");
  write(root, NOTES, "# Notes 2\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  const html = fingerprintOf(readFileSync(join(root, CANVAS)), CANVAS);
  write(root, NOTES, "# Notes 3\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  expect(await state.markInspected(root, CANVAS, html, [{ path: SPEC, fingerprint: sha("# Spec 2\n") }, { path: NOTES, fingerprint: sha("# Notes 2\n") }])).toBe("marked");
  expect(marks(root)).toEqual({ [`${CANVAS} ${NOTES}`]: "changed" });
});

// Fix round 2 (task 19 review).
test("a document under the problem overlay is never recorded seen", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n" });
  const { list, marks, show } = app();
  await list(root, { [CANVAS]: [SPEC] });
  write(root, SPEC, "# Spec 2\n");
  await list(root, { [CANVAS]: [SPEC] });
  await show({ root, canvas: CANVAS, doc: SPEC }, true);
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
  // The overlay lifts: the canvas page shows the canvas again, and the panel's document is seen.
  await show({ root, canvas: CANVAS, doc: SPEC });
  expect(marks(root)).toEqual({});
});

test("Mark all as read and an explicit mark-read clear a problem or over-limit document's dot, recording nothing", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n" });
  const { state, list, advance, marks, local } = app();
  await list(root, { [CANVAS]: [SPEC] });
  // Bound before its file exists: new, as a problem document.
  await list(root, { [CANVAS]: [SPEC, { path: NOTES, problem: "missing" }] });
  await advance(GRACE_MS);
  // Changed, then grown past the limit: unreadable content keeps the changed dot.
  write(root, SPEC, "# Spec 2\n");
  await list(root, { [CANVAS]: [SPEC, { path: NOTES, problem: "missing" }] });
  write(root, SPEC, "x".repeat(DOC_MAX_BYTES + 1));
  await list(root, { [CANVAS]: [SPEC, { path: NOTES, problem: "missing" }] });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed", [`${CANVAS} ${NOTES}`]: "new" });
  expect(await state.markRead(root, [{ path: CANVAS }])).toEqual([]);
  expect(marks(root)).toEqual({});
  expect(local.root(root)?.docs?.checkout).toBeUndefined();
  // Readable again: the next listing is its baseline, no dot.
  write(root, NOTES, "# Notes\n");
  write(root, SPEC, "# Spec 3\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  await advance(GRACE_MS);
  expect(marks(root)).toEqual({});
  expect(local.root(root)?.docs?.checkout).toEqual({ "checkout.spec.md": { md: sha("# Spec 3\n") }, "checkout.notes.md": { md: sha("# Notes\n") } });
  // An explicit mark-read clears a problem document's dot too.
  write(root, SPEC, "# Spec 4\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  write(root, SPEC, "x".repeat(DOC_MAX_BYTES + 1));
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
  const html = fingerprintOf(readFileSync(join(root, CANVAS)), CANVAS);
  expect(await state.markInspected(root, CANVAS, html, [])).toBe("marked");
  expect(marks(root)).toEqual({});
});

test("a failed Mark all as read returns each document's judged version, and its Retry records only that content", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n", [NOTES]: "# Notes\n" });
  const { state, list, marks, fail } = app();
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  write(root, SPEC, "# Spec 2\n");
  write(root, NOTES, "# Notes 2\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  fail(true);
  const failed = await state.markRead(root, [{ path: CANVAS }]);
  expect(failed).toEqual([{ path: CANVAS, docs: [{ path: SPEC, hash: sha("# Spec 2\n") }, { path: NOTES, hash: sha("# Notes 2\n") }] }]);
  fail(false);
  write(root, SPEC, "# Spec 3\n");
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  expect(await state.markRead(root, failed as never)).toEqual([]);
  // The edit after the click stays unread; the unchanged document is read.
  expect(marks(root)).toEqual({ [`${CANVAS} ${SPEC}`]: "changed" });
});

test("Mark all as read skips a document with no dot yet (still in its grace)", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n", [NOTES]: "# Notes\n" });
  const { state, list, advance, marks } = app();
  await list(root, { [CANVAS]: [SPEC] });
  await list(root, { [CANVAS]: [SPEC, NOTES] });
  expect(await state.markRead(root, [{ path: CANVAS }])).toEqual([]);
  await advance(GRACE_MS);
  expect(marks(root)).toEqual({ [`${CANVAS} ${NOTES}`]: "new" });
});

test("a git change settles a pending document at once, as a canvas", async () => {
  const root = project({ [CANVAS]: "<p>c</p>", [SPEC]: "# Spec\n" });
  const { state, list, local } = app();
  await list(root, { [CANVAS]: [] });
  await list(root, { [CANVAS]: [SPEC] });
  expect(local.root(root)?.docs?.checkout?.["checkout.spec.md"]).toBeUndefined();
  // The checkout's HEAD lands after its working tree.
  writeFileSync(join(root, ".git/HEAD"), "ref: refs/heads/other\n");
  state.gitChanged(root);
  await state.idle();
  expect(local.root(root)?.docs?.checkout?.["checkout.spec.md"]).toEqual({ md: sha("# Spec\n") });
});

// POSTMORTEM 2026-11-30: input the app does not size. Quadratic work here takes many seconds.
test("10,000 canvases with documents are judged and marked read in linear time", async () => {
  const local = createLocalSeen(join(tmp, `big${count++}.json`));
  let entries: FolderEntry[] = [];
  let version = "a";
  const state = createReadState({
    local, fingerprint: async (_root, path) => ({ fingerprint: `sha256:${"0".repeat(64)}`, raw: path }),
    docFingerprint: async (_root, path) => `sha256:${(version === "a" ? "a" : path.length % 2 ? "b" : "a").repeat(64)}`,
    read: async () => ({ dir: "absent", marker: { kind: "absent" }, records: new Map() }), gitSignal: () => "", entries: () => entries,
    shown: async () => null, changed: () => {}, problem: () => {}, now: () => 0, after: () => () => {},
  });
  const canvases: CanvasRow[] = Array.from({ length: 10_000 }, (_, i) => ({
    path: `.doan/canvases/c${i}.html`, id: `c${i}`, url: `u${i}`,
    docs: [{ path: `.doan/canvases/c${i}.spec.md`, title: "s", url: `d${i}` }, { path: `.doan/canvases/c${i}.notes.md`, title: "n", url: `n${i}` }],
  }));
  const started = performance.now();
  entries = [{ path: "/big", kind: "list", canvases, servedRev: 0 }];
  state.listed(entries); await state.idle();
  version = "b";
  entries = [{ path: "/big", kind: "list", canvases: [...canvases], servedRev: 1 }];
  state.listed(entries); await state.idle();
  const listed = state.decorate(entries)[0]!;
  expect(listed.kind === "list" && listed.canvases.filter(row => row.docs?.some(doc => doc.unseen)).length).toBeGreaterThan(0);
  expect(await state.markRead("/big", canvases.map(row => ({ path: row.path })))).toEqual([]);
  expect(performance.now() - started).toBeLessThan(8_000);
});

test("a Mark all as read Retry's document versions are parsed strictly", () => {
  const docs = [{ path: SPEC, hash: "h" }, { path: NOTES }];
  expect(parseMarkRead({ root: "/r", canvases: [{ path: CANVAS, docs }, { path: "b", hash: "x", docs: [] }], conversations: [] }))
    .toEqual({ root: "/r", canvases: [{ path: CANVAS, docs }, { path: "b", hash: "x", docs: [] }], conversations: [] });
  for (const bad of [{ path: CANVAS, docs: {} }, { path: CANVAS, docs: [{ path: 1 }] }, { path: CANVAS, docs: [{ path: SPEC, hash: 1 }] }, { path: CANVAS, docs: [{ path: SPEC, x: 1 }] },
    { path: CANVAS, docs: Array.from({ length: 33 }, (_, i) => ({ path: `${i}.md` })) }]) expect(parseMarkRead({ root: "/r", canvases: [bad], conversations: [] }), JSON.stringify(bad).slice(0, 60)).toBeNull();
});
