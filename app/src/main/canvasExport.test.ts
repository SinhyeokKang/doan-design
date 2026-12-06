import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { createBoardExport, createCanvasExport, createPrototypeExport, exportName, folderWriter, interpretExport, prototypeExportName, webpExportName, type ExportTarget } from "./canvasExport";
import type { RenderFailure, RenderResult, RenderTarget } from "./renderWindow";
import type { CliRun } from "./folderState";
import type { WindowKind } from "./senderAllowed";
import type { CanvasRow, FolderEntry } from "./view";

const ok = (result: unknown): CliRun => ({ exitCode: 0, timedOut: false, stdout: JSON.stringify({ v: 1, ok: true, result }), stderr: "" });
const fail = (code: string, message: string, exitCode = 2): CliRun => ({ exitCode, timedOut: false, stdout: JSON.stringify({ v: 1, ok: false, error: { code, message, nextSteps: [] } }), stderr: "" });
const OUT = "/Users/me/Desktop/a.html";
const result = (patch: object = {}) => ({ path: ".doan/canvases/a.html", output: OUT, bytes: 10, frames: 1, external: [], links: [], ...patch });

describe("exportName", () => {
  test("suggests the file stem with .html, whatever the case of the extension", () => {
    expect(exportName(".doan/canvases/a.html")).toBe("a.html");
    expect(exportName(".doan/canvases/sub/Pricing Page.HTML")).toBe("Pricing Page.html");
    expect(exportName(".doan/ds/tokens.html")).toBe("tokens.html");
  });
});

describe("prototypeExportName", () => {
  test("suggests the canvas stem and the frame id", () => {
    expect(prototypeExportName(".doan/canvases/flows.html", "checkout")).toBe("flows-checkout.html");
    expect(prototypeExportName(".doan/canvases/sub/Pricing Page.HTML", "Hero 1")).toBe("Pricing Page-Hero 1.html");
  });

  test("a slash, a colon or a control character in the frame id becomes a hyphen", () => {
    expect(prototypeExportName(".doan/canvases/a.html", "step/1:a\u0000b\u001fc\u007fd")).toBe("a-step-1-a-b-c-d.html");
  });

  test("a file named only .html gives the frame id alone", () => {
    expect(prototypeExportName(".doan/canvases/.html", "checkout")).toBe("checkout.html");
  });
});

describe("webpExportName", () => {
  test("names the frame id, else the data-doan-id, else the tag after the canvas stem", () => {
    expect(webpExportName(".doan/canvases/login.html", { frame: "home", doanId: "x", tag: "section" })).toBe("login-home.webp");
    expect(webpExportName(".doan/canvases/login.html", { doanId: "submit", tag: "button" })).toBe("login-submit.webp");
    expect(webpExportName(".doan/canvases/sub/Pricing Page.HTML", { tag: "button" })).toBe("Pricing Page-button.webp");
  });

  test("an empty id falls through to the next name, and with none the stem stands alone", () => {
    expect(webpExportName(".doan/canvases/a.html", { frame: "", doanId: "", tag: "div" })).toBe("a-div.webp");
    expect(webpExportName(".doan/canvases/a.html", { frame: "", tag: "" })).toBe("a.webp");
    expect(webpExportName(".doan/canvases/a.html", {})).toBe("a.webp");
  });

  test("a slash, a colon or a control character becomes a hyphen", () => {
    expect(webpExportName(".doan/canvases/a.html", { doanId: "step/1:a\u0000b\u001fc\u007fd" })).toBe("a-step-1-a-b-c-d.webp");
  });

  test("a file named only .html gives the name alone", () => {
    expect(webpExportName(".doan/canvases/.html", { frame: "checkout" })).toBe("checkout.webp");
  });

  test("a canvas whose stem is .html (.html.html) keeps its stem", () => {
    expect(webpExportName(".doan/canvases/.html.html", { frame: "checkout" })).toBe(".html-checkout.webp");
    expect(webpExportName(".doan/canvases/.html.html", {})).toBe(".html.webp");
  });
});

