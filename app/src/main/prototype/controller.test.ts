import { describe, expect, test, vi } from "vitest";
import type { CanvasRow, FolderEntry } from "../view";
import { createPrototypeController, type PrototypeHost } from "./controller";
import type { Rect } from "./fit";
import { PROTOTYPE_CHANNELS, type PrototypeMode, type PrototypeView } from "./ipc";
import type { PrototypeSize } from "./mark";

const base = "http://127.0.0.1:5123/t/tok/";
const proto: CanvasRow = { path: ".doan/canvases/proto.html", url: `${base}k1/.doan/canvases/proto.html`, id: "proto" };
const other: CanvasRow = { path: ".doan/canvases/other.html", url: `${base}k1/.doan/canvases/other.html`, id: "other" };
const play = { root: "/r", path: proto.path, frame: "phone", mark: "390x844" };
const phone = { width: 390, height: 844 };
const BOX: Rect = { x: 0, y: 28, width: 344, height: 744 };
// The run's report, and its frames as main numbers them.
const reported = [{ id: "phone", title: "Phone", size: "390x844", index: 0 }, { id: "tablet", size: "820x1180", index: 1 }];
const parents = [null, null];
const frames = [{ id: "phone", title: "Phone", size: "390x844", number: "1" }, { id: "tablet", size: "820x1180", number: "2" }];

function setup() {
  let entries: FolderEntry[] = [{ path: "/r", kind: "list", canvases: [proto], servedRev: 0 }];
  const calls: unknown[] = [];
  const views: PrototypeView[] = [];
  type Still = { png: Uint8Array; box: Rect } | null;
  let capture: (mark: PrototypeSize, mode: PrototypeMode) => Promise<Still> = async () => ({ png: new Uint8Array([1, 2]), box: BOX });
  // What the window gives the panel on a fit with it open, and on opening it.
  let fittedPanel: number | null = null;
  let openedPanel = 280;
  let contentWidth = 1000;
  const host: PrototypeHost = {
    contentWidth: () => contentWidth,
    create: (size, panel) => { calls.push(panel === null ? ["create", size] : ["create", size, panel]); return panel === null ? null : fittedPanel ?? panel; },
    fit: (size, panel) => { calls.push(panel === null ? ["fit", size] : ["fit", size, panel]); return panel === null ? null : fittedPanel ?? panel; },
    openPanel: remembered => { calls.push(["openPanel", remembered]); return openedPanel; },
    closePanel: () => { calls.push(["closePanel"]); },
    activate: () => calls.push(["activate"]),
    load: run => calls.push(["load", run]),
    kill: gen => calls.push(["kill", gen]),
    destroy: () => calls.push(["destroy"]),
    reread: root => calls.push(["reread", root]),
    sendView: view => { calls.push(["view", view.gen, view.phase]); views.push(view); },
    capture: (mark, mode, panel) => { calls.push(panel === 0 ? ["capture", mark, mode] : ["capture", mark, mode, panel]); return capture(mark, mode); },
    sendSnapshot: snapshot => calls.push(["snapshot", snapshot.gen, Array.from(snapshot.png), snapshot.box]),
  };
  const controller = createPrototypeController(host, () => entries);
  return {
    controller, calls, views,
    setEntries: (next: FolderEntry[]) => { entries = next; },
    setCapture: (next: typeof capture) => { capture = next; },
    setFittedPanel: (next: number | null) => { fittedPanel = next; },
    setOpenedPanel: (next: number) => { openedPanel = next; },
    resize: (width: number) => { contentWidth = width; },
  };
}

function opened() {
  const t = setup();
  t.controller.play("main", play);
  t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 1, state: "ready", size: "390x844", frames: reported, parents, gotos: [] });
  t.calls.length = 0;
  return t;
}

