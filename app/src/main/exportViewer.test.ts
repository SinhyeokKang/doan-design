import { readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext, Script } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Eye, Hand, MousePointer2, Play } from "lucide-react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { _electron, type Frame, type Locator } from "playwright";
import { parseSync } from "rolldown/utils";
import { closeElectron, launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import { bounded, rememberApp } from "../../runtime/harness";
import { MAX_FRAMES, MAX_HREF, MAX_STRING, parseCanvasMessage } from "../renderer/canvasMessage";
import { INITIAL_HEIGHT, layoutHeight as appLayoutHeight, MAX_HEIGHT } from "../renderer/canvasView";
import { frameShownName } from "../renderer/canvasTree";
import { currentFrame as appCurrentFrame } from "../renderer/currentFrame";
import {
  FIRST_LAYOUT_TIMEOUT_MS, FIT_INSET, FIT_SCALE_MAX, fitFrame as appFitFrame, fitWidth as appFitWidth, LINE_PX, MAX_SCALE, MIN_SCALE, PAGE_PX,
  WHEEL_ZOOM_MAX, WHEEL_ZOOM_SENSITIVITY, wheelAction as appWheelAction, ZOOM_LIMITS, ZOOM_STEP, zoomAt as appZoomAt,
} from "../renderer/viewport";
import { inspectRowDefinitions } from "./inspect";
import { canScrollAxis, canvasScript, canvasScriptSource, clipText, documentHeight, frameBottom, nextHeight } from "./canvasScript";
import { OPEN_OVERLAY, toolShortcut as appToolShortcut, type ShortcutEvent } from "../renderer/canvasTool";
import { drawn, NOTHING_OPEN, OPEN_SURFACES } from "../renderer/drawnTarget.test-support";
import { editableTarget as appEditableTarget } from "../renderer/selection";
import { panBy as appPanBy } from "../renderer/viewport";
import { clampToArea as appClampToArea, edgePanStep as appEdgePanStep, edgePanVelocity as appEdgePanVelocity, stepToFrame as appStepToFrame } from "../renderer/edgePan";
import { PLAY_REASONS, playability as appPlayability, playableFrames as appPlayableFrames, type PlayInput } from "./prototype/playability";
import { linkGroups as appLinkGroups } from "./prototype/links";
import { MAX_PROTOTYPE_MARK as APP_MAX_PROTOTYPE_MARK } from "./prototype/mark";
import { canStep as appCanStep, EMPTY_HISTORY, recordEntry as appRecordEntry, stepHistory as appStepHistory } from "./prototype/history";
import { prototypeHeaderRows as appPrototypeHeaderRows, prototypeViewportBox as appPrototypeViewportBox } from "./prototype/fit";
import { drawerKey as appDrawerKey, groupDrawer as appGroupDrawer } from "../renderer/frameDrawerList";
import { bubbleItems as appBubbleItems } from "../renderer/bubbleItems";
import { measureLines as appMeasureLines } from "../renderer/measure";
import { frameDepths as appFrameDepths, frameName as appFrameName, frameNumbers as appFrameNumbers } from "../renderer/canvasTree";
import { drawerPlayRequest as appDrawerPlayRequest, playDrawer as appPlayDrawer, playRequest as appPlayRequest, playTooltip as appPlayTooltip, sizeBubblePlay as appSizeBubblePlay, type PlayState } from "../renderer/prototypePlay";
import { sizeLabel as appSizeLabel } from "../renderer/selection";
import { closedFocusTarget as appClosedFocusTarget } from "../renderer/prototypePlay";
import { parseFramesReport as appParseFramesReport, parseRunReport as appParseRunReport } from "./prototype/requests";
import { parsePrototypeMark as appParsePrototypeMark } from "./prototype/mark";
import { PROTOTYPE_LOAD_TIMEOUT_MS } from "./prototype/ipc";
import { CLOSE, drawerGroups as appDrawerGroups, drawerLabel as appDrawerLabel, EMPTY_DRAWER, exportAvailability as appExportAvailability, linkMove as appLinkMove, LOADING_LABEL, modeTooltip as appModeTooltip, RETRY, windowTitle as appWindowTitle } from "../renderer/prototype/view";
import { initialToastState, TOAST_MS, toastState as appToastState } from "../renderer/toastState";
import { prototypeScriptSource as appPrototypeScriptSource } from "./prototypeScript";
import { exportProgress as appExportProgress } from "../renderer/canvasRowMessages";
import { prototypeExportName as appPrototypeExportName } from "./canvasExport";
import { labelDragging as appLabelDragging, labelPlacement as appLabelPlacement, labelPress as appLabelPress, labelsMeasured as appLabelsMeasured, labelState as appLabelState, labelParts as appLabelParts, labelText as appLabelText, labelTargets as appLabelTargets, labelPlacements as appLabelPlacements } from "../renderer/frameLabels";

// The viewer files `doan export` embeds (cli/internal/export/viewer/). They are plain browser
// scripts, not app code, so this file is where they are held to the app's behaviour.
const read = (name: string): string => readFileSync(new URL(`../../../cli/internal/export/viewer/${name}`, import.meta.url), "utf8");
const lib = read("lib.js");
const measure = read("measure.js");
const shellJs = read("shell.js");
const shellCss = read("shell.css");
const shellHtml = read("shell.html");
// The app's prototype and size-bubble judgments, generated by app/scripts/viewerInspect.mjs. Read lazily so the rest of
// this file still runs when it is missing.
const readGenerated = (name: string): string => { try { return read(name); } catch { return ""; } };
const viewerAppJs = readGenerated("viewerApp.js");
// The browser player and the parts the board shares with it (its toast and the frame drawer's rows). It runs before
// shell.js, which runs only when the page is not a player window.
const playerJs = readGenerated("player.js");
const canvasInspectScripts = ["inspect.js", "inspectSelection.js"].map(read).join("\n");
const boardInspectScripts = ["inspectPanel.js", "inspectMessage.js", "inspectView.js"].map(read).join("\n");
const shellInspectScripts = [boardInspectScripts, viewerAppJs].join("\n");

// Every lib.js function and constant the tests reach, loaded in a context with no globals: a
// reference to `document` or `window` at load time, or a missing name, fails here.
const NAMES = [
  "MIN_SCALE", "MAX_SCALE", "ZOOM_STEP", "WHEEL_ZOOM_MAX", "WHEEL_ZOOM_SENSITIVITY", "LINE_PX", "PAGE_PX", "FIT_INSET", "FIT_SCALE_MAX",
  "FIRST_LAYOUT_TIMEOUT_MS", "INITIAL_HEIGHT", "MAX_HEIGHT", "REMEASURE_MS", "MAX_FRAMES", "MAX_STRING", "MAX_HREF",
  "nextHeight", "documentHeight", "frameBottom", "canScrollAxis", "clipText", "parseLayout", "parseWheel", "parseMessage", "acceptMessage",
  "fitScale", "fitWidth", "fitFrame", "zoomAt", "wheelAction", "geometry", "scrollFor", "viewFrom", "currentFrame", "layoutHeight",
  "initialViewer", "viewerLayout", "viewerTimeout", "frameName", "drawerView", "ZOOM_ITEMS", "zoomView", "shortcutCommand", "popupOpen", "popupKey", "popupBlur",
  "toolShortcut", "editableTarget", "panScroll", "layerShown", "escapeSelects", "toolbarMove", "TIP_DELAY_MS", "TIP_SKIP_MS", "tipWait",
];
// The player's rules, read as undefined when missing so the rest of this file still runs without them.
const PLAYER_NAMES = ["PLAY_HASH", "playHash", "playHashFor", "playerAddress", "boardMessage", "playerMessage", "playerRows", "restorePlayer", "playSrcdoc", "inlineScript"];
type Lib = Record<string, any>;
const load = (source: string): Lib => runInNewContext(`${source}\n({ ${NAMES.join(", ")}, ${PLAYER_NAMES.map(name => `${name}: typeof ${name} === "undefined" ? undefined : ${name}`).join(", ")} })`, {}) as Lib;
const v = load(lib);

// Vitest hands over the transformed function (types and comments gone, tabs, `.5`, hex literals in
// decimal, a `;` after a loop's brace), so both sides are reduced to tokens before they are compared.
function normalize(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .replace(/ ?([{}()[\];,:?<>=!+\-*/|&]) ?/g, "$1")
    .replace(/\};/g, "}")
    .replace(/;\}/g, "}")
    .replace(/(^|[^\w.])\.(\d)/g, "$10.$2")
    .replace(/\b0x[0-9a-f]+\b/gi, hex => String(parseInt(hex, 16)))
    .trim();
}

// The text of `function name(...) {...}` in a source, found by matching braces outside comments,
// strings and regular expressions' escapes.
function extractFunction(source: string, name: string): string {
  const start = source.search(new RegExp(`^[ \\t]*(?:async )?function ${name}\\(`, "m"));
  if (start < 0) throw new Error(`function ${name} not found`);
  return blockFrom(source, start, source.indexOf("{", source.indexOf(")", start)), `function ${name}`);
}

// The text from `start` through the block whose opening brace is at `open`.
function blockFrom(source: string, start: number, open: number, name: string): string {
  let depth = 0;
  let seen = false;
  for (let i = open; i < source.length; i++) {
    const rest = source.slice(i);
    if (rest.startsWith("//")) { i = source.indexOf("\n", i); continue; }
    if (rest.startsWith("/*")) { i = source.indexOf("*/", i) + 1; continue; }
    const ch = source[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; source[i] !== ch; i++) if (source[i] === "\\") i++;
      continue;
    }
    if (ch === "{") { depth++; seen = true; }
    if (ch === "}") depth--;
    if (seen && depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`${name} is not closed`);
}

describe("lib.js height and scroll rules", () => {
  const golden = { nextHeight, documentHeight, frameBottom, canScrollAxis, clipText };
  test.each(Object.entries(golden))("%s is the same function as in canvasScript.ts", (name, fn) => {
    const app = normalize(fn.toString());
    expect(app.length).toBeGreaterThan(40);
    expect(normalize(extractFunction(lib, name))).toBe(app);
  });

  test("the comparison fails when a copy drifts", () => {
    const drifted = lib.replace("Math.abs(inner - prev.sent) <= 1", "Math.abs(inner - prev.sent) <= 2");
    expect(drifted).not.toBe(lib);
    expect(normalize(extractFunction(drifted, "nextHeight"))).not.toBe(normalize(nextHeight.toString()));
    const dropped = lib.replace('link.position === "fixed"', 'link.position === "sticky"');
    expect(normalize(extractFunction(dropped, "frameBottom"))).not.toBe(normalize(frameBottom.toString()));
  });

  // Absolutely positioned frames and a document no taller than the iframe once it fits: the viewer's functions must
  // settle, not alternate.
  test("a canvas of absolutely positioned frames settles on its extent", () => {
    const inner = 150;
    let state = v.nextHeight(null, v.documentHeight(0, 405, inner, 405), inner, 0);
    expect(state.sent).toBe(405);
    const fitted = v.nextHeight(state, v.documentHeight(0, 405, 405, 405), 405, 0);
    expect(fitted.sent).toBe(405);
    state = fitted;
    expect(v.nextHeight(state, v.documentHeight(0, 405, 405, 405), 405, 0).sent).toBe(405);
  });
});

// The text of the statement `const name = ...;` in a source, ending at the first `;` outside brackets, strings and
// comments, so an arrow function's block body is taken whole.
function extractConst(source: string, name: string): string {
  const start = source.search(new RegExp(`\\bconst ${name} = `));
  if (start < 0) throw new Error(`const ${name} not found`);
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const rest = source.slice(i);
    if (rest.startsWith("//")) { i = source.indexOf("\n", i); continue; }
    if (rest.startsWith("/*")) { i = source.indexOf("*/", i) + 1; continue; }
    const ch = source[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; source[i] !== ch; i++) if (source[i] === "\\") i++;
      continue;
    }
    if ("([{".includes(ch)) depth++;
    if (")]}".includes(ch)) depth--;
    if (ch === ";" && depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`const ${name} is not closed`);
}

// measure.js copies these from the function canvasScript.ts injects, not from lib.js; the app calls the lib.js
// functions through its `lib` argument.
describe("measure.js frame walk and wheel hand-off", () => {
  const app = canvasScript.toString();
  const appConst = (name: string) => normalize(extractConst(app, name).replace(/\blib\./g, ""));
  // The compiled app writes every string in double quotes.
  const doubleQuoted = (text: string) => text.replace(/'([^'\\]*)'/g, (_, body: string) => JSON.stringify(body));
  test.each(["bodyClips", "ancestors", "scrollsFurther", "stylesheetPending"])("%s is the same as in canvasScript.ts", (name) => {
    expect(appConst(name).length).toBeGreaterThan(40);
    expect(doubleQuoted(normalize(extractConst(measure, name)))).toBe(appConst(name));
  });

  // The app keeps the first layout's time for its anchor retry; the viewer only needs whether it happened.
  const settledApp = () => appConst("stylesheetSettled").replace("firstLayoutAt!==null", "laidOut");
  test("stylesheetSettled is the same as in canvasScript.ts", () => {
    expect(settledApp()).toContain("laidOut");
    expect(normalize(extractConst(measure, "stylesheetSettled"))).toBe(settledApp());
  });

  test("the comparison fails when a copy drifts", () => {
    const drifted = measure.replace('rootStyle.overflowX !== "visible"', 'rootStyle.overflowX !== "hidden"');
    expect(normalize(extractConst(drifted, "bodyClips"))).not.toBe(appConst("bodyClips"));
    const walk = measure.replace("node !== null && node !== html", "node !== null");
    expect(normalize(extractConst(walk, "ancestors"))).not.toBe(appConst("ancestors"));
    const wheel = measure.replace("node !== document.body;", "node !== null;");
    expect(normalize(extractConst(wheel, "scrollsFurther"))).not.toBe(appConst("scrollsFurther"));
    const media = measure.replace(" && (!link.media || matchMedia(link.media).matches)", "");
    expect(doubleQuoted(normalize(extractConst(media, "stylesheetPending")))).not.toBe(appConst("stylesheetPending"));
    const settled = measure.replace('if (event.type === "error") failedSheets.add(event.target);', "");
    expect(normalize(extractConst(settled, "stylesheetSettled"))).not.toBe(settledApp());
  });
});

const appRemeasure = Number(/const REMEASURE_MS = (\d+);/.exec(readFileSync(new URL("../renderer/CanvasController.ts", import.meta.url), "utf8"))?.[1]);

describe("lib.js constants", () => {
  test("zoom and Fit constants are the app's", () => {
    expect({ MIN_SCALE: v.MIN_SCALE, MAX_SCALE: v.MAX_SCALE, ZOOM_STEP: v.ZOOM_STEP, WHEEL_ZOOM_MAX: v.WHEEL_ZOOM_MAX, WHEEL_ZOOM_SENSITIVITY: v.WHEEL_ZOOM_SENSITIVITY, LINE_PX: v.LINE_PX, PAGE_PX: v.PAGE_PX, FIT_SCALE_MAX: v.FIT_SCALE_MAX })
      .toEqual({ MIN_SCALE, MAX_SCALE, ZOOM_STEP, WHEEL_ZOOM_MAX, WHEEL_ZOOM_SENSITIVITY, LINE_PX, PAGE_PX, FIT_SCALE_MAX });
    expect(v.FIT_INSET).toEqual(FIT_INSET);
  });

  test("timing, height and message limits are the app's", () => {
    expect(v.FIRST_LAYOUT_TIMEOUT_MS).toBe(FIRST_LAYOUT_TIMEOUT_MS);
    expect(v.FIRST_LAYOUT_TIMEOUT_MS).toBe(5000);
    expect(v.INITIAL_HEIGHT).toBe(INITIAL_HEIGHT);
    expect(v.MAX_HEIGHT).toBe(MAX_HEIGHT);
    expect(appRemeasure).toBeGreaterThan(0);
    expect(v.REMEASURE_MS).toBe(appRemeasure);
    expect(v.MAX_FRAMES).toBe(MAX_FRAMES);
    expect(v.MAX_STRING).toBe(MAX_STRING);
    expect(v.MAX_HREF).toBe(MAX_HREF);
  });
});

const viewports = [{ width: 960, height: 544 }, { width: 1440, height: 900 }, { width: 100, height: 100 }, { width: 64, height: 160 }, { width: 0, height: 0 }];

describe("lib.js zoom math", () => {
  test("fitScale equals the app's Fit scale", () => {
    for (const viewport of viewports) {
      for (const width of [0, 1, 320, 960, 1440, 2000, 100000]) {
        expect(v.fitScale(width, viewport, FIT_INSET)).toBe(appFitWidth(width, viewport, FIT_INSET).scale);
      }
    }
  });

  test("fitWidth, fitFrame, zoomAt and currentFrame equal the app's", () => {
    const current = { x: 10, y: -20, scale: 0.7 };
    const rects = [{ x: 0, y: 0, width: 360, height: 500 }, { x: 40, y: 1160, width: 1200, height: 3000 }, { x: 5, y: 5, width: 0, height: 10 }, { x: -20, y: 30, width: 50, height: 0 }];
    for (const viewport of viewports) {
      expect(v.fitWidth(1440, viewport)).toEqual(appFitWidth(1440, viewport, FIT_INSET));
      for (const rect of rects) expect(v.fitFrame(rect, viewport, current)).toEqual(appFitFrame(rect, viewport, FIT_INSET, current));
      const frames = [rects[0]!, { x: 0, y: 0, width: 2000, height: 2000 }, { x: 100, y: 100, width: 100, height: 100 }];
      for (const view of [current, { x: 0, y: 0, scale: 1 }, { x: -500, y: -300, scale: 2 }, { x: 300, y: 700, scale: 0.2 }]) {
        expect(v.currentFrame(frames, view, viewport)).toBe(appCurrentFrame(frames, view, viewport));
        expect(v.currentFrame([], view, viewport)).toBe(appCurrentFrame([], view, viewport));
      }
    }
    for (const factor of [1.25, 0.8, 100, 0.001, 0, -1, NaN, Infinity]) {
      expect(v.zoomAt(current, factor, { x: 400, y: 300 })).toEqual(appZoomAt(current, factor, { x: 400, y: 300 }, ZOOM_LIMITS));
    }
  });

  test("wheelAction equals the app's for each delta mode", () => {
    const inputs = [
      { dx: 0, dy: 100, ctrl: true, meta: false, deltaMode: 0 },
      { dx: 0, dy: -3, ctrl: false, meta: true, deltaMode: 1 },
      { dx: 0, dy: 2, ctrl: true, meta: false, deltaMode: 2 },
      { dx: 0, dy: NaN, ctrl: true, meta: false, deltaMode: 0 },
      { dx: 0, dy: Infinity, ctrl: true, meta: false, deltaMode: 0 },
      { dx: 12, dy: -30, ctrl: false, meta: false, deltaMode: 0 },
      { dx: 1, dy: 2, ctrl: false, meta: false, deltaMode: 1 },
      { dx: NaN, dy: Infinity, ctrl: false, meta: false, deltaMode: 2 },
    ];
    for (const input of inputs) expect(v.wheelAction(input)).toEqual(appWheelAction(input));
  });

  test("layoutHeight equals the app's within one document", () => {
    for (const current of [150, 580, 0]) {
      for (const layout of [{ height: 900, viewport: current }, { height: 900, viewport: current + 1 }, { height: 900, viewport: current + 2 }, { height: 999999, viewport: current }, { height: 0, viewport: current }]) {
        expect(v.layoutHeight(current, layout)).toBe(appLayoutHeight("https://x/a.html", current, { ...layout, href: "https://x/a.html" }));
      }
    }
  });

  test("a view survives the trip through scroll offsets", () => {
    const viewport = { width: 960, height: 544 };
    for (const scale of [0.05, 0.62, 1, 2.5, 4]) {
      const geom = v.geometry(scale, 1440, 1662, viewport);
      for (const view of [{ x: geom.left - 100, y: geom.top - 250, scale }, { x: geom.left, y: geom.top, scale }]) {
        expect(v.viewFrom(v.scrollFor(view, geom), scale, geom)).toEqual(view);
      }
    }
  });

  test("the board is centred when it is narrower than the window and keeps the inset when it is wider", () => {
    const viewport = { width: 1000, height: 600 };
    expect(v.geometry(0.5, 800, 1000, viewport)).toEqual({ left: 300, top: 80, minWidth: 464, height: 660 });
    expect(v.geometry(1, 1440, 1000, viewport)).toEqual({ left: 32, top: 80, minWidth: 1504, height: 1160 });
    // Fit puts the board at the top inset with scroll 0.
    const fit = v.fitWidth(1440, viewport);
    expect(v.scrollFor(fit, v.geometry(fit.scale, 1440, 1000, viewport)).top).toBe(0);
  });
});

const frame = (extra: Record<string, unknown> = {}) => ({ id: "a", x: 0, y: 0, width: 10, height: 10, ...extra });
const layout = (extra: Record<string, unknown> = {}) => ({ type: "layout", href: "about:srcdoc", height: 500, viewport: 150, frames: [frame()], ...extra });

describe("message validation", () => {
  const rejected: [string, unknown][] = [
    ["a string", "layout"],
    ["null", null],
    ["an array", [layout()]],
    ["an unknown type", { type: "select", href: "x" }],
    ["a layout without href", layout({ href: undefined })],
    ["a layout with a numeric href", layout({ href: 1 })],
    ["a layout with an href over the limit", layout({ href: "x".repeat(MAX_HREF + 1) })],
    ["a negative height", layout({ height: -1 })],
    ["a non-finite height", layout({ height: Infinity })],
    ["a string height", layout({ height: "500" })],
    ["a negative viewport", layout({ viewport: -1 })],
    ["frames that are not an array", layout({ frames: {} })],
    ["a wheel without ctrl", { type: "wheel", dx: 0, dy: 1, meta: false, deltaMode: 0, x: 0, y: 0 }],
    ["a wheel with delta mode 3", { type: "wheel", dx: 0, dy: 1, ctrl: false, meta: false, deltaMode: 3, x: 0, y: 0 }],
    ["a wheel with a NaN position", { type: "wheel", dx: 0, dy: 1, ctrl: false, meta: false, deltaMode: 0, x: NaN, y: 0 }],
    ["a wheel with an infinite delta", { type: "wheel", dx: Infinity, dy: 1, ctrl: false, meta: false, deltaMode: 0, x: 0, y: 0 }],
  ];
  test.each(rejected)("drops %s", (_label, data) => {
    expect(v.parseMessage(data)).toBeNull();
  });

  test("keeps a valid layout as a fresh object with only the fields the page reads", () => {
    const gotos = [{ value: "a", frame: 0, extra: 1 }];
    const input = layout({ document: "tok", seq: 3, frames: [frame({ title: "Cart", implements: "x", prototype: "390x844" })], gotos, extra: { a: 1 } });
    const parsed = v.parseMessage(input);
    expect(parsed).toEqual({ type: "layout", height: 500, viewport: 150, frames: [{ id: "a", title: "Cart", prototype: "390x844", x: 0, y: 0, width: 10, height: 10 }], total: 1, gotos: [{ value: "a", frame: 0 }] });
    expect(parsed.frames[0]).not.toBe(input.frames[0]);
    expect(parsed.gotos[0]).not.toBe(gotos[0]);
  });

  // Play prototype judges the frames and links the layout reports, so the viewer keeps them as the app's
  // canvasMessage.ts does: the raw mark, `cut`, `parent` mapped onto the kept list, and the links.
  test("agrees with the app on which layouts are valid and which frames and links they list", () => {
    const cases = [
      layout(), layout({ frames: [] }), layout({ frames: [frame({ title: 5 })] }), layout({ frames: [frame({ width: -1 }), frame({ id: "b" })] }),
      layout({ frames: [frame({ id: "q".repeat(300), title: "t".repeat(300) })] }), layout({ frames: [frame({ id: "\u{1f600}".repeat(150) })] }),
      layout({ frames: [null, 3, frame({ id: "ok" })] }), layout({ height: 0 }), layout({ viewport: 0 }),
      layout({ frames: Array.from({ length: MAX_FRAMES + 5 }, (_, i) => frame({ id: `f${i}` })) }),
      layout({ frames: [frame({ prototype: "390x844" }), frame({ id: "b", prototype: "x".repeat(33) }), frame({ id: "c", prototype: 5 }), frame({ id: "d", prototype: "1x1", cut: true })] }),
      layout({ frames: [frame({ id: "outer" }), frame({ id: "bad", width: -1, parent: 0 }), frame({ id: "inner", parent: 1 }), frame({ id: "deep", parent: 0 }), frame({ id: "self", parent: 4 }), frame({ id: "late", parent: 9 }), frame({ id: "half", parent: 0.5 })] }),
      layout({ frames: [frame({ id: "a" }), frame({ id: "b", width: -1 }), frame({ id: "c" })], gotos: [{ value: "x" }, { value: "y", frame: 0 }, { value: "z", frame: 1 }, { value: "w", frame: 2 }, { value: "v", frame: 7 }, { value: 3 }, null, { value: "u".repeat(201) }, { value: "t".repeat(200), frame: -1 }] }),
      layout({ gotos: Array.from({ length: 1005 }, (_, i) => ({ value: `g${i}` })) }),
      layout({ gotos: {} }), layout({ gotos: "a" }), layout({ gotos: null }),
    ];
    for (const input of cases) {
      const mine = v.parseMessage(input);
      const app = parseCanvasMessage(input);
      expect(mine === null, JSON.stringify(input).slice(0, 200)).toBe(app === null);
      if (mine !== null && app !== null && app.type === "layout") {
        expect(mine.frames).toEqual(app.frames);
        expect(mine.gotos).toEqual(app.gotos);
        expect(mine.height).toBe(app.height);
        expect(mine.viewport).toBe(app.viewport);
      }
    }
  });

  test("the mark and link limits are the app's", () => {
    const limits = runInNewContext(`${lib}\n({ MAX_PROTOTYPE_MARK, MAX_GOTOS })`, {}) as { MAX_PROTOTYPE_MARK: number; MAX_GOTOS: number };
    const app = readFileSync(new URL("../renderer/canvasMessage.ts", import.meta.url), "utf8");
    expect(limits.MAX_GOTOS).toBe(Number(/MAX_GOTOS = (\d+)/.exec(app)?.[1]));
    expect(limits.MAX_PROTOTYPE_MARK).toBe(APP_MAX_PROTOTYPE_MARK);
    expect(measure).toContain("clipText(mark, MAX_PROTOTYPE_MARK)");
  });

  test("clips an id at 200 code units without splitting a surrogate pair", () => {
    const parsed = v.parseMessage(layout({ frames: [frame({ id: "a".repeat(199) + "\u{1f600}", title: "b".repeat(250) })] }));
    expect(parsed.frames[0].id).toBe("a".repeat(199));
    expect(parsed.frames[0].title).toHaveLength(MAX_STRING);
  });

  test("lists at most 1,000 frames and reports how many the canvas has", () => {
    const many = Array.from({ length: MAX_FRAMES + 240 }, (_, i) => frame({ id: `f${i}` }));
    const parsed = v.parseMessage(layout({ frames: many.slice(0, MAX_FRAMES), total: MAX_FRAMES + 240 }));
    expect(parsed.frames).toHaveLength(MAX_FRAMES);
    expect(parsed.total).toBe(MAX_FRAMES + 240);
    // A page that sent the whole list is still capped, and a total smaller than the list is not believed.
    expect(v.parseMessage(layout({ frames: many })).frames).toHaveLength(MAX_FRAMES);
    expect(v.parseMessage(layout({ frames: many })).total).toBe(many.length);
    expect(v.parseMessage(layout({ frames: many, total: 3 })).total).toBe(many.length);
    expect(v.parseMessage(layout({ total: "9" })).total).toBe(1);
    expect(v.parseMessage(layout({ frames: [], total: 1.5 })).total).toBe(0);
  });

  test("keeps a valid wheel", () => {
    const input = { type: "wheel", dx: 1, dy: -2, ctrl: true, meta: false, deltaMode: 1, x: 5, y: 6, extra: 1 };
    expect(v.parseMessage(input)).toEqual({ type: "wheel", dx: 1, dy: -2, ctrl: true, meta: false, deltaMode: 1, x: 5, y: 6 });
    expect(parseCanvasMessage(input)).toMatchObject({ type: "wheel", dx: 1, dy: -2, deltaMode: 1 });
  });

  test("accepts only the iframe's own window and the opaque origin", () => {
    const win = {};
    const data = layout();
    expect(v.acceptMessage({ source: win, origin: "null", data }, win)).not.toBeNull();
    expect(v.acceptMessage({ source: {}, origin: "null", data }, win)).toBeNull();
    expect(v.acceptMessage({ source: win, origin: "https://evil.example", data }, win)).toBeNull();
    expect(v.acceptMessage({ source: win, origin: "file://", data }, win)).toBeNull();
    // A detached iframe has a null contentWindow; a message from a closed window has a null source.
    expect(v.acceptMessage({ source: null, origin: "null", data }, null)).toBeNull();
    expect(v.acceptMessage({ source: undefined, origin: "null", data }, undefined)).toBeNull();
    expect(v.acceptMessage({ source: win, origin: "null", data: "nope" }, win)).toBeNull();
  });
});

describe("first layout and its timeout", () => {
  test("the board is hidden until the first layout, which shows it at the height the canvas reported", () => {
    const start = v.initialViewer();
    expect(start).toEqual({ phase: "loading", height: INITIAL_HEIGHT, frames: null, total: 0, gotos: [] });
    const first = v.viewerLayout(start, v.parseMessage(layout({ height: 900, viewport: INITIAL_HEIGHT })));
    expect(first.ready).toBe(true);
    expect(first.state.phase).toBe("ready");
    expect(first.state.height).toBe(900);
    expect(first.remeasure).toBe(true);
    // The canvas then reports from inside the resized iframe: confirmed, nothing more to ask.
    const confirmed = v.viewerLayout(first.state, v.parseMessage(layout({ height: 900, viewport: 900 })));
    expect(confirmed).toMatchObject({ ready: false, remeasure: false, state: { height: 900 } });
  });

  test("a layout measured before our resize reached the canvas keeps the current height and asks again", () => {
    const first = v.viewerLayout(v.initialViewer(), v.parseMessage(layout({ height: 900, viewport: INITIAL_HEIGHT })));
    const stale = v.viewerLayout(first.state, v.parseMessage(layout({ height: 1200, viewport: INITIAL_HEIGHT })));
    expect(stale.state.height).toBe(900);
    expect(stale.remeasure).toBe(true);
  });

  test("a height over the cap is capped, and the cap is not asked about forever", () => {
    const first = v.viewerLayout(v.initialViewer(), v.parseMessage(layout({ height: MAX_HEIGHT * 2, viewport: INITIAL_HEIGHT })));
    expect(first.state.height).toBe(MAX_HEIGHT);
    const settled = v.viewerLayout(first.state, v.parseMessage(layout({ height: MAX_HEIGHT * 2, viewport: MAX_HEIGHT })));
    expect(settled.state.height).toBe(MAX_HEIGHT);
    expect(settled.remeasure).toBe(false);
  });

  test("without any layout the wait ends at the timeout: the board shows at the last height, once", () => {
    const start = v.initialViewer();
    const timed = v.viewerTimeout(start);
    expect(timed.ready).toBe(true);
    expect(timed.state).toEqual({ phase: "ready", height: INITIAL_HEIGHT, frames: null, total: 0, gotos: [] });
    expect(timed.remeasure).toBe(false);
    expect(v.viewerTimeout(timed.state).ready).toBe(false);
  });

  test("the timeout does nothing once a layout came, and a late layout still counts", () => {
    const ready = v.viewerLayout(v.initialViewer(), v.parseMessage(layout({ height: 700, viewport: INITIAL_HEIGHT }))).state;
    expect(v.viewerTimeout(ready)).toEqual({ state: ready, ready: false, remeasure: false });
    const late = v.viewerLayout(v.viewerTimeout(v.initialViewer()).state, v.parseMessage(layout({ height: 700, viewport: INITIAL_HEIGHT })));
    expect(late.ready).toBe(false);
    expect(late.state.height).toBe(700);
  });

  test("shell.js waits FIRST_LAYOUT_TIMEOUT_MS and only acts on a timeout that is the first ready", () => {
    expect(shellJs).toMatch(/setTimeout\(\(\) => \{\s*const result = viewerTimeout\(viewer\);\s*if \(result\.ready\) step\(result\);\s*\}, FIRST_LAYOUT_TIMEOUT_MS\);/);
  });
});

describe("frame drawer view", () => {
  const frames = [{ id: "cart", title: "Cart — default" }, { id: "empty" }, { id: "", title: "  " }, { id: "pay", title: " Payment " }].map((f, i) => ({ ...f, x: 0, y: i * 600, width: 360, height: 500 }));

  test("no layout yet: Frames, off", () => {
    expect(v.drawerView(null, 0, null)).toEqual({ enabled: false, buttonLabel: "Frames", ariaLabel: "Frames", rows: [], note: null });
  });

  test("a canvas with no frames says No frames and is off", () => {
    expect(v.drawerView([], 0, null)).toEqual({ enabled: false, buttonLabel: "No frames", ariaLabel: "No frames", rows: [], note: null });
    const viewer = v.viewerLayout(v.initialViewer(), v.parseMessage(layout({ frames: [] }))).state;
    expect(v.drawerView(viewer.frames, viewer.total, null).buttonLabel).toBe("No frames");
  });

  // The board's numbers and depths (canvasTree.ts), as shell.js passes them.
  const tree = (list: readonly object[]) => [appFrameNumbers(list as { parent?: number }[]), appFrameDepths(list as { parent?: number }[])] as const;

  test("rows are numbered in document order with a title, else the id, else (no id)", () => {
    const shown = v.drawerView(frames, frames.length, 3, ...tree(frames));
    expect(shown.rows.map((row: { number: string; depth: number; name: string }) => [row.number, row.depth, row.name])).toEqual([["1", 0, "Cart — default"], ["2", 0, "empty"], ["3", 0, "(no id)"], ["4", 0, "Payment"]]);
    expect(shown.rows.map((row: { current: boolean }) => row.current)).toEqual([false, false, false, true]);
    expect(shown).toMatchObject({ enabled: true, buttonLabel: "4. Payment", ariaLabel: "Frame 4: Payment", note: null });
    // The same names the app's drawer shows.
    for (const [index, row] of shown.rows.entries()) expect(row.name).toBe(frameShownName(frames[index]!));
  });

  test("the assembled shell script keeps (no id) for a frame with an empty id", () => {
    const rows = runInNewContext(`${lib}\n${viewerAppJs}\n${playerJs}\ndrawerView([{ id: "" }], 1, 0, ["1"], [0]).rows`, {}) as { name: string }[];
    expect(rows.map(row => row.name)).toEqual(["(no id)"]);
  });

  test("the drawer's indent and per-depth number columns are the app's", () => {
    // The viewer's list also pins its own place (left: 0) under the trigger; its width is the app's.
    expect(declarations(shellCss, ".doan-frame-list")).toEqual(expect.arrayContaining(declarations(stylesCss, ".doan-frame-list")));
    for (const selector of [".doan-frame-row", ".doan-frame-num", ".doan-frame-name", ".doan-frame-num:is(.seg-2, .seg-3, .seg-4)", ".doan-frame-num.seg-2", ".doan-frame-num.seg-3", ".doan-frame-num.seg-4"]) {
      expect(declarations(shellCss, selector), selector).toEqual(declarations(stylesCss, selector));
      expect(declarations(shellCss, selector).length, selector).toBeGreaterThan(0);
    }
    // The viewer defaults the depth in the rule itself: its :root holds only the app's tokens.
    const indent = (css: string) => [...css.matchAll(/^\.doan-frame-row \{ (padding-inline-start: [^;]+);/gm)].map(match => match[1]!);
    expect(indent(shellCss).map(part => part.replace("var(--frame-depth, 0)", "var(--frame-depth)"))).toEqual(indent(stylesCss));
    expect(indent(shellCss)).toHaveLength(1);
  });

  test("with no frame in view the button says Frames", () => {
    expect(v.drawerView(frames, frames.length, null, ...tree(frames))).toMatchObject({ enabled: true, buttonLabel: "Frames", ariaLabel: "Frames" });
  });

  test("a nested frame's row carries its hierarchical number and depth, and the button names it so", () => {
    const nested = [{ id: "survey" }, { id: "info", parent: 0 }, { id: "form", title: "Form", parent: 1 }, { id: "deep", parent: 2 }, { id: "deeper", parent: 3 }, { id: "home" }].map((f, i) => ({ ...f, x: 0, y: i * 10, width: 100, height: 100 }));
    const shown = v.drawerView(nested, nested.length, 2, ...tree(nested));
    expect(shown.rows.map((row: { number: string; depth: number }) => [row.number, row.depth])).toEqual([["1", 0], ["1.1", 1], ["1.1.1", 2], ["1.1.1.1", 3], ["1.1.1.1.1", 4], ["2", 0]]);
    expect(shown).toMatchObject({ buttonLabel: "1.1.1. Form", ariaLabel: "Frame 1.1.1: Form" });
  });

  test("after 1,000 frames the note says how many are left out", () => {
    const listed = Array.from({ length: 1000 }, (_, i) => ({ id: `f${i}`, x: 0, y: 0, width: 1, height: 1 }));
    const [numbers, depths] = tree(listed);
    expect(v.drawerView(listed, 1240, 0, numbers, depths).note).toBe("Showing the first 1,000 frames. 240 more aren’t listed.");
    expect(v.drawerView(listed, 1000, 0, numbers, depths).note).toBeNull();
    expect(v.drawerView(listed, 1001, 0, numbers, depths).note).toBe("Showing the first 1,000 frames. 1 more aren’t listed.");
    expect(v.drawerView(listed, 1234567, 0, numbers, depths).note).toBe("Showing the first 1,000 frames. 1,233,567 more aren’t listed.");
  });
});

describe("zoom view and shortcuts", () => {
  test("the value and labels follow the scale, and are off until the board is ready", () => {
    expect(v.zoomView(0.622222, true)).toEqual({ enabled: true, value: "62%", triggerLabel: "Zoom 62%, zoom options", zoomOutDisabled: false, zoomInDisabled: false });
    expect(v.zoomView(1, false)).toEqual({ enabled: false, value: "—", triggerLabel: "Zoom options", zoomOutDisabled: true, zoomInDisabled: true });
    expect(v.zoomView(MIN_SCALE, true)).toMatchObject({ zoomOutDisabled: true, zoomInDisabled: false });
    expect(v.zoomView(MAX_SCALE, true)).toMatchObject({ zoomOutDisabled: false, zoomInDisabled: true });
    // 0.052 shows 5% and can still zoom out.
    expect(v.zoomView(0.052, true)).toMatchObject({ value: "5%", zoomOutDisabled: false });
  });

  test("the menu is Fit ⇧1, 100% ⇧0, Zoom to selection ⇧2, then 50% and 200%", () => {
    expect(v.ZOOM_ITEMS.map((item: { label: string; shortcut?: string; scale?: number }) => [item.label, item.shortcut ?? null, item.scale ?? null])).toEqual([
      ["Fit", "⇧1", null], ["100%", "⇧0", null], ["Zoom to selection", "⇧2", null], ["50%", null, 0.5], ["200%", null, 2],
    ]);
  });

  test("⇧1 is Fit and ⇧0 is 100%, by physical key, and nothing else is", () => {
    const key = (code: string, extra: Record<string, boolean> = {}) => ({ code, shiftKey: true, ctrlKey: false, metaKey: false, altKey: false, ...extra });
    expect(v.shortcutCommand(key("Digit1"))).toBe("fit");
    expect(v.shortcutCommand(key("Digit0"))).toBe("actual");
    expect(v.shortcutCommand(key("Digit2"))).toBeNull();
    expect(v.shortcutCommand(key("Digit1", { shiftKey: false }))).toBeNull();
    // ⌘1 and ⌘0 belong to the browser.
    expect(v.shortcutCommand(key("Digit1", { metaKey: true }))).toBeNull();
    expect(v.shortcutCommand(key("Digit0", { ctrlKey: true }))).toBeNull();
    expect(v.shortcutCommand(key("Digit0", { altKey: true }))).toBeNull();
  });

  test("shell.js runs the shortcut only once the board is ready", () => {
    expect(shellJs).toMatch(/shortcutCommand\(event\);\s*if \(command === null \|\| viewer\.phase !== "ready"\) return;/);
  });
});

describe("popup lists", () => {
  test("opening starts on the current row, or the first, and an empty list does not open", () => {
    expect(v.popupOpen(5, 3)).toMatchObject({ open: true, active: 3, focus: "list" });
    expect(v.popupOpen(5, 9)).toMatchObject({ active: 4 });
    expect(v.popupOpen(5, -1)).toMatchObject({ active: 0 });
    expect(v.popupOpen(0, 0)).toMatchObject({ open: false, active: -1 });
  });

  test("Escape closes and returns focus to the trigger without picking", () => {
    const open = v.popupOpen(5, 2);
    expect(v.popupKey(open, "Escape", 5)).toEqual({ open: false, active: -1, focus: "trigger", pick: -1, prevent: true });
  });

  test("Enter and Space pick the active row, close and return focus to the trigger", () => {
    const open = { ...v.popupOpen(5, 2), active: 3 };
    for (const key of ["Enter", " "]) expect(v.popupKey(open, key, 5)).toEqual({ open: false, active: -1, focus: "trigger", pick: 3, prevent: true });
    expect(v.popupKey({ ...open, active: -1 }, "Enter", 5).pick).toBe(-1);
  });

  test("arrow keys stop at the ends; Home and End jump", () => {
    let popup = v.popupOpen(3, 0);
    popup = v.popupKey(popup, "ArrowUp", 3);
    expect(popup.active).toBe(0);
    popup = v.popupKey(popup, "ArrowDown", 3);
    popup = v.popupKey(popup, "ArrowDown", 3);
    popup = v.popupKey(popup, "ArrowDown", 3);
    expect(popup).toMatchObject({ open: true, active: 2, focus: "list", prevent: true });
    expect(v.popupKey(popup, "Home", 3).active).toBe(0);
    expect(v.popupKey(popup, "End", 3).active).toBe(2);
  });

  test("focus moving into the canvas closes an open popup and leaves focus there", () => {
    const open = v.popupOpen(3, 1);
    expect(v.popupBlur(open, true)).toEqual({ open: false, active: -1, focus: "none", pick: -1, prevent: false });
    // Not to the trigger: that would pull focus back out of the canvas.
    expect(v.popupBlur(open, true).focus).not.toBe("trigger");
    // Focus leaving the window for somewhere else, or a popup that is already closed, changes nothing.
    expect(v.popupBlur(open, false)).toBe(open);
    const closed = v.popupKey(open, "Escape", 3);
    expect(v.popupBlur(closed, true)).toBe(closed);
  });

  test("shell.js closes its popups on window blur through popupBlur, with focus left alone", () => {
    expect(shellJs).toMatch(/window\.addEventListener\("blur", \(\) => \{\s*if \(popupBlur\(popup, document\.activeElement === canvas\)\.open !== popup\.open\) hide\("none"\);\s*\}\);/);
  });

  test("Tab does not leave the open list; other keys are left alone", () => {
    const open = v.popupOpen(3, 1);
    expect(v.popupKey(open, "Tab", 3)).toMatchObject({ open: true, active: 1, prevent: true, focus: "none" });
    expect(v.popupKey(open, "a", 3)).toMatchObject({ open: true, active: 1, prevent: false, focus: "none" });
    expect(v.popupKey(open, "ArrowDown", 0)).toMatchObject({ prevent: false });
  });

  test("arrow keys, Home, End and open skip disabled rows", () => {
    const disabled = [false, false, true, false, false];
    expect(v.popupOpen(5, 2, disabled)).toMatchObject({ open: true, active: 0 });
    let popup = v.popupOpen(5, 1, disabled);
    popup = v.popupKey(popup, "ArrowDown", 5, "", disabled);
    expect(popup.active).toBe(3);
    popup = v.popupKey(popup, "ArrowUp", 5, "", disabled);
    expect(popup.active).toBe(1);
    const ends = [true, false, true];
    expect(v.popupKey(v.popupOpen(3, 1, ends), "Home", 3, "", ends).active).toBe(1);
    expect(v.popupKey(v.popupOpen(3, 1, ends), "End", 3, "", ends).active).toBe(1);
  });
});

describe("tool keys are the app's", () => {
  const press = (over: Partial<ShortcutEvent> = {}): ShortcutEvent => ({ type: "keydown", code: "KeyV", key: "v", repeat: false, isComposing: false, keyCode: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, ...over });
  const element = (tagName: string, attributes: Record<string, string> = {}, editable = false) => ({ tagName, isContentEditable: editable, getAttribute: (name: string) => attributes[name] ?? null, hasAttribute: (name: string) => name in attributes });
  const targets: [string, unknown][] = [
    ["no target", null], ["a string", "BUTTON"], ["an object without tagName", {}], ["a div", element("DIV")], ["the board", element("MAIN", { tabindex: "0" })],
    ["an input", element("INPUT")], ["a textarea", element("TEXTAREA")], ["a select", element("SELECT")], ["a contenteditable div", element("DIV", {}, true)],
    ["a button", element("BUTTON")], ["a link", element("A", { href: "#x" })], ["an anchor without href", element("A")],
    ...["button", "menuitem", "treeitem", "option", "tab", "switch", "checkbox", "radio", "combobox", "listbox", "dialog"].map((role): [string, unknown] => [`role=${role}`, element("DIV", { role })]),
    // Targets with closest(), inside and outside an open menu, list, popover or dialog (the app's open-overlay rule).
    ...[...OPEN_SURFACES, ...NOTHING_OPEN].map(([name, chain]): [string, unknown] => [`inside ${name}`, drawn(chain)]),
  ];
  const keys: [string, string][] = [["KeyV", "v"], ["KeyH", "h"], ["KeyV", "ㅍ"], ["KeyH", "ㅗ"], ["KeyV", "V"], ["Space", " "], ["KeyB", "v"], ["KeyA", "a"], ["Escape", "Escape"], ["Digit1", "!"], ["Digit2", "@"], ["Digit2", "2"], ["KeyZ", "z"], ["KeyZ", "ㅋ"]];
  const flags: [string, Partial<ShortcutEvent>][] = [
    ["plain", {}], ["a repeat", { repeat: true }], ["an IME composition", { isComposing: true }], ["keyCode 229", { keyCode: 229 }],
    ["⌘", { metaKey: true }], ["⌃", { ctrlKey: true }], ["⌥", { altKey: true }], ["⇧", { shiftKey: true }], ["a handled key", { defaultPrevented: true }],
  ];
  const events: [string, ShortcutEvent][] = [];
  for (const type of ["keydown", "keyup", "keypress"]) {
    for (const [code, key] of keys) {
      for (const [flag, over] of flags) {
        for (const [where, target] of targets) events.push([`${type} ${code} (${key}) ${flag} on ${where}`, press({ type, code, key, ...over, target })]);
      }
    }
  }

  test("toolShortcut gives the app's answer for every row of the event table", () => {
    expect(events.length).toBeGreaterThan(3000);
    for (const context of [{ canvasPage: true }, { canvasPage: false }]) {
      for (const [label, event] of events) expect(v.toolShortcut(event, context), label).toEqual(appToolShortcut(event, context));
    }
    // The table reaches every answer, a held Space's release on any target included.
    const answers = new Set(events.map(([, event]) => JSON.stringify(v.toolShortcut(event, { canvasPage: true }))));
    expect([...answers].sort()).toEqual([JSON.stringify({ kind: "space", down: false }), JSON.stringify({ kind: "space", down: true }), JSON.stringify({ kind: "tool", tool: "hand" }), JSON.stringify({ kind: "tool", tool: "select" }),
      JSON.stringify({ kind: "zoomSelection" }), JSON.stringify({ kind: "play" }), JSON.stringify({ kind: "zoom", down: true, out: false }), JSON.stringify({ kind: "zoom", down: true, out: true }),
      JSON.stringify({ kind: "zoom", down: false, out: false }), "null"].sort());
    for (const [where, target] of targets) expect(v.toolShortcut(press({ type: "keyup", code: "Space", key: " ", metaKey: true, isComposing: true, repeat: true, target }), { canvasPage: true }), where).toEqual({ kind: "space", down: false });
  });

  test("editableTarget gives the app's answer for every target", () => {
    for (const [label, target] of targets) expect(v.editableTarget(target), label).toBe(appEditableTarget(target));
    expect(targets.filter(([, target]) => v.editableTarget(target)).map(([label]) => label)).toEqual(["an input", "a textarea", "a select", "a contenteditable div"]);
  });

  test("the comparison fails when a copy drifts", () => {
    const drifted = load(lib.replace('"combobox"', '"listbox"'));
    const row = press({ code: "Space", key: " ", target: element("DIV", { role: "combobox" }) });
    expect(drifted.toolShortcut(row, { canvasPage: true })).not.toEqual(appToolShortcut(row, { canvasPage: true }));
  });

  // The open-overlay rule's copy: dropping any one part of it makes a row of the table disagree.
  test("the comparison fails when the open-overlay rule's copy drifts", () => {
    const quoted = `'${OPEN_OVERLAY}'`;
    expect(lib).toContain(quoted);
    const parts = OPEN_OVERLAY.split(", ");
    for (const part of parts) {
      const drifted = load(lib.replace(quoted, `'${parts.filter(other => other !== part).join(", ")}'`));
      const differs = targets.some(([, target]) => {
        const row = press({ target });
        return JSON.stringify(drifted.toolShortcut(row, { canvasPage: true })) !== JSON.stringify(appToolShortcut(row, { canvasPage: true }));
      });
      expect(differs, part).toBe(true);
    }
  });
});

describe("dragging the view", () => {
  const viewport = { width: 960, height: 544 };

  test("inside the scroll range a drag moves the view as the app's panBy does", () => {
    for (const scale of [1, 1.5, 2]) {
      const geom = v.geometry(scale, 1440, 2000, viewport);
      const max = { left: geom.minWidth - viewport.width, top: geom.height - viewport.height };
      expect(max.left).toBeGreaterThan(200);
      for (const scroll of [{ left: 100, top: 100 }, { left: max.left / 2, top: 140.5 }]) {
        for (const [dx, dy] of [[10, -20], [-60, 35], [0, 0], [0.4, -0.6], [-100, -100]] as const) {
          const mine = v.viewFrom(v.panScroll(scroll, max, dx, dy), scale, geom);
          const app = appPanBy(v.viewFrom(scroll, scale, geom), dx, dy);
          // Through scroll offsets the sums round differently in the last bits.
          expect(mine.scale).toBe(app.scale);
          expect(mine.x).toBeCloseTo(app.x, 9);
          expect(mine.y).toBeCloseTo(app.y, 9);
        }
      }
    }
  });

  test("past the range it stops at 0 and at the most the board scrolls", () => {
    const max = { left: 400, top: 900 };
    expect(v.panScroll({ left: 10, top: 10 }, max, 50, -5000)).toEqual({ left: 0, top: 900 });
    expect(v.panScroll({ left: 390, top: 890 }, max, -50, 50)).toEqual({ left: 400, top: 840 });
    expect(v.panScroll({ left: 0, top: 0 }, max, 1, 1)).toEqual({ left: 0, top: 0 });
  });

  test("a canvas narrower than the board does not move that way", () => {
    // Fit: the board is centred, so there is nothing to scroll sideways.
    const fit = v.fitWidth(1440, viewport);
    const geom = v.geometry(fit.scale, 1440, 2000, viewport);
    const max = { left: Math.max(0, geom.minWidth - viewport.width), top: geom.height - viewport.height };
    expect(max.left).toBe(0);
    for (const dx of [-300, -1, 1, 300]) expect(v.panScroll({ left: 0, top: 50 }, max, dx, 0)).toEqual({ left: 0, top: 50 });
  });
});

describe("the drag surface, Esc and the toolbar", () => {
  test("the surface shows in Hand, while Space is held and through a drag, and never before the canvas is drawn", () => {
    for (const tool of ["select", "hand"]) {
      for (const space of [false, true]) {
        for (const dragging of [false, true]) {
          expect(v.layerShown(tool, space, dragging, false)).toBe(false);
          expect(v.layerShown(tool, space, dragging, true)).toBe(tool === "hand" || space || dragging);
        }
      }
    }
  });

  test("Esc turns Hand back to Select only when nothing handled it and it is not typing", () => {
    expect(v.escapeSelects({ hand: true, editable: false, defaultPrevented: false })).toBe(true);
    expect(v.escapeSelects({ hand: false, editable: false, defaultPrevented: false })).toBe(false);
    expect(v.escapeSelects({ hand: true, editable: true, defaultPrevented: false })).toBe(false);
    expect(v.escapeSelects({ hand: true, editable: false, defaultPrevented: true })).toBe(false);
  });

  test("←/→ move between the two tools and stop at the ends; other keys do nothing", () => {
    expect(v.toolbarMove(0, 2, "ArrowRight")).toBe(1);
    expect(v.toolbarMove(1, 2, "ArrowLeft")).toBe(0);
    expect(v.toolbarMove(1, 2, "ArrowRight")).toBeNull();
    expect(v.toolbarMove(0, 2, "ArrowLeft")).toBeNull();
    for (const key of ["Home", "End", "ArrowUp", "ArrowDown", "Tab", " "]) expect(v.toolbarMove(0, 2, key), key).toBeNull();
    // Focus outside the tools (index -1) is not walked into.
    expect(v.toolbarMove(-1, 2, "ArrowRight")).toBeNull();
  });

  test("an open menu keeps V and H, by physical key, so the tool does not change under it", () => {
    const open = v.popupOpen(4, 1);
    for (const [key, code] of [["v", "KeyV"], ["h", "KeyH"], ["ㅍ", "KeyV"], ["ㅗ", "KeyH"]]) {
      expect(v.popupKey(open, key, 4, code), key).toEqual({ ...open, focus: "none", prevent: true });
    }
    // Other letters stay the page's, as before.
    expect(v.popupKey(open, "b", 4, "KeyB")).toMatchObject({ open: true, prevent: false });
    expect(v.popupKey(open, "Escape", 4, "Escape")).toMatchObject({ open: false, focus: "trigger", prevent: true });
  });
});

describe("key messages from the canvas", () => {
  test("keeps Space down and up, V, H and Escape as fresh objects", () => {
    expect(v.parseMessage({ type: "key", key: "Space", down: true, extra: 1 })).toEqual({ type: "key", key: "Space", down: true });
    expect(v.parseMessage({ type: "key", key: "Space", down: false })).toEqual({ type: "key", key: "Space", down: false });
    for (const key of ["V", "H"]) expect(v.parseMessage({ type: "key", key, down: true })).toEqual({ type: "key", key });
    // A held Esc's repeat still turns Hand back to Select, but takes no selection step.
    expect(v.parseMessage({ type: "key", key: "Escape", down: true })).toEqual({ type: "key", key: "Escape", repeat: false });
    expect(v.parseMessage({ type: "key", key: "Escape", repeat: true })).toEqual({ type: "key", key: "Escape", repeat: true });
    expect(v.parseMessage({ type: "key", key: "Escape", repeat: "yes" })).toEqual({ type: "key", key: "Escape", repeat: false });
  });

  // ⇧2 is passed on; ⇧Space never is, since the page opens the player only from its own handlers.
  test("keeps ⇧2 and drops ⇧Space", () => {
    expect(v.parseMessage({ type: "key", key: "Shift2", down: true })).toEqual({ type: "key", key: "Shift2" });
    expect(v.parseMessage({ type: "key", key: "ShiftSpace" })).toBeNull();
  });

  // The held Z (PRODUCT §5 item 3 'Export and viewer'): ⌥ held in the canvas makes it zoom out.
  test("keeps Z down with its ⌥ and Z up", () => {
    expect(v.parseMessage({ type: "key", key: "Z", down: true, out: false, extra: 1 })).toEqual({ type: "key", key: "Z", down: true, out: false });
    expect(v.parseMessage({ type: "key", key: "Z", down: true, out: true })).toEqual({ type: "key", key: "Z", down: true, out: true });
    expect(v.parseMessage({ type: "key", key: "Z", down: false })).toEqual({ type: "key", key: "Z", down: false, out: false });
    for (const data of [{ type: "key", key: "Z" }, { type: "key", key: "Z", down: "true" }, { type: "key", key: "Z", down: true, out: "yes" }, { type: "key", key: "z", down: true }]) {
      expect(v.parseMessage(data)).toBeNull();
    }
  });

  test.each([
    ["Alt", { type: "key", key: "Alt", alt: true }], ["a letter", { type: "key", key: "a" }], ["a lower-case v", { type: "key", key: "v" }],
    ["Space without down", { type: "key", key: "Space" }], ["Space with a string down", { type: "key", key: "Space", down: "true" }],
    ["no key", { type: "key" }], ["a numeric key", { type: "key", key: 32 }], ["a code instead of a key", { type: "key", code: "KeyV" }],
  ])("drops %s", (_label, data) => {
    expect(v.parseMessage(data)).toBeNull();
  });
});

describe("viewer files", () => {
  const files: Record<string, string> = { "lib.js": lib, "measure.js": measure, "shell.js": shellJs, "player.js": playerJs, "shell.css": shellCss, "shell.html": shellHtml };

  test("lib.js is DOM-free: it loads and runs with no globals", () => {
    expect(() => runInNewContext(lib, {})).not.toThrow();
    const code = lib.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    expect(code).not.toMatch(/\b(document|window|location|setTimeout|requestAnimationFrame)\b/);
    expect(lib).not.toMatch(/^\s*(export|import)\b/m);
  });

  // The click/drag line is the app's canvasScript constant, generated into inspect.js, never a copied literal.
  test("the viewer's text drag threshold is the app's TEXT_DRAG_PX", () => {
    const shared = runInNewContext(`${read("inspect.js")}\ninspectCanvas.TEXT_DRAG_PX`, {}) as unknown;
    expect(shared).toBe(4);
    const calls = [...read("inspectSelection.js").matchAll(/inspectCanvas\.textDragState\(([^;]*?)\)\s*(?:===|!==)/g)].map(match => match[1]!.split(",").at(-1)!.trim());
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(argument => argument === "inspectCanvas.TEXT_DRAG_PX"), calls.join(" | ")).toBe(true);
  });

  test("lib.js followed by measure.js or shell.js compiles in one function (no clashing names)", () => {
    for (const script of [canvasInspectScripts + "\n" + measure, `${viewerAppJs}\n${playerJs}\nif (!startPlayer()) (function () {\n${boardInspectScripts}\n${shellJs}\n})();`]) expect(() => new Script(`(function () {\n${lib}\n${script}\n})();`)).not.toThrow();
  });

  // A repeated function declaration compiles and the last one silently wins, so compiling cannot find a clash.
  const declaredTwice = (names: string[]): string[] => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const name of names) {
      const { program, errors } = parseSync(name, read(name));
      expect(errors, name).toEqual([]);
      for (const node of program.body as any[]) {
        const ids: any[] = node.type === "VariableDeclaration" ? node.declarations.map((d: any) => d.id)
          : node.type === "FunctionDeclaration" || node.type === "ClassDeclaration" ? [node.id] : [];
        for (const id of ids) {
          // A destructuring pattern would need its own walk.
          expect(id.type, name).toBe("Identifier");
          if (seen.has(id.name)) clashes.push(`${id.name}: ${seen.get(id.name)}, ${name}`);
          seen.set(id.name, name);
        }
      }
    }
    expect(seen.size).toBeGreaterThan(10);
    return clashes;
  };

  // The scopes assemble.go builds from more than one file.
  test.each([
    ["the shell script", ["lib.js", "viewerApp.js", "player.js"]],
    ["the board's scope", ["inspectPanel.js", "inspectMessage.js", "inspectView.js", "shell.js"]],
    ["the measure script", ["lib.js", "inspect.js", "inspectSelection.js", "measure.js"]],
  ])("%s declares each top-level name once", (_scope, names) => {
    expect(declaredTwice(names)).toEqual([]);
  });

  test("the scripts inline safely into <script>", () => {
    for (const [name, source] of Object.entries({ "lib.js": lib, "measure.js": measure, "shell.js": shellJs, "player.js": playerJs, canvasInspectScripts, shellInspectScripts })) {
      expect(source, name).not.toMatch(/<\/script/i);
      expect(source, name).not.toContain("<!--");
    }
  });

  test("no file makes a request or carries a URL", () => {
    for (const [name, source] of Object.entries(files)) {
      expect(source, name).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b|\bimport\s*\(/);
      // `\burl(` is CSS's; the player's download names its Blob with URL.createObjectURL, which loads nothing.
      expect(source.replace(/<!--[\s\S]*?-->/, ""), name).not.toMatch(/https?:|@import|\burl\(/i);
    }
  });

  test("shell.js takes canvas messages only through acceptMessage with the iframe's window", () => {
    // The player window's strings come first, by their own window (acceptPlayer checks event.source).
    expect(shellJs).toMatch(/window\.addEventListener\("message", \(event\) => \{\s*if \(acceptPlayer\(event\)\) return;\s*const message = acceptMessage\(event, canvas\.contentWindow\);\s*if \(message === null\) \{ inspector\.accept\(event\); return; \}/);
    // No second path that parses event data without the source and origin check.
    expect(shellJs).not.toMatch(/\b(parseMessage|parseLayout|parseWheel)\(/);
    expect(shellJs.match(/addEventListener\("message"/g)).toHaveLength(1);
  });

  test("page code writes text only with textContent: nothing from the canvas is parsed as HTML", () => {
    expect(shellJs + shellInspectScripts + playerJs).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function|DOMParser/);
    expect(measure).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function/);
  });

  test("shell.html has no CSP, a sandbox of allow-scripts alone, and exactly the documented placeholders", () => {
    expect(shellHtml).not.toMatch(/Content-Security-Policy/i);
    const sandbox = [...shellHtml.matchAll(/\bsandbox="([^"]*)"/g)].map(m => m[1]);
    expect(sandbox).toEqual(["allow-scripts"]);
    const body = shellHtml.replace(/<!--[\s\S]*?-->/, "");
    const counts = new Map<string, number>();
    for (const m of body.matchAll(/\{\{([A-Za-z_]+)\}\}/g)) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
    expect(Object.fromEntries(counts)).toEqual({ PROJECT: 3, THUMB: 1, NAME: 3, WIDTH: 1, META: 1, FONT: 1, STYLE: 1, SCRIPT: 1, SRCDOC: 1 });
    // The comment documents the placeholders by name: a brace form in it would be replaced too.
    expect(shellHtml.match(/<!--[\s\S]*?-->/)?.[0]).not.toContain("{{");
    for (const name of ["lib.js", "measure.js", "shell.js", "shell.css"]) expect(files[name], name).not.toContain("{{");
  });

  test("the placeholders sit where their escaping rule applies", () => {
    expect(shellHtml).toContain("<title>{{NAME}}</title>");
    // The player reads this element's text back as the prototype file's font style.
    expect(shellHtml).toContain('<style id="doan-font">{{FONT}}</style>');
    expect(shellHtml).toContain("<span>{{NAME}}</span></span>");
    expect(shellHtml).toContain('style="width:{{WIDTH}}px" srcdoc="{{SRCDOC}}"');
    expect(shellHtml).toContain('<script type="application/json" id="doan-meta">{{META}}</script>');
  });

  test("the iframe is the canvas's only way out: it is sized by the page, not navigable to the top", () => {
    expect(shellHtml).not.toMatch(/allow-(same-origin|top-navigation|popups|forms|modals)/);
  });
});

// The values are the app's; each rule must exist on this page and win its cascade tie.
describe("header rules the draft's measurement pinned", () => {
  const rule = (selector: string): string => new RegExp(`^${selector.replace(/[.[\]()]/g, "\\$&")} \\{([^}]*)\\}$`, "m").exec(shellCss)?.[1] ?? "";

  test("the body keeps the app's tabular digits, so the zoom percentage and frame numbers do not jitter", () => {
    expect(/^body \{([^}]*)\}$/m.exec(shellCss)?.[1]).toMatch(/font-variant-numeric: tabular-nums;/);
  });

  test("the zoom value rule has two classes: `.doan-button` below it sets min-width 0 and an 8px gap, and one class would lose by source order", () => {
    expect(shellCss).not.toMatch(/^\.doan-zoom-value \{/m);
    const zoom = rule(".doan-canvas-zoom .doan-zoom-value");
    expect(zoom).toContain("min-width: 72px;");
    expect(zoom).toContain("gap: var(--space-1);");
  });

  test("buttons carry no border style, as the app's reset leaves them", () => {
    expect(shellCss).toMatch(/^button \{ font: inherit; border-style: none; \}$/m);
  });
});

describe("without JavaScript", () => {
  test("<noscript> carries the line that says to open the file in a browser", () => {
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(shellHtml)?.[1] ?? "";
    expect(noscript.replace(/<[^>]*>/g, "")).toBe("This preview shows the top of the canvas. Open the file in a web browser to see all of it and its frames.");
  });

  test("the header shows the project and canvas names until shell.js marks the page as scripted", () => {
    expect(shellCss).toContain("html:not(.js) :is(.ov-sep:not(.doan-canvas-sep-root), .ov-title-wrap, .doan-canvas-head-tools) { display: none; }");
    expect(shellJs).toMatch(/^document\.documentElement\.classList\.add\("js"\);$/m);
    expect(shellJs.split("\n").filter(line => !line.startsWith("//") && line.trim() !== "")[0]).toBe('document.documentElement.classList.add("js");');
    // The project separator stays with the static breadcrumb.
    const header = /<header[\s\S]*?<\/header>/.exec(shellHtml)?.[0] ?? "";
    expect(header).toMatch(/<nav class="doan-canvas-trail" aria-label="Breadcrumb">[\s\S]*?<span class="doan-canvas-project"[\s\S]*?\{\{THUMB\}\}[\s\S]*?\{\{PROJECT\}\}[\s\S]*?doan-canvas-sep-root[\s\S]*?id="name"/);
    expect(header.indexOf('class="ov-sep"')).toBeGreaterThan(header.indexOf('id="name"'));
    expect(header.indexOf('class="ov-title-wrap"')).toBeGreaterThan(header.indexOf('class="ov-sep"'));
    expect(header.indexOf('class="doan-canvas-head-tools"')).toBeGreaterThan(header.indexOf('class="ov-title-wrap"'));
  });

  test("the CSS alone sizes the iframe doan:width wide and one screen high, and the stage only scales under .js", () => {
    expect(shellHtml).toMatch(/<iframe class="canvas"[^>]*style="width:\{\{WIDTH\}\}px"/);
    expect(shellCss).toMatch(/^\.canvas \{ height: 100vh; \}$/m);
    expect(shellCss).toMatch(/^\.js \.stage \{[^}]*visibility: hidden;/m);
    expect(shellCss).toMatch(/^\.js\.ready \.stage \{ visibility: visible; \}$/m);
  });
});

const appCss = (path: string): string => readFileSync(new URL(`../renderer/${path}`, import.meta.url), "utf8");
const tokensCss = appCss("tokens.css");
const stylesCss = appCss("styles.css");
const controlsCss = appCss("ds/controls.css");
const surfacesCss = appCss("ds/surfaces.css");

// A rule's declarations as written, one rule per selector (the first one in the file).
const declarations = (css: string, selector: string): string[] => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  if (body === undefined) throw new Error(`no rule ${selector}`);
  return body.split(";").map(part => part.replace(/\s+/g, " ").trim()).filter(Boolean);
};

// The declarations of `selector` inside the stylesheet's forced-colours blocks.
const forcedColours = (css: string, selector: string): string[] => {
  const blocks = [...css.matchAll(/^@media \(forced-colors: active\) \{$/gm)].map(match => blockFrom(css, match.index, match.index + match[0].length - 1, "@media"));
  return blocks.flatMap(block => {
    const inner = block.slice(block.indexOf("{") + 1, -1);
    return inner.split("\n").some(line => line.trim().startsWith(`${selector} {`)) ? declarations(inner, selector) : [];
  });
};

test("the exported frame labels take the app's type and inks at rest, hovered and selected", () => {
  const looks = (css: string, selector: string) => declarations(css, selector).filter(part => /^(?:color|font|letter-spacing|height):/.test(part));
  expect(looks(stylesCss, ".frame-label")).toContain("color: var(--text-disabled)");
  expect(looks(shellCss, ".frame-label")).toEqual(looks(stylesCss, ".frame-label"));
  expect(looks(shellCss, ".frame-label:is(.hover, .selected)")).toEqual(looks(stylesCss, ".frame-label:is(.hover, .selected)"));
});

describe("breadcrumb rules shared with the canvas header", () => {
  test("exported buttons keep the shared forced-colours boundary", () => {
    const selector = ".doan-button:not(:focus-visible)";
    expect(forcedColours(controlsCss, selector)).not.toEqual([]);
    expect(forcedColours(shellCss, selector)).toEqual(forcedColours(controlsCss, selector));
  });

  test("exported menu icons keep the shared forced-colours ink", () => {
    const selector = ".doan-menu-item svg";
    expect(forcedColours(surfacesCss, selector)).not.toEqual([]);
    expect(forcedColours(shellCss, selector)).toEqual(forcedColours(surfacesCss, selector));
  });

  test("exported disabled menu items keep the shared forced-colours ink", () => {
    const selector = '.doan-menu-item:is([data-disabled], [aria-disabled="true"])';
    expect(forcedColours(surfacesCss, selector)).not.toEqual([]);
    expect(forcedColours(shellCss, selector)).toEqual(forcedColours(surfacesCss, selector));
  });

  test("exported inspector controls and element tree keep the app declarations", () => {
    for (const selector of [
      ".doan-canvas-head-sep", ".right", ".right.doan-insp-panel", ".doan-conv-head", ".doan-conv-body", ".doan-conv-empty",
      ".doan-conv-title", ".doan-conv-head .doan-icon-button", ".doan-insp-head", ".doan-insp-head:has(.doan-insp-pick)",
      ".doan-insp-title", ".doan-insp-body", ".doan-insp-groups", ".doan-insp-group-title", ".doan-insp-row",
      "@media (hover: hover) { .doan-insp-row:hover", ".doan-insp-row:active", ".doan-insp-row:focus-visible", ".doan-insp-none",
      ".doan-insp-label", ".doan-insp-value", ".doan-insp-text", ".doan-insp-swatch", ".doan-insp-swatch.transparent",
      ".doan-floating.doan-insp-menu", '.doan-insp-menu [role="tree"]', '.doan-insp-menu[data-ui-variant="tree"]',
      '.doan-insp-menu[data-ui-variant="tree"] .doan-menu-item > .name', ".doan-insp-tip > span",
      '.doan-canvas-head .doan-panel-show[aria-disabled="true"]',
    ]) expect(declarations(shellCss, selector), selector).toEqual(declarations(stylesCss, selector));
    const tree = '.doan-menu[data-ui-variant="tree"]';
    for (const selector of [
      tree + " .doan-menu-item", tree + " .guide", tree + " .doan-menu-item > svg", tree + " .doan-menu-item > .name",
      tree + ' .doan-menu-item[aria-selected="true"]', tree + ' .doan-menu-item[aria-selected="true"] > svg',
      tree + ' .doan-menu-item[role="treeitem"]:focus:not([aria-selected="true"]),\n' +
        tree + ' [role="tree"]:not(:has(:focus)) > .doan-menu-item[role="treeitem"]:hover:not([aria-selected="true"])',
      ".doan-notice.error",
    ]) expect(declarations(shellCss, selector), selector).toEqual(declarations(surfacesCss, selector));
    for (const selector of [".doan-code", ".doan-code > span", ".doan-code > i"]) {
      expect(declarations(shellCss, selector), selector).toEqual(declarations(controlsCss, selector));
    }
  });

  test("the trail and its children use the app's layout and typography", () => {
    for (const selector of [
      ".ov-head", ".doan-canvas-head", ".doan-canvas-trail", ".doan-canvas-project-name",
      ".doan-canvas-trail > .ov-title-wrap", ".doan-canvas-trail > .doan-canvas-name",
      ".doan-canvas-name", ".doan-canvas-name svg", ".doan-canvas-name span", ".ov-sep",
      ".ov-title.doan-button", ".ov-title span",
    ]) {
      expect(declarations(shellCss, selector), selector).toEqual(declarations(stylesCss, selector));
    }
    // The viewer positions its own floating drawer relative to the wrapper.
    expect(declarations(shellCss, ".ov-title-wrap")).toEqual(["position: relative", ...declarations(stylesCss, ".ov-title-wrap")]);
  });

  test("the static project crumb has the app's shrink priority with only a leading inset", () => {
    // The app sets its label tracking explicitly. The standalone viewer keeps its inherited tracking.
    const appCrumb = declarations(stylesCss, ".doan-canvas-project").filter(rule => !rule.startsWith("letter-spacing:"));
    expect(declarations(shellCss, ".doan-canvas-project")).toEqual(appCrumb);
  });

  test("the viewer uses the app's container breakpoints and hide rules", () => {
    const queries = (css: string) => css.match(/^@container doan-canvas-head\b[^{}]*\{[\s\S]*?^\}/gm) ?? [];
    const appQueries = queries(stylesCss);
    expect(appQueries).toHaveLength(5);
    expect(appQueries[1]).toContain("@container doan-canvas-head (width < 628px)");
    expect(appQueries[1]).toContain(".wt-chip { display: none; }");
    expect(queries(shellCss)).toEqual(appQueries.filter(rule => !rule.includes(".wt-chip")).map(rule => rule.replaceAll("\n  .", "\n  .js .")));
  });
});

describe("tokens are the app's", () => {
  const roots = (css: string): Map<string, string> => {
    const map = new Map<string, string>();
    for (const block of css.matchAll(/:root\s*\{([^}]*)\}/g)) for (const d of block[1]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map.set(d[1]!, d[2]!.trim());
    return map;
  };
  const resolve = (map: Map<string, string>, value: string): string => value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    const next = map.get(name);
    if (next === undefined) throw new Error(`${name} is not defined`);
    return resolve(map, next);
  }).replace(/\s+/g, " ");
  const app = roots(tokensCss);
  const viewer = roots(shellCss);

  test("project thumbnail colors and shape match the sidebar", () => {
    expect(declarations(shellCss, ".shell-thumbnail")).toEqual(declarations(stylesCss, ".shell-thumbnail"));
    for (const hue of ["rose", "orange", "amber", "emerald", "teal", "sky", "indigo", "fuchsia"]) {
      expect(viewer.has(`--identity-project-${hue}`)).toBe(true);
      expect(declarations(shellCss, `.hue-${hue}`)).toEqual(declarations(stylesCss, `.hue-${hue}`));
    }
  });

  test("every token the viewer copies resolves to the app's value", () => {
    expect(viewer.size).toBeGreaterThan(50);
    for (const [name, value] of viewer) {
      expect(app.has(name), name).toBe(true);
      expect(resolve(viewer, value), name).toBe(resolve(app, app.get(name)!));
    }
  });

  test("the panel and the toolbar take the window grey, the panel's corner and the toolbar's sizes", () => {
    expect(resolve(viewer, "var(--bg-app)")).toBe("#f1f1f2");
    expect(resolve(viewer, "var(--radius-container)")).toBe("24px");
    expect(resolve(viewer, "var(--space-2)")).toBe("8px");
    expect(resolve(viewer, "var(--space-5)")).toBe("20px");
    expect(resolve(viewer, "var(--size-control)")).toBe("40px");
  });
});

// The held Z draws the app's Capture area marquee (docs/design/canvas.md 'Marquee').
test("the held Z's marquee is the app's capture marquee", () => {
  expect(declarations(shellCss, ".capture-marquee")).toEqual(declarations(stylesCss, ".capture-marquee"));
  expect(declarations(shellCss, ".capture-marquee").length).toBeGreaterThan(0);
});

describe("the content panel", () => {
  test("the window is the app's grey and the panel sits 8 from every edge, white, clipped, with 24 on all four corners drawn over it", () => {
    expect(declarations(shellCss, "body")).toContain("background: var(--bg-app)");
    const panel = declarations(shellCss, ".doan-canvas-panel");
    for (const declaration of ["position: relative", "margin: var(--space-2)", "background: var(--surface-panel)", "overflow: clip", "isolation: isolate"]) {
      expect(panel, declaration).toContain(declaration);
    }
    // The corners: the window's grey outside a 24 curve, over the header (5) and everything else, never taking the pointer.
    expect(declarations(shellCss, ".doan-canvas-panel::after")).toEqual(["content: \"\"", "position: absolute", "inset: 0", "z-index: 6", "border-radius: var(--radius-container)", "box-shadow: 0 0 0 var(--radius-container) var(--bg-app)", "pointer-events: none"]);
    // The app's panel and its board box: the same white and isolation, the area's clip (styles.css).
    expect(stylesCss).toMatch(/\.workspace > \.doan-canvas-panel \{[^}]*isolation: isolate/);
    expect(declarations(stylesCss, ".doan-canvas-panel > .area")).toContain("overflow: clip");
    expect(stylesCss).toMatch(/\.workspace > \.doan-canvas-panel \{[^}]*background: var\(--surface-panel\)/);
    expect(stylesCss).toMatch(/\.workspace\[data-panel="collapsed"\] > \.doan-canvas-panel \{[^}]*var\(--radius-container\)/);
  });

  test("the header, the board and the toolbar are the panel's children; the toolbar is not inside the scrolling board", () => {
    const panel = /<div class="doan-canvas-panel">([\s\S]*)<\/div>\s*<script type="application\/json"/.exec(shellHtml)?.[1] ?? "";
    expect(panel).toMatch(/^\s*<header class="ov-head doan-canvas-head">/);
    const board = /<main class="board" id="board"[\s\S]*?<\/main>/.exec(panel)?.[0] ?? "";
    expect(board).not.toBe("");
    expect(board).not.toContain("doan-canvas-bottom");
    expect(panel.indexOf('class="doan-canvas-bottom"')).toBeGreaterThan(panel.indexOf("</main>"));
  });

  test("the header keeps the chrome height and stays over the toolbar and its tooltip, so its menus open over both", () => {
    expect(declarations(shellCss, ".ov-head")).toContain("min-height: var(--size-chrome)");
    expect(declarations(shellCss, ".doan-canvas-panel > .doan-canvas-head")).toEqual(["position: relative", "z-index: 5"]);
    expect(declarations(shellCss, ".doan-canvas-bottom")).toContain("z-index: 3");
  });
});

// Chromium draws a cross-origin iframe only within 16384 device px of its compositing origin when an ancestor clips
// with four equal radii: at DPR 2 a board over 8192 CSS px was cut off. Other clips drew it whole (Electron 45, Chrome 157).
describe("the board iframe's ancestors never clip with four equal radii", () => {
  const split = (text: string, at: RegExp): string[] => {
    const parts: string[] = [];
    let depth = 0, start = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!;
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (depth === 0 && at.test(c)) { parts.push(text.slice(start, i)); start = i + 1; }
    }
    return [...parts, text.slice(start)].map(part => part.trim()).filter(Boolean);
  };
  // Each rule's subjects (the compound a selector styles, `:is()` lists expanded) with its
  // declarations; rules nested in at-rules count too. Pseudo-elements are not ancestors.
  const subjects = (css: string): { subject: string; declarations: string[] }[] =>
    [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => {
      const declarations = body!.split(";").map(part => part.replace(/\s+/g, " ").trim()).filter(Boolean);
      return split(selectors!, /,/).flatMap(selector => {
        const subject = split(selector, /[\s>+~]/).at(-1) ?? "";
        const list = /^:(?:is|where)\((.*)\)$/.exec(subject)?.[1];
        return (list === undefined ? [subject] : split(list, /,/).map(inner => split(inner, /[\s>+~]/).at(-1) ?? ""))
          .filter(s => !s.includes("::")).map(s => ({ subject: s, declarations }));
      });
    });
  // An element on the way up from the iframe. A subject matches it unless its tag, an id, a class or an attribute name
  // says otherwise; pseudo-classes are ignored, so a rule that only might apply still counts.
  type Element = { tag: string; id?: string | undefined; classes: string[]; attributes?: string[] };
  const matches = (subject: string, element: Element): boolean => {
    const attributes = [...subject.matchAll(/\[\s*([\w-]+)/g)].map(([, name]) => name!);
    if (element.attributes && !attributes.every(name => element.attributes!.includes(name))) return false;
    const bare = subject.replace(/\[[^\]]*\]/g, "").replace(/:root(?![\w-])/g, "html").replace(/:[\w-]+(\((?:[^()]|\([^()]*\))*\))?/g, "");
    const tag = /^(?:[a-z][\w-]*|\*)/i.exec(bare)?.[0];
    return (tag === undefined || tag === "*" || tag.toLowerCase() === element.tag)
      && [...bare.matchAll(/#([\w-]+)/g)].every(([, id]) => id === element.id)
      && [...bare.matchAll(/\.([\w-]+)/g)].every(([, name]) => element.classes.includes(name!));
  };
  const declared = (css: string, element: Element, property: RegExp): string[] =>
    subjects(css).filter(({ subject }) => matches(subject, element)).flatMap(({ subject, declarations }) =>
      declarations.filter(d => property.test(d.split(":")[0]!.trim())).map(d => `${subject} { ${d} }`));
  const clipping = /^(overflow(-x|-y)?|contain|clip-path)$/;
  const radius = /^border(-(top|bottom)-(left|right)|-(start|end)-(start|end))?-radius$/;
  // The corners a top-to-bottom, left-to-right box draws at its top, physical or logical.
  const topRadius = /^border(-top-(left|right)|-start-(start|end))?-radius$/;
  const page: Element[] = [{ tag: "body", classes: [] }, { tag: "html", classes: [] }];

  // The app's chain is React's (CanvasPane and the workspace shell in App.tsx, #root in index.html).
  test("app: the panel paints its corners without clipping, the area rounds only its bottom corners, nothing else from the iframe up is rounded", () => {
    expect(declared(stylesCss, { tag: "div", classes: ["doan-canvas-panel"], attributes: ["class", "inert"] }, clipping)).toEqual([]);
    expect(declared(stylesCss, { tag: "section", classes: ["area"], attributes: ["class", "role", "aria-label", "tabindex", "data-picking"] }, topRadius)).toEqual([]);
    for (const element of [{ tag: "iframe", classes: [], attributes: ["sandbox", "tabindex", "title", "src", "style"] }, { tag: "div", classes: ["board"], attributes: ["class", "hidden", "style"] },
      { tag: "main", classes: ["app-shell", "workspace", "overlaid", "with-strip"] }, { tag: "div", id: "root", classes: [] }, ...page]) {
      expect(declared(stylesCss, element, radius), JSON.stringify(element)).toEqual([]);
    }
  });

  // The prototype window's run iframe can be far larger than 8192 px in Fit and reaches every panel corner in Responsive,
  // so the content clips the top corners and the stage inside it only the bottom ones.
  const bottomRadius = /^border(-bottom-(left|right)|-end-(start|end))?-radius$/;
  test("prototype window: the panel paints its corners without clipping, the content rounds only its top corners and the stage only its bottom ones", () => {
    expect(declared(stylesCss, { tag: "div", classes: ["pw-panel"], attributes: ["class"] }, clipping)).toEqual([]);
    expect(declared(stylesCss, { tag: "div", classes: ["pw-content"], attributes: ["class", "inert", "data-mode"] }, bottomRadius)).toEqual([]);
    expect(declared(stylesCss, { tag: "div", classes: ["pw-content"], attributes: ["class", "inert", "data-mode"] }, clipping)).not.toEqual([]);
    expect(declared(stylesCss, { tag: "div", classes: ["pw-stage"], attributes: ["class"] }, topRadius)).toEqual([]);
    expect(declared(stylesCss, { tag: "div", classes: ["pw-stage"], attributes: ["class"] }, clipping)).not.toEqual([]);
    for (const element of [{ tag: "iframe", classes: ["pw-frame"], attributes: ["class", "sandbox", "title", "src", "style"] }, { tag: "div", classes: ["pw-box"], attributes: ["class", "style"] },
      { tag: "div", classes: ["pw", "name-row"], attributes: ["class", "data-panel", "style"] }, { tag: "div", id: "root", classes: [] }, ...page]) {
      expect(declared(stylesCss, element, radius), JSON.stringify(element)).toEqual([]);
    }
  });

  // With the conversation panel open, no rule of the open layout reshapes the content panel's corners or clips: the
  // content still rounds only its top corners, the stage only its bottom ones, and the open shell clips nothing.
  test("prototype window with the conversation panel open: the content panel keeps the shipped split clip", () => {
    // Every rule whose selector reaches the content panel, its content or its stage through the open layout.
    const openRules = [...stylesCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selectors]) => selectors!.includes('[data-panel="open"]'));
    expect(openRules.length).toBeGreaterThan(0);
    for (const [, selectors, body] of openRules) {
      if (/\.pw-(panel|content|stage)\b/.test(selectors!)) expect(body, selectors!.trim()).not.toMatch(/radius|overflow|clip|contain/);
      if (/\.pw\[data-panel="open"\]\s*$/.test(selectors!.trim())) expect(body, selectors!.trim()).not.toMatch(/overflow|clip|contain|radius/);
    }
    expect(declarations(stylesCss, ".pw-panel")).toContain("border-radius: var(--radius-container)");
    expect(declarations(stylesCss, ".pw-content")).toEqual(expect.arrayContaining(["border-top-left-radius: inherit", "border-top-right-radius: inherit"]));
    expect(declarations(stylesCss, ".pw-stage")).toEqual(expect.arrayContaining(["border-bottom-left-radius: var(--radius-container)", "border-bottom-right-radius: var(--radius-container)"]));
  });

  // The export's chain is read from shell.html, so a wrapper added around the iframe is checked too.
  const exportChain = (): Element[] => {
    const html = shellHtml.replace(/<!--[\s\S]*?-->/g, "");
    const open: Element[] = [];
    for (const [tagText, close, name, attributes] of html.matchAll(/<(\/?)([a-z][\w-]*)([^>]*)>/gi)) {
      const tag = name!.toLowerCase();
      if (close) { open.splice(open.map(e => e.tag).lastIndexOf(tag)); continue; }
      const element = { tag, id: /\sid="([^"]*)"/.exec(attributes!)?.[1], classes: /\sclass="([^"]*)"/.exec(attributes!)?.[1]?.split(/\s+/) ?? [] };
      if (tag === "iframe") return [element, ...open.reverse()];
      if (!tagText.endsWith("/>") && !/^(meta|link|br|img|input|hr|source|wbr)$/.test(tag)) open.push(element);
    }
    return [];
  };

  test("export: nothing from the iframe up to the page is rounded; the panel's corners are a cover over it", () => {
    const chain = exportChain();
    expect(chain.map(e => e.tag + (e.id ? `#${e.id}` : "") + e.classes.map(c => `.${c}`).join(""))).toEqual(
      ["iframe#canvas.canvas", "div#stage.stage", "div#spacer.spacer", "main#board.board", "div.doan-canvas-panel", "body", "html"]);
    for (const element of chain) {
      expect(declared(shellCss, element, radius), JSON.stringify(element)).toEqual([]);
    }
  });

  // With documents (docs.js, docs.css): the document iframe is a second cross-origin host and can be wider than its panel,
  // so only the panel rounds, on its start corners; with the panel open the canvas panel's cover keeps only its end corners.
  test("export with documents: the document iframe's chain rounds only the panel's start corners, the canvas chain stays unrounded", () => {
    const docsCss = read("docs.css"), docsJs = read("docs.js"), css = shellCss + "\n" + docsCss;
    expect(docsJs).toContain('var frame = el("iframe", { class: "doc-frame", sandbox: "allow-scripts", "data-pending": "" });');
    expect(docsJs).toContain("body.append(frame, status);");
    expect(docsJs).toContain("panel.append(docHead, body);");
    expect(docsJs).toContain("column.append(panel, handle, menu);");
    expect(docsJs).toContain("canvasPanel.parentNode.insertBefore(column, canvasPanel);");
    const html = { tag: "html", classes: [], attributes: ["data-docs"] };
    const panel = { tag: "aside", id: "doan-docs-panel", classes: ["right", "ov-right", "doan-docs-panel"], attributes: ["class", "id", "role", "aria-label"] };
    const docChain = [{ tag: "iframe", classes: ["doc-frame"], attributes: ["class", "sandbox", "data-pending", "title", "srcdoc", "style"] },
      { tag: "div", classes: ["doan-docs-body"], attributes: ["class"] }, panel, { tag: "div", classes: ["doan-docs-column"], attributes: ["class", "style", "inert"] },
      { tag: "body", classes: [] }, html];
    for (const element of docChain.filter(e => e !== panel)) expect(declared(css, element, radius), JSON.stringify(element)).toEqual([]);
    expect(declared(css, panel, radius)).toEqual(["right.doan-docs-panel { border-radius: var(--radius-container) 0 0 var(--radius-container) }".replace(/^/, ".")]);
    for (const element of [...exportChain().slice(0, -1), html]) expect(declared(css, element, radius), JSON.stringify(element)).toEqual([]);
    expect(declarations(docsCss, 'html[data-docs="open"] .doan-canvas-panel::after')).toEqual(["border-radius: 0 var(--radius-container) var(--radius-container) 0"]);
  });

  // The exported player's run iframe is as large as the app's, so its chain splits the clip the same way. The chain is
  // read from the player template up from #pw-stage, plus the box and iframe player.js puts in the stage.
  const playerChain = (): Element[] => {
    const template = /<template id="player">([\s\S]*?)<\/template>/.exec(shellHtml.replace(/<!--[\s\S]*?-->/g, ""))?.[1] ?? "";
    const open: Element[] = [];
    for (const [tagText, close, name, attributes] of template.matchAll(/<(\/?)([a-z][\w-]*)([^>]*)>/gi)) {
      const tag = name!.toLowerCase();
      if (close) { open.splice(open.map(e => e.tag).lastIndexOf(tag)); continue; }
      const element = { tag, id: /\sid="([^"]*)"/.exec(attributes!)?.[1], classes: /\sclass="([^"]*)"/.exec(attributes!)?.[1]?.split(/\s+/) ?? [] };
      if (element.id === "pw-stage") {
        const box = { tag: "div", classes: ["pw-box"] }, frame = { tag: "iframe", classes: ["pw-frame"] };
        return [frame, box, element, ...open.reverse(), ...page];
      }
      if (!tagText.endsWith("/>") && !/^(meta|link|br|img|input|hr|source|wbr|path|circle|rect|line)$/.test(tag)) open.push(element);
    }
    return [];
  };

  test("export player: the panel paints its corners without clipping, the content rounds only its top corners and the stage only its bottom ones", () => {
    // player.js puts the iframe in a .pw-box it appends to the stage, and prepends the template's content to body.
    expect(playerJs).toContain('box.className = "pw-box";');
    expect(playerJs).toContain('iframe.className = "pw-frame";');
    expect(playerJs).toContain("box.append(iframe);");
    expect(playerJs).toContain("stage.append(box);");
    expect(playerJs).toContain('document.body.prepend($("player").content.cloneNode(true));');
    const chain = playerChain();
    expect(chain.map(e => e.tag + (e.id ? `#${e.id}` : "") + e.classes.map(c => `.${c}`).join(""))).toEqual(
      ["iframe.pw-frame", "div.pw-box", "div#pw-stage.pw-stage", "div#pw-content.pw-content", "div#pw-panel.pw-panel", "div#pw.pw", "body", "html"]);
    const [, , stage, content, panel] = chain;
    expect(declared(shellCss, panel!, clipping)).toEqual([]);
    expect(declared(shellCss, content!, bottomRadius)).toEqual([]);
    expect(declared(shellCss, content!, clipping)).not.toEqual([]);
    expect(declared(shellCss, stage!, topRadius)).toEqual([]);
    expect(declared(shellCss, stage!, clipping)).not.toEqual([]);
    expect(declarations(shellCss, ".pw-panel")).toContain("border-radius: var(--radius-container)");
    expect(declarations(shellCss, ".pw-content")).toEqual(expect.arrayContaining(["border-top-left-radius: inherit", "border-top-right-radius: inherit"]));
    expect(declarations(shellCss, ".pw-stage")).toEqual(expect.arrayContaining(["border-bottom-left-radius: var(--radius-container)", "border-bottom-right-radius: var(--radius-container)"]));
    for (const element of chain.filter(e => e !== stage && e !== content && e !== panel)) {
      expect(declared(shellCss, element, radius), JSON.stringify(element)).toEqual([]);
    }
    // A name-row player is the same element with one more class.
    expect(declared(shellCss, { tag: "div", id: "pw", classes: ["pw", "name-row"] }, radius)).toEqual([]);
  });
});

describe("the toolbar", () => {
  // The app's tooltips wait 700ms and skip the wait within 300ms of the last one (components/ui/tooltip.tsx).
  test("a pointer tooltip waits as the app's, and opens at once right after another one closed", () => {
    const tooltip = readFileSync(new URL("../renderer/components/ui/tooltip.tsx", import.meta.url), "utf8");
    const appTip = [/\bdelayDuration = (\d+),/, /\bskipDelayDuration = (\d+),/].map(re => Number(re.exec(tooltip)?.[1]));
    expect([v.TIP_DELAY_MS, v.TIP_SKIP_MS]).toEqual(appTip);
    expect(appTip).toEqual([700, 300]);
    expect(v.tipWait(10_000, null)).toBe(700);
    expect(v.tipWait(10_000, 9_800)).toBe(0);
    expect(v.tipWait(10_000, 9_700)).toBe(700);
    expect(v.tipWait(10_000, 9_701)).toBe(0);
  });

  test("shell.js waits tipWait on pointer entry, cancels a pending open on leave, press and blur, and opens at once on keyboard focus", () => {
    expect(shellJs).toMatch(/pointerenter", \(event\) => \{\s*if \(event\.pointerType !== "touch"\) scheduleTip\(button\);/);
    expect(shellJs).toMatch(/function hideTip\(\) \{\s*clearTimeout\(tipTimer\);/);
    expect(shellJs).toMatch(/if \(button\.matches\(":focus-visible"\)\) showTip\(button\);/);
  });

  test("its rules are the app's", () => {
    for (const selector of [".doan-canvas-bottom", ".doan-canvas-bottom > *", ".doan-canvas-tools", ".doan-canvas-tools .doan-icon-button", '.doan-canvas-tools > .doan-icon-button.doan-canvas-tool[aria-pressed="true"]:not(:disabled)']) {
      expect(declarations(shellCss, selector), selector).toEqual(declarations(stylesCss, selector));
    }
    expect(declarations(shellCss, '.doan-icon-button[data-ui-size="md"]')).toEqual(declarations(controlsCss, '.doan-icon-button[data-ui-size="md"]'));
  });

  test("the tooltip and its key are the app's, less Radix's transform origin", () => {
    expect(declarations(shellCss, ".doan-tooltip")).toEqual(declarations(surfacesCss, ".doan-tooltip").filter(d => !d.startsWith("transform-origin")));
    for (const selector of [".doan-tooltip.has-key", ".doan-kbd", '.doan-kbd[data-ui-variant="on-prominent"]', '.doan-kbd[data-ui-size="sm"]']) {
      expect(declarations(shellCss, selector), selector).toEqual(declarations(controlsCss, selector));
    }
  });

  test("it hides without JavaScript, as the header's tools do", () => {
    expect(shellCss).toMatch(/^html:not\(\.js\) \.doan-canvas-bottom \{ display: none; \}$/m);
  });

  test("the drag surface takes the app's grab cursors and the canvas takes no pointer", () => {
    expect(declarations(stylesCss, ".drag-layer")).toContain("cursor: grab");
    expect(declarations(stylesCss, ".drag-layer[data-grabbing]")).toEqual(["cursor: grabbing"]);
    expect(declarations(shellCss, ".board[data-pan]")).toEqual(["cursor: grab"]);
    expect(declarations(shellCss, ".board[data-pan][data-grabbing]")).toEqual(["cursor: grabbing"]);
    expect(declarations(shellCss, ".board[data-pan] .canvas")).toEqual(["pointer-events: none"]);
    expect(shellCss).not.toMatch(/cursor:\s*url/);
  });

  test("over canvas text Hand's surface takes the text cursor, in the app and the viewer", () => {
    expect(declarations(stylesCss, ".drag-layer[data-text]")).toEqual(["cursor: text"]);
    expect(declarations(shellCss, ".board[data-pan][data-text]")).toEqual(["cursor: text"]);
  });

  // CanvasTools.tsx: only Select and Hand and the toolbar's name are held; the app's row has more tools.
  const appTools = [...readFileSync(new URL("../renderer/CanvasTools.tsx", import.meta.url), "utf8").matchAll(/\{ tool: "(\w+)", label: "(\w+)", key: "(\w)", Icon: (\w+) \}/g)].map(m => ({ tool: m[1], label: m[2], key: m[3], icon: m[4] }));
  const toolbar = /<div class="doan-floating doan-canvas-tools"[^>]*>([\s\S]*?)<\/div>/.exec(shellHtml);
  const buttons = [...(toolbar?.[1] ?? "").matchAll(/<button ([^>]*)>([\s\S]*?)<\/button>/g)].map(m => ({ attrs: m[1]!, svg: m[2]! }));
  const attr = (attrs: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;

  test("it is the Canvas tools toolbar with the app's Select (V) and Hand (H), in that order", () => {
    expect(appTools).toEqual([{ tool: "select", label: "Select", key: "V", icon: "MousePointer2" }, { tool: "hand", label: "Hand", key: "H", icon: "Hand" }]);
    expect(toolbar?.[0]).toMatch(/role="toolbar"/);
    expect(toolbar?.[0]).toMatch(/aria-label="Canvas tools"/);
    expect(readFileSync(new URL("../renderer/CanvasTools.tsx", import.meta.url), "utf8")).toContain('role="toolbar" aria-label="Canvas tools"');
    const toolButtons = buttons.filter(b => attr(b.attrs, "data-tool") !== null);
    expect(toolButtons.map(b => [attr(b.attrs, "aria-label"), attr(b.attrs, "aria-keyshortcuts"), attr(b.attrs, "data-tool")])).toEqual(appTools.map(t => [t.label, t.key, t.tool]));
    for (const { attrs } of buttons) {
      expect(attrs).toMatch(/^type="button" class="doan-icon-button doan-canvas-tool" data-ui-size="md"/);
      // A title would draw the browser's tooltip next to ours.
      expect(attr(attrs, "title")).toBeNull();
    }
    // Select is the first tool: pressed, and the toolbar's one Tab stop.
    expect(toolButtons.map(b => [attr(b.attrs, "aria-pressed"), attr(b.attrs, "tabindex")])).toEqual([["true", "0"], ["false", "-1"]]);
    // After a divider, Play prototype as the app's: an action with no pressed state or Tab stop, unavailable until the
    // canvas is drawn, its reason its own description, and lucide's Play.
    expect(toolbar?.[1]).toContain('<span class="doan-canvas-tools-sep" role="separator" aria-orientation="vertical"></span>');
    const play = buttons.at(-1)!;
    expect(buttons).toHaveLength(3);
    expect([attr(play.attrs, "aria-label"), attr(play.attrs, "aria-pressed"), attr(play.attrs, "tabindex"), attr(play.attrs, "aria-disabled"), attr(play.attrs, "aria-describedby")]).toEqual(["Play prototype", null, "-1", "true", "play-reason"]);
    expect(renderToStaticMarkup(createElement(Play))).toContain(/<path d="[^"]+"/.exec(play.svg)![0]);
  });

  test("the icons are lucide's MousePointer2 and Hand, inline and without a namespace URL", () => {
    const paths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)"/g)].map(m => m[1]);
    expect(paths(buttons[0]!.svg)).toEqual(paths(renderToStaticMarkup(createElement(MousePointer2))));
    expect(paths(buttons[1]!.svg)).toEqual(paths(renderToStaticMarkup(createElement(Hand))));
    for (const { svg } of buttons) {
      expect(svg).toMatch(/^<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">/);
      expect(svg).not.toContain("xmlns");
    }
  });

  test("the tooltip is one hidden element in the panel, filled by shell.js", () => {
    expect(shellHtml).toContain('<div class="doan-tooltip has-key vw-tool-tip" id="tool-tip" role="tooltip" hidden></div>');
    expect(declarations(shellCss, ".vw-tool-tip[hidden]")).toEqual(["display: none"]);
  });

  test("the tooltip stacks over the toolbar it overlaps by 1px, by z-index rather than source order", () => {
    const z = (selector: string) => Number(/^z-index: (\d+)$/.exec(declarations(shellCss, selector).find(d => d.startsWith("z-index")) ?? "")?.[1]);
    expect(z(".vw-tool-tip")).toBe(4);
    expect(z(".vw-tool-tip")).toBeGreaterThan(z(".doan-canvas-bottom"));
    // An open Frames list or zoom menu reaches down to the tools in a short window.
    expect(z(".doan-canvas-panel > .doan-canvas-head")).toBeGreaterThan(z(".vw-tool-tip"));
  });
});

// The first layout waits for the canvas's linked stylesheets, as the app's canvasScript.ts does (its "measures the
// parsed canvas after its linked stylesheet has …" tests): a height measured unstyled sticks through nextHeight.
describe("measure.js waits for linked stylesheets before its first layout", () => {
  class FakeLink { sheet: object | null = null; media = ""; disabled = false; }
  const canvas = (links: FakeLink[]) => {
    const posted: { type: string; height?: number }[] = [];
    const listeners: { type: string; fn: (event: unknown) => void }[] = [];
    const documentListeners: { type: string; fn: (event: unknown) => void }[] = [];
    const frames: (() => void)[] = [];
    const html = { height: 364, scrollHeight: 364, getBoundingClientRect: () => ({ top: 0, height: html.height }) };
    const parent = { postMessage: (message: { type: string; height?: number }) => posted.push(message) };
    const document = {
      readyState: "interactive", documentElement: html, body: null, adoptedStyleSheets: [],
      addEventListener: (type: string, fn: (event: unknown) => void) => documentListeners.push({ type, fn }),
      fonts: { addEventListener() {}, ready: new Promise(() => {}) },
      querySelectorAll: (selector: string) => selector.startsWith("link[") ? links : [],
    };
    const context = {
      document, parent, innerHeight: 150, scrollX: 0, scrollY: 0, location: { href: "about:srcdoc" },
      HTMLLinkElement: FakeLink, history: { pushState() {}, replaceState() {} },
      ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
      requestAnimationFrame: (fn: () => void) => frames.push(fn),
      getComputedStyle: () => ({ overflowX: "visible", overflowY: "visible", position: "static", display: "block" }),
      matchMedia: (query: string) => ({ matches: query !== "print" }),
      addEventListener: (type: string, fn: (event: unknown) => void) => listeners.push({ type, fn }),
    };
    runInNewContext(`(function () {\n${lib}\n${canvasInspectScripts}\n${measure}\n})();`, context);
    const fire = (list: typeof listeners, type: string, event: unknown = {}) => { for (const l of list) if (l.type === type) l.fn(event); };
    return {
      html, document,
      layouts: () => posted.filter(message => message.type === "layout"),
      trigger: (type: string) => fire(listeners, type),
      fromParent: (data: unknown) => fire(listeners, "message", { source: parent, data }),
      settle: (type: "load" | "error", link: FakeLink) => fire(documentListeners, type, { type, target: link }),
      runFrames: () => { for (const fn of frames.splice(0)) fn(); },
    };
  };

  test.each(["loaded", "failed"])("measures the parsed canvas after its linked stylesheet has %s", outcome => {
    const link = new FakeLink();
    const c = canvas([link]);
    c.fromParent({ type: "measure" });
    c.runFrames();
    expect(c.layouts()).toHaveLength(0);
    if (outcome === "loaded") {
      link.sheet = {};
      c.html.height = 988;
    }
    c.document.readyState = "complete";
    c.trigger("load");
    expect(c.layouts().at(-1)?.height).toBe(c.html.height);
  });

  test.each(["load", "error"] as const)("a linked stylesheet's %s before the window's sends the first layout", type => {
    const link = new FakeLink();
    const c = canvas([link]);
    expect(c.layouts()).toHaveLength(0);
    if (type === "load") {
      link.sheet = {};
      c.html.height = 988;
    }
    c.settle(type, link);
    expect(c.layouts().at(-1)?.height).toBe(c.html.height);
  });

  test.each(["disabled", "for another medium"])("a stylesheet %s does not hold the first layout", kind => {
    const link = new FakeLink();
    if (kind === "disabled") link.disabled = true;
    else link.media = "print";
    expect(canvas([link]).layouts()).toHaveLength(1);
  });

  test("a stylesheet for the current medium holds the first layout", () => {
    const link = new FakeLink();
    link.media = "screen";
    expect(canvas([link]).layouts()).toHaveLength(0);
  });
});

describe("tool wiring", () => {
  const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

  test("the page and the canvas decide tool keys with toolShortcut on the canvas page", () => {
    for (const [name, source] of [["shell.js", shellJs], ["measure.js", measure]] as const) {
      expect(source, name).toMatch(/addEventListener\("keydown", \(event\) => \{\s*const shortcut = toolShortcut\(event, \{ canvasPage: true \}\);/);
      expect(source, name).toMatch(/addEventListener\("keyup", \(event\) => \{\s*(const shortcut = |if \()?toolShortcut\(event, \{ canvasPage: true \}\)/);
    }
    // The canvas reports only what lib.js lets through; it reads no key on its own.
    expect(code(measure)).not.toMatch(/event\.code === "Key[VH]"/);
  });

  // The held Z's surface (data-zoom) takes the pointer instead of the pan surface.
  test("the canvas iframe's pointer-events follow layerShown alone, unless the held Z's surface is up", () => {
    expect(code(shellJs)).not.toMatch(/pointerEvents|pointer-events/);
    const writes = code(shellJs).match(/toggleAttribute\("data-pan"[^;]*;/g) ?? [];
    expect(writes).toEqual(['toggleAttribute("data-pan", zoom === null && layerShown(tool, spaceHeld, drag !== null, boardDrawn()));']);
    expect(code(shellJs).match(/data-pan/g)).toHaveLength(1);
  });

  test("a drag ends on pointerup, pointercancel and lost capture, and needs the primary button", () => {
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) expect(shellJs, type).toContain(`board.addEventListener("${type}", endDrag);`);
    expect(shellJs).toMatch(/board\.addEventListener\("pointerdown", \(event\) => \{\s*if \(board\.dataset\.zoom !== undefined \|\| !layerShown\(tool, spaceHeld, false, boardDrawn\(\)\) \|\| event\.button !== 0 \|\| drag !== null\) return;/);
    expect(shellJs).toContain("board.setPointerCapture(event.pointerId);");
    expect(shellJs).toMatch(/panScroll\(/);
  });

  test("Space is let go when the window loses focus to another window, and when the canvas loads another document", () => {
    expect(shellJs).toMatch(/window\.addEventListener\("blur", \(\) => \{\s*if \(!document\.hasFocus\(\)\) releaseInput\(\);\s*\}\);/);
    expect(shellJs).toMatch(/canvas\.addEventListener\("load", \(\) => \{[\s\S]*?releaseInput\(\);/);
    // The popups' own blur handlers (the frame drawer and zoom menu's, the play drawer's) stay as they were; the fourth
    // tells whether a Play brought the player window forward.
    expect(shellJs.match(/window\.addEventListener\("blur"/g)).toHaveLength(4);
  });

  // A pointer resting over the canvas keeps the cursor the canvas document last set until it moves, so while the board
  // pans the canvas shows the hand itself.
  test("the page tells the canvas when the board pans, once per change and again for a newly loaded document", () => {
    const sync = /function syncSurface\(\) \{[\s\S]*?\n\}/.exec(code(shellJs))?.[0] ?? "";
    expect(sync).toMatch(/const pan = board\.toggleAttribute\("data-pan", zoom === null && layerShown\(tool, spaceHeld, drag !== null, boardDrawn\(\)\)\);/);
    expect(sync).toMatch(/if \(pan !== panTold && canvas\.contentWindow\) \{\s*panTold = pan;\s*canvas\.contentWindow\.postMessage\(\{ type: "pan", pan \}, "\*"\);/);
    // The reset runs before releaseInput redraws the surface.
    const load = /canvas\.addEventListener\("load", \(\) => \{[\s\S]*?\n\}\);/.exec(code(shellJs))?.[0] ?? "";
    expect(load.indexOf("panTold = false;")).toBeGreaterThan(-1);
    expect(load.indexOf("panTold = false;")).toBeLessThan(load.indexOf("releaseInput();"));
  });

  test("the canvas adopts a grab sheet while the board pans and removes only its own", () => {
    class FakeSheet { text = ""; replaceSync(text: string) { this.text = text; } }
    const listeners = new Map<string, (event: unknown) => void>();
    const parent = { postMessage() {} };
    const own = new FakeSheet();
    const document = {
      readyState: "loading", adoptedStyleSheets: [own] as FakeSheet[],
      addEventListener() {}, fonts: { addEventListener() {} },
    };
    const context = {
      document, parent, CSSStyleSheet: FakeSheet, history: { pushState() {}, replaceState() {} },
      addEventListener: (type: string, listener: (event: unknown) => void) => { if (!listeners.has(type)) listeners.set(type, listener); },
    };
    runInNewContext(`(function () {\n${lib}\n${canvasInspectScripts}\n${measure}\n})();`, context);
    const message = (data: unknown, source: unknown = parent) => listeners.get("message")!({ source, data });
    const ours = () => document.adoptedStyleSheets.filter(sheet => sheet !== own).map(sheet => sheet.text);
    message({ type: "pan", pan: true });
    expect(document.adoptedStyleSheets[0]).toBe(own);
    expect(ours()).toEqual(["*{cursor:grab!important}"]);
    message({ type: "pan", pan: true });
    expect(ours()).toHaveLength(1);
    message({ type: "pan", pan: false });
    expect(document.adoptedStyleSheets).toEqual([own]);
    // Only the page's own boolean message counts.
    message({ type: "pan", pan: true }, {});
    message({ type: "pan", pan: "true" });
    expect(ours()).toEqual([]);
    // The canvas replacing its own list meanwhile keeps whatever it set.
    message({ type: "pan", pan: true });
    const later = new FakeSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, later];
    message({ type: "pan", pan: false });
    expect(document.adoptedStyleSheets).toEqual([own, later]);
  });

  // After the pointer moved over the panning board the page holds the cursor; once the pan ends Chromium recomputes
  // it over the iframe only when the iframe's own cursor value changes.
  test("each end of a pan changes the canvas iframe's cursor value, so the hand does not stay", () => {
    const sync = /function syncSurface\(\) \{[\s\S]*?\n\}/.exec(code(shellJs))?.[0] ?? "";
    expect(sync).toMatch(/if \(!pan\) requestAnimationFrame\(\(\) => requestAnimationFrame\(flipCursor\)\);/);
    expect(code(shellJs)).toMatch(/const flipCursor = \(\) => \{\s*canvas\.style\.cursor = canvas\.style\.cursor === "default" \? "auto" : "default";\s*\};/);
    expect(shellCss).not.toMatch(/\.canvas[^{]*\{[^}]*\bcursor:/);
  });

  test("a Space down from the canvas counts only while the canvas has focus; its release always counts", () => {
    expect(shellJs).toMatch(/if \(!message\.down \|\| document\.activeElement === canvas\) spaceKey\(message\.down\);/);
  });

  test("an Esc from the canvas skips the tooltip and goes straight to Hand → Select, as the app's escape(false)", () => {
    // The app's tooltip hears Esc only on the app document (Radix, capture phase); a forwarded Esc never reaches it.
    expect(code(shellJs)).toMatch(/else if \(message\.key === "Escape"\) escapeTool\(false, false, message\.repeat\);/);
    const escapeTool = /function escapeTool\(editable, handled, repeat\) \{[\s\S]*?\n\}/.exec(code(shellJs))?.[0] ?? "";
    expect(escapeTool).toContain('chooseTool("select");');
    expect(escapeTool).not.toMatch(/tip|hideTip/);
    // The page's Esc still closes an open tooltip first.
    expect(code(shellJs)).toMatch(/function escapeKey\(editable, handled, repeat\) \{\s*if \(!handled && !tip\.hidden\) \{\s*hideTip\(\);\s*return true;\s*\}\s*return escapeTool\(editable, handled, repeat\);\s*\}/);
  });

  test("the canvas lets Space go on blur and pagehide, and sends every Space release", () => {
    expect(measure).toContain('addEventListener("blur", releaseSpace);');
    expect(measure).toContain('addEventListener("pagehide", releaseSpace);');
    expect(measure).toMatch(/addEventListener\("keyup", \(event\) => \{\s*const shortcut = toolShortcut\(event, \{ canvasPage: true \}\);[\s\S]*?if \(shortcut === null\) return;[\s\S]*?post\(\{ type: "key", key: "Space", down: false \}\);\s*\}\);/);
    // Bubble phase: a key the canvas's own scripts handled stays theirs.
    expect(measure).not.toMatch(/addEventListener\("key(down|up)",[\s\S]*?\{ capture: true \}\s*\);/);
  });

  // As the app's canvasScript.ts: ⇧Space never pans and never reaches the page, and the canvas takes its default
  // (Firefox scrolls the board up on it), held repeats and a Shift let go mid-hold included.
  test("the canvas takes ⇧Space's default and sends nothing for it", () => {
    const keydowns: ((event: unknown) => void)[] = [];
    const posted: unknown[] = [];
    const document = { readyState: "loading", adoptedStyleSheets: [], addEventListener() {}, fonts: { addEventListener() {} } };
    const context = {
      document, parent: { postMessage: (message: unknown) => posted.push(message) }, history: { pushState() {}, replaceState() {} },
      addEventListener: (type: string, listener: (event: unknown) => void) => { if (type === "keydown") keydowns.push(listener); },
    };
    runInNewContext(`(function () {\n${lib}\n${canvasInspectScripts}\n${measure}\n})();`, context);
    posted.length = 0;
    const keydown = (over: Record<string, boolean>) => {
      const event = { type: "keydown", code: "Space", key: " ", repeat: false, isComposing: false, keyCode: 32, defaultPrevented: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, target: null, ...over, preventDefault() { event.defaultPrevented = true; } };
      for (const listener of keydowns) listener(event);
      return event.defaultPrevented;
    };
    expect([keydown({}), keydown({ repeat: true }), keydown({ repeat: true, shiftKey: false })]).toEqual([true, true, true]);
    expect(posted).toEqual([]);
  });

  test("no comment still says the viewer has no tools or key forwarding", () => {
    for (const [name, source] of [["lib.js", lib], ["shell.js", shellJs], ["measure.js", measure]] as const) {
      expect(source, name).not.toMatch(/leaves out: tools|key forwarding|key channels do not exist/);
    }
  });
});

// The page `assemble` writes (cli/internal/export/assemble.go), filled from shell.html. Without lib.js and measure.js
// (`reports: false`) the canvas never reports a layout, so the page stays before its first view until the timeout.
const viewerPage = (body: string, { width = 800, reports = true, scripted = true, image = "" } = {}, beforeShell?: () => void, beforeCanvas?: () => void): string => {
  const head = reports ? `<script>(function () {\n${beforeCanvas ? `(${beforeCanvas})();` : ""}\n${lib}\n${canvasInspectScripts}\n${measure}\n})();</script>` : "";
  const canvas = `<!doctype html><html><head>${head}</head><body style="margin:0">${body}</body></html>`;
  const thumb = image
    ? `<img class="shell-thumbnail" alt="" aria-hidden="true" style="object-fit:cover;background:var(--surface-panel)" src="${image}">`
    : '<span class="shell-thumbnail hue-indigo" aria-hidden="true">N</span>';
  const values: Record<string, string> = {
    PROJECT: "northwind-customer-portal", THUMB: thumb,
    NAME: "checkout", WIDTH: String(width), META: JSON.stringify({ name: "checkout", width }).replace(/</g, "\\u003c"), STYLE: shellCss,
    // No face: these pages use the fallback font and need not decode the 93 KB face each time.
    FONT: "",
    SCRIPT: scripted ? `(function () {\n${beforeShell ? `(${beforeShell})();` : ""}\n${lib}\n${viewerAppJs}\n${playerJs}\n${playerJs ? "if (!startPlayer()) " : ""}(function () {\n${boardInspectScripts}\n${shellJs}\n})();\n})();` : "", SRCDOC: canvas.replace(/&/g, "&amp;").replace(/"/g, "&quot;"),
  };
  return shellHtml.replace(/\{\{(PROJECT|THUMB|NAME|WIDTH|META|FONT|STYLE|SCRIPT|SRCDOC)\}\}/g, (_, key: string) => values[key]!);
};
const twoFrames = '<section data-doan-frame="cart" data-doan-title="Cart" style="height:600px">Cart</section><section data-doan-frame="pay" data-doan-title="Payment" style="height:600px">Payment</section>';

// One Electron serves every real-DOM block in this file, so these hooks are the file's. Each helper step is bounded
// at 15 s, so a step that hangs fails by its own name before the 60 s test limit.
let dom: ElectronDom;
beforeAll(async () => { dom = await launchElectronDom(); }, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

describe("the viewer header in a real DOM", { timeout: 60_000 }, () => {

  // The viewer at 800 × 500 inside the test window, once its first view is drawn.
  const open = async (body: string, width = 800, beforeShell?: () => void, beforeCanvas?: () => void): Promise<Frame> => {
    const frame = await dom.load(viewerPage(body, { width }, beforeShell, beforeCanvas));
    await frame.evaluate(() => {
      const host = window.frameElement as HTMLElement;
      host.style.width = "800px";
      host.style.height = "500px";
    });
    await frame.waitForFunction(() => document.documentElement.classList.contains("ready"));
    return frame;
  };

  const openCanvas = async (...args: Parameters<typeof open>): Promise<Frame> => {
    const frame = await open(...args);
    // Playwright uses unscaled coordinates for pointer actions inside the canvas iframe.
    await frame.locator("#board").press("Shift+Digit0");
    return frame;
  };

  // The panel opens before the canvas receives inspect-mode. The board can also shrink before its
  // ResizeObserver centers the stage, moving a target after the test has read its pointer coordinates.
  const showInspector = async (frame: Frame) => {
    await frame.evaluate(() => {
      const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
      delete canvas.dataset.inspectorReady;
      const onInspection = (event: MessageEvent) => {
        if (event.source !== canvas.contentWindow || event.data?.type !== "inspection") return;
        canvas.dataset.inspectorReady = "true";
        window.removeEventListener("message", onInspection);
      };
      window.addEventListener("message", onInspection);
    });
    await frame.locator("#inspector-show").click();
    await frame.waitForFunction(inset => {
      const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
      const board = document.getElementById("board")!;
      const stage = document.getElementById("stage")!;
      const left = Math.max(inset, (board.clientWidth - canvas.offsetWidth) / 2);
      return canvas.dataset.inspectorReady === "true" && stage.style.transform === "scale(1)" && parseFloat(stage.style.left) === left;
    }, FIT_INSET.left);
  };

  // Chromium routes a press into the out-of-process canvas by the board it last composited, so a click just after the
  // stage moved can reach the shell instead. Move until a trusted move reaches the canvas; a press there takes that route.
  const pointAt = async (target: Locator, position: { x: number; y: number }) => {
    type PointerView = Window & { doanPointer?: EventTarget | null };
    await target.evaluate(el => {
      const view = el.ownerDocument.defaultView as PointerView;
      if (!("doanPointer" in view)) view.addEventListener("pointermove", event => { if (event.isTrusted) view.doanPointer = event.target; }, true);
      view.doanPointer = null;
    });
    let nudge = 0;
    await expect.poll(async () => {
      // Alternate by a pixel: a move to where the pointer already is need not fire another pointermove.
      await target.hover({ position: { x: position.x + (nudge++ % 2), y: position.y } });
      return target.evaluate(el => {
        const pointer = (el.ownerDocument.defaultView as PointerView).doanPointer;
        return pointer instanceof Node && el.contains(pointer);
      });
    }, { timeout: 15_000 }).toBe(true);
  };

  const clickCanvas = async (target: Locator, position = { x: 16, y: 16 }) => {
    await pointAt(target, position);
    await target.click({ position });
  };

  test("the inspector opens folded, renders canvas labels as text and restores the selection after yielding", async () => {
    const frame = await openCanvas('<section data-doan-frame="item" data-doan-title="&lt;b&gt;Item&lt;/b&gt;" style="height:300px;color:blue">Item</section>');
    const show = frame.locator("#inspector-show");
    expect(await show.count()).toBe(1);
    const panel = frame.getByRole("region", { name: "Inspector", includeHidden: true });
    expect(await panel.isHidden()).toBe(true);
    await showInspector(frame);
    await clickCanvas(frame.frameLocator("#canvas").locator("section"), { x: 20, y: 20 });
    await panel.getByRole("button", { name: /<b>Item<\/b>/ }).waitFor();
    expect(await panel.locator("b").count()).toBe(0);
    for (const target of [panel.locator(".doan-insp-row").first(), panel.getByRole("button", { name: /Elements in this frame/ })]) {
      await target.focus();
      await frame.page().keyboard.press("h");
      expect(await frame.locator('[data-tool="select"]').getAttribute("aria-pressed")).toBe("true");
    }
    await panel.getByRole("button", { name: /Elements in this frame/ }).click();
    await frame.page().keyboard.press("h");
    expect(await frame.locator('[data-tool="select"]').getAttribute("aria-pressed")).toBe("true");
    await frame.page().keyboard.press("Escape");
    expect(await panel.getByRole("tree").count()).toBe(0);
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "655px"; });
    await panel.waitFor({ state: "hidden" });
    expect(await show.getAttribute("aria-disabled")).toBe("true");
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "656px"; });
    await panel.getByRole("button", { name: /<b>Item<\/b>/ }).waitFor();
  });

  test("the export separator uses the app's bounds and keeps the preferred width through a narrow window", async () => {
    const frame = await openCanvas(twoFrames);
    await showInspector(frame);
    const handle = frame.getByRole("separator", { name: "Resize inspector" });
    expect(await handle.count()).toBe(1);
    const panelWidth = () => frame.locator("#inspector").evaluate(panel => panel.getBoundingClientRect().width);
    expect(await panelWidth()).toBe(280);
    expect(await handle.getAttribute("aria-orientation")).toBe("vertical");
    expect(await handle.getAttribute("aria-valuemin")).toBe("280");
    expect(await handle.getAttribute("aria-valuemax")).toBe("424");
    for (const [key, width] of [["ArrowLeft", 296], ["Home", 424], ["ArrowRight", 408], ["End", 280], ["Home", 424]] as const) {
      await handle.press(key);
      expect(await handle.getAttribute("aria-valuenow")).toBe(String(width));
      expect(await panelWidth()).toBe(width);
    }
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "656px"; });
    await frame.waitForFunction(() => document.querySelector("#inspector")?.getBoundingClientRect().width === 280);
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "800px"; });
    await frame.waitForFunction(() => document.querySelector("#inspector")?.getBoundingClientRect().width === 424);
    await handle.dblclick();
    expect(await panelWidth()).toBe(280);
  });

  test("an inspector width drag blocks context menus and ends on a move without the primary button or a second press", async () => {
    const frame = await openCanvas(twoFrames);
    await showInspector(frame);
    const handle = frame.getByRole("separator", { name: "Resize inspector" });
    const box = (await handle.boundingBox())!;
    const mouse = frame.page().mouse;
    await frame.evaluate(() => {
      type Menus = Window & { resizeMenus?: boolean[]; resizePointer?: number };
      (window as Menus).resizeMenus = [];
      addEventListener("contextmenu", event => { (window as Menus).resizeMenus!.push(event.defaultPrevented); });
      document.getElementById("inspector-resize")!.addEventListener("pointerdown", event => { (window as Menus).resizePointer = event.pointerId; }, true);
    });
    await mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await mouse.down();
    try {
      await mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2);
      expect(await frame.locator("#resize-cover").isVisible()).toBe(true);
      await mouse.down({ button: "right" });
      await expect.poll(() => frame.evaluate(() => (window as Window & { resizeMenus?: boolean[] }).resizeMenus!)).not.toEqual([]);
      expect(await frame.evaluate(() => (window as Window & { resizeMenus?: boolean[] }).resizeMenus!)).not.toContain(false);
    } finally {
      await mouse.up();
      await mouse.up({ button: "right" });
    }
    const afterRight = await frame.locator("#inspector").evaluate(panel => panel.getBoundingClientRect().width);
    // Mixed-button release: primary button released while another stays held arrives as pointermove with buttons: 2.
    const box2 = (await handle.boundingBox())!;
    await mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await mouse.down();
    try {
      await mouse.move(box2.x + box2.width / 2 - 30, box2.y + box2.height / 2);
      expect(await frame.locator("#resize-cover").isVisible()).toBe(true);
      const pointerId = await frame.evaluate(() => (window as Window & { resizePointer?: number }).resizePointer!);
      await handle.dispatchEvent("pointermove", { buttons: 2, pointerId, clientX: box2.x + box2.width / 2 - 60, clientY: box2.y + box2.height / 2 });
      expect(await frame.locator("#resize-cover").isHidden()).toBe(true);
      expect(await handle.getAttribute("data-drag")).toBeNull();
      const widthAfterRelease = await frame.locator("#inspector").evaluate(panel => panel.getBoundingClientRect().width);
      expect(widthAfterRelease).toBe(afterRight + 30);
      await handle.dispatchEvent("pointermove", { buttons: 2, pointerId, clientX: box2.x + box2.width / 2 - 90, clientY: box2.y + box2.height / 2 });
      expect(await frame.locator("#inspector").evaluate(panel => panel.getBoundingClientRect().width)).toBe(widthAfterRelease);
    } finally {
      await mouse.up();
    }
    // Missed release: a new press for the same pointer ends the previous drag.
    const box3 = (await handle.boundingBox())!;
    await mouse.move(box3.x + box3.width / 2, box3.y + box3.height / 2);
    await mouse.down();
    try {
      expect(await frame.locator("#resize-cover").isVisible()).toBe(true);
      await frame.evaluate(() => {
        const pointerId = (window as Window & { resizePointer?: number }).resizePointer!;
        document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerId }));
      });
      expect(await frame.locator("#resize-cover").isHidden()).toBe(true);
    } finally {
      await mouse.up();
    }
  });

  const compactCart = '<section data-doan-frame="cart" data-doan-title="Cart" style="height:180px">Cart</section>';

  test("Escape returns from the element menu to its trigger, then to the board", async () => {
    // Keep the entire target in view so selecting it needs no board scroll after the panel opens.
    const frame = await openCanvas(compactCart, 320);
    await showInspector(frame);
    await clickCanvas(frame.frameLocator("#canvas").locator('[data-doan-frame="cart"]'));
    const trigger = frame.getByRole("button", { name: "Cart, frame. Elements in this frame", exact: true });
    await trigger.press("Enter");
    await frame.getByRole("treeitem").first().waitFor();
    await frame.page().keyboard.press("Escape");
    expect(await trigger.evaluate(el => document.activeElement === el)).toBe(true);
    await frame.page().keyboard.press("Escape");
    await frame.locator("#inspect-empty").waitFor();
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("board");
  });

  // Figma's hold-Z zoom tool and ⌥Z (https://www.nobledesktop.com/shortcuts/figma/mac), as the app's canvas page has it.
  test("a held Z zooms in at a click, out with ⌥, fits a dragged area with the capture marquee, and gives the tool back", async () => {
    const frame = await openCanvas(twoFrames);
    const board = frame.locator("#board");
    const stage = frame.locator("#stage");
    const page = frame.page();
    const box = (await board.boundingBox())!;
    const at = { x: box.x + 300, y: box.y + 200 };
    const scale = () => stage.evaluate(el => el.style.transform);
    await board.focus();
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down("z");
    try {
      await expect.poll(() => board.getAttribute("data-zoom")).toBe("in");
      expect(await board.getAttribute("data-pan")).toBeNull();
      expect(await frame.locator("#canvas").evaluate(el => getComputedStyle(el).pointerEvents)).toBe("none");
      await page.mouse.click(at.x, at.y);
      await expect.poll(scale).toBe("scale(1.25)");
      await page.keyboard.down("Alt");
      await expect.poll(() => board.getAttribute("data-zoom")).toBe("out");
      await page.mouse.click(at.x, at.y);
      await expect.poll(scale).toBe("scale(1)");
      await page.keyboard.up("Alt");
      await expect.poll(() => board.getAttribute("data-zoom")).toBe("in");
      const marquee = frame.locator(".capture-marquee");
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + 200, { steps: 4 });
      expect(await marquee.evaluate(el => [el.style.width, el.style.height])).toEqual(["200px", "100px"]);
      await page.mouse.up();
      await marquee.waitFor({ state: "hidden" });
      const fitted = await board.evaluate(el => Math.min(4, (el.clientWidth - 64) / 200, (el.clientHeight - 160) / 100));
      expect(Number(/scale\(([\d.]+)\)/.exec(await scale())![1])).toBeCloseTo(fitted, 6);
    } finally { await page.keyboard.up("z"); }
    await expect.poll(() => board.getAttribute("data-zoom")).toBeNull();
    expect(await frame.locator('[data-tool="select"]').getAttribute("aria-pressed")).toBe("true");
  });

  // PRODUCT §5 item 2 'Toolbar': the board takes no clicks or selection while Z is held.
  test("a Z click and a Z drag keep the selection and send the canvas no clear", async () => {
    const frame = await openCanvas(twoFrames);
    const canvas = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    await clickCanvas(frame.frameLocator("#canvas").locator("section").first(), { x: 12, y: 8 });
    const mark = frame.locator("#selected-mark");
    await mark.waitFor();
    type Heard = Window & { heard?: string[] };
    await canvas.evaluate(() => { (window as Heard).heard = []; addEventListener("message", event => { if (event.source === parent && typeof event.data?.type === "string") (window as Heard).heard!.push(event.data.type); }); });
    const board = frame.locator("#board");
    const box = (await board.boundingBox())!;
    const page = frame.page();
    await board.focus();
    await page.keyboard.down("z");
    try {
      await expect.poll(() => board.getAttribute("data-zoom")).toBe("in");
      await page.mouse.click(box.x + 300, box.y + 200);
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + 200, { steps: 4 });
      await page.mouse.up();
    } finally { await page.keyboard.up("z"); }
    await expect.poll(() => board.getAttribute("data-zoom")).toBeNull();
    await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const heard = await canvas.evaluate(() => (window as Heard).heard!);
    expect(heard.filter(type => type === "inspect-clear-text" || type === "inspect-clear")).toEqual([]);
    expect(await mark.isVisible()).toBe(true);
  });

  // Chrome's context menu would take the primary release, and the zoom surface would stay up after Z.
  test("a right press during a Z drag opens no context menu, and a move with the primary button up ends the drag", async () => {
    const frame = await openCanvas(twoFrames);
    type Menus = Window & { menus?: boolean[] };
    await frame.evaluate(() => { (window as Menus).menus = []; addEventListener("contextmenu", event => { (window as Menus).menus!.push(event.defaultPrevented); }); });
    const board = frame.locator("#board");
    const box = (await board.boundingBox())!;
    const page = frame.page();
    await board.focus();
    await page.keyboard.down("z");
    try {
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + 200, { steps: 4 });
      await board.dispatchEvent("contextmenu", { bubbles: true, cancelable: true });
      expect(await frame.evaluate(() => (window as Menus).menus!)).toEqual([true]);
      await board.evaluate(el => el.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, buttons: 0, bubbles: true, clientX: 10, clientY: 10 })));
      await frame.locator(".capture-marquee").waitFor({ state: "hidden" });
    } finally { await page.keyboard.up("z"); await page.mouse.up(); }
    await expect.poll(() => board.getAttribute("data-zoom")).toBeNull();
  });

  // As the app's captureShown: the hover and the Option measurement are not drawn while Z is held.
  test("a held Z hides the hover mark and the measurement, and keeps the selection mark", async () => {
    const frame = await openCanvas(twoFrames);
    const sections = frame.frameLocator("#canvas").locator("section");
    await clickCanvas(sections.first(), { x: 12, y: 8 });
    await frame.locator("#selected-mark").waitFor();
    await pointAt(sections.nth(1), { x: 20, y: 20 });
    const hover = frame.locator("#hover-mark");
    await expect.poll(() => hover.isVisible()).toBe(true);
    const page = frame.page();
    await page.keyboard.down("z");
    try {
      await expect.poll(() => hover.isVisible()).toBe(false);
      await page.keyboard.down("Alt");
      expect(await hover.isVisible()).toBe(false);
      expect(await hover.getAttribute("class")).not.toContain("measuring");
      expect(await frame.locator("#selected-mark").isVisible()).toBe(true);
    } finally { await page.keyboard.up("Alt"); await page.keyboard.up("z"); }
  });

  test("a Z held in the canvas raises the zoom surface, and its release lowers it", async () => {
    const frame = await openCanvas(twoFrames);
    const board = frame.locator("#board");
    await clickCanvas(frame.frameLocator("#canvas").locator("section").first(), { x: 12, y: 8 });
    await frame.frameLocator("#canvas").locator("body").evaluate(body => { body.tabIndex = -1; body.focus(); });
    await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
    await frame.page().keyboard.down("z");
    try {
      await expect.poll(() => board.getAttribute("data-zoom")).toBe("in");
    } finally { await frame.page().keyboard.up("z"); }
    await expect.poll(() => board.getAttribute("data-zoom")).toBeNull();
  });

  test("Space preserves the inspected frame while switching to Hand clears it", async () => {
    const frame = await openCanvas(compactCart, 320);
    await showInspector(frame);
    await clickCanvas(frame.frameLocator("#canvas").locator("section"));
    const mark = frame.locator("#selected-mark");
    await mark.waitFor();
    const board = frame.locator("#board");
    await board.focus();
    await frame.page().keyboard.down("Space");
    try {
      await mark.waitFor({ state: "hidden" });
    } finally { await frame.page().keyboard.up("Space"); }
    await mark.waitFor();
    expect(await frame.locator(".doan-insp-row").count()).toBeGreaterThan(0);
    await frame.locator('[data-tool="hand"]').click();
    await expect.poll(() => frame.locator("#inspect-empty").isVisible()).toBe(true);
    await frame.locator('[data-tool="select"]').click();
    expect(await frame.locator(".doan-insp-row").count()).toBe(0);
    expect(await mark.isHidden()).toBe(true);
  });

  // Chromium sends a disabled control no click and hit-tests past `pointer-events: none`; Select still takes both.
  test("a ⌘-click selects a disabled button and a pointer-events: none element", async () => {
    const frame = await openCanvas('<section data-doan-frame="cart" data-doan-title="Cart" style="height:180px;padding:20px;box-sizing:border-box"><button disabled style="display:block;width:120px;height:40px;margin:0">Off</button><div style="pointer-events:none;width:150px;height:30px">Card</div></section>', 320);
    const section = frame.frameLocator("#canvas").locator("section");
    const mark = frame.locator("#selected-mark");
    for (const [position, width] of [[{ x: 30, y: 30 }, "120px"], [{ x: 30, y: 75 }, "150px"]] as const) {
      await pointAt(section, position);
      await section.click({ position, modifiers: ["Meta"] });
      await expect.poll(() => mark.evaluate(el => (el as HTMLElement).style.width)).toBe(width);
    }
  });

  // The pointerup stand-in for a disabled control's missing click keeps the click's guarantees (POSTMORTEM 2026-12-07):
  // trusted presses through Chromium's real dispatch, counted by the inspections the canvas sends the shell.
  describe("the pointerup stand-in on a disabled control", () => {
    const disabledBoard = '<section data-doan-frame="cart" data-doan-title="Cart" style="height:180px;padding:20px;box-sizing:border-box"><button disabled style="display:block;width:120px;height:40px;margin:0">Off</button><button style="display:block;width:120px;height:30px;margin:0">On</button><fieldset disabled style="margin:0;padding:0;border:0"><legend>Legend</legend></fieldset></section>';
    const openDisabled = async () => {
      const frame = await openCanvas(disabledBoard, 320);
      await frame.evaluate(() => {
        const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
        const seen: string[] = [];
        (window as unknown as { doanInspections: string[] }).doanInspections = seen;
        window.addEventListener("message", event => { if (event.source === canvas.contentWindow && event.data?.type === "inspection") seen.push(JSON.stringify(event.data.target ?? null)); });
      });
      const section = frame.frameLocator("#canvas").locator("section");
      return { frame, section, page: frame.page(), mark: frame.locator("#selected-mark"), count: () => frame.evaluate(() => (window as unknown as { doanInspections: string[] }).doanInspections.length) };
    };
    // Page px of a point in the canvas section, after a trusted move reached the canvas there.
    const at = async (section: Locator, position: { x: number; y: number }) => {
      await pointAt(section, position);
      const box = (await section.boundingBox())!;
      return { x: box.x + position.x, y: box.y + position.y };
    };
    // A later ⌘-click on the enabled button proves the canvas still answers, so a zero count is not a missed message.
    const settled = async (view: Awaited<ReturnType<typeof openDisabled>>) => {
      await pointAt(view.section, { x: 30, y: 75 });
      await view.section.click({ position: { x: 30, y: 75 }, modifiers: ["Meta"] });
      await expect.poll(view.count).toBeGreaterThan(0);
      return view.count();
    };

    test("a ⌘-press on a disabled button dragged past 4 px and released on it selects nothing", async () => {
      const view = await openDisabled();
      const start = await at(view.section, { x: 30, y: 30 });
      await view.page.keyboard.down("Meta");
      try {
        await view.page.mouse.down();
        await view.page.mouse.move(start.x + 20, start.y, { steps: 4 });
        await view.page.mouse.up();
      } finally { await view.page.keyboard.up("Meta"); }
      expect(await settled(view)).toBe(1);
    });

    test("⌥ held at the release of a ⌘-press on a disabled button passes through", async () => {
      const view = await openDisabled();
      await at(view.section, { x: 30, y: 30 });
      await view.page.keyboard.down("Meta");
      try {
        await view.page.mouse.down();
        await view.page.keyboard.down("Alt");
        try { await view.page.mouse.up(); } finally { await view.page.keyboard.up("Alt"); }
      } finally { await view.page.keyboard.up("Meta"); }
      expect(await settled(view)).toBe(1);
    });

    test("a ⌘-press on a disabled button released on another element does not select the button", async () => {
      const view = await openDisabled();
      // 2 px above the enabled button: 3 px down crosses into it without passing the 4 px drag threshold.
      const start = await at(view.section, { x: 30, y: 58 });
      await view.page.keyboard.down("Meta");
      try {
        await view.page.mouse.down();
        await view.page.mouse.move(start.x, start.y + 3);
        await view.page.mouse.up();
      } finally { await view.page.keyboard.up("Meta"); }
      // Chromium clicks the common ancestor, the frame; the disabled button itself is not selected.
      expect(await settled(view)).toBe(2);
      expect(await view.frame.evaluate(() => (window as unknown as { doanInspections: string[] }).doanInspections[0])).toBe(JSON.stringify({ kind: "frame", id: "cart", index: 0 }));
    });

    test("a ⌘-click on a disabled fieldset's legend, which does get a click, selects it once", async () => {
      const view = await openDisabled();
      await at(view.section, { x: 24, y: 98 });
      await view.section.click({ position: { x: 24, y: 98 }, modifiers: ["Meta"] });
      await expect.poll(view.count).toBe(1);
      expect(await settled(view)).toBe(2);
    });
  });

  // The mark's line lies outside the element, so for a frame at the canvas edge it lies outside the canvas: the
  // overlay's clip must leave room for it, or the line is cut on the edges the frame shares with the canvas.
  test("the selection line of a frame as wide as the canvas lies inside the overlay's clip box", async () => {
    const frame = await openCanvas(compactCart, 320);
    await clickCanvas(frame.frameLocator("#canvas").locator('[data-doan-frame="cart"]'));
    await frame.locator("#selected-mark").waitFor();
    const boxes = await frame.evaluate(() => {
      const box = (id: string) => {
        const rect = document.getElementById(id)!.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      };
      return { canvas: box("canvas"), mark: box("selected-mark"), clip: box("inspect-marks") };
    });
    // The line is drawn outside the frame on every side, the frame filling the canvas's width and starting at its top.
    expect(boxes.mark.left).toBeLessThan(boxes.canvas.left);
    expect(boxes.mark.right).toBeGreaterThan(boxes.canvas.right);
    expect(boxes.mark.top).toBeLessThan(boxes.canvas.top);
    expect(boxes.clip.left).toBeLessThanOrEqual(boxes.mark.left);
    expect(boxes.clip.top).toBeLessThanOrEqual(boxes.mark.top);
    expect(boxes.clip.right).toBeGreaterThanOrEqual(boxes.mark.right);
    expect(boxes.clip.bottom).toBeGreaterThanOrEqual(boxes.mark.bottom);
    expect(await frame.locator("#inspect-marks").evaluate(el => getComputedStyle(el).overflow)).toBe("clip");
  });

  // The overlay's origin sits outside the canvas by the mark's line, so the text range layer moves back in by it.
  test("a text range's rects lie on the canvas text they cover", async () => {
    const frame = await openCanvas('<section data-doan-frame="f" style="height:250px;padding:12px"><span style="font:32px/40px sans-serif">Drag these words</span></section>', 320);
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const mouse = frame.page().mouse;
    // ⇧0 just moved the stage, and the press point lies outside the canvas as Fit drew it.
    await pointAt(span, { x: 2, y: box.height / 2 });
    await mouse.down();
    try {
      // The page takes a dragging range only while the canvas has its focus, which the press moves across processes
      // and can arrive after every move below: the moves would all be dropped and none would follow to draw the range.
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      await mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 6 });
      await frame.locator(".text-rect").first().waitFor();
    } finally { await mouse.up(); }
    const rect = (await frame.locator(".text-rect").first().boundingBox())!;
    expect(Math.abs(rect.x - box.x)).toBeLessThan(0.5);
    expect(Math.abs(rect.y - box.y)).toBeLessThan(0.5);
  });

  // Hand: a press on canvas text drags a range as Select's does; a press anywhere else pans the board.
  const handText = '<section data-doan-frame="f" style="height:1400px;padding:12px"><span style="font:32px/40px sans-serif">Drag these words</span></section>';
  const copiedText = (frame: Frame) => frame.evaluate(() => {
    const data = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData("text/plain");
  });

  test("in Hand a drag over canvas text makes a range ⌘C copies and leaves the board where it was", async () => {
    const frame = await openCanvas(handText, 320);
    await frame.locator('[data-tool="hand"]').click();
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const board = frame.locator("#board");
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 4, box.y + box.height / 2);
    await expect.poll(() => board.getAttribute("data-text")).toBe("");
    const scroll = await board.evaluate(el => [el.scrollLeft, el.scrollTop]);
    await mouse.down();
    try {
      await mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 6 });
      await frame.locator(".text-rect").first().waitFor();
    } finally { await mouse.up(); }
    await expect.poll(() => copiedText(frame)).toBe("Drag these words");
    expect(await board.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual(scroll);
    const rect = (await frame.locator(".text-rect").first().boundingBox())!;
    expect(Math.abs(rect.x - box.x)).toBeLessThan(0.5);
  });

  test("in Hand a drag off the text pans the board and clears the range", async () => {
    const frame = await openCanvas(handText, 320);
    await frame.locator('[data-tool="hand"]').click();
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const board = frame.locator("#board");
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 4, box.y + box.height / 2);
    await mouse.down();
    try {
      await mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 6 });
      await frame.locator(".text-rect").first().waitFor();
    } finally { await mouse.up(); }
    // The section's own background, well below its text.
    const below = { x: box.x + 20, y: box.y + 300 };
    await mouse.move(below.x, below.y);
    await expect.poll(() => board.getAttribute("data-text")).toBeNull();
    const top = await board.evaluate(el => el.scrollTop);
    await mouse.down();
    try {
      await mouse.move(below.x, below.y - 120, { steps: 6 });
    } finally { await mouse.up(); }
    await expect.poll(() => board.evaluate(el => el.scrollTop)).toBeGreaterThan(top + 60);
    await frame.locator(".text-rect").first().waitFor({ state: "detached" });
    expect(await copiedText(frame)).toBe("");
  });

  // The page takes a dragging range without the canvas's focus only through a Hand press on text. A canvas is untrusted:
  // after a pan its unprompted dragging range would paint and hold the tool keys.
  test("after a Hand pan the page takes a dragging range only from a focused canvas", async () => {
    const frame = await openCanvas(handText, 320);
    const canvas = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    await canvas.evaluate(() => {
      const view = window as Window & { probeEpoch?: number };
      view.probeEpoch = -1;
      addEventListener("message", event => { if (event.data?.type === "inspect-mode") view.probeEpoch = event.data.epoch; });
    });
    await showInspector(frame);
    await frame.locator('[data-tool="hand"]').click();
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const mouse = frame.page().mouse;
    const below = { x: box.x + 20, y: box.y + 300 };
    const top = await frame.locator("#board").evaluate(el => el.scrollTop);
    await mouse.move(below.x, below.y);
    await mouse.down();
    try {
      await mouse.move(below.x, below.y - 120, { steps: 6 });
    } finally { await mouse.up(); }
    await expect.poll(() => frame.locator("#board").evaluate(el => el.scrollTop)).toBeGreaterThan(top + 60);
    expect(await frame.evaluate(() => document.activeElement === document.getElementById("canvas"))).toBe(false);
    await canvas.evaluate(() => {
      const epoch = (window as Window & { probeEpoch?: number }).probeEpoch;
      parent.postMessage({ type: "inspect-text", epoch, seq: 1e9, dragging: true, rects: [{ x: 0, y: 0, width: 80, height: 20 }], text: "" }, "*");
      // A later message the page does take, so the check below runs after the range was judged.
      parent.postMessage({ type: "inspect-marks", epoch, seq: 1e9 + 1, selected: { x: 0, y: 0, width: 40, height: 40 }, hover: null, alt: false }, "*");
    });
    await frame.locator("#selected-mark").waitFor();
    expect(await frame.locator(".text-rect").count()).toBe(0);
  });

  test("switching to Hand keeps a range made in Select", async () => {
    const frame = await openCanvas(handText, 320);
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const mouse = frame.page().mouse;
    await pointAt(span, { x: 2, y: box.height / 2 });
    await mouse.down();
    try {
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      await mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 6 });
      await frame.locator(".text-rect").first().waitFor();
    } finally { await mouse.up(); }
    await expect.poll(() => copiedText(frame)).toBe("Drag these words");
    await frame.locator('[data-tool="hand"]').click();
    await expect.poll(() => frame.locator('[data-tool="hand"]').getAttribute("aria-pressed")).toBe("true");
    expect(await frame.locator(".text-rect").count()).toBeGreaterThan(0);
    expect(await copiedText(frame)).toBe("Drag these words");
  });

  // The text drag's edge pan: the board area is the edge, and the board moves while the pointer rests on or past it.
  const edgeWords = Array.from({ length: 20 }, (_, i) => "w" + String(i + 1).padStart(2, "0")).join(" ");
  // One line wider than the board at 100%, inside a frame as wide as the canvas: the board scrolls right, not down.
  const edgeText = `<section data-doan-frame="f" style="height:250px;padding:12px"><span style="font:32px/40px sans-serif;white-space:nowrap">${edgeWords}</span></section>`;
  // The range's boundary (the element its text starts in, outside every frame) is wider than the canvas.
  const edgeWide = `<style>html,body{overflow:hidden}</style><div style="width:2400px;margin:12px;font:32px/40px sans-serif;white-space:nowrap">${edgeWords}</div>`;
  // The board's client box in the test page's coordinates.
  const boardArea = async (frame: Frame) => {
    const outer = (await frame.locator("#board").boundingBox())!;
    const box = await frame.locator("#board").evaluate(el => ({ left: el.clientLeft, top: el.clientTop, width: el.clientWidth, height: el.clientHeight }));
    const left = outer.x + box.left, top = outer.y + box.top;
    return { left, top, right: left + box.width, bottom: top + box.height };
  };
  const scrollLeft = (frame: Frame) => frame.locator("#board").evaluate(el => el.scrollLeft);
  // ⇧0 zooms around the board's centre, which leaves the canvas's left part out of view: start from its left end.
  const openEdge = async (body: string, width = 1600) => {
    const frame = await openCanvas(body, width);
    await frame.locator("#board").evaluate(el => new Promise<void>(resolve => {
      el.scrollLeft = 0;
      el.scrollTop = 0;
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    return frame;
  };
  const maxLeft = (frame: Frame) => frame.locator("#board").evaluate(el => el.scrollWidth - el.clientWidth);
  // Whether the board's scroll stays put over six frames (100 ms at 60 Hz, 60 px at the pan's speed).
  const settled = (frame: Frame) => frame.locator("#board").evaluate(el => new Promise<boolean>(resolve => {
    const start = [el.scrollLeft, el.scrollTop];
    let left = 6;
    const tick = () => {
      if (--left > 0) { requestAnimationFrame(tick); return; }
      resolve(el.scrollLeft === start[0] && el.scrollTop === start[1]);
    };
    requestAnimationFrame(tick);
  }));
  // Whether the board leaves scrollLeft `from` and then rests for six frames, within `frames` frames. The pan moves at
  // most one capped step a frame (EDGE_PAN_MAX_STEP_MS), so a loaded runner slows it per second but not per frame.
  const panSettles = (frame: Frame, from: number, frames = 300) => frame.locator("#board").evaluate((el, { from, frames }) => new Promise<boolean>(resolve => {
    let left = frames, still = 0, last = [el.scrollLeft, el.scrollTop];
    const tick = () => {
      const now = [el.scrollLeft, el.scrollTop];
      still = now[0] !== from && now[0] === last[0] && now[1] === last[1] ? still + 1 : 0;
      last = now;
      if (still >= 6) resolve(true);
      else if (--left <= 0) resolve(false);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), { from, frames });
  // A Select text drag from the first word to 30 px short of the board's right edge, then the canvas's pointer report for
  // the edge's last px. Under CDP input a move onto the board's last px column never reaches the captured canvas (a real
  // browser's capture does), so once the canvas has reported a real move, the report it would send for the edge stands in
  // for that move, with the next sequence number the page expects.
  const selectToEdge = async (frame: Frame) => {
    type Last = Window & { last?: { epoch: number; seq: number }; pointer?: { x: number; y: number; sx: number; sy: number; id: number } };
    await frame.evaluate(() => {
      const canvas = document.getElementById("canvas") as HTMLIFrameElement;
      addEventListener("message", event => {
        if (event.source !== canvas.contentWindow || !Number.isSafeInteger(event.data?.seq)) return;
        (window as Last).last = { epoch: event.data.epoch, seq: event.data.seq };
        if (event.data.type === "inspect-pointer") (window as Last).pointer = { x: event.data.x, y: event.data.y, sx: event.data.sx, sy: event.data.sy, id: event.data.id };
      });
    });
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const area = await boardArea(frame);
    const mouse = frame.page().mouse;
    const y = box.y + box.height / 2;
    await pointAt(span, { x: 2, y: box.height / 2 });
    await mouse.down();
    await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
    await mouse.move(area.right - 30, y, { steps: 8 });
    await frame.locator(".text-rect").first().waitFor();
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    await expect.poll(async () => {
      const pointer = await frame.evaluate(() => (window as Last).pointer);
      return pointer !== undefined && Math.abs(pointer.x - (area.right - 30 - iframe.x)) < 0.5 && Math.abs(pointer.y - (y - iframe.y)) < 0.5;
    }).toBe(true);
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    const last = (await frame.evaluate(() => (window as Last).last))!;
    const real = (await frame.evaluate(() => (window as Last).pointer))!;
    // 29 px further right, on the screen as in the canvas (at 100 %).
    await canvasFrame.evaluate(message => { parent.postMessage(message, "*"); },
      { type: "inspect-pointer", epoch: last.epoch, seq: last.seq + 1, x: real.x + 29, y: real.y, sx: real.sx + 29, sy: real.sy, id: real.id });
    return { area, mouse };
  };

  test("a Select text drag resting on the board's edge pans the board and extends the range until its frame's end is in", async () => {
    const frame = await openEdge(edgeText);
    const start = await scrollLeft(frame);
    const { area, mouse } = await selectToEdge(frame);
    try {
      expect(await panSettles(frame, start)).toBe(true);
      expect(await scrollLeft(frame)).toBeGreaterThan(start + 200);
      // The last step ends where the frame's right end meets the area's edge, before the scroll's end.
      const end = (await frame.frameLocator("#canvas").locator("section").boundingBox())!;
      expect(Math.abs(end.x + end.width - area.right)).toBeLessThan(1.5);
      expect(await scrollLeft(frame)).toBeLessThan(await maxLeft(frame));
    } finally { await mouse.up(); }
    await expect.poll(() => copiedText(frame)).toBe(edgeWords);
  });

  test("a Hand text drag resting on the board's edge pans the board and stops at the scroll end", async () => {
    const frame = await openEdge(edgeWide);
    await frame.locator('[data-tool="hand"]').click();
    const text = frame.frameLocator("#canvas").locator("div");
    const box = (await text.boundingBox())!;
    const area = await boardArea(frame);
    const board = frame.locator("#board");
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 4, box.y + 20);
    await expect.poll(() => board.getAttribute("data-text")).toBe("");
    const start = await scrollLeft(frame);
    await mouse.down();
    try {
      await mouse.move(area.right - 1, box.y + 20, { steps: 8 });
      await frame.locator(".text-rect").first().waitFor();
      expect(await panSettles(frame, start)).toBe(true);
      expect(await scrollLeft(frame)).toBeGreaterThan(start + 200);
      expect(await scrollLeft(frame)).toBe(await maxLeft(frame));
    } finally { await mouse.up(); }
    expect(await frame.locator(".text-rect").count()).toBeGreaterThan(0);
  });

  // Chrome's own context menu would take every later pointer event, the primary button's release among them, so the
  // drag would go on with both buttons up.
  test("a right press during a text drag opens no context menu, in Select and in Hand", async () => {
    type Menus = Window & { menus?: boolean[] };
    const listen = (target: Frame) => target.evaluate(() => {
      (window as Menus).menus = [];
      addEventListener("contextmenu", event => { (window as Menus).menus!.push(event.defaultPrevented); });
    });
    const menus = async (frame: Frame, canvas: Frame) => [...(await frame.evaluate(() => (window as Menus).menus!)), ...(await canvas.evaluate(() => (window as Menus).menus!))];
    for (const tool of ["select", "hand"]) {
      const frame = await openEdge(edgeText);
      const canvas = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
      await listen(frame);
      await listen(canvas);
      const span = frame.frameLocator("#canvas").locator("span");
      const box = (await span.boundingBox())!;
      const mouse = frame.page().mouse;
      if (tool === "hand") {
        await frame.locator('[data-tool="hand"]').click();
        await mouse.move(box.x + 2, box.y + box.height / 2);
        await expect.poll(() => frame.locator("#board").getAttribute("data-text"), { message: tool }).toBe("");
      } else await pointAt(span, { x: 2, y: box.height / 2 });
      await mouse.down();
      try {
        await mouse.move(box.x + 160, box.y + box.height / 2, { steps: 6 });
        await frame.locator(".text-rect").first().waitFor();
        await mouse.down({ button: "right" });
        await expect.poll(() => menus(frame, canvas), { message: tool }).not.toEqual([]);
        expect(await menus(frame, canvas), tool).not.toContain(false);
      } finally {
        await mouse.up();
        await mouse.up({ button: "right" });
      }
      await expect.poll(() => copiedText(frame), { message: tool }).not.toBe("");
    }
  });

  test("a press off the text resting on the board's edge moves nothing, in Select and in Hand", async () => {
    const frame = await openEdge(edgeText);
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const area = await boardArea(frame);
    const mouse = frame.page().mouse;
    // The frame's own background, well below its text.
    const blank = { x: box.x + 20, y: box.y + 150 };
    for (const tool of ["select", "hand"]) {
      await frame.locator(`[data-tool="${tool}"]`).click();
      await mouse.move(blank.x, blank.y);
      await mouse.down();
      try {
        await mouse.move(area.right - 1, blank.y, { steps: 8 });
        const at = await scrollLeft(frame);
        expect(await settled(frame), tool).toBe(true);
        expect(await scrollLeft(frame), tool).toBe(at);
      } finally { await mouse.up(); }
      expect(await frame.locator(".text-rect").count(), tool).toBe(0);
    }
  });

  test("Esc during a Select edge pan clears the range and stops the board", async () => {
    const frame = await openEdge(edgeText);
    const start = await scrollLeft(frame);
    const { mouse } = await selectToEdge(frame);
    try {
      await expect.poll(() => scrollLeft(frame)).toBeGreaterThan(start + 40);
      await frame.page().keyboard.press("Escape");
      await frame.locator(".text-rect").first().waitFor({ state: "detached" });
      await expect.poll(() => settled(frame)).toBe(true);
    } finally { await mouse.up(); }
    expect(await copiedText(frame)).toBe("");
  });

  // Many lines, taller than the board, in a document wider than the canvas so it can be scrolled sideways.
  const edgeLines = `<style>html{overflow:hidden}</style><section data-doan-frame="f" style="width:1000px;padding:12px;font:32px/40px sans-serif;white-space:nowrap">${
    Array.from({ length: 30 }, (_, i) => `<div>L${i + 1} ${edgeWords}</div>`).join("")}</section>`;
  // The range's rects in the test page's coordinates.
  const rangeRects = async (frame: Frame) => Promise.all((await frame.locator(".text-rect").all()).map(async rect => {
    const box = (await rect.boundingBox())!;
    return { x: box.x, y: box.y, right: box.x + box.width, bottom: box.y + box.height };
  }));

  // Scrolls the canvas document sideways once the press is down: Playwright's hover before it would scroll the pressed
  // line back into view.
  const scrollSideways = async (frame: Frame, left: number) => {
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    await canvasFrame.evaluate(left => new Promise<void>(resolve => {
      document.scrollingElement!.scrollLeft = left;
      requestAnimationFrame(() => resolve());
    }), left);
    return () => canvasFrame.evaluate(() => scrollX);
  };

  // The range never takes text the board does not show, however fast the release follows the move: the page tells the
  // canvas the board's box in the canvas's own viewport (which the canvas's scroll offsets from its document), and the
  // canvas cuts every point to it. A release over the header does not reach the canvas under CDP input, so a smaller box
  // stands in for the board's edge.
  test("the canvas cuts a text drag's points to the box the page gives, in a canvas document scrolled sideways", async () => {
    const frame = await openEdge(edgeLines, 320);
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    type Box = { epoch: number; x: number; y: number; width: number; height: number };
    await canvasFrame.evaluate(() => {
      addEventListener("message", event => { if (event.data?.type === "inspect-area") (window as Window & { area?: unknown }).area = event.data; });
    });
    await frame.locator("#board").evaluate(el => new Promise<void>(resolve => {
      el.scrollTop = 300;
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const area = await boardArea(frame);
    const told = () => canvasFrame.evaluate(() => (window as Window & { area?: unknown }).area as Box | undefined);
    // At 100%, the board's box with its last px included (the app's text-area).
    await expect.poll(async () => {
      const box = await told();
      return box && [box.x, box.y, box.width, box.height].map(value => Math.round(value));
    }).toEqual([area.left - iframe.x, area.top - iframe.y, area.right - area.left - 1, area.bottom - area.top - 1].map(value => Math.round(value)));
    const { epoch, ...board } = (await told())!;
    const cut = { ...board, y: board.y + 200, height: board.height - 200 };
    await frame.evaluate(message => {
      document.querySelector<HTMLIFrameElement>("#canvas")!.contentWindow!.postMessage(message, "*");
    }, { type: "inspect-area", epoch, ...cut });
    await expect.poll(async () => (await told())?.y).toBe(cut.y);
    const line = frame.frameLocator("#canvas").locator("section > div").nth(12);
    const box = (await line.boundingBox())!;
    expect(box.y).toBeGreaterThan(iframe.y + cut.y + 40);
    const x = iframe.x + 150;
    const mouse = frame.page().mouse;
    await pointAt(line, { x: x - box.x, y: box.height / 2 });
    await mouse.down();
    try {
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      const sideways = await scrollSideways(frame, 60);
      await mouse.move(x, area.top + 40, { steps: 8 });
      expect(await sideways()).toBe(60);
    } finally { await mouse.up(); }
    await expect.poll(() => copiedText(frame)).not.toBe("");
    const top = (await rangeRects(frame)).reduce((a, b) => (b.y < a.y ? b : a));
    expect(top.bottom).toBeGreaterThan(iframe.y + cut.y);
    expect(top.y).toBeLessThanOrEqual(iframe.y + cut.y);
    expect(Math.abs(top.x - x)).toBeLessThan(16);
  });

  // The canvas's wheel point (a viewport point) goes back as the range's end once the board moved.
  test("a wheel during a Select drag in a canvas document scrolled sideways ends the range under the pointer", async () => {
    const frame = await openEdge(edgeLines, 320);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const line = frame.frameLocator("#canvas").locator("section > div").nth(4);
    const box = (await line.boundingBox())!;
    const x = iframe.x + 150;
    const mouse = frame.page().mouse;
    await pointAt(line, { x: x - box.x, y: box.height / 2 });
    await mouse.down();
    try {
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      const sideways = await scrollSideways(frame, 60);
      await mouse.move(x, box.y + 60, { steps: 6 });
      await frame.locator(".text-rect").first().waitFor();
      const top = await frame.locator("#board").evaluate(el => el.scrollTop);
      await mouse.wheel(0, 120);
      expect(await sideways()).toBe(60);
      await expect.poll(() => frame.locator("#board").evaluate(el => el.scrollTop)).toBeGreaterThan(top + 60);
      await expect.poll(async () => {
        const last = (await rangeRects(frame)).reduce((a, b) => (b.y > a.y ? b : a));
        return last.y <= box.y + 60 && last.bottom > box.y + 60 && Math.abs(last.right - x) < 16;
      }).toBe(true);
    } finally { await mouse.up(); }
  });

  // Taller than the board. At 700 px wide it is narrower than the board, so the board has no horizontal scrollbar and the
  // bottom edge's last row lies over the canvas: CDP input reaches the captured canvas there.
  const edgeTall = `<section data-doan-frame="f" style="padding:12px;font:32px/40px sans-serif;white-space:nowrap">${
    Array.from({ length: 60 }, (_, i) => `<div>L${i + 1} ${edgeWords}</div>`).join("")}</section>`;
  // A canvas narrower than the board, many lines long.
  const edgeNarrow = `<section data-doan-frame="f" style="padding:12px;font:32px/40px sans-serif;white-space:nowrap">${
    Array.from({ length: 80 }, (_, i) => `<div>L${i + 1} w01</div>`).join("")}</section>`;
  const scrollTop = (frame: Frame) => frame.locator("#board").evaluate(el => el.scrollTop);
  const lastRect = async (frame: Frame) => (await rangeRects(frame)).reduce((a, b) => (b.y > a.y || (b.y === a.y && b.right > a.right) ? b : a));
  // A Select text drag from the second line, `dx` px into it, to (x, y) in the test page.
  const selectFrom = async (frame: Frame, dx: number, to: { x: number; y: number }) => {
    const line = frame.frameLocator("#canvas").locator("section > div").nth(1);
    const box = (await line.boundingBox())!;
    const mouse = frame.page().mouse;
    await pointAt(line, { x: dx, y: box.height / 2 });
    await mouse.down();
    await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
    await mouse.move(to.x, to.y, { steps: 8 });
    await frame.locator(".text-rect").first().waitFor();
    return mouse;
  };

  // The pointer report is placed by where the pointer was on the screen, not where the moving board has put the canvas
  // by the time the page reads it.
  test("a Select edge pan keeps going after a move along the same edge", async () => {
    const frame = await openEdge(edgeTall, 700);
    type Report = { type: string; epoch: number; seq: number; x: number; y: number; sx?: number; sy?: number };
    type Seen = Window & { report?: Report; seq?: number };
    await frame.evaluate(() => {
      const canvas = document.getElementById("canvas") as HTMLIFrameElement;
      addEventListener("message", event => {
        if (event.source !== canvas.contentWindow || !Number.isSafeInteger(event.data?.seq)) return;
        (window as Seen).seq = event.data.seq;
        if (event.data.type === "inspect-pointer") (window as Seen).report = event.data;
      });
    });
    const area = await boardArea(frame);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const x = iframe.x + 60;
    const mouse = await selectFrom(frame, 60, { x, y: area.bottom - 1 });
    try {
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(40);
      for (const dx of [120, 0, 120]) {
        await mouse.move(x + dx, area.bottom - 1, { steps: 6 });
        const after = await scrollTop(frame);
        await expect.poll(() => scrollTop(frame)).toBeGreaterThan(after + 60);
      }
      // The same report read three 10 px steps late: its canvas point is where the edge was before the board moved on.
      // Its sequence number is far ahead, so the canvas's own reports (Chromium moves the pointer again after a scroll)
      // cannot correct it.
      const { report, seq } = await frame.evaluate(() => ({ report: (window as Seen).report!, seq: (window as Seen).seq! }));
      const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
      await canvasFrame.evaluate(message => { parent.postMessage(message, "*"); }, { ...report, seq: seq + 1e6, y: report.y - 30 });
      const after = await scrollTop(frame);
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(after + 60);
      // A late report whose screen point left the edge (its canvas point still on it) stops the pan: the page took it,
      // and placed it by the screen.
      await canvasFrame.evaluate(message => { parent.postMessage(message, "*"); }, { ...report, seq: seq + 1e6 + 1, sy: (report.sy ?? 0) - 40 });
      await expect.poll(() => settled(frame)).toBe(true);
    } finally { await mouse.up(); }
  });

  // The first pan step moves the board before its scroll event: a report arriving in between is a moving board's.
  test("a Select drag that reaches the bottom edge and moves along it at once keeps panning", async () => {
    const frame = await openEdge(edgeTall, 700);
    const area = await boardArea(frame);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const x = iframe.x + 60;
    const mouse = await selectFrom(frame, 60, { x, y: area.bottom - 1 });
    try {
      await mouse.move(x + 70, area.bottom - 1, { steps: 7 });
      const after = await scrollTop(frame);
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(after + 100);
    } finally { await mouse.up(); }
  });

  // The same, with the board's scroll events held back so every report arrives before them, and a report placed by the
  // canvas a step late.
  test("a late Select report while the board's scroll events have not come keeps the pan going", async () => {
    const frame = await openEdge(edgeTall, 700);
    type Report = { type: string; epoch: number; seq: number; x: number; y: number; sx: number; sy: number; id: number };
    type Seen = Window & { report?: Report; seq?: number };
    await frame.evaluate(() => {
      const canvas = document.getElementById("canvas") as HTMLIFrameElement;
      addEventListener("message", event => {
        if (event.source !== canvas.contentWindow || !Number.isSafeInteger(event.data?.seq)) return;
        (window as Seen).seq = event.data.seq;
        if (event.data.type === "inspect-pointer") (window as Seen).report = event.data;
      });
      // A scroll event passes the window's capture phase on its way to the board.
      addEventListener("scroll", event => { if (event.target === document.getElementById("board")) event.stopImmediatePropagation(); }, true);
    });
    const area = await boardArea(frame);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const mouse = await selectFrom(frame, 60, { x: iframe.x + 60, y: area.bottom - 1 });
    try {
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(30);
      const { report, seq } = await frame.evaluate(() => ({ report: (window as Seen).report!, seq: (window as Seen).seq! }));
      const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
      await canvasFrame.evaluate(message => { parent.postMessage(message, "*"); }, { ...report, seq: seq + 1e6, y: report.y - 30 });
      const after = await scrollTop(frame);
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(after + 60);
    } finally { await mouse.up(); }
  });

  // At a browser page zoom one screen px is not one page px. The harness cannot zoom the page, so the canvas's reports
  // for a 150 % page stand in: their screen point moves 1.5 times their page point. A report from a still board is placed
  // by its canvas point; while the board moves, by the screen distance from the last still report, in page px.
  test("at a 150 % page zoom a Select drag pans only at the edge and follows the pointer along it in page px", async () => {
    const frame = await openEdge(edgeTall, 700);
    type Report = { type: string; epoch: number; seq: number; x: number; y: number; sx: number; sy: number; id: number };
    type Seen = Window & { report?: Report; seq?: number };
    await frame.evaluate(() => {
      const canvas = document.getElementById("canvas") as HTMLIFrameElement;
      addEventListener("message", event => {
        if (event.source !== canvas.contentWindow || !Number.isSafeInteger(event.data?.seq)) return;
        (window as Seen).seq = event.data.seq;
        if (event.data.type === "inspect-pointer") (window as Seen).report = event.data;
      });
    });
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    type Edges = Window & { edge?: { x: number; y: number } };
    await canvasFrame.evaluate(() => { addEventListener("message", event => { if (event.data?.type === "inspect-edge") (window as Edges).edge = event.data; }); });
    const area = await boardArea(frame);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const mouse = await selectFrom(frame, 60, { x: iframe.x + 60, y: area.bottom - 120 });
    try {
      const { report, seq } = await frame.evaluate(() => ({ report: (window as Seen).report!, seq: (window as Seen).seq! }));
      // Each report's sequence number is far ahead, so the canvas's own reports cannot follow it.
      const send = (n: number, fields: Partial<Report>) => canvasFrame.evaluate(message => { parent.postMessage(message, "*"); }, { ...report, ...fields, seq: seq + 1e6 + n });
      // The board has stood still longer than a report can be late.
      await frame.waitForTimeout(150);
      const start = await scrollTop(frame);
      // 116 page px down in 4 px moves, too short each to tell the ratio, to 3 px inside the edge: 174 screen px.
      for (let n = 1; n <= 29; n++) await send(n, { y: report.y + 4 * n, sy: report.sy + 6 * n });
      await frame.waitForTimeout(150);
      expect(await settled(frame)).toBe(true);
      expect(await scrollTop(frame)).toBe(start);
      // The edge's last px, 3 page px further.
      await send(30, { y: report.y + 119, sy: report.sy + 178.5 });
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(start + 40);
      // Along the edge while the board moves: 60 screen px is 40 page px; the canvas point is stale.
      await send(31, { sx: report.sx + 60, sy: report.sy + 178.5 });
      await expect.poll(async () => Math.round((await canvasFrame.evaluate(() => (window as Edges).edge))?.x ?? 0)).toBe(Math.round(report.x + 40));
    } finally { await mouse.up(); }
  });

  // Beside a narrow canvas the board shows no text: the end is the nearest point the canvas shows.
  test("a Hand edge pan beside a canvas narrower than the board extends the range to the last row it shows", async () => {
    const frame = await openEdge(edgeNarrow, 320);
    await frame.locator('[data-tool="hand"]').click();
    const board = frame.locator("#board");
    const line = frame.frameLocator("#canvas").locator("section > div").first();
    const box = (await line.boundingBox())!;
    const area = await boardArea(frame);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 4, box.y + 20);
    await expect.poll(() => board.getAttribute("data-text")).toBe("");
    await mouse.down();
    try {
      await mouse.move(iframe.x + iframe.width + 100, area.bottom - 1, { steps: 8 });
      await expect.poll(() => scrollTop(frame), { timeout: 5_000 }).toBeGreaterThan(400);
    } finally { await mouse.up(); }
    await expect.poll(() => copiedText(frame)).not.toBe("");
    expect((await lastRect(frame)).bottom).toBeGreaterThan(area.bottom - 80);
  });

  // Chromium sends a pointermove with the primary button up while another stays held; there is no pointerup yet.
  test("releasing the primary button while another is held ends a Hand edge drag and keeps the range", async () => {
    const frame = await openEdge(edgeTall, 1000);
    await frame.locator('[data-tool="hand"]').click();
    const board = frame.locator("#board");
    const line = frame.frameLocator("#canvas").locator("section > div").nth(1);
    const box = (await line.boundingBox())!;
    const area = await boardArea(frame);
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 4, box.y + 20);
    await expect.poll(() => board.getAttribute("data-text")).toBe("");
    await mouse.down();
    try {
      await mouse.move(box.x + 60, area.bottom - 1, { steps: 8 });
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(40);
      await mouse.down({ button: "right" });
      await mouse.up();
      await expect.poll(() => copiedText(frame)).toMatch(/^1 w01|^L2/);
      await expect.poll(() => settled(frame)).toBe(true);
    } finally {
      await mouse.up({ button: "right" });
    }
    expect(await frame.locator(".text-rect").count()).toBeGreaterThan(0);
  });

  test("the page hearing the primary button up ends a Select drag and keeps the range", async () => {
    const frame = await openEdge(edgeTall, 1000);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    type Seen = Window & { pointer?: number };
    await frame.evaluate(() => {
      const canvas = document.getElementById("canvas") as HTMLIFrameElement;
      addEventListener("message", event => { if (event.source === canvas.contentWindow && event.data?.type === "inspect-pointer") (window as Seen).pointer = event.data.id; });
    });
    const mouse = await selectFrom(frame, 60, { x: iframe.x + 300, y: iframe.y + 200 });
    try {
      expect(await copiedText(frame)).toBe("");
      const id = (await frame.evaluate(() => (window as Seen).pointer))!;
      expect(Number.isSafeInteger(id)).toBe(true);
      // Another pointer (a pen hovering) with no button down is not this drag's release.
      await frame.evaluate(id => { window.dispatchEvent(new PointerEvent("pointermove", { pointerId: id + 1, buttons: 0, bubbles: true })); }, id);
      await frame.evaluate(id => { window.dispatchEvent(new PointerEvent("pointerup", { pointerId: id + 1, buttons: 0, bubbles: true })); }, id);
      await frame.waitForTimeout(100);
      expect(await copiedText(frame)).toBe("");
      await frame.evaluate(id => { window.dispatchEvent(new PointerEvent("pointermove", { pointerId: id, buttons: 0, bubbles: true })); }, id);
      await expect.poll(() => copiedText(frame)).toMatch(/w0/);
    } finally { await mouse.up(); }
  });

  test("another pointer's move with no button down leaves a Hand edge drag going", async () => {
    const frame = await openEdge(edgeTall, 1000);
    await frame.locator('[data-tool="hand"]').click();
    const board = frame.locator("#board");
    const line = frame.frameLocator("#canvas").locator("section > div").nth(1);
    const box = (await line.boundingBox())!;
    const area = await boardArea(frame);
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 4, box.y + 20);
    await expect.poll(() => board.getAttribute("data-text")).toBe("");
    await mouse.down();
    try {
      await mouse.move(box.x + 60, area.bottom - 1, { steps: 8 });
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(40);
      await board.evaluate(el => { el.dispatchEvent(new PointerEvent("pointermove", { pointerId: 99, buttons: 0, bubbles: true })); });
      const after = await scrollTop(frame);
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(after + 60);
    } finally { await mouse.up(); }
  });

  // The end goes to the canvas after the box of the board position the wheel applied, so it is not cut to the old one.
  test("a wheel pan during a Select drag larger than the gap to the edge ends the range under the pointer", async () => {
    const frame = await openEdge(edgeTall, 1000);
    const area = await boardArea(frame);
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const at = { x: iframe.x + 200, y: area.bottom - 30 };
    const mouse = await selectFrom(frame, 60, at);
    try {
      const top = await scrollTop(frame);
      await mouse.wheel(0, 240);
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(top + 200);
      await expect.poll(async () => {
        const last = await lastRect(frame);
        return last.y <= at.y && last.bottom > at.y;
      }).toBe(true);
    } finally { await mouse.up(); }
  });

  // The point the canvas reads for the wheel's end is checked itself: Chromium's own move after the zoom would extend the
  // range to the pointer again and hide a wrong end.
  test("a zoom during a Select drag in a canvas document scrolled sideways ends the range under the pointer", async () => {
    const frame = await openEdge(edgeLines, 320);
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    type Ends = Window & { lastCaret?: { x: number; y: number }; wheelEnd?: { x: number; y: number } };
    await canvasFrame.evaluate(() => {
      const view = window as Ends;
      const read = document.caretPositionFromPoint.bind(document);
      document.caretPositionFromPoint = ((x: number, y: number) => { view.lastCaret = { x, y }; return read(x, y); }) as typeof document.caretPositionFromPoint;
      // After the canvas's own handler, which extends the range synchronously.
      addEventListener("message", event => { if (event.data?.type === "inspect-extend" && view.lastCaret) view.wheelEnd = view.lastCaret; });
    });
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const at = { x: iframe.x + 180, y: iframe.y + 220 };
    const line = frame.frameLocator("#canvas").locator("section > div").nth(1);
    const box = (await line.boundingBox())!;
    const mouse = frame.page().mouse;
    await pointAt(line, { x: 40, y: box.height / 2 });
    await mouse.down();
    const stage = frame.locator("#stage");
    try {
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      const sideways = await scrollSideways(frame, 180);
      await mouse.move(at.x, at.y, { steps: 8 });
      await frame.locator(".text-rect").first().waitFor();
      expect(await sideways()).toBe(180);
      await frame.page().keyboard.down("Control");
      await mouse.wheel(0, -60);
      await frame.page().keyboard.up("Control");
      await expect.poll(() => stage.evaluate(el => el.style.transform)).toBe("scale(1.25)");
      await expect.poll(() => canvasFrame.evaluate(() => (window as Ends).wheelEnd)).toBeDefined();
      const zoomed = (await frame.locator("#canvas").boundingBox())!;
      const end = (await canvasFrame.evaluate(() => (window as Ends).wheelEnd))!;
      expect(Math.abs(end.x - (at.x - zoomed.x) / 1.25)).toBeLessThan(1);
      expect(Math.abs(end.y - (at.y - zoomed.y) / 1.25)).toBeLessThan(1);
    } finally { await mouse.up(); }
  });

  // The shell anchors the zoom at the wheel's point as a board point, which is the canvas's viewport point: a document
  // point anchored it the canvas's scroll × the zoom change off the pointer. The canvas is wider than the board, so the
  // stage is not centred.
  test("a ⌘-wheel zoom in a canvas document scrolled sideways keeps the point under the pointer", async () => {
    const frame = await openEdge(`<style>html{overflow:hidden}</style><section data-doan-frame="f" style="width:2400px;height:600px"></section>`, 900);
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    const sideways = await scrollSideways(frame, 180);
    const before = (await frame.locator("#canvas").boundingBox())!;
    const at = { x: before.x + 300, y: before.y + 220 };
    const mouse = frame.page().mouse;
    await mouse.move(at.x, at.y, { steps: 4 });
    await frame.page().keyboard.down("Control");
    await mouse.wheel(0, -60);
    await frame.page().keyboard.up("Control");
    const stage = frame.locator("#stage");
    await expect.poll(() => stage.evaluate(el => el.style.transform)).toBe("scale(1.25)");
    expect(await sideways()).toBe(180);
    expect(await canvasFrame.evaluate(() => scrollX)).toBe(180);
    const after = (await frame.locator("#canvas").boundingBox())!;
    expect(Math.abs((at.x - after.x) / 1.25 - (at.x - before.x))).toBeLessThan(1);
    expect(Math.abs((at.y - after.y) / 1.25 - (at.y - before.y))).toBeLessThan(1);
  });

  // A wheel pan during the drag combines with the edge pan: the end follows the board the wheel moved.
  test("a wheel pan during a Hand text drag ends the range under the pointer", async () => {
    const frame = await openEdge(edgeTall, 1000);
    await frame.locator('[data-tool="hand"]').click();
    const board = frame.locator("#board");
    const line = frame.frameLocator("#canvas").locator("section > div").nth(1);
    const box = (await line.boundingBox())!;
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const at = { x: iframe.x + 200, y: iframe.y + 260 };
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 4, box.y + 20);
    await expect.poll(() => board.getAttribute("data-text")).toBe("");
    await mouse.down();
    try {
      await mouse.move(at.x, at.y, { steps: 8 });
      await frame.locator(".text-rect").first().waitFor();
      const top = await scrollTop(frame);
      await mouse.wheel(0, 200);
      await expect.poll(() => scrollTop(frame)).toBeGreaterThan(top + 150);
      await expect.poll(async () => {
        const last = await lastRect(frame);
        return last.y <= at.y && last.bottom > at.y;
      }).toBe(true);
    } finally { await mouse.up(); }
  });

  // The scroll an end was last sent at belongs to its press: a second drag wheeled to the same scroll still moves its end.
  test("a second Hand drag wheeled to the scroll the first one reached ends its range under the pointer", async () => {
    const frame = await openEdge(edgeTall, 1000);
    await frame.locator('[data-tool="hand"]').click();
    const board = frame.locator("#board");
    const line = frame.frameLocator("#canvas").locator("section > div").nth(1);
    const box = (await line.boundingBox())!;
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const at = { x: iframe.x + 200, y: iframe.y + 260 };
    const mouse = frame.page().mouse;
    for (const round of [1, 2]) {
      await board.evaluate(el => new Promise<void>(resolve => { el.scrollTop = 0; requestAnimationFrame(() => requestAnimationFrame(() => resolve())); }));
      await mouse.move(box.x + 4, box.y + 20);
      await expect.poll(() => board.getAttribute("data-text")).toBe("");
      await mouse.down();
      try {
        await mouse.move(at.x, at.y, { steps: 8 });
        await frame.locator(".text-rect").first().waitFor();
        await mouse.wheel(0, 200);
        await expect.poll(() => scrollTop(frame)).toBe(200);
        await expect.poll(async () => {
          const last = await lastRect(frame);
          return last.y <= at.y && last.bottom > at.y;
        }, { message: "round " + round }).toBe(true);
      } finally { await mouse.up(); }
    }
  });

  // An area that misses the canvas's viewport altogether (the board panned it off) leaves the range's end where it was.
  test("a text drag point while the visible box misses the canvas altogether keeps the range's end", async () => {
    const frame = await openEdge(edgeTall, 700);
    type Seen = Window & { epoch?: number };
    await frame.evaluate(() => {
      const canvas = document.getElementById("canvas") as HTMLIFrameElement;
      addEventListener("message", event => { if (event.source === canvas.contentWindow && Number.isSafeInteger(event.data?.epoch)) (window as Seen).epoch = event.data.epoch; });
    });
    const iframe = (await frame.locator("#canvas").boundingBox())!;
    const mouse = await selectFrom(frame, 60, { x: iframe.x + 300, y: iframe.y + 200 });
    try {
      const before = await lastRect(frame);
      const epoch = (await frame.evaluate(() => (window as Seen).epoch))!;
      // Left of the canvas's viewport: cut to it, the end would be the caret at its left edge.
      await frame.evaluate(message => {
        document.querySelector<HTMLIFrameElement>("#canvas")!.contentWindow!.postMessage(message, "*");
      }, { type: "inspect-area", epoch, x: -1100, y: 0, width: 799, height: 400 });
      await mouse.move(iframe.x + 500, iframe.y + 300, { steps: 4 });
      // Answered after anything the moves made the canvas post.
      await frame.evaluate(epoch => new Promise<void>(resolve => {
        addEventListener("message", function hit(event) { if (event.data?.type === "inspect-hand-hit") { removeEventListener("message", hit); resolve(); } });
        document.querySelector<HTMLIFrameElement>("#canvas")!.contentWindow!.postMessage({ type: "inspect-hand-at", epoch, x: 0, y: 0, probe: 97 }, "*");
      }), epoch);
      expect(await lastRect(frame)).toEqual(before);
    } finally { await mouse.up(); }
  });

  // The page losing focus while the canvas keeps its own (as ⌘Tab can leave it): the page ends the press it has not
  // heard of yet.
  test("the page losing focus ends a press before its first range, and the drag never starts", async () => {
    const frame = await openEdge(edgeText);
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const mouse = frame.page().mouse;
    await pointAt(span, { x: 2, y: box.height / 2 });
    await mouse.down();
    try {
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      await frame.evaluate(() => {
        document.hasFocus = () => false;
        window.dispatchEvent(new Event("blur"));
      });
      await mouse.move(box.x + 300, box.y + box.height / 2, { steps: 6 });
      await canvasFrame.evaluate(() => new Promise<void>(resolve => {
        let left = 6;
        const tick = () => { if (--left > 0) requestAnimationFrame(tick); else resolve(); };
        requestAnimationFrame(tick);
      }));
      expect(await frame.locator(".text-rect").count()).toBe(0);
    } finally {
      await frame.evaluate(() => { delete (document as { hasFocus?: unknown }).hasFocus; });
      await mouse.up();
    }
  });

  // A release the page sends for one press must not end a later one, which may already be held when it arrives.
  test("a release names its press: one for an earlier press leaves the current drag going", async () => {
    const frame = await openEdge(edgeText);
    await frame.evaluate(() => {
      const view = window as Window & { probe?: { press: unknown; epoch: unknown; drags: number } };
      view.probe = { press: null, epoch: null, drags: 0 };
      addEventListener("message", event => {
        if (event.data?.type !== "inspect-text" || event.data.dragging !== true) return;
        view.probe = { press: event.data.press, epoch: event.data.epoch, drags: view.probe!.drags + 1 };
      });
    });
    const probe = () => frame.evaluate(() => (window as Window & { probe?: { press: number; epoch: number; drags: number } }).probe!);
    const release = (press: number, epoch: number) => frame.evaluate(([press, epoch]) => {
      document.querySelector<HTMLIFrameElement>("#canvas")!.contentWindow!.postMessage({ type: "inspect-release", epoch, press }, "*");
    }, [press, epoch] as const);
    const canvasFrame = (await (await frame.locator("#canvas").elementHandle())!.contentFrame())!;
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const mouse = frame.page().mouse;
    const y = box.y + box.height / 2;
    const drag = async (to: number) => {
      await pointAt(span, { x: 2, y: box.height / 2 });
      await mouse.down();
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      await mouse.move(box.x + to, y, { steps: 6 });
      await frame.locator(".text-rect").first().waitFor();
    };
    await drag(200);
    await mouse.up();
    await expect.poll(() => copiedText(frame)).not.toBe("");
    const earlier = await probe();
    expect(Number.isSafeInteger(earlier.press)).toBe(true);
    await drag(150);
    try {
      await expect.poll(async () => (await probe()).press).not.toBe(earlier.press);
      const current = await probe();
      await release(earlier.press, current.epoch);
      await mouse.move(box.x + 300, y, { steps: 4 });
      await expect.poll(async () => (await probe()).drags).toBeGreaterThan(current.drags);
      expect(await copiedText(frame)).toBe("");
      // An edge point names its press too: one for another press moves nothing, the current one's moves the end.
      const iframe = (await frame.locator("#canvas").boundingBox())!;
      const edge = (press: number, x: number) => frame.evaluate(([press, epoch, x, y]) => {
        const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!.contentWindow!;
        canvas.postMessage({ type: "inspect-edge", epoch, press, x, y }, "*");
        // Answered after anything the edge point made the canvas post.
        canvas.postMessage({ type: "inspect-hand-at", epoch, x, y, probe: 99 }, "*");
      }, [press, current.epoch, x, y - iframe.y] as const);
      const answered = () => frame.evaluate(() => new Promise<void>(resolve => {
        addEventListener("message", function hit(event) { if (event.data?.type === "inspect-hand-hit") { removeEventListener("message", hit); resolve(); } });
      }));
      const moved = (await probe()).drags;
      let answer = answered();
      await edge(earlier.press, box.x + 500 - iframe.x);
      await answer;
      expect((await probe()).drags).toBe(moved);
      answer = answered();
      await edge(current.press, box.x + 500 - iframe.x);
      await answer;
      expect((await probe()).drags).toBe(moved + 1);
      await release(current.press, current.epoch);
      // The drag ends with the button still held, and the range stays.
      await expect.poll(() => copiedText(frame)).toMatch(/^w01/);
      expect(await frame.locator(".text-rect").count()).toBeGreaterThan(0);
      // A dragging range of the press the page ended, arriving late, is not taken: the end gave the board focus, and a
      // dragging range counts only from a focused canvas, which only the next real press brings back (drag 2 above).
      const late = (press: number) => canvasFrame.evaluate(([press, epoch, seq]) => {
        parent.postMessage({ type: "inspect-text", epoch, seq, press, dragging: true, rects: [{ x: 0, y: 0, width: 80, height: 20 }], text: "" }, "*");
      }, [press, current.epoch, 1e9 + press] as const);
      await late(current.press);
      await canvasFrame.evaluate(epoch => { parent.postMessage({ type: "inspect-marks", epoch, seq: 2e9, selected: { x: 0, y: 0, width: 40, height: 40 }, hover: null, alt: false }, "*"); }, current.epoch);
      await frame.locator("#selected-mark").waitFor();
      expect(await copiedText(frame)).toMatch(/^w01/);
    } finally { await mouse.up(); }
  });

  // ⌘Tab, as the app's Select drag: the canvas keeps its capture, so the page ends the drag and the range stays.
  test("the page losing focus during a Select edge pan ends the drag, keeps the range and stops the board", async () => {
    const frame = await openEdge(edgeText);
    const start = await scrollLeft(frame);
    const { mouse } = await selectToEdge(frame);
    try {
      await expect.poll(() => scrollLeft(frame)).toBeGreaterThan(start + 40);
      expect(await copiedText(frame)).toBe("");
      await frame.evaluate(() => { document.hasFocus = () => false; });
      // The page holds the range's text only once the canvas reports the drag's end.
      await expect.poll(() => copiedText(frame)).toMatch(/w\d/);
      await expect.poll(() => settled(frame)).toBe(true);
      expect(await frame.locator(".text-rect").count()).toBeGreaterThan(0);
    } finally {
      await frame.evaluate(() => { delete (document as { hasFocus?: unknown }).hasFocus; });
      await mouse.up();
    }
  });

  test("switching to Hand while the inspector yields clears the retained frame", async () => {
    const frame = await openCanvas(compactCart, 320);
    await showInspector(frame);
    await clickCanvas(frame.frameLocator("#canvas").locator("section"));
    await frame.locator("#selected-mark").waitFor();
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "655px"; });
    await frame.locator("#inspector").waitFor({ state: "hidden" });
    await frame.locator('[data-tool="hand"]').click();
    await frame.locator('[data-tool="select"]').click();
    await frame.evaluate(() => new Promise<void>(resolve => {
      const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
      function inspected(event: MessageEvent) {
        if (event.source !== canvas.contentWindow || event.data?.type !== "inspection") return;
        window.removeEventListener("message", inspected);
        resolve();
      }
      window.addEventListener("message", inspected);
      (window.frameElement as HTMLElement).style.width = "800px";
    }));
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
  });

  test("Hide inspector shows its tooltip on hover and keyboard focus", async () => {
    const frame = await openCanvas(compactCart, 320);
    // Enter can reach the button before the inspector's ResizeObserver has enabled it for the wider host.
    const show = frame.locator('#inspector-show[aria-disabled="false"]');
    const hide = frame.getByRole("button", { name: "Hide inspector", exact: true });
    const tip = frame.getByRole("tooltip").filter({ hasText: "Hide inspector" });
    await show.press("Enter");
    expect(await hide.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await tip.isVisible()).toBe(true);
    await frame.page().keyboard.press("Escape");
    expect(await tip.isVisible()).toBe(false);
    expect(await hide.getAttribute("aria-describedby")).toBeNull();
    expect(await hide.evaluate(el => document.activeElement === el)).toBe(true);
    await hide.press("Enter");
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("inspector-show");
    await showInspector(frame);
    await frame.locator("#board").focus();
    expect(await tip.isVisible()).toBe(false);
    await hide.dispatchEvent("pointerenter");
    await tip.waitFor({ timeout: 3000 });
    expect(await hide.getAttribute("aria-describedby")).toBe(await tip.getAttribute("id"));
  });

  test("Escape cancels a pending Hide inspector tooltip and steps a selection with a visible tooltip", async () => {
    const frame = await openCanvas(compactCart, 320);
    await showInspector(frame);
    const hide = frame.getByRole("button", { name: "Hide inspector", exact: true });
    const tip = frame.getByRole("tooltip").filter({ hasText: "Hide inspector" });
    const board = frame.locator("#board");
    await board.focus();
    // Opening the inspector can leave the pointer over Hide. Start outside for one fresh hover.
    await board.hover({ position: { x: 12, y: 12 } });
    await hide.hover();
    await frame.page().keyboard.press("Escape");
    await frame.evaluate(delay => new Promise(resolve => setTimeout(resolve, delay)), v.TIP_DELAY_MS + 50);
    expect(await tip.isVisible()).toBe(false);
    expect(await hide.getAttribute("aria-describedby")).toBeNull();

    await clickCanvas(frame.frameLocator("#canvas").locator("section"));
    await frame.getByRole("button", { name: "Cart, frame. Elements in this frame" }).press("Tab");
    expect(await tip.isVisible()).toBe(true);
    await frame.page().keyboard.press("Escape");
    await frame.locator("#inspect-empty").waitFor();
    expect(await tip.isVisible()).toBe(false);
    expect(await hide.getAttribute("aria-describedby")).toBeNull();
  });

  // Holds the shell's commands in delivery order at the sandbox boundary; releasing the queue can split a physical
  // down/up gesture. `folded`: the folded viewer's first click, whose select mode arrives with the canvas's load.
  const openingGesture = async (reopen = false, folded = false) => {
    const frame = await openCanvas('<section data-doan-frame="cart" data-doan-title="Cart"><button style="width:100%;height:180px" onpointerdown="this.dataset.pressed=1" onclick="this.textContent=\'Activated\'">Buy</button></section>', 320, undefined, () => {
      const held: MessageEvent[] = [];
      const hold = (event: MessageEvent) => {
        if (!document.documentElement.dataset.pass && event.source === parent && event.data?.type?.startsWith("inspect-")) {
          event.stopImmediatePropagation();
          const { data, origin, source } = event;
          held.push(new MessageEvent("message", { data, origin, source }));
          if (data.type === "inspect-mode") document.documentElement.dataset.heldMode = String(data.epoch);
          if (data.type === "inspect-mode" && data.styles) document.documentElement.dataset.heldStyles = String(data.epoch);
        }
      };
      window.addEventListener("message", hold, true);
      document.addEventListener("deliver", () => {
        window.removeEventListener("message", hold, true);
        for (const event of held) window.dispatchEvent(event);
      }, { once: true });
    });
    const canvas = frame.childFrames()[0]!;
    if (reopen) {
      await canvas.evaluate(() => { document.documentElement.dataset.pass = "true"; });
      await showInspector(frame);
      const target = canvas.getByRole("button");
      const { width, height } = (await target.boundingBox())!;
      await pointAt(target, { x: width / 2, y: height / 2 });
      await target.click();
      await frame.getByRole("button", { name: "Cart, frame. Elements in this frame", exact: true }).waitFor();
      await canvas.evaluate(() => { delete document.documentElement.dataset.pass; });
      await frame.getByRole("button", { name: "Hide inspector" }).press("Enter");
    }
    if (folded) await canvas.locator("html[data-held-mode]").waitFor({ state: "attached", timeout: 3000 });
    else {
      await frame.locator("#inspector-show").click();
      await canvas.locator("html[data-held-styles]").waitFor({ state: "attached", timeout: 3000 });
    }
    await frame.waitForFunction(inset => {
      const board = document.getElementById("board")!;
      const stage = document.getElementById("stage")!;
      return parseFloat(stage.style.left) === Math.max(inset, (board.clientWidth - 320) / 2);
    }, FIT_INSET.left);
    const button = canvas.getByRole("button");
    const box = (await button.boundingBox())!;
    const mouse = frame.page().mouse;
    await pointAt(button, { x: box.width / 2, y: box.height / 2 });
    const deliver = () => canvas.evaluate(() => { document.dispatchEvent(new Event("deliver")); });
    return { frame, button, mouse, deliver };
  };

  test.each(["before press ends", "after release"])("the first canvas click selects when inspector mode arrives %s", async timing => {
    const { frame, button, mouse, deliver } = await openingGesture();
    await mouse.down();
    if (timing === "before press ends") {
      await frame.evaluate(() => {
        const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
        function received(event: MessageEvent) {
          if (event.source !== canvas.contentWindow || event.data?.type !== "inspection") return;
          canvas.dataset.initialReply = "true";
          window.removeEventListener("message", received);
        }
        window.addEventListener("message", received);
      });
      await deliver();
      await frame.locator("#canvas[data-initial-reply]").waitFor({ state: "attached" });
    }
    await mouse.up();
    if (timing === "after release") await deliver();
    expect(await button.getAttribute("data-pressed")).toBeNull();
    expect(await button.textContent()).toBe("Buy");
    await frame.getByRole("button", { name: "Cart, frame. Elements in this frame", exact: true }).waitFor({ timeout: 3000 });
    expect(await frame.locator("#selected-mark").isVisible()).toBe(true);
  });

  // The folded viewer's first click can come before its select mode reaches the canvas.
  test.each(["before press ends", "after release"])("the folded viewer's first canvas click selects once when select mode arrives %s", async timing => {
    const { frame, button, mouse, deliver } = await openingGesture(false, true);
    await frame.evaluate(() => {
      const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
      canvas.dataset.selections = "0";
      window.addEventListener("message", event => {
        const target = event.data?.target;
        if (event.source === canvas.contentWindow && event.data?.type === "inspection" && target) canvas.dataset.selections = String(Number(canvas.dataset.selections) + 1);
      });
    });
    await mouse.down();
    if (timing === "before press ends") await deliver();
    await mouse.up();
    if (timing === "after release") await deliver();
    await frame.locator("#selection-box").waitFor({ timeout: 3000 });
    await dom.flush(frame.childFrames()[0]!);
    await dom.flush(frame);
    expect(await button.getAttribute("data-pressed")).toBeNull();
    expect(await button.textContent()).toBe("Buy");
    expect(await frame.locator("#canvas").getAttribute("data-selections")).toBe("1");
    expect(await frame.locator("#inspector").isHidden()).toBe(true);
    expect(await frame.locator("#size-label").textContent()).toMatch(/^320 × \d+$/);
  });

  test.each(["Hand", "Space", "panel yield", "close and reopen", "lost capture"])("%s during the opening press cannot leave a selection on release", async action => {
    const { frame, button, mouse, deliver } = await openingGesture();
    await mouse.down();
    if (action === "Hand") {
      await frame.page().keyboard.press("h");
      await expect.poll(() => frame.locator('[data-tool="hand"]').getAttribute("aria-pressed")).toBe("true");
      await frame.page().keyboard.press("v");
    } else if (action === "Space") {
      await frame.page().keyboard.down("Space");
      await expect.poll(() => frame.locator("#board").getAttribute("data-pan")).toBe("");
      await frame.page().keyboard.up("Space");
    } else if (action === "panel yield") {
      await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "655px"; });
      await frame.locator("#inspector").waitFor({ state: "hidden" });
      await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "800px"; });
      await frame.locator("#inspector").waitFor();
    } else if (action === "close and reopen") {
      await frame.getByRole("button", { name: "Hide inspector" }).press("Enter");
      await frame.locator("#inspector-show").press("Enter");
    } else {
      const target = frame.childFrames()[0]!.getByRole("button");
      const box = (await target.boundingBox())!;
      await target.evaluate(el => el.setPointerCapture(1));
      await mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
      await target.evaluate(el => el.releasePointerCapture(1));
      await mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    }
    await mouse.up();
    await deliver();
    await dom.flush(frame.childFrames()[0]!);
    expect(await button.getAttribute("data-pressed")).toBeNull();
    expect(await button.textContent()).toBe("Buy");
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
  });

  test.each([false, true])("a new click after Space release selects with a delayed pan command and intervening board clear (%s)", async clearBoard => {
    const frame = await openCanvas('<section data-doan-frame="cart" data-doan-title="Cart"><button style="width:100%;height:180px" onpointerdown="this.dataset.pressed=1">Buy</button></section>', 320, undefined, () => {
      const held: MessageEvent[] = [];
      const holdPanEnd = (event: MessageEvent) => {
        if (event.source !== parent) return;
        const { data, origin, source } = event;
        if (data?.type === "pan" && data.pan) document.documentElement.dataset.panning = "true";
        if (data?.type === "pan" && !data.pan) document.documentElement.dataset.panEndHeld = "true";
        if (!document.documentElement.dataset.panEndHeld) return;
        event.stopImmediatePropagation();
        held.push(new MessageEvent("message", { data, origin, source }));
      };
      window.addEventListener("message", holdPanEnd, true);
      document.addEventListener("deliver", () => {
        window.removeEventListener("message", holdPanEnd, true);
        for (const event of held) window.dispatchEvent(event);
      }, { once: true });
    });
    await showInspector(frame);
    const canvas = frame.childFrames()[0]!;
    await frame.locator("#board").focus();
    await frame.page().keyboard.down("Space");
    await canvas.locator("html[data-panning]").waitFor({ state: "attached" });
    await frame.page().keyboard.up("Space");
    await canvas.locator("html[data-pan-end-held]").waitFor({ state: "attached" });
    if (clearBoard) await frame.locator("#board").click({ position: { x: 4, y: 4 } });
    const button = canvas.getByRole("button");
    await button.click();
    expect(await button.getAttribute("data-pressed")).toBeNull();
    await canvas.evaluate(() => document.dispatchEvent(new Event("deliver")));
    await frame.getByRole("button", { name: "Cart, frame. Elements in this frame", exact: true }).waitFor({ timeout: 3000 });
  });

  test.each([false, true])("board whitespace supersedes an opening click and allows a later click (%s)", async clickAgain => {
    const { frame, button, mouse, deliver } = await openingGesture();
    await mouse.down(); await mouse.up();
    await frame.locator("#board").click({ position: { x: 4, y: 4 } });
    if (clickAgain) await button.click();
    const canvas = frame.childFrames()[0]!;
    await canvas.evaluate(() => {
      window.addEventListener("message", event => {
        if (event.source === parent && event.data?.type === "inspect-ready") document.documentElement.dataset.ack = "true";
      });
    });
    await deliver();
    await canvas.locator("html[data-ack]").waitFor({ state: "attached", timeout: 3000 });
    await dom.flush(canvas);
    await dom.flush(frame);
    if (clickAgain) {
      await frame.getByRole("button", { name: "Cart, frame. Elements in this frame", exact: true }).waitFor({ timeout: 3000 });
    } else {
      expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
      expect(await frame.locator("#selected-mark").isHidden()).toBe(true);
    }
  });

  // The new epoch first redraws the kept Cart; only the click's own inspection that follows steps into Buy, so waiting
  // for Cart alone can pass on that intermediate render.
  test("the first click after reopening steps from the selection the folded inspector kept", async () => {
    const { frame, mouse, deliver } = await openingGesture(true);
    await mouse.down(); await mouse.up();
    await deliver();
    await frame.getByRole("button", { name: "button “Buy”, element. Elements in this frame", exact: true }).waitFor({ timeout: 3000 });
  });

  test("Option-click during opening reaches the canvas control", async () => {
    const { frame, button, mouse, deliver } = await openingGesture();
    await frame.page().keyboard.down("Alt");
    try { await mouse.down(); await mouse.up(); }
    finally { await frame.page().keyboard.up("Alt"); }
    await deliver();
    expect(await button.getAttribute("data-pressed")).toBe("1");
    expect(await button.textContent()).toBe("Activated");
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
  });

  test("releasing Option inside the canvas restores the opening inspector's plain click", async () => {
    const { frame, button, mouse, deliver } = await openingGesture();
    await frame.page().keyboard.down("Alt");
    try { await mouse.down(); await mouse.up(); }
    finally { await frame.page().keyboard.up("Alt"); }
    expect(await button.getAttribute("data-pressed")).toBe("1");
    expect(await button.textContent()).toBe("Activated");
    await mouse.down(); await mouse.up();
    await deliver();
    await frame.getByRole("button", { name: "Cart, frame. Elements in this frame", exact: true }).waitFor({ timeout: 3000 });
  });

  // Select takes canvas clicks with the inspector folded; Option-click is how the canvas's own controls are used.
  test("a folded viewer selects on click and shows the hover, without reading styles; Option-click reaches the canvas", async () => {
    const frame = await openCanvas('<section data-doan-frame="f" style="height:250px;padding:12px"><button onclick="this.textContent=\'Clicked\'">Click</button></section>', 320);
    await frame.evaluate(() => {
      const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
      window.addEventListener("message", event => {
        if (event.source === canvas.contentWindow && event.data?.type === "inspection" && (event.data.rows.length || event.data.nodes.length)) canvas.dataset.styles = "read";
      });
    });
    const button = frame.frameLocator("#canvas").getByRole("button");
    // A single hover just after ⇧0 can reach the shell's #canvas element instead, and no later move would retry it.
    const { width, height } = (await button.boundingBox())!;
    await pointAt(button, { x: width / 2, y: height / 2 });
    await expect.poll(() => frame.locator("#hover-mark").isVisible()).toBe(true);
    await button.click();
    expect(await button.textContent()).toBe("Click");
    await frame.locator("#selection-box").waitFor();
    expect(await frame.locator("#selected-mark").isVisible()).toBe(true);
    await button.click({ modifiers: ["Alt"] });
    expect(await button.textContent()).toBe("Clicked");
    expect(await frame.locator("#inspector").isHidden()).toBe(true);
    expect(await frame.locator("#canvas").getAttribute("data-styles")).toBeNull();
  });

  test("frame steps, direct selection, Option-click and forwarded Escape keep the selected level", async () => {
    const frame = await openCanvas('<section style="height:250px;padding:12px" data-doan-frame="outer" data-doan-title="Outer"><section style="height:180px;padding:12px" data-doan-frame="inner" data-doan-title="Inner"><button style="height:70px;width:140px" data-doan-id="item" onclick="this.textContent=\'Clicked\'">Pick</button></section></section>', 320);
    await showInspector(frame);
    const button = frame.frameLocator("#canvas").getByRole("button");
    const selected = () => frame.locator("#element-trigger").textContent();
    for (const title of ["Outer", "Inner"]) {
      await button.click();
      await expect.poll(selected).toBe(title);
    }
    await button.press("Escape");
    await expect.poll(selected).toBe("Outer");
    await button.click({ modifiers: ["Meta"] });
    await expect.poll(selected).toBe("item");
    expect(await button.textContent()).toBe("Pick");
    await button.click({ modifiers: ["Alt"] });
    expect(await button.textContent()).toBe("Clicked");
    await button.press("Escape");
    await expect.poll(selected).toBe("Inner");
  });

  test("direct hover and selection clip to the visible box and removal clears its panel", async () => {
    const frame = await openCanvas('<section data-doan-frame="f" style="height:250px;padding:12px"><div style="overflow:hidden;width:120px"><div data-doan-id="wide" style="width:420px;height:40px">Wide</div></div></section>', 320);
    await showInspector(frame);
    const wide = frame.frameLocator("#canvas").locator('[data-doan-id="wide"]');
    const point = { x: 10, y: 8 };
    await frame.page().keyboard.down("Meta");
    try {
      await pointAt(wide, point);
      await expect.poll(() => frame.locator("#hover-mark").evaluate(el => (el as HTMLElement).style.width)).toBe("120px");
      await wide.click({ position: point });
    } finally { await frame.page().keyboard.up("Meta"); }
    await expect.poll(() => frame.locator("#selected-mark").evaluate(el => (el as HTMLElement).style.width)).toBe("120px");
    await expect.poll(() => frame.locator("#element-trigger").textContent()).toBe("wide");
    await wide.evaluate(el => el.remove());
    await frame.locator("#inspect-empty").waitFor();
    expect(await frame.locator("#selected-mark").isHidden()).toBe(true);
  });

  test("copy uses the selected fallback text and returns focus to the row", async () => {
    const frame = await openCanvas('<section data-doan-frame="f" style="height:250px;--bg:red;background:var(--bg)">Frame</section>', 320);
    await showInspector(frame);
    await clickCanvas(frame.frameLocator("#canvas").locator("section"), { x: 15, y: 15 });
    const row = frame.locator(".doan-insp-row").filter({ hasText: "Background" });
    await frame.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) } });
      document.execCommand = command => {
        const field = document.activeElement;
        if (command !== "copy" || !(field instanceof HTMLTextAreaElement)) return false;
        document.body.dataset.copied = field.value.slice(field.selectionStart, field.selectionEnd);
        return true;
      };
    });
    await row.focus();
    await row.press("Enter");
    await expect.poll(() => frame.locator("#inspect-status").textContent()).toBe("Copied --bg");
    expect(await frame.locator("body").getAttribute("data-copied")).toBe("--bg");
    expect(await row.evaluate(el => document.activeElement === el)).toBe(true);
  });

  test("a canvas press arriving after focus moved to the drawer leaves the drawer open", async () => {
    // Keep Cart in view so Playwright need not scroll the board to deliver the canvas click.
    const frame = await openCanvas(compactCart, 320, () => {
      const canvas = document.querySelector<HTMLIFrameElement>("#canvas")!;
      const pending: MessageEvent[] = [];
      // Hold the press and subsequent messages in order until the real click produces its selection.
      // Moving focus during pointerdown can put the drawer under the pointer before pointerup.
      const hold = (event: MessageEvent) => {
        if (event.source !== canvas.contentWindow || (!pending.length && event.data?.type !== "inspect-press")) return;
        if (event.data.type === "inspection") {
          window.removeEventListener("message", hold);
          document.querySelector<HTMLButtonElement>("#drawer-button")!.click();
          for (const message of pending) window.dispatchEvent(message);
        } else {
          event.stopImmediatePropagation();
          const { data, origin, source } = event;
          pending.push(new MessageEvent("message", { data, origin, source }));
        }
      };
      window.addEventListener("message", hold);
    });
    await showInspector(frame);
    await clickCanvas(frame.frameLocator("#canvas").locator('[data-doan-frame="cart"]'));
    await expect.poll(() => frame.locator("#element-trigger").textContent()).toBe("Cart");
    expect(await frame.locator("#drawer").isVisible()).toBe(true);
    expect(await frame.locator("#drawer").evaluate(el => el.contains(document.activeElement))).toBe(true);
  });

  test.each(["focus", "pointerup", "blur"])("shell %s releases the tool keys during text drag", async end => {
    const frame = await openCanvas('<section data-doan-frame="f" style="height:250px;padding:12px"><span style="font:32px/40px sans-serif;user-select:none">Drag these words</span></section>', 320);
    await showInspector(frame);
    await frame.evaluate(end => {
      const board = document.getElementById("board")!;
      const keys = [["h", "KeyH"], ["v", "KeyV"], [" ", "Space"]] as const;
      const handled = () => keys.map(([key, code]) => !board.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, code }))).join(",");
      // The drag's own pointer: another pointer's pointerup is not its release.
      let pointerId = 0;
      // Registered after the page's own listener, so the page has taken this message's drag before the keys are tried.
      window.addEventListener("message", e => {
        if (e.data?.type === "inspect-pointer") pointerId = e.data.id;
        if (e.data?.type !== "inspect-text" || !e.data.dragging || board.hasAttribute("data-keys")) return;
        // The keys the drag holds go unhandled; a page that never entered the drag would handle them here as after the end.
        board.dataset.held = handled();
        if (end === "focus") board.focus();
        if (end === "pointerup") window.dispatchEvent(new PointerEvent("pointerup", { pointerId }));
        if (end === "blur") window.dispatchEvent(new Event("blur"));
        board.dataset.keys = handled();
      });
    }, end);
    const span = frame.frameLocator("#canvas").locator("span");
    const box = (await span.boundingBox())!;
    const mouse = frame.page().mouse;
    // The panel just moved the stage, and the page takes a dragging message only once it sees the canvas focused: an
    // earlier one would try the keys before the drag holds them, and they are never tried again.
    await pointAt(span, { x: 2, y: box.height / 2 });
    await mouse.down();
    try {
      await frame.waitForFunction(() => document.activeElement === document.getElementById("canvas"));
      await mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
      await expect.poll(() => frame.locator("#board").getAttribute("data-keys")).toBe("true,true,true");
    } finally { await mouse.up(); }
    expect(await frame.locator("#board").getAttribute("data-held")).toBe("false,false,false");
  });

  test("a folded inspector preserves repeated Escape in the page and in the canvas", async () => {
    const frame = await openCanvas(twoFrames);
    for (const target of [frame.locator("body"), frame.frameLocator("#canvas").locator("body")]) {
      await frame.locator('[data-tool="hand"]').evaluate(el => (el as HTMLButtonElement).click());
      await target.dispatchEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, repeat: true });
      await expect.poll(() => frame.locator('[data-tool="select"]').getAttribute("aria-pressed")).toBe("true");
    }
  });

  test("a partially overwritten var shorthand exposes only the applied row", async () => {
    const frame = await openCanvas('<style>:root{--old:3px;--pad:12px;--left:5px}section{padding:var(--old)}.card{padding:var(--pad);padding-left:var(--left)}</style><section class="card" data-doan-frame="card">Card</section>');
    await showInspector(frame);
    const card = frame.frameLocator("#canvas").locator("section");
    await clickCanvas(card, { x: 12, y: 8 });
    const padding = frame.locator(".doan-insp-row").filter({ hasText: "Padding" });
    await padding.focus();
    expect(await padding.innerText()).toContain("12px 12px 12px 5px");
    expect(await frame.locator("#inspect-row-tip").textContent()).not.toMatch(/--old|--left/);
  });

  test("a row tooltip starts on the value's start line under the row and wraps short of the window's edge", async () => {
    const frame = await openCanvas('<section data-doan-frame="card" style="padding:4px 8px 12px 16px">Card</section>');
    await showInspector(frame);
    await clickCanvas(frame.frameLocator("#canvas").locator("section"), { x: 12, y: 8 });
    const padding = frame.locator(".doan-insp-row").filter({ hasText: "Padding" });
    await padding.focus();
    await frame.locator("#inspect-row-tip").waitFor({ state: "visible" });
    const at = await padding.evaluate(row => {
      const tip = document.getElementById("inspect-row-tip")!.getBoundingClientRect(), value = row.querySelector(".doan-insp-value")!.getBoundingClientRect();
      return { tipLeft: tip.left, tipRight: tip.right, tipTop: tip.top, tipHeight: tip.height, valueLeft: value.left, rowBottom: row.getBoundingClientRect().bottom, width: innerWidth };
    });
    expect(at.tipLeft).toBeCloseTo(at.valueLeft, 1);
    expect(at.tipTop).toBeCloseTo(at.rowBottom + 4, 1);
    expect(at.tipRight).toBeLessThanOrEqual(at.width - 16 + 0.5);
    expect(at.tipHeight).toBeGreaterThan(20);
  });

  test("without scripts the header shows the project and canvas but hides the frame controls", async () => {
    const frame = await dom.load(viewerPage(twoFrames, { reports: false, scripted: false }));
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "412px"; });
    const header = frame.locator("header");
    expect(await header.locator(".doan-canvas-project-name").innerText()).toBe("northwind-customer-portal");
    expect(await header.locator("#name").innerText()).toBe("checkout");
    for (const selector of [".doan-canvas-project", ".shell-thumbnail", ".doan-canvas-project-name", ".doan-canvas-sep-root", "#name > span"]) {
      expect(await header.locator(selector).isVisible(), selector).toBe(true);
    }
    for (const selector of [".ov-sep:not(.doan-canvas-sep-root)", "#drawer-button", "#drawer"]) {
      expect(await header.locator(selector).count(), selector).toBe(1);
      expect(await header.locator(selector).isHidden(), selector).toBe(true);
    }
  });

  test("a project image takes the initial's place in the crumb: same box, fitted by cover, loaded from the file itself", async () => {
    const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
    const box = (frame: Frame) => frame.evaluate(() => {
      const thumb = document.querySelector(".doan-canvas-project .shell-thumbnail")!.getBoundingClientRect();
      const name = document.querySelector(".doan-canvas-project-name")!.getBoundingClientRect();
      return { width: thumb.width, height: thumb.height, top: thumb.top, left: thumb.left, nameLeft: name.left };
    });
    const initial = await box(await dom.load(viewerPage(twoFrames, { reports: false, scripted: false })));
    const frame = await dom.load(viewerPage(twoFrames, { reports: false, scripted: false, image: pixel }));
    expect(await box(frame)).toEqual(initial);
    const image = frame.locator(".doan-canvas-project img.shell-thumbnail");
    expect(await image.evaluate(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth)).toBe(1);
    expect(await image.evaluate(img => ({ fit: getComputedStyle(img).objectFit, hue: img.className }))).toEqual({ fit: "cover", hue: "shell-thumbnail" });
    expect(await frame.locator(".doan-canvas-project").getAttribute("aria-label")).toBe("northwind-customer-portal");
    expect(await frame.locator(".doan-canvas-project .shell-thumbnail[aria-hidden=true]").count()).toBe(1);
  });

  test("the viewer hides names in order and keeps named icons at every header width", async () => {
    const frame = await open('<section data-doan-frame="payment" data-doan-title="Payment authorization settings for international orders">Payment</section>');
    for (const width of [720, 719, 660, 659, 600, 599, 520, 519, 440, 439]) {
      await frame.evaluate(width => {
        (window.frameElement as HTMLElement).style.width = `${width + 16}px`;
      }, width);
      expect(await frame.locator("header").evaluate(el => el.getBoundingClientRect().width)).toBe(width);
      for (const selector of [".shell-thumbnail", ".doan-canvas-sep-root", "#name svg", "#drawer-button .chev"]) {
        expect(await frame.locator(selector).isVisible(), selector).toBe(true);
      }
      expect(await frame.locator(".doan-canvas-project-name").isVisible()).toBe(width >= 600);
      expect(await frame.locator("#drawer-label").isVisible()).toBe(width >= 520);
      expect(await frame.locator("#name > span").isVisible()).toBe(width >= 440);
      expect(await frame.locator("#zoom-out").isVisible()).toBe(width >= 720);
      expect(await frame.locator("#zoom-in").isVisible()).toBe(width >= 720);
      expect(await frame.locator("#zoom-button").isVisible()).toBe(true);
    }
    expect(await frame.getByRole("img", { name: "northwind-customer-portal", exact: true }).isVisible()).toBe(true);
    expect(await frame.getByRole("img", { name: "checkout", exact: true }).isVisible()).toBe(true);
  });

  // Read once the buttons' 150ms colour and fill transitions have ended.
  const button = (frame: Frame, id: string) => frame.evaluate(async id => {
    await Promise.all(document.getAnimations().map(animation => animation.finished));
    const node = document.getElementById(id) as HTMLButtonElement;
    const style = getComputedStyle(node);
    return { active: document.activeElement?.id ?? null, disabled: node.disabled, ariaDisabled: node.getAttribute("aria-disabled"),
      value: document.getElementById("zoom-value")!.textContent, cursor: style.cursor, color: style.color, background: style.backgroundColor };
  }, id);

  // A control that turns unavailable while focused must keep focus; read document.activeElement.
  test("Zoom out and Zoom in pressed from the keyboard to their limits keep focus, read unavailable and do nothing more", async () => {
    const frame = await open(twoFrames);
    const keyboard = frame.page().keyboard;
    for (const [id, other, limit] of [["zoom-out", "zoom-in", "5%"], ["zoom-in", "zoom-out", "400%"]] as const) {
      await frame.focus(`#${id}`);
      for (let i = 0; i < 40 && (await frame.getAttribute(`#${id}`, "aria-disabled")) !== "true"; i++) await keyboard.press("Enter");
      expect(await button(frame, id), id).toEqual({ active: id, disabled: false, ariaDisabled: "true", value: limit, cursor: "default", color: "rgb(149, 149, 149)", background: "rgba(0, 0, 0, 0)" });
      expect((await button(frame, other)).ariaDisabled, other).toBeNull();
      // The click guard: Enter, Space and a pointer press at the limit change nothing and leave focus on the button.
      await keyboard.press("Enter");
      await keyboard.press(" ");
      // Playwright waits for an aria-disabled control to become enabled; the press is the point here.
      await frame.click(`#${id}`, { force: true });
      expect(await button(frame, id), id).toMatchObject({ active: id, ariaDisabled: "true", value: limit, background: "rgba(0, 0, 0, 0)" });
    }
  }, 60_000);

  // Chromium focuses a clicked button, so Space after a click on a tool pressed it instead of panning.
  test("a pointer press on a tool picks it without taking focus, so Space after it pans; keyboard focus still presses", async () => {
    const frame = await open(twoFrames);
    const page = frame.page();
    const state = () => frame.evaluate(() => ({
      active: document.activeElement?.getAttribute("data-tool") ?? document.activeElement?.tagName ?? null,
      pressed: document.querySelector('#tools [aria-pressed="true"]')?.getAttribute("data-tool") ?? null,
      pan: document.getElementById("board")!.hasAttribute("data-pan"),
    }));
    // In a browser the viewer is the top document and has the keys; here it is a frame of the test window, and a press
    // that moves no focus would leave the keys with that window.
    await frame.evaluate(() => window.focus());
    await frame.click('#tools [data-tool="hand"]');
    expect(await state()).toEqual({ active: "BODY", pressed: "hand", pan: true });
    await frame.click('#tools [data-tool="select"]');
    expect(await state()).toEqual({ active: "BODY", pressed: "select", pan: false });
    await page.keyboard.down("Space");
    expect(await state()).toEqual({ active: "BODY", pressed: "select", pan: true });
    await page.keyboard.up("Space");
    expect((await state()).pan).toBe(false);
    // Focus that came by keyboard stays on the tool, and Space presses it.
    await frame.focus('#tools [data-tool="select"]');
    await page.keyboard.press("ArrowRight");
    await page.keyboard.down("Space");
    expect(await state()).toEqual({ active: "hand", pressed: "select", pan: false });
    await page.keyboard.up("Space");
    expect(await state()).toEqual({ active: "hand", pressed: "hand", pan: true });
  }, 60_000);

  test("before the first view the zoom controls are natively disabled, and an unavailable control's cursor is the default arrow", async () => {
    const frame = await dom.load(viewerPage(twoFrames, { reports: false }));
    for (const id of ["zoom-out", "zoom-in", "zoom-button", "drawer-button"]) {
      expect(await button(frame, id), id).toMatchObject({ disabled: true, ariaDisabled: null, cursor: "default" });
    }
    expect(shellCss).not.toContain("not-allowed");
  });

  test("disabled Zoom to selection looks disabled, skips focus and ignores pointer hover and clicks", async () => {
    const frame = await openCanvas(twoFrames, 320);
    await frame.locator("#zoom-button").click();
    const zoomMenu = frame.locator("#zoom-menu");
    await zoomMenu.waitFor();
    const item = zoomMenu.getByRole("menuitem", { name: /Zoom to selection/ });
    expect(await item.getAttribute("aria-disabled")).toBe("true");
    expect(await item.getAttribute("tabindex")).toBeNull();
    expect(await item.evaluate(el => {
      const style = getComputedStyle(el);
      const sub = getComputedStyle(el.querySelector(".sub")!);
      return { color: style.color, subColor: sub.color };
    })).toEqual({ color: "rgb(149, 149, 149)", subColor: "rgb(149, 149, 149)" });

    const keyboard = frame.page().keyboard;
    expect(await frame.evaluate(() => document.activeElement?.textContent)).toContain("Fit");
    await keyboard.press("ArrowDown");
    expect(await frame.evaluate(() => document.activeElement?.textContent)).toContain("100%");
    await keyboard.press("ArrowDown");
    expect(await frame.evaluate(() => document.activeElement?.textContent)).toContain("50%");
    await keyboard.press("ArrowUp");
    expect(await frame.evaluate(() => document.activeElement?.textContent)).toContain("100%");

    const box = (await item.boundingBox())!;
    await frame.page().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    expect(await item.evaluate(el => ({ active: document.activeElement === el, highlighted: el.hasAttribute("data-highlighted") }))).toEqual({ active: false, highlighted: false });
    await item.click({ force: true });
    expect(await zoomMenu.isVisible()).toBe(true);
    expect(await frame.evaluate(() => document.activeElement?.getAttribute("role") === "menuitem" && document.activeElement.textContent?.includes("100%"))).toBe(true);
    await keyboard.press("Escape");
    expect(await zoomMenu.isHidden()).toBe(true);

    // Once a selection exists, the item becomes enabled, uses standard ink and participates in focus.
    await selectDirect(frame, '[data-doan-frame="cart"]');
    await frame.locator("#selection-box").waitFor();
    await frame.locator("#zoom-button").click();
    await zoomMenu.waitFor();
    expect(await item.getAttribute("aria-disabled")).toBeNull();
    expect(await item.evaluate(el => getComputedStyle(el).color)).toBe("rgb(15, 15, 15)");
    await keyboard.press("ArrowDown");
    await keyboard.press("ArrowDown");
    expect(await frame.evaluate(() => document.activeElement?.textContent)).toContain("Zoom to selection");
  });

  test("the frame drawer marks the viewed frame with the app's Eye, read as Viewing", async () => {
    const frame = await open(twoFrames);
    await frame.click("#drawer-button");
    const rows = await frame.evaluate(() => Array.from(document.querySelectorAll("#drawer-list > [role=option]"), row => {
      const mark = row.querySelector(".doan-frame-current");
      const svg = mark?.querySelector("svg");
      const word = mark?.querySelector(".sr-only");
      const box = word?.getBoundingClientRect();
      return {
        current: row.getAttribute("aria-current"), text: row.textContent, oldWord: row.querySelector(".doan-frame-viewing") !== null,
        mark: mark ? { title: mark.getAttribute("title"), color: getComputedStyle(mark).color } : null,
        icon: svg ? { hidden: svg.getAttribute("aria-hidden"), width: svg.getBoundingClientRect().width, height: svg.getBoundingClientRect().height,
          paths: Array.from(svg.querySelectorAll("path, circle"), shape => shape.outerHTML) } : null,
        word: word ? { text: word.textContent, width: box!.width, height: box!.height } : null,
      };
    }));
    const viewed = rows.filter(row => row.current === "location");
    expect(viewed).toHaveLength(1);
    expect(viewed[0]).toMatchObject({ oldWord: false, mark: { title: "Viewing", color: "rgb(95, 95, 95)" }, icon: { hidden: "true", width: 14, height: 14 }, word: { text: "Viewing" } });
    expect(viewed[0]!.text).toContain("Viewing");
    expect(viewed[0]!.word!.width).toBeLessThanOrEqual(1);
    expect(viewed[0]!.word!.height).toBeLessThanOrEqual(1);
    // lucide's Eye, as the app's row draws it.
    const lucide = renderToStaticMarkup(createElement(Eye));
    for (const shape of viewed[0]!.icon!.paths) expect(lucide).toContain(shape.replace(/><\/(path|circle)>$/, ""));
    expect(viewed[0]!.icon!.paths).toHaveLength([...lucide.matchAll(/<(path|circle)\b/g)].length);
    for (const row of rows.filter(row => row.current === null)) expect(row).toMatchObject({ oldWord: false, mark: null });
  }, 60_000);

  // Cart (marked) links to Payment (marked) from inside its nested, unmarked Row frame; Bad's mark is invalid; Screen is
  // unmarked around a marked Card; Plain has no mark.
  const playBoard = [
    '<section data-doan-frame="cart" data-doan-title="Cart" data-doan-prototype="320x200" style="height:200px;padding:20px;box-sizing:border-box">',
    '<div data-doan-frame="row" data-doan-title="Row" style="height:80px"><button data-doan-id="buy" data-doan-goto="pay" style="width:120px;height:40px">Buy</button></div></section>',
    '<section data-doan-frame="pay" data-doan-title="Payment" data-doan-prototype="320x200" style="height:200px">Payment</section>',
    '<section data-doan-frame="bad" data-doan-title="Bad" data-doan-prototype="0x0" style="height:120px">Bad</section>',
    '<section data-doan-frame="screen" data-doan-title="Screen" style="height:200px;padding:20px;box-sizing:border-box"><div data-doan-frame="card" data-doan-title="Card" data-doan-prototype="100x100" style="height:120px">Card</div></section>',
    '<section data-doan-frame="plain" data-doan-title="Plain" style="height:120px">Plain</section>',
  ].join("");
  const canvasOf = (frame: Frame) => frame.frameLocator("#canvas");
  // ⌘-click selects the element under the pointer itself, whatever is selected (the app's direct selection).
  const selectDirect = async (frame: Frame, selector: string, position = { x: 6, y: 6 }) => {
    const target = canvasOf(frame).locator(selector).first();
    await pointAt(target, position);
    await target.click({ modifiers: ["Meta"], position });
  };
  const reason = (frame: Frame) => frame.locator("#play-reason").textContent();

  test("Play prototype follows the app's decision: the drawer with no selection, the frame or its nearest playable one, the drawer for an invalid mark", async () => {
    const frame = await openCanvas(playBoard, 320);
    const play = frame.locator("#play");
    expect(await reason(frame)).toBe("Choose a prototype to play");
    expect(await play.getAttribute("aria-haspopup")).toBe("listbox");
    expect(await play.getAttribute("aria-disabled")).toBeNull();
    await selectDirect(frame, '[data-doan-frame="cart"]');
    await expect.poll(() => reason(frame)).toBe("Play “Cart”");
    expect(await play.getAttribute("aria-haspopup")).toBeNull();
    expect(await frame.locator("#size-bubble").getByRole("button", { name: "Play prototype" }).count()).toBe(1);
    // An element inside an unmarked frame plays the nearest marked frame around it; the bubble offers no Play.
    await selectDirect(frame, '[data-doan-id="buy"]');
    await expect.poll(() => reason(frame)).toBe("Play “Cart”");
    expect(await frame.locator("#size-bubble").getByRole("button", { name: "Play prototype" }).count()).toBe(0);
    await selectDirect(frame, '[data-doan-frame="bad"]');
    await expect.poll(() => reason(frame)).toBe("“Bad” can’t play. Choose a prototype to play.");
    await play.press("Enter");
    const list = frame.getByRole("listbox", { name: "Prototype frames in checkout" });
    await list.waitFor();
    // 4 above the button itself, as the app's popover (side top, sideOffset 4), not above the tools row's ring.
    expect(await frame.evaluate(() => document.getElementById("play")!.getBoundingClientRect().top - document.getElementById("play-drawer")!.getBoundingClientRect().bottom)).toBeCloseTo(4, 1);
    expect(await list.getByRole("group").evaluateAll(groups => groups.map(group => [group.getAttribute("aria-label"), Array.from(group.querySelectorAll('[role="option"]'), row => row.textContent)]))).toEqual([
      ["Cart and 1 more", ["1 Cart", "2 Payment"]], ["Frames without links", ["4.1 Card"]],
    ]);
    // Each number in its depth's column, as the app's prototype drawers.
    expect(await list.locator(".doan-frame-num").evaluateAll(nodes => nodes.map(node => node.className))).toEqual(["doan-frame-num", "doan-frame-num", "doan-frame-num seg-2"]);
    expect(await frame.evaluate(() => document.activeElement?.textContent)).toBe("1 Cart");
    await frame.page().keyboard.press("ArrowDown");
    expect(await frame.evaluate(() => document.activeElement?.textContent)).toBe("2 Payment");
    await frame.page().keyboard.press("Escape");
    expect(await list.isHidden()).toBe(true);
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("play");
    // The selection stayed through the drawer.
    expect(await reason(frame)).toBe("“Bad” can’t play. Choose a prototype to play.");
  });

  test("before the canvas is drawn and on a canvas with no marked frame, Play prototype is unavailable with its reason", async () => {
    const waiting = await dom.load(viewerPage(playBoard, { reports: false }));
    expect(await waiting.locator("#play").getAttribute("aria-disabled")).toBe("true");
    expect(await reason(waiting)).toBe("Play isn’t available while the canvas can’t be shown.");
    const frame = await openCanvas(twoFrames);
    await expect.poll(() => reason(frame)).toBe("No frames in this canvas are marked for prototyping.");
    expect(await frame.locator("#play").getAttribute("aria-disabled")).toBe("true");
    // The app's aria-disabled buttons take the default arrow (ds/controls.css), the unavailable Play among them.
    expect(await frame.locator("#play").evaluate(el => getComputedStyle(el).cursor)).toBe("default");
    // Playwright does not click an aria-disabled control; a person can, and nothing opens.
    await frame.locator("#play").dispatchEvent("click");
    expect(await frame.locator("#play-drawer").isHidden()).toBe(true);
  });

  test("a tool's label longer than its tooltip wraps before the key, which stays inside the capsule", async () => {
    const frame = await openCanvas(playBoard);
    const tip = async (tool: string) => {
      await frame.locator(`[data-tool="${tool}"]`).hover();
      await frame.locator("#tool-tip").waitFor();
      return frame.locator("#tool-tip").evaluate(el => {
        const box = el.getBoundingClientRect(), key = el.querySelector(".doan-kbd")!.getBoundingClientRect();
        return { label: el.querySelector(".vw-tip-label")?.textContent, key: el.querySelector(".doan-kbd")?.textContent, overflow: el.scrollWidth - el.clientWidth,
          keyInside: key.left >= box.left && key.right <= box.right, height: box.height };
      });
    };
    const select = await tip("select");
    expect(select).toMatchObject({ label: "Select — Option-click (Alt-click) to use the canvas’s buttons and fields", key: "V", overflow: 0, keyInside: true });
    expect(select.height).toBeGreaterThan(24);
    await frame.locator('[data-tool="hand"]').hover();
    await expect.poll(() => frame.locator("#tool-tip .vw-tip-label").textContent()).toBe("Hand");
    expect(await tip("hand")).toMatchObject({ label: "Hand", key: "H", overflow: 0, keyInside: true, height: 24 });
  });

  test("when the bubble's Play goes while it has keyboard focus, the toolbar's Play prototype takes it", async () => {
    const frame = await openCanvas(playBoard, 320);
    const bubblePlay = frame.locator("#size-bubble").getByRole("button", { name: "Play prototype" });
    // Play alone goes: Esc steps from Card to the unmarked Screen around it, and the bubble stays.
    await selectDirect(frame, '[data-doan-frame="card"]');
    await bubblePlay.focus();
    // Keyboard focus shows the button's tooltip, and a page Esc that closes it is spent (ARCHITECTURE §3).
    await frame.locator("#tool-tip").waitFor();
    await frame.page().keyboard.press("Escape");
    expect(await reason(frame)).toBe("Play “Card”");
    await frame.page().keyboard.press("Escape");
    await expect.poll(() => reason(frame)).toBe("Choose a prototype to play");
    expect(await frame.locator("#selection-box").isVisible()).toBe(true);
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("play");
    // The whole bubble goes: Esc from the outermost Cart clears the selection.
    await selectDirect(frame, '[data-doan-frame="cart"]');
    await bubblePlay.focus();
    await frame.locator("#tool-tip").waitFor();
    await frame.page().keyboard.press("Escape");
    await frame.page().keyboard.press("Escape");
    await frame.locator("#selection-box").waitFor({ state: "hidden" });
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("play");
  });

  test("Hand clears the selection and Space keeps it", async () => {
    const frame = await openCanvas(playBoard, 320);
    await selectDirect(frame, '[data-doan-frame="pay"]');
    await expect.poll(() => reason(frame)).toBe("Play “Payment”");
    await frame.evaluate(() => window.focus());
    await frame.locator("#board").focus();
    await frame.page().keyboard.down("Space");
    await expect.poll(() => frame.locator("#board").getAttribute("data-pan")).toBe("");
    await frame.page().keyboard.up("Space");
    await frame.locator("#selection-box").waitFor();
    expect(await reason(frame)).toBe("Play “Payment”");
    await frame.page().keyboard.press("h");
    await frame.locator("#selection-box").waitFor({ state: "hidden" });
    expect(await reason(frame)).toBe("Choose a prototype to play");
  });

  test("Option over another element draws the app's measurement from the selection", async () => {
    const frame = await openCanvas(playBoard, 320);
    await selectDirect(frame, '[data-doan-id="buy"]');
    await frame.locator("#selection-box").waitFor();
    expect(await frame.locator("#size-label").textContent()).toBe("120 × 40");
    await frame.page().keyboard.down("Alt");
    try {
      // Buy (20, 20, 120 × 40) over Payment (0, 200, 320 × 200): the 140 px gap and the two side differences.
      await canvasOf(frame).locator('[data-doan-frame="pay"]').hover({ position: { x: 10, y: 10 } });
      await frame.locator("#measure").waitFor();
      const lines = appMeasureLines({ x: 20, y: 20, width: 120, height: 40 }, { x: 0, y: 200, width: 320, height: 200 }).filter(line => !line.dashed);
      expect(await frame.locator("#measure .measure-label:not([hidden])").allTextContents()).toEqual(lines.map(line => String(line.to - line.from)));
      expect(lines.map(line => line.to - line.from)).toEqual([140, 20, 180]);
      expect(await frame.locator("#hover-mark").getAttribute("class")).toContain("measuring");
    } finally { await frame.page().keyboard.up("Alt"); }
    await frame.locator("#measure").waitFor({ state: "hidden" });
  });

  test("the frame drawer marks the frames Play prototype can play, and a row moves the board without playing", async () => {
    const frame = await openCanvas(playBoard, 320);
    await frame.locator("#drawer-button").click();
    const rows = await frame.locator("#drawer-list [role=option]").evaluateAll(nodes => nodes.map(node => [node.querySelector(".doan-frame-name")?.textContent, !!node.querySelector(".prototype-meta-icon")]));
    expect(rows).toEqual([["Cart", true], ["Row", false], ["Payment", true], ["Bad", false], ["Screen", false], ["Card", true], ["Plain", false]]);
    expect(await frame.locator('#drawer-list .prototype-meta-icon[title="Prototype supported"] .sr-only').first().textContent()).toBe("Prototype");
    const before = await frame.locator("#board").evaluate(board => board.scrollTop);
    await frame.locator("#drawer-list [role=option]").nth(6).click();
    await expect.poll(() => frame.locator("#board").evaluate(board => board.scrollTop)).not.toBe(before);
    expect(await frame.locator("#play-drawer").isHidden()).toBe(true);
  });

  test("a pointer press on Play prototype takes no focus, so Space after it pans", async () => {
    const frame = await openCanvas(playBoard, 320);
    await selectDirect(frame, '[data-doan-frame="pay"]');
    await expect.poll(() => reason(frame)).toBe("Play “Payment”");
    await frame.evaluate(() => window.focus());
    await frame.locator("#board").focus();
    await frame.locator("#play").click();
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("board");
    await frame.page().keyboard.down("Space");
    await expect.poll(() => frame.locator("#board").getAttribute("data-pan")).toBe("");
    await frame.page().keyboard.up("Space");
  });

  test("the 1,001st frame is past the listed frames: Play prototype opens the drawer and the bubble offers no Play", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => `<div data-doan-frame="f${i}" data-doan-prototype="10x10" style="height:4px"></div>`).join("");
    const frame = await openCanvas(many, 320);
    await selectDirect(frame, '[data-doan-frame="f1000"]', { x: 2, y: 2 });
    await frame.locator("#selection-box").waitFor();
    expect(await reason(frame)).toBe("Choose a prototype to play");
    expect(await frame.locator("#size-bubble").getByRole("button", { name: "Play prototype" }).count()).toBe(0);
    await selectDirect(frame, '[data-doan-frame="f999"]', { x: 2, y: 2 });
    await expect.poll(() => reason(frame)).toBe("Play “f999”");
  });

  test("with the inspector open, a narrow window hides the column and a wide one brings it back with the same selection", async () => {
    const frame = await openCanvas(playBoard, 320);
    await showInspector(frame);
    await selectDirect(frame, '[data-doan-frame="pay"]');
    await frame.getByRole("button", { name: "Payment, frame. Elements in this frame", exact: true }).waitFor();
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "655px"; });
    await frame.locator("#inspector").waitFor({ state: "hidden" });
    await frame.locator("#selection-box").waitFor();
    expect(await reason(frame)).toBe("Play “Payment”");
    expect(await frame.locator("#size-bubble").getByRole("button", { name: "Show inspector" }).getAttribute("aria-disabled")).toBe("true");
    await frame.evaluate(() => { (window.frameElement as HTMLElement).style.width = "656px"; });
    await frame.getByRole("button", { name: "Payment, frame. Elements in this frame", exact: true }).waitFor();
  });

  // The test page cannot be a player window (about:srcdoc), so window.open is stubbed before shell.js runs: `blocked`
  // returns null as a pop-up blocker does. The real windows are checked in Chromium and WebKit from exported files.
  const openStub = () => {
    type Stand = { closed: boolean; posted: unknown[]; focus(): void; postMessage(data: unknown): void };
    const w = window as unknown as { opened: { url: string; name: string; stand: Stand | null }[]; blocked: number; open(url: string, name: string): Stand | null };
    w.opened = [];
    w.blocked = 0;
    w.open = (url, name) => {
      if (w.blocked > 0) {
        w.blocked--;
        w.opened.push({ url, name, stand: null });
        return null;
      }
      const stand: Stand = { closed: false, posted: [], focus() {}, postMessage(data) { stand.posted.push(data); } };
      w.opened.push({ url, name, stand });
      return stand;
    };
  };
  type Opened = { url: string; name: string; blocked: boolean; posted: unknown[] }[];
  const opened = (frame: Frame) => frame.evaluate(() => (window as unknown as { opened: { url: string; name: string; stand: { posted: unknown[] } | null }[] }).opened
    .map(({ url, name, stand }) => ({ url, name, blocked: stand === null, posted: stand?.posted ?? [] }))) as Promise<Opened>;
  const toastText = (frame: Frame) => frame.evaluate(() => document.querySelector('.toast[role="status"]:not([data-closing])')?.textContent ?? null);

  test("Play opens this file as the player window with the frame in its address, under a name of this board's own", async () => {
    const frame = await openCanvas(playBoard, 320, openStub);
    await selectDirect(frame, '[data-doan-frame="cart"]');
    await expect.poll(() => reason(frame)).toBe("Play “Cart”");
    await frame.locator("#play").focus();
    await frame.locator("#play").press("Enter");
    const [first] = await opened(frame);
    expect(first!.url).toBe("about:srcdoc#doan-play=cart");
    expect(first!.name).toMatch(/^doan-play-[0-9a-f]{32}$/);
    expect(first!.blocked).toBe(false);
    // The open window is used again: the board posts the frame as a string, and the player decides.
    await frame.locator("#play").press("Enter");
    const again = await opened(frame);
    expect(again).toHaveLength(1);
    expect(again[0]!.posted).toEqual(["play:cart"]);
    // The stand-in never takes focus from the board, so the board cannot tell that the window came forward.
    await expect.poll(() => toastText(frame)).toBe("The prototype is already playing in another window.");
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("play");
  });

  test("a blocked window leaves the board, a toast and focus on the Play pressed; the next Play that opens removes the toast", async () => {
    const frame = await openCanvas(playBoard, 320, openStub);
    await selectDirect(frame, '[data-doan-frame="cart"]');
    const bubblePlay = frame.locator("#size-bubble").getByRole("button", { name: "Play prototype" });
    await bubblePlay.waitFor();
    await frame.evaluate(() => { (window as unknown as { blocked: number }).blocked = 1; });
    await bubblePlay.focus();
    await bubblePlay.press("Enter");
    await expect.poll(() => toastText(frame)).toBe("Your browser blocked the prototype window. Allow pop-ups, then press Play again.");
    expect(await frame.locator('.toast[role="status"]').count()).toBe(1);
    expect(await frame.evaluate(() => document.activeElement?.closest("#size-bubble") !== null && document.activeElement?.getAttribute("aria-label"))).toBe("Play prototype");
    expect(await reason(frame)).toBe("Play “Cart”");
    await bubblePlay.press("Enter");
    await expect.poll(() => toastText(frame)).toBeNull();
    expect((await opened(frame)).map(open => open.blocked)).toEqual([true, false]);
  });

  test("a play drawer row whose window is blocked closes the drawer and gives focus to Play prototype", async () => {
    const frame = await openCanvas(playBoard, 320, openStub);
    await frame.evaluate(() => { (window as unknown as { blocked: number }).blocked = 1; });
    await frame.locator("#play").focus();
    await frame.locator("#play").press("Enter");
    await frame.getByRole("listbox", { name: "Prototype frames in checkout" }).waitFor();
    await frame.page().keyboard.press("Enter");
    await expect.poll(() => toastText(frame)).toBe("Your browser blocked the prototype window. Allow pop-ups, then press Play again.");
    expect(await frame.locator("#play-drawer").isHidden()).toBe(true);
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("play");
  });

  test("when the player window closes, focus goes back to the bubble's Play, else to Play prototype, and nothing plays", async () => {
    const frame = await openCanvas(playBoard, 320, openStub);
    await selectDirect(frame, '[data-doan-frame="cart"]');
    const bubblePlay = frame.locator("#size-bubble").getByRole("button", { name: "Play prototype" });
    await bubblePlay.focus();
    await bubblePlay.press("Enter");
    await frame.locator("#board").focus();
    await frame.evaluate(() => { (window as unknown as { opened: { stand: { closed: boolean } }[] }).opened[0]!.stand.closed = true; });
    await expect.poll(() => frame.evaluate(() => document.activeElement?.closest("#size-bubble") !== null)).toBe(true);
    // With no bubble Play on screen, Play prototype takes it.
    await frame.locator("#play").focus();
    await frame.locator("#play").press("Enter");
    await frame.locator("#board").focus();
    await frame.locator("#board").press("h");
    await frame.locator("#selection-box").waitFor({ state: "hidden" });
    await frame.evaluate(() => { (window as unknown as { opened: { stand: { closed: boolean } }[] }).opened[1]!.stand.closed = true; });
    await expect.poll(() => frame.evaluate(() => document.activeElement?.id)).toBe("play");
    expect((await opened(frame)).length).toBe(2);
  });

  test("a canvas that loads again drops the previous document's selection before its first inspection", async () => {
    const frame = await openCanvas(playBoard, 320);
    await selectDirect(frame, '[data-doan-frame="pay"]');
    await frame.locator("#selection-box").waitFor();
    // Read in a load listener added after the inspector's own, before the new document can answer.
    const atLoad = await frame.evaluate(() => new Promise<{ mark: boolean; box: boolean }>(resolve => {
      const canvas = document.getElementById("canvas") as HTMLIFrameElement;
      canvas.addEventListener("load", () => resolve({ mark: !document.getElementById("selected-mark")!.hidden, box: !document.getElementById("selection-box")!.hidden }), { once: true });
      canvas.srcdoc = canvas.getAttribute("srcdoc")!;
    }));
    expect(atLoad).toEqual({ mark: false, box: false });
  });

  // Frame labels: the app's frameLabels.ts (viewerApp.js) over every frame, in the board's unscaled layer.
  const frameLabelOf = (frame: Frame, text: string) => frame.locator("#frame-labels .frame-label", { hasText: text });
  const shownLabels = (frame: Frame) => frame.locator("#frame-labels .frame-label:not([hidden])").evaluateAll(nodes => nodes.map(node => [node.textContent, node.classList.contains("playable")]));
  const labelClass = (frame: Frame, text: string) => frameLabelOf(frame, text).evaluate(el => [...el.classList].filter(name => name === "selected" || name === "hover").join(" "));
  const scrollOf = (frame: Frame) => frame.locator("#board").evaluate(board => [board.scrollLeft, board.scrollTop]);

  test("an offscreen frame label becomes selectable after the viewer scrolls to its frame", async () => {
    const frame = await openCanvas('<section data-doan-frame="first" style="height:200px">First</section><section data-doan-frame="far" style="margin-top:3000px;height:200px">Far</section>', 320);
    const label = frameLabelOf(frame, "2. far");
    expect(await label.isHidden()).toBe(true);
    await frame.locator("#drawer-button").click();
    await frame.locator("#drawer-list [role=option]").nth(1).click();
    await expect.poll(() => label.isVisible()).toBe(true);
    const before = await scrollOf(frame);
    expect(before[1]).toBeGreaterThan(2000);
    await label.click();
    await expect.poll(() => labelClass(frame, "2. far")).toContain("selected");
    expect(await scrollOf(frame)).toEqual(before);
    expect(await frame.locator("#size-label").textContent()).toBe("320 × 200");
  });

  test("each top-level frame has its drawer row's words in a label just above its top-left corner, and a press selects that frame", async () => {
    const frame = await openCanvas(`${playBoard}<section data-doan-frame="narrow" style="width:40px;height:40px"></section>`, 320);
    // Nested Row (1.1) and Card (4.1) sit 20 px inside their parents, so their labels would overlap their parents' and are
    // left out; top-level frames take the board's hierarchical numbers; Cart and Payment carry the drawer's Play mark; a frame narrower than 56 px on screen has none.
    expect(await shownLabels(frame)).toEqual([["1. Cart", true], ["2. Payment", true], ["3. Bad", false], ["4. Screen", false], ["5. Plain", false]]);
    expect(await frameLabelOf(frame, "6. narrow").isHidden()).toBe(true);
    expect(await frameLabelOf(frame, "1.1. Row").isHidden()).toBe(true);
    expect(await frameLabelOf(frame, "4.1. Card").isHidden()).toBe(true);
    expect(await frame.locator("#frame-labels").getAttribute("aria-hidden")).toBe("true");
    expect(await frame.locator("#frame-labels [tabindex]").count()).toBe(0);
    // Cart is at the canvas's top left, Payment 200 canvas px below it. Read in the page: a box Playwright reads inside the
    // scaled canvas iframe leaves the scale out.
    const placed = async () => {
      const boxes = await frame.evaluate(() => {
        const canvas = document.getElementById("canvas")!.getBoundingClientRect();
        const scale = canvas.width / document.getElementById("canvas")!.offsetWidth;
        const tags = [...document.querySelectorAll("#frame-labels .frame-label:not([hidden])")].slice(0, 2).map(el => el.getBoundingClientRect());
        return { canvas: { left: canvas.left, top: canvas.top }, scale, tags: tags.map(tag => ({ left: tag.left, bottom: tag.bottom, height: tag.height })) };
      });
      for (const [index, y] of [[0, 0], [1, 200]] as const) {
        expect(boxes.tags[index]!.left).toBeCloseTo(boxes.canvas.left, 1);
        expect(boxes.tags[index]!.bottom).toBeCloseTo(boxes.canvas.top + y * boxes.scale - 6, 1);
        expect(boxes.tags[index]!.height).toBe(16);
      }
    };
    await placed();
    // A zoom keeps the label's size and moves it with its frame.
    await frame.locator("#zoom-out").click();
    await expect.poll(() => frame.locator("#zoom-value").textContent()).not.toBe("100%");
    await placed();
    await frame.locator("#board").press("Shift+Digit0");
    const view = await scrollOf(frame);
    await frameLabelOf(frame, "2. Payment").click();
    await expect.poll(() => reason(frame)).toBe("Play “Payment”");
    expect(await frame.locator("#size-label").textContent()).toBe("320 × 200");
    // The pointer is still on it, so it shows the hover too.
    await expect.poll(() => labelClass(frame, "2. Payment")).toBe("selected hover");
    expect(await frame.evaluate(() => document.activeElement?.id)).toBe("board");
    expect(await scrollOf(frame)).toEqual(view);
    // Esc once leaves a top-level frame.
    await frame.page().keyboard.press("Escape");
    await frame.locator("#selection-box").waitFor({ state: "hidden" });
    expect(await labelClass(frame, "2. Payment")).toBe("hover");
    // ⌘ and Shift press as a plain press does; an element inside a frame does not select its label.
    await frameLabelOf(frame, "1. Cart").click({ modifiers: ["Meta"] });
    await expect.poll(() => labelClass(frame, "1. Cart")).toBe("selected hover");
    await frameLabelOf(frame, "3. Bad").click({ modifiers: ["Shift"] });
    await expect.poll(() => labelClass(frame, "3. Bad")).toBe("selected hover");
    await selectDirect(frame, '[data-doan-id="buy"]');
    await expect.poll(() => frame.locator("#size-label").textContent()).toBe("120 × 40");
    expect(await frame.locator("#frame-labels .frame-label.selected").count()).toBe(0);
  });

  test("the labels of a frame that shares its id and of one whose id is cut select their own frames", async () => {
    const cut = "c".repeat(250);
    const frame = await openCanvas(`<section data-doan-frame="dup" data-doan-title="A" style="height:100px"></section><section data-doan-frame="dup" data-doan-title="B" style="height:150px"></section><section data-doan-frame="${cut}" style="height:170px"></section>`, 320);
    await frameLabelOf(frame, "2. B").click();
    await expect.poll(() => frame.locator("#size-label").textContent()).toBe("320 × 150");
    await expect.poll(() => frame.locator("#frame-labels .frame-label").evaluateAll(nodes => nodes.map(node => node.classList.contains("selected")))).toEqual([false, true, false]);
    const cutLabel = frame.locator("#frame-labels .frame-label").nth(2);
    expect(await cutLabel.textContent()).toBe(`3. ${"c".repeat(200)}`);
    // The cut name ends in an ellipsis inside the frame's width.
    expect(await cutLabel.evaluate(el => el.getBoundingClientRect().width)).toBeLessThanOrEqual(320);
    await cutLabel.click();
    await expect.poll(() => frame.locator("#size-label").textContent()).toBe("320 × 170");
    await expect.poll(() => frame.locator("#frame-labels .frame-label").evaluateAll(nodes => nodes.map(node => node.classList.contains("selected")))).toEqual([false, false, true]);
  });

  test("in Hand a label takes no press: a drag over it pans the board and a click selects nothing", async () => {
    const frame = await openCanvas('<section data-doan-frame="cart" data-doan-title="Cart" style="height:200px"></section><section data-doan-frame="pay" data-doan-title="Payment" style="height:900px"></section>', 320);
    await frame.locator("#board").evaluate(board => { board.scrollTop = 0; });
    await frame.locator('[data-tool="hand"]').click();
    const tag = frameLabelOf(frame, "2. Payment");
    expect(await tag.evaluate(el => getComputedStyle(el).pointerEvents)).toBe("none");
    const box = (await tag.boundingBox())!;
    const before = await scrollOf(frame);
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 10, box.y + 8);
    await mouse.down();
    await mouse.move(box.x + 10, box.y - 92, { steps: 4 });
    await mouse.up();
    await expect.poll(() => scrollOf(frame)).not.toEqual(before);
    const after = (await tag.boundingBox())!;
    await mouse.click(after.x + 10, after.y + 8);
    // The inspector's next opening answers after any selection the click asked for.
    await showInspector(frame);
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
  });

  test("a right, Ctrl or Option press and a drag on a label select nothing", async () => {
    const frame = await openCanvas(twoFrames, 320);
    const tag = frameLabelOf(frame, "2. Payment");
    await tag.click({ button: "right" });
    await tag.click({ modifiers: ["Control"] });
    await tag.click({ modifiers: ["Alt"] });
    const box = (await tag.boundingBox())!;
    const before = await scrollOf(frame);
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 10, box.y + 8);
    await mouse.down();
    await mouse.move(box.x + 40, box.y + 8, { steps: 4 });
    await mouse.move(box.x + 10, box.y + 8, { steps: 4 });
    await mouse.up();
    expect(await scrollOf(frame)).toEqual(before);
    await showInspector(frame);
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
    expect(await frame.locator("#selection-box").isHidden()).toBe(true);
  });

  // In Chrome and WebKit the canvas iframe takes a label drag's release over it, so the page never hears it. The test
  // browser hands it to the page, so the press and the drag are made up here, with the real mouse's pointer id, and the
  // release never comes.
  test("a label drag let go over the canvas leaves the next click on the page working", async () => {
    const frame = await openCanvas(twoFrames, 320);
    const mouse = frame.page().mouse;
    const pointerId = frame.evaluate(() => new Promise<number>(resolve => { addEventListener("pointermove", event => resolve(event.pointerId), { once: true, capture: true }); }));
    const zoom = (await frame.locator("#zoom-value").boundingBox())!;
    await mouse.move(zoom.x + 2, zoom.y + 2);
    await mouse.move(zoom.x + 4, zoom.y + 4);
    await frame.evaluate(id => {
      const tag = [...document.querySelectorAll("#frame-labels .frame-label")].find(el => el.textContent === "2. Payment")!;
      const box = tag.getBoundingClientRect();
      const canvas = document.getElementById("canvas")!.getBoundingClientRect();
      const event = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "mouse", isPrimary: true, button: type === "pointerdown" ? 0 : -1, buttons: 1, clientX: x, clientY: y });
      tag.dispatchEvent(event("pointerdown", box.left + 10, box.top + 8));
      tag.dispatchEvent(event("pointermove", box.left + 10, canvas.top + 40));
    }, await pointerId);
    await frame.locator('[data-tool="hand"]').click();
    await expect.poll(() => frame.locator('[data-tool="hand"]').getAttribute("aria-pressed")).toBe("true");
    await frame.locator('[data-tool="select"]').click();
    await showInspector(frame);
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
  });

  test("the label of a frame on the canvas's top edge lies above the canvas, outside the overlay's clip, and takes the press", async () => {
    const frame = await openCanvas(compactCart, 320);
    const geometry = await frame.evaluate(() => {
      const box = (el: Element) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      };
      const tag = document.querySelector("#frame-labels .frame-label")!;
      const rect = tag.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return { tag: box(tag), canvas: box(document.getElementById("canvas")!), clip: box(document.getElementById("inspect-marks")!), board: box(document.getElementById("board")!),
        inOverlay: tag.closest(".vw-overlay") !== null, hit: hit !== null && tag.contains(hit) };
    });
    expect(geometry.tag.bottom).toBeCloseTo(geometry.canvas.top - 6, 1);
    expect(geometry.tag.top).toBeLessThan(geometry.clip.top);
    expect(geometry.tag.top).toBeGreaterThanOrEqual(geometry.board.top);
    expect(geometry.inOverlay).toBe(false);
    expect(geometry.hit).toBe(true);
    await frameLabelOf(frame, "1. Cart").click();
    await expect.poll(() => labelClass(frame, "1. Cart")).toBe("selected hover");
  });

  test("hover goes both ways: a label shows its frame's hover mark, and the pointer on a frame marks its label", async () => {
    const frame = await openCanvas(twoFrames, 320);
    const mark = frame.locator("#hover-mark");
    await frameLabelOf(frame, "2. Payment").hover();
    await expect.poll(() => mark.isVisible()).toBe(true);
    expect(await mark.evaluate(el => [(el as HTMLElement).style.top, (el as HTMLElement).style.width, (el as HTMLElement).style.height])).toEqual(["600px", "320px", "600px"]);
    expect(await labelClass(frame, "2. Payment")).toBe("hover");
    await pointAt(canvasOf(frame).locator('[data-doan-frame="cart"]'), { x: 40, y: 40 });
    await expect.poll(() => labelClass(frame, "1. Cart")).toBe("hover");
    expect(await labelClass(frame, "2. Payment")).toBe("");
    // A selected frame's label shows no hover mark.
    await frameLabelOf(frame, "1. Cart").click();
    await expect.poll(() => labelClass(frame, "1. Cart")).toContain("selected");
    await frameLabelOf(frame, "1. Cart").hover({ position: { x: 4, y: 4 } });
    await expect.poll(() => mark.isHidden()).toBe(true);
  });

  // Form (1.1) and Done (1.2) sit 40 px inside Survey, leaving their labels room above them at 100 %.
  const nestedBoard = '<section data-doan-frame="survey" data-doan-title="Survey" style="height:400px;padding:40px 20px;box-sizing:border-box"><div data-doan-frame="form" data-doan-title="Form" style="width:200px;height:120px">Form</div><div data-doan-frame="done" data-doan-title="Done" style="width:200px;height:120px;margin-top:40px">Done</div></section><section data-doan-frame="home" data-doan-title="Home" style="height:200px">Home</section>';

  test("a nested frame has its own label: hovering it draws that frame's hover mark, not its parent's, and a press selects it", async () => {
    const frame = await openCanvas(nestedBoard, 320);
    expect(await shownLabels(frame)).toEqual([["1. Survey", false], ["1.1. Form", false], ["1.2. Done", false], ["2. Home", false]]);
    const mark = frame.locator("#hover-mark");
    await frameLabelOf(frame, "1.1. Form").hover();
    await expect.poll(() => mark.isVisible()).toBe(true);
    // The click-step target here would be Survey; the label names Form itself.
    expect(await mark.evaluate(el => [(el as HTMLElement).style.left, (el as HTMLElement).style.top, (el as HTMLElement).style.width, (el as HTMLElement).style.height])).toEqual(["20px", "40px", "200px", "120px"]);
    expect(await labelClass(frame, "1.1. Form")).toBe("hover");
    expect(await labelClass(frame, "1. Survey")).toBe("");
    await frameLabelOf(frame, "1.2. Done").hover();
    await expect.poll(() => mark.evaluate(el => (el as HTMLElement).style.top)).toBe("200px");
    expect(await labelClass(frame, "1.2. Done")).toBe("hover");
    await frameLabelOf(frame, "1.1. Form").click();
    await expect.poll(() => labelClass(frame, "1.1. Form")).toBe("selected hover");
    expect(await frame.locator("#size-label").textContent()).toBe("200 × 120");
    expect(await labelClass(frame, "1. Survey")).toBe("");
  });

  test("the frame drawer indents a nested frame's row and numbers it in its depth's column, as the app's drawer; a flat canvas's rows stay as they were", async () => {
    const rowsOf = async (frame: Frame) => {
      await frame.locator("#drawer-button").click();
      const rows = await frame.locator("#drawer-list [role=option]").evaluateAll(nodes => nodes.map(node => [`${node.querySelector(".doan-frame-num")!.textContent}${node.childNodes[1]!.textContent}${node.querySelector(".doan-frame-name")!.textContent}`, node.querySelector(".doan-frame-num")!.className, getComputedStyle(node).paddingInlineStart, (node as HTMLElement).style.getPropertyValue("--frame-depth")]));
      return rows;
    };
    const flat = await openCanvas(twoFrames, 320);
    expect(await rowsOf(flat)).toEqual([["1 Cart", "doan-frame-num", "12px", ""], ["2 Payment", "doan-frame-num", "12px", ""]]);
    const deep = '<section data-doan-frame="a" style="height:300px;padding:40px"><div data-doan-frame="b" style="padding:40px"><div data-doan-frame="c" style="padding:40px"><div data-doan-frame="d" style="padding:40px"><div data-doan-frame="e" style="height:40px"></div></div></div></div></section>';
    const frame = await openCanvas(nestedBoard + deep, 320);
    expect(await rowsOf(frame)).toEqual([
      ["1 Survey", "doan-frame-num", "12px", ""], ["1.1 Form", "doan-frame-num seg-2", "36px", "1"], ["1.2 Done", "doan-frame-num seg-2", "36px", "1"], ["2 Home", "doan-frame-num", "12px", ""],
      ["3 a", "doan-frame-num", "12px", ""], ["3.1 b", "doan-frame-num seg-2", "36px", "1"], ["3.1.1 c", "doan-frame-num seg-3", "60px", "2"], ["3.1.1.1 d", "doan-frame-num seg-4", "84px", "3"], ["3.1.1.1.1 e", "doan-frame-num seg-4", "84px", "4"],
    ]);
    // A row moves to its frame; the button then names the innermost frame at the centre with its hierarchical number.
    await frame.locator("#drawer-list [role=option]").nth(1).click();
    await expect.poll(() => frame.locator("#drawer-button").getAttribute("aria-label")).toBe("Frame 1.1: Form");
    expect(await frame.locator("#drawer-button").textContent()).toContain("1.1. Form");
  });

  test("Option over a label measures from the selection to its frame", async () => {
    const frame = await openCanvas(playBoard, 320);
    await selectDirect(frame, '[data-doan-id="buy"]');
    await frame.locator("#selection-box").waitFor();
    await frame.page().keyboard.down("Alt");
    try {
      await frameLabelOf(frame, "2. Payment").hover();
      await frame.locator("#measure").waitFor();
      const lines = appMeasureLines({ x: 20, y: 20, width: 120, height: 40 }, { x: 0, y: 200, width: 320, height: 200 }).filter(line => !line.dashed);
      expect(await frame.locator("#measure .measure-label:not([hidden])").allTextContents()).toEqual(lines.map(line => String(line.to - line.from)));
      expect(await frame.locator("#hover-mark").getAttribute("class")).toContain("measuring");
    } finally { await frame.page().keyboard.up("Alt"); }
    await frame.locator("#measure").waitFor({ state: "hidden" });
  });

  test("a label drag dropped on the empty board, or ended with Esc, keeps the selection and the view", async () => {
    const frame = await openCanvas('<section data-doan-frame="a" data-doan-title="A" style="height:120px"></section><section data-doan-frame="b" data-doan-title="B" style="height:120px"></section>', 320);
    await frameLabelOf(frame, "1. A").click();
    await expect.poll(() => labelClass(frame, "1. A")).toContain("selected");
    const mouse = frame.page().mouse;
    const drag = async (escape: boolean) => {
      const before = await scrollOf(frame);
      const box = (await frameLabelOf(frame, "2. B").boundingBox())!;
      await mouse.move(box.x + 4, box.y + 8);
      await mouse.down();
      // Off the canvas, onto the empty board left of it.
      await mouse.move(box.x - 100, box.y + 8, { steps: 5 });
      if (escape) await frame.page().keyboard.press("Escape");
      await mouse.up();
      expect(await scrollOf(frame)).toEqual(before);
    };
    await drag(false);
    expect(await frame.locator("#selection-box").isVisible()).toBe(true);
    await drag(true);
    // The inspector's next opening answers after any step the Esc asked for.
    await showInspector(frame);
    expect(await frame.locator("#selection-box").isVisible()).toBe(true);
    expect(await labelClass(frame, "1. A")).toBe("selected");
    expect(await labelClass(frame, "2. B")).not.toContain("selected");
  });

  // The new document announces itself before its parent hears its load, then holds that load a moment, so the press lands
  // while the labels still show the old geometry and before the inspector has told the new document its epoch.
  const announceReload = () => {
    parent.postMessage({ type: "doan-test-started" }, "*");
    const end = Date.now() + 200;
    while (Date.now() < end) { /* hold the load */ }
  };
  type TestWindow = Window & { doanPressed?: number; doanHeld?: number; doanHold?: MessageEvent[] | null; doanOnHold?: ((event: MessageEvent) => void) | undefined };
  // Runs before shell.js, so its listener comes first: while `doanHold` is a list, the canvas's answers wait in it.
  const holdAnswers = () => {
    const view = window as TestWindow;
    window.addEventListener("message", (event) => {
      const type = (event.data as { type?: string } | null)?.type;
      if (!view.doanHold || (type !== "inspection" && type !== "inspect-pick-done" && type !== "inspect-marks")) return;
      event.stopImmediatePropagation();
      view.doanHold.push(event);
      view.doanOnHold?.(event);
    });
  };
  // A whole press of a label, as a pointer makes it: down, up on the label, click.
  const pressLabel = (label: Element) => {
    label.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
    label.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
    label.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
  };
  // Loads the canvas again with `srcdoc(old)` and presses the second label once the new document has started. With
  // `hold` (the page opened with holdAnswers), it first presses the first label, starts the load once the old document
  // has answered, and holds that answer until after the second press.
  const pressDuringReload = (frame: Frame, srcdoc: (old: string) => string, hold = false) => frame.evaluate(([source, holding, pressSource]) => {
    const view = window as TestWindow;
    const press = (0, eval)(pressSource) as (label: Element) => void;
    const canvas = document.getElementById("canvas") as HTMLIFrameElement;
    const labels = document.querySelectorAll("#frame-labels .frame-label");
    const reload = () => { canvas.srcdoc = (0, eval)(source)(canvas.getAttribute("srcdoc")!); };
    view.doanPressed = 0;
    view.doanHeld = 0;
    const started = (event: MessageEvent) => {
      if ((event.data as { type?: string } | null)?.type !== "doan-test-started" || event.source !== canvas.contentWindow) return;
      window.removeEventListener("message", started);
      press(labels[1]!);
      view.doanPressed!++;
      const held = view.doanHold ?? [];
      view.doanHold = null;
      view.doanHeld = held.length;
      for (const event of held) window.dispatchEvent(new MessageEvent("message", { data: event.data, origin: event.origin, source: event.source }));
    };
    window.addEventListener("message", started);
    if (!holding) {
      reload();
      return;
    }
    view.doanOnHold = (event) => {
      if ((event.data as { type?: string } | null)?.type !== "inspection") return;
      view.doanOnHold = undefined;
      reload();
    };
    view.doanHold = [];
    press(labels[0]!);
  }, [srcdoc.toString(), hold, pressLabel.toString()] as const);
  const pressed = (frame: Frame) => frame.evaluate(() => [(window as TestWindow).doanPressed, (window as TestWindow).doanHeld]);

  test("a label pressed while the same canvas loads again selects its frame once the new document has it", async () => {
    const frame = await openCanvas(twoFrames, 320, undefined, announceReload);
    await pressDuringReload(frame, (old) => old);
    await expect.poll(() => pressed(frame)).toEqual([1, 0]);
    await expect.poll(() => labelClass(frame, "2. Payment")).toBe("selected");
    expect(await frame.locator("#size-label").textContent()).toBe("320 × 600");
  });

  test("an answer to an earlier press that arrives after a label pressed during a reload leaves that press waiting", async () => {
    const frame = await openCanvas(twoFrames, 320, holdAnswers, announceReload);
    await pressDuringReload(frame, (old) => old, true);
    await expect.poll(() => pressed(frame)).toEqual([1, expect.any(Number)]);
    // The old document answered the first press, and that answer reached the page only after the second press.
    expect((await pressed(frame))[1]).toBeGreaterThan(0);
    await expect.poll(() => labelClass(frame, "2. Payment")).toBe("selected");
  });

  test("a label pressed while the canvas loads again changes nothing when the new document lacks its frame", async () => {
    const frame = await openCanvas(twoFrames, 320, undefined, announceReload);
    await pressDuringReload(frame, (old) => old.replace('data-doan-frame="pay" data-doan-title="Payment"', 'data-doan-frame="other" data-doan-title="Other"'));
    await expect.poll(() => pressed(frame)).toEqual([1, 0]);
    await frameLabelOf(frame, "2. Other").waitFor();
    await showInspector(frame);
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
    expect(await frame.locator("#frame-labels .frame-label.selected").count()).toBe(0);
  });

  test("a press whose frame is gone ends there: a later, separate load with that frame again selects nothing", async () => {
    const frame = await openCanvas(twoFrames, 320);
    const canvas = frame.childFrames()[0]!;
    // The canvas renames Payment and tells the page at once, before its next layout reaches the page.
    await frame.evaluate((pressSource) => {
      const press = (0, eval)(pressSource) as (label: Element) => void;
      window.addEventListener("message", function renamed(event) {
        if ((event.data as { type?: string } | null)?.type !== "doan-test-renamed") return;
        window.removeEventListener("message", renamed);
        press(document.querySelectorAll("#frame-labels .frame-label")[1]!);
        (window as TestWindow).doanPressed = 1;
      });
    }, pressLabel.toString());
    await canvas.evaluate(() => {
      const view = window as Window & { doanPicks?: number };
      view.doanPicks = 0;
      addEventListener("message", (event) => { if ((event.data as { type?: string } | null)?.type === "inspect-pick-frame") view.doanPicks!++; });
      const pay = document.querySelector('[data-doan-frame="pay"]')!;
      pay.setAttribute("data-doan-frame", "renamed");
      pay.setAttribute("data-doan-title", "Renamed");
      parent.postMessage({ type: "doan-test-renamed" }, "*");
    });
    await expect.poll(() => canvas.evaluate(() => (window as Window & { doanPicks?: number }).doanPicks)).toBe(1);
    // The renaming layout came, and the press still has no frame.
    await frameLabelOf(frame, "2. Renamed").waitFor();
    expect(await frame.locator("#frame-labels .frame-label.selected").count()).toBe(0);
    // A separate load of the original document, where the second frame is "pay" again.
    await frame.evaluate(() => {
      const element = document.getElementById("canvas") as HTMLIFrameElement;
      element.srcdoc = element.getAttribute("srcdoc")!;
    });
    await frameLabelOf(frame, "2. Payment").waitFor();
    // The inspector's next opening answers after anything the new layout sent.
    await showInspector(frame);
    expect(await frame.locator("#inspect-empty").isVisible()).toBe(true);
    expect(await frame.locator("#frame-labels .frame-label.selected").count()).toBe(0);
  });

  test("a label's hover mark is the frame's visible box, as a hover inside the canvas draws it", async () => {
    const frame = await openCanvas('<div style="width:120px;overflow:hidden"><section data-doan-frame="wide" data-doan-title="Wide" style="width:320px;height:100px"></section></div><section data-doan-frame="next" data-doan-title="Next" style="height:200px"></section>', 320);
    const mark = frame.locator("#hover-mark");
    const box = () => mark.evaluate(el => (el as HTMLElement).hidden ? null : [(el as HTMLElement).style.left, (el as HTMLElement).style.top, (el as HTMLElement).style.width, (el as HTMLElement).style.height]);
    // First another frame's mark, so the label's mark below is a fresh one.
    await pointAt(canvasOf(frame).locator('[data-doan-frame="next"]'), { x: 20, y: 20 });
    await expect.poll(box).toEqual(["0px", "100px", "320px", "200px"]);
    await frameLabelOf(frame, "1. Wide").hover();
    await expect.poll(() => labelClass(frame, "1. Wide")).toBe("hover");
    await expect.poll(box).toEqual(["0px", "0px", "120px", "100px"]);
    // The same box as a hover inside the canvas.
    await pointAt(canvasOf(frame).locator('[data-doan-frame="wide"]'), { x: 20, y: 20 });
    await expect.poll(box).toEqual(["0px", "0px", "120px", "100px"]);
  });

  test("a press that leaves its label by a few px and lets go on the board ends there: Esc and the next tool press still work", async () => {
    const frame = await openCanvas('<section data-doan-frame="a" data-doan-title="A" style="height:120px"></section><section data-doan-frame="b" data-doan-title="B" style="height:120px"></section>', 320);
    await frameLabelOf(frame, "2. B").click();
    await expect.poll(() => labelClass(frame, "2. B")).toContain("selected");
    // A's label is on the canvas's top edge, so 3 px above it is the empty board.
    const box = (await frameLabelOf(frame, "1. A").boundingBox())!;
    const mouse = frame.page().mouse;
    await mouse.move(box.x + 6, box.y + 1);
    await mouse.down();
    await mouse.move(box.x + 6, box.y - 2);
    await mouse.up();
    // Neither a press of A nor a press of the board.
    expect(await frame.locator("#selection-box").isVisible()).toBe(true);
    expect(await labelClass(frame, "1. A")).not.toContain("selected");
    // The pointer moves on with no button held; nothing is left to call it a drag.
    await mouse.move(box.x + 60, box.y - 40, { steps: 4 });
    await frame.locator("#board").focus();
    await frame.page().keyboard.press("Escape");
    await frame.locator("#selection-box").waitFor({ state: "hidden" });
    await frame.locator('[data-tool="hand"]').click();
    expect(await frame.locator('[data-tool="hand"]').getAttribute("aria-pressed")).toBe("true");
  });

  test("at 56 px a four-digit number and the Play icon stay whole; only the name is cut", async () => {
    const before = Array.from({ length: 999 }, (_, i) => `<i data-doan-frame="n${i}" style="display:block;width:0;height:0"></i>`).join("");
    const frame = await openCanvas(`${before}<section data-doan-frame="last" data-doan-title="A long frame name" data-doan-prototype="56x40" style="width:56px;height:40px"></section>`, 320);
    const tag = frameLabelOf(frame, "1000. A long frame name");
    await tag.waitFor();
    const parts = await tag.evaluate(el => {
      const box = el.getBoundingClientRect();
      const part = (selector: string) => {
        const node = el.querySelector(selector) as HTMLElement | null;
        if (node === null) return null;
        const rect = node.getBoundingClientRect();
        return { text: node.textContent, cut: node.scrollWidth > node.clientWidth, inside: rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5 };
      };
      return { width: box.width, play: part(".frame-label-play"), number: part(".frame-label-num"), name: part(".frame-label-text") };
    });
    expect(parts.width).toBeCloseTo(56, 1);
    expect(parts.play?.inside).toBe(true);
    expect(parts.number).toEqual({ text: "1000. ", cut: false, inside: true });
    expect(parts.name).toMatchObject({ text: "A long frame name", cut: true, inside: true });
  });

  test("the size bubble lies over a label it covers", async () => {
    const frame = await openCanvas('<section data-doan-frame="a" data-doan-title="A" style="height:120px"></section><section data-doan-frame="b" data-doan-title="Billing address and payment method" style="height:120px;margin-top:20px"></section>', 320);
    await frameLabelOf(frame, "1. A").click();
    await frame.locator("#selection-box").waitFor();
    // Paint order: the bubble's own box passes presses through (only its buttons take them), so it is hit-tested as if it took them.
    const order = await frame.evaluate(() => {
      const bubble = document.getElementById("size-bubble")!;
      bubble.style.pointerEvents = "auto";
      const one = bubble.getBoundingClientRect();
      const two = document.querySelectorAll("#frame-labels .frame-label")[1]!.getBoundingClientRect();
      // The middle of the overlap, clear of the bubble's rounded corners.
      const left = Math.max(one.left, two.left), right = Math.min(one.right, two.right), top = Math.max(one.top, two.top), bottom = Math.min(one.bottom, two.bottom);
      const overlaps = left < right && top < bottom;
      const x = (left + right) / 2, y = (top + bottom) / 2;
      const hit = document.elementFromPoint(x, y);
      return { overlaps, bubble: hit !== null && bubble.contains(hit) };
    });
    expect(order).toEqual({ overlaps: true, bubble: true });
  });
});

// viewerApp.js is viewerInspect.mjs's bundle of the app's own TypeScript, never a copy. These pin what it exports
// and that it answers as the app does; `--check` pins that it is current.

type ViewerApp = Record<string, any>;
const generated = (): ViewerApp => runInNewContext(`${viewerAppJs}\nviewerApp`, {}) as ViewerApp;

interface LinkPlacement { name: string; html: string; frames: { id: string; prototype: string | null }[]; gotos: { value: string; frames: string[] }[]; groups: string[][] }
const linkFixture = JSON.parse(readFileSync(new URL("../../../schema/fixtures/prototype-links/cases.json", import.meta.url), "utf8")) as { groups: LinkPlacement[]; placements: LinkPlacement[] };
const markFixture = JSON.parse(readFileSync(new URL("../../../schema/fixtures/prototype-mark/cases.json", import.meta.url), "utf8")) as { placements: { name: string; html: string; frames: { id: string; prototype: string | null }[] }[] };

// A board state the viewer builds for the app's prototypePlay.ts: no picking or capture, the canvas file as the open
// row, the layout's frames and links, and the selection's nearest frame.
const boardState = (frames: PlayInput["frames"], selection: { kind: "frame" | "element"; id: string; index?: number } | null, gotos: { value: string; frame?: number }[] = [], shown = true): PlayState => {
  const view = selection === null ? null : { frame: { id: selection.id }, ...(selection.kind === "element" ? { element: {} } : {}), ...(selection.index === undefined ? {} : { frameIndex: selection.index }) };
  return {
    open: { folder: "", row: { path: "checkout.html" } }, status: null, picking: false, capturing: false,
    selection: view, selections: view === null ? [] : [view],
    layout: shown ? { frames, gotos } : null,
  } as unknown as PlayState;
};

// The frame labels are the app's frameLabels.ts through viewerApp.js, drawn on the board only.
describe("frame labels in the exported viewer", () => {
  test("viewerApp.js answers as the app's frameLabels.ts", () => {
    const app = generated();
    const frames = [
      { id: "a", title: "A", prototype: "320x200", x: 0, y: 0, width: 320, height: 200 },
      { id: "b", title: "  ", x: 0, y: 10, width: 100, height: 50, parent: 0 },
      { id: "", x: 0, y: 300, width: 40, height: 40 },
      { id: "c".repeat(200), cut: true, prototype: "10x10", x: 0, y: 400, width: 320, height: 100 },
      { id: "a", title: "Again", x: 400, y: 0, width: 200, height: 100 },
    ];
    const labels = appLabelTargets(frames as never);
    expect(app.labelTargets(frames)).toEqual(labels);
    expect(labels.map(label => [label.index, label.number])).toEqual([[0, "1"], [1, "1.1"], [2, "2"], [3, "3"], [4, "4"]]);
    for (const view of [{ x: 0, y: 0, scale: 1 }, { x: 0, y: 40, scale: 0.6 }, { x: 0, y: 200, scale: 3 }]) {
      expect(app.labelPlacements(labels, view, { width: 800, height: 600 }), JSON.stringify(view)).toEqual(appLabelPlacements(labels, view, { width: 800, height: 600 }));
    }
    for (const label of labels) {
      expect(app.labelText(label)).toBe(appLabelText(label));
      expect(app.labelParts(label)).toEqual(appLabelParts(label));
      for (const view of [{ x: 0, y: 0, scale: 1 }, { x: 240, y: 80, scale: 0.25 }, { x: -10, y: 5, scale: 2 }, { x: 32, y: 80, scale: 0.05 }]) {
        expect(app.labelPlacement(label.frame, view), JSON.stringify(view)).toEqual(appLabelPlacement(label.frame, view));
      }
      expect(app.labelPress(label, "select")).toEqual(appLabelPress(label, "select"));
      for (const selection of [null, { frame: { id: label.frame.id }, frameIndex: label.index }, { frame: { id: label.frame.id }, frameIndex: label.index, element: {} }, { frame: { id: "other" }, frameIndex: label.index }]) {
        for (const hovered of [null, label.index, label.index + 1]) {
          const input = { selection: selection === null ? [] : [selection], hovered, marked: [] };
          expect(app.labelState(label, input)).toEqual(appLabelState(label, input as never));
        }
      }
    }
    for (const list of [[], frames, frames.map(frame => ({ ...frame, width: 0, height: 0 }))]) expect(app.labelsMeasured(list)).toBe(appLabelsMeasured(list as never));
    for (const to of [{ x: 4, y: 0 }, { x: 3, y: 3 }, { x: 0, y: 5 }]) expect(app.labelDragging({ x: 0, y: 0 }, to)).toBe(appLabelDragging({ x: 0, y: 0 }, to));
  });

  test("the page code copies none of them by hand", () => {
    for (const name of ["labelTargets", "labelParts", "labelText", "labelPlacement", "labelPlacements", "labelsMeasured", "labelPress", "labelState", "labelDragging", "frameNumbers", "frameDepths", "numberColumn"]) {
      expect(shellJs + lib + shellInspectScripts.replace(viewerAppJs, ""), name).not.toMatch(new RegExp(`function ${name}\\b|const ${name} =`));
    }
  });

  test("the prototype file, the player and the player window's markup draw none", () => {
    const template = /<template id="player">[\s\S]*?<\/template>/.exec(shellHtml)?.[0] ?? "";
    expect(template).not.toBe("");
    for (const [name, source] of Object.entries({ "prototype.html": protoHtml, "prototype.css": protoCss, "prototype.js": protoJs, "player.js": playerJs, "player template": template })) {
      expect(source, name).not.toBe("");
      expect(source, name).not.toMatch(/frame-label|labelTargets|labelText|labelPlacement/);
    }
  });

  test("the label is plain text as in the app: faint ink at rest, accent ink hovered or selected, no fill, ring or padding", () => {
    expect(declarations(shellCss, ".frame-label")).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(?:background|box-shadow|outline|border|border-radius|padding)\b/)]));
    expect(declarations(shellCss, ".frame-label")).toContain("color: var(--text-disabled)");
    expect(declarations(shellCss, ".frame-label:is(.hover, .selected)")).toEqual(["color: var(--text-accent)"]);
    expect(shellCss).not.toMatch(/\.frame-label[^{]*\{[^}]*(?:background|box-shadow)/);
  });

  test("forced colours keep the system colours and Highlight ink for a hovered or selected label", () => {
    expect(forcedColours(shellCss, ".frame-label:is(.hover, .selected)")).toEqual(["forced-color-adjust: none", "color: Highlight"]);
  });

  test("the labels' layer is unscaled, before the size bubble and the measurement, and Hand's board takes their press", () => {
    const spacer = /<div class="spacer" id="spacer">[\s\S]*?<\/main>/.exec(shellHtml)![0];
    const at = (needle: string) => spacer.indexOf(needle);
    expect(at('id="frame-labels"')).toBeGreaterThan(at('id="inspect-marks"'));
    expect(at('id="frame-labels"')).toBeLessThan(at('id="selection-box"'));
    expect(at('id="frame-labels"')).toBeLessThan(at('id="measure"'));
    // Outside the scaled stage: the stage closes right before the layer.
    expect(spacer.slice(0, at('id="frame-labels"'))).toMatch(/<\/div><\/div><div class="vw-labels" $/);
    expect(declarations(shellCss, ".board[data-pan] .frame-label")).toEqual(["pointer-events: none"]);
  });
});

describe("viewerApp.js: the app's judgments, generated", () => {
  test("it exists, loads with no globals and exports exactly the judgments the viewer uses", () => {
    expect(viewerAppJs.startsWith("// Generated by app/scripts/viewerInspect.mjs.\n")).toBe(true);
    const app = generated();
    for (const name of ["PLAY_REASONS", "playability", "playableFrames", "linkGroups", "recordEntry", "stepHistory", "canStep", "EMPTY_HISTORY",
      "prototypeViewportBox", "prototypeHeaderRows", "groupDrawer", "drawerOrder", "drawerKey", "focusedRowAfter", "bubbleItems", "measureLines", "canvasPlayability", "playTooltip", "sizeBubblePlay", "playDrawer", "drawerPlayRequest", "playRequest", "sizeLabel",
      "closedFocusTarget", "prototypeScriptSource", "parseRunReport", "parseFramesReport", "parsePrototypeMark", "PROTOTYPE_LOAD_TIMEOUT_MS", "LOADING_LABEL", "RETRY", "CLOSE",
      "windowTitle", "modeTooltip", "drawerGroups", "drawerLabel", "exportAvailability", "linkMove", "TOAST_MS", "initialToastState", "toastState",
      "edgePanVelocity", "clampToArea", "edgePanStep", "stepToFrame"]) {
      expect(app[name], name).toBeDefined();
    }
  });

  // The size bubble always hangs below the selection, as on the canvas page: nothing places it above the selection or
  // over the floating tools.
  test("places the size bubble below the selection only", () => {
    const app = generated();
    for (const name of ["sizeBubblePlace", "canvasBubbleRoom", "SIZE_BUBBLE"]) expect(app[name], name).toBeUndefined();
    expect(shellCss).not.toContain(".dims.above");
    expect(shellJs).not.toMatch(/sizeBubble\.style\.top|" above"/);
  });

  test("the page code copies none of them by hand", () => {
    for (const name of ["playability", "playableFrames", "linkGroups", "groupDrawer", "drawerKey", "bubbleItems", "measureLines", "playTooltip", "sizeBubblePlay", "playDrawer",
      "recordEntry", "stepHistory", "canStep", "prototypeViewportBox", "parseRunReport", "parseFramesReport", "parsePrototypeMark", "drawerGroups", "linkMove", "toastState", "closedFocusTarget", "prototypeScript",
      "edgePanVelocity", "clampToArea", "edgePanStep", "stepToFrame"]) {
      expect(shellJs + playerJs + lib + shellInspectScripts.replace(viewerAppJs, ""), name).not.toMatch(new RegExp(`function ${name}\\b|const ${name} =`));
    }
  });

  test("Play's reasons are the app's, and the one for a canvas with no marked frame names no agent", () => {
    expect(generated().PLAY_REASONS).toEqual(PLAY_REASONS);
    expect(PLAY_REASONS.none).toBe("No frames in this canvas are marked for prototyping.");
    expect(PLAY_REASONS.unavailable).toBe("Play isn’t available while the canvas can’t be shown.");
  });

  test("playability and playableFrames answer as the app's", () => {
    const app = generated();
    const f = (id: string, extra: Partial<PlayInput["frames"][number]> = {}): PlayInput["frames"][number] => ({ id, ...extra });
    const frames = [f("outer", { prototype: "390x844" }), f("inner", { parent: 0 }), f("broken", { prototype: "nope", parent: 0 }), f("dup", { prototype: "1x1" }), f("dup", { prototype: "1x1" }),
      f("x".repeat(200), { prototype: "1x1", cut: true }), f("", { prototype: "1x1" }), f("alone", { prototype: "10x10" }), f("loop", { parent: 9 })];
    const selections: PlayInput["selection"][] = [{ kind: "none" }, { kind: "frame", id: "outer", index: 0 }, { kind: "element", id: "outer", index: 0 }, { kind: "frame", id: "inner", index: 1 },
      { kind: "element", id: "inner", index: 1 }, { kind: "frame", id: "broken", index: 2 }, { kind: "frame", id: "dup", index: 3 }, { kind: "frame", id: "x".repeat(200), index: 5 },
      { kind: "frame", id: "", index: 6 }, { kind: "frame", id: "alone", index: 7 }, { kind: "frame", id: "stale", index: 7 }, { kind: "frame", id: "far" }, { kind: "element", id: "loop", index: 8 }];
    for (const selection of selections) for (const shown of [true, false]) for (const list of [frames, frames.filter(frame => frame.prototype !== "390x844" && frame.id !== "alone")]) {
      const input: PlayInput = { shown, picking: false, capturing: false, selection, frames: list };
      expect(app.playability(input), JSON.stringify(selection)).toEqual(appPlayability(input));
    }
    for (const placement of [...linkFixture.placements, ...markFixture.placements]) {
      const list = placement.frames.map(({ id, prototype }) => prototype === null ? { id } : { id, prototype });
      expect(app.playableFrames(list), placement.name).toEqual(appPlayableFrames(list));
    }
  });

  test("link groups and the play drawer's groups answer as the app's over the shared link fixture", () => {
    const app = generated();
    for (const placement of [...linkFixture.groups, ...linkFixture.placements]) {
      const frames = placement.frames.map(({ id, prototype }) => prototype === null ? { id } : { id, prototype });
      expect(app.linkGroups(frames, placement.gotos), placement.name).toEqual(appLinkGroups(frames, placement.gotos));
      expect(app.linkGroups(frames, placement.gotos), placement.name).toEqual(placement.groups);
      const playable = appPlayableFrames(frames);
      const rows = frames.flatMap((frame, index) => playable[index] ? [{ key: frame.id, id: frame.id, number: String(index + 1), name: frame.id, current: index === 0, mark: frame.prototype! }] : []);
      expect(app.groupDrawer(rows, placement.gotos), placement.name).toEqual(appGroupDrawer(rows, placement.gotos));
    }
  });

  test("the toolbar's tooltip, the bubble's Play and the play drawer answer as the app's prototypePlay.ts", () => {
    const app = generated();
    const frames = [{ id: "cart", title: "Cart", prototype: "390x844" }, { id: "row", parent: 0 }, { id: "pay", prototype: "390x844" }, { id: "bad", title: "Bad", prototype: "0x0" }, { id: "solo", prototype: "1x1" }];
    const gotos = [{ value: "pay", frame: 1 }, { value: "cart", frame: 2 }, { value: "nowhere" }];
    const selections = [null, { kind: "frame" as const, id: "cart", index: 0 }, { kind: "element" as const, id: "row", index: 1 }, { kind: "frame" as const, id: "row", index: 1 },
      { kind: "frame" as const, id: "bad", index: 3 }, { kind: "frame" as const, id: "solo" }];
    for (const selection of selections) for (const shown of [true, false]) {
      const state = boardState(frames, selection, gotos, shown);
      expect(app.playTooltip(state)).toBe(appPlayTooltip(state));
      expect(app.sizeBubblePlay(state)).toBe(appSizeBubblePlay(state));
      expect(app.playRequest(state)).toEqual(appPlayRequest(state));
      for (const playing of [null, { root: "", canvas: { path: "checkout.html" }, frame: "pay" }, { root: "", canvas: { path: "other.html" }, frame: "pay" }]) {
        expect(app.playDrawer(state, playing)).toEqual(appPlayDrawer(state, playing as never));
      }
      for (const id of ["cart", "pay", "bad", "row", "nowhere"]) expect(app.drawerPlayRequest(state, id)).toEqual(appDrawerPlayRequest(state, id));
    }
    expect(appPlayDrawer(boardState(frames, null, gotos), null).label).toBe("Prototype frames in checkout");
  });

  test("the drawer keys answer as the app's", () => {
    const app = generated();
    const rows = [{ key: "a", name: "Alpha", current: false }, { key: "b", name: "Beta", current: true }, { key: "c", name: "Bravo", current: false }];
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End", "Enter", " ", "Tab", "b", "x", "Escape"]) for (const focused of [null, "a", "c"]) {
      const event = { key, metaKey: false, ctrlKey: false, altKey: false };
      expect(app.drawerKey(rows, focused, event, { text: "", at: 0 }, 1000)).toEqual(appDrawerKey(rows, focused, event, { text: "", at: 0 }, 1000));
    }
  });

  test("the size bubble's items and label answer as the app's", () => {
    const app = generated();
    for (const play of [true, false]) for (const inspectorOpen of [true, false]) for (const inspectorFits of [true, false]) {
      expect(app.bubbleItems({ count: 1, play, inspectorOpen, inspectorFits })).toEqual(appBubbleItems({ count: 1, play, inspectorOpen, inspectorFits }));
    }
    for (const rect of [{ x: 0, y: 0, width: 390, height: 520 }, { x: 1, y: 2, width: 10.125, height: 3.333 }]) expect(app.sizeLabel(rect)).toBe(appSizeLabel(rect));
  });

  test("the text drag's edge pan velocity, clamp, step and stop answer as the app's", () => {
    const app = generated();
    const area = { left: 40, top: 100, right: 840, bottom: 500 };
    const pointers = [null, { x: 400, y: 300 }, { x: 839.5, y: 300 }, { x: 40, y: 100 }, { x: 20, y: 600 }, { x: -100, y: -50 }, { x: 900.25, y: 499 }];
    const frames = [null, { left: 0, top: 0, right: 900, bottom: 600 }, { left: 60, top: 120, right: 800, bottom: 480 }];
    for (const pointer of pointers) for (const frame of frames) {
      expect(app.edgePanVelocity(pointer, area, frame)).toEqual(appEdgePanVelocity(pointer, area, frame));
      if (pointer !== null) expect(app.clampToArea(pointer, area)).toEqual(appClampToArea(pointer, area));
    }
    expect(app.edgePanVelocity({ x: 0, y: 0 }, { left: 10, top: 10, right: 10, bottom: 50 }, null)).toEqual(appEdgePanVelocity({ x: 0, y: 0 }, { left: 10, top: 10, right: 10, bottom: 50 }, null));
    for (const elapsed of [0, 8, 16, 33, 200]) expect(app.edgePanStep({ dx: 400, dy: -400 }, elapsed)).toEqual(appEdgePanStep({ dx: 400, dy: -400 }, elapsed));
    for (const step of [{ dx: 6.4, dy: -6.4 }, { dx: -20, dy: 20 }, { dx: 0, dy: 0 }]) for (const frame of frames) {
      expect(app.stepToFrame(step, area, frame)).toEqual(appStepToFrame(step, area, frame));
    }
  });

  test("the Option measurement's lines answer as the app's", () => {
    const app = generated();
    const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
    const pairs = [[r(0, 0, 100, 100), r(150, 20, 50, 50)], [r(0, 0, 100, 100), r(20, 150, 50, 50)], [r(0, 0, 100, 100), r(150, 150, 20, 20)], [r(0, 0, 100, 100), r(10, 10, 20, 20)],
      [r(10, 10, 20, 20), r(0, 0, 100, 100)], [r(0, 0, 100, 100), r(100, 0, 20, 20)], [r(0, 0, 100, 100), r(120, -40, 20, 200)], [r(0, 0, 100, 100), r(0, 0, 100, 100)]];
    for (const [selected, target] of pairs) expect(app.measureLines(selected, target)).toEqual(appMeasureLines(selected!, target!));
  });

  test("the player's history and fit answer as the app's", () => {
    const app = generated();
    const same = (a: string, b: string) => a === b;
    let mine = app.EMPTY_HISTORY;
    let theirs: ReturnType<typeof appRecordEntry<string>> = EMPTY_HISTORY;
    for (const entry of ["a", "b", "b", "c"]) { mine = app.recordEntry(mine, entry, same); theirs = appRecordEntry(theirs, entry, same); }
    expect(mine).toEqual(theirs);
    for (const direction of ["back", "forward"] as const) for (const usable of [() => true, (entry: string) => entry !== "b"]) {
      expect(app.stepHistory(mine, direction, usable)).toEqual(appStepHistory(theirs, direction, usable));
      expect(app.canStep(mine, direction, usable)).toBe(appCanStep(theirs, direction, usable));
    }
    for (const mode of ["fit", "responsive"] as const) for (const panel of [{ width: 800, height: 600 }, { width: 200, height: 900 }]) {
      expect(app.prototypeViewportBox(panel, { width: 390, height: 844 }, mode)).toEqual(appPrototypeViewportBox(panel, { width: 390, height: 844 }, mode));
    }
    for (const width of [300, 424, 900]) expect(app.prototypeHeaderRows(width, 140)).toBe(appPrototypeHeaderRows(width, 140));
  });

  test("the player's run script, report checks, view rules and toast answer as the app's", () => {
    const app = generated();
    // The run script is the app's prototype window script, serialized the same way; only its text differs (minified).
    expect(app.prototypeScriptSource("f", 3, "about:srcdoc")).toMatch(/^\(function [\w$]*\(\w+,\w+,\w+\)\{if\(window===window\.top\|\|/);
    expect(app.prototypeScriptSource("f", 3, "about:srcdoc").endsWith('})("f", 3, "about:srcdoc"); void 0;')).toBe(true);
    expect(appPrototypeScriptSource("f", 3, "about:srcdoc").endsWith('})("f", 3, "about:srcdoc"); void 0;')).toBe(true);
    expect(app.prototypeScriptSource("f", 3, "about:srcdoc")).not.toMatch(/<\/script|<!--/i);
    const reported = [{ id: "home", title: "Home", size: "390x844", index: 0 }, { id: "pay", size: "390x844", index: 2 }];
    const parents = [null, 0, 0];
    const frames = [{ id: "home", title: "Home", size: "390x844", number: "1" }, { id: "pay", size: "390x844", number: "1.2" }];
    const gotos = [{ value: "pay", frames: ["home"] }];
    const reports: unknown[] = [
      { gen: 2, state: "ready", size: "390x844", frames: reported, parents, gotos }, { gen: 2, state: "missing", frames: reported, parents, gotos },
      { gen: 2, state: "unmarked", frames: [], parents: [], gotos: [] }, { gen: 2, state: "ready", size: "0x1", frames: reported, parents, gotos },
      { gen: 2, state: "ready", size: "390x844", frames: reported, parents, gotos, extra: 1 }, { gen: 0, state: "missing", frames: reported, parents, gotos },
      { gen: 2, frames: reported, parents, gotos }, { gen: 2, state: "ready", size: "390x844", frames: [{ ...reported[0], id: "x".repeat(201) }], parents, gotos }, "ready", null,
    ];
    for (const report of reports) {
      expect(app.parseRunReport("prototype", report), JSON.stringify(report)).toEqual(appParseRunReport("prototype", report));
      expect(app.parseFramesReport("prototype", report), JSON.stringify(report)).toEqual(appParseFramesReport("prototype", report));
    }
    for (const mark of ["390x844", "0x1", "390x844\\n", null]) expect(app.parsePrototypeMark(mark)).toEqual(appParsePrototypeMark(mark));
    expect(app.PROTOTYPE_LOAD_TIMEOUT_MS).toBe(PROTOTYPE_LOAD_TIMEOUT_MS);
    expect([app.LOADING_LABEL, app.RETRY, app.CLOSE]).toEqual([LOADING_LABEL, RETRY, CLOSE]);
    const blank = [{ id: "a", title: "", size: "390x844", number: "1" }, { id: "b", title: "  ", size: "390x844", number: "2" }, { id: "c", title: " C ", size: "390x844", number: "3" }];
    for (const view of [{ frames, frame: "home", gotos }, { frames, frame: "gone", gotos: [] }, { frames: [], frame: "home", gotos: [] }, { frames: blank, frame: "a", gotos: [] }]) {
      expect(app.drawerGroups(view)).toEqual(appDrawerGroups(view));
    }
    expect(app.drawerLabel({ canvas: "checkout" })).toBe(appDrawerLabel({ canvas: "checkout" }));
    expect(app.windowTitle({ title: "Home <b>x</b>" })).toBe(appWindowTitle({ title: "Home <b>x</b>" } as never));
    for (const run of [null, { markWidth: 390, markHeight: 844 }, { markWidth: 0, markHeight: 0 }]) for (const mode of ["fit", "responsive"] as const) expect(app.modeTooltip(mode, run)).toBe(appModeTooltip(mode, run));
    for (const phase of ["loading", "ready", "init-failed", "frame-unavailable", "prototype-unavailable"] as const) for (const exporting of [false, true]) {
      expect(app.exportAvailability({ phase }, exporting)).toEqual(appExportAvailability({ phase }, exporting));
    }
    for (const phase of ["loading", "ready"] as const) for (const value of ["pay", "gone", null]) for (const shown of [false, true]) {
      expect(app.linkMove({ gen: 2, phase, frames }, { gen: 2, goto: value }, shown)).toEqual(appLinkMove({ gen: 2, phase, frames } as never, { gen: 2, goto: value }, shown));
    }
    let mine = app.initialToastState, theirs = initialToastState;
    for (const event of [{ type: "show", toast: { id: "a", message: "m" } }, { type: "tick", elapsedMs: 300 }, { type: "hover", on: true }, { type: "tick", elapsedMs: TOAST_MS }, { type: "hover", on: false },
      { type: "tick", elapsedMs: TOAST_MS }, { type: "left" }, { type: "show", toast: { id: "b", message: "n" } }, { type: "dismiss", id: "b" }] as const) {
      mine = app.toastState(mine, event); theirs = appToastState(theirs, event as never);
      expect(mine).toEqual(theirs);
    }
    const node = (inert: boolean, connected = true) => ({ isConnected: connected, closest: () => (inert ? {} : null) });
    for (const bubble of [null, node(false), node(true), node(false, false)]) for (const toolbar of [null, node(false)]) {
      expect(app.closedFocusTarget(bubble, toolbar)).toBe(appClosedFocusTarget(bubble, toolbar));
    }
  });
});


// Play reopens this file as a player window (`#doan-play=<id>`); what it decides is the app's (viewerApp.js). These pin
// the browser's own rules; player.js defines only names at load, so it is read with no globals.
const pc: Lib = playerJs ? runInNewContext(`${playerJs}\n({ PLAYER_COPY, linkToastText, READING_DELAY_MS, playedFrameName: typeof playedFrameName === "undefined" ? undefined : playedFrameName })`, {}) as Lib : {};

describe("the browser player's rules", () => {
  // The window title, the name button and the move announcement name a frame as the app does (canvasTree.ts frameName).
  test("a frame is named by its trimmed title, else its id", () => {
    for (const frame of [{ id: "pay", title: "Pay" }, { id: "pay", title: " Pay " }, { id: "pay", title: "" }, { id: "pay", title: "   " }, { id: "pay" }]) {
      expect(pc.playedFrameName?.(frame), JSON.stringify(frame)).toBe(appFrameName(frame));
    }
  });

  test("the reading line waits as long as the app's", () => {
    const app = readFileSync(new URL("../renderer/prototype/PrototypeWindow.tsx", import.meta.url), "utf8");
    const delay = Number(/const READING_DELAY_MS = (\d+);/.exec(app)?.[1]);
    expect(delay).toBeGreaterThan(0);
    expect(pc.READING_DELAY_MS).toBe(delay);
  });

  test("the reading line and the failure share the app's translucent overlay over the content panel", () => {
    // The app's prototype window has no opaque reading overlay (that one is the main window's workspace rule).
    const overlay = declarations(shellCss, ".pw-panel > .problem-overlay");
    for (const rule of ["background: color-mix(in srgb, var(--surface-panel) 60%, transparent)", "backdrop-filter: blur(var(--blur-sm))", "padding-block: var(--space-6)"]) {
      expect(overlay, rule).toContain(rule);
      expect(declarations(stylesCss, ":is(.pw-panel, .add-panel) > .problem-overlay"), rule).toContain(rule);
    }
    expect(shellCss).not.toMatch(/\.problem-overlay\.reading\s*\{/);
    expect(stylesCss).not.toMatch(/\.pw-panel[^{]*\.problem-overlay\.reading/);
  });

  test("the drawer's marks keep the app's 14 px under the header's 16 px icons", () => {
    expect(declarations(shellCss, ".pw-top svg")).toContain("width: var(--size-icon)");
    expect(declarations(shellCss, ".pw-drawer .doan-frame-current svg")).toEqual(declarations(stylesCss, ".doan-frame-current svg"));
  });

  test("its copy is the browser copy: the sender and the shared file, never Doan or an agent", () => {
    expect(pc.PLAYER_COPY).toEqual({
      blocked: "Your browser blocked the prototype window. Allow pop-ups, then press Play again.",
      elsewhere: "The prototype is already playing in another window.",
      failed: "Couldn’t start this prototype",
      timeout: "The frame didn’t finish loading within 10 seconds. Retry, or ask the sender for an updated file.",
      missing: "This frame isn’t in the shared file. Retry, or ask the sender for an updated file.",
      empty: "No frames in this canvas are marked for prototyping.",
    });
    expect(EMPTY_DRAWER.startsWith(pc.PLAYER_COPY.empty + " ")).toBe(true);
    expect(pc.linkToastText("archive")).toBe("Can’t go to “archive”. Ask the sender to fix this link and send an updated file.");
    expect(pc.linkToastText(null)).toBe("Can’t go to this link’s frame. Ask the sender to fix this link and send an updated file.");
    const template = /<template id="player">([\s\S]*?)<\/template>/.exec(shellHtml)?.[1] ?? "";
    expect(template).toContain('aria-label="Back"');
    const literals = playerJs.replace(/\/\/[^\n]*/g, "").match(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
    for (const text of [...Object.values(pc.PLAYER_COPY) as string[], pc.linkToastText("x"), pc.linkToastText(null), template.replace(/class="[^"]*"|id="[^"]*"/g, ""), ...literals]) {
      // Case-sensitive: class names and message types are lower-case `doan-…`; copy would say "Doan" or "agent".
      expect(text).not.toMatch(/\bDoan\b|\b[Aa]gents?\b/);
    }
  });

  test("a play address names a frame by its encoded id, and nothing else is one", () => {
    for (const id of ["home", 'we/ird:*?"<>|id', "100%", "😀😀", "x".repeat(200), "#doan-play=x", " a b "]) {
      expect(v.playHashFor(id)).toBe("#doan-play=" + encodeURIComponent(id));
      expect(v.playHash(v.playHashFor(id))).toBe(id);
    }
    for (const hash of ["", "#", "#home", "#doan-play=", "#doan-play"]) expect(v.playHash(hash), hash).toBeNull();
    // An address someone edited so it no longer decodes names its text, which no frame has: the run fails to start.
    expect(v.playHash("#doan-play=%E0%A4%A")).toBe("%E0%A4%A");
    expect(v.PLAY_HASH).toBe("#doan-play=");
    expect(v.playerAddress("file:///a/b.html#doan-play=x", "y")).toBe("file:///a/b.html#doan-play=y");
    expect(v.playerAddress("file:///a/b%20c.html", "y z")).toBe("file:///a/b%20c.html#doan-play=y%20z");
    expect(v.playerAddress("file:///a/b.html#", "y")).toBe("file:///a/b.html#doan-play=y");
  });

  test("the board and the player exchange strings only: play and mode one way, playing and mode the other", () => {
    expect(v.boardMessage("play:home")).toEqual({ kind: "play", id: "home" });
    expect(v.boardMessage("play:a:b")).toEqual({ kind: "play", id: "a:b" });
    expect(v.boardMessage("play:" + "x".repeat(200))).toEqual({ kind: "play", id: "x".repeat(200) });
    expect(v.boardMessage("mode:responsive")).toEqual({ kind: "mode", mode: "responsive" });
    expect(v.boardMessage("mode:fit")).toEqual({ kind: "mode", mode: "fit" });
    for (const bad of ["play:", "play:" + "x".repeat(201), "mode:big", "playing:home", "", null, 1, { kind: "play", id: "home" }, ["play:home"]]) {
      expect(v.boardMessage(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(v.playerMessage("playing:home")).toEqual({ kind: "playing", id: "home" });
    expect(v.playerMessage("mode:responsive")).toEqual({ kind: "mode", mode: "responsive" });
    for (const bad of ["playing:", "playing:" + "x".repeat(201), "play:home", "mode:", {}, undefined]) expect(v.playerMessage(bad), JSON.stringify(bad)).toBeNull();
  });

  test("the name takes the header's second row when the first would leave it under 120 px", () => {
    // Back 16 from the left; Back, Forward and Reload (104) and Fit, Responsive and Export (104); 40 each side of the name.
    expect(v.playerRows(440)).toBe(1);
    expect(v.playerRows(439)).toBe(2);
    expect(v.playerRows(360)).toBe(2);
    expect(v.playerRows(1280)).toBe(1);
  });

  test("a reloaded player keeps the entry's history and mode; any other start is one entry at Fit", () => {
    const saved = { entries: ["a", "b", "c"], index: 1, mode: "responsive" };
    expect(v.restorePlayer(saved, "b")).toEqual({ history: { entries: ["a", "b", "c"], index: 1 }, mode: "responsive", restored: true });
    const fresh = { history: { entries: ["b"], index: 0 }, mode: "fit", restored: false };
    for (const bad of [null, undefined, "x", { ...saved, index: 3 }, { ...saved, index: -1 }, { ...saved, index: 0.5 }, { ...saved, mode: "big" }, { ...saved, entries: ["a", 2, "c"] },
      { ...saved, entries: [] }, { ...saved, entries: "abc" }]) {
      expect(v.restorePlayer(bad, "b"), JSON.stringify(bad)).toEqual(fresh);
    }
    expect(v.restorePlayer(saved, "a")).toEqual({ history: { entries: ["a"], index: 0 }, mode: "fit", restored: false });
  });

  test("a run's document is the canvas with isolate.js first and the run script after it, in the measure script's place", () => {
    const src = "<!doctype html><html><head>MEASURE<title>t</title></head><body>b</body></html>";
    const doc = v.playSrcdoc(src, { offset: src.indexOf("MEASURE"), length: 7 }, "<script>ISO</script>", "<script>RUN</script>");
    expect(doc).toBe("<!doctype html><html><head><script>ISO</script><script>RUN</script><title>t</title></head><body>b</body></html>");
    // A frame id goes into the run script as a JSON string: inlined, it can neither end the script nor open a comment.
    const inlined = v.inlineScript(generated().prototypeScriptSource('</SCRIPT><!--"', 1, "about:srcdoc"));
    expect(inlined.startsWith("<script>") && inlined.endsWith("</script>")).toBe(true);
    const code = inlined.slice("<script>".length, -"</script>".length);
    expect(code).not.toMatch(/<\/script|<!--/i);
    expect(runInNewContext(/\}\)\(("(?:[^"\\]|\\.)*"), 1, "about:srcdoc"\); void 0;$/.exec(code)![1]!)).toBe('</SCRIPT><!--"');
  });
});

describe("the player's files", () => {
  test("each run plays in a new iframe sandboxed with exactly allow-scripts allow-forms", () => {
    expect(playerJs.match(/setAttribute\("sandbox", "([^"]*)"\)/g)).toEqual(['setAttribute("sandbox", "allow-scripts allow-forms")']);
    expect(playerJs).not.toMatch(/allow-same-origin|allow-popups|allow-top-navigation|allow-modals/);
  });

  test("only the board's own Play opens a window: one window.open, in playPrototype, which no message handler calls", () => {
    expect(shellJs.match(/window\.open\(/g)).toHaveLength(1);
    expect(extractFunction(shellJs, "playPrototype")).toContain("window.open(");
    expect(playerJs).not.toMatch(/window\.open\(/);
    expect(extractFunction(shellJs, "acceptPlayer")).not.toMatch(/playPrototype\(/);
  });

  test("in a player window the board's iframe goes before it loads: the guard is the script right before it", () => {
    const at = shellHtml.indexOf('<iframe class="canvas" id="canvas"');
    const guard = shellHtml.lastIndexOf("<script>", at);
    expect(guard).toBeGreaterThan(shellHtml.indexOf('<div class="stage" id="stage">'));
    const script = shellHtml.slice(guard, at);
    expect(script.endsWith("</script>")).toBe(true);
    expect(script).toContain('location.hash.startsWith("#doan-play=")');
    expect(script).toContain("MutationObserver");
    expect(script).toContain(".remove()");
  });

  test("the player's header has the app's controls, by name", () => {
    const template = /<template id="player">([\s\S]*?)<\/template>/.exec(shellHtml)?.[1] ?? "";
    const labels = [...template.matchAll(/aria-label="([^"]*)"/g)].map(m => m[1]);
    for (const name of ["Back", "Forward", "Reload prototype", "Viewport", "Fit", "Responsive", "Export prototype"]) expect(labels, name).toContain(name);
    expect(template).toContain('aria-disabled="true"');
    expect(template).not.toMatch(/\bdisabled(?!=)|\sdisabled\s|Details/);
  });
});

// The player joins the strings the general Export's META carries (assemble.go frameExports); Go's tests compare that
// join with `doan export --frame <id> --prototype` (assemble_export_test.go). Here: copy, file name, refusals, escaping.
const EXPORT_NAMES = ["EXPORT_PROGRESS_DELAY_MS", "MAX_FILE_NAME", "exportProgressText", "exportRefusedText", "exportRequestedText", "exportFileName", "srcdocAttribute", "prototypeExport", "srcdocSlices"];
const px: Lib = playerJs ? runInNewContext(`${playerJs}\n({ ${EXPORT_NAMES.map(name => `${name}: typeof ${name} === "undefined" ? undefined : ${name}`).join(", ")} })`, {}) as Lib : {};
// No lone surrogate (String.prototype.isWellFormed is past the app's TypeScript lib).
const wellFormed = (text: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
const escapeTable = JSON.parse(readFileSync(new URL("../../../cli/internal/export/testdata/srcdoc-escape.json", import.meta.url), "utf8")) as { cases: { text: string; attribute: string }[] };

describe("the player's Export prototype", () => {
  test("its copy is the browser copy: a download requested, never a file saved, and the sender, never Doan or an agent", () => {
    expect(px.exportProgressText("Checkout")).toBe("Exporting “Checkout”");
    expect(px.exportProgressText("Checkout")).toBe(appExportProgress("Checkout"));
    const rest = " The file also contains the rest of the canvas. If nothing downloads, allow downloads for this file and try again.";
    expect(px.exportRequestedText("Checkout", 1, 0)).toBe("Download requested for “Checkout” and 1 linked frame." + rest);
    expect(px.exportRequestedText("Checkout", 2, 0)).toBe("Download requested for “Checkout” and 2 linked frames." + rest);
    expect(px.exportRequestedText("Checkout", 1000, 0)).toBe("Download requested for “Checkout” and 1000 linked frames." + rest);
    expect(px.exportRequestedText("Checkout", 0, 0)).toBe("Download requested for “Checkout”." + rest);
    // The app's internet sentence, under the app's condition (the CLI's external count), after what the file holds.
    expect(px.exportRequestedText("Checkout", 1, 2)).toBe("Download requested for “Checkout” and 1 linked frame. The file also contains the rest of the canvas. Parts of it load from the internet. If nothing downloads, allow downloads for this file and try again.");
    expect(px.exportRefusedText("Gift receipt", "missing")).toBe("Couldn’t export “Gift receipt”. This frame isn’t in the canvas file. Ask the sender for an updated file.");
    expect(px.exportRefusedText("Gift receipt", "unmarked")).toBe("Couldn’t export “Gift receipt”. It isn’t marked for prototyping in the canvas file. Ask the sender for an updated file.");
    // Data that does not hold together (a page someone edited) and a browser that could not build the file.
    expect(px.exportRefusedText("Gift receipt", "broken")).toBe("Couldn’t export “Gift receipt”. Ask the sender for an updated file.");
    expect(px.exportRefusedText("Gift receipt", "failed")).toBe("Couldn’t export “Gift receipt”. Try again.");
    const texts = [px.exportProgressText("x"), ...[0, 1, 2].flatMap(n => [px.exportRequestedText("x", n, 0), px.exportRequestedText("x", n, 1)]), ...["missing", "unmarked", "broken", "failed"].map(reason => px.exportRefusedText("x", reason))];
    for (const text of texts as string[]) {
      expect(text).not.toMatch(/\bDoan\b|\b[Aa]gents?\b|Show in Finder/);
      expect(text).not.toMatch(/^Exported|\bsaved\b/);
    }
  });

  test("the progress toast waits the app's second", () => {
    const app = readFileSync(new URL("../renderer/prototype/PrototypeWindow.tsx", import.meta.url), "utf8");
    expect(Number(/const EXPORT_PROGRESS_DELAY_MS = (\d+);/.exec(app)?.[1])).toBe(1000);
    expect(px.EXPORT_PROGRESS_DELAY_MS).toBe(1000);
  });

  test("the srcdoc attribute is escaped as the CLI escapes it: the table Go's escaper is held to", () => {
    expect(escapeTable.cases.length).toBeGreaterThanOrEqual(10);
    for (const { text, attribute } of escapeTable.cases) expect(px.srcdocAttribute(text), JSON.stringify(text)).toBe(attribute);
    // The one escape function: nothing else in the player writes an entity.
    expect(playerJs.match(/&amp;|&quot;/g)).toEqual(["&amp;", "&quot;"]);
  });

  test("the canvas is escaped in slices that keep each surrogate pair whole, and they join to the whole", () => {
    const pieces = ["<p a=\"🦊&🦊\">", "<script>x</script>", "", "한🦊\"&" + "🦊".repeat(9)];
    const whole = px.srcdocAttribute(pieces.join(""));
    for (const size of [1, 2, 3, 7, 1 << 20]) {
      const slices = [...px.srcdocSlices(pieces, size)] as string[];
      expect(slices.join(""), String(size)).toBe(whole);
      // A Blob encodes each part on its own: half a pair at the end of one would become U+FFFD.
      for (const slice of slices) expect(wellFormed(slice), `${size}: ${JSON.stringify(slice)}`).toBe(true);
    }
  });

  test("the default name is <canvas file stem>-<frame id>.html, its stem and id cut at a code point to 240 UTF-16 units", () => {
    expect(px.MAX_FILE_NAME).toBe(240);
    expect(px.exportFileName("checkout-flow", "home")).toBe("checkout-flow-home.html");
    // The app's save panel's name, character for character: `/`, `:` and control characters become hyphens (a browser
    // would replace them its own way, and WebKit names a file with a control character "example.com").
    expect(px.exportFileName("board", 'we/ird:*?"<>|id')).toBe('board-we-ird-*?"<>|id.html');
    for (const [stem, id] of [["names", "line\nid"], ["names", "tab\tid"], ["names", "a/b:c"], ["na:me", "x\u0000\u001f\u007fy"], ["board", "😀 \u00e9 ~$#&"], ["", "only-id"], ["", "a/b\nc"]] as const) {
      const path = ".doan/canvases/" + stem + ".html";
      expect(px.exportFileName(stem, id), JSON.stringify([stem, id])).toBe(appPrototypeExportName(path, id));
    }
    // A canvas file named only ".html" has an empty stem: the name is the frame's id alone, as the app's.
    expect(px.exportFileName("", "home")).toBe("home.html");
    const exact = px.exportFileName("s".repeat(34), "i".repeat(200)) as string;
    expect(exact).toBe("s".repeat(34) + "-" + "i".repeat(200) + ".html");
    expect(exact.length).toBe(240);
    const cut = px.exportFileName("s".repeat(60), "i".repeat(200)) as string;
    expect(cut).toBe(("s".repeat(60) + "-" + "i".repeat(200)).slice(0, 235) + ".html");
    expect(cut.length).toBe(240);
    // Hyphens first, then the cut, which they do not move: each replaces one unit.
    const both = px.exportFileName("s".repeat(60), "a/b\n" + "i".repeat(196)) as string;
    expect(both).toBe(("s".repeat(60) + "-a-b-" + "i".repeat(196)).slice(0, 235) + ".html");
    // A pair across the cut goes whole: the name is 239 units, never half a character.
    const pair = px.exportFileName("s".repeat(34), "i".repeat(199) + "🦊" + "i".repeat(10)) as string;
    expect(pair).toBe("s".repeat(34) + "-" + "i".repeat(199) + ".html");
    expect(wellFormed(pair)).toBe(true);
    const emoji = px.exportFileName("🦊".repeat(100), "🦊".repeat(100)) as string;
    expect(emoji.length).toBeLessThanOrEqual(240);
    expect(emoji.endsWith(".html") && wellFormed(emoji)).toBe(true);
  });

  describe("the file comes from the page's data alone, or not at all", () => {
    const head = "<!doctype html>\n<html><head>";
    const measure = "<script>(function () {\nMEASURE\n})();</script>";
    const srcdoc = head + measure + "<title>t</title></head><body>a \"&\" b</body></html>";
    const data = () => ({
      frames: [{ id: "__proto__", name: "Home &amp; co", start: "\"__proto__\"", group: 0, mark: "390x844" }, { id: "b", name: "b", start: "\"b\"", group: 0, mark: "1x1" }, { id: "c", name: "c", start: "\"c\"", group: 1, mark: "1x1" }],
      refused: [{ id: "constructor", reason: "unmarked" }, { id: "dup", reason: "shared" }],
      groups: ['[{"id":"__proto__","title":"Home & co"},{"id":"b","title":"b"}]', '[{"id":"c","title":"c"}]'],
      page: ["P0<title>", "</title><style id=\"doan-font\">", "</style>P1{\"start\":", ",\"frames\":", "}P3 data-srcdoc=\"", "\">P4"],
      isolate: "<script>ISO \"&\"</script>",
      measure: { offset: head.length, length: measure.length },
      external: 0,
    });
    const font = "/* notice */@font-face{}";
    const file = (plan: Lib) => plan.head + [...px.srcdocSlices(plan.canvas, 1 << 20)].join("") + plan.tail;

    test("a frame of the file: the fragments joined around the canvas with isolate.js in the measure script's place", () => {
      const plan = px.prototypeExport(data(), srcdoc, "__proto__", font);
      expect(plan.kind).toBe("file");
      expect(plan.linked).toBe(1);
      expect(file(plan)).toBe("P0<title>Home &amp; co</title><style id=\"doan-font\">" + font + "</style>P1{\"start\":\"__proto__\",\"frames\":" + data().groups[0] + "}P3 data-srcdoc=\""
        + px.srcdocAttribute(head + "<script>ISO \"&\"</script><title>t</title></head><body>a \"&\" b</body></html>") + "\">P4");
      expect(px.prototypeExport(data(), srcdoc, "c", font)).toMatchObject({ kind: "file", linked: 0 });
    });

    test("a frame it does not have, or has twice, is not in the canvas file; an unmarked one is not marked", () => {
      for (const id of ["script-made", "dup", "toString", "hasOwnProperty", "valueOf", ""]) expect(px.prototypeExport(data(), srcdoc, id, font), id).toEqual({ kind: "refused", reason: "missing" });
      expect(px.prototypeExport(data(), srcdoc, "constructor", font)).toEqual({ kind: "refused", reason: "unmarked" });
      // A reason the player does not know is read as the file not having the frame.
      expect(px.prototypeExport({ ...data(), refused: [{ id: "x", reason: "later" }] }, srcdoc, "x", font)).toEqual({ kind: "refused", reason: "missing" });
    });

    test("data that does not hold together is refused, never joined into a broken file", () => {
      const broken = [
        [{ ...data(), measure: { offset: head.length + 1, length: measure.length } }, srcdoc],
        [{ ...data(), measure: { offset: head.length, length: measure.length - 1 } }, srcdoc],
        [{ ...data(), measure: { offset: head.length, length: srcdoc.length } }, srcdoc],
        [{ ...data(), measure: { offset: -1, length: measure.length } }, srcdoc],
        [{ ...data(), measure: { offset: String(head.length), length: measure.length } }, srcdoc],
        [{ ...data(), measure: { offset: head.length + 0.5, length: measure.length } }, srcdoc],
        [{ ...data(), measure: null }, srcdoc],
        [data(), "<!-- -->" + srcdoc],
        [{ ...data(), page: data().page.slice(0, 5) }, srcdoc],
        [{ ...data(), page: [...data().page.slice(0, 5), 5] }, srcdoc],
        [{ ...data(), groups: ['[{"id":"c","title":"c"}]'] }, srcdoc],
        [{ ...data(), groups: ["not json", "[]"] }, srcdoc],
        [{ ...data(), groups: ['{"id":"b"}', "[]"] }, srcdoc],
        [{ ...data(), isolate: 1 }, srcdoc],
        [{ ...data(), frames: undefined }, srcdoc],
        [{ ...data(), frames: [{ ...data().frames[0], name: 1 }] }, srcdoc],
        [{ ...data(), refused: null }, srcdoc],
        [null, srcdoc],
        [data(), 1],
      ] as const;
      for (const [proto, source] of broken) expect(px.prototypeExport(proto, source, "__proto__", font), JSON.stringify(proto)?.slice(0, 200)).toEqual({ kind: "refused", reason: "broken" });
      // A page without its font style has nothing to join in.
      for (const missing of [undefined, null, 1]) expect(px.prototypeExport(data(), srcdoc, "__proto__", missing)).toEqual({ kind: "refused", reason: "broken" });
    });
  });

  test("Export takes the frame at the click, holds itself while it runs and downloads through a[download] with a Blob", () => {
    const run = extractFunction(playerJs, "exportPrototype");
    expect(run).toContain("prototypeExport(proto, source, frameId, font)");
    expect(run).toMatch(/\.download = exportFileName\(meta\.name, frameId\)/);
    expect(run).toContain("new Blob(");
    expect(run).toContain(".click()");
    expect(run).toContain("EXPORT_PROGRESS_DELAY_MS");
    // A file the browser could not build says Try again, and leaves its cause in the console for whoever looks.
    expect(run).toMatch(/catch \(error\) \{\s*console\.error\(error\);\s*result = exportRefusedText\(frame, "failed"\);/);
    // The header's Export is unavailable as "Exporting" while one runs (view.ts exportAvailability).
    expect(playerJs).not.toMatch(/exportAvailability\(.*, false\)/);
    // A broken link's toast must not replace an export's progress or result toast (view.ts linkMove).
    expect(extractFunction(playerJs, "follow")).not.toMatch(/linkMove\([\s\S]*, false\);/);
    expect(playerJs).not.toContain("TODO(export prototype)");
  });
});

describe("the player's moves and the board's messages", () => {
  test("a move names its address before it records the entry: an id no address can hold leaves no entry behind", () => {
    // encodeURIComponent throws on a lone surrogate, which only a frame a script made can have in its id.
    // lib.js runs in its own context, whose URIError is another constructor: matched by name.
    expect(() => v.playHashFor("a\uD800")).toThrow(expect.objectContaining({ name: "URIError" }));
    const navigate = extractFunction(playerJs, "navigate");
    expect(navigate.indexOf("playHashFor(")).toBeGreaterThan(-1);
    expect(navigate.indexOf("playHashFor(")).toBeLessThan(navigate.indexOf("recordEntry("));
  });

  test("the board's message handler never opens a window or presses a button: only the board's own Play does", () => {
    const opener = 'window.addEventListener("message", (event) =>';
    const at = shellJs.indexOf(opener);
    expect(at).toBeGreaterThan(-1);
    const handler = blockFrom(shellJs, at, shellJs.indexOf("{", at + opener.length), "the message handler");
    expect(handler).toContain("acceptPlayer(event)");
    expect(handler).not.toMatch(/playPrototype\(|\.click\(\)|window\.open\(/);
  });
});

describe("the board's copy is the browser copy", () => {
  test("the Select tool's tooltip names Option-click", () => {
    expect(shellHtml).toContain("Select — Option-click (Alt-click) to use the canvas’s buttons and fields");
  });
});

// measure.js reports what Play prototype judges as the app's canvasScript does, both first in the same document; the
// board's link groups come from the generated judgments and match the shared fixture the Go link groups also read.
describe("the viewer's layout frames and links in a real DOM", { timeout: 60_000 }, () => {
  type Reported = { frames: { id: string; prototype?: string; cut?: true; parent?: number }[]; gotos: { value: string; frame?: number }[] };
  const shape = (layout: Reported): Reported => ({
    frames: layout.frames.map(({ id, prototype, cut, parent }) => ({ id, ...(prototype === undefined ? {} : { prototype }), ...(cut === undefined ? {} : { cut }), ...(parent === undefined ? {} : { parent }) })),
    gotos: layout.gotos.map(({ value, frame }) => frame === undefined ? { value } : { value, frame }),
  });
  const lastLayout = async (head: string, body: string): Promise<Reported> => {
    const frame = await dom.load(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`);
    const layouts = (await dom.flush(frame)).filter((message): message is Reported => (message as { type?: unknown }).type === "layout");
    expect(layouts.length).toBeGreaterThan(0);
    return layouts.at(-1)!;
  };
  const viewerLayout = async (body: string) => {
    const raw = await lastLayout(`<script>(function () {\n${lib}\n${canvasInspectScripts}\n${measure}\n})();</script>`, body);
    // The page keeps what parseLayout keeps, so the comparison is of what the board judges.
    const parsed = v.parseLayout({ href: "about:srcdoc", height: 1, viewport: 1, ...raw });
    return shape(parsed);
  };
  const appLayout = async (body: string) => shape(await lastLayout(`<script>${canvasScriptSource()}</script>`, body));
  const chain = (layout: Reported, index: number | undefined): string[] => {
    const ids: string[] = [];
    for (let at = index; at !== undefined; at = layout.frames[at]!.parent) ids.unshift(layout.frames[at]!.id);
    return ids;
  };

  describe("link placements of the shared fixture", () => {
    test.each(linkFixture.placements)("$name", async ({ html, frames, gotos, groups }) => {
      const layout = await viewerLayout(html);
      expect(layout).toEqual(await appLayout(html));
      expect(layout.frames.map(({ id, prototype, cut }) => ({ id, ...(prototype === undefined ? {} : { prototype }), ...(cut === undefined ? {} : { cut }) }))).toEqual(
        frames.map(({ id, prototype }) => ({ id: clipText(id, 200), ...(prototype === null ? {} : { prototype }), ...(id.length > 200 ? { cut: true } : {}) })));
      const reported = gotos.filter(goto => goto.value.length <= 200);
      expect(layout.gotos.map(goto => goto.value)).toEqual(reported.map(goto => goto.value));
      expect(layout.gotos.map(goto => chain(layout, goto.frame))).toEqual(reported.map(goto => goto.frames.map(id => clipText(id, 200))));
      // The play drawer's groups, from the layout alone, as the board builds them: every linked group the fixture
      // names, and the playable frames without links together last.
      const drawer = generated().playDrawer(boardState(layout.frames, null, layout.gotos), null) as { groups: { rows: { id: string }[] }[] };
      // A frame whose id is over 200 units reaches the board cut, so it cannot play.
      const playable = appPlayableFrames(frames.map(({ id, prototype }) => ({ id, ...(prototype === null ? {} : { prototype }), ...(id.length > 200 ? { cut: true as const } : {}) })));
      const linked = groups.filter(group => group.length > 1);
      const alone = frames.filter((frame, index) => playable[index] && !linked.flat().includes(frame.id)).map(frame => frame.id);
      expect(drawer.groups.map(group => group.rows.map(row => row.id))).toEqual([...linked, ...(alone.length ? [alone] : [])]);
    });
  });

  describe("mark placements of the shared fixture", () => {
    test.each(markFixture.placements)("$name", async ({ html, frames }) => {
      const layout = await viewerLayout(html);
      expect(layout).toEqual(await appLayout(html));
      expect(layout.frames.map(({ id, prototype }) => ({ id, ...(prototype === undefined ? {} : { prototype }) }))).toEqual(
        frames.map(({ id, prototype }) => ({ id, ...(prototype === null ? {} : { prototype: clipText(prototype, APP_MAX_PROTOTYPE_MARK) }) })));
    });
  });

  test("parents, a cut id, links past the cap and a link in a frame past the 1,000 listed are the app's", async () => {
    const f = (id: string, inner = "", mark = "") => `<div data-doan-frame="${id}"${mark ? ` data-doan-prototype="${mark}"` : ""}>${inner}</div>`;
    const bodies = [
      `${f("a", `<section>${f("b")}</section>${f("c", f("d"))}`)}${f("e")}`,
      `${f("a", "", "1x1")}${f("x".repeat(201), f("c", '<a data-doan-goto="a"></a>', "1x1"), "1x1")}`,
      `<a data-doan-goto="out"></a><div data-doan-frame="a"><a data-doan-goto="${"x".repeat(201)}"></a>${Array.from({ length: 1001 }, (_, i) => `<a data-doan-goto="v${i}"></a>`).join("")}</div>`,
      `<div data-doan-frame="outer">${Array.from({ length: 1000 }, (_, i) => `<div data-doan-frame="f${i}">${i === 999 ? '<a data-doan-goto="x"></a>' : ""}</div>`).join("")}</div>`,
      `${f("m", "", "x".repeat(40))}${f("n", "", " 390x844")}`,
    ];
    for (const body of bodies) expect(await viewerLayout(body)).toEqual(await appLayout(body));
  });
});

describe("MIME table", () => {
  // Both tables are read as text: server.ts does not export TYPES, and the Go literal is the
  // contract (cli/internal/export/mime.go asks for one entry per line).
  const entries = (source: string, open: string, pattern: RegExp): Map<string, string> => {
    const start = source.indexOf(open);
    expect(start, `${open} not found`).toBeGreaterThanOrEqual(0);
    const body = source.slice(start + open.length, source.indexOf("\n}", start));
    const table = new Map<string, string>();
    for (const line of body.split("\n")) {
      const m = pattern.exec(line);
      if (m) table.set(m[1]!, m[2]!);
      else expect(line.trim(), `unparsed line: ${line}`).toBe("");
    }
    return table;
  };
  const server = entries(readFileSync(new URL("./serve/server.ts", import.meta.url), "utf8"), "const TYPES: Record<string, string> = {", /^\s*"(\.[a-z0-9]+)":\s+"([^"]+)",$/);
  const go = entries(readFileSync(new URL("../../../cli/internal/export/mime.go", import.meta.url), "utf8"), "var mimeTypes = map[string]string{", /^\t"(\.[a-z0-9]+)":\s+"([^"]+)",$/);

  test("the Go table has the same extensions and types as server.ts TYPES", () => {
    expect(server.size).toBeGreaterThan(10);
    expect(Object.fromEntries(go)).toEqual(Object.fromEntries(server));
  });
});

// Read without throwing, so a missing file fails these tests and not the whole module.
const readViewer = (name: string): string => {
  try {
    return read(name);
  } catch {
    return "";
  }
};
const protoHtml = readViewer("prototype.html");
const protoCss = readViewer("prototype.css");
const protoJs = readViewer("prototype.js");
const isolateJs = readViewer("isolate.js");
const appPrototypeScript = readFileSync(new URL("./prototypeScript.ts", import.meta.url), "utf8");

// The isolation sheet's text and the KEEP list, as written in a source.
const isolationSheet = (source: string): string => {
  const m = /sheet\.replaceSync\(`([\s\S]*?)`\);/.exec(source);
  if (m === null) throw new Error("no isolation sheet");
  return m[1]!.replace(/\s+/g, " ").trim();
};
const keepList = (source: string): string => {
  const m = /const KEEP = new Set\(\[([^\]]*)\]\);/.exec(source);
  if (m === null) throw new Error("no KEEP list");
  return m[1]!.replace(/\s+/g, " ").trim();
};

// The body of `ownBackground` in a source: its signature is typed in prototypeScript.ts and not in isolate.js.
const ownBackgroundBody = (source: string): string => {
  const fn = extractFunction(source, "ownBackground");
  return normalize(fn.slice(fn.indexOf("{")));
};

// A function of a viewer file, loaded alone in a context with no globals.
const loadFunctions = (source: string, names: string[]): Lib =>
  runInNewContext(`${names.map(name => extractFunction(source, name)).join("\n")}\n({ ${names.join(", ")} })`, {}) as Lib;

describe("isolate.js is the prototype window's isolation", () => {
  test("its isolation sheet is prototypeScript.ts's, as text", () => {
    expect(isolationSheet(appPrototypeScript).length).toBeGreaterThan(200);
    expect(isolationSheet(isolateJs)).toBe(isolationSheet(appPrototypeScript));
  });

  test("its KEEP list is prototypeScript.ts's", () => {
    expect(keepList(isolateJs)).toBe(keepList(appPrototypeScript));
  });

  test("it waits as long as prototypeScript.ts for a frame made after the load handlers: 2 s", () => {
    const wait = (source: string) => Number(/const LATE_FRAME_MS = ([0-9_]+);/.exec(source)?.[1]?.replaceAll("_", ""));
    expect(wait(appPrototypeScript)).toBe(2000);
    expect(wait(isolateJs)).toBe(wait(appPrototypeScript));
  });

  test("its sheet clears ancestor paint only in a marked document, and never on the frame", () => {
    expect(isolationSheet(appPrototypeScript)).toContain("[data-doan-proto-clear][data-doan-proto-path], [data-doan-proto-clear] [data-doan-proto-path] { background: none !important; box-shadow: none !important; outline: none !important; }");
  });

  test("its own-background judgment is prototypeScript.ts's, as text", () => {
    expect(ownBackgroundBody(appPrototypeScript).length).toBeGreaterThan(100);
    expect(ownBackgroundBody(isolateJs)).toBe(ownBackgroundBody(appPrototypeScript));
    expect(ownBackgroundBody(appPrototypeScript.replace("/ 100", "/ 10"))).not.toBe(ownBackgroundBody(isolateJs));
  });

  test("a background colour is the frame's own only when it is fully opaque", () => {
    const { ownBackground } = loadFunctions(isolateJs, ["ownBackground"]);
    const table: [string, boolean][] = [
      ["rgba(0, 0, 0, 0)", false], ["rgb(255, 255, 255)", true], ["rgba(0, 0, 0, 0.5)", false], ["rgba(0, 0, 0, 1)", true],
      ["oklch(0.5 0.1 200 / 0)", false], ["oklch(0.5 0.1 200)", true], ["color(srgb 1 1 1 / 0.5)", false], ["lab(50 0 0 / none)", false],
      ["rgb(0 0 0 / 50%)", false], ["transparent", false], ["hsla(0, 0%, 0%, 0)", false],
      ["rgb(0 0 0 / 100%)", true], ["color(srgb 1 1 1 / 1)", true], ["hsla(0, 0%, 0%, 1)", true], ["rgba(0, 0, 0, 0.999)", false], ["rgba(0, 0, 0, x)", false],
      // A detached element computes every property as "".
      ["", false],
    ];
    for (const [color, own] of table) expect(ownBackground(color), color).toBe(own);
  });

  test("the comparison fails when a copy drifts", () => {
    const drifted = appPrototypeScript.replace("min-height: 100vh !important", "min-height: 50vh !important");
    expect(isolationSheet(drifted)).not.toBe(isolationSheet(isolateJs));
    expect(keepList(appPrototypeScript.replace('"NOSCRIPT"', '"NOSCRIPT", "SVG"'))).not.toBe(keepList(isolateJs));
  });

  test("only an href written with a leading # stays in the document", () => {
    const { sameDocument } = loadFunctions(isolateJs, ["sameDocument"]);
    for (const href of ["#", "#pl-target", "#a b"]) expect(sameDocument(href), href).toBe(true);
    for (const href of ["", " #a", "/#a", "?q#a", "other.html", "other.html#a", "https://x/#a", "javascript:void(0)"]) expect(sameDocument(href), href).toBe(false);
  });
});

// The canvas in the exported viewer is a srcdoc document too, so measure.js takes isolate.js's History retry and its
// # link handling as they are.
const historyRetry = (source: string): string => {
  const start = source.indexOf('for (const name of ["pushState", "replaceState"]) {');
  if (start < 0) throw new Error("no History retry");
  const end = source.indexOf("\n}\n", start);
  return normalize(source.slice(start, end + 2));
};

describe("measure.js keeps the canvas in its document as isolate.js does", () => {
  test("the History retry, sameDocument and linkElement are isolate.js's, as text", () => {
    expect(historyRetry(isolateJs).length).toBeGreaterThan(200);
    expect(historyRetry(measure)).toBe(historyRetry(isolateJs));
    for (const name of ["sameDocument", "linkElement"]) expect(normalize(extractFunction(measure, name)), name).toBe(normalize(extractFunction(isolateJs, name)));
  });

  test("the comparison fails when a copy drifts", () => {
    const drifted = isolateJs.replace('error?.name !== "SecurityError"', 'error?.name !== "TypeError"');
    expect(historyRetry(drifted)).not.toBe(historyRetry(isolateJs));
  });
});

// The viewer runs lib.js and measure.js in one function at the top of the canvas's <head> (`assemble`).
const measureDocument = (body: string) =>
  `<!doctype html><html><head><script>(function () {\n${lib}\n${canvasInspectScripts}\n${measure}\n})();</script></head><body>${body}</body></html>`;

describe("measure.js keeps the canvas in its srcdoc document in a real DOM", { timeout: 60_000 }, () => {
  const page = `<a id="toc" href="#pricing">Pricing</a><div style="height:2000px"></div><h2 id="pricing">Pricing</h2>`;

  test("a # link moves within the document", async () => {
    const frame = await dom.load(measureDocument(page));
    await frame.evaluate(() => document.getElementById("toc")!.click());
    await dom.flush(frame);
    expect(await frame.evaluate(() => [location.href, location.hash, !!document.getElementById("toc")])).toEqual(["about:srcdoc#pricing", "#pricing", true]);
  });

  test("a # link the canvas cancelled stays where it is", async () => {
    const frame = await dom.load(measureDocument(`${page}<script>document.getElementById("toc").addEventListener("click", e => e.preventDefault());</script>`));
    await frame.evaluate(() => document.getElementById("toc")!.click());
    await dom.flush(frame);
    expect(await frame.evaluate(() => location.hash)).toBe("");
  });

  test("a History call with a URL keeps its state and the script going", async () => {
    const frame = await dom.load(measureDocument(""));
    expect(await frame.evaluate(() => {
      history.pushState({ tab: 1 }, "", "#tab");
      history.replaceState({ tab: 2 }, "", "/x");
      return history.state;
    })).toEqual({ tab: 2 });
  });
});

// isolate.js runs against these stand-ins for the few browser objects it touches; its link decision runs in a real DOM
// below.
class FakeElement {
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  constructor(public tagName: string, attrs: Record<string, string> = {}) {
    for (const [k, value] of Object.entries(attrs)) this.attributes.set(k, value);
  }
  get localName() { return this.tagName.toLowerCase(); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  append(...els: FakeElement[]) { for (const el of els) { el.parentElement = this; this.children.push(el); } return this; }
}

type Listener = { type: string; fn: (event: unknown) => void; once: boolean; capture: boolean };
type ListenerOptions = boolean | { once?: boolean; capture?: boolean } | undefined;
// The third argument as addEventListener reads it: a boolean is the capture flag.
const listener = (type: string, fn: (event: unknown) => void, opts: ListenerOptions): Listener =>
  ({ type, fn, once: typeof opts === "object" && !!opts.once, capture: typeof opts === "boolean" ? opts : !!opts?.capture });

// A History whose methods live on the prototype, as the browser's do, and refuse a URL the way a srcdoc
// document does (SecurityError). A state carrying `clone` fails as an uncloneable one would.
const named = (name: string) => Object.assign(new Error(name), { name });
class FakeHistory {
  calls: { name: string; self: unknown; args: unknown[] }[] = [];
  urlError: string | null = "SecurityError";
  retryError: string | null = null;
  state: unknown = null;
  pushState(...args: unknown[]) { this.native("pushState", args); }
  replaceState(...args: unknown[]) { this.native("replaceState", args); }
  private native(name: string, args: unknown[]) {
    this.calls.push({ name, self: this, args });
    const state = args[0];
    if (state !== null && typeof state === "object" && "clone" in state) throw named("DataCloneError");
    const url = args[2];
    if (url !== undefined && url !== null && this.urlError !== null) throw named(this.urlError);
    if (args.length < 3 && this.retryError !== null) throw named(this.retryError);
    this.state = state;
  }
}

// Timers keep their delay on a fake clock; a MutationObserver gets `mutate()`'s changes at `deliver()`, as a microtask
// checkpoint would. `backgrounds` is the computed background colour per element, transparent unless a case sets one.
function runIsolate(frames: () => FakeElement[], readyState = "loading", frameId = "checkout", page: { html?: FakeElement; body?: FakeElement } = {}) {
  const posts: unknown[] = [];
  const backgrounds = new Map<FakeElement, string>();
  const computed: FakeElement[] = [];
  const windowListeners: Listener[] = [];
  const docListeners: Listener[] = [];
  let now = 0;
  let lastTimer = 0;
  const timers: { id: number; at: number; fn: () => void }[] = [];
  const observers: { callback: () => void; pending: boolean }[] = [];
  const location = { hash: "" };
  const document = {
    readyState,
    documentElement: page.html ?? new FakeElement("HTML"),
    body: page.body ?? new FakeElement("BODY"),
    adoptedStyleSheets: [] as unknown[],
    addEventListener: (type: string, fn: (e: unknown) => void, opts?: ListenerOptions) => docListeners.push(listener(type, fn, opts)),
    querySelectorAll: (selector: string) => {
      if (selector !== "[data-doan-frame]") throw new Error(`unexpected selector ${selector}`);
      return frames();
    },
  };
  const window = {
    // prototype.js names each iframe after the frame it shows.
    name: frameId,
    parent: { postMessage: (message: unknown, target: string) => posts.push({ message, target }) },
    addEventListener: (type: string, fn: (e: unknown) => void, opts?: ListenerOptions) => windowListeners.push(listener(type, fn, opts)),
  };
  const history = new FakeHistory();
  class CSSStyleSheet { text = ""; replaceSync(text: string) { this.text = text; } }
  class MutationObserver {
    private entry: (typeof observers)[number] | null = null;
    constructor(private callback: () => void) {}
    observe(target: unknown, options: { childList?: boolean; subtree?: boolean }) {
      if (target !== document || options.childList !== true || options.subtree !== true) throw new Error("observes less than the document's tree");
      this.entry = { callback: this.callback, pending: false };
      observers.push(this.entry);
    }
    disconnect() {
      if (this.entry !== null) observers.splice(observers.indexOf(this.entry), 1);
      this.entry = null;
    }
  }
  const deliver = () => {
    for (const observer of [...observers]) {
      if (!observers.includes(observer) || !observer.pending) continue;
      observer.pending = false;
      observer.callback();
    }
  };
  const due = (end: number) => timers.filter(timer => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
  const runDue = (end: number) => {
    for (let next = due(end); next !== undefined; next = due(end)) {
      now = next.at;
      timers.splice(timers.indexOf(next), 1);
      next.fn();
      deliver();
    }
    now = end;
  };
  runInNewContext(`(function () {\n${isolateJs}\n})();`, {
    window, document, location, history, CSSStyleSheet, MutationObserver, Element: FakeElement, Array, Set,
    getComputedStyle: (el: FakeElement) => { computed.push(el); return { backgroundColor: backgrounds.get(el) ?? "rgba(0, 0, 0, 0)" }; },
    setTimeout: (fn: () => void, delay = 0) => { timers.push({ id: ++lastTimer, at: now + Number(delay), fn }); return lastTimer; },
    clearTimeout: (id: number) => { const index = timers.findIndex(timer => timer.id === id); if (index >= 0) timers.splice(index, 1); },
  });
  const fire = (list: Listener[], type: string, event: unknown = {}) => {
    for (const l of list.filter(l => l.type === type)) l.fn(event);
  };
  return {
    posts, location, document, timers, windowListeners, history, backgrounds, computed,
    contentLoaded: () => { document.readyState = "interactive"; fire(docListeners, "DOMContentLoaded"); },
    // The `load` handlers, then the timers due by then.
    load: () => { document.readyState = "complete"; fire(windowListeners, "load"); runDue(now); },
    tick: () => runDue(now),
    advance: (ms: number) => runDue(now + ms),
    // A change to the frames the document holds: every observer of it is told at the next `deliver()`.
    mutate: () => { for (const observer of observers) observer.pending = true; },
    deliver,
    watching: () => ({ observers: observers.length, timers: timers.length }),
    dispatch: (type: string, event: unknown) => fire(windowListeners, type, event),
  };
}
const navEvent = (path: FakeElement[], defaultPrevented = false) => {
  const event = { defaultPrevented, prevented: 0, composedPath: () => path, preventDefault() { this.prevented++; this.defaultPrevented = true; } };
  return event;
};

describe("isolate.js reports once and keeps the canvas in its document", () => {
  const board = () => {
    const body = new FakeElement("BODY");
    const frame = new FakeElement("DIV", { "data-doan-frame": "checkout" });
    const other = new FakeElement("DIV", { "data-doan-frame": "cart" });
    const note = new FakeElement("P");
    const style = new FakeElement("STYLE");
    body.append(new FakeElement("SECTION").append(frame), new FakeElement("SECTION").append(other), note, style);
    return { body, frame, other, note, style };
  };

  test("a frame there at DOMContentLoaded is isolated in place and reported ready, once", () => {
    const b = board();
    const run = runIsolate(() => [b.frame, b.other]);
    expect(run.posts).toEqual([]);
    run.contentLoaded();
    expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "ready" }, target: "*" }]);
    expect(b.frame.getAttribute("data-doan-proto-frame")).toBe("");
    expect(b.note.getAttribute("data-doan-proto-hidden")).toBe("");
    expect(b.other.parentElement!.getAttribute("data-doan-proto-hidden")).toBe("");
    expect(b.style.getAttribute("data-doan-proto-hidden")).toBeNull();
    expect(b.body.getAttribute("data-doan-proto-path")).toBe("");
    expect(run.document.adoptedStyleSheets).toHaveLength(1);
    run.load();
    expect(run.posts).toHaveLength(1);
  });

  test("an opaque frame marks the root to clear ancestor paint, at isolation or after the load handlers, and the mark stays", () => {
    const opaque = board();
    const html = new FakeElement("HTML").append(opaque.body);
    const run = runIsolate(() => [opaque.frame], "loading", "checkout", { html, body: opaque.body });
    run.backgrounds.set(opaque.frame, "rgb(255, 255, 255)");
    run.contentLoaded();
    const sheet = (run.document.adoptedStyleSheets[0] as { text: string }).text.replace(/\s+/g, " ");
    expect(sheet).toContain("[data-doan-proto-clear][data-doan-proto-path], [data-doan-proto-clear] [data-doan-proto-path] { background: none !important; box-shadow: none !important; outline: none !important; }");
    expect(html.getAttribute("data-doan-proto-clear")).toBe("");
    expect(opaque.frame.getAttribute("data-doan-proto-clear")).toBeNull();
    run.backgrounds.set(opaque.frame, "rgba(0, 0, 0, 0)");
    run.load();
    expect(html.getAttribute("data-doan-proto-clear")).toBe("");

    const late = board();
    const lateHtml = new FakeElement("HTML").append(late.body);
    const lateRun = runIsolate(() => [late.frame], "loading", "checkout", { html: lateHtml, body: late.body });
    lateRun.contentLoaded();
    expect(lateHtml.getAttribute("data-doan-proto-clear")).toBeNull();
    lateRun.backgrounds.set(late.frame, "rgb(17, 24, 39)");
    lateRun.load();
    expect(lateHtml.getAttribute("data-doan-proto-clear")).toBe("");
  });

  test("a frame with no opaque background colour, or that is the body, leaves the root unmarked", () => {
    const clear = board();
    const html = new FakeElement("HTML").append(clear.body);
    const run = runIsolate(() => [clear.frame], "loading", "checkout", { html, body: clear.body });
    run.backgrounds.set(clear.frame, "rgba(255, 255, 255, 0.5)");
    run.contentLoaded();
    run.load();
    expect(run.posts).toHaveLength(1);
    expect(html.getAttribute("data-doan-proto-clear")).toBeNull();

    const body = new FakeElement("BODY", { "data-doan-frame": "checkout" });
    const root = new FakeElement("HTML").append(body);
    const bodyRun = runIsolate(() => [body], "loading", "checkout", { html: root, body });
    bodyRun.backgrounds.set(body, "rgb(255, 255, 255)");
    bodyRun.contentLoaded();
    bodyRun.load();
    expect(bodyRun.posts).toHaveLength(1);
    expect(root.getAttribute("data-doan-proto-clear")).toBeNull();
    expect(bodyRun.computed).toEqual([]);
  });

  test("a frame isolated after the load handlers is judged once", () => {
    const b = board();
    const html = new FakeElement("HTML").append(b.body);
    let made = false;
    const run = runIsolate(() => (made ? [b.frame] : []), "loading", "checkout", { html, body: b.body });
    run.backgrounds.set(b.frame, "rgb(255, 255, 255)");
    run.contentLoaded();
    made = true;
    run.load();
    run.advance(2000);
    expect(run.posts).toHaveLength(1);
    expect(html.getAttribute("data-doan-proto-clear")).toBe("");
    expect(run.computed.filter(el => el === b.frame)).toHaveLength(1);
  });

  test("a frame made in a load handler is found after the load handlers", () => {
    const b = board();
    let made = false;
    const run = runIsolate(() => (made ? [b.frame] : []));
    run.contentLoaded();
    expect(run.posts).toEqual([]);
    made = true;
    run.load();
    expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "ready" }, target: "*" }]);
  });

  test("no frame, or two with the id, is missing (two at DOMContentLoaded at once, none at the end of the 2 s wait) and nothing is hidden", () => {
    for (const frames of [[], [board().frame, board().frame]]) {
      const run = runIsolate(() => frames);
      run.contentLoaded();
      run.load();
      if (frames.length === 0) {
        run.advance(1999);
        expect(run.posts).toEqual([]);
        run.advance(1);
      }
      expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "missing" }, target: "*" }]);
      expect(run.watching()).toEqual({ observers: 0, timers: 0 });
      expect(run.document.adoptedStyleSheets).toHaveLength(0);
    }
  });

  test("only the frame with the exact id counts", () => {
    const b = board();
    const run = runIsolate(() => [b.frame, b.other], "loading", "Checkout");
    run.contentLoaded();
    run.load();
    run.advance(2000);
    expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "missing" }, target: "*" }]);
  });

  test("a document already parsed is read at once, and a finished one after a turn", () => {
    const b = board();
    expect(runIsolate(() => [b.frame], "interactive").posts).toHaveLength(1);
    const complete = runIsolate(() => [b.frame], "complete");
    expect(complete.posts).toHaveLength(0);
    complete.tick();
    expect(complete.posts).toHaveLength(1);
  });

  test("a frame made within 2 s after the load handlers plays at once, and the watch stops", () => {
    const b = board();
    let made = false;
    const run = runIsolate(() => (made ? [b.frame, b.other] : [b.other]));
    run.contentLoaded();
    run.load();
    expect(run.posts).toEqual([]);
    run.advance(500);
    made = true;
    run.mutate();
    expect(run.posts).toEqual([]);
    run.deliver();
    expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "ready" }, target: "*" }]);
    expect(b.frame.getAttribute("data-doan-proto-frame")).toBe("");
    expect(run.watching()).toEqual({ observers: 0, timers: 0 });
    run.advance(2000);
    expect(run.posts).toHaveLength(1);
  });

  test("two frames with the id after the load handlers play once one goes within 2 s", () => {
    const b = board();
    const twin = new FakeElement("DIV", { "data-doan-frame": "checkout" });
    let frames: FakeElement[] = [];
    const run = runIsolate(() => frames);
    run.contentLoaded();
    frames = [b.frame, twin];
    run.load();
    run.advance(1000);
    expect(run.posts).toEqual([]);
    frames = [b.frame];
    run.mutate();
    run.deliver();
    expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "ready" }, target: "*" }]);
  });

  test("a frame made after the report gets nothing", () => {
    const b = board();
    let made = false;
    const run = runIsolate(() => (made ? [b.frame] : []));
    run.contentLoaded();
    run.load();
    run.advance(2000);
    expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "missing" }, target: "*" }]);
    made = true;
    run.mutate();
    run.deliver();
    run.advance(2000);
    expect(run.posts).toHaveLength(1);
    expect(run.document.adoptedStyleSheets).toHaveLength(0);
  });

  test("a finished document with no frame yet gets the same wait", () => {
    const b = board();
    let made = false;
    const run = runIsolate(() => (made ? [b.frame] : []), "complete");
    run.tick();
    run.advance(1500);
    expect(run.posts).toEqual([]);
    made = true;
    run.mutate();
    run.deliver();
    expect(run.posts).toEqual([{ message: { type: "doan-prototype", state: "ready" }, target: "*" }]);
    const missing = runIsolate(() => [], "complete");
    missing.tick();
    missing.advance(1999);
    expect(missing.posts).toEqual([]);
    missing.advance(1);
    expect(missing.posts).toEqual([{ message: { type: "doan-prototype", state: "missing" }, target: "*" }]);
  });

  test("every submit's default is stopped, after the canvas's handlers (bubble phase on window)", () => {
    const run = runIsolate(() => []);
    const submit = run.windowListeners.filter(l => l.type === "submit");
    expect(submit.map(l => l.capture)).toEqual([false]);
    const event = navEvent([]);
    run.dispatch("submit", event);
    expect(event.prevented).toBe(1);
  });

  test("a link to another document does nothing; a # link moves within the document", () => {
    const run = runIsolate(() => []);
    // Bubble phase: a capture listener would cancel the click before a router's handler sees it. The capture
    // listener is the link decision, which cancels nothing.
    expect(run.windowListeners.filter(l => l.type === "click").map(l => l.capture)).toEqual([true, false]);
    const span = new FakeElement("SPAN");
    for (const href of ["other.html", "https://example.com/", "", "?q"]) {
      const event = navEvent([span, new FakeElement("A", { href }), new FakeElement("BODY")]);
      run.dispatch("click", event);
      expect(event.prevented, href).toBe(1);
      expect(run.location.hash).toBe("");
    }
    const svgLink = navEvent([new FakeElement("a", { "xlink:href": "next.html" })]);
    run.dispatch("click", svgLink);
    expect(svgLink.prevented).toBe(1);
    const area = navEvent([new FakeElement("AREA", { href: "next.html" })]);
    run.dispatch("click", area);
    expect(area.prevented).toBe(1);
    const hash = navEvent([span, new FakeElement("A", { href: "#pl-target" })]);
    run.dispatch("click", hash);
    expect(hash.prevented).toBe(1);
    expect(run.location.hash).toBe("#pl-target");
  });

  test("a click the canvas already handled, or one on no link, is left alone", () => {
    const run = runIsolate(() => []);
    expect(run.windowListeners.filter(l => l.type === "click" && !l.capture)).toHaveLength(1);
    const handled = navEvent([new FakeElement("A", { href: "#x" })], true);
    run.dispatch("click", handled);
    expect(handled.prevented).toBe(0);
    expect(run.location.hash).toBe("");
    const plain = navEvent([new FakeElement("BUTTON"), new FakeElement("BODY")]);
    run.dispatch("click", plain);
    expect(plain.prevented).toBe(0);
    const noHref = navEvent([new FakeElement("A")]);
    run.dispatch("click", noHref);
    expect(noHref.prevented).toBe(0);
  });
});

// A srcdoc document's URL is about:srcdoc while its base is the page's file URL, so the browser refuses
// every History URL with SecurityError (Chromium and WebKit). isolate.js keeps the state and the script.
describe("isolate.js keeps History calls with a URL from stopping the canvas", () => {
  const methods = ["pushState", "replaceState"] as const;
  type Call = (this: unknown, ...args: unknown[]) => void;
  const call = (h: FakeHistory, name: (typeof methods)[number], ...args: unknown[]) => (h[name] as Call).apply(h, args);

  test.each(methods)("%s with a URL the browser refuses records the state without the URL, on the same receiver", (name) => {
    const { history } = runIsolate(() => []);
    expect(() => call(history, name, { step: 2 }, "", "/step-2")).not.toThrow();
    expect(history.calls.map(c => [c.name, c.args, c.self === history])).toEqual([
      [name, [{ step: 2 }, "", "/step-2"], true],
      [name, [{ step: 2 }, ""], true],
    ]);
    expect(history.state).toEqual({ step: 2 });
  });

  test.each(methods)("%s without a URL, or with one the browser takes, is one native call", (name) => {
    const { history } = runIsolate(() => []);
    for (const args of [[{ a: 1 }, ""], [{ a: 2 }, "", undefined], [{ a: 3 }, "", null]]) {
      history.calls = [];
      call(history, name, ...args);
      expect(history.calls.map(c => c.args)).toEqual([args]);
    }
    history.urlError = null;
    history.calls = [];
    call(history, name, { a: 4 }, "", "/x");
    expect(history.calls.map(c => c.args)).toEqual([[{ a: 4 }, "", "/x"]]);
  });

  test.each(methods)("%s lets any other error, and a retry that fails, through", (name) => {
    const { history } = runIsolate(() => []);
    expect(() => call(history, name, { clone: () => 1 }, "", "/x")).toThrow(expect.objectContaining({ name: "DataCloneError" }));
    expect(history.calls).toHaveLength(1);
    history.calls = [];
    history.urlError = "TypeError";
    expect(() => call(history, name, {}, "", "/x")).toThrow(expect.objectContaining({ name: "TypeError" }));
    expect(history.calls).toHaveLength(1);
    history.calls = [];
    history.urlError = "SecurityError";
    history.retryError = "InvalidStateError";
    expect(() => call(history, name, {}, "", "/x")).toThrow(expect.objectContaining({ name: "InvalidStateError" }));
    expect(history.calls).toHaveLength(2);
  });
});

// isolate.js decides a link click as the prototype window's script does, on the same shared table and real DOM. A
// script before isolate.js sets the iframe name prototype.js would, since the test document is not the page's iframe.
interface ClickCase {
  name: string;
  html: string;
  playing: string;
  click: string;
  shadowHost?: string;
  iframe?: string;
  posts: { goto: string | null } | null;
}
const clicks = JSON.parse(readFileSync(new URL("../../../schema/fixtures/prototype-links/clicks.json", import.meta.url), "utf8")) as { cases: ClickCase[] };

const isolateDocument = (frame: string, body: string) =>
  `<!doctype html><html><head><script>window.name = ${JSON.stringify(frame)};</script><script>(function () {\n${isolateJs}\n})();</script></head><body>${body}</body></html>`;

describe("isolate.js follows links in a real DOM", { timeout: 60_000 }, () => {

  // Loads the document, checks the frame played, clicks `selector` and returns what the click posted.
  const clickIn = async (frameId: string, html: string, selector: string, host: string | null = null, iframe?: string) => {
    const frame = await dom.load(isolateDocument(frameId, html));
    const before = await dom.flush(frame);
    expect(before).toEqual([{ type: "doan-prototype", state: "ready" }]);
    const target = iframe === undefined ? frame : await (await frame.$(iframe))?.contentFrame();
    if (!target) throw new Error(`no iframe ${iframe}`);
    await target.evaluate(({ selector, host }) => {
      const root = host === null ? document : document.querySelector(host)!.shadowRoot!;
      (root.querySelector(selector) as HTMLElement).click();
    }, { selector, host });
    return { frame, posted: (await dom.flush(target)).slice(before.length) };
  };

  describe("click decisions of the shared table", () => {
    test.each(clicks.cases)("$name", async ({ html, playing, click, shadowHost, iframe, posts }) => {
      const { posted } = await clickIn(playing, html, click, shadowHost ?? null, iframe);
      expect(posted).toEqual(posts === null ? [] : [{ type: "doan-prototype", ...posts }]);
    });
  });

  const frames = (link: string, script = "") =>
    `<div data-doan-frame="a" data-doan-prototype="390x844">${link}</div><div data-doan-frame="b" data-doan-prototype="390x844"></div>${script}`;

  // isolate.js takes a followed link's href off while the browser would act on it, so the document stays without
  // isolate.js cancelling the click.
  test("a link on <a href> to another document is followed, and the document stays", async () => {
    const { frame, posted } = await clickIn("a", frames(`<a id="x" href="other.html" data-doan-goto="b">Next</a>`), "#x");
    expect(posted).toEqual([{ type: "doan-prototype", goto: "b" }]);
    expect(await frame.evaluate(() => [location.href, document.querySelector("[data-doan-proto-frame]")?.getAttribute("data-doan-frame")])).toEqual(["about:srcdoc", "a"]);
  });

  test("a link on <a href=\"#…\"> is followed without moving to the fragment", async () => {
    const { frame, posted } = await clickIn("a", frames(`<a id="x" href="#sec" data-doan-goto="b">Next</a>`), "#x");
    expect(posted).toEqual([{ type: "doan-prototype", goto: "b" }]);
    expect(await frame.evaluate(() => location.hash)).toBe("");
  });

  test("an <a href=\"#…\"> with no link still moves to the fragment and posts nothing", async () => {
    const { frame, posted } = await clickIn("a", frames(`<a id="x" href="#sec">Section</a>`), "#x");
    expect(posted).toEqual([]);
    expect(await frame.evaluate(() => location.hash)).toBe("#sec");
  });

  test("the canvas's own preventDefault on a link with an href still stops it, and the fragment stays", async () => {
    const script = `<script>document.getElementById("x").addEventListener("click", event => event.preventDefault());</script>`;
    const { frame, posted } = await clickIn("a", frames(`<a id="x" href="#sec" data-doan-goto="b">Next</a>`, script), "#x");
    expect(posted).toEqual([]);
    expect(await frame.evaluate(() => location.hash)).toBe("");
  });

  test("a frame a script makes after the load handlers plays within 2 s, and its links are followed", async () => {
    const script = `<script>addEventListener("load", () => setTimeout(() => document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(frames(`<a id="x" data-doan-goto="b">Next</a>`))}), 300));</script>`;
    const frame = await dom.load(isolateDocument("a", script));
    expect(await dom.flush(frame)).toEqual([]);
    await frame.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    const before = await dom.flush(frame);
    expect(before).toEqual([{ type: "doan-prototype", state: "ready" }]);
    await frame.evaluate(() => (document.getElementById("x") as HTMLElement).click());
    expect((await dom.flush(frame)).slice(before.length)).toEqual([{ type: "doan-prototype", goto: "b" }]);
  });

  test("nothing is followed when the frame did not play", async () => {
    const frame = await dom.load(isolateDocument("zz", frames(`<a id="x" data-doan-goto="b">Next</a>`)));
    // The missing report comes at the end of the 2 s wait after the load handlers.
    await frame.evaluate(() => new Promise(resolve => setTimeout(resolve, 2100)));
    const before = await dom.flush(frame);
    expect(before).toEqual([{ type: "doan-prototype", state: "missing" }]);
    await frame.evaluate(() => (document.getElementById("x") as HTMLElement).click());
    expect((await dom.flush(frame)).slice(before.length)).toEqual([]);
  });

  // A click whose bubble phase never reaches the window still posts and leaves nothing for the next click. No href here:
  // it comes off only in the window's bubble phase, so on an <a href> the test frame would leave.
  test("a canvas listener that stops propagation does not stop a link, and the next click is decided on its own", async () => {
    const script = `<script>let n = 0;
      document.getElementById("x").addEventListener("click", event => { n += 1; if (n === 1) event.stopPropagation(); });
      window.addEventListener("click", event => { if (n === 2) event.preventDefault(); });</script>`;
    const { frame, posted } = await clickIn("a", frames(`<a id="x" data-doan-goto="b">Next</a>`, script), "#x");
    expect(posted).toEqual([{ type: "doan-prototype", goto: "b" }]);
    const before = await dom.flush(frame);
    await frame.evaluate(() => (document.getElementById("x") as HTMLElement).click());
    expect((await dom.flush(frame)).slice(before.length)).toEqual([]);
    await frame.evaluate(() => (document.getElementById("x") as HTMLElement).click());
    expect((await dom.flush(frame)).slice(before.length)).toEqual([{ type: "doan-prototype", goto: "b" }]);
  });

  // The canvas's cancel is judged by the final defaultPrevented, as in the prototype window; isolate.js cancels no
  // followed click itself. Each case checks that the document stayed and the href is back after the timer.
  describe.each([["#sec"], ["other.html"], [null]])("a link with href %s", href => {
    // The href's attribute node as the page parsed it, to check that the same node comes back.
    const link = `<a id="x"${href === null ? "" : ` href="${href}"`} data-doan-goto="b">Next</a>` +
      `<script>window.parsedHref = document.getElementById("x").getAttributeNode("href");</script>`;
    const before = (body: string) => `<script>${body}</script>`;
    const during = (body: string) => `<script>document.getElementById("x").addEventListener("click", event => { ${body} });</script>`;
    // The URL, the frame playing, the href, and whether it is the parsed node, with no namespace.
    const after = (frame: Frame) => frame.evaluate(() => {
      const node = document.getElementById("x")!.getAttributeNode("href");
      const parsed = (window as unknown as { parsedHref: Attr | null }).parsedHref;
      return [location.href, document.querySelector("[data-doan-proto-frame]")?.getAttribute("data-doan-frame"), node?.value ?? null, node === parsed, node?.namespaceURI ?? null];
    });

    test.each([
      ["element preventDefault()", during("event.preventDefault();")],
      ["document bubble preventDefault()", before(`document.addEventListener("click", event => event.preventDefault());`)],
      ["window bubble preventDefault()", before(`window.addEventListener("click", event => event.preventDefault());`)],
      ["window capture preventDefault()", before(`window.addEventListener("click", event => event.preventDefault(), true);`)],
      ["window bubble returnValue = false", before(`window.addEventListener("click", event => { event.returnValue = false; });`)],
      ["window.onclick returning false", before("window.onclick = () => false;")],
      ["window preventDefault() added during the click", during(`window.addEventListener("click", e => e.preventDefault(), { once: true });`)],
      ["window returnValue = false added during the click", during(`window.addEventListener("click", e => { e.returnValue = false; }, { once: true });`)],
      ["window.onclick returning false, set during the click", during("window.onclick = () => false;")],
      ["a preventDefault bound during the click, called from a later listener", during(`const cancel = event.preventDefault.bind(event); window.addEventListener("click", () => cancel(), { once: true });`)],
      ["Event.prototype.preventDefault.call(event) from a listener added during the click", during(`window.addEventListener("click", e => Event.prototype.preventDefault.call(e), { once: true });`)],
      ["Object.preventExtensions, then preventDefault() from a listener added during the click", during(`Object.preventExtensions(event); window.addEventListener("click", e => e.preventDefault(), { once: true });`)],
    ])("cancelled by %s: no goto, the document stays and keeps its href", async (_name, script) => {
      const { frame, posted } = await clickIn("a", frames(link, script), "#x");
      expect(posted).toEqual([]);
      expect(await after(frame)).toEqual(["about:srcdoc", "a", href, true, null]);
    });

    test.each([
      ["no canvas handler", ""],
      // The browser ignores a cancel from a passive listener, so it is no cancel.
      ["a passive window listener added during the click calling preventDefault()", during(`window.addEventListener("click", e => e.preventDefault(), { once: true, passive: true });`)],
    ])("followed with %s: the goto, and the document stays and keeps its href", async (_name, script) => {
      const { frame, posted } = await clickIn("a", frames(link, script), "#x");
      expect(posted).toEqual([{ type: "doan-prototype", goto: "b" }]);
      expect(await after(frame)).toEqual(["about:srcdoc", "a", href, true, null]);
    });

    test("an href the canvas sets during the click, with a cancel, is kept", async () => {
      const script = during(`window.addEventListener("click", e => { document.getElementById("x").setAttribute("href", "#new"); e.preventDefault(); }, { once: true });`);
      const { frame, posted } = await clickIn("a", frames(link, script), "#x");
      expect(posted).toEqual([]);
      expect(await after(frame)).toEqual(["about:srcdoc", "a", "#new", false, null]);
    });
  });

  test("an href the canvas adds during the click is no cancel: the link is followed and the document stays", async () => {
    const script = `<script>document.getElementById("x").addEventListener("click", event => event.currentTarget.setAttribute("href", "other.html"));</script>`;
    const { frame, posted } = await clickIn("a", frames(`<a id="x" data-doan-goto="b">Next</a>`, script), "#x");
    expect(posted).toEqual([{ type: "doan-prototype", goto: "b" }]);
    expect(await frame.evaluate(() => [location.href, document.getElementById("x")!.getAttribute("href")])).toEqual(["about:srcdoc", "other.html"]);
  });

  // An SVG link activates its href, else its href in the XLink namespace, whatever the prefix: every one comes off and
  // the same attribute node goes back.
  describe("SVG links", () => {
    const XLINK = "http://www.w3.org/1999/xlink";
    // Clicks #x (an SVG element has no click(); a dispatched click runs the same activation) and returns the posts, the
    // URL, and for each href node saved before the click: its value, whether it is back as the same node, its namespace.
    const clickSvg = async (svg: string, setup = "") => {
      const frame = await dom.load(isolateDocument("a", frames(svg, `<script>${setup}
        window.savedHrefs = [...document.getElementById("x").attributes].filter(a => a.localName === "href");</script>`)));
      const loaded = await dom.flush(frame);
      await frame.evaluate(() => document.getElementById("x")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true })));
      const posted = (await dom.flush(frame)).slice(loaded.length);
      const facts = await frame.evaluate(() => {
        const x = document.getElementById("x")!;
        const saved = (window as unknown as { savedHrefs: Attr[] }).savedHrefs;
        return { url: location.href, hrefs: saved.map(a => [a.name, a.value, x.getAttributeNodeNS(a.namespaceURI, "href") === a, a.namespaceURI]) };
      });
      return { posted, ...facts };
    };
    const both = `<svg><a id="x" href="#one" xlink:href="#two" data-doan-goto="b"><text y="10">Next</text></a></svg>`;

    test("with both href and xlink:href, followed: both come off and back, and the document stays", async () => {
      expect(await clickSvg(both)).toEqual({
        posted: [{ type: "doan-prototype", goto: "b" }], url: "about:srcdoc",
        hrefs: [["href", "#one", true, null], ["xlink:href", "#two", true, XLINK]],
      });
    });

    test("with both href and xlink:href, cancelled: no goto and both are back", async () => {
      const cancel = `document.getElementById("x").addEventListener("click", event => event.preventDefault());`;
      expect(await clickSvg(both, cancel)).toEqual({
        posted: [], url: "about:srcdoc",
        hrefs: [["href", "#one", true, null], ["xlink:href", "#two", true, XLINK]],
      });
    });

    test("xlink:href alone comes off and back", async () => {
      const svg = `<svg><a id="x" xlink:href="other.html" data-doan-goto="b"><text y="10">Next</text></a></svg>`;
      expect(await clickSvg(svg)).toEqual({ posted: [{ type: "doan-prototype", goto: "b" }], url: "about:srcdoc", hrefs: [["xlink:href", "other.html", true, XLINK]] });
    });

    test("an XLink href written with another prefix comes off and back", async () => {
      const svg = `<svg><a id="x" data-doan-goto="b"><text y="10">Next</text></a></svg>`;
      const setup = `document.getElementById("x").setAttributeNS("${XLINK}", "l:href", "other.html");`;
      expect(await clickSvg(svg, setup)).toEqual({ posted: [{ type: "doan-prototype", goto: "b" }], url: "about:srcdoc", hrefs: [["l:href", "other.html", true, XLINK]] });
    });
  });

  // Only the hrefs a browser follows come off: the one with no namespace and the XLink one. An href attribute in another
  // namespace is the canvas's own state, which a listener added during the click still reads, and may cancel on.
  test.each([[null], ["#sec"]])("an href in another namespace stays on the link during the click (href %s)", async href => {
    const html = `<a id="x"${href === null ? "" : ` href="${href}"`} data-doan-goto="b">Next</a>`;
    const script = `<script>const x = document.getElementById("x");
      x.setAttributeNS("urn:canvas", "state:href", "blocked"); window.state = x.getAttributeNodeNS("urn:canvas", "href"); window.seen = [];
      x.addEventListener("click", () => window.addEventListener("click", event => {
        const value = x.getAttributeNS("urn:canvas", "href"); seen.push(value); if (value === "blocked") event.preventDefault();
      }, { once: true }));</script>`;
    const { frame, posted } = await clickIn("a", frames(html, script), "#x");
    expect(posted).toEqual([]);
    expect(await frame.evaluate(() => {
      const w = window as unknown as { seen: unknown[]; state: Attr };
      const x = document.getElementById("x")!;
      return [location.href, w.seen, x.getAttributeNodeNS("urn:canvas", "href") === w.state, x.getAttribute("href")];
    })).toEqual(["about:srcdoc", ["blocked"], true, href]);
  });

  // The canvas may take the detached href node during the click and put it on another element; it keeps it there, and
  // the click is still decided.
  test.each([[false], [true]])("an href node the canvas moves to another element during the click stays there (cancelled: %s)", async cancelled => {
    const html = `<a id="x" href="#sec" data-doan-goto="b">Next</a><a id="y">Other</a>`;
    const script = `<script>window.errors = []; window.addEventListener("error", event => errors.push(event.message));
      const node = document.getElementById("x").getAttributeNode("href"); window.moved = node;
      document.getElementById("x").addEventListener("click", () => window.addEventListener("click", event => {
        document.getElementById("y").setAttributeNode(node);${cancelled ? " event.preventDefault();" : ""}
      }, { once: true }));</script>`;
    const { frame, posted } = await clickIn("a", frames(html, script), "#x");
    expect(posted).toEqual(cancelled ? [] : [{ type: "doan-prototype", goto: "b" }]);
    expect(await frame.evaluate(() => {
      const w = window as unknown as { errors: string[]; moved: Attr };
      return [location.href, w.errors, document.getElementById("x")!.hasAttribute("href"), document.getElementById("y")!.getAttributeNode("href") === w.moved];
    })).toEqual(["about:srcdoc", [], false, true]);
  });

  // A documented limit: a listener added during the click that sets the href again after ours lets the frame navigate,
  // so the test's top window reads what happened; a busy document can make the message arrive with no source.
  test.each([[0], [300]])("an href the canvas sets again after ours came off is followed by the browser too (busy %i ms after the click)", async busy => {
    const script = `<script>document.getElementById("x").addEventListener("click", () =>
      window.addEventListener("click", () => document.getElementById("x").setAttribute("href", "#new"), { once: true }));</script>`;
    const frame = await dom.load(isolateDocument("a", frames(`<a id="x" href="#sec" data-doan-goto="b">Next</a>`, script)));
    const top = frame.parentFrame()!;
    await dom.flush(frame);
    await bounded(frame.evaluate(busy => {
      if (busy > 0) setTimeout(() => { for (const end = Date.now() + busy; Date.now() < end;); }, 0);
      (document.getElementById("x") as HTMLElement).click();
    }, busy), 15_000, "click");
    // The poll gives up on its own and returns what it saw, so a missing goto or navigation shows in the expectations
    // below instead of as a bare test timeout; `bounded` names the poll if the page itself stops answering.
    const seen = await bounded(top.evaluate(() => new Promise<{ posted: unknown[]; url: string }>(resolve => {
      const w = window as unknown as { doanPosted: unknown[]; doanFrame: HTMLIFrameElement };
      const end = Date.now() + 10_000;
      const check = () => {
        const url = w.doanFrame.contentWindow!.location.href;
        if ((url !== "about:srcdoc" && w.doanPosted.some(m => (m as { goto?: string }).goto !== undefined)) || Date.now() >= end) resolve({ posted: w.doanPosted, url });
        else setTimeout(check, 10);
      };
      check();
    })), 15_000, "goto and navigation poll");
    expect(seen.posted.filter(m => (m as { goto?: string }).goto !== undefined)).toEqual([{ type: "doan-prototype", goto: "b" }]);
    expect(seen.url).not.toBe("about:srcdoc");
    expect(seen.url.endsWith("#new")).toBe(true);
  });

  test("a click() the canvas makes from its handler is decided on its own, and so is the outer click", async () => {
    const script = `<script>
      document.getElementById("x").addEventListener("click", () => document.getElementById("y").click());
      window.addEventListener("click", event => { if (event.target === document.getElementById("y")) event.preventDefault(); });</script>`;
    for (const href of ["#sec", "other.html", null]) {
      const outer = `<a id="x"${href === null ? "" : ` href="${href}"`} data-doan-goto="b">Next</a><a id="y" href="#sec" data-doan-goto="c">Inner</a>`;
      const { frame, posted } = await clickIn("a", frames(outer, script), "#x");
      expect(posted, String(href)).toEqual([{ type: "doan-prototype", goto: "b" }]);
      expect(await frame.evaluate(() => [location.href, document.getElementById("y")!.getAttribute("href")])).toEqual(["about:srcdoc", "#sec"]);
    }
  });

  // Links isolate.js does not follow keep the handling every link had: the default is stopped, a # link moves within
  // the document.
  test("a link to another document that is not followed is still stopped", async () => {
    for (const html of [`<a id="x" href="other.html">Other</a>`, `</div><div data-doan-frame="c" data-doan-prototype="1x1"><a id="x" href="other.html" data-doan-goto="b">Other</a>`]) {
      const { frame, posted } = await clickIn("a", frames(html), "#x");
      expect(posted, html).toEqual([]);
      expect(await frame.evaluate(() => [location.href, document.getElementById("x")!.getAttribute("href")]), html).toEqual(["about:srcdoc", "other.html"]);
    }
  });

  test("a # link outside the playing frame moves within the document, as an ordinary link", async () => {
    const html = `</div><div data-doan-frame="c" data-doan-prototype="1x1"><a id="x" href="#sec" data-doan-goto="b">Other</a>`;
    const { frame, posted } = await clickIn("a", frames(html), "#x");
    expect(posted).toEqual([]);
    expect(await frame.evaluate(() => location.hash)).toBe("#sec");
  });
});

describe("prototype.js plays the group one frame at a time", () => {
  const fns = () => loadFunctions(protoJs, ["nextPhase", "phaseView", "acceptMessage", "resolveHash", "hashFor", "gotoTarget", "pageTitle"]);

  test("waiting hides both; ready shows the frame; missing and the timeout show the line with the frame hidden", () => {
    const { nextPhase, phaseView } = fns();
    expect(phaseView("waiting")).toEqual({ frameShown: false, lineShown: false });
    expect(phaseView(nextPhase("waiting", "ready"))).toEqual({ frameShown: true, lineShown: false });
    expect(phaseView(nextPhase("waiting", "missing"))).toEqual({ frameShown: false, lineShown: true });
    expect(phaseView(nextPhase("waiting", "timeout"))).toEqual({ frameShown: false, lineShown: true });
  });

  test("a ready after the timeout clears the line and shows the frame", () => {
    const { nextPhase, phaseView } = fns();
    expect(phaseView(nextPhase(nextPhase("waiting", "timeout"), "ready"))).toEqual({ frameShown: true, lineShown: false });
  });

  test("ready and missing are final: nothing after them changes the page", () => {
    const { nextPhase } = fns();
    for (const input of ["ready", "missing", "timeout"]) {
      expect(nextPhase("ready", input)).toBe("ready");
      expect(nextPhase("missing", input)).toBe("missing");
    }
    expect(nextPhase(nextPhase("waiting", "timeout"), "timeout")).toBe("late");
  });

  test("only the iframe's own window with the opaque origin counts, with one of the two states or a goto value", () => {
    const { acceptMessage } = fns();
    const win = {};
    const ok = (data: unknown, source: unknown = win, origin = "null") => acceptMessage({ source, origin, data }, win);
    expect(ok({ type: "doan-prototype", state: "ready" })).toEqual({ state: "ready" });
    expect(ok({ type: "doan-prototype", state: "missing" })).toEqual({ state: "missing" });
    expect(ok({ type: "doan-prototype", goto: "b" })).toEqual({ goto: "b" });
    expect(ok({ type: "doan-prototype", goto: "" })).toEqual({ goto: "" });
    expect(ok({ type: "doan-prototype", state: "ready" }, {})).toBeNull();
    expect(ok({ type: "doan-prototype", goto: "b" }, {})).toBeNull();
    expect(ok({ type: "doan-prototype", state: "ready" }, win, "file://")).toBeNull();
    for (const data of [null, "ready", { state: "ready" }, { goto: "b" }, { type: "layout", state: "ready" }, { type: "doan-prototype", state: "timeout" }, { type: "doan-prototype" },
      { type: "doan-prototype", goto: null }, { type: "doan-prototype", goto: 1 }, { type: "doan-prototype", goto: ["b"] }]) {
      expect(ok(data), JSON.stringify(data)).toBeNull();
    }
  });

  // The hash is the public address of a frame: `#<encodeURIComponent(id)>`, read the same way on opening and on every
  // hash change.
  test("resolveHash: an empty, undecodable or unknown hash is the start frame; an encoded id of the group is that frame", () => {
    const { resolveHash, hashFor } = fns();
    const fox = "\u{1F98A}".repeat(100);
    const ids = ["start", "a b", "a%20b", "#x", "%", "ü", "?q&r=1/2", fox];
    for (const hash of ["", "#", "#%E0", "#%", "#%zz", "#nope", "#START", "#start%20", "#a+b"]) expect(resolveHash(hash, ids, "start"), hash).toBe("start");
    expect(resolveHash("#a%20b", ids, "start")).toBe("a b");
    expect(resolveHash("#a%2520b", ids, "start")).toBe("a%20b");
    expect(resolveHash("#%23x", ids, "start")).toBe("#x");
    expect(resolveHash("#%25", ids, "start")).toBe("%");
    expect(resolveHash("#%C3%BC", ids, "start")).toBe("ü");
    // A browser may show a non-ASCII hash decoded, as typed: it is still the same frame.
    expect(resolveHash("#ü", ids, "start")).toBe("ü");
    for (const id of ids) {
      expect(hashFor(id), id).toBe(`#${encodeURIComponent(id)}`);
      expect(resolveHash(hashFor(id), ids, "start"), id).toBe(id);
    }
    expect(fox.length).toBe(200);
    expect(resolveHash(hashFor(fox), ids.filter(id => id !== fox), "start")).toBe("start");
  });

  test("gotoTarget: only the first goto of a ready frame, to a frame of the group, is followed; its own frame included", () => {
    const { gotoTarget } = fns();
    const ids = ["a", "b", "c"];
    const run = (phase: string, followed = false) => ({ id: "a", phase, followed });
    expect(gotoTarget("b", run("ready"), ids)).toBe("b");
    expect(gotoTarget("a", run("ready"), ids)).toBe("a");
    for (const phase of ["waiting", "late", "missing"]) expect(gotoTarget("b", run(phase), ids), phase).toBeNull();
    expect(gotoTarget("b", run("ready", true), ids)).toBeNull();
    for (const value of ["", "nope", "B", " b"]) expect(gotoTarget(value, run("ready"), ids), value).toBeNull();
  });

  test("the tab title names the frame shown", () => {
    expect(fns().pageTitle("Sign up (phone)")).toBe("Sign up (phone) — Prototype");
  });

  // The page as prototype.js drives it, over stand-ins for the few browser objects it touches: iframes it makes,
  // their classes and inert flags, the line, the tab title, focus, the location's hash and the timers.
  interface PageFrame {
    log: string[]; attributes: Map<string, string>; className: string; title: string; name: string; srcdoc: string; inert: boolean;
    contentWindow: object; classes: Set<string>; removed: boolean; appended: boolean;
  }
  const GROUP = [{ id: "a", title: "A" }, { id: "b", title: "Basket" }, { id: "c d", title: "c d" }];
  function runPage(hash = "", start = "a", frames = GROUP) {
    const iframes: PageFrame[] = [];
    const log: string[] = [];
    const line = { hidden: true };
    const listeners = new Map<string, (event: unknown) => void>();
    const timers: { fn: () => void; ms: number; cleared: boolean; done: boolean }[] = [];
    const location = {
      current: hash, assigned: [] as string[], replaced: [] as string[],
      get hash() { return this.current; },
      set hash(value: string) { this.assigned.push(value); this.current = value; },
      replace(url: string) { this.replaced.push(url); this.current = url; },
    };
    const body = {};
    const document = {
      title: `${frames.find(frame => frame.id === start)!.title} — Prototype`,
      activeElement: body as unknown,
      body: { append: (el: PageFrame) => { el.appended = true; log.push(`append ${el.name}`); } },
      getElementById: (id: string) => ({
        "doan-prototype": { textContent: JSON.stringify({ start, frames }) },
        canvas: { getAttribute: (name: string) => (name === "data-srcdoc" ? "<p>canvas</p>" : null) },
        line,
      } as Record<string, unknown>)[id] ?? null,
      createElement: (tag: string) => {
        if (tag !== "iframe") throw new Error(tag);
        const state = { log, attributes: new Map<string, string>(), className: "", title: "", name: "", srcdoc: "", inert: false, contentWindow: {}, classes: new Set<string>(), removed: false, appended: false };
        const el = {
          get log() { return state.log; }, get attributes() { return state.attributes; }, get contentWindow() { return state.contentWindow; },
          get classes() { return state.classes; }, get removed() { return state.removed; }, get appended() { return state.appended; }, set appended(v: boolean) { state.appended = v; },
          get className() { return state.className; }, set className(v: string) { state.className = v; },
          get title() { return state.title; }, set title(v: string) { state.title = v; },
          get inert() { return state.inert; }, set inert(v: boolean) { state.inert = v; },
          get name() { return state.name; }, set name(v: string) { log.push(`name ${v}`); state.name = v; },
          get srcdoc() { return state.srcdoc; }, set srcdoc(v: string) { log.push("srcdoc"); state.srcdoc = v; },
          setAttribute(name: string, value: string) { log.push(name); state.attributes.set(name, value); },
          classList: { toggle: (name: string, on: boolean) => { if (on) state.classes.add(name); else state.classes.delete(name); } },
          remove() { state.removed = true; },
          focus() { document.activeElement = el; },
        };
        iframes.push(el as unknown as PageFrame);
        return el;
      },
    };
    runInNewContext(`(function () {\n${protoJs}\n})();`, {
      JSON, document, location, encodeURIComponent, decodeURIComponent,
      window: { addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn) },
      setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms, cleared: false, done: false }),
      clearTimeout: (id: number) => { if (timers[id - 1]) timers[id - 1]!.cleared = true; },
    });
    const live = () => iframes.filter(frame => !frame.removed);
    return {
      iframes, log, location, document, timers, live,
      // The iframes still in the page, by frame, and which one shows.
      view: () => live().map(frame => `${frame.name}${frame.classes.has("shown") ? " shown" : ""}${frame.inert ? " inert" : ""}`),
      line: () => !line.hidden,
      send: (frame: PageFrame, data: object) => listeners.get("message")!({ source: frame.contentWindow, origin: "null", data: { type: "doan-prototype", ...data } }),
      ready: (frame: PageFrame) => listeners.get("message")!({ source: frame.contentWindow, origin: "null", data: { type: "doan-prototype", state: "ready" } }),
      hashchange: (to?: string) => { if (to !== undefined) location.current = to; listeners.get("hashchange")!({}); },
      // The timers still pending, run once.
      timeouts: () => { for (const timer of timers.filter(t => !t.cleared && !t.done)) { timer.done = true; timer.fn(); } },
      pending: () => timers.filter(t => !t.cleared && !t.done).map(t => t.ms),
    };
  }

  test("opening with no hash plays the start frame and sets its hash without a history entry", () => {
    const page = runPage("", "b");
    expect(page.location.replaced).toEqual(["#b"]);
    expect(page.location.assigned).toEqual([]);
    expect(page.iframes).toHaveLength(1);
    const [frame] = page.iframes;
    // sandbox before the name and the canvas, and all three before the iframe is in the page.
    expect(page.log).toEqual(["sandbox", "name b", "srcdoc", "append b"]);
    expect(frame!.attributes.get("sandbox")).toBe("allow-scripts allow-forms");
    expect([frame!.className, frame!.title, frame!.srcdoc]).toEqual(["proto-frame", "Basket", "<p>canvas</p>"]);
    expect(page.document.title).toBe("Basket — Prototype");
    expect(page.view()).toEqual(["b"]);
    expect(page.pending()).toEqual([10000]);
    page.ready(frame!);
    expect(page.view()).toEqual(["b shown"]);
    expect(page.line()).toBe(false);
    // The hash change the replace makes finds the frame already shown.
    page.hashchange();
    expect(page.iframes).toHaveLength(1);
  });

  test("opening with a hash plays the frame it names, or the start frame when it names none of the group", () => {
    for (const [hash, id, title] of [["#c%20d", "c d", "c d"], ["#b", "b", "Basket"], ["#zz", "a", "A"], ["#%E0", "a", "A"], ["#", "a", "A"], ["#c d", "c d", "c d"]] as const) {
      const page = runPage(hash);
      expect(page.iframes.map(frame => frame.name), hash).toEqual([id]);
      expect(page.location.replaced, hash).toEqual([`#${encodeURIComponent(id)}`]);
      expect(page.document.title, hash).toBe(`${title} — Prototype`);
    }
  });

  test("a goto changes the hash and the title at once; the hash change plays the frame, the old one shown and inert until it is ready", () => {
    const page = runPage();
    const [a] = page.iframes;
    page.ready(a!);
    page.send(a!, { goto: "b" });
    expect(page.location.assigned).toEqual(["#b"]);
    expect(page.document.title).toBe("Basket — Prototype");
    expect(page.iframes).toHaveLength(1);
    page.hashchange();
    const b = page.iframes[1]!;
    expect([b.name, b.title, b.attributes.get("sandbox")]).toEqual(["b", "Basket", "allow-scripts allow-forms"]);
    expect(page.view()).toEqual(["a shown inert", "b"]);
    page.ready(b);
    expect(page.view()).toEqual(["b shown"]);
    expect(page.line()).toBe(false);
  });

  test("a goto counts only from the current iframe once its frame is ready, only the first one, and only into the group", () => {
    const page = runPage();
    const [a] = page.iframes;
    page.send(a!, { goto: "b" });
    expect(page.location.assigned).toEqual([]);
    page.ready(a!);
    page.send(a!, { goto: "nope" });
    page.send(a!, { goto: "" });
    page.send(a!, { goto: null });
    expect(page.location.assigned).toEqual([]);
    page.send(a!, { goto: "c d" });
    page.send(a!, { goto: "b" });
    expect(page.location.assigned).toEqual(["#c%20d"]);
    page.hashchange();
    const c = page.iframes[1]!;
    // The old document's messages, a ready included, no longer count.
    page.ready(a!);
    page.send(a!, { goto: "b" });
    expect(page.view()).toEqual(["a shown inert", "c d"]);
    expect(page.location.assigned).toEqual(["#c%20d"]);
    page.ready(c);
    page.send(c, { goto: "a" });
    expect(page.location.assigned).toEqual(["#c%20d", "#a"]);
  });

  test("a goto to the frame playing restarts it without a hash entry", () => {
    const page = runPage("#b");
    const [b] = page.iframes;
    page.ready(b!);
    page.send(b!, { goto: "b" });
    expect(page.location.assigned).toEqual([]);
    expect(page.iframes).toHaveLength(2);
    const again = page.iframes[1]!;
    expect(page.view()).toEqual(["b shown inert", "b"]);
    page.ready(again);
    expect(page.view()).toEqual(["b shown"]);
    expect(page.document.title).toBe("Basket — Prototype");
  });

  test("Back and Forward replay the frame of the hash, each time new; a hash change to the frame shown does nothing", () => {
    const page = runPage();
    page.ready(page.iframes[0]!);
    page.send(page.iframes[0]!, { goto: "b" });
    page.hashchange();
    page.ready(page.iframes[1]!);
    page.hashchange("#a");
    expect(page.document.title).toBe("A — Prototype");
    expect(page.view()).toEqual(["b shown inert", "a"]);
    page.ready(page.iframes[2]!);
    page.hashchange("#a");
    page.hashchange("#nope");
    expect(page.iframes).toHaveLength(3);
    page.hashchange("#b");
    expect(page.iframes.map(frame => frame.name)).toEqual(["a", "b", "a", "b"]);
    expect(page.location.assigned).toEqual(["#b"]);
  });

  test("an address the group does not name plays the start frame, unless it already plays", () => {
    const page = runPage("#b");
    page.ready(page.iframes[0]!);
    page.hashchange("#zz");
    expect(page.iframes.map(frame => frame.name)).toEqual(["b", "a"]);
    page.ready(page.iframes[1]!);
    page.hashchange("");
    expect(page.iframes).toHaveLength(2);
  });

  test("each frame shown has its own 10 s timer: the line at its timeout, a late ready still shows it", () => {
    const page = runPage();
    page.ready(page.iframes[0]!);
    page.send(page.iframes[0]!, { goto: "b" });
    page.hashchange();
    expect(page.pending()).toEqual([10000]);
    page.timeouts();
    expect(page.view()).toEqual(["b"]);
    expect(page.line()).toBe(true);
    page.ready(page.iframes[1]!);
    expect(page.view()).toEqual(["b shown"]);
    expect(page.line()).toBe(false);
  });

  test("a frame missing from its document shows the line at once, in place of the old frame", () => {
    const page = runPage();
    page.ready(page.iframes[0]!);
    page.send(page.iframes[0]!, { goto: "b" });
    page.hashchange();
    page.send(page.iframes[1]!, { state: "missing" });
    expect(page.view()).toEqual(["b"]);
    expect(page.line()).toBe(true);
    // Back from a frame that did not load plays and shows again.
    page.hashchange("#a");
    expect(page.line()).toBe(true);
    page.ready(page.iframes[2]!);
    expect(page.view()).toEqual(["a shown"]);
    expect(page.line()).toBe(false);
  });

  test("a move while another loads drops the loading one; the shown one stays until the newest is ready", () => {
    const page = runPage();
    const [a] = page.iframes;
    page.ready(a!);
    page.send(a!, { goto: "b" });
    page.hashchange();
    const b = page.iframes[1]!;
    page.hashchange("#c%20d");
    expect(b.removed).toBe(true);
    expect(page.view()).toEqual(["a shown inert", "c d"]);
    page.ready(b);
    expect(page.view()).toEqual(["a shown inert", "c d"]);
    page.ready(page.iframes[2]!);
    expect(page.view()).toEqual(["c d shown"]);
    expect(page.pending()).toEqual([]);
  });

  test("focus in the old iframe moves to the new one once it is ready; focus elsewhere stays", () => {
    const page = runPage();
    const [a] = page.iframes;
    page.ready(a!);
    page.document.activeElement = a;
    page.send(a!, { goto: "b" });
    page.hashchange();
    const b = page.iframes[1]!;
    expect(page.document.activeElement).toBe(a);
    page.ready(b);
    expect(page.document.activeElement).toBe(b);
    const elsewhere = {};
    page.document.activeElement = elsewhere;
    page.send(b, { goto: "a" });
    page.hashchange();
    page.ready(page.iframes[2]!);
    expect(page.document.activeElement).toBe(elsewhere);
  });

  // The old iframe turns inert at the first move, which takes focus out of it; a second move before the first frame
  // is ready must still hand focus to the frame that ends up shown.
  test("focus follows through a move made while another frame loads", () => {
    const page = runPage();
    const [a] = page.iframes;
    page.ready(a!);
    page.document.activeElement = a;
    page.send(a!, { goto: "b" });
    page.hashchange();
    page.document.activeElement = {};
    page.hashchange("#c%20d");
    const c = page.iframes[2]!;
    page.ready(c);
    expect(page.document.activeElement).toBe(c);
  });
});

describe("prototype viewer files", () => {
  const files: Record<string, string> = { "prototype.html": protoHtml, "prototype.css": protoCss, "prototype.js": protoJs, "isolate.js": isolateJs };

  test("the scripts compile in one function each and inline safely into <script>", () => {
    expect(() => new Script(`(function () {\n${protoJs}\n})();`)).not.toThrow();
    expect(() => new Script(`(function () {\n${isolateJs}\n})();`)).not.toThrow();
    for (const [name, source] of Object.entries({ "prototype.js": protoJs, "isolate.js": isolateJs })) {
      expect(source.length, name).toBeGreaterThan(100);
      expect(source, name).not.toMatch(/<\/script/i);
      expect(source, name).not.toContain("<!--");
      expect(source, name).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function/);
    }
  });

  // The XLink namespace is an identifier, not an address: isolate.js names it to find an SVG link's fallback href. That
  // one literal, quoted as written, is the only exception.
  const ALLOWED_URLS = ['"http://www.w3.org/1999/xlink"'];
  const URL_LIKE = /https?:|@import|url\(/i;
  const withoutAllowed = (source: string) => ALLOWED_URLS.reduce((text, literal) => text.split(literal).join(""), source.replace(/<!--[\s\S]*?-->/, ""));

  test("no file makes a request or carries a URL", () => {
    for (const [name, source] of Object.entries(files)) {
      expect(source.length, name).toBeGreaterThan(100);
      expect(source, name).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b|\bimport\s*\(/);
      expect(withoutAllowed(source), name).not.toMatch(URL_LIKE);
    }
  });

  test("the URL check allows exactly the XLink namespace literal and nothing else", () => {
    expect(ALLOWED_URLS).toEqual(['"http://www.w3.org/1999/xlink"']);
    expect(withoutAllowed('const XLINK = "http://www.w3.org/1999/xlink";')).not.toMatch(URL_LIKE);
    for (const other of ['"http://example.com/"', "'http://www.w3.org/1999/xlink'", '"https://www.w3.org/1999/xlink"', "http://www.w3.org/1999/xlink", '"http://www.w3.org/1999/xlink/x"']) {
      expect(withoutAllowed(`const a = ${other};`), other).toMatch(URL_LIKE);
    }
  });

  test("prototype.html has no CSP and no iframe, prototype.js sandboxes its iframes with allow-scripts allow-forms, and the page has exactly the documented placeholders", () => {
    expect(protoHtml).not.toMatch(/Content-Security-Policy/i);
    expect(protoHtml.replace(/<!--[\s\S]*?-->/, "")).not.toMatch(/<iframe|sandbox=/);
    expect([...protoJs.matchAll(/setAttribute\("sandbox", "([^"]*)"\)/g)].map(m => m[1])).toEqual(["allow-scripts allow-forms"]);
    expect(protoJs).not.toMatch(/allow-(same-origin|top-navigation|popups|modals)/);
    const body = protoHtml.replace(/<!--[\s\S]*?-->/, "");
    const counts = new Map<string, number>();
    for (const m of body.matchAll(/\{\{([A-Za-z_]+)\}\}/g)) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
    expect(Object.fromEntries(counts)).toEqual({ NAME: 1, META: 1, FONT: 1, STYLE: 1, SCRIPT: 1, SRCDOC: 1 });
    expect(protoHtml.match(/<!--[\s\S]*?-->/)?.[0]).not.toContain("{{");
    for (const name of ["prototype.css", "prototype.js", "isolate.js"]) expect(files[name], name).not.toContain("{{");
  });

  test("the placeholders sit where their escaping rule applies", () => {
    expect(protoHtml).toContain("<title>{{NAME}} — Prototype</title>");
    expect(protoHtml).toContain('<style id="doan-font">{{FONT}}</style>');
    expect(protoHtml).toContain('<script type="application/json" id="doan-prototype">{{META}}</script>');
    expect(protoHtml).toContain('<div id="canvas" hidden data-srcdoc="{{SRCDOC}}"></div>');
  });

  test("the page script is the body's last element, after the line and the canvas holder it reads", () => {
    const body = /<body>([\s\S]*?)<\/body>/.exec(protoHtml)?.[1] ?? "";
    expect(body.trimEnd().endsWith("<script>\n{{SCRIPT}}\n</script>")).toBe(true);
    expect(body.indexOf('id="line"')).toBeLessThan(body.indexOf('id="canvas"'));
    expect(body.indexOf('id="canvas"')).toBeLessThan(body.indexOf("{{SCRIPT}}"));
  });

  test("the iframe fills the viewport and starts hidden; only .shown shows it", () => {
    expect(declarations(protoCss, ".proto-frame")).toEqual(["position: fixed", "inset: 0", "width: 100%", "height: 100%", "border: 0", "visibility: hidden"]);
    expect(declarations(protoCss, ".proto-frame.shown")).toEqual(["visibility: visible"]);
    expect(declarations(protoCss, "body")).toContain("overflow: hidden");
    expect(protoJs).toMatch(/classList\.toggle\("shown", view\.frameShown\)/);
  });

  test("the didn't-load line starts hidden, stays hidden while [hidden], and says to ask the sender", () => {
    const line = /<p class="doan-notice doan-panel proto-line" id="line"[^>]*>([\s\S]*?)<\/p>/.exec(protoHtml);
    expect(line?.[0]).toMatch(/ hidden>/);
    expect(line?.[1]!.replace(/<[^>]*>/g, "")).toBe("This prototype’s frame didn’t load. Ask the sender to fix the canvas, then export it again.");
    expect(declarations(protoCss, ".proto-line[hidden]")).toEqual(["display: none"]);
  });
});

// The exported prototype file runs isolate.js alone; the canvas file's player runs the app's run script after it in the
// same document (player.js), so the document is judged by both and must end the same.
describe("ancestor paint around a frame playing from an exported file, in a real DOM", { timeout: 60_000 }, () => {
  const ANCESTOR_PAINT = `<style>
    html { background: rgb(1, 2, 3); }
    body { margin: 0; background: linear-gradient(rgb(31, 41, 55), rgb(17, 24, 39)); }
    #wrap { padding: 8px; background: rgb(250, 250, 250); box-shadow: 0 0 8px rgb(0, 0, 0); outline: 2px solid rgb(255, 0, 0); }
    [data-doan-frame] { border-radius: 24px; }
  </style>`;
  const playing = (style: string) => `${ANCESTOR_PAINT}<div id="wrap"><div data-doan-frame="a" data-doan-prototype="390x844" style="${style}">A</div></div>`;
  const playerDocument = (body: string) =>
    `<!doctype html><html><head><script>window.name = "a";</script><script>(function () {\n${isolateJs}\n})();</script><script>${generated().prototypeScriptSource("a", 1, "about:srcdoc")}</script></head><body>${body}</body></html>`;
  const paint = async (html: string) => {
    const frame = await dom.load(html);
    const posted = await dom.flush(frame);
    expect(posted).toContainEqual({ type: "doan-prototype", state: "ready" });
    return frame.evaluate(() => {
      const read = (el: Element) => {
        const style = getComputedStyle(el);
        return { image: style.backgroundImage, color: style.backgroundColor, shadow: style.boxShadow, outline: style.outlineStyle };
      };
      return { clear: document.documentElement.hasAttribute("data-doan-proto-clear"), html: read(document.documentElement), body: read(document.body), wrap: read(document.getElementById("wrap")!) };
    });
  };
  const CLEARED = { image: "none", color: "rgba(0, 0, 0, 0)", shadow: "none", outline: "none" };

  test.each([["isolate.js", isolateDocument.bind(null, "a")], ["the player's isolate.js and run script", playerDocument]] as const)("%s: an opaque frame clears every ancestor's paint", async (_name, doc) => {
    const seen = await paint(doc(playing("background: rgb(255, 255, 255)")));
    expect(seen).toEqual({ clear: true, html: CLEARED, body: CLEARED, wrap: CLEARED });
  });

  test.each([["isolate.js", isolateDocument.bind(null, "a")], ["the player's isolate.js and run script", playerDocument]] as const)("%s: a transparent frame or a gradient alone keeps ancestor paint", async (_name, doc) => {
    for (const style of ["background: transparent", "background: linear-gradient(rgb(255, 255, 255), rgb(240, 240, 240))"]) {
      const seen = await paint(doc(playing(style)));
      expect(seen.clear, style).toBe(false);
      expect(seen.html.color, style).toBe("rgb(1, 2, 3)");
      expect(seen.body.image, style).toMatch(/^linear-gradient\(/);
      expect(seen.wrap, style).toEqual({ image: "none", color: "rgb(250, 250, 250)", shadow: "rgb(0, 0, 0) 0px 0px 8px 0px", outline: "solid" });
    }
  });

  test("the player's second judgment reads the frame after the first cleared its ancestors, and the clear stays", async () => {
    // An inherited background is the wrapper's until the wrapper's paint goes, then nothing.
    const seen = await paint(playerDocument(playing("background: inherit")));
    expect(seen).toEqual({ clear: true, html: CLEARED, body: CLEARED, wrap: CLEARED });
  });
});

describe("the exported prototype without JavaScript", () => {
  test("a <noscript> style in the head hides the iframe", () => {
    const head = /<head>([\s\S]*?)<\/head>/.exec(protoHtml)?.[1] ?? "";
    expect(head).toContain("<noscript><style>.proto-frame { display: none; }</style></noscript>");
  });

  test("the body's <noscript> carries only the line that says to open the file in a browser", () => {
    const body = /<body>([\s\S]*?)<\/body>/.exec(protoHtml)?.[1] ?? "";
    const noscripts = [...body.matchAll(/<noscript>([\s\S]*?)<\/noscript>/g)].map(m => m[1]!.replace(/<[^>]*>/g, ""));
    expect(noscripts).toEqual(["Open this file in a web browser to play this prototype."]);
  });
});

describe("the prototype page's look is the app's", () => {
  const roots = (css: string): Map<string, string> => {
    const map = new Map<string, string>();
    for (const block of css.matchAll(/:root\s*\{([^}]*)\}/g)) for (const d of block[1]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map.set(d[1]!, d[2]!.trim());
    return map;
  };
  const resolve = (map: Map<string, string>, value: string): string => value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    const next = map.get(name);
    if (next === undefined) throw new Error(`${name} is not defined`);
    return resolve(map, next);
  }).replace(/\s+/g, " ");

  test("every token the page copies resolves to the app's value", () => {
    const app = roots(tokensCss);
    const page = roots(protoCss);
    expect(page.size).toBeGreaterThan(10);
    for (const [name, value] of page) expect(resolve(page, value), name).toBe(resolve(app, app.get(name) ?? `var(${name})`));
  });

  test("the notice and the panel are ds/surfaces.css's", () => {
    for (const selector of [".doan-panel", ".doan-notice", ".doan-alert-icon", ".doan-notice.doan-panel"]) {
      expect(declarations(protoCss, selector), selector).toEqual(declarations(surfacesCss, selector));
    }
  });

  test.each([["shell.css", shellCss], ["prototype.css", protoCss]])("%s: the notice and the panel keep ds/surfaces.css's forced-colours edge", (_name, css) => {
    expect(forcedColours(surfacesCss, ".doan-notice.doan-panel")).not.toEqual([]);
    for (const selector of [".doan-panel", ".doan-notice", ".doan-alert-icon", ".doan-notice.doan-panel"]) {
      expect(forcedColours(css, selector), selector).toEqual(forcedColours(surfacesCss, selector));
    }
  });

  test("the line sits where the export viewer's no-JavaScript line does, on the inset grey", () => {
    expect(declarations(protoCss, ".proto-line")).toEqual(declarations(shellCss, ".vw-noscript"));
    expect(declarations(protoCss, "body")).toContain("background: var(--surface-inset)");
  });
});

describe("inspector message boundary", () => {
  const sender = {};
  const row = { group: "box", label: "Width", value: "<strong>20px</strong>", state: "hardcoded" };
  const selection = { type: "inspection", epoch: 3, seq: 2, rows: [row], nodes: [{ name: "frame", kind: "frame", depth: 0, selected: true, selector: "#frame" }], target: { kind: "frame", id: "frame", index: 0 } };
  function parse(data: unknown, source: unknown = sender, origin = "null", canvasFocused = true) {
    const parser = runInNewContext(lib + "\n" + read("inspectMessage.js") + "\ninspectorMessages") as Lib;
    return parser.parseMessage({ data, source, origin }, sender, 3, 1, canvasFocused);
  }
  test("accepts bounded row text only for the current frame and inspection", () => {
    expect(parse(selection)?.rows).toEqual([row]);
    expect(parse(selection, {})).toBeNull();
    expect(parse(selection, sender, "file://")).toBeNull();
    expect(parse({ ...selection, epoch: 2 })).toBeNull();
    expect(parse({ ...selection, seq: 1 })).toBeNull();
  });
  test("a press or drag start cannot change shell controls after the canvas loses focus", () => {
    const press = { type: "inspect-press", epoch: 3, seq: 2 };
    const drag = { ...press, type: "inspect-text", dragging: true, text: "", rects: [] };
    for (const message of [press, drag]) {
      expect(parse(message, sender, "null", true)).toEqual(message);
      expect(parse(message, sender, "null", false)).toBeNull();
    }
    expect(parse({ ...drag, dragging: false }, sender, "null", false)).not.toBeNull();
  });

  // A forged pointer can only move the board, as a forged wheel already can; the shape is still checked.
  test("a text drag's pointer carries four finite numbers and its pointer id, and counts only from a focused canvas", () => {
    const pointer = { type: "inspect-pointer", epoch: 3, seq: 2, x: 12.5, y: -40, sx: 900.5, sy: 120, id: 1 };
    expect(parse(pointer)).toEqual(pointer);
    expect(parse({ ...pointer, rects: [], extra: 1 })).toEqual(pointer);
    expect(parse(pointer, sender, "null", false)).toBeNull();
    for (const bad of [{ x: "1" }, { x: Number.NaN }, { y: Number.POSITIVE_INFINITY }, { y: undefined }, { x: null }, { sx: undefined }, { sy: "2" }, { id: 1.5 }, { id: undefined }]) {
      expect(parse({ ...pointer, ...bad }), JSON.stringify(bad)).toBeNull();
    }
  });

  test("a range may carry its boundary's rect, copied as a fresh object; a malformed one drops the range", () => {
    const range = { type: "inspect-text", epoch: 3, seq: 2, dragging: true, rects: [], text: "", bounds: { x: -10, y: 0, width: 1600, height: 250, extra: 1 } };
    const parsed = parse(range);
    expect(parsed?.bounds).toEqual({ x: -10, y: 0, width: 1600, height: 250 });
    expect(parsed?.bounds).not.toBe(range.bounds);
    const { bounds: _bounds, ...plain } = range;
    expect(parse(plain)).toEqual(plain);
    expect(parse(plain)).not.toHaveProperty("bounds");
    for (const bad of [5, "box", { x: "1", y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: -1, height: 1 }, { x: 0, y: Number.NaN, width: 1, height: 1 }]) {
      expect(parse({ ...range, bounds: bad }), JSON.stringify(bad)).toBeNull();
    }
  });

  test("every bounded payload accepts the producer limit and rejects one more", () => {
    const source = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
    const canvas = source("./canvasScript.ts"), inspect = source("./inspect.ts");
    const number = (text: string, pattern: RegExp) => {
      const found = pattern.exec(text);
      if (!found) throw new Error("Missing producer cap " + pattern);
      return Number(found[1]!.replaceAll("_", ""));
    };
    const cap = (text: string, name: string) => number(text, new RegExp("const " + name + " = ([0-9_]+);"));
    const boundary = (limit: number, data: (size: number) => unknown) => {
      expect(parse(data(limit)), "at " + limit).not.toBeNull();
      expect(parse(data(limit + 1)), "over " + limit).toBeNull();
    };
    const one = selection.nodes[0]!;
    const rows = (fields: object) => ({ ...selection, rows: [{ ...row, ...fields }] });
    const nodes = (fields: object) => ({ ...selection, nodes: [{ ...one, ...fields }] });
    const range = { type: "inspect-text", epoch: 3, seq: 2, dragging: false, rects: [], text: "" };
    const value = cap(inspect, "VALUE_LIMIT");
    for (const key of ["value", "token", "inheritedFrom"]) boundary(value, n => rows({ [key]: "x".repeat(n) }));
    boundary(value, n => rows({ chain: ["x".repeat(n)] }));
    for (const key of ["value", "token"]) boundary(value, n => rows({ sides: [{ side: "top", value: "0", [key]: "x".repeat(n) }] }));
    boundary(number(inspect, /while \(chain\.length < (\d+)\)/), n => rows({ chain: Array(n).fill("--a") }));
    boundary(Math.max(...inspectRowDefinitions.map(row => row.sides?.length ?? 0)), n => rows({ sides: Array(n).fill({ side: "top", value: "0" }) }));
    // 32 is the protocol envelope. Every row the producer can return must still fit.
    expect(inspectRowDefinitions.length).toBeLessThanOrEqual(32);
    boundary(32, n => ({ ...selection, rows: Array(n).fill(row) }));
    expect(inspectRowDefinitions.every(def => def.label.length <= 32 && def.sides?.some(side => side.length > 32) !== true)).toBe(true);
    boundary(32, n => rows({ label: "x".repeat(n) }));
    boundary(32, n => rows({ sides: [{ side: "x".repeat(n), value: "0" }] }));
    const tree = cap(canvas, "MAX_TREE_NODES");
    expect(number(read("inspectSelection.js"), /elementTree\(depths, elements\.indexOf\(selected\), (\d+)\)/)).toBe(tree);
    boundary(tree, n => ({ ...selection, nodes: Array.from({ length: n }, (_, depth) => ({ ...one, depth, selected: depth === 0 })) }));
    boundary(cap(canvas, "MAX_STRING"), n => nodes({ name: "x".repeat(n) }));
    boundary(cap(canvas, "MAX_SELECTOR"), n => nodes({ selector: "x".repeat(n) }));
    boundary(cap(canvas, "MAX_COPY_TEXT"), n => ({ ...range, text: "x".repeat(n) }));
    boundary(cap(canvas, "MAX_STRING"), n => ({ ...selection, target: { kind: "frame", id: "x".repeat(n) } }));
    boundary(cap(canvas, "MAX_FRAMES") - 1, n => ({ ...selection, target: { kind: "element", id: "a", index: n } }));
    boundary(cap(canvas, "MAX_TEXT_RECTS"), n => ({ ...range, rects: Array(n).fill({ x: 0, y: 0, width: 1, height: 1 }) }));
  });

  // The selection's nearest frame: a frame or element kind, an id unless outside every frame, and its place only with an
  // id. A selection-only reply still names it; a reply with nodes always does.
  test("the selection's frame is kept as a fresh object, and a malformed one drops the reply", () => {
    const folded = { ...selection, rows: [], nodes: [], target: { kind: "element", id: "cart", index: 3, extra: 1 } };
    const parsed = parse(folded);
    expect(parsed?.target).toEqual({ kind: "element", id: "cart", index: 3 });
    expect(parsed?.target).not.toBe(folded.target);
    expect(parse({ ...folded, target: null })?.target).toBeNull();
    expect(parse({ ...folded, target: { kind: "element" } })?.target).toEqual({ kind: "element" });
    for (const target of [undefined, "frame", { kind: "box", id: "a" }, { kind: "frame" }, { kind: "element", index: 0 }, { kind: "frame", id: 3 }, { kind: "frame", id: "a", index: -1 }, { kind: "frame", id: "a", index: 1.5 }]) {
      expect(parse({ ...folded, target }), JSON.stringify(target)).toBeNull();
    }
    expect(parse({ ...selection, target: null })).toBeNull();
  });

  test("the marks carry whether Option is held, which the measurement needs", () => {
    const marks = { type: "inspect-marks", epoch: 3, seq: 2, selected: { x: 0, y: 0, width: 10, height: 20 }, hover: null, alt: true };
    expect(parse(marks)).toEqual(marks);
    expect(parse({ ...marks, alt: undefined })).toBeNull();
    expect(parse({ ...marks, alt: 1 })).toBeNull();
  });

  test("a label press's answer names its request and whether the frame was there", () => {
    const done = { type: "inspect-pick-done", epoch: 3, seq: 2, request: 7, found: false };
    expect(parse(done)).toEqual(done);
    expect(parse(done, sender, "null", false)).toEqual(done);
    for (const change of [{ request: 1.5 }, { request: "7" }, { found: 1 }, { found: undefined }]) expect(parse({ ...done, ...change }), JSON.stringify(change)).toBeNull();
  });

  test("the marks name the frame the pointer is on only by its bounded place and id", () => {
    const marks = { type: "inspect-marks", epoch: 3, seq: 2, selected: null, hover: { x: 0, y: 0, width: 10, height: 20 }, alt: false, hoverFrame: { index: 2, id: "pay" } };
    expect(parse(marks)).toEqual(marks);
    for (const hoverFrame of [null, 2, { index: -1, id: "a" }, { index: 1.5, id: "a" }, { index: MAX_FRAMES, id: "a" }, { index: 0 }, { index: 0, id: "a".repeat(MAX_STRING + 1) }]) {
      expect(parse({ ...marks, hoverFrame }), JSON.stringify(hoverFrame)).toBeNull();
    }
    expect(parse({ ...marks, hoverFrame: { index: 0, id: "a", extra: 1 } })?.hoverFrame).toEqual({ index: 0, id: "a" });
  });

  test("rejects malformed rows, oversized arrays, nested values and non-finite marks", () => {
    for (const rows of [null, Array(1), Array(257).fill(row), [{ ...row, sides: [null] }], [{ ...row, token: "a".repeat(10001) }], [{ ...row, chain: [false] }]]) {
      expect(parse({ ...selection, rows })).toBeNull();
    }
    expect(parse({ ...selection, nodes: [{ ...selection.nodes[0], depth: 1e12 }] })).toBeNull();
    expect(parse({ type: "inspect-marks", epoch: 3, seq: 2, selected: { x: NaN, y: 0, width: 10, height: 20 }, hover: null, alt: false })).toBeNull();
  });
});

// PRODUCT §5 item 3 'Browser player' and 'Prototype file': no viewer script sizes or moves a window, and the board
// opens the player without window features, so the browser alone decides its first size.
describe("the export player and the prototype file never size or move the browser window", () => {
  const sources: Record<string, string> = {
    "shell.js": shellJs, "player.js": playerJs, "viewerApp.js": viewerAppJs, "lib.js": lib, "prototype.js": protoJs, "isolate.js": isolateJs,
  };

  test("no viewer script calls resizeTo, resizeBy, moveTo or moveBy on a window", () => {
    for (const [name, source] of Object.entries(sources)) {
      expect(source, name).not.toBe("");
      expect(source, name).not.toMatch(/\.\s*(resizeTo|resizeBy|moveTo|moveBy)\s*\(/);
      expect(source, name).not.toMatch(/\[\s*["'`](resizeTo|resizeBy|moveTo|moveBy)["'`]\s*\]/);
    }
  });

  test("the board opens the player with a URL and a target name only, no window features", () => {
    const opens = [...Object.values(sources).join("\n").matchAll(/window\.open\(([^)]*\([^)]*\)[^)]*|[^)]*)\)/g)].map(match => match[1]!);
    expect(opens).toEqual(["playerAddress(location.href, frameId), PLAYER_NAME"]);
  });
});

describe("slow-loading canvas before iframe load", { timeout: 60_000 }, () => {
  test("a Select click selects and a Hand drag pans before a slow remote image finishes loading, and load keeps the selection", async () => {
    const dir = await mkdtemp(join(tmpdir(), "doan-slow-viewer-"));
    const slowResponses: ServerResponse[] = [];
    const reloadResponses: ServerResponse[] = [];
    const spaceResponses: ServerResponse[] = [];
    let slowRequested = false;
    let reloadRequested = false;
    let spaceRequested = false;
    let viewerHtml = "";
    const server = createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (path === "/viewer.html") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(viewerHtml);
        return;
      }
      if (path === "/slow.png") {
        slowRequested = true;
        slowResponses.push(res);
        return;
      }
      if (path === "/slow-reload.png") {
        reloadRequested = true;
        reloadResponses.push(res);
        return;
      }
      if (path === "/slow-space.png") {
        spaceRequested = true;
        spaceResponses.push(res);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    viewerHtml = viewerPage(
      `<section data-doan-frame="cart" data-doan-title="Cart" style="height:1400px;padding:12px"><img src="${base}/slow.png" width="40" height="40"><button style="display:block;width:140px;height:80px" onclick="this.textContent='Activated'">Buy</button></section>`,
      { width: 320 },
    );
    const main = join(dir, "main.cjs");
    await writeFile(main, `
const { app, BrowserWindow, session } = require("electron");
app.dock?.hide();
app.on("window-all-closed", () => app.quit());
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const ok = /^(about|data):/.test(details.url) || details.url.startsWith(${JSON.stringify(base + "/")});
    callback({ cancel: !ok });
  });
  const win = new BrowserWindow({ show: false, width: 800, height: 500, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  void win.loadURL(${JSON.stringify(base + "/viewer.html")});
});
`);
    const executablePath = createRequire(import.meta.url)("electron") as unknown as string;
    let app: ReturnType<typeof rememberApp<Awaited<ReturnType<typeof _electron.launch>>>> | undefined;
    try {
      app = rememberApp(await _electron.launch({ executablePath, args: [main, `--user-data-dir=${join(dir, "user-data")}`, "--use-mock-keychain"], timeout: 15_000 }));
      const page = await app.firstWindow({ timeout: 15_000 });
      await page.waitForFunction(() => document.documentElement.classList.contains("ready"), undefined, { timeout: 15_000 });
      await expect.poll(() => slowRequested, { timeout: 15_000 }).toBe(true);
      await page.evaluate(() => {
        const w = window as Window & { canvasLoads?: number };
        w.canvasLoads = 0;
        document.getElementById("canvas")!.addEventListener("load", () => { w.canvasLoads!++; });
      });
      expect(await page.evaluate(() => (window as Window & { canvasLoads?: number }).canvasLoads)).toBe(0);

      // Select click before canvas load must select the frame, not drop the click or trigger the canvas button.
      await page.locator("#board").press("Shift+Digit0");
      const button = page.frameLocator("#canvas").getByRole("button");
      const clickButton = async () => {
        // Wait for out-of-process iframe compositing after data-pan flips before dispatching the click.
        type PointerView = Window & { doanPointer?: EventTarget | null };
        await button.evaluate(el => {
          const view = el.ownerDocument.defaultView as PointerView;
          if (!("doanPointer" in view)) view.addEventListener("pointermove", event => { if (event.isTrusted) view.doanPointer = event.target; }, true);
          view.doanPointer = null;
        });
        const targetBox = (await button.boundingBox())!;
        let nudge = 0;
        await expect.poll(async () => {
          await page.mouse.move(targetBox.x + targetBox.width / 2 + (nudge++ % 2), targetBox.y + targetBox.height / 2);
          return button.evaluate(el => {
            const pointer = (el.ownerDocument.defaultView as PointerView).doanPointer;
            return pointer instanceof Node && el.contains(pointer);
          });
        }, { timeout: 5000 }).toBe(true);
        await page.mouse.click(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2);
      };
      await clickButton();
      await page.locator("#selection-box").waitFor({ timeout: 5000 });
      expect(await page.locator("#selected-mark").isVisible()).toBe(true);
      expect(await button.textContent()).toBe("Buy");

      // Hand drag before canvas load must pan the board instead of hanging on an unanswered inspect-hand-press.
      await page.locator('[data-tool="hand"]').click();
      await page.locator("#selection-box").waitFor({ state: "hidden", timeout: 5000 });
      const top = await page.locator("#board").evaluate(el => el.scrollTop);
      const boardBox = (await page.locator("#board").boundingBox())!;
      await page.mouse.move(boardBox.x + boardBox.width / 2, boardBox.y + boardBox.height / 2);
      await page.mouse.down();
      try {
        await page.mouse.move(boardBox.x + boardBox.width / 2, boardBox.y + boardBox.height / 2 - 120, { steps: 6 });
      } finally {
        await page.mouse.up();
      }
      await expect.poll(() => page.locator("#board").evaluate(el => el.scrollTop), { timeout: 5000 }).toBeGreaterThan(top + 60);

      // Switch back to Select, select Cart again, then finish the slow image load: initial load must keep the selection.
      await page.locator('[data-tool="select"]').click();
      await clickButton();
      await page.locator("#selection-box").waitFor({ timeout: 5000 });
      expect(await page.evaluate(() => (window as Window & { canvasLoads?: number }).canvasLoads)).toBe(0);

      // 1x1 transparent PNG so the slow image finishes cleanly.
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
      slowResponses[0]!.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
      slowResponses[0]!.end(png);
      await expect.poll(() => page.evaluate(() => (window as Window & { canvasLoads?: number }).canvasLoads), { timeout: 5000 }).toBe(1);
      expect(await page.locator("#selection-box").isVisible()).toBe(true);
      expect(await page.locator("#selected-mark").isVisible()).toBe(true);

      // Reload with a slow remote image: inspect-listen handles reload once, accepts a pre-load click, and load keeps it.
      const reloadCanvas = await page.evaluate(url => {
        const iframe = document.getElementById("canvas") as HTMLIFrameElement;
        return iframe.srcdoc.replace(/\/slow\.png/g, url);
      }, "/slow-reload.png");
      await page.evaluate(next => { (document.getElementById("canvas") as HTMLIFrameElement).srcdoc = next; }, reloadCanvas);
      await expect.poll(() => reloadRequested, { timeout: 15_000 }).toBe(true);
      await page.locator("#selection-box").waitFor({ state: "hidden", timeout: 5000 });
      expect(await page.evaluate(() => (window as Window & { canvasLoads?: number }).canvasLoads)).toBe(1);
      await clickButton();
      await page.locator("#selection-box").waitFor({ timeout: 5000 });
      reloadResponses[0]!.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
      reloadResponses[0]!.end(png);
      await expect.poll(() => page.evaluate(() => (window as Window & { canvasLoads?: number }).canvasLoads), { timeout: 5000 }).toBe(2);
      expect(await page.locator("#selection-box").isVisible()).toBe(true);
      expect(await page.locator("#selected-mark").isVisible()).toBe(true);

      // Space held during a reload through load, then released, still leaves Select working on the new canvas.
      await page.locator("#board").focus();
      await page.keyboard.down("Space");
      try {
        await expect.poll(() => page.locator("#board").getAttribute("data-pan")).toBe("");
        const spaceCanvas = await page.evaluate(() => (document.getElementById("canvas") as HTMLIFrameElement).srcdoc.replace(/\/slow-reload\.png/g, "/slow-space.png"));
        await page.evaluate(next => { (document.getElementById("canvas") as HTMLIFrameElement).srcdoc = next; }, spaceCanvas);
        await expect.poll(() => spaceRequested, { timeout: 15_000 }).toBe(true);
        await page.locator("#selection-box").waitFor({ state: "hidden", timeout: 5000 });
        spaceResponses[0]!.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
        spaceResponses[0]!.end(png);
        await expect.poll(() => page.evaluate(() => (window as Window & { canvasLoads?: number }).canvasLoads), { timeout: 5000 }).toBe(3);
      } finally {
        await page.keyboard.up("Space");
      }
      expect(await page.locator("#board").getAttribute("data-pan")).toBeNull();
      await clickButton();
      await page.locator("#selection-box").waitFor({ timeout: 5000 });
      expect(await button.textContent()).toBe("Buy");
      expect(await page.locator("#selection-box").isVisible()).toBe(true);
    } finally {
      for (const res of [...slowResponses, ...reloadResponses, ...spaceResponses]) if (!res.writableEnded) res.destroy();
      server.closeAllConnections?.();
      server.close();
      await closeElectron(app ?? null, dir, 25_000);
    }
  });
});