describe("interpretExport", () => {
  // The renderer's toasts rely on these fields.
  test("an exported file reports how many internet URLs it still loads", () => {
    expect(interpretExport(ok(result()), OUT)).toEqual({ kind: "exported", external: 0 });
    expect(interpretExport(ok(result({ external: ["https://cdn.example/x.css", "//fonts.example/f.woff2"] })), OUT)).toEqual({ kind: "exported", external: 2 });
    // A result without the list still wrote the file.
    expect(interpretExport(ok({ output: OUT }), OUT)).toEqual({ kind: "exported", external: 0 });
  });

  test("export_refused gives the reference count and the first reference as the CLI wrote it", () => {
    const message = "Can't export .doan/canvases/a.html: 2 references point outside what Doan serves.\n- ../../.env: outside the repository\n- img/a b.png?v=1: not served";
    expect(interpretExport(fail("export_refused", message), OUT)).toEqual({ kind: "failed", reason: "refused", count: 2, first: "../../.env" });
    // A reference that contains ": " keeps it; the detail after the last one is dropped.
    expect(interpretExport(fail("export_refused", "x\n- data/a: b.png: missing"), OUT)).toEqual({ kind: "failed", reason: "refused", count: 1, first: "data/a: b.png" });
  });

  test("export_refused without listed references is an unreadable canvas", () => {
    expect(interpretExport(fail("export_refused", "Can't export .doan/canvases/a.html: it has no valid doan:width."), OUT)).toEqual({ kind: "failed", reason: "unreadable" });
  });

  test("export_too_large names the largest asset when the CLI listed one", () => {
    const message = "The export would be 61 MiB, over the 50 MiB limit. Largest assets:\n- .doan/assets/video.mp4: 48.2 MiB\n- .doan/assets/b.png: 3.1 MiB";
    expect(interpretExport(fail("export_too_large", message), OUT)).toEqual({ kind: "failed", reason: "tooLarge", largest: ".doan/assets/video.mp4" });
    expect(interpretExport(fail("export_too_large", "Too large."), OUT)).toEqual({ kind: "failed", reason: "tooLarge", largest: null });
  });

  test("a usage error is a .doan folder only when the chosen output is inside one", () => {
    expect(interpretExport(fail("usage_error", "-o must not be inside .doan"), "/repo/.doan/out/a.html")).toEqual({ kind: "failed", reason: "insideDoan" });
    expect(interpretExport(fail("usage_error", "-o must not be inside .doan"), "/repo/.doan/a.html")).toEqual({ kind: "failed", reason: "insideDoan" });
    expect(interpretExport(fail("usage_error", "no such directory"), "/Users/me/.doan.html")).toEqual({ kind: "failed", reason: "failed" });
    // Any case, as the CLI compares it: on a case-insensitive disk `.DOAN` is the same directory.
    for (const output of ["/repo/.DOAN/a.html", "/repo/.Doan/out/a.html"]) expect(interpretExport(fail("usage_error", "-o must not be inside .doan"), output)).toEqual({ kind: "failed", reason: "insideDoan" });
    expect(interpretExport(fail("usage_error", "no such directory"), "/repo/.DOAN.d/a.html")).toEqual({ kind: "failed", reason: "failed" });
  });

  // As the CLI's `UnderDoan`: where the chosen folder really leads counts too.
  test("a folder that leads into .doan through a symlink is inside .doan", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "doan-export-")));
    try {
      mkdirSync(join(base, "repo/.doan/canvases"), { recursive: true });
      mkdirSync(join(base, "plain"));
      symlinkSync(join(base, "repo/.doan/canvases"), join(base, "linked"));
      symlinkSync(join(base, "plain"), join(base, "elsewhere"));
      symlinkSync(join(base, "gone"), join(base, "dangling"));
      const interpret = (folder: string) => interpretExport(fail("usage_error", "-o must not be inside .doan"), join(base, folder, "a.html"));
      expect(interpret("linked")).toEqual({ kind: "failed", reason: "insideDoan" });
      // A folder that cannot be resolved is judged by its path alone.
      for (const folder of ["elsewhere", "dangling", "missing"]) expect(interpret(folder), folder).toEqual({ kind: "failed", reason: "failed" });
      expect(interpret("missing/.doan")).toEqual({ kind: "failed", reason: "insideDoan" });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  // `doan export --frame <id> --prototype`'s static frame judgement.
  test("a frame the file does not hold, or holds unmarked, has its own reason", () => {
    expect(interpretExport(fail("frame_not_found", "No frame checkout"), OUT, true)).toEqual({ kind: "failed", reason: "notFound" });
    expect(interpretExport(fail("not_prototype", "Not marked"), OUT, true)).toEqual({ kind: "failed", reason: "notMarked" });
  });

  test("a prototype export counts only with the CLI's prototype result", () => {
    expect(interpretExport(ok(result({ prototype: true, external: ["https://cdn.example/x.css"], linkedFrames: 0 })), OUT, true)).toEqual({ kind: "exported", external: 1, linkedFrames: 0 });
    expect(interpretExport(ok(result()), OUT, true)).toEqual({ kind: "failed", reason: "failed" });
    expect(interpretExport(ok(result({ prototype: "yes" })), OUT, true)).toEqual({ kind: "failed", reason: "failed" });
    // The canvas export does not look at it.
    expect(interpretExport(ok(result({ prototype: true, linkedFrames: 2 })), OUT)).toEqual({ kind: "exported", external: 0 });
  });

  // The frames of the start frame's link group besides it, for the toast. A value that is not a count reads as none:
  // the file is written, so the export still succeeds.
  test("a prototype export reads how many linked frames the file holds", () => {
    expect(interpretExport(ok(result({ prototype: true, linkedFrames: 3 })), OUT, true)).toEqual({ kind: "exported", external: 0, linkedFrames: 3 });
    for (const linkedFrames of [undefined, -1, 1.5, "2", null, Number.MAX_SAFE_INTEGER + 1]) {
      expect(interpretExport(ok(result({ prototype: true, linkedFrames })), OUT, true), String(linkedFrames)).toEqual({ kind: "exported", external: 0, linkedFrames: 0 });
    }
  });

  test("anything else is a plain failure: other codes, no CLI, a crash, a timeout, output that is not an envelope", () => {
    expect(interpretExport(fail("destination_exists", "exists"), OUT)).toEqual({ kind: "failed", reason: "failed" });
    expect(interpretExport(fail("canvas_not_found", "gone"), OUT)).toEqual({ kind: "failed", reason: "failed" });
    expect(interpretExport({ exitCode: null, timedOut: false, spawnError: "spawn doan ENOENT", stdout: "", stderr: "" }, OUT)).toEqual({ kind: "failed", reason: "failed" });
    expect(interpretExport({ exitCode: null, timedOut: true, stdout: "{\"v\":1", stderr: "" }, OUT)).toEqual({ kind: "failed", reason: "failed" });
    expect(interpretExport({ exitCode: 1, timedOut: false, stdout: "panic: boom", stderr: "goroutine" }, OUT)).toEqual({ kind: "failed", reason: "failed" });
    expect(interpretExport({ exitCode: 1, timedOut: false, stdout: JSON.stringify({ v: 1, ok: true, result: result() }), stderr: "" }, OUT)).toEqual({ kind: "failed", reason: "failed" });
    expect(interpretExport({ exitCode: 0, timedOut: false, stdout: JSON.stringify({ v: 2, ok: true, result: result() }), stderr: "" }, OUT)).toEqual({ kind: "failed", reason: "failed" });
  });
});