describe("prototype controller", () => {
  test("rejects app-control writes for a replaced prototype run or a different canvas", () => {
    const t = opened(), target = { root: "/r", path: proto.path, gen: 1 };
    expect(t.controller.control({ ...target, gen: 0 }, { kind: "mode", mode: "responsive" })).toBe(false);
    expect(t.controller.control({ ...target, path: other.path }, { kind: "close" })).toBe(false);
    expect(t.controller.snapshot()?.mode).toBe("fit");
    expect(t.controller.control(target, { kind: "mode", mode: "responsive" })).toBe(true);
    expect(t.controller.snapshot()?.mode).toBe("responsive");
    expect(t.controller.control(target, { kind: "reload" })).toBe(true);
    expect(t.controller.control(target, { kind: "close" })).toBe(false);
    expect(t.controller.snapshot()?.gen).toBe(2);
  });

  test("app-control choose, back and forward change an open prototype window in place without activating it", () => {
    const t = opened();
    expect(t.controller.control({ root: "/r", path: proto.path, gen: 1 }, { kind: "choose", frame: "tablet" })).toBe(true);
    expect(t.calls).not.toContainEqual(["activate"]);
    expect(t.calls).toContainEqual(["load", { gen: 2, url: proto.url, frame: "tablet" }]);
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 2, state: "ready", size: "820x1180", frames: reported, parents, gotos: [] });
    t.calls.length = 0;

    // Choosing the already-playing frame through control also does not activate the window.
    expect(t.controller.control({ root: "/r", path: proto.path, gen: 2 }, { kind: "choose", frame: "tablet" })).toBe(true);
    expect(t.calls).not.toContainEqual(["activate"]);
    t.calls.length = 0;

    expect(t.controller.control({ root: "/r", path: proto.path, gen: 2 }, { kind: "back" })).toBe(true);
    expect(t.calls).not.toContainEqual(["activate"]);
    expect(t.calls).toContainEqual(["load", { gen: 3, url: proto.url, frame: "phone" }]);
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 3, state: "ready", size: "390x844", frames: reported, parents, gotos: [] });
    t.calls.length = 0;

    expect(t.controller.control({ root: "/r", path: proto.path, gen: 3 }, { kind: "forward" })).toBe(true);
    expect(t.calls).not.toContainEqual(["activate"]);
    expect(t.calls).toContainEqual(["load", { gen: 4, url: proto.url, frame: "tablet" }]);
  });
  test("a play from the main window creates the window, arms the run and sends its view", () => {
    const t = setup();
    t.controller.play("main", play);
    expect(t.calls).toEqual([["create", { width: 390, height: 844 }], ["load", { gen: 1, url: proto.url, frame: "phone" }], ["view", 1, "loading"]]);
    expect(t.views[0]).toMatchObject({ frame: "phone", canvas: "proto", run: { url: proto.url, markWidth: 390 } });
  });

  test("a play from any other sender or with a forged payload does nothing", () => {
    const t = setup();
    t.controller.play("prototype", play);
    t.controller.play("main", { ...play, root: "/elsewhere" });
    t.controller.play("main", { ...play, url: "http://evil/" });
    expect(t.calls).toEqual([]);
  });

  test("window requests need the prototype role; read answers the view", () => {
    const t = opened();
    expect(t.controller.request(PROTOTYPE_CHANNELS.read, "main", undefined)).toBeNull();
    expect(t.controller.request(PROTOTYPE_CHANNELS.read, "prototype", { x: 1 })).toBeNull();
    expect(t.controller.request(PROTOTYPE_CHANNELS.read, "prototype", undefined)).toMatchObject({ phase: "ready", frames });
    t.controller.request(PROTOTYPE_CHANNELS.close, "main", undefined);
    t.controller.request(PROTOTYPE_CHANNELS.choose, "main", { frame: "tablet" });
    expect(t.calls).toEqual([]);
  });

  test("an unchanged view is not sent again", () => {
    const t = opened();
    t.controller.listChanged();
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 1, state: "ready", size: "390x844", frames: reported, parents, gotos: [] });
    expect(t.calls).toEqual([]);
  });

  test("choosing another frame stills the ready screen, then activates and loads a new run in the window as it is", async () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    const effects = [["capture", phone, "fit"], ["activate"], ["load", { gen: 2, url: proto.url, frame: "tablet" }]];
    expect(t.calls).toEqual(effects);
    await vi.waitFor(() => expect(t.calls).toEqual([...effects, ["snapshot", 2, [1, 2], BOX], ["view", 2, "loading"]]));
  });

  test("a reload, Retry or source change of a ready run stills it under the new run's gen", async () => {
    for (const leave of [
      (t: ReturnType<typeof opened>) => t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 1 }),
      (t: ReturnType<typeof opened>) => { t.setEntries([{ path: "/r", kind: "list", canvases: [{ ...proto, rev: 2 }], servedRev: 0 }]); t.controller.listChanged(); },
    ]) {
      const t = opened();
      leave(t);
      expect(t.calls).toEqual([["capture", phone, "fit"], ["load", { gen: 2, url: proto.url, frame: "phone" }]]);
      await vi.waitFor(() => expect(t.calls.slice(2)).toEqual([["snapshot", 2, [1, 2], BOX], ["view", 2, "loading"]]));
    }
  });

  test("staying ready or closing takes no still", async () => {
    const t = opened();
    t.controller.play("main", play);
    t.controller.request(PROTOTYPE_CHANNELS.frames, "prototype", { gen: 1, frames: reported.slice(0, 1), parents, gotos: [] });
    t.controller.listChanged();
    t.controller.request(PROTOTYPE_CHANNELS.close, "prototype", undefined);
    await Promise.resolve();
    expect(t.calls.some(call => Array.isArray(call) && call[0] === "capture")).toBe(false);
  });

  test("a timeout kills the run's renderer", () => {
    const t = setup();
    t.controller.play("main", play);
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 1, state: "timeout" });
    expect(t.calls).toEqual([["kill", 1], ["view", 1, "init-failed"]]);
  });

  test("a read failure applies only to the loading run's gen", () => {
    const t = setup();
    t.controller.play("main", play);
    t.calls.length = 0;
    t.controller.readFailed(2, "HTTP 404");
    expect(t.calls).toEqual([]);
    t.controller.readFailed(1, "HTTP 404");
    expect(t.views.at(-1)).toMatchObject({ phase: "read-failed", detail: "HTTP 404" });
  });

  test("a ready run that turns unavailable sends its snapshot before the view", async () => {
    const t = opened();
    t.setEntries([{ path: "/r", kind: "list", canvases: [], servedRev: 0 }]);
    t.controller.listChanged();
    expect(t.calls).toEqual([["capture", phone, "fit"]]);
    await vi.waitFor(() => expect(t.calls).toEqual([["capture", phone, "fit"], ["snapshot", 1, [1, 2], BOX], ["view", 1, "frame-unavailable"]]));
  });

  test("a later view waits behind a capture, and a failed capture still sends the view", async () => {
    const t = opened();
    let release: (still: { png: Uint8Array; box: Rect } | null) => void = () => {};
    t.setCapture(() => new Promise(done => { release = done; }));
    t.setEntries([{ path: "/r", kind: "list", canvases: [], servedRev: 0 }]);
    t.controller.listChanged();
    t.setEntries([{ path: "/r", kind: "list", canvases: [{ ...proto, rev: 2 }], servedRev: 0 }]);
    t.controller.listChanged();
    // Leaving frame-unavailable is not leaving a ready run, so the restore takes no second still.
    expect(t.calls).toEqual([["capture", phone, "fit"], ["load", { gen: 2, url: proto.url, frame: "phone" }]]);
    release(null);
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 2, "loading"]));
    expect(t.calls.some(call => Array.isArray(call) && call[0] === "snapshot")).toBe(false);
  });

  test("a run that was loading gets no snapshot", async () => {
    const t = setup();
    t.controller.play("main", play);
    t.setEntries([]);
    t.controller.listChanged();
    await Promise.resolve();
    expect(t.calls.some(call => Array.isArray(call) && call[0] === "capture")).toBe(false);
  });

  test("closing destroys the window once; a reopened window gets its view again", () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.close, "prototype", undefined);
    t.controller.windowClosing();
    expect(t.calls).toEqual([["destroy"]]);
    t.calls.length = 0;
    t.controller.play("main", play);
    expect(t.calls).toEqual([["create", { width: 390, height: 844 }], ["load", { gen: 2, url: proto.url, frame: "phone" }], ["view", 2, "loading"]]);
  });

  // PRODUCT §5 items 1 and 10: Remove from Doan and `doan remove` close the window playing a canvas of a removed root.
  test("removing the playing canvas's root closes the window as its Close does", () => {
    const t = opened();
    t.controller.rootsRemoved(["/elsewhere", "/r"]);
    expect(t.calls).toEqual([["destroy"]]);
    expect(t.controller.playing()).toBeNull();
  });

  test("removing other roots, or any root while closed, leaves the window as it is", () => {
    const t = opened();
    t.controller.rootsRemoved(["/elsewhere"]);
    expect(t.calls).toEqual([]);
    expect(t.controller.playing()).toMatchObject({ root: "/r" });
    const closed = setup();
    closed.controller.rootsRemoved(["/r"]);
    expect(closed.calls).toEqual([]);
  });

  test("a native close of a loading run kills it before the window goes", () => {
    const t = setup();
    t.controller.play("main", play);
    t.calls.length = 0;
    t.controller.windowClosing();
    expect(t.calls).toEqual([["kill", 1], ["destroy"]]);
  });

  test("a kill re-sends the latest still under the new view's gen, before that view", async () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 2, "loading"]));
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.back, "prototype", undefined);
    const effects = [["activate"], ["kill", 2], ["load", { gen: 3, url: proto.url, frame: "phone" }]];
    expect(t.calls).toEqual([...effects, ["snapshot", 3, [1, 2], BOX], ["view", 3, "loading"]]);
    expect(t.views.at(-1)?.previousStopped).toBe(true);
  });

  test("a kill with no still yet, or after the window closed, sends no snapshot", async () => {
    const t = setup();
    t.controller.play("main", play);
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 1 });
    const u = opened();
    u.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    await vi.waitFor(() => expect(u.calls.at(-1)).toEqual(["view", 2, "loading"]));
    u.controller.request(PROTOTYPE_CHANNELS.close, "prototype", undefined);
    u.controller.play("main", play);
    u.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 3 });
    await vi.waitFor(() => expect(u.calls.at(-1)).toEqual(["view", 4, "loading"]));
    expect(t.calls.filter(call => Array.isArray(call) && call[0] === "snapshot")).toEqual([]);
    expect(u.calls.filter(call => Array.isArray(call) && call[0] === "snapshot")).toEqual([["snapshot", 2, [1, 2], BOX]]);
  });

  // POSTMORTEM 2026-10-25: an async completion from an earlier window must not publish into the next one.
  test("a still the closed window took is never re-sent into the next window", async () => {
    const t = opened();
    let release: (still: { png: Uint8Array; box: Rect } | null) => void = () => {};
    t.setCapture(() => new Promise(done => { release = done; }));
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    t.controller.request(PROTOTYPE_CHANNELS.close, "prototype", undefined);
    t.controller.windowClosing();
    t.controller.play("main", play);
    release({ png: new Uint8Array([7]), box: BOX });
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 3, "loading"]));
    // The new window's loading run is reloaded, which kills it: only a still of this window may stand for it.
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 3 });
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 4, "loading"]));
    expect(t.calls.filter(call => Array.isArray(call) && call[0] === "snapshot")).toEqual([]);
  });

  test("Retry of a row doan ls could not read asks the host to read the root again", () => {
    const t = setup();
    t.setEntries([{ path: "/r", kind: "list", canvases: [{ ...proto, error: { code: "read_failed", message: "boom" } }], servedRev: 0 }]);
    t.controller.play("main", play);
    expect(t.views.at(-1)?.phase).toBe("read-failed");
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 1 });
    expect(t.calls).toEqual([["reread", "/r"]]);
  });

  test("a still that finishes after a kill stands for the stopped screen, under the kill's gen", async () => {
    const t = opened();
    let release: (still: { png: Uint8Array; box: Rect } | null) => void = () => {};
    t.setCapture(() => new Promise(done => { release = done; }));
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    // Back kills the tablet load before Phone's still came back.
    t.controller.request(PROTOTYPE_CHANNELS.back, "prototype", undefined);
    release({ png: new Uint8Array([7]), box: { x: 1, y: 2, width: 3, height: 4 } });
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 3, "loading"]));
    expect(t.calls.filter(call => Array.isArray(call) && call[0] === "snapshot")).toEqual([["snapshot", 3, [7], { x: 1, y: 2, width: 3, height: 4 }]]);
  });

  test("a still that could not be read clears the last one, so a kill never re-sends another frame's screen", async () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 2, "loading"]));
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 2, state: "ready", size: "820x1180", frames: reported, parents, gotos: [] });
    t.setCapture(async () => null);
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "phone" });
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 3, "loading"]));
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.back, "prototype", undefined);
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 4, "loading"]));
    expect(t.calls.filter(call => Array.isArray(call) && call[0] === "snapshot")).toEqual([]);
  });
  test("a viewport switch sends only the new view; the mode in use, another role or a bad payload does nothing", () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.mode, "prototype", { mode: "responsive" });
    expect(t.calls).toEqual([["view", 1, "ready"]]);
    expect(t.views.at(-1)).toMatchObject({ gen: 1, phase: "ready", mode: "responsive" });
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.mode, "prototype", { mode: "responsive" });
    t.controller.request(PROTOTYPE_CHANNELS.mode, "main", { mode: "fit" });
    t.controller.request(PROTOTYPE_CHANNELS.mode, "prototype", { mode: "zoom" });
    t.controller.request(PROTOTYPE_CHANNELS.mode, "prototype", undefined);
    expect(t.calls).toEqual([]);
    expect(t.controller.request(PROTOTYPE_CHANNELS.read, "prototype", undefined)).toMatchObject({ mode: "responsive" });
  });

  test("a switch while loading keeps the run: no load, kill or new gen, and its result still lands", () => {
    const t = setup();
    t.controller.play("main", play);
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.mode, "prototype", { mode: "responsive" });
    expect(t.calls).toEqual([["view", 1, "loading"]]);
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 1, state: "ready", size: "390x844", frames: reported, parents, gotos: [] });
    expect(t.calls.at(-1)).toEqual(["view", 1, "ready"]);
    expect(t.views.at(-1)?.mode).toBe("responsive");
  });

  test("the still is taken with the leaving run's mark and the mode it was shown in", async () => {
    const t = setup();
    t.controller.play("main", play);
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 1, state: "ready", size: "400x700", frames: reported, parents, gotos: [] });
    t.controller.request(PROTOTYPE_CHANNELS.mode, "prototype", { mode: "responsive" });
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 1 });
    expect(t.calls[0]).toEqual(["capture", { width: 400, height: 700 }, "responsive"]);
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 2, "loading"]));
  });

  test("a re-sent still keeps the box it was taken with, after a mode switch too", async () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 2, "loading"]));
    t.setCapture(async () => ({ png: new Uint8Array([9]), box: { x: 0, y: 0, width: 1, height: 1 } }));
    t.controller.request(PROTOTYPE_CHANNELS.mode, "prototype", { mode: "responsive" });
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.back, "prototype", undefined);
    await vi.waitFor(() => expect(t.calls.at(-1)).toEqual(["view", 3, "loading"]));
    expect(t.calls.filter(call => Array.isArray(call) && call[0] === "snapshot")).toEqual([["snapshot", 3, [1, 2], BOX]]);
  });
});


