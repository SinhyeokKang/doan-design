import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CANVAS_ID, conversationCanvasKey, parseInspectorState, parseUiState, UI_STATE_MAX_BYTES, withoutCanvas, withoutConversation, withoutRoots, withoutUnlisted, withoutVanishedFolders, withoutVanishedSort } from "./uiState";

const saved = ["/repo/a", "/repo/b"];
const view = { scale: 1, x: 10, y: -20 };

function parse(value: unknown, roots: readonly string[] = saved) {
  return parseUiState(JSON.stringify(value), roots);
}

test("reads a workspace state", () => {
  const state = {
    screen: "workspace",
    root: "/repo/a",
    canvas: "billing.html",
    view,
    expanded: { "/repo/a": ["billing", "billing.html"] },
    lastByRoot: { "/repo/b": { canvas: "x.html", view } },
  };
  expect(parse(state)).toEqual(state);
});

test("reads a home state without root, canvas and view", () => {
  expect(parse({ screen: "home", expanded: {}, lastByRoot: {} })).toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
});

test("missing expanded and lastByRoot become empty", () => {
  expect(parse({ screen: "home" })).toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
});

test.each([
  ["not JSON", "{"],
  ["empty", ""],
  ["null", "null"],
  ["an array", "[]"],
  ["a string", '"home"'],
  ["no screen", "{}"],
  ["unknown screen", '{"screen":"settings"}'],
  ["a non-string screen", '{"screen":1}'],
])("a corrupt file is null: %s", (_name, text) => {
  expect(parseUiState(text, saved)).toBeNull();
});

test("rejects a file over 64 KiB and accepts one at the limit", () => {
  expect(UI_STATE_MAX_BYTES).toBe(64 * 1024);
  const base = JSON.stringify({ screen: "home", pad: "" });
  const fill = (bytes: number) => JSON.stringify({ screen: "home", pad: "x".repeat(bytes - base.length) });
  expect(new TextEncoder().encode(fill(UI_STATE_MAX_BYTES)).length).toBe(UI_STATE_MAX_BYTES);
  expect(parseUiState(fill(UI_STATE_MAX_BYTES), saved)).not.toBeNull();
  expect(parseUiState(fill(UI_STATE_MAX_BYTES + 1), saved)).toBeNull();
});

test("the limit counts bytes, not characters", () => {
  // 3 bytes per character: 30,000 characters is 90,000 bytes.
  expect(parseUiState(JSON.stringify({ screen: "home", pad: "한".repeat(30_000) }), saved)).toBeNull();
});

test("drops roots that are not in the saved list", () => {
  const state = {
    screen: "workspace",
    root: "/repo/gone",
    canvas: "a.html",
    view,
    expanded: { "/repo/a": ["f"], "/repo/gone": ["g"] },
    lastByRoot: { "/repo/a": { canvas: "a.html", view }, "/repo/gone": { canvas: "b.html", view } },
  };
  expect(parse(state)).toEqual({
    screen: "home",
    expanded: { "/repo/a": ["f"] },
    lastByRoot: { "/repo/a": { canvas: "a.html", view } },
  });
});

test("an empty saved list leaves only the screen", () => {
  expect(parse({ screen: "workspace", root: "/repo/a", canvas: "a.html", view, expanded: { "/repo/a": [] } }, [])).toEqual({
    screen: "home",
    expanded: {},
    lastByRoot: {},
  });
});

test("a workspace screen without a root is home", () => {
  expect(parse({ screen: "workspace" })).toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
});

test("canvas and view without a root are dropped", () => {
  expect(parse({ screen: "home", canvas: "a.html", view })).toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
});

test("a malformed view is dropped, the canvas is kept", () => {
  for (const bad of [{ scale: 0, x: 0, y: 0 }, { scale: -1, x: 0, y: 0 }, { scale: 1, x: "1", y: 0 }, { scale: 1, x: 0 }, null, 3]) {
    expect(parse({ screen: "workspace", root: "/repo/a", canvas: "a.html", view: bad })).toEqual({
      screen: "workspace",
      root: "/repo/a",
      canvas: "a.html",
      expanded: {},
      lastByRoot: {},
    });
  }
});

test("a non-finite number never reaches the view", () => {
  // JSON cannot carry NaN or Infinity, but 1e999 parses to Infinity.
  const text = '{"screen":"workspace","root":"/repo/a","canvas":"a.html","view":{"scale":1e999,"x":0,"y":0}}';
  expect(parseUiState(text, saved)).toEqual({ screen: "workspace", root: "/repo/a", canvas: "a.html", expanded: {}, lastByRoot: {} });
});

test("keeps out-of-range scales for the restore plan to clamp", () => {
  expect(parse({ screen: "workspace", root: "/repo/a", canvas: "a.html", view: { scale: 99, x: 0, y: 0 } })?.view?.scale).toBe(99);
});

test("a view without a canvas is dropped", () => {
  expect(parse({ screen: "workspace", root: "/repo/a", view })).toEqual({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {} });
});

test("malformed expanded and lastByRoot entries are dropped one by one", () => {
  const state = {
    screen: "home",
    expanded: { "/repo/a": ["x", 3, "y"], "/repo/b": "nope" },
    lastByRoot: { "/repo/a": { canvas: 1, view }, "/repo/b": { canvas: "b.html", view: { scale: 0, x: 0, y: 0 } } },
  };
  expect(parse(state)).toEqual({ screen: "home", expanded: { "/repo/a": ["x", "y"] }, lastByRoot: {} });
  expect(parse({ screen: "home", expanded: [], lastByRoot: "x" })).toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
});

