import { absorbFirst, convertRaw, judge, markRead as markReadRecord, markShown, migrateRoot, uniqueIds, type CanvasRecord, type DocRecord, type LocalSeen, type RootRecord, type SeenRow, type Verdict } from "./canvasSeen";
import type { HtmlFingerprint } from "./seenFingerprint";
import { GRACE_MS, settlePending, type GitSignalEntry, type Pending } from "./gitSignal";
import { validCanvasId, type SeenSnapshot } from "./seenRecords";
import type { CanvasRow, FolderEntry, ReadStateProblem } from "./view";

// Each listed canvas's verdict from its fingerprint and this device's record; nothing under the root is ever written.
// The first listing is the baseline; a later ID waits GRACE_MS and lights as new unless git or the canvas page explain it.

export interface ReadStateDeps {
  local: LocalSeen;
  fingerprint(root: string, path: string): Promise<HtmlFingerprint | null>;
  // The root's former shared records, read once for its migration (seenRecords.ts readSeen).
  read(root: string, ids: Iterable<string>): Promise<SeenSnapshot>;
  // The root's git signal now (gitSignal.ts readGitSignal).
  gitSignal(root: string): string;
  entries(): readonly FolderEntry[];
  // The hash of the bytes the canvas page shows for this row, or null while that is not proven (seenProof.ts).
  shown(root: string, row: CanvasRow): Promise<string | null>;
  // A bound document's fingerprint by its listed path (seenFingerprint.ts ofDoc), null when it cannot be read or is
  // larger than the panel shows. None by default.
  docFingerprint?(root: string, path: string): Promise<string | null>;
  // The document the main window's open panel shows, as main proves it (its document iframe committed that page), or null.
  shownDoc?(): Promise<{ root: string; canvas: string; doc: string } | null>;
  // The rows' marks moved: send the list again.
  changed(): void;
  // A failure found while the person did not ask for it, for the window to toast when it is on that project.
  problem(root: string, problem: ReadStateProblem): void;
  // The clock and the timer of the grace; real ones unless a test stands in.
  now?(): number;
  after?(ms: number, run: () => void): () => void;
}

export interface ReadState {
  // Records only this inspected fingerprint, without navigating or claiming visible-document proof; with `docs`, each
  // document whose file still holds its inspected fingerprint too.
  markInspected(root: string, path: string, fingerprint: string, docs?: readonly { path: string; fingerprint: string }[]): Promise<"marked" | "changed" | "missing" | "failed">;
  // The entries with `unseen` and `saveFailed` from the last verdicts. Synchronous: verdicts are worked out after each
  // listing and `changed` says when they moved.
  decorate(entries: readonly FolderEntry[]): FolderEntry[];
  // The shell's list changed: works out the verdicts of each listed root that changed, and forgets roots that left.
  listed(entries: readonly FolderEntry[]): void;
  // The root's gitdir HEAD, FETCH_HEAD or ORIG_HEAD changed (watch.ts `git`).
  gitChanged(root: string): void;
  // `{root, path}` while the canvas page is meant to show that canvas, null when it stops. False for a bad value.
  showing(value: unknown): boolean;
  // Something the visible proof reads moved.
  documentsChanged(): void;
  // `{root, path?}`: Retry, or re-entering the project. Tries the failed writes again; resolves to what still fails (the
  // canvas's own failure first when `path` is given), or null. False for a bad value.
  retry(value: unknown): Promise<ReadStateProblem | null | false>;
  // Mark all as read for the root's `canvases`, apart from the canvas page's proof: each still unread canvas is recorded at
  // the content judged, or at `hash` (a retry's) while the file still holds it. Resolves to the canvases left unread with
  // the content to retry, or false for a root that is not registered.
  markRead(root: string, canvases: readonly ReadTarget[]): Promise<ReadTarget[] | false>;
  // Resolves once no read-state work is queued (tests).
  idle(): Promise<void>;
}
// `docs`: a Retry's documents, each at the content judged at the click (`hash`), or without one a document that had none
// (a problem or over-limit document, whose dot Mark all as read clears).
export interface ReadTarget { path: string; hash?: string; docs?: DocVersion[] }
export interface DocVersion { path: string; hash?: string }
export interface EndingTarget { conversationId: string; seq?: number }
export interface MarkReadRequest { root: string; canvases: ReadTarget[]; conversations: EndingTarget[] }