// `doan open --prototype` (app-socket v6): main has judged the target and size; the same transition as Play runs.
describe("playFromCli", () => {
  const target = { root: "/r", canvas: { id: "proto" }, frame: "phone" };

  test("opens the window on the frame, as the main window's Play does", () => {
    const t = setup();
    expect(t.controller.playFromCli({ target, size: phone })).toBe("played");
    expect(t.calls).toEqual([["create", phone], ["load", { gen: 1, url: proto.url, frame: "phone" }], ["view", 1, "loading"]]);
  });

  test("the frame already playing only comes forward: no new run", () => {
    const t = opened();
    expect(t.controller.playFromCli({ target, size: phone })).toBe("activated");
    expect(t.calls).toEqual([["activate"]]);
  });

  test("another frame plays in the same window and goes on its history", async () => {
    const t = opened();
    expect(t.controller.playFromCli({ target: { ...target, frame: "tablet" }, size: { width: 820, height: 1180 } })).toBe("played");
    // The ready run's still goes out first, so the view follows it.
    await vi.waitFor(() => expect(t.views.at(-1)?.gen).toBe(2));
    expect(t.calls.filter(call => Array.isArray(call) && call[0] !== "capture" && call[0] !== "snapshot")).toEqual([
      ["activate"], ["load", { gen: 2, url: proto.url, frame: "tablet" }], ["view", 2, "loading"],
    ]);
    expect(t.views.at(-1)).toMatchObject({ frame: "tablet", canGoBack: true });
  });

  test("a canvas gone from the list since the decision is refused and nothing happens", () => {
    const t = setup();
    t.setEntries([{ path: "/r", kind: "list", canvases: [], servedRev: 0 }]);
    expect(t.controller.playFromCli({ target, size: phone })).toBe("refused");
    expect(t.calls).toEqual([]);
  });
});