describe("createCanvasExport", () => {
  const row = (path: string): CanvasRow => ({ path, url: `http://127.0.0.1:1/t/tok/k/${path}` });
  function harness() {
    const entries = vi.fn((): FolderEntry[] => [{ path: "/repo", kind: "list", servedRev: 1, canvases: [row(".doan/canvases/a.html"), row(".doan/canvases/sub/b.html")] }]);
    const choose = vi.fn(async (_name: string): Promise<string | null> => OUT);
    const run = vi.fn(async (_root: string, _path: string, _output: string): Promise<CliRun> => ok(result()));
    const reveal = vi.fn();
    const running = vi.fn();
    return { entries, choose, run, reveal, running, exporter: createCanvasExport({ entries, choose, running, run, reveal }) };
  }

  test("asks for a file named after the stem, runs the CLI with main's own root, row and chosen file", async () => {
    const h = harness();
    const reply = await h.exporter.export({ root: "/repo", path: ".doan/canvases/sub/b.html" });
    expect(reply).toEqual({ kind: "exported", external: 0, reveal: expect.any(String) });
    expect(h.choose).toHaveBeenCalledExactlyOnceWith("b.html");
    expect(h.run).toHaveBeenCalledExactlyOnceWith("/repo", ".doan/canvases/sub/b.html", OUT);
  });

  // The window's progress toast and disabled item start from this event.
  test("tells the window the export is running with the listed root and path, after a chosen file and before the CLI", async () => {
    const h = harness();
    h.run.mockImplementationOnce(async () => {
      expect(h.running).toHaveBeenCalledExactlyOnceWith("/repo", ".doan/canvases/sub/b.html");
      return ok(result());
    });
    await h.exporter.export({ root: "/repo", path: ".doan/canvases/sub/b.html" });
    expect(h.running.mock.invocationCallOrder[0]!).toBeGreaterThan(h.choose.mock.invocationCallOrder[0]!);
    expect(h.running.mock.invocationCallOrder[0]!).toBeLessThan(h.run.mock.invocationCallOrder[0]!);
  });

  test("says nothing is running for a cancelled panel or a refused request", async () => {
    const h = harness();
    h.choose.mockResolvedValueOnce(null);
    await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" });
    await h.exporter.export({ root: "/other", path: ".doan/canvases/a.html" });
    let finish!: (run: CliRun) => void;
    h.run.mockImplementationOnce(() => new Promise<CliRun>(resolve => { finish = resolve; }));
    const first = h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" });
    await vi.waitFor(() => expect(finish).toBeDefined());
    h.running.mockClear();
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toEqual({ kind: "refused", reason: "exporting" });
    expect(h.running).not.toHaveBeenCalled();
    finish(ok(result()));
    await first;
  });

  test("a cancelled save panel runs nothing", async () => {
    const h = harness();
    h.choose.mockResolvedValueOnce(null);
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toEqual({ kind: "cancelled" });
    expect(h.run).not.toHaveBeenCalled();
  });

  test("refuses an unregistered root, an unlisted path and a malformed request before any panel", async () => {
    const h = harness();
    for (const value of [{ root: "/other", path: ".doan/canvases/a.html" }, { root: "/repo", path: ".doan/canvases/gone.html" }, { root: "/repo", path: "/etc/passwd" }, null, { path: ".doan/canvases/a.html" }]) {
      expect(await h.exporter.export(value)).toEqual({ kind: "refused", reason: "notListed" });
    }
    expect(h.choose).not.toHaveBeenCalled();
    expect(h.run).not.toHaveBeenCalled();
  });

  test.each([
    ["no CLI", { exitCode: null, timedOut: false, spawnError: "ENOENT", stdout: "", stderr: "" }],
    ["output that is not an envelope", { exitCode: 0, timedOut: false, stdout: "hello", stderr: "" }],
    ["an abnormal exit", { exitCode: 139, timedOut: false, stdout: "", stderr: "segfault" }],
    ["a timeout", { exitCode: null, timedOut: true, stdout: "", stderr: "" }],
  ] as const)("%s fails the export and frees the canvas for the next one", async (_name, failed: CliRun) => {
    const h = harness();
    h.run.mockResolvedValueOnce(failed);
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toEqual({ kind: "failed", reason: "failed" });
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toMatchObject({ kind: "exported" });
  });

  test("a panel or run that throws fails the export and frees the canvas", async () => {
    const h = harness();
    h.choose.mockRejectedValueOnce(new Error("window gone"));
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toEqual({ kind: "failed", reason: "failed" });
    h.run.mockRejectedValueOnce(new Error("spawn threw"));
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toEqual({ kind: "failed", reason: "failed" });
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toMatchObject({ kind: "exported" });
  });

  test("refuses a second export of the same canvas while the first runs, but not of another canvas", async () => {
    const h = harness();
    let finish!: (run: CliRun) => void;
    h.run.mockImplementationOnce(() => new Promise<CliRun>(resolve => { finish = resolve; }));
    const first = h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" });
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toEqual({ kind: "refused", reason: "exporting" });
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/sub/b.html" })).toMatchObject({ kind: "exported" });
    finish(ok(result()));
    expect(await first).toMatchObject({ kind: "exported" });
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toMatchObject({ kind: "exported" });
  });

  test("Show in Finder reveals only a file main just wrote, by its id", async () => {
    const h = harness();
    const reply = await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" });
    if (reply.kind !== "exported") throw new Error("not exported");
    // The reply carries no path.
    expect(JSON.stringify(reply)).not.toContain(OUT);
    for (const forged of [OUT, "/etc", { reveal: reply.reveal }, null, "x"]) h.exporter.reveal(forged);
    expect(h.reveal).not.toHaveBeenCalled();
    h.exporter.reveal(reply.reveal);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith(OUT);
  });

  test("a failed export gives no Show in Finder id", async () => {
    const h = harness();
    h.run.mockResolvedValueOnce(fail("export_refused", "x\n- ../a.png: outside the repository"));
    expect(await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" })).toEqual({ kind: "failed", reason: "refused", count: 1, first: "../a.png" });
  });

  test("keeps Show in Finder ids for the recent exports only", async () => {
    const h = harness();
    const ids: string[] = [];
    for (let i = 0; i < 17; i++) {
      h.choose.mockResolvedValueOnce(`/Users/me/Desktop/a${i}.html`);
      const reply = await h.exporter.export({ root: "/repo", path: ".doan/canvases/a.html" });
      if (reply.kind === "exported") ids.push(reply.reveal);
    }
    h.exporter.reveal(ids[0]);
    expect(h.reveal).not.toHaveBeenCalled();
    h.exporter.reveal(ids[16]);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith("/Users/me/Desktop/a16.html");
  });
});

// The prototype window's Export: a second instance with its own lock and Show in Finder ids, one export per window.
describe("createPrototypeExport", () => {
  const target: ExportTarget = { root: "/repo", path: ".doan/canvases/flows.html", frame: "checkout" };
  const done = (patch: object = {}) => ok(result({ prototype: true, ...patch }));
  function harness() {
    const choose = vi.fn(async (_name: string): Promise<string | null> => OUT);
    const run = vi.fn(async (_target: ExportTarget, _output: string): Promise<CliRun> => done());
    const reveal = vi.fn();
    const running = vi.fn();
    const targetOf = vi.fn((_kind: WindowKind, value: unknown): ExportTarget | { kind: "refused"; reason: "notListed" | "changed" } => value as ExportTarget);
    return { choose, run, reveal, running, targetOf, exporter: createPrototypeExport({ target: targetOf, choose, running, run, reveal }) };
  }

  test("asks for <stem>-<frame>.html and runs the CLI on the clicked frame, telling the window it runs in between", async () => {
    const h = harness();
    expect(await h.exporter.export("prototype", target)).toEqual({ kind: "exported", external: 0, linkedFrames: 0, reveal: expect.any(String) });
    expect(h.targetOf).toHaveBeenCalledExactlyOnceWith("prototype", target);
    expect(h.choose).toHaveBeenCalledExactlyOnceWith("flows-checkout.html");
    expect(h.running).toHaveBeenCalledExactlyOnceWith(target);
    expect(h.run).toHaveBeenCalledExactlyOnceWith(target, OUT);
    expect(h.running.mock.invocationCallOrder[0]!).toBeGreaterThan(h.choose.mock.invocationCallOrder[0]!);
    expect(h.running.mock.invocationCallOrder[0]!).toBeLessThan(h.run.mock.invocationCallOrder[0]!);
  });

  test("a stale or unlisted target is refused before any panel", async () => {
    const h = harness();
    h.targetOf.mockReturnValueOnce({ kind: "refused", reason: "changed" }).mockReturnValueOnce({ kind: "refused", reason: "notListed" });
    expect(await h.exporter.export("prototype", target)).toEqual({ kind: "refused", reason: "changed" });
    expect(await h.exporter.export("prototype", target)).toEqual({ kind: "refused", reason: "notListed" });
    expect(h.choose).not.toHaveBeenCalled();
    expect(h.running).not.toHaveBeenCalled();
  });

  test("one export at a time: another frame is refused while the first runs, then exports", async () => {
    const h = harness();
    let finish!: (run: CliRun) => void;
    h.run.mockImplementationOnce(() => new Promise<CliRun>(resolve => { finish = resolve; }));
    const first = h.exporter.export("prototype", target);
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect(await h.exporter.export("prototype", { ...target, frame: "tablet" })).toEqual({ kind: "refused", reason: "exporting" });
    finish(done());
    expect(await first).toMatchObject({ kind: "exported" });
    expect(await h.exporter.export("prototype", { ...target, frame: "tablet" })).toMatchObject({ kind: "exported" });
  });

  // The window may close while the CLI runs: nothing here waits on it, so the file is still written and the lock freed.
  test("the CLI runs to its end whatever the window does, and the lock is freed after", async () => {
    const h = harness();
    let finish!: (run: CliRun) => void;
    h.run.mockImplementationOnce(() => new Promise<CliRun>(resolve => { finish = resolve; }));
    const first = h.exporter.export("prototype", target);
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish(done({ external: ["https://cdn.example/a.css"], linkedFrames: 2 }));
    expect(await first).toEqual({ kind: "exported", external: 1, linkedFrames: 2, reveal: expect.any(String) });
    expect(await h.exporter.export("prototype", target)).toMatchObject({ kind: "exported" });
  });

  test("reads the frame refusals, and a result without prototype: true is no prototype file", async () => {
    const h = harness();
    h.run.mockResolvedValueOnce(fail("frame_not_found", "x")).mockResolvedValueOnce(fail("not_prototype", "x")).mockResolvedValueOnce(ok(result()));
    expect(await h.exporter.export("prototype", target)).toEqual({ kind: "failed", reason: "notFound" });
    expect(await h.exporter.export("prototype", target)).toEqual({ kind: "failed", reason: "notMarked" });
    expect(await h.exporter.export("prototype", target)).toEqual({ kind: "failed", reason: "failed" });
  });

  test("a cancelled panel runs nothing", async () => {
    const h = harness();
    h.choose.mockResolvedValueOnce(null);
    expect(await h.exporter.export("prototype", target)).toEqual({ kind: "cancelled" });
    expect(h.running).not.toHaveBeenCalled();
    expect(h.run).not.toHaveBeenCalled();
  });

  test("Show in Finder reveals only a file this instance wrote", async () => {
    const h = harness();
    const canvas = createCanvasExport({ entries: () => [], choose: async () => null, running: vi.fn(), run: async () => ok(result()), reveal: h.reveal });
    const reply = await h.exporter.export("prototype", target);
    if (reply.kind !== "exported") throw new Error("not exported");
    canvas.reveal(reply.reveal);
    for (const forged of [OUT, null, "x"]) h.exporter.reveal(forged);
    expect(h.reveal).not.toHaveBeenCalled();
    h.exporter.reveal(reply.reveal);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith(OUT);
  });
});

describe("folderWriter", () => {
  test("writes only into the chosen folder: an output in another folder, a subfolder or a parent is refused", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-folder-writer-")));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const chosen = join(dir, "chosen"), other = join(dir, "other");
    mkdirSync(join(chosen, "sub"), { recursive: true });
    mkdirSync(other);
    const bytes = Buffer.from("RIFF\u0004\u0000\u0000\u0000WEBP");
    const write = await folderWriter(`${chosen}/`);
    await write(join(chosen, "a.webp"), bytes);
    expect(readFileSync(join(chosen, "a.webp"))).toEqual(bytes);
    for (const output of [join(other, "a.webp"), join(chosen, "sub", "a.webp"), join(dir, "a.webp"), join(chosen, "..", "other", "a.webp")]) {
      await expect(write(output, bytes)).rejects.toThrow();
    }
    expect(readdirSync(other)).toEqual([]);
    expect(readdirSync(join(chosen, "sub"))).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(["chosen", "other"]);
    expect(readdirSync(chosen).sort()).toEqual(["a.webp", "sub"]);
  });
});