type ListEntry = Extract<FolderEntry, { kind: "list" }>;
interface Failure { kind: "save" | "id"; hash: string }
interface Run {
  queue: Promise<void>;
  evaluateQueued: boolean;
  listedEntry?: ListEntry;
  judged: boolean;
  rows: Map<string, { verdict: Verdict | undefined; fingerprint: string | null }>;
  // The first listing since start or registration was taken as the baseline.
  absorbed: boolean;
  // IDs without a record that count as seen once their content can be read: listed by the first listing while their
  // HTML could not be read or their ID was shared, or brought by git while unreadable. Never treated as appearing.
  baseline: Set<string>;
  pending: Map<string, Pending>;
  // The git signal as observed, oldest first (settlePending).
  history: GitSignalEntry[];
  timer?: { at: number; cancel: () => void } | undefined;
  failures: Map<string, Failure>;
  // Documents, as canvases above but keyed `<canvas ID>\n<path from the canvas's folder>`; `docs` by canvas path, then
  // document path.
  docs: Map<string, Map<string, { verdict: Verdict | undefined; fingerprint: string | null }>>;
  docBaseline: Set<string>;
  docPending: Map<string, Pending>;
}
// The canvas page's current canvas. `failed`: a write for it failed in this showing, so it is not tried again until the
// canvas is shown again or Retry.
interface Intent { root: string; path: string; failed: boolean }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const recordOf = (record: RootRecord, id: string): CanvasRecord | undefined => Object.hasOwn(record.canvases, id) ? record.canvases[id] : undefined;
const withRecord = (record: RootRecord, id: string, value: CanvasRecord): RootRecord => ({ ...record, canvases: { ...record.canvases, [id]: value } });
// A document's key under its canvas ID: its path from the canvas's folder, which a move of both keeps. Listed paths are
// repo-relative with `/` on every platform.
function docKey(canvas: string, doc: string): string {
  const from = canvas.split("/").slice(0, -1), to = doc.split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...Array<string>(from.length - same).fill(".."), ...to.slice(same)].join("/");
}
const docRecordOf = (record: RootRecord, id: string, key: string): DocRecord | undefined => {
  const docs = record.docs && Object.hasOwn(record.docs, id) ? record.docs[id] : undefined;
  return docs && Object.hasOwn(docs, key) ? docs[key] : undefined;
};
// Many document writes at once, each canvas's map copied once: linear in the writes (POSTMORTEM 2026-11-30). `null`
// removes the record. The same record when there is nothing to write.
type DocWrite = { id: string; key: string; value: DocRecord | null };
function withDocs(record: RootRecord, writes: readonly DocWrite[]): RootRecord {
  if (writes.length === 0) return record;
  const docs: Record<string, Record<string, DocRecord>> = { ...record.docs };
  const copied = new Set<string>();
  for (const { id, key, value } of writes) {
    if (!copied.has(id)) { docs[id] = { ...(Object.hasOwn(docs, id) ? docs[id] : {}) }; copied.add(id); }
    if (value === null) delete docs[id]![key];
    else docs[id]![key] = value;
  }
  for (const id of copied) if (Object.keys(docs[id]!).length === 0) delete docs[id];
  const next: RootRecord = { ...record, docs };
  if (Object.keys(docs).length === 0) delete next.docs;
  return next;
}
interface DocSeenRow { canvas: string; id: string | undefined; path: string; key: string; fingerprint: string | null }

const MAX_TARGETS = 10_000;
// As the listing's cap on a canvas's documents (view.ts docRows).
const MAX_DOCS = 32;
// A Mark all as read request from the window, or null.
export function parseMarkRead(value: unknown): MarkReadRequest | null {
  if (!isObject(value) || typeof value.root !== "string" || !Array.isArray(value.canvases) || !Array.isArray(value.conversations) || Object.keys(value).length !== 3) return null;
  if (value.canvases.length > MAX_TARGETS || value.conversations.length > MAX_TARGETS) return null;
  const canvases: ReadTarget[] = [], conversations: EndingTarget[] = [];
  for (const item of value.canvases as unknown[]) {
    if (!isObject(item) || typeof item.path !== "string" || (item.hash !== undefined && typeof item.hash !== "string")
      || Object.keys(item).length !== 1 + (item.hash === undefined ? 0 : 1) + (item.docs === undefined ? 0 : 1)) return null;
    const target: ReadTarget = typeof item.hash === "string" ? { path: item.path, hash: item.hash } : { path: item.path };
    if (item.docs !== undefined) {
      if (!Array.isArray(item.docs) || item.docs.length > MAX_DOCS) return null;
      const docs: DocVersion[] = [];
      for (const doc of item.docs as unknown[]) {
        if (!isObject(doc) || typeof doc.path !== "string" || (doc.hash !== undefined && typeof doc.hash !== "string") || Object.keys(doc).length !== (doc.hash === undefined ? 1 : 2)) return null;
        docs.push(typeof doc.hash === "string" ? { path: doc.path, hash: doc.hash } : { path: doc.path });
      }
      target.docs = docs;
    }
    canvases.push(target);
  }
  for (const item of value.conversations as unknown[]) {
    if (!isObject(item) || typeof item.conversationId !== "string" || Object.keys(item).length !== (item.seq === undefined ? 1 : 2)) return null;
    if (item.seq !== undefined && (typeof item.seq !== "number" || !Number.isSafeInteger(item.seq) || item.seq < 0)) return null;
    conversations.push(typeof item.seq === "number" ? { conversationId: item.conversationId, seq: item.seq } : { conversationId: item.conversationId });
  }
  return { root: value.root, canvases, conversations };
}