// `prototype:export`: the window names what it showed at the click; main exports only what still plays.
describe("exportTarget", () => {
  const clicked = { root: "/r", path: proto.path, frame: "phone" };

  test("the view names the playing target's root and canvas path, which Export sends back", () => {
    const t = opened();
    expect(t.controller.request(PROTOTYPE_CHANNELS.read, "prototype", undefined)).toMatchObject({ root: "/r", path: proto.path, frame: "phone" });
  });

  test("the frame that still plays is exported", () => {
    expect(opened().controller.exportTarget("prototype", clicked)).toEqual(clicked);
  });

  test("a click on a frame that no longer plays is refused as changed", () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    expect(t.controller.exportTarget("prototype", clicked)).toEqual({ kind: "refused", reason: "changed" });
  });

  test("a canvas whose ID two rows now share has no exportable target", () => {
    const t = opened();
    t.setEntries([{ path: "/r", kind: "list", canvases: [proto, { ...proto, path: ".doan/canvases/copy.html" }], servedRev: 0 }]);
    expect(t.controller.exportTarget("prototype", clicked)).toEqual({ kind: "refused", reason: "notListed" });
  });

  test("another sender, a malformed target or a closed window is refused before anything else", () => {
    const t = opened();
    expect(t.controller.exportTarget("main", clicked)).toEqual({ kind: "refused", reason: "notListed" });
    expect(t.controller.exportTarget("prototype", { ...clicked, frame: "" })).toEqual({ kind: "refused", reason: "notListed" });
    expect(setup().controller.exportTarget("prototype", clicked)).toEqual({ kind: "refused", reason: "notListed" });
  });
});