describe("createBoardExport", () => {
  const ROOT = "/repo", PATH = ".doan/canvases/login.html";
  const bytes = Buffer.from("RIFF\u0004\u0000\u0000\u0000WEBP");
  const row = (path: string): CanvasRow => ({ path, url: `http://127.0.0.1:1/t/tok/k/${path}`, width: 1440 });
  const webp = { root: ROOT, path: PATH, anchor: { doanId: "submit", selector: "#submit" }, tag: "button" };
  // A real folder: the app writes the chosen file itself.
  function harness() {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-board-export-")));
    onTestFinished(() => { chmodSync(dir, 0o755); rmSync(dir, { recursive: true, force: true }); rmSync(`${dir}-moved`, { recursive: true, force: true }); });
    const out = join(dir, "login-submit.webp");
    const entries = vi.fn((): FolderEntry[] => [{ path: ROOT, kind: "list", servedRev: 1, canvases: [row(PATH)] }]);
    const choose = vi.fn(async (_name: string, _kind: "webp" | "prototype"): Promise<string | null> => out);
    const chooseFolder = vi.fn(async (_count: number): Promise<string | null> => dir);
    const running = vi.fn();
    const render = vi.fn(async (_root: string, _path: string, _target: RenderTarget): Promise<RenderResult> => ({ ok: true, webp: bytes, width: 2, height: 2 }));
    const run = vi.fn(async (_root: string, _path: string, _frame: string, _output: string): Promise<CliRun> => ok(result({ prototype: true, linkedFrames: 2 })));
    const reveal = vi.fn();
    return { dir, out, entries, choose, chooseFolder, running, render, run, reveal, exporter: createBoardExport({ entries, choose, chooseFolder, running, render, run, reveal }) };
  }
  const leftovers = (dir: string) => readdirSync(dir).filter(name => name.includes(".doan-"));

  test("Export as WebP… asks for the default name, renders the anchor in main's listed canvas and writes the chosen file", async () => {
    const h = harness();
    const reply = await h.exporter.webp(webp);
    expect(reply).toEqual({ kind: "exported", reveal: expect.any(String) });
    expect(h.choose).toHaveBeenCalledExactlyOnceWith("login-submit.webp", "webp");
    expect(h.running).toHaveBeenCalledExactlyOnceWith({ root: ROOT, path: PATH, kind: "webp" });
    expect(h.render).toHaveBeenCalledExactlyOnceWith(ROOT, PATH, { anchor: { doanId: "submit", selector: "#submit" } });
    expect(readFileSync(h.out)).toEqual(bytes);
    expect(leftovers(h.dir)).toEqual([]);
    expect(h.running.mock.invocationCallOrder[0]!).toBeGreaterThan(h.choose.mock.invocationCallOrder[0]!);
    expect(h.running.mock.invocationCallOrder[0]!).toBeLessThan(h.render.mock.invocationCallOrder[0]!);
    h.exporter.reveal(h.out);
    expect(h.reveal).not.toHaveBeenCalled();
    h.exporter.reveal((reply as { reveal: string }).reveal);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith(h.out);
  });

  test("an existing file is replaced whole", async () => {
    const h = harness();
    writeFileSync(h.out, "an older, longer export");
    expect(await h.exporter.webp(webp)).toMatchObject({ kind: "exported" });
    expect(readFileSync(h.out)).toEqual(bytes);
  });

  test("a link at the chosen name is replaced by the file; what it pointed to is untouched", async () => {
    const h = harness();
    const other = join(h.dir, "other.webp");
    writeFileSync(other, "someone else's file");
    symlinkSync(other, h.out);
    expect(await h.exporter.webp(webp)).toMatchObject({ kind: "exported" });
    expect(lstatSync(h.out).isSymbolicLink()).toBe(false);
    expect(readFileSync(h.out)).toEqual(bytes);
    expect(readFileSync(other, "utf8")).toBe("someone else's file");
  });

  test("a folder replaced at the chosen path during the render gets nothing, and the checked folder keeps its file", async () => {
    const h = harness();
    writeFileSync(h.out, "old");
    h.render.mockImplementationOnce(async () => {
      renameSync(h.dir, `${h.dir}-moved`);
      mkdirSync(h.dir);
      return { ok: true, webp: bytes, width: 2, height: 2 };
    });
    expect(await h.exporter.webp(webp)).toEqual({ kind: "failed", reason: "failed" });
    expect(readdirSync(h.dir)).toEqual([]);
    expect(readFileSync(join(`${h.dir}-moved`, "login-submit.webp"), "utf8")).toBe("old");
    expect(leftovers(`${h.dir}-moved`)).toEqual([]);
  });

  test("a write that fails keeps the old file and leaves no temporary file", async () => {
    const h = harness();
    writeFileSync(h.out, "old");
    h.render.mockImplementationOnce(async () => { chmodSync(h.dir, 0o555); return { ok: true, webp: bytes, width: 2, height: 2 }; });
    expect(await h.exporter.webp(webp)).toEqual({ kind: "failed", reason: "failed" });
    chmodSync(h.dir, 0o755);
    expect(readFileSync(h.out, "utf8")).toBe("old");
    expect(leftovers(h.dir)).toEqual([]);
  });

  test("a chosen name that is a folder fails and changes nothing", async () => {
    const h = harness();
    mkdirSync(h.out);
    expect(await h.exporter.webp(webp)).toEqual({ kind: "failed", reason: "failed" });
    expect(lstatSync(h.out).isDirectory()).toBe(true);
  });

  test("the default name follows the anchor's frame id, else data-doan-id, else the tag", async () => {
    const h = harness();
    await h.exporter.webp({ root: ROOT, path: PATH, anchor: { frame: "home", selector: "section" }, tag: "section" });
    await h.exporter.webp({ root: ROOT, path: PATH, anchor: { selector: "main > button" }, tag: "button" });
    await h.exporter.webp({ root: ROOT, path: PATH, anchor: { selector: "main > button" } });
    expect(h.choose.mock.calls.map(([name]) => name)).toEqual(["login-home.webp", "login-button.webp", "login.webp"]);
  });

  test.each<[string, RenderFailure, string]>([
    ["no target", "target_not_found", "notFound"],
    ["a zero-size target", "target_empty", "empty"],
    ["a target over the limit", "target_too_large", "tooLarge"],
    ["a failed render", "render_failed", "renderFailed"],
    ["another render running", "busy", "busy"],
    ["a canvas gone since the check", "canvas_not_found", "failed"],
  ])("%s fails with its reason and writes nothing", async (_name, code, reason) => {
    const h = harness();
    h.render.mockResolvedValueOnce({ ok: false, code });
    expect(await h.exporter.webp(webp)).toEqual({ kind: "failed", reason });
    expect(readdirSync(h.dir)).toEqual([]);
  });

  test("a file chosen inside .doan is refused before any render, and nothing is said to be running", async () => {
    const h = harness();
    h.choose.mockResolvedValueOnce("/repo/.doan/canvases/x.webp");
    expect(await h.exporter.webp(webp)).toEqual({ kind: "failed", reason: "insideDoan" });
    expect(h.render).not.toHaveBeenCalled();
    expect(h.running).not.toHaveBeenCalled();
  });

  test("a cancelled panel renders nothing and says nothing is running", async () => {
    const h = harness();
    h.choose.mockResolvedValueOnce(null);
    expect(await h.exporter.webp(webp)).toEqual({ kind: "cancelled" });
    expect(h.running).not.toHaveBeenCalled();
    expect(h.render).not.toHaveBeenCalled();
  });

  test.each([
    ["an unlisted root", { ...webp, root: "/other" }],
    ["an unlisted path", { ...webp, path: ".doan/canvases/b.html" }],
    ["no anchor", { root: ROOT, path: PATH }],
    ["an empty anchor", { ...webp, anchor: {} }],
    ["an anchor field that is not a string", { ...webp, anchor: { doanId: 3 } }],
    ["an anchor field over the cap", { ...webp, anchor: { selector: "a".repeat(5000) } }],
    ["a tag that is not a tag name", { ...webp, tag: "../x" }],
    ["not an object", "x"],
  ])("refuses %s before any panel", async (_name, value) => {
    const h = harness();
    expect(await h.exporter.webp(value)).toEqual({ kind: "refused", reason: "notListed" });
    expect(h.choose).not.toHaveBeenCalled();
  });

  test("Export prototype… runs the CLI on the frame with the prototype window's default name", async () => {
    const h = harness();
    h.choose.mockResolvedValueOnce(OUT);
    const reply = await h.exporter.prototype({ root: ROOT, path: PATH, frame: "home" });
    expect(reply).toEqual({ kind: "exported", external: 0, linkedFrames: 2, reveal: expect.any(String) });
    expect(h.choose).toHaveBeenCalledExactlyOnceWith("login-home.html", "prototype");
    expect(h.running).toHaveBeenCalledExactlyOnceWith({ root: ROOT, path: PATH, kind: "prototype" });
    expect(h.run).toHaveBeenCalledExactlyOnceWith(ROOT, PATH, "home", OUT);
    h.exporter.reveal((reply as { reveal: string }).reveal);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith(OUT);
  });

  test("Export prototype… reads the CLI's failures as the prototype window does", async () => {
    const h = harness();
    h.run.mockResolvedValueOnce(fail("frame_not_found", "no frame")).mockResolvedValueOnce(fail("not_prototype", "not marked"));
    expect(await h.exporter.prototype({ root: ROOT, path: PATH, frame: "home" })).toEqual({ kind: "failed", reason: "notFound" });
    expect(await h.exporter.prototype({ root: ROOT, path: PATH, frame: "home" })).toEqual({ kind: "failed", reason: "notMarked" });
  });

  test.each([
    ["an unlisted root", { root: "/other", path: PATH, frame: "home" }],
    ["an empty frame", { root: ROOT, path: PATH, frame: "" }],
    ["no frame", { root: ROOT, path: PATH }],
    ["a frame over the cap", { root: ROOT, path: PATH, frame: "f".repeat(5000) }],
  ])("Export prototype… refuses %s before any panel", async (_name, value) => {
    const h = harness();
    expect(await h.exporter.prototype(value)).toEqual({ kind: "refused", reason: "notListed" });
    expect(h.choose).not.toHaveBeenCalled();
  });

  test("one board export per canvas at a time, WebP and prototype alike; another canvas goes ahead", async () => {
    const h = harness();
    h.entries.mockReturnValue([{ path: ROOT, kind: "list", servedRev: 1, canvases: [row(PATH), row(".doan/canvases/b.html")] }]);
    let finish!: (result: RenderResult) => void;
    h.render.mockImplementationOnce(() => new Promise<RenderResult>(resolve => { finish = resolve; }));
    const first = h.exporter.webp(webp);
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect(await h.exporter.webp(webp)).toEqual({ kind: "refused", reason: "exporting" });
    expect(await h.exporter.prototype({ root: ROOT, path: PATH, frame: "home" })).toEqual({ kind: "refused", reason: "exporting" });
    expect(await h.exporter.prototype({ root: ROOT, path: ".doan/canvases/b.html", frame: "home" })).toMatchObject({ kind: "exported" });
    finish({ ok: true, webp: bytes, width: 2, height: 2 });
    expect(await first).toMatchObject({ kind: "exported" });
    expect(await h.exporter.webp(webp)).toMatchObject({ kind: "exported" });
  });

  test("multi-target WebP chooses one folder, renders and writes sequentially with -2/-3 collision names, replaces existing files, and reveals the first written file", async () => {
    const h = harness();
    const existing = join(h.dir, "login-signin.webp");
    writeFileSync(existing, "older file");
    const batch = {
      root: ROOT,
      path: PATH,
      targets: [
        { anchor: { frame: "signin", selector: '[data-doan-frame="signin"]' }, tag: "section" },
        { anchor: { doanId: "cta", selector: "#cta" }, tag: "button" },
        { anchor: { selector: "main > button:nth-of-type(1)" }, tag: "button" },
        { anchor: { selector: "main > button:nth-of-type(2)" }, tag: "button" },
      ],
    };
    const img = (n: number) => Buffer.from(`RIFF\u0004\u0000\u0000\u0000WEBP${n}`);
    h.render
      .mockResolvedValueOnce({ ok: true, webp: img(1), width: 2, height: 2 })
      .mockResolvedValueOnce({ ok: true, webp: img(2), width: 2, height: 2 })
      .mockResolvedValueOnce({ ok: true, webp: img(3), width: 2, height: 2 })
      .mockResolvedValueOnce({ ok: true, webp: img(4), width: 2, height: 2 });
    const reply = await h.exporter.webp(batch);
    expect(h.choose).not.toHaveBeenCalled();
    expect(h.chooseFolder).toHaveBeenCalledExactlyOnceWith(4);
    expect(h.running.mock.calls).toEqual([
      [{ root: ROOT, path: PATH, kind: "webp", progress: { index: 1, total: 4 } }],
      [{ root: ROOT, path: PATH, kind: "webp", progress: { index: 2, total: 4 } }],
      [{ root: ROOT, path: PATH, kind: "webp", progress: { index: 3, total: 4 } }],
      [{ root: ROOT, path: PATH, kind: "webp", progress: { index: 4, total: 4 } }],
    ]);
    expect(h.render.mock.calls).toEqual([
      [ROOT, PATH, { anchor: batch.targets[0]!.anchor }],
      [ROOT, PATH, { anchor: batch.targets[1]!.anchor }],
      [ROOT, PATH, { anchor: batch.targets[2]!.anchor }],
      [ROOT, PATH, { anchor: batch.targets[3]!.anchor }],
    ]);
    expect(readFileSync(join(h.dir, "login-signin.webp"))).toEqual(img(1));
    expect(readFileSync(join(h.dir, "login-cta.webp"))).toEqual(img(2));
    expect(readFileSync(join(h.dir, "login-button.webp"))).toEqual(img(3));
    expect(readFileSync(join(h.dir, "login-button-2.webp"))).toEqual(img(4));
    expect(leftovers(h.dir)).toEqual([]);
    expect(reply).toEqual({
      kind: "done",
      items: [{ kind: "exported" }, { kind: "exported" }, { kind: "exported" }, { kind: "exported" }],
      reveal: expect.any(String),
    });
    h.exporter.reveal((reply as { reveal: string }).reveal);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith(join(h.dir, "login-signin.webp"));
  });

  test("multi-target WebP keeps writing remaining targets on render or file-write failures, and reveals the first file that succeeded", async () => {
    const h = harness();
    // Pre-create a directory at the 2nd file name so writing that file fails while 1st and 3rd still succeed/fail cleanly.
    mkdirSync(join(h.dir, "login-second.webp"));
    const batch = {
      root: ROOT,
      path: PATH,
      targets: [
        { anchor: { frame: "first", selector: "#first" }, tag: "section" },
        { anchor: { frame: "second", selector: "#second" }, tag: "section" },
        { anchor: { frame: "third", selector: "#third" }, tag: "section" },
      ],
    };
    h.render
      .mockResolvedValueOnce({ ok: false, code: "target_empty" })
      .mockResolvedValueOnce({ ok: true, webp: bytes, width: 2, height: 2 })
      .mockResolvedValueOnce({ ok: true, webp: bytes, width: 2, height: 2 });
    const reply = await h.exporter.webp(batch);
    expect(reply).toEqual({
      kind: "done",
      items: [{ kind: "failed", reason: "empty" }, { kind: "failed", reason: "failed" }, { kind: "exported" }],
      reveal: expect.any(String),
    });
    expect(readFileSync(join(h.dir, "login-third.webp"))).toEqual(bytes);
    h.exporter.reveal((reply as { reveal: string }).reveal);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith(join(h.dir, "login-third.webp"));
  });

  test("multi-target WebP keeps a single reveal id for the batch even when more than 16 files succeed", async () => {
    const h = harness();
    const targets = Array.from({ length: 20 }, (_, i) => ({ anchor: { frame: `f${i}`, selector: `#f${i}` }, tag: "section" }));
    const reply = await h.exporter.webp({ root: ROOT, path: PATH, targets });
    expect(reply).toMatchObject({ kind: "done", reveal: expect.any(String) });
    h.exporter.reveal((reply as { reveal: string }).reveal);
    expect(h.reveal).toHaveBeenCalledExactlyOnceWith(join(h.dir, "login-f0.webp"));
  });

  test("multi-target WebP refuses a folder inside .doan (or linked into .doan) before running or rendering, and handles cancelled folder sheet", async () => {
    const h = harness();
    h.chooseFolder.mockResolvedValueOnce("/repo/.doan");
    expect(await h.exporter.webp({ root: ROOT, path: PATH, targets: [webp, webp] })).toEqual({ kind: "failed", reason: "insideDoan" });
    expect(h.running).not.toHaveBeenCalled();
    expect(h.render).not.toHaveBeenCalled();

    const doanDir = join(h.dir, ".doan/out");
    mkdirSync(doanDir, { recursive: true });
    const link = join(h.dir, "outside-link");
    symlinkSync(doanDir, link);
    h.chooseFolder.mockResolvedValueOnce(link);
    expect(await h.exporter.webp({ root: ROOT, path: PATH, targets: [webp, webp] })).toEqual({ kind: "failed", reason: "insideDoan" });

    h.chooseFolder.mockResolvedValueOnce(null);
    expect(await h.exporter.webp({ root: ROOT, path: PATH, targets: [webp, webp] })).toEqual({ kind: "cancelled" });
    expect(h.running).not.toHaveBeenCalled();
    expect(h.render).not.toHaveBeenCalled();
  });

  test("multi-target WebP fails as a whole, without rendering, when the chosen folder is gone or is a file", async () => {
    const h = harness();
    const targets = [webp, { anchor: { frame: "b", selector: "#b" } }];
    h.chooseFolder.mockResolvedValueOnce(join(h.dir, "missing"));
    expect(await h.exporter.webp({ root: ROOT, path: PATH, targets })).toEqual({ kind: "failed", reason: "failed" });
    const file = join(h.dir, "a-file");
    writeFileSync(file, "not a folder");
    h.chooseFolder.mockResolvedValueOnce(file);
    expect(await h.exporter.webp({ root: ROOT, path: PATH, targets })).toEqual({ kind: "failed", reason: "failed" });
    expect(h.render).not.toHaveBeenCalled();
    expect(readFileSync(file, "utf8")).toBe("not a folder");
  });

  test("multi-target WebP fails the items after the chosen folder was swapped, and the batch goes on", async () => {
    const h = harness();
    h.render
      .mockResolvedValueOnce({ ok: true, webp: bytes, width: 2, height: 2 })
      .mockImplementationOnce(async () => {
        renameSync(h.dir, `${h.dir}-moved`);
        mkdirSync(h.dir);
        return { ok: true, webp: bytes, width: 2, height: 2 };
      })
      .mockResolvedValueOnce({ ok: true, webp: bytes, width: 2, height: 2 });
    const targets = ["a", "b", "c"].map(frame => ({ anchor: { frame, selector: `#${frame}` } }));
    expect(await h.exporter.webp({ root: ROOT, path: PATH, targets })).toEqual({
      kind: "done",
      items: [{ kind: "exported" }, { kind: "failed", reason: "failed" }, { kind: "failed", reason: "failed" }],
      reveal: expect.any(String),
    });
    expect(h.render).toHaveBeenCalledTimes(3);
    expect(readdirSync(h.dir)).toEqual([]);
    expect(readdirSync(`${h.dir}-moved`)).toEqual(["login-a.webp"]);
  });

  test("multi-target WebP refuses malformed batches before any folder dialog and holds the per-canvas export lock across the whole batch", async () => {
    const h = harness();
    for (const bad of [
      { root: ROOT, path: PATH, targets: [] },
      { root: ROOT, path: PATH, targets: Array.from({ length: 33 }, () => ({ anchor: { frame: "f", selector: "#f" } })) },
      { root: ROOT, path: PATH, targets: [{ anchor: {} }] },
      { root: ROOT, path: PATH, targets: [{ anchor: { frame: "f" }, tag: "../bad" }] },
    ]) {
      expect(await h.exporter.webp(bad)).toEqual({ kind: "refused", reason: "notListed" });
    }
    expect(h.chooseFolder).not.toHaveBeenCalled();

    let finishFirst!: (result: RenderResult) => void;
    h.render.mockImplementationOnce(() => new Promise<RenderResult>(resolve => { finishFirst = resolve; }));
    const batch = h.exporter.webp({
      root: ROOT,
      path: PATH,
      targets: [{ anchor: { frame: "a", selector: "#a" } }, { anchor: { frame: "b", selector: "#b" } }],
    });
    await vi.waitFor(() => expect(finishFirst).toBeDefined());
    expect(await h.exporter.webp(webp)).toEqual({ kind: "refused", reason: "exporting" });
    expect(await h.exporter.prototype({ root: ROOT, path: PATH, frame: "home" })).toEqual({ kind: "refused", reason: "exporting" });
    finishFirst({ ok: true, webp: bytes, width: 2, height: 2 });
    expect(await batch).toMatchObject({ kind: "done" });
  });
});