test("a prototype-polluting key is not a saved root", () => {
  const text = '{"screen":"home","expanded":{"__proto__":["x"]},"lastByRoot":{}}';
  const state = parseUiState(text, saved);
  expect(state?.expanded).toEqual({});
  expect(Object.getPrototypeOf(state?.expanded)).toBe(Object.prototype);
});

test("unknown fields are not carried over", () => {
  expect(parse({ screen: "home", selection: { id: "x" }, extra: 1 })).toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
});

test("reads the open canvas id beside its path", () => {
  const state = { screen: "workspace", root: "/repo/a", canvas: "billing.html", canvasId: "billing-v2", view, expanded: {}, lastByRoot: {} };
  expect(parse(state)).toEqual(state);
});

test("a file without a canvas id has none", () => {
  expect(parse({ screen: "workspace", root: "/repo/a", canvas: "billing.html", expanded: {}, lastByRoot: {} })).not.toHaveProperty("canvasId");
});

test.each([["upper case", "Billing"], ["a space", "bill ing"], ["a leading dash", "-billing"], ["a double dash", "bill--ing"], ["empty", ""], ["a number", 7], ["null", null]])(
  "drops a canvas id with %s and keeps the rest",
  (_name, canvasId) => {
    expect(parse({ screen: "workspace", root: "/repo/a", canvas: "billing.html", canvasId, view, expanded: {}, lastByRoot: {} }))
      .toEqual({ screen: "workspace", root: "/repo/a", canvas: "billing.html", view, expanded: {}, lastByRoot: {} });
  },
);

test("drops a canvas id that comes without a canvas", () => {
  expect(parse({ screen: "workspace", root: "/repo/a", canvasId: "billing", expanded: {}, lastByRoot: {} }))
    .toEqual({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {} });
  // A canvas outside the saved roots is dropped, and its id with it.
  expect(parse({ screen: "workspace", root: "/elsewhere", canvas: "billing.html", canvasId: "billing", expanded: {}, lastByRoot: {} }))
    .toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
});

const home = {
  lastRoot: "/repo/b",
  lastProvider: "codex",
  models: { claude: { model: "opus", effort: "high" }, codex: { model: "gpt-5" } },
};

test("round-trips the home composer's last root, provider and models", () => {
  const state = { screen: "home", expanded: {}, lastByRoot: {}, home };
  expect(parse(state)).toEqual(state);
});

test("a file without home memory has none", () => {
  expect(parse({ screen: "home" })).not.toHaveProperty("home");
});

test("an older file's fields read the same beside home memory", () => {
  // An app without home memory must read a newer file and lose only that key.
  const rest = { screen: "workspace", root: "/repo/a", canvas: "a.html", view, expanded: { "/repo/a": ["a"] }, lastByRoot: {} };
  const { home: _home, ...read } = parse({ ...rest, home }) ?? {};
  expect(read).toEqual(rest);
  expect(parse(rest)).toEqual(rest);
});

test("drops home fields one by one and keeps the rest", () => {
  const state = {
    screen: "home",
    home: {
      lastRoot: "/repo/gone",
      lastProvider: "gemini",
      models: {
        claude: { model: "opus", effort: 3 },
        codex: { model: "" },
        cursor: "auto",
        unknown: { model: "x" },
        copilot: { model: 1 },
        antigravity: { model: "flash", effort: "low", extra: true },
      },
      extra: 1,
    },
  };
  expect(parse(state)).toEqual({
    screen: "home",
    expanded: {},
    lastByRoot: {},
    home: { models: { claude: { model: "opus" }, antigravity: { model: "flash", effort: "low" } } },
  });
  for (const bad of [null, [], "home", 1]) expect(parse({ screen: "home", home: bad })).not.toHaveProperty("home");
  expect(parse({ screen: "home", home: { lastRoot: 1, lastProvider: null, models: [] } })).toEqual({ screen: "home", expanded: {}, lastByRoot: {}, home: {} });
});

// Each provider's last mode; an id this build does not know reads as Default
// for that entry only, and Default is the same as no entry.
test("keeps each provider's last permission mode and reads an unknown one as Default", () => {
  const state = { screen: "home", expanded: {}, lastByRoot: {}, home: { ...home, permissions: { claude: "bypass", codex: "plan", grok: "acceptEdits" } } };
  expect(parse(state)).toEqual(state);
  const read = parse({ screen: "home", home: { ...home, permissions: { claude: "auto", codex: "default", grok: 3, cursor: "plan", copilot: "plan", nobody: "plan" } } });
  expect(read?.home).toEqual({ ...home, permissions: { copilot: "plan" } });
  for (const bad of [null, [], "plan", 1]) expect(parse({ screen: "home", home: { ...home, permissions: bad } })?.home).toEqual(home);
});

// Each provider's Last used Fast. Read back like permissions, so a save does not drop it
// (POSTMORTEM 2026-11-01); a damaged entry is dropped alone.
test("keeps each provider's Fast and drops a damaged entry alone", () => {
  const state = { screen: "home", expanded: {}, lastByRoot: {}, home: { ...home, fast: { claude: true, codex: true } } };
  expect(parse(state)).toEqual(state);
  const read = parse({ screen: "home", home: { ...home, fast: { codex: "yes", claude: true, cursor: false, nobody: true } } });
  expect(read?.home).toEqual({ ...home, fast: { claude: true } });
  for (const bad of [null, [], true, 1]) expect(parse({ screen: "home", home: { ...home, fast: bad } })?.home).toEqual(home);
});

test("home memory never keeps a removed root", () => {
  expect(parse({ screen: "home", home: { lastRoot: "/repo/a" } }, ["/repo/b"])).toEqual({ screen: "home", expanded: {}, lastByRoot: {}, home: {} });
});