// Owns canvas read fingerprints and pending display proofs without marking later edits as read.
export function createReadState(deps: ReadStateDeps): ReadState {
  const now = deps.now ?? Date.now;
  const after = deps.after ?? ((ms, run) => {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  });
  const runs = new Map<string, Run>();
  let intent: Intent | null = null;
  let marking: Promise<void> | null = null;
  let markAgain = false;
  // canvas-seen.json's own problem, told once: the answer to the first project entry or Retry that has nothing of its own.
  let fileProblem: ReadStateProblem | undefined = deps.local.problem === "newer" ? { kind: "unsupported" } : deps.local.problem === "corrupt" ? { kind: "records" } : undefined;

  const listEntry = (root: string): ListEntry | undefined => {
    const entry = deps.entries().find(item => item.path === root);
    return entry?.kind === "list" ? entry : undefined;
  };
  const runOf = (root: string): Run => {
    let run = runs.get(root);
    if (!run) {
      run = { queue: Promise.resolve(), evaluateQueued: false, judged: false, rows: new Map(), absorbed: false, baseline: new Set(), pending: new Map(), history: [], failures: new Map(), docs: new Map(), docBaseline: new Set(), docPending: new Map() };
      runs.set(root, run);
    }
    return run;
  };
  const enqueue = (root: string, task: () => Promise<void>): Promise<void> => {
    const run = runOf(root);
    const next = run.queue.then(task).catch((error: unknown) => { console.error("doan: read state failed", error); });
    run.queue = next;
    return next;
  };

  // A save failure describes the content that was shown: it stays while the canvas stays shown; after that, once the
  // file holds other content, the dot is a change again.
  const marks = (run: Run, root: string, path: string): { unseen?: "new" | "changed"; saveFailed?: "save" | "id" } => {
    const state = run.rows.get(path);
    const unseen = state?.verdict === "new" || state?.verdict === "changed" ? state.verdict : undefined;
    if (!unseen) return {};
    const failure = run.failures.get(path);
    const stillShown = intent?.failed === true && intent.root === root && intent.path === path;
    if (failure?.kind === "id" || (failure?.kind === "save" && (stillShown || failure.hash === state?.fingerprint))) return { unseen, saveFailed: failure.kind };
    return { unseen };
  };
  const docMark = (run: Run, canvas: string, doc: string): "new" | "changed" | undefined => {
    const verdict = run.docs.get(canvas)?.get(doc)?.verdict;
    return verdict === "new" || verdict === "changed" ? verdict : undefined;
  };
  const decoration = (run: Run, root: string) => JSON.stringify([...run.rows.keys()].map(path => [path, marks(run, root, path), [...run.docs.get(path)?.keys() ?? []].map(doc => docMark(run, path, doc) ?? "")]));
  // Moves the canvas page's current canvas, telling the window when that ends a failed showing's failure dot. Only the
  // old canvas's root can move: a new or cleared showing has failed nothing yet.
  const moveIntent = (change: () => void) => {
    const root = intent?.root;
    const run = root === undefined ? undefined : runs.get(root);
    const before = run?.judged ? decoration(run, root!) : null;
    change();
    if (run?.judged && decoration(run, root!) !== before) deps.changed();
  };

  const lastOf = (run: Run, row: SeenRow): Verdict | undefined => run.rows.get(row.path)?.verdict;

  // Appends the git signal when it moved; true if it did.
  const observeGit = (run: Run, root: string, at: number): boolean => {
    const signal = deps.gitSignal(root);
    if (run.history.at(-1)?.signal === signal) return false;
    run.history.push({ at, signal });
    return true;
  };
  // Keeps what a later settle can still compare with: the entries from GRACE_MS before the oldest pending ID (or now),
  // and the one entry before them, the value a change in that window is compared against.
  const pruneHistory = (run: Run, at: number) => {
    const from = Math.min(at, ...[...run.pending.values(), ...run.docPending.values()].map(item => item.appearedAt)) - GRACE_MS;
    let keep = 0;
    for (let i = 0; i < run.history.length; i++) if (run.history[i]!.at < from) keep = i;
    run.history.splice(0, keep);
  };
  // Runs the root's evaluation again when its oldest pending ID's grace ends.
  const armTimer = (run: Run, root: string, at: number) => {
    const waiting = [...run.pending.values(), ...run.docPending.values()];
    const due = waiting.length === 0 ? undefined : Math.min(...waiting.map(item => item.appearedAt)) + GRACE_MS;
    if (run.timer?.at === due) return;
    run.timer?.cancel();
    run.timer = undefined;
    if (due === undefined) return;
    run.timer = { at: due, cancel: after(Math.max(0, due - at), () => { if (runs.get(root) === run) { run.timer = undefined; evaluateSoon(root); } }) };
  };

  // Inside the root's queue.
  const evaluate = async (root: string): Promise<void> => {
    const entry = listEntry(root);
    const run = runs.get(root);
    if (!entry || !run) return;
    const rows: SeenRow[] = await Promise.all(entry.canvases.map(async row => {
      const read = row.error ? null : await deps.fingerprint(root, row.path);
      return { path: row.path, id: row.id, mtimeMs: row.mtimeMs, fingerprint: read?.fingerprint ?? null, raw: read?.raw ?? null };
    }));
    const docFingerprint = deps.docFingerprint;
    const docRows: DocSeenRow[] = (await Promise.all(entry.canvases.map(row => Promise.all((row.docs ?? []).map(async (doc): Promise<DocSeenRow> => ({
      canvas: row.path, id: row.id, path: doc.path, key: docKey(row.path, doc.path),
      // A document the listing finds a problem with shows nothing of its content: it is never read, so it keeps its mark.
      fingerprint: doc.problem !== undefined || docFingerprint === undefined ? null : await docFingerprint(root, doc.path),
    })))))).flat();
    if (runs.get(root) !== run) return;
    const stored = deps.local.root(root);
    let record: RootRecord = stored ?? { canvases: {} };
    if (!record.migrated) {
      // Once per root. Only a root this device knew under an older Doan carries its shared records over; any other is a
      // first registration and its `.doan/seen/` is never read.
      const v2 = record.v2;
      if (v2) {
        const snapshot = await deps.read(root, uniqueIds(rows));
        if (runs.get(root) !== run) return;
        record = migrateRoot(v2, snapshot, rows, row => lastOf(run, row) ?? (row.id === undefined ? undefined : v2.known[row.id]));
      } else record = { migrated: true, canvases: record.canvases, ...(record.docs ? { docs: record.docs } : {}) };
    }
    record = convertRaw(record, rows);
    const at = now();
    observeGit(run, root, at);
    const ids = uniqueIds(rows);
    const firstListing = !run.absorbed;
    if (!run.absorbed) {
      record = absorbFirst(record, rows);
      run.absorbed = true;
      for (const row of rows) if (validCanvasId(row.id) && !recordOf(record, row.id)) run.baseline.add(row.id);
    } else {
      for (const row of rows) {
        const id = row.id;
        if (id === undefined || !ids.has(id) || recordOf(record, id) || run.pending.has(id)) continue;
        if (!run.baseline.has(id)) run.pending.set(id, { appearedAt: at });
        else if (row.fingerprint !== null) {
          record = withRecord(record, id, { html: row.fingerprint });
          run.baseline.delete(id);
        }
      }
    }
    for (const [id, pending] of run.pending) {
      // Gone, shared with another canvas, or recorded meanwhile (shown): no longer waiting.
      if (!ids.has(id) || recordOf(record, id)) { run.pending.delete(id); continue; }
      const outcome = settlePending(pending, run.history, at);
      if (outcome === "pending") continue;
      run.pending.delete(id);
      const fingerprint = rows.find(row => row.id === id)!.fingerprint;
      if (outcome === "new") record = withRecord(record, id, { unseen: "new" });
      else if (fingerprint !== null) record = withRecord(record, id, { html: fingerprint });
      else run.baseline.add(id);
    }
    // Documents, by the same rule: the first listing is the baseline, a later one waits its grace unless git explains it.
    // Every lookup by slot from one map, every write at once: linear in the documents.
    const bySlot = new Map<string, DocSeenRow & { id: string }>();
    for (const doc of docRows) if (doc.id !== undefined && ids.has(doc.id)) bySlot.set(`${doc.id}\n${doc.key}`, doc as DocSeenRow & { id: string });
    const docWrites: DocWrite[] = [];
    for (const [slot, doc] of bySlot) {
      if (docRecordOf(record, doc.id, doc.key) || run.docPending.has(slot)) continue;
      if (firstListing || run.docBaseline.has(slot)) {
        if (doc.fingerprint !== null) { docWrites.push({ id: doc.id, key: doc.key, value: { md: doc.fingerprint } }); run.docBaseline.delete(slot); }
        else run.docBaseline.add(slot);
      } else run.docPending.set(slot, { appearedAt: at });
    }
    for (const [slot, pending] of run.docPending) {
      const doc = bySlot.get(slot);
      if (!doc || docRecordOf(record, doc.id, doc.key)) { run.docPending.delete(slot); continue; }
      const outcome = settlePending(pending, run.history, at);
      if (outcome === "pending") continue;
      run.docPending.delete(slot);
      if (outcome === "new") docWrites.push({ id: doc.id, key: doc.key, value: { unseen: "new" } });
      else if (doc.fingerprint !== null) docWrites.push({ id: doc.id, key: doc.key, value: { md: doc.fingerprint } });
      else run.docBaseline.add(slot);
    }
    record = withDocs(record, docWrites);
    pruneHistory(run, at);
    armTimer(run, root, at);
    // A record this device cannot save stays in memory for the run: the next run's first listing is a baseline again.
    if (record !== stored) deps.local.set(root, record);
    const verdicts = judge(record, rows, row => lastOf(run, row));
    const before = run.judged ? decoration(run, root) : null;
    run.rows = new Map(rows.map(row => [row.path, { verdict: verdicts.get(row.path), fingerprint: row.fingerprint }]));
    const lastDocs = run.docs;
    run.docs = new Map();
    for (const doc of docRows) {
      const last = lastDocs.get(doc.canvas)?.get(doc.path)?.verdict;
      const kept = doc.id !== undefined && ids.has(doc.id) ? docRecordOf(record, doc.id, doc.key) : undefined;
      const unique = doc.id !== undefined && ids.has(doc.id);
      // Like a canvas: no unique ID or unreadable content keeps the last verdict; no record yet (pending) shows nothing.
      const verdict: Verdict | undefined = !unique ? last : kept === undefined ? undefined : "unseen" in kept ? "new"
        : doc.fingerprint === null ? last : doc.fingerprint === kept.md ? "seen" : "changed";
      let canvasDocs = run.docs.get(doc.canvas);
      if (!canvasDocs) { canvasDocs = new Map(); run.docs.set(doc.canvas, canvasDocs); }
      canvasDocs.set(doc.path, { verdict, fingerprint: doc.fingerprint });
    }
    run.judged = true;
    for (const path of [...run.failures.keys()]) if (run.rows.get(path)?.verdict === "seen") run.failures.delete(path);
    if (before !== decoration(run, root)) deps.changed();
    void tryMark();
  };

  function evaluateSoon(root: string): void {
    const run = runOf(root);
    if (run.evaluateQueued) return;
    run.evaluateQueued = true;
    void enqueue(root, async () => {
      run.evaluateQueued = false;
      await evaluate(root);
    });
  }

  // Records `hash` as shown for the canvas at `path`, inside the root's queue; true once it is recorded. Only a still-unseen
  // canvas carries a failure: a canvas already seen (a stale screen) or still in its grace gets no new dot.
  const mark = async (root: string, path: string, hash: string, quiet: boolean, session: Intent | null): Promise<boolean> => {
    const entry = listEntry(root);
    const run = runs.get(root);
    const row = entry?.canvases.find(item => item.path === path);
    const record = deps.local.root(root);
    if (!entry || !run || !row || !record) return false;
    const unseen = marks(run, root, path).unseen !== undefined;
    const fail = (failure: Failure) => {
      const before = decoration(run, root);
      if (session) session.failed = true;
      if (!unseen) return;
      run.failures.set(path, failure);
      if (before !== decoration(run, root)) deps.changed();
      if (!quiet) deps.problem(root, failure.kind === "id" ? { kind: "id", path } : { kind: "save", path });
    };
    if (row.id === undefined || !uniqueIds(entry.canvases).has(row.id)) {
      if (unseen) fail({ kind: "id", hash });
      return false;
    }
    const next = markShown(record, row, hash, entry.canvases);
    if (next !== record && !deps.local.commit(root, next)) {
      fail({ kind: "save", hash });
      return false;
    }
    run.pending.delete(row.id);
    run.baseline.delete(row.id);
    run.failures.delete(path);
    await evaluate(root);
    return true;
  };

  const markOnce = async (): Promise<void> => {
    const current = intent;
    if (!current || current.failed) return;
    const entry = listEntry(current.root);
    const run = runs.get(current.root);
    const row = entry?.canvases.find(item => item.path === current.path);
    if (!entry || !run?.judged || !row) return;
    const hash = await deps.shown(current.root, row);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- a failed write can set intent.failed while the proof is read
    if (!hash || intent !== current || current.failed) return;
    const record = deps.local.root(current.root);
    const kept = record && row.id !== undefined && uniqueIds(entry.canvases).has(row.id) ? recordOf(record, row.id) : undefined;
    const stored = kept && "html" in kept ? kept.html : undefined;
    // The record already holds what the disk holds and the page is behind it: the reload records nothing new.
    if (stored === hash || (stored !== undefined && stored === run.rows.get(row.path)?.fingerprint)) return;
    await enqueue(current.root, async () => { await mark(current.root, current.path, hash, false, current); });
  };

  // The document the open panel shows, proven by main, is recorded at the content main read from its file: what the page
  // draws while the file moves on is drawn again at once, so the disk's content is the one the person sees.
  const markDocOnce = async (): Promise<void> => {
    const shown = await deps.shownDoc?.();
    // The canvas page must mean to show that canvas: under the problem overlay it shows none, and neither does the panel.
    if (!shown || intent?.root !== shown.root || intent.path !== shown.canvas) return;
    const entry = listEntry(shown.root), run = runs.get(shown.root);
    const row = entry?.canvases.find(item => item.path === shown.canvas);
    const doc = row?.docs?.find(item => item.path === shown.doc);
    const state = run?.docs.get(shown.canvas)?.get(shown.doc);
    if (!entry || !run?.judged || !row || !doc || !state || state.verdict === "seen" || state.fingerprint === null) return;
    const fingerprint = state.fingerprint;
    await enqueue(shown.root, async () => {
      const record = deps.local.root(shown.root);
      if (!record || row.id === undefined || !uniqueIds(entry.canvases).has(row.id) || run.docs.get(shown.canvas)?.get(shown.doc)?.fingerprint !== fingerprint) return;
      const key = docKey(row.path, doc.path);
      // A failed save keeps the dot; the next proof tries again.
      if (!deps.local.commit(shown.root, withDocs(record, [{ id: row.id, key, value: { md: fingerprint } }]))) return;
      run.docPending.delete(`${row.id}\n${key}`);
      run.docBaseline.delete(`${row.id}\n${key}`);
      await evaluate(shown.root);
    });
  };

  // One pass at a time; a call during a pass runs one more pass after it, so the latest proof is never missed.
  function tryMark(): Promise<void> {
    if (marking) {
      markAgain = true;
      return marking;
    }
    marking = (async () => {
      try {
        do {
          markAgain = false;
          await markOnce();
          await markDocOnce();
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- tryMark() sets this while markOnce awaits
        } while (markAgain);
      } finally {
        marking = null;
      }
    })();
    return marking;
  }

  // The writes that read a canvas's documents: each with a dot (new or changed) at the content judged, or only those
  // `versions` names at that content (a Retry, or an explicit mark-read's inspected content). A document with a dot and no
  // content to judge (a problem or over-limit document) loses its record and its dot: its next readable listing is its
  // baseline. Documents with no dot yet (in their grace) are left alone. `versions` gives back what was taken, for a Retry.
  const readDocs = (run: Run, row: CanvasRow, ids: ReadonlySet<string>, wanted?: ReadonlyMap<string, string | undefined>): { writes: DocWrite[]; settled: string[]; cleared: string[]; versions: DocVersion[] } => {
    const out = { writes: [] as DocWrite[], settled: [] as string[], cleared: [] as string[], versions: [] as DocVersion[] };
    if (row.id === undefined || !ids.has(row.id)) return out;
    for (const doc of row.docs ?? []) {
      const state = run.docs.get(row.path)?.get(doc.path);
      if (state?.verdict !== "new" && state?.verdict !== "changed") continue;
      const fingerprint = state.fingerprint ?? undefined;
      if (wanted !== undefined && (!wanted.has(doc.path) || wanted.get(doc.path) !== fingerprint)) continue;
      const key = docKey(row.path, doc.path), slot = `${row.id}\n${key}`;
      if (fingerprint === undefined) { out.writes.push({ id: row.id, key, value: null }); out.cleared.push(slot); out.versions.push({ path: doc.path }); }
      else { out.writes.push({ id: row.id, key, value: { md: fingerprint } }); out.settled.push(slot); out.versions.push({ path: doc.path, hash: fingerprint }); }
    }
    return out;
  };
  const settledDocs = (run: Run, read: { settled: readonly string[]; cleared: readonly string[] }) => {
    for (const slot of read.settled) { run.docPending.delete(slot); run.docBaseline.delete(slot); }
    for (const slot of read.cleared) { run.docPending.delete(slot); run.docBaseline.add(slot); }
  };

  // The root's local record stays: registering it again compares with it.
  const forget = (root: string) => {
    runs.get(root)?.timer?.cancel();
    runs.delete(root);
    if (intent?.root === root) intent = null;
  };

  const relevant = (run: Run, root: string, path: string | undefined): ReadStateProblem | null => {
    const visible = (at: string): ReadStateProblem | null => {
      const failure = run.failures.get(at);
      const shown = marks(run, root, at).saveFailed;
      if (!failure || !shown) return null;
      return failure.kind === "id" ? { kind: "id", path: at } : { kind: "save", path: at };
    };
    if (path !== undefined) {
      const own = visible(path);
      if (own) return own;
    }
    if (fileProblem) {
      const told = fileProblem;
      fileProblem = undefined;
      return told;
    }
    for (const at of run.failures.keys()) {
      const other = visible(at);
      if (other) return other;
    }
    return null;
  };

  return {
    decorate(entries) {
      return entries.map((entry): FolderEntry => {
        if (entry.kind !== "list") return entry;
        const run = runs.get(entry.path);
        if (!run?.judged) return entry;
        let touched = false;
        const canvases = entry.canvases.map(row => {
          const mark = marks(run, entry.path, row.path);
          const docs = row.docs?.map(doc => {
            const unseen = docMark(run, row.path, doc.path);
            return unseen ? { ...doc, unseen } : doc;
          });
          const docsTouched = docs !== undefined && docs.some((doc, i) => doc !== row.docs?.[i]);
          if (!mark.unseen && !docsTouched) return row;
          touched = true;
          return docsTouched ? { ...row, ...mark, docs } : { ...row, ...mark };
        });
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- the map callback sets this
        return touched ? { ...entry, canvases } : entry;
      });
    },
    listed(entries) {
      const registered = new Set(entries.map(entry => entry.path));
      for (const root of [...runs.keys()]) if (!registered.has(root)) forget(root);
      for (const entry of entries) {
        if (entry.kind !== "list") continue;
        const run = runOf(entry.path);
        if (run.listedEntry === entry) continue;
        run.listedEntry = entry;
        evaluateSoon(entry.path);
      }
    },
    gitChanged(root) {
      const run = runs.get(root);
      // Before the first listing there is nothing to compare with: that listing reads the signal itself.
      if (!run?.absorbed) return;
      if (observeGit(run, root, now()) && (run.pending.size > 0 || run.docPending.size > 0)) evaluateSoon(root);
    },
    showing(value) {
      if (value === null) {
        moveIntent(() => { intent = null; });
        return true;
      }
      if (!isObject(value) || typeof value.root !== "string" || typeof value.path !== "string" || Object.keys(value).length !== 2) return false;
      const { root, path } = value;
      if (!deps.entries().some(entry => entry.path === root)) return false;
      if (intent?.root === root && intent.path === path) return true;
      moveIntent(() => { intent = { root, path, failed: false }; });
      void tryMark();
      return true;
    },
    // Marks only the inspected canvas fingerprint and preserves any later content change.
    async markInspected(root, path, fingerprint, docs = []) {
      let outcome: "marked" | "changed" | "missing" | "failed" = "missing";
      if (!listEntry(root)) return outcome;
      await enqueue(root, async () => {
        if (!runOf(root).judged) await evaluate(root);
        const entry = listEntry(root), row = entry?.canvases.find(item => item.path === path);
        if (!entry || !row) return;
        if (!row.id || !uniqueIds(entry.canvases).has(row.id)) { outcome = "failed"; return; }
        const current = await deps.fingerprint(root, path);
        if (!current || current.fingerprint !== fingerprint) { outcome = "changed"; return; }
        outcome = await mark(root, path, fingerprint, true, null) ? "marked" : "failed";
        if (outcome !== "marked") return;
        // Each document only while its file still holds the inspected content: a later edit stays unread. A document with
        // no content to judge loses its dot.
        const run = runs.get(root), record = deps.local.root(root), now = listEntry(root), shownRow = now?.canvases.find(item => item.path === path);
        if (!run || !record || !now || !shownRow) return;
        const wanted = new Map<string, string | undefined>();
        for (const doc of docs) {
          const read = deps.docFingerprint ? await deps.docFingerprint(root, doc.path) : null;
          if (read !== null && read === doc.fingerprint) wanted.set(doc.path, read);
        }
        for (const doc of shownRow.docs ?? []) if (run.docs.get(path)?.get(doc.path)?.fingerprint === null) wanted.set(doc.path, undefined);
        const read = readDocs(run, shownRow, uniqueIds(now.canvases), wanted);
        if (read.writes.length === 0) return;
        if (!deps.local.commit(root, withDocs(record, read.writes))) { outcome = "failed"; return; }
        settledDocs(run, read);
        await evaluate(root);
      });
      return outcome;
    },
    documentsChanged() {
      // The canvas's proof waits for a new showing after a failure; a document's never does.
      void tryMark();
    },
    async retry(value) {
      if (!isObject(value) || typeof value.root !== "string" || (value.path !== undefined && typeof value.path !== "string")) return false;
      const root = value.root;
      const path = typeof value.path === "string" ? value.path : undefined;
      if (!listEntry(root)) return deps.entries().some(entry => entry.path === root) ? null : false;
      const run = runOf(root);
      await enqueue(root, async () => {
        for (const [at, failure] of [...run.failures]) await mark(root, at, failure.hash, true, null);
        await evaluate(root);
      });
      const current = intent;
      if (current?.root === root && !run.failures.has(current.path)) moveIntent(() => { current.failed = false; });
      void tryMark();
      return relevant(run, root, path);
    },
    async markRead(root, targets) {
      if (!deps.entries().some(entry => entry.path === root)) return false;
      let failed: ReadTarget[] = [...targets];
      if (!targets.length) return [];
      await enqueue(root, async () => {
        const entry = listEntry(root), run = runs.get(root), record = deps.local.root(root);
        if (!entry || !run?.judged || !record) return;
        const rows = entry.canvases.map(row => ({ path: row.path, id: row.id, fingerprint: run.rows.get(row.path)?.fingerprint ?? null, unseen: marks(run, root, row.path).unseen !== undefined }));
        const result = markReadRecord(record, rows, targets);
        const recorded = rows.filter(row => row.unseen && row.id !== undefined && row.fingerprint !== null && recordOf(result.record, row.id) !== recordOf(record, row.id));
        // A target's documents too, each at the content judged, whether or not the canvas itself is unread; a Retry's or a
        // versioned target's only as named. Rows and IDs are looked up from maps made once.
        const byPath = new Map(entry.canvases.map(row => [row.path, row]));
        const ids = uniqueIds(entry.canvases);
        const writes: DocWrite[] = [], settled: string[] = [], cleared: string[] = [];
        const versions = new Map<string, DocVersion[]>();
        for (const target of targets) {
          const row = byPath.get(target.path);
          if (!row) continue;
          const wanted = target.docs ? new Map(target.docs.map(doc => [doc.path, doc.hash])) : target.hash === undefined ? undefined : new Map<string, string | undefined>();
          const read = readDocs(run, row, ids, wanted);
          writes.push(...read.writes); settled.push(...read.settled); cleared.push(...read.cleared);
          if (read.versions.length > 0) versions.set(target.path, read.versions);
        }
        const next = withDocs(result.record, writes);
        if (next !== record && !deps.local.commit(root, next)) {
          // Each target back with its versions: the canvas's hash, its documents' judged content.
          const again = new Map<string, ReadTarget>();
          for (const item of [...result.failed, ...recorded.map(row => ({ path: row.path, hash: row.fingerprint! }))]) again.set(item.path, { ...item });
          for (const [path, docs] of versions) again.set(path, { ...(again.get(path) ?? { path }), docs });
          failed = [...again.values()];
          return;
        }
        settledDocs(run, { settled, cleared });
        failed = result.failed;
        for (const row of recorded) {
          run.pending.delete(row.id!);
          run.baseline.delete(row.id!);
          run.failures.delete(row.path);
        }
        await evaluate(root);
      });
      return failed;
    },
    async idle() {
      for (;;) {
        const pending = [...runs.values()].map(run => run.queue);
        await Promise.all([...pending, marking]);
        if ([...runs.values()].every((run, i) => run.queue === pending[i]) && !marking) return;
      }
    },
  };
}