describe("the conversation panel", () => {
  test("opening asks the window to make room and keeps the width it gave; closing leaves the size to the window", () => {
    const t = opened();
    t.setOpenedPanel(320);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    expect(t.calls).toEqual([["openPanel", null], ["view", 1, "ready"]]);
    expect(t.views.at(-1)?.panel).toEqual({ open: true, width: 320 });
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true, width: 400 });
    expect(t.calls).toEqual([["view", 1, "ready"]]);
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: false });
    expect(t.calls).toEqual([["closePanel"], ["view", 1, "ready"]]);
    expect(t.views.at(-1)?.panel).toEqual({ open: false, width: 400 });
    t.calls.length = 0;
    // Opening again starts from the remembered width.
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    expect(t.calls[0]).toEqual(["openPanel", 400]);
    expect(t.controller.panelOpen()).toBe(true);
  });

  test("a panel request from another role or with a bad width does nothing", () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.panel, "main", { open: true });
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true, width: 10 });
    expect(t.calls).toEqual([]);
  });

  test("the opening play with the panel open fits the window with it and keeps the width the fit gave", () => {
    const t = opened();
    t.setOpenedPanel(300);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    t.controller.windowClosing();
    t.calls.length = 0;
    t.setFittedPanel(280);
    t.controller.play("main", play);
    expect(t.calls[0]).toEqual(["create", phone, 300]);
    expect(t.views.at(-1)?.panel).toEqual({ open: true, width: 280 });
  });

  test("a frame change with the panel open keeps the window and the panel's width", async () => {
    const t = opened();
    t.setOpenedPanel(300);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    t.calls.length = 0;
    t.setFittedPanel(280);
    t.controller.request(PROTOTYPE_CHANNELS.choose, "prototype", { frame: "tablet" });
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 2, state: "ready", size: "900x1200", frames: reported, parents, gotos: [] });
    expect(t.calls.some(call => Array.isArray(call) && (call[0] === "fit" || call[0] === "create"))).toBe(false);
    await vi.waitFor(() => expect(t.views.at(-1)).toMatchObject({ gen: 2, phase: "ready", panel: { open: true, width: 300 } }));
  });

  test("the still of a ready run is taken with the open panel's width P, which capture leaves out with its gap", () => {
    const t = opened();
    t.setOpenedPanel(300);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 1 });
    expect(t.calls[0]).toEqual(["capture", phone, "fit", 300]);
  });

  // A link click the window forwards: main checks the role and shape, then judges it against its own run.
  test("a link to another listed frame starts it in the window as it is, without bringing the window forward", async () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.goto, "prototype", { gen: 1, goto: "tablet" });
    expect(t.calls.slice(0, 2)).toEqual([["capture", phone, "fit"], ["load", { gen: 2, url: proto.url, frame: "tablet" }]]);
    expect(t.calls.some(call => Array.isArray(call) && call[0] === "fit")).toBe(false);
    expect(t.calls.some(call => Array.isArray(call) && call[0] === "activate")).toBe(false);
    await vi.waitFor(() => expect(t.views.at(-1)).toMatchObject({ gen: 2, frame: "tablet", phase: "loading", canGoBack: true }));
    expect(t.controller.playingFrame()).toBe("tablet");
  });

  test("a link from the main window, with a malformed payload, for an old run or to a frame the run did not list does nothing", () => {
    const t = opened();
    t.controller.request(PROTOTYPE_CHANNELS.goto, "main", { gen: 1, goto: "tablet" });
    t.controller.request(PROTOTYPE_CHANNELS.goto, "prototype", { gen: 1, goto: "tablet", extra: true });
    t.controller.request(PROTOTYPE_CHANNELS.goto, "prototype", { gen: 0, goto: "tablet" });
    t.controller.request(PROTOTYPE_CHANNELS.goto, "prototype", { gen: 1, goto: "ghost" });
    t.controller.request(PROTOTYPE_CHANNELS.goto, "prototype", { gen: 1, goto: null });
    expect(t.calls).toEqual([]);
    expect(t.controller.playingFrame()).toBe("phone");
  });

  test("the run's links reach the view with its frames", () => {
    const t = setup();
    t.controller.play("main", play);
    const gotos = [{ value: "tablet", frames: ["phone"] }];
    t.controller.request(PROTOTYPE_CHANNELS.result, "prototype", { gen: 1, state: "ready", size: "390x844", frames: reported, parents, gotos });
    expect(t.views.at(-1)?.gotos).toEqual(gotos);
    t.controller.request(PROTOTYPE_CHANNELS.frames, "prototype", { gen: 1, frames: reported, parents, gotos: [] });
    expect(t.views.at(-1)?.gotos).toEqual([]);
  });

  test("the playing canvas names the target's root, key and last path; nothing while closed", () => {
    const t = opened();
    expect(t.controller.playing()).toEqual({ root: "/r", canvas: { id: "proto" }, path: proto.path });
    t.controller.request(PROTOTYPE_CHANNELS.close, "prototype", undefined);
    expect(t.controller.playing()).toBeNull();
    expect(t.controller.playingFrame()).toBeNull();
    expect(t.controller.panelOpen()).toBe(false);
  });
});