test("a prototype-polluting provider key is not a provider", () => {
  const state = parseUiState('{"screen":"home","home":{"models":{"__proto__":{"model":"x"}}}}', saved);
  expect(state?.home?.models).toEqual({});
  expect(Object.getPrototypeOf(state?.home?.models)).toBe(Object.prototype);
});

// The Settings category is a plain renderer field; the older `settingsTab` is read once.
test("keeps a saved Settings section", () => {
  for (const settingsSection of ["agents", "notifications", "about"])
    expect(parse({ screen: "home", settingsSection })).toEqual({ screen: "home", expanded: {}, lastByRoot: {}, settingsSection });
});

test("a saved Connections section restores as About", () => {
  expect(parse({ screen: "home", settingsSection: "connections" })).toEqual({ screen: "home", expanded: {}, lastByRoot: {}, settingsSection: "about" });
  expect(parse({ screen: "home", settingsSection: "connections", settingsTab: "projects" })?.settingsSection).toBe("about");
});

test("an old settingsTab becomes the Settings section: connections becomes About, projects becomes Agents", () => {
  expect(parse({ screen: "home", settingsTab: "connections" })).toEqual({ screen: "home", expanded: {}, lastByRoot: {}, settingsSection: "about" });
  expect(parse({ screen: "home", settingsTab: "projects" })).toEqual({ screen: "home", expanded: {}, lastByRoot: {}, settingsSection: "agents" });
});

test("a saved Settings section wins over the old settingsTab, and an unknown one is dropped on its own", () => {
  expect(parse({ screen: "home", settingsSection: "notifications", settingsTab: "connections" })?.settingsSection).toBe("notifications");
  expect(parse({ screen: "home", settingsSection: "projects-old", settingsTab: "connections" })?.settingsSection).toBe("about");
  expect(parse({ screen: "home", settingsSection: 3 })).toEqual({ screen: "home", expanded: {}, lastByRoot: {} });
  // The old name is only read: the section is the one field written back.
  expect(parse({ screen: "home", settingsTab: "connections" })).not.toHaveProperty("settingsTab");
});

test("keeps a sidebar project's closed groups under their fixed ids", () => {
  const shellProjects = { common: { roots: ["/repo/a"], expanded: true, groups: { ds: false, canvases: false } } };
  expect(parse({ screen: "home", shellProjects })?.shellProjects).toEqual(shellProjects);
  expect(parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: false, groups: { canvases: false } } } })?.shellProjects?.common?.groups).toEqual({ canvases: false });
});

test.each([
  ["an open flag", { ds: true }],
  ["an unknown group", { assets: false, Canvases: false }],
  ["a label instead of an id", { "Design system": false }],
  ["a string", { ds: "false" }],
  ["an empty record", {}],
  ["an array", [false]],
  ["null", null],
])("drops sidebar groups that close nothing (%s), keeping the project", (_, groups) => {
  expect(parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: true, groups } } })?.shellProjects).toEqual({ common: { roots: ["/repo/a"], expanded: true } });
});

test("keeps a known closed group beside an unknown one", () => {
  expect(parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: true, groups: { ds: false, ds2: false, canvases: 0 } } } })?.shellProjects?.common?.groups).toEqual({ ds: false });
});

const ID_A = "0d6f2c1e-5b7a-4c3d-9e8f-1a2b3c4d5e6f";
const ID_B = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

test("keeps the last project conversation per saved root", () => {
  expect(parse({ screen: "home", conversationByRoot: { "/repo/a": ID_A, "/repo/b": ID_B } })?.conversationByRoot).toEqual({ "/repo/a": ID_A, "/repo/b": ID_B });
});

test("a file without conversationByRoot has none", () => {
  expect(parse({ screen: "home" })).not.toHaveProperty("conversationByRoot");
});

test("drops invalid conversation ids one by one and keeps the rest", () => {
  const state = parse({ screen: "home", conversationByRoot: { "/repo/a": "not-an-id", "/repo/b": ID_B } });
  expect(state?.conversationByRoot).toEqual({ "/repo/b": ID_B });
  for (const bad of [42, null, "", ID_A.toUpperCase(), `${ID_A} `, ["x"], { id: ID_A }]) {
    expect(parse({ screen: "home", conversationByRoot: { "/repo/a": bad } })?.conversationByRoot).toEqual({});
  }
});

test("a malformed conversationByRoot is dropped without costing the rest", () => {
  const state = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, conversationByRoot: [ID_A] });
  expect(state).not.toHaveProperty("conversationByRoot");
  expect(state?.root).toBe("/repo/a");
});

test("conversationByRoot never keeps a root outside the saved list", () => {
  expect(parse({ screen: "home", conversationByRoot: { "/repo/a": ID_A, "/repo/gone": ID_B } }, ["/repo/a"])?.conversationByRoot).toEqual({ "/repo/a": ID_A });
});

test("removing roots forgets their entries and leaves the others", () => {
  const memory = { "/repo/a": ID_A, "/repo/b": ID_B };
  expect(withoutRoots(memory, ["/repo/a", "/repo/unknown"])).toEqual({ "/repo/b": ID_B });
  expect(withoutRoots(memory, [])).toEqual(memory);
  expect(memory).toEqual({ "/repo/a": ID_A, "/repo/b": ID_B });
});

// The canvas conversation last seen on each canvas on this device: per saved root, by the canvas's id, else its path.
test("keeps the last canvas conversation per saved root and canvas", () => {
  const value = { "/repo/a": { checkout: ID_A, ".doan/canvases/cart.html": ID_B }, "/repo/b": { checkout: ID_B } };
  expect(parse({ screen: "home", conversationByCanvas: value })?.conversationByCanvas).toEqual(value);
});

test("a file without conversationByCanvas has none", () => {
  expect(parse({ screen: "home" })).not.toHaveProperty("conversationByCanvas");
});

test("conversationByCanvas drops invalid ids, empty keys and malformed roots one by one", () => {
  const state = parse({ screen: "home", conversationByCanvas: { "/repo/a": { checkout: "not-an-id", cart: ID_B, "": ID_A }, "/repo/b": [ID_A] } });
  expect(state?.conversationByCanvas).toEqual({ "/repo/a": { cart: ID_B } });
  for (const bad of [42, null, "", ID_A.toUpperCase(), ["x"], { id: ID_A }]) {
    expect(parse({ screen: "home", conversationByCanvas: { "/repo/a": { checkout: bad } } })?.conversationByCanvas).toEqual({});
  }
  // A malformed field costs nothing else.
  const broken = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, conversationByRoot: { "/repo/a": ID_A }, conversationByCanvas: [ID_A] });
  expect(broken).not.toHaveProperty("conversationByCanvas");
  expect(broken?.conversationByRoot).toEqual({ "/repo/a": ID_A });
});

test("conversationByCanvas never keeps a root outside the saved list", () => {
  expect(parse({ screen: "home", conversationByCanvas: { "/repo/a": { checkout: ID_A }, "/repo/gone": { checkout: ID_B } } }, ["/repo/a"])?.conversationByCanvas).toEqual({ "/repo/a": { checkout: ID_A } });
  expect(withoutRoots({ "/repo/a": { checkout: ID_A }, "/repo/b": { cart: ID_B } }, ["/repo/a"])).toEqual({ "/repo/b": { cart: ID_B } });
});

// A canvas moved to the Trash and a deleted conversation leave no memory, so the map shrinks as canvases and
// conversations go instead of growing until ui-state passes its cap.
test("withoutCanvas forgets one canvas of one root, by the key it was remembered under, and an emptied root", () => {
  const memory = { "/repo/a": { checkout: ID_A, ".doan/canvases/cart.html": ID_B }, "/repo/b": { checkout: ID_B } };
  expect(withoutCanvas(memory, "/repo/a", { path: ".doan/canvases/checkout.html", id: "checkout" })).toEqual({ "/repo/a": { ".doan/canvases/cart.html": ID_B }, "/repo/b": { checkout: ID_B } });
  expect(withoutCanvas(memory, "/repo/a", { path: ".doan/canvases/cart.html" })).toEqual({ "/repo/a": { checkout: ID_A }, "/repo/b": { checkout: ID_B } });
  expect(withoutCanvas(memory, "/repo/b", { path: ".doan/canvases/checkout.html", id: "checkout" })).toEqual({ "/repo/a": memory["/repo/a"] });
  expect(withoutCanvas(memory, "/repo/c", { path: ".doan/canvases/x.html" })).toBe(memory);
});

test("withoutConversation forgets every canvas that remembers the conversation, and an emptied root", () => {
  const memory = { "/repo/a": { checkout: ID_A, cart: ID_B }, "/repo/b": { checkout: ID_A } };
  expect(withoutConversation(memory, ID_A)).toEqual({ "/repo/a": { cart: ID_B } });
  expect(withoutConversation(memory, "11111111-1111-4111-8111-111111111111")).toBe(memory);
});

test("near the cap, trashed canvases and deleted conversations free the room the next save needs", () => {
  const id = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const canvases: Record<string, string> = {};
  for (let n = 0; n < 1400; n++) canvases[`canvas-${n}`] = id(n);
  const state = (memory: Record<string, Record<string, string>>) => JSON.stringify({ screen: "home", expanded: {}, lastByRoot: {}, conversationByCanvas: memory });
  let memory: Record<string, Record<string, string>> = { "/repo/a": canvases };
  expect(new TextEncoder().encode(state(memory)).length).toBeGreaterThan(UI_STATE_MAX_BYTES);
  expect(parseUiState(state(memory), ["/repo/a"])).toBeNull();
  for (let n = 0; n < 150; n++) memory = withoutCanvas(memory, "/repo/a", { path: `.doan/canvases/canvas-${n}.html`, id: `canvas-${n}` });
  for (let n = 150; n < 300; n++) memory = withoutConversation(memory, id(n));
  expect(Object.keys(memory["/repo/a"]!)).toHaveLength(1100);
  expect(parseUiState(state(memory), ["/repo/a"])?.conversationByCanvas?.["/repo/a"]).toEqual(memory["/repo/a"]);
});

test("conversationByCanvas kept under an alias root moves to its real path; the real path's own canvases win", () => {
  const alias = "/alias/repo", real = "/real/repo";
  const text = JSON.stringify({ screen: "home", expanded: {}, lastByRoot: {}, conversationByCanvas: { [alias]: { checkout: ID_A }, [real]: { cart: ID_B } } });
  expect(parseUiState(text, [real], new Map([[alias, real]]))?.conversationByCanvas).toEqual({ [real]: { checkout: ID_A, cart: ID_B } });
  const only = JSON.stringify({ screen: "home", expanded: {}, lastByRoot: {}, conversationByCanvas: { [alias]: { checkout: ID_A } } });
  expect(parseUiState(only, [real], new Map([[alias, real]]))?.conversationByCanvas).toEqual({ [real]: { checkout: ID_A } });
});