// Main keeps an open panel's width inside the window's range as it is now, since the view and the still's capture
// both read it; the renderer's own clamp is not enough.
describe("an open panel's width", () => {
  test("a change is cut to the current window: a 640 window keeps 280", () => {
    const t = opened();
    t.resize(640);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    for (const width of [400, 4096]) {
      t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true, width });
      expect(t.views.at(-1)?.panel, String(width)).toEqual({ open: true, width: 280 });
    }
  });

  test("a wide window takes a width up to half of it", () => {
    const t = opened();
    t.resize(1000);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true, width: 450 });
    expect(t.views.at(-1)?.panel).toEqual({ open: true, width: 450 });
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true, width: 900 });
    expect(t.views.at(-1)?.panel).toEqual({ open: true, width: 500 });
  });

  test("a width sent before the window shrank arrives cut, and the still is taken with the panel width that fits", () => {
    const t = opened();
    t.resize(1000);
    t.setOpenedPanel(500);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    t.resize(640);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true, width: 500 });
    expect(t.views.at(-1)?.panel).toEqual({ open: true, width: 280 });
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 1 });
    expect(t.calls[0]).toEqual(["capture", phone, "fit", 280]);
  });

  test("a stored width wider than the window shrunk to is not the panel width the still is taken with", () => {
    const t = opened();
    t.resize(1000);
    t.setOpenedPanel(500);
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    t.resize(640);
    t.calls.length = 0;
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 1 });
    expect(t.calls[0]).toEqual(["capture", phone, "fit", 280]);
  });
});

// prototype:showing is valid only for the canvas it was reported for: the generation moves whenever the playing canvas
// changes, also back to an earlier one, and stays for another frame of it or a reload.
describe("the playing canvas's generation", () => {
  test("moves on another canvas and back, not on another frame, a reload or the panel", () => {
    const t = opened();
    const first = t.controller.canvasGeneration();
    t.controller.play("main", { ...play, frame: "tablet" });
    t.controller.request(PROTOTYPE_CHANNELS.reload, "prototype", { gen: 2 });
    t.controller.request(PROTOTYPE_CHANNELS.panel, "prototype", { open: true });
    expect(t.controller.canvasGeneration()).toBe(first);
    t.setEntries([{ path: "/r", kind: "list", canvases: [proto, other], servedRev: 0 }]);
    t.controller.play("main", { root: "/r", path: other.path, frame: "card", mark: "300x200" });
    expect(t.controller.canvasGeneration()).toBe(first + 1);
    t.controller.play("main", play);
    expect(t.controller.canvasGeneration()).toBe(first + 2);
    t.controller.request(PROTOTYPE_CHANNELS.close, "prototype", undefined);
    expect(t.controller.canvasGeneration()).toBe(first + 3);
  });
});