// Per canvas, as for the other root-keyed fields' entries: the real path's canvases win, the alias fills only the ones
// the real path lacks.
test("conversationByCanvas under both spellings merges per canvas, the real path's entries winning", () => {
  const alias = "/alias/repo", real = "/real/repo";
  const text = JSON.stringify({ screen: "home", expanded: {}, lastByRoot: {}, conversationByCanvas: { [alias]: { checkout: ID_A, cart: ID_A }, [real]: { cart: ID_B } } });
  expect(parseUiState(text, [real], new Map([[alias, real]]))?.conversationByCanvas).toEqual({ [real]: { checkout: ID_A, cart: ID_B } });
});

// The draftKey rule: a moved canvas keeps its id, so it keeps the conversation it remembered.
test("a canvas is keyed by its id, else its path", () => {
  expect(conversationCanvasKey({ path: ".doan/canvases/checkout.html", id: "checkout" })).toBe("checkout");
  expect(conversationCanvasKey({ path: ".doan/canvases/pay/checkout.html", id: "checkout" })).toBe("checkout");
  expect(conversationCanvasKey({ path: ".doan/canvases/cart.html" })).toBe(".doan/canvases/cart.html");
});

test("reads the right panel's open flag and width", () => {
  expect(parse({ screen: "home", rightPanel: { open: false, width: 400 } })?.rightPanel).toEqual({ open: false, width: 400 });
  expect(parse({ screen: "home", rightPanel: { open: true, width: 347.5 } })?.rightPanel).toEqual({ open: true, width: 347.5 });
});

test("reads the sidebar's width; a malformed one is dropped", () => {
  expect(parse({ screen: "home", sidebar: { width: 260 } })?.sidebar).toEqual({ width: 260 });
  for (const sidebar of [null, {}, { width: "260" }, { width: -1 }, { width: Number.POSITIVE_INFINITY }, [260]]) {
    const state = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, sidebar });
    expect(state).not.toHaveProperty("sidebar");
    expect(state?.root).toBe("/repo/a");
  }
});

test("a file without rightPanel has none", () => {
  expect(parse({ screen: "home" })).not.toHaveProperty("rightPanel");
});

test.each([
  ["null", null],
  ["an array", [{ open: false, width: 400 }]],
  ["a string", "open"],
  ["an empty object", {}],
  ["wrong types", { open: "no", width: "400" }],
])("a malformed rightPanel is dropped without costing the rest: %s", (_name, rightPanel) => {
  const state = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, rightPanel });
  expect(state).not.toHaveProperty("rightPanel");
  expect(state?.root).toBe("/repo/a");
});

test("a wrong-typed field falls back on its own and keeps the other", () => {
  expect(parse({ screen: "home", rightPanel: { open: "no", width: 400 } })?.rightPanel).toEqual({ open: true, width: 400 });
  expect(parse({ screen: "home", rightPanel: { open: false, width: "400" } })?.rightPanel).toEqual({ open: false });
  expect(parse({ screen: "home", rightPanel: { open: false } })?.rightPanel).toEqual({ open: false });
  expect(parse({ screen: "home", rightPanel: { width: 400 } })?.rightPanel).toEqual({ open: true, width: 400 });
});

// Written as JSON text: 1e999 reads as Infinity, which JSON.stringify could not produce.
test.each(["0", "-1", "1e999", "-1e999", "10001", "1e9"])("an out-of-range width reads as the default: %s", (width) => {
  expect(parseUiState(`{"screen":"home","rightPanel":{"open":false,"width":${width}}}`, saved)?.rightPanel).toEqual({ open: false });
});

test("the widest and the narrowest accepted widths round trip", () => {
  for (const width of [1, 10_000]) expect(parse({ screen: "home", rightPanel: { open: true, width } })?.rightPanel).toEqual({ open: true, width });
});

test("a parsed rightPanel survives a second parse unchanged", () => {
  const first = parse({ screen: "workspace", root: "/repo/a", canvas: "a.html", view, expanded: {}, lastByRoot: {}, rightPanel: { open: false, width: 420, extra: 1 } });
  expect(first?.rightPanel).toEqual({ open: false, width: 420 });
  expect(parse(first)).toEqual(first);
});

// The Overview's Conversations panel keeps its own width, checked like the
// canvas panel's.
test("reads the Overview panel's width apart from the canvas panel's; a malformed one is dropped", () => {
  expect(parse({ screen: "home", overviewPanel: { width: 420 }, rightPanel: { open: true, width: 300 } })).toMatchObject({ overviewPanel: { width: 420 }, rightPanel: { open: true, width: 300 } });
  for (const width of [1, 10_000, 280.5]) expect(parse({ screen: "home", overviewPanel: { width } })?.overviewPanel).toEqual({ width });
  for (const overviewPanel of [null, {}, { width: "420" }, { width: 0 }, { width: -1 }, { width: 10_001 }, { width: Number.NaN }, [420]]) {
    const state = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, overviewPanel });
    expect(state).not.toHaveProperty("overviewPanel");
    expect(state?.root).toBe("/repo/a");
  }
  expect(parseUiState('{"screen":"home","overviewPanel":{"width":1e999}}', saved)).not.toHaveProperty("overviewPanel");
  const first = parse({ screen: "home", overviewPanel: { width: 420, extra: 1 } });
  expect(first?.overviewPanel).toEqual({ width: 420 });
  expect(parse(first)).toEqual(first);
});

// The sidebar field carries its width and a hidden flag, each on its own.
test("reads the sidebar's hidden flag beside its width; only true is kept", () => {
  expect(parse({ screen: "home", sidebar: { width: 260, hidden: true } })?.sidebar).toEqual({ width: 260, hidden: true });
  expect(parse({ screen: "home", sidebar: { hidden: true } })?.sidebar).toEqual({ hidden: true });
  expect(parse({ screen: "home", sidebar: { width: 260 } })?.sidebar).toEqual({ width: 260 });
  expect(parse({ screen: "home", sidebar: { width: 260, hidden: false } })?.sidebar).toEqual({ width: 260 });
  expect(parse({ screen: "home", sidebar: { width: "260", hidden: true } })?.sidebar).toEqual({ hidden: true });
  expect(parse({ screen: "home", sidebar: { width: 260, hidden: "yes" } })?.sidebar).toEqual({ width: 260 });
  for (const sidebar of [{ width: "260", hidden: "true" }, { hidden: false }, { hidden: 1 }, { width: -1, hidden: null }]) {
    const state = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, sidebar });
    expect(state).not.toHaveProperty("sidebar");
    expect(state?.root).toBe("/repo/a");
  }
  const first = parse({ screen: "home", sidebar: { width: 300, hidden: true, extra: 1 } });
  expect(parse(first)).toEqual(first);
});

// The viewed canvas's conversation list is folded or unfolded for every canvas on this device; only folded is stored,
// and each sidebar field is read on its own so a bad one drops alone.
test("reads the sidebar's conversationsFolded flag beside its width and hidden flag; only true is kept", () => {
  expect(parse({ screen: "home", sidebar: { conversationsFolded: true } })?.sidebar).toEqual({ conversationsFolded: true });
  expect(parse({ screen: "home", sidebar: { width: 260, hidden: true, conversationsFolded: true } })?.sidebar).toEqual({ width: 260, hidden: true, conversationsFolded: true });
  expect(parse({ screen: "home", sidebar: { width: 260, conversationsFolded: false } })?.sidebar).toEqual({ width: 260 });
  expect(parse({ screen: "home", sidebar: { width: 260, conversationsFolded: "yes" } })?.sidebar).toEqual({ width: 260 });
  expect(parse({ screen: "home", sidebar: { width: "260", conversationsFolded: true } })?.sidebar).toEqual({ conversationsFolded: true });
  for (const sidebar of [{ conversationsFolded: false }, { conversationsFolded: 1 }, { conversationsFolded: null }]) {
    const state = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, sidebar });
    expect(state).not.toHaveProperty("sidebar");
    expect(state?.root).toBe("/repo/a");
  }
  const first = parse({ screen: "home", sidebar: { width: 300, conversationsFolded: true } });
  expect(parse(first)).toEqual(first);
});

// A root saved through a symlink is read as its real path, and the memory kept under the
// alias moves with it instead of being dropped as a removed project's. Per field the real path's value wins.
test("memory kept under an alias root moves to its real path; the real path's own wins per field", () => {
  const alias = "/alias/repo", real = "/real/repo";
  const view = { scale: 1, x: 0, y: 0 };
  const text = JSON.stringify({
    screen: "workspace", root: alias, canvas: ".doan/canvases/a.html", view,
    expanded: { [alias]: ["settings"] },
    lastByRoot: { [alias]: { canvas: ".doan/canvases/a.html", view }, [real]: { canvas: ".doan/canvases/b.html", view } },
    shellProjects: { [alias]: { roots: [alias], selectedRoot: alias, expanded: true, groups: { ds: false } } },
    conversationByRoot: { [alias]: "0aa9df81-cc51-48df-97ff-24e4debb82ec" },
    home: { lastRoot: alias },
  });
  const state = parseUiState(text, [real], new Map([[alias, real]]));
  expect(state).toMatchObject({
    screen: "workspace", root: real, canvas: ".doan/canvases/a.html",
    expanded: { [real]: ["settings"] },
    lastByRoot: { [real]: { canvas: ".doan/canvases/b.html", view } },
    shellProjects: { [real]: { roots: [real], selectedRoot: real, expanded: true, groups: { ds: false } } },
    conversationByRoot: { [real]: "0aa9df81-cc51-48df-97ff-24e4debb82ec" },
    home: { lastRoot: real },
  });
  // Without the mapping the alias counts as a removed project's memory.
  expect(parseUiState(text, [real])).toMatchObject({ screen: "home", expanded: {}, lastByRoot: { [real]: { canvas: ".doan/canvases/b.html" } }, shellProjects: {} });
});

test("a project kept under both spellings keeps the real path's entry and gains only the alias's missing fields", () => {
  const alias = "/alias/repo", real = "/real/repo";
  const text = JSON.stringify({
    screen: "home", expanded: {}, lastByRoot: {},
    shellProjects: { [alias]: { roots: [alias], expanded: false, groups: { canvases: false } }, [real]: { roots: [real], expanded: true } },
  });
  expect(parseUiState(text, [real], new Map([[alias, real]]))?.shellProjects).toEqual({ [real]: { roots: [real], expanded: true, groups: { canvases: false } } });
});

// A conversation deleted in the prototype window or a canvas deleted outside Doan leaves an entry nothing else forgets,
// so a save drops what a read list no longer names. A list not read (still reading, failed) drops nothing.
test("withoutUnlisted drops canvases and conversations a read list no longer names, and keeps what an unread list cannot vouch for", () => {
  const memory = {
    "/repo/a": { checkout: ID_A, ".doan/canvases/cart.html": ID_B, gone: ID_A },
    "/repo/b": { checkout: ID_B },
    "/repo/c": { checkout: ID_A },
  };
  const listed = (root: string) => root === "/repo/a"
    ? { canvases: [{ path: ".doan/canvases/checkout.html", id: "checkout" }, { path: ".doan/canvases/cart.html" }], conversations: [{ conversationId: ID_A }] }
    : root === "/repo/b" ? { canvases: [{ path: ".doan/canvases/checkout.html", id: "checkout" }], conversations: null }
    : { canvases: null, conversations: null };
  expect(withoutUnlisted(memory, listed)).toEqual({ "/repo/a": { checkout: ID_A }, "/repo/b": { checkout: ID_B }, "/repo/c": { checkout: ID_A } });
  // An emptied root goes; nothing to drop answers the same map.
  expect(withoutUnlisted({ "/repo/a": { gone: ID_A } }, listed)).toEqual({});
  const kept = { "/repo/a": { checkout: ID_A } };
  expect(withoutUnlisted(kept, listed)).toBe(kept);
});

// An agent rewriting a canvas can leave it listed for a moment without its ID (unparsable mid-write, or unreadable); the
// canvas is still listed at its path, so the conversation remembered under its ID stays (ARCHITECTURE §7).
test("withoutUnlisted keeps an entry whose canvas is listed for now without its ID, by its conversation's canvas path", () => {
  const memory = { "/repo/a": { home: ID_A, gone: ID_B } };
  const listed = () => ({
    canvases: [{ path: ".doan/canvases/home.html" }],
    conversations: [
      { conversationId: ID_A, canvas: { path: ".doan/canvases/home.html", id: "home" } },
      { conversationId: ID_B, canvas: { path: ".doan/canvases/gone.html", id: "gone" } },
    ],
  });
  expect(withoutUnlisted(memory, listed)).toEqual({ "/repo/a": { home: ID_A } });
});

// Without a read conversation list (still reading, or failed), an entry kept by a canvas listed without its ID cannot be
// told from one whose canvas is gone, so the canvas list drops nothing for that root (ARCHITECTURE §7).
test("withoutUnlisted keeps every entry of a root whose conversation list is unread while a canvas is listed without its ID", () => {
  const memory = { "/repo/a": { home: ID_A, gone: ID_B } };
  const rows = [{ path: ".doan/canvases/home.html" }, { path: ".doan/canvases/cart.html", id: "cart" }];
  expect(withoutUnlisted(memory, () => ({ canvases: rows, conversations: null }))).toBe(memory);
  // With every row carrying its ID, the canvas list still drops what it no longer names.
  expect(withoutUnlisted(memory, () => ({ canvases: [{ path: ".doan/canvases/home.html", id: "home" }], conversations: null }))).toEqual({ "/repo/a": { home: ID_A } });
});

test("reads the inspector's open flag and width", () => {
  expect(parse({ screen: "home", inspector: { open: true, width: 320 } })?.inspector).toEqual({ open: true, width: 320 });
  expect(parse({ screen: "home", inspector: { open: false, width: 300.5 } })?.inspector).toEqual({ open: false, width: 300.5 });
  expect(parse({ screen: "home", inspector: { open: true } })?.inspector).toEqual({ open: true });
});

test("a missing inspector is closed", () => {
  expect(parse({ screen: "home" })).not.toHaveProperty("inspector");
  expect(parseInspectorState(undefined)).toEqual({ open: false });
  for (const value of [null, "open", [true], 1]) expect(parseInspectorState(value)).toEqual({ open: false });
});

test("an open flag that is not a boolean is closed and keeps the width", () => {
  for (const open of ["true", 1, null, undefined]) expect(parseInspectorState({ open, width: 320 })).toEqual({ open: false, width: 320 });
  expect(parse({ screen: "home", inspector: { open: "yes", width: 320 } })?.inspector).toEqual({ open: false, width: 320 });
  expect(parseInspectorState({})).toEqual({ open: false });
});

// Written as JSON text: 1e999 reads as Infinity, which JSON.stringify could not produce.
test.each(["0", "-1", "-280", "1e999", "-1e999", "10001", "1e9", "\"320\""])("an out-of-range inspector width reads as the default: %s", (width) => {
  expect(parseUiState(`{"screen":"home","inspector":{"open":true,"width":${width}}}`, saved)?.inspector).toEqual({ open: true });
});

test("a NaN inspector width reads as the default", () => {
  expect(parseInspectorState({ open: true, width: Number.NaN })).toEqual({ open: true });
  expect(parseInspectorState({ open: true, width: 10_000 })).toEqual({ open: true, width: 10_000 });
});

test("a malformed inspector costs nothing else", () => {
  const state = parse({ screen: "workspace", root: "/repo/a", expanded: {}, lastByRoot: {}, inspector: "open", rightPanel: { open: false } });
  expect(state?.root).toBe("/repo/a");
  expect(state?.rightPanel).toEqual({ open: false });
  expect(state?.inspector ?? { open: false }).toEqual({ open: false });
});

test("keeps a sidebar project's open folders as canvas-directory paths", () => {
  const folders = [".doan/ds/inputs", ".doan/canvases/admin/members", ".doan/ds/입력 폼"];
  expect(parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: true, folders } } })?.shellProjects?.common?.folders).toEqual(folders);
});

test.each([
  ["a canvas directory itself", [".doan/ds", ".doan/canvases"]],
  ["a path outside the canvas directories", [".doan/assets/x", "src/ds", "/repo/a/.doan/ds/x", ".doan/dsx/a"]],
  ["a dot segment", [".doan/ds/.hidden", ".doan/ds/a/../b", ".doan/ds/a/./b"]],
  ["an empty segment or a trailing slash", [".doan/ds//a", ".doan/ds/a/"]],
  ["a value that is not a path", [3, null, {}, ""]],
])("drops open folders that name no folder (%s), keeping the project and no empty field", (_, folders) => {
  expect(parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: true, folders } } })?.shellProjects).toEqual({ common: { roots: ["/repo/a"], expanded: true } });
});

test("drops open folders stored as anything but a list, and repeats", () => {
  expect(parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: true, folders: { ".doan/ds/a": true } } } })?.shellProjects?.common).not.toHaveProperty("folders");
  expect(parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: true, folders: [".doan/ds/a", 1, ".doan/ds/a"] } } })?.shellProjects?.common?.folders).toEqual([".doan/ds/a"]);
});

test("forgets an open folder only when every worktree of the project was read and none has it", () => {
  const listing = (...paths: string[]) => paths.map(path => ({ path }));
  const open = [".doan/ds/inputs", ".doan/ds/feedback", ".doan/canvases/admin/members"];
  // A folder that only another worktree has stays.
  expect(withoutVanishedFolders(open, [listing(".doan/ds/inputs/a.html"), listing(".doan/ds/feedback/b.html", ".doan/canvases/admin/members/c.html")])).toBe(open);
  expect(withoutVanishedFolders(open, [listing(".doan/ds/inputs/a.html"), listing(".doan/canvases/admin/members/x/c.html")])).toEqual([".doan/ds/inputs", ".doan/canvases/admin/members"]);
  // A worktree not read yet (or with a problem) keeps everything.
  expect(withoutVanishedFolders(open, [listing(".doan/ds/inputs/a.html"), null])).toBe(open);
  // A parent folder exists through its subfolder's canvases.
  expect(withoutVanishedFolders([".doan/canvases/admin"], [listing(".doan/canvases/admin/members/c.html")])).toEqual([".doan/canvases/admin"]);
  // A canvas file named like a folder is not that folder.
  expect(withoutVanishedFolders([".doan/ds/inputs"], [listing(".doan/ds/inputs.html")])).toBeUndefined();
  expect(withoutVanishedFolders(undefined, [listing()])).toBeUndefined();
});

// Sort (canvas-sort): a project's per-folder sort orders, keyed by a canvas directory or a folder below one.
const withSort = (sort: unknown) => parse({ screen: "home", shellProjects: { common: { roots: ["/repo/a"], expanded: true, sort } } })?.shellProjects?.common;

test("keeps a sidebar project's sort orders for groups and folders", () => {
  const sort = { ".doan/ds": "name", ".doan/canvases": "name-desc", ".doan/ds/inputs": "edited", ".doan/canvases/admin/members": "name", ".doan/ds/입력 폼": "edited", ".doan/ds/z": "name-desc" };
  expect(withSort(sort)?.sort).toEqual(sort);
});

test.each([
  ["an unknown value", { ".doan/ds": "size", ".doan/canvases": 1, ".doan/ds/a": null }],
  ["a path outside the canvas directories", { ".doan/assets/x": "name", "src/ds": "name", "/repo/a/.doan/ds": "name", ".doan/dsx/a": "name", "": "name" }],
  ["a dot segment", { ".doan/ds/.hidden": "name", ".doan/ds/a/../b": "name", ".doan/ds/a/./b": "name" }],
  ["an empty segment or a trailing slash", { ".doan/ds//a": "name", ".doan/ds/a/": "name", ".doan/ds/": "name" }],
])("drops sort orders with %s, keeping the project and no empty field", (_, sort) => {
  expect(withSort(sort)).toEqual({ roots: ["/repo/a"], expanded: true });
});

test("drops sort orders stored as anything but an object, and keeps the good entries beside bad ones", () => {
  expect(withSort([".doan/ds"])).not.toHaveProperty("sort");
  expect(withSort("name")).not.toHaveProperty("sort");
  expect(withSort({ ".doan/ds": "name", ".doan/ds/.x": "name", ".doan/ds/a": "bogus" })?.sort).toEqual({ ".doan/ds": "name" });
});

test("forgets a folder's sort order only when every worktree of the project was read and none has it", () => {
  const listing = (...paths: string[]) => paths.map(path => ({ path }));
  const sort = { ".doan/ds": "name", ".doan/canvases": "name", ".doan/ds/inputs": "edited", ".doan/canvases/admin": "edited" } as const;
  // Group keys stay even with no canvas; a folder another worktree has stays.
  expect(withoutVanishedSort(sort, [listing(".doan/ds/inputs/a.html"), listing(".doan/canvases/admin/b.html")])).toBe(sort);
  expect(withoutVanishedSort(sort, [listing(".doan/ds/inputs/a.html"), listing()])).toEqual({ ".doan/ds": "name", ".doan/canvases": "name", ".doan/ds/inputs": "edited" });
  // A worktree not read yet keeps everything.
  expect(withoutVanishedSort(sort, [listing(), null])).toBe(sort);
  expect(withoutVanishedSort({ ".doan/ds/inputs": "name" }, [listing(".doan/ds/inputs.html")])).toBeUndefined();
  expect(withoutVanishedSort(undefined, [listing()])).toBeUndefined();
});

test("restores the canvas id rule the CLI enforces", () => {
  expect(readFileSync(join(__dirname, "../../../cli/internal/canvas/canvas.go"), "utf8")).toContain(`IDPattern = regexp.MustCompile(\`${CANVAS_ID.source}\`)`);
  expect(CANVAS_ID.flags).toBe("");
});

test("reads the documents panel's open flag and width, and anything but open true is closed", () => {
  expect(parse({ screen: "home", documents: { open: true, width: 340 } })?.documents).toEqual({ open: true, width: 340 });
  expect(parse({ screen: "home", documents: { open: "yes", width: -1 } })?.documents).toEqual({ open: false });
  expect(parse({ screen: "home" })?.documents).toBeUndefined();
});
