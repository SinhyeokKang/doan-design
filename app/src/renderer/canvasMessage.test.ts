import { describe, expect, test } from "vitest";
import { MAX_PROTOTYPE_MARK } from "../main/prototype/mark";
import type { LayoutMessage } from "./canvasMessage";
import { MAX_COPY_TEXT, MAX_FIND_COORD, MAX_FIND_MATCHES, MAX_FIND_RECTS, MAX_FRAMES, MAX_GOTOS, MAX_HREF, MAX_SELECTIONS, MAX_SELECTOR, MAX_STRING, MAX_TEXT_RECTS, MAX_TREE_NODES, acceptCanvasMessage, parseCanvasMessage } from "./canvasMessage";

const frame = { id: "login", title: "Login", x: 0, y: 10, width: 375, height: 800 };
const layout = (over: Record<string, unknown> = {}) => ({
  type: "layout",
  href: "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html",
  height: 2400,
  viewport: 150,
  frames: [frame],
  truncated: false,
  ...over,
});
const wheel = (over: Record<string, unknown> = {}) => ({
  type: "wheel",
  dx: 1,
  dy: -2,
  ctrl: true,
  meta: false,
  deltaMode: 0,
  x: 120,
  y: 340,
  ...over,
});

describe("constants", () => {
  test("pin the limits ARCHITECTURE §3 fixes", () => {
    expect(MAX_FRAMES).toBe(1000);
    expect(MAX_STRING).toBe(200);
    expect(MAX_SELECTIONS).toBe(32);
  });
});

describe("parseCanvasMessage: layout", () => {
  test("accepts a well-formed layout", () => {
    expect(parseCanvasMessage(layout())).toEqual({
      type: "layout",
      href: "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html",
      height: 2400,
      viewport: 150,
      frames: [frame],
      truncated: false,
      gotos: [],
    });
  });

  test("rejects a viewport height that is missing, not finite or negative", () => {
    for (const viewport of [undefined, null, "150", Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(parseCanvasMessage(layout({ viewport }))).toBeNull();
    }
    expect(parseCanvasMessage(layout({ viewport: 0 }))).toHaveProperty("viewport", 0);
  });

  test("drops keys it does not know, at both levels", () => {
    const parsed = parseCanvasMessage(layout({ extra: 1, frames: [{ ...frame, evil: "x" }] }));
    expect(parsed).not.toHaveProperty("extra");
    expect(parsed).toHaveProperty("frames", [frame]);
  });

  test("rejects a NaN, Infinity or negative height", () => {
    for (const height of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      expect(parseCanvasMessage(layout({ height }))).toBeNull();
    }
  });

  test("rejects a height that is not a number", () => {
    for (const height of ["100", null, undefined, {}]) {
      expect(parseCanvasMessage(layout({ height }))).toBeNull();
    }
  });

  test("accepts a height of 0", () => {
    expect(parseCanvasMessage(layout({ height: 0 }))).toHaveProperty("height", 0);
  });

  test("rejects a layout without a string href", () => {
    expect(parseCanvasMessage(layout({ href: 5 }))).toBeNull();
    expect(parseCanvasMessage(layout({ href: undefined }))).toBeNull();
  });

  test("rejects a frames value that is not an array", () => {
    expect(parseCanvasMessage(layout({ frames: "x" }))).toBeNull();
    expect(parseCanvasMessage(layout({ frames: {} }))).toBeNull();
  });

  test("keeps an empty id", () => {
    const parsed = parseCanvasMessage(layout({ frames: [{ ...frame, id: "" }] }));
    expect(parsed).toHaveProperty("frames", [{ ...frame, id: "" }]);
  });

  test("keeps duplicate ids as they are", () => {
    const parsed = parseCanvasMessage(layout({ frames: [frame, { ...frame, y: 900 }] }));
    expect(parsed).toHaveProperty("frames", [frame, { ...frame, y: 900 }]);
  });

  test("omits the title when the frame has none", () => {
    const { title: _title, ...noTitle } = frame;
    const parsed = parseCanvasMessage(layout({ frames: [noTitle] }));
    expect(parsed).toHaveProperty("frames", [noTitle]);
    expect((parsed as { frames: object[] }).frames[0]).not.toHaveProperty("title");
  });

  test("drops only the frame whose id or title is not a string", () => {
    const parsed = parseCanvasMessage(
      layout({
        frames: [{ ...frame, id: 5 }, frame, { ...frame, title: 7 }, { ...frame, id: null }, { ...frame, id: "kept" }],
      }),
    );
    expect(parsed).toHaveProperty("frames", [frame, { ...frame, id: "kept" }]);
  });

  test("drops only a frame with a non-finite coordinate or a negative size", () => {
    const bad = [
      { ...frame, x: Number.NaN },
      { ...frame, y: Number.POSITIVE_INFINITY },
      { ...frame, width: -1 },
      { ...frame, height: Number.NaN },
      { ...frame, width: "10" },
      null,
      "frame",
      [],
    ];
    const parsed = parseCanvasMessage(layout({ frames: [...bad, frame] }));
    expect(parsed).toHaveProperty("frames", [frame]);
  });

  test("keeps a frame at a negative position or with a zero size", () => {
    const odd = { id: "z", x: -50, y: -5, width: 0, height: 0 };
    expect(parseCanvasMessage(layout({ frames: [odd] }))).toHaveProperty("frames", [odd]);
  });

  test("cuts a frame array over the cap and marks it truncated", () => {
    const many = Array.from({ length: MAX_FRAMES + 5 }, (_, i) => ({ ...frame, id: `f${i}` }));
    const parsed = parseCanvasMessage(layout({ frames: many })) as { frames: { id: string }[]; truncated: boolean };
    expect(parsed.frames).toHaveLength(MAX_FRAMES);
    expect(parsed.frames[MAX_FRAMES - 1]?.id).toBe(`f${MAX_FRAMES - 1}`);
    expect(parsed.truncated).toBe(true);
  });

  test("does not mark an array of exactly the cap as truncated", () => {
    const exact = Array.from({ length: MAX_FRAMES }, (_, i) => ({ ...frame, id: `f${i}` }));
    const parsed = parseCanvasMessage(layout({ frames: exact })) as { frames: unknown[]; truncated: boolean };
    expect(parsed.frames).toHaveLength(MAX_FRAMES);
    expect(parsed.truncated).toBe(false);
  });

  test("cuts a frame string over 200 characters and marks it truncated", () => {
    const long = "가".repeat(MAX_STRING + 1);
    const parsed = parseCanvasMessage(layout({ frames: [{ ...frame, id: long, title: long }] })) as {
      frames: { id: string; title: string }[];
      truncated: boolean;
    };
    expect(parsed.frames[0]?.id).toBe("가".repeat(MAX_STRING));
    expect(parsed.frames[0]?.title).toBe("가".repeat(MAX_STRING));
    expect(parsed.truncated).toBe(true);
  });

  test("keeps a string of exactly 200 characters untouched", () => {
    const exact = "a".repeat(MAX_STRING);
    const parsed = parseCanvasMessage(layout({ frames: [{ ...frame, id: exact }] })) as {
      frames: { id: string }[];
      truncated: boolean;
    };
    expect(parsed.frames[0]?.id).toBe(exact);
    expect(parsed.truncated).toBe(false);
  });

  test("does not leave half a surrogate pair when cutting", () => {
    const text = `${"a".repeat(MAX_STRING - 1)}😀`;
    const parsed = parseCanvasMessage(layout({ frames: [{ ...frame, id: text }] })) as { frames: { id: string }[] };
    const id = parsed.frames[0]?.id ?? "";
    expect(id).toBe("a".repeat(MAX_STRING - 1));
    expect(/[\uD800-\uDBFF]$/.test(id)).toBe(false);
  });

  test("keeps a frame's raw prototype mark up to the cap, unparsed", () => {
    const frames = (prototype: unknown) => (parseCanvasMessage(layout({ frames: [{ ...frame, prototype }] })) as LayoutMessage).frames;
    expect(frames("390x844")).toEqual([{ ...frame, prototype: "390x844" }]);
    // Validity is playability's question; the parser only carries the value.
    expect(frames("390")).toEqual([{ ...frame, prototype: "390" }]);
    expect(frames("")).toEqual([{ ...frame, prototype: "" }]);
    expect(frames("x".repeat(MAX_PROTOTYPE_MARK))[0]).toHaveProperty("prototype", "x".repeat(MAX_PROTOTYPE_MARK));
  });

  test("drops a prototype mark over the cap or not a string, and keeps the frame unmarked", () => {
    for (const prototype of ["x".repeat(MAX_PROTOTYPE_MARK + 1), 390, null, { width: 390 }]) {
      const parsed = parseCanvasMessage(layout({ frames: [{ ...frame, prototype }] })) as LayoutMessage;
      expect(parsed.frames).toEqual([frame]);
    }
  });

  test("keeps a truncated flag the injected script already raised", () => {
    expect(parseCanvasMessage(layout({ truncated: true }))).toHaveProperty("truncated", true);
  });

  test("treats a missing or non-boolean truncated flag as false", () => {
    expect(parseCanvasMessage(layout({ truncated: undefined }))).toHaveProperty("truncated", false);
    expect(parseCanvasMessage(layout({ truncated: "yes" }))).toHaveProperty("truncated", false);
  });

  test("keeps a long href whole so it can still match a canvas url", () => {
    const href = `http://127.0.0.1:4000/t/tok/key/${"a".repeat(500)}.html`;
    expect(parseCanvasMessage(layout({ href }))).toHaveProperty("href", href);
  });

  test("accepts an href of exactly 8192 code units and rejects one code unit more", () => {
    expect(MAX_HREF).toBe(8192);
    const at = "h".repeat(8192);
    expect(parseCanvasMessage(layout({ href: at }))).toHaveProperty("href", at);
    expect(parseCanvasMessage(layout({ href: `${at}h` }))).toBeNull();
  });

  test("counts the href bound in UTF-16 code units, not characters", () => {
    expect(parseCanvasMessage(layout({ href: "😀".repeat(4096) }))).not.toBeNull();
    expect(parseCanvasMessage(layout({ href: "😀".repeat(4097) }))).toBeNull();
  });
});

describe("parseCanvasMessage: layout parents and links", () => {
  const f = (id: string, over: Record<string, unknown> = {}) => ({ ...frame, id, ...over });
  const parsed = (over: Record<string, unknown>) => parseCanvasMessage(layout(over)) as LayoutMessage;

  test("keeps each frame's parent and each link's innermost frame as indexes into the list", () => {
    const message = parsed({ frames: [f("a"), f("b", { parent: 0 }), f("c", { parent: 1 })], gotos: [{ value: "a", frame: 2 }, { value: "", frame: 0 }, { value: "x" }] });
    expect(message.frames.map(({ id, parent }) => ({ id, parent }))).toEqual([{ id: "a", parent: undefined }, { id: "b", parent: 0 }, { id: "c", parent: 1 }]);
    expect(message.frames[0]).not.toHaveProperty("parent");
    expect(message.gotos).toEqual([{ value: "a", frame: 2 }, { value: "", frame: 0 }, { value: "x" }]);
  });

  test("treats missing links as none and refuses links that are not an array", () => {
    expect(parsed({ gotos: undefined }).gotos).toEqual([]);
    for (const gotos of [{}, "a", null]) expect(parseCanvasMessage(layout({ gotos }))).toBeNull();
  });

  test("drops a parent that is not an earlier frame of the list", () => {
    for (const parent of [-1, 1, 2, 0.5, "0", null]) {
      expect(parsed({ frames: [f("a"), f("b", { parent })] }).frames[1], String(parent)).not.toHaveProperty("parent");
    }
  });

  test("drops a link with a bad value or frame, keeps the rest, and stops at the cap", () => {
    const bad = [{ value: 1, frame: 0 }, { value: "x".repeat(MAX_STRING + 1), frame: 0 }, { value: "a", frame: 1 }, { value: "a", frame: -1 }, { value: "a", frame: "0" }, "a", null];
    expect(parsed({ gotos: [...bad, { value: "ok", frame: 0 }] }).gotos).toEqual([{ value: "ok", frame: 0 }]);
    expect(parsed({ gotos: [{ value: "x".repeat(MAX_STRING), frame: 0 }] }).gotos).toEqual([{ value: "x".repeat(MAX_STRING), frame: 0 }]);
    const many = Array.from({ length: MAX_GOTOS + 1 }, (_, i) => ({ value: `v${i}`, frame: 0 }));
    expect(parsed({ gotos: many }).gotos).toEqual(many.slice(0, MAX_GOTOS));
  });

  test("indexes follow the frames kept when a malformed frame is dropped, and a link in it is left out", () => {
    const message = parsed({ frames: [f("a"), { id: 5 }, f("c", { parent: 0 }), f("d", { parent: 2 }), f("e", { parent: 1 })], gotos: [{ value: "a", frame: 3 }, { value: "a", frame: 1 }] });
    expect(message.frames.map(({ id, parent }) => [id, parent])).toEqual([["a", undefined], ["c", 0], ["d", 1], ["e", undefined]]);
    // The second link sat in the dropped frame, which the kept list cannot name.
    expect(message.gotos).toEqual([{ value: "a", frame: 2 }]);
  });

  test("a frame whose ID the script or the parser cut is marked cut and keeps its mark", () => {
    const exact = "a".repeat(MAX_STRING);
    const message = parsed({ frames: [f(exact, { prototype: "1x1", cut: true }), f("a".repeat(MAX_STRING + 1), { prototype: "1x1" }), f(exact, { prototype: "1x1" }), f("b", { prototype: "1x1", cut: "yes" })] });
    expect(message.frames.map(({ id, prototype, cut }) => ({ id, prototype, cut }))).toEqual([
      { id: exact, prototype: "1x1", cut: true },
      { id: exact, prototype: "1x1", cut: true },
      { id: exact, prototype: "1x1", cut: undefined },
      { id: "b", prototype: "1x1", cut: undefined },
    ]);
    expect(message.frames[2]).not.toHaveProperty("cut");
    expect(message.truncated).toBe(true);
  });
});

describe("parseCanvasMessage: press", () => {
  // The app's lists close on any press in the canvas; the message carries nothing a forged one could misuse.
  test("accepts a press and keeps none of its other fields", () => {
    expect(parseCanvasMessage({ type: "press" })).toEqual({ type: "press" });
    // Pointer activity inside the canvas frame, which the app's document never sees.
    expect(parseCanvasMessage({ type: "activity" })).toEqual({ type: "activity" });
    expect(parseCanvasMessage({ type: "activity", href: "x" })).toEqual({ type: "activity" });
    expect(parseCanvasMessage({ type: "press", href: "x", target: { id: "a" } })).toEqual({ type: "press" });
  });
});

// A request to open the board menu for the selection at `seq`; the items come from app state, never from the message.
// A selection command that found nothing to change ends with the selection kept, so its seq is answered.
describe("parseCanvasMessage: kept answers and the selection name", () => {
  test("select and clear take the kept answer; select keeps the target's name", () => {
    const target = { rect: { x: 0, y: 0, width: 1, height: 1 }, tag: "div", path: [], name: "div" };
    expect(parseCanvasMessage({ type: "select", href: "x", seq: 2, viewport: 1, targets: [target], answer: "kept" })).toMatchObject({ answer: "kept", targets: [{ name: "div" }] });
    expect(parseCanvasMessage({ type: "clear", href: "x", seq: 2, viewport: 1, answer: "kept" })).toEqual({ type: "clear", href: "x", seq: 2, viewport: 1, answer: "kept" });
    expect(parseCanvasMessage({ type: "select", href: "x", seq: 2, viewport: 1, targets: [{ ...target, name: "n".repeat(MAX_STRING + 1) }] })).toBeNull();
    expect(parseCanvasMessage({ type: "select", href: "x", seq: 2, viewport: 1, targets: [{ ...target, name: 3 }] })).toBeNull();
  });
});

describe("parseCanvasMessage: context", () => {
  test("keeps href, document, seq and viewport and drops anything else", () => {
    expect(parseCanvasMessage({ type: "context", href: "x", document: "d", seq: 3, viewport: 150, items: ["Export"], x: 10 })).toEqual({ type: "context", href: "x", document: "d", seq: 3, viewport: 150 });
  });

  test("refuses a malformed one", () => {
    const ok = { href: "x", document: "d" };
    for (const bad of [{ ...ok, seq: -1, viewport: 1 }, { ...ok, seq: 1.5, viewport: 1 }, { ...ok, href: 1, seq: 1, viewport: 1 }, { ...ok, seq: 1, viewport: -1 }, { ...ok, href: "x".repeat(MAX_HREF + 1), seq: 1, viewport: 1 }, { ...ok, viewport: 1 },
      { href: "x", seq: 1, viewport: 1 }, { ...ok, document: "", seq: 1, viewport: 1 }, { ...ok, document: "d".repeat(MAX_STRING + 1), seq: 1, viewport: 1 }]) {
      expect(parseCanvasMessage({ type: "context", ...bad }), JSON.stringify(bad).slice(0, 60)).toBeNull();
    }
  });
});

describe("parseCanvasMessage: wheel", () => {
  test("accepts a well-formed wheel message", () => {
    expect(parseCanvasMessage(wheel())).toEqual({
      type: "wheel",
      dx: 1,
      dy: -2,
      ctrl: true,
      meta: false,
      deltaMode: 0,
      x: 120,
      y: 340,
    });
  });

  test("drops keys it does not know", () => {
    expect(parseCanvasMessage(wheel({ extra: 1 }))).not.toHaveProperty("extra");
  });

  test("rejects non-finite deltas and coordinates", () => {
    for (const key of ["dx", "dy", "x", "y"]) {
      for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "1", null, undefined]) {
        expect(parseCanvasMessage(wheel({ [key]: value }))).toBeNull();
      }
    }
  });

  test("accepts negative coordinates", () => {
    expect(parseCanvasMessage(wheel({ x: -10, y: -20 }))).toHaveProperty("x", -10);
  });

  test("rejects a deltaMode other than 0, 1 or 2", () => {
    for (const deltaMode of [3, -1, 0.5, "0", null, undefined, Number.NaN]) {
      expect(parseCanvasMessage(wheel({ deltaMode }))).toBeNull();
    }
    for (const deltaMode of [0, 1, 2]) {
      expect(parseCanvasMessage(wheel({ deltaMode }))).toHaveProperty("deltaMode", deltaMode);
    }
  });

  test("rejects ctrl or meta that is not a boolean", () => {
    expect(parseCanvasMessage(wheel({ ctrl: 1 }))).toBeNull();
    expect(parseCanvasMessage(wheel({ meta: "true" }))).toBeNull();
    expect(parseCanvasMessage(wheel({ ctrl: undefined }))).toBeNull();
  });
});

// Over a cap the whole message is dropped: the script clips before sending, so only a forged one is over.
describe("parseCanvasMessage: text-hit", () => {
  const textHit = (over: Record<string, unknown> = {}) => ({ type: "text-hit", document: "doc-1", probe: 3, hit: true, ...over });
  test("keeps the document, the probe and whether the point is on text", () => {
    expect(parseCanvasMessage(textHit({ extra: 1 }))).toEqual({ type: "text-hit", document: "doc-1", probe: 3, hit: true });
    expect(parseCanvasMessage(textHit({ hit: false }))).toEqual({ type: "text-hit", document: "doc-1", probe: 3, hit: false });
  });
  test("drops a malformed one", () => {
    for (const over of [{ document: "" }, { document: 1 }, { probe: -1 }, { probe: 1.5 }, { probe: "3" }, { hit: "yes" }, { hit: undefined }]) {
      expect([over, parseCanvasMessage(textHit(over))]).toEqual([over, null]);
    }
  });
});

describe("parseCanvasMessage: text-range", () => {
  const rect = { x: 10, y: 20, width: 30, height: 18 };
  const textRange = (over: Record<string, unknown> = {}) => ({ type: "text-range", document: "doc-1", epoch: 0, dragging: false, rects: [rect], text: "Copy me", ...over });

  test("accepts a released range with its text and a dragging one without", () => {
    expect(parseCanvasMessage(textRange())).toEqual({ type: "text-range", document: "doc-1", epoch: 0, dragging: false, rects: [rect], text: "Copy me" });
    expect(parseCanvasMessage(textRange({ dragging: true, text: undefined, extra: 1 }))).toEqual({ type: "text-range", document: "doc-1", epoch: 0, dragging: true, rects: [rect] });
    // An empty rect list is no range.
    expect(parseCanvasMessage(textRange({ rects: [], text: undefined }))).toEqual({ type: "text-range", document: "doc-1", epoch: 0, dragging: false, rects: [] });
  });

  test("keeps a dragging range's boundary box and rejects a malformed one", () => {
    const bounds = { x: -5, y: 0, width: 400, height: 120 };
    expect(parseCanvasMessage(textRange({ dragging: true, text: undefined, bounds }))).toEqual({ type: "text-range", document: "doc-1", epoch: 0, dragging: true, rects: [rect], bounds });
    for (const bad of [null, "x", { ...bounds, width: -1 }, { ...bounds, x: Number.POSITIVE_INFINITY }]) {
      expect(parseCanvasMessage(textRange({ dragging: true, text: undefined, bounds: bad }))).toBeNull();
    }
  });

  test("keeps the range's press id and rejects a malformed one", () => {
    expect(parseCanvasMessage(textRange({ press: 3 }))).toMatchObject({ press: 3 });
    for (const press of [-1, 1.5, "3", null]) expect(parseCanvasMessage(textRange({ press }))).toBeNull();
  });

  test("keeps line breaks and tabs in the text as they are", () => {
    expect(parseCanvasMessage(textRange({ text: "a1\tb1\na2\tb2" }))).toMatchObject({ text: "a1\tb1\na2\tb2" });
  });

  test("rejects a wrong type in any field", () => {
    for (const over of [{ document: 1 }, { document: "" }, { document: "d".repeat(MAX_STRING + 1) }, { epoch: -1 }, { epoch: 1.5 }, { epoch: "1" },
      { dragging: "false" }, { rects: "x" }, { rects: [{ ...rect, width: -1 }] }, { rects: [{ ...rect, x: Number.NaN }] }, { rects: [null] }, { text: 5 }]) {
      expect(parseCanvasMessage(textRange(over))).toBeNull();
    }
  });

  test("takes exactly MAX_TEXT_RECTS rects and drops a message with one more", () => {
    expect(parseCanvasMessage(textRange({ rects: Array(MAX_TEXT_RECTS).fill(rect) }))).not.toBeNull();
    expect(parseCanvasMessage(textRange({ rects: Array(MAX_TEXT_RECTS + 1).fill(rect) }))).toBeNull();
  });

  // Code points, as the script clips: an astral character counts once.
  test("takes text of exactly MAX_COPY_TEXT code points and drops one more, astral characters counted once", () => {
    expect(parseCanvasMessage(textRange({ text: "a".repeat(MAX_COPY_TEXT) }))).not.toBeNull();
    expect(parseCanvasMessage(textRange({ text: "a".repeat(MAX_COPY_TEXT + 1) }))).toBeNull();
    expect(parseCanvasMessage(textRange({ text: "😀".repeat(MAX_COPY_TEXT) }))).not.toBeNull();
    expect(parseCanvasMessage(textRange({ text: `${"😀".repeat(MAX_COPY_TEXT)}a` }))).toBeNull();
  });
});

describe("parseCanvasMessage: anything else", () => {
  test("returns null for an unknown type", () => {
    expect(parseCanvasMessage({ type: "measure" })).toBeNull();
    expect(parseCanvasMessage({ type: 5 })).toBeNull();
    expect(parseCanvasMessage({})).toBeNull();
  });

  test("returns null for null, arrays and primitives", () => {
    for (const data of [null, undefined, [], [layout()], "layout", 5, true, Symbol("s")]) {
      expect(parseCanvasMessage(data)).toBeNull();
    }
  });
});

describe("acceptCanvasMessage", () => {
  const frameWindow = {};
  const event = (over: Record<string, unknown> = {}) => ({
    source: frameWindow,
    origin: "null",
    data: wheel(),
    ...over,
  });

  test("returns the parsed message when source and origin match", () => {
    expect(acceptCanvasMessage(event(), frameWindow)).toEqual(parseCanvasMessage(wheel()));
    expect(acceptCanvasMessage(event(), frameWindow)).not.toBeNull();
  });

  test("returns null when the source is another window", () => {
    expect(acceptCanvasMessage(event({ source: {} }), frameWindow)).toBeNull();
  });

  test("returns null when the origin is not the opaque origin", () => {
    for (const origin of ["http://127.0.0.1:4000", "", "https://evil.example", "NULL"]) {
      expect(acceptCanvasMessage(event({ origin }), frameWindow)).toBeNull();
    }
  });

  test("returns null when the iframe has no window, even for a null source", () => {
    expect(acceptCanvasMessage(event({ source: null }), null)).toBeNull();
    expect(acceptCanvasMessage(event({ source: undefined }), undefined)).toBeNull();
  });

  test("returns null when the data does not validate", () => {
    expect(acceptCanvasMessage(event({ data: { type: "wheel" } }), frameWindow)).toBeNull();
  });
});

const HREF = "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html";
const rect = { x: 10, y: -20, width: 60.5, height: 0 };
const target = (over: Record<string, unknown> = {}) => ({
  rect,
  tag: "span",
  frame: { id: "hero", title: "Hero", implements: "app/src/renderer/App.tsx" },
  frameIndex: 1,
  element: { doanId: "cta", selector: '[data-doan-id="cta"] > span:nth-of-type(1)', html: "<span>Sign in</span>", truncated: true, text: "Sign in" },
  path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }, { label: "cta", selector: '[data-doan-id="cta"]', doanId: "cta" }],
  interactive: "link",
  ...over,
});
const select = (over: Record<string, unknown> = {}, targetOver: Record<string, unknown> = {}) => ({ type: "select", href: HREF, seq: 3, viewport: 150, targets: [target(targetOver)], ...over });
const withElement = (over: Record<string, unknown>) => ({ element: { ...target().element, ...over } });

describe("parseCanvasMessage: hover", () => {
  test("accepts a rect or null and drops unknown keys", () => {
    expect(parseCanvasMessage({ type: "hover", href: HREF, seq: 0, viewport: 150, rect: { ...rect, extra: 1 }, extra: 1 })).toEqual({ type: "hover", href: HREF, seq: 0, viewport: 150, rect });
    expect(parseCanvasMessage({ type: "hover", href: HREF, seq: 2, viewport: 150, rect: null })).toEqual({ type: "hover", href: HREF, seq: 2, viewport: 150, rect: null });
  });

  test("rejects a seq that is not a non-negative integer", () => {
    for (const seq of [undefined, -1, 1.5, "1", Number.NaN, 2 ** 53]) {
      expect(parseCanvasMessage({ type: "hover", href: HREF, seq, viewport: 150, rect: null })).toBeNull();
    }
  });

  test("rejects a rect with a non-finite coordinate or a negative size, and a missing rect", () => {
    for (const bad of [{ ...rect, x: Number.NaN }, { ...rect, width: -1 }, { ...rect, height: Number.POSITIVE_INFINITY }, undefined, "r"]) {
      expect(parseCanvasMessage({ type: "hover", href: HREF, seq: 0, viewport: 150, rect: bad })).toBeNull();
    }
  });

  // The hovered node is a listed frame itself: its place in the layout's frames and its (clipped) id, for its label.
  test("keeps a frame identity and rejects a malformed one", () => {
    const frame = { index: 3, id: "dup" };
    expect(parseCanvasMessage({ type: "hover", href: HREF, seq: 0, viewport: 150, rect, frame: { ...frame, extra: 1 } })).toEqual({ type: "hover", href: HREF, seq: 0, viewport: 150, rect, frame });
    expect(parseCanvasMessage({ type: "hover", href: HREF, seq: 0, viewport: 150, rect: null, frame: { index: 0, id: "" } })).toMatchObject({ frame: { index: 0, id: "" } });
    for (const bad of [{ index: -1, id: "a" }, { index: 1.5, id: "a" }, { index: 1000, id: "a" }, { index: 1, id: 2 }, { index: 1, id: "x".repeat(201) }, "f", null]) {
      expect(parseCanvasMessage({ type: "hover", href: HREF, seq: 0, viewport: 150, rect, frame: bad }), JSON.stringify(bad)).toBeNull();
    }
  });

  test("rejects an over-long href or a bad viewport", () => {
    expect(parseCanvasMessage({ type: "hover", href: `${HREF}?${"q".repeat(MAX_HREF)}`, seq: 0, viewport: 150, rect: null })).toBeNull();
    expect(parseCanvasMessage({ type: "hover", href: HREF, seq: 0, viewport: -1, rect: null })).toBeNull();
  });
});

describe("parseCanvasMessage: select", () => {
  test("accepts a full target and copies only known keys", () => {
    const raw = select({ extra: 1 }, { extra: 1, frame: { ...target().frame, extra: 1 }, element: { ...target().element, extra: 1 }, path: [{ ...target().path[0], extra: 1 }] });
    const expectedTarget = { ...target(), path: [target().path[0]] };
    expect(parseCanvasMessage(raw)).toEqual({
      type: "select",
      href: HREF,
      seq: 3,
      viewport: 150,
      targets: [expectedTarget],
    });
  });

  test("accepts a frame selection, a target without frame and an empty list", () => {
    const { element: _element, ...frameOnly } = target({ interactive: undefined });
    expect(parseCanvasMessage(select({ targets: [frameOnly] }))).toMatchObject({ targets: [{ frame: { id: "hero" }, path: target().path }] });
    const { frame: _frame, frameIndex: _index, ...noFrame } = target();
    expect(parseCanvasMessage(select({ targets: [noFrame] }))).toHaveProperty("targets.0.tag", "span");
    expect(parseCanvasMessage(select({ targets: [] }))).toEqual({ type: "select", href: HREF, seq: 3, viewport: 150, targets: [] });
  });

  test("keeps the command a selection answers, and drops a message naming any other", () => {
    expect(parseCanvasMessage(select())).not.toHaveProperty("answer");
    expect(parseCanvasMessage(select({ answer: "select-anchor" }))).toHaveProperty("answer", "select-anchor");
    expect(parseCanvasMessage(select({ answer: "select-anchor", targets: [] }))).toEqual({ type: "select", href: HREF, seq: 3, viewport: 150, targets: [], answer: "select-anchor" });
    for (const answer of ["select-comment", "pick-frame", "clear", "", 1, null, true]) expect(parseCanvasMessage(select({ answer }))).toBeNull();
    expect(parseCanvasMessage({ type: "clear", href: HREF, seq: 3, viewport: 150, answer: "select-anchor" })).toEqual({ type: "clear", href: HREF, seq: 3, viewport: 150 });
  });

  // Esc's step back answers with the frame around the selection or, past the outermost frame, a clear.
  test("keeps an Esc step's answer on a select and on a clear", () => {
    expect(parseCanvasMessage(select({ answer: "select-parent" }))).toHaveProperty("answer", "select-parent");
    expect(parseCanvasMessage({ type: "clear", href: HREF, seq: 3, viewport: 150, answer: "select-parent" })).toEqual({ type: "clear", href: HREF, seq: 3, viewport: 150, answer: "select-parent" });
    for (const answer of ["", 1, null, true, "pick-frame"]) expect(parseCanvasMessage({ type: "clear", href: HREF, seq: 3, viewport: 150, answer })).toEqual({ type: "clear", href: HREF, seq: 3, viewport: 150 });
  });

  test("keeps an element without doanId, truncated or text", () => {
    const element = { selector: "body > p:nth-of-type(1)", html: "<p></p>" };
    expect(parseCanvasMessage(select({}, { element }))).toHaveProperty("targets.0.element", element);
  });

  test("drops the message when a string is over its cap", () => {
    const over: Record<string, unknown>[] = [
      { tag: "t".repeat(201) },
      { frame: { id: "f".repeat(201) } },
      { frame: { id: "f", title: "t".repeat(201) } },
      { frame: { id: "f", implements: "i".repeat(501) } },
      withElement({ doanId: "d".repeat(201) }),
      withElement({ selector: "s".repeat(1001) }),
      withElement({ html: "h".repeat(2001) }),
      withElement({ text: "t".repeat(501) }),
      { path: Array.from({ length: 33 }, () => ({ label: "div", selector: "div" })) },
      { path: [{ label: "l".repeat(201), selector: "div" }] },
      { path: [{ label: "div", selector: "s".repeat(1001) }] },
      { path: [{ label: "div", selector: "div", doanId: "d".repeat(201) }] },
    ];
    for (const fields of over) expect(parseCanvasMessage(select({}, fields))).toBeNull();
  });

  test("accepts every string at exactly its cap", () => {
    const at = select({}, {
      tag: "t".repeat(200),
      frame: { id: "f".repeat(200), title: "t".repeat(200), implements: "i".repeat(500) },
      ...withElement({ doanId: "d".repeat(200), selector: "s".repeat(1000), html: "h".repeat(2000), text: "t".repeat(500) }),
      path: Array.from({ length: 32 }, () => ({ label: "l".repeat(200), selector: "s".repeat(1000) })),
    });
    expect(parseCanvasMessage(at)).not.toBeNull();
  });

  test("counts html and text in code points and the other caps in UTF-16 units", () => {
    expect(parseCanvasMessage(select({}, withElement({ html: "😀".repeat(2000), text: "😀".repeat(500) })))).not.toBeNull();
    expect(parseCanvasMessage(select({}, withElement({ html: "😀".repeat(2001) })))).toBeNull();
    expect(parseCanvasMessage(select({}, { tag: "😀".repeat(101) }))).toBeNull();
  });

  test("rejects wrong types and values", () => {
    const bad: Record<string, unknown>[] = [
      { tag: 5 },
      { frameIndex: -1 },
      { frameIndex: 1000 },
      { frameIndex: 1.5 },
      { interactive: "maybe" },
      { path: "a" },
      { path: [{ label: "a" }] },
      { frame: { title: "no id" } },
      withElement({ selector: undefined }),
      withElement({ html: 5 }),
      withElement({ truncated: "yes" }),
      { rect: null },
    ];
    for (const fields of bad) expect(parseCanvasMessage(select({}, fields))).toBeNull();
    expect(parseCanvasMessage(select({ targets: undefined }))).toBeNull();
    // The single `target` form is gone: a select names its list.
    expect(parseCanvasMessage({ type: "select", href: HREF, seq: 3, viewport: 150, target: target() })).toBeNull();
  });
});

describe("parseCanvasMessage: clear and key", () => {
  test("accepts a clear with href, seq and viewport", () => {
    expect(parseCanvasMessage({ type: "clear", href: HREF, seq: 4, viewport: 150, extra: 1 })).toEqual({ type: "clear", href: HREF, seq: 4, viewport: 150 });
    expect(parseCanvasMessage({ type: "clear", href: HREF, viewport: 150 })).toBeNull();
  });

  test("accepts Escape as the only key", () => {
    expect(parseCanvasMessage({ type: "key", href: HREF, seq: 0, viewport: 150, key: "Escape" })).toEqual({ type: "key", href: HREF, seq: 0, viewport: 150, key: "Escape" });
    expect(parseCanvasMessage({ type: "key", href: HREF, seq: 0, viewport: 150, key: "Enter" })).toBeNull();
  });
});

describe("parseCanvasMessage: layout selection", () => {
  test("keeps seq and the selected rects, an empty list once all are lost", () => {
    expect(parseCanvasMessage(layout({ seq: 2, selectedRects: [rect] }))).toMatchObject({ seq: 2, selectedRects: [rect] });
    expect(parseCanvasMessage(layout({ seq: 2, selectedRects: [] }))).toMatchObject({ seq: 2, selectedRects: [] });
  });

  test("rejects selected rects without a seq, a bad rect or a bad seq", () => {
    expect(parseCanvasMessage(layout({ selectedRects: [rect] }))).toBeNull();
    expect(parseCanvasMessage(layout({ seq: 1, selectedRects: [{ ...rect, width: -1 }] }))).toBeNull();
    expect(parseCanvasMessage(layout({ seq: -1, selectedRects: [rect] }))).toBeNull();
  });

  test("the layout's single `selected` form is gone", () => {
    expect(parseCanvasMessage(layout({ seq: 2, selected: rect }))).not.toHaveProperty("selected");
  });

  test("leaves both out when the script has no selection", () => {
    const parsed = parseCanvasMessage(layout({ seq: 1 }));
    expect(parsed).not.toHaveProperty("selectedRects");
    expect(parsed).not.toHaveProperty("seq");
  });
});

test("validates Alt state messages separately from Escape", () => {
  for (const alt of [true, false]) {
    const message = { type: "key", key: "Alt", alt, href: HREF, seq: 2, viewport: 150 };
    expect(parseCanvasMessage(message)).toEqual(message);
  }
  for (const alt of [undefined, null, 0, "false"]) {
    expect(parseCanvasMessage({ type: "key", key: "Alt", alt, href: HREF, seq: 2, viewport: 150 })).toBeNull();
  }
});

describe("parseCanvasMessage: hand tool keys", () => {
  test("accepts Space down and up", () => {
    for (const down of [true, false]) {
      const message = { type: "key", key: "Space", down, href: HREF, seq: 3, viewport: 150 };
      expect(parseCanvasMessage({ ...message, extra: 1 })).toEqual(message);
    }
  });

  test("accepts Z down and up, as Space", () => {
    for (const down of [true, false]) {
      const message = { type: "key", key: "Z", down, href: HREF, seq: 3, viewport: 150 };
      expect(parseCanvasMessage({ ...message, extra: 1 })).toEqual(message);
    }
    for (const down of [undefined, null, 1, "true"]) expect(parseCanvasMessage({ type: "key", key: "Z", down, href: HREF, seq: 3, viewport: 150 })).toBeNull();
    for (const key of ["z", "KeyZ"]) expect(parseCanvasMessage({ type: "key", key, down: true, href: HREF, seq: 3, viewport: 150 })).toBeNull();
  });

  test("accepts V and H", () => {
    for (const key of ["V", "H"]) {
      const message = { type: "key", key, href: HREF, seq: 3, viewport: 150 };
      expect(parseCanvasMessage({ ...message, down: true })).toEqual(message);
    }
  });

  test("accepts ⇧2 and ⇧Space", () => {
    for (const key of ["Shift2", "ShiftSpace"]) {
      const message = { type: "key", key, href: HREF, seq: 3, viewport: 150 };
      expect(parseCanvasMessage({ ...message, down: true })).toEqual(message);
    }
    for (const key of ["shift2", "Digit2", "2", "@"]) expect(parseCanvasMessage({ type: "key", key, href: HREF, seq: 3, viewport: 150 })).toBeNull();
  });

  test("rejects Space without a boolean down, other letters and a lowercase or code name", () => {
    for (const down of [undefined, null, 1, "true"]) expect(parseCanvasMessage({ type: "key", key: "Space", down, href: HREF, seq: 3, viewport: 150 })).toBeNull();
    for (const key of ["v", "h", "KeyV", "KeyH", " ", "B"]) expect(parseCanvasMessage({ type: "key", key, href: HREF, seq: 3, viewport: 150 })).toBeNull();
  });

  test("still needs href, seq and viewport", () => {
    expect(parseCanvasMessage({ type: "key", key: "Space", down: true, seq: 3, viewport: 150 })).toBeNull();
    expect(parseCanvasMessage({ type: "key", key: "V", href: HREF, viewport: 150 })).toBeNull();
    expect(parseCanvasMessage({ type: "key", key: "H", href: HREF, seq: 3 })).toBeNull();
  });
});

test("drops a transition-intent message", () => {
  expect(parseCanvasMessage({ type: "transition-intent", document: "d1", href: "http://x/a.html", viewport: 150, intent: 1, kind: "selection" })).toBeNull();
});

// `picked` is bound to the pick command by its own `pick` seq and type, never by the selection seq.
describe("parseCanvasMessage: picked", () => {
  const picked = (over: Record<string, unknown>) => ({ type: "picked", href: HREF, document: "doc", pick: 2, ...over });

  test("keeps a picked element or frame, a point in document coordinates, and Esc in the canvas", () => {
    expect(parseCanvasMessage(picked({ target: target() }))).toEqual({ type: "picked", href: HREF, document: "doc", pick: 2, target: target() });
    expect(parseCanvasMessage(picked({ point: { x: 12.5, y: -3 } }))).toEqual({ type: "picked", href: HREF, document: "doc", pick: 2, point: { x: 12.5, y: -3 } });
    expect(parseCanvasMessage(picked({ cancelled: true }))).toEqual({ type: "picked", href: HREF, document: "doc", pick: 2, cancelled: true });
  });

  test("drops a message without exactly one valid answer", () => {
    for (const over of [{}, { target: target(), point: { x: 1, y: 1 } }, { point: { x: 1, y: 1 }, cancelled: true }, { target: null }, { cancelled: false },
      { point: { x: Infinity, y: 0 } }, { point: { x: 1 } }, { point: null }, { target: target({ tag: 1 }) }]) {
      expect(parseCanvasMessage(picked(over))).toBeNull();
    }
  });

  test("drops a message without a pick seq or a valid href", () => {
    for (const over of [{ pick: -1 }, { pick: 1.5 }, { pick: "2" }, { pick: undefined }, { href: 1 }, { href: "h".repeat(MAX_HREF + 1) },
      { document: undefined }, { document: "" }, { document: 1 }, { document: "d".repeat(MAX_STRING + 1) }]) {
      expect(parseCanvasMessage(picked({ cancelled: true, ...over }))).toBeNull();
    }
  });

  test("keeps the canvas's acknowledgement of a pick-start, for its document and pick seq", () => {
    const started = { type: "pick-started", href: HREF, document: "doc", pick: 2 };
    expect(parseCanvasMessage({ ...started, extra: 1 })).toEqual(started);
    for (const over of [{ pick: -1 }, { pick: undefined }, { document: "" }, { document: undefined }, { href: undefined }]) expect(parseCanvasMessage({ ...started, ...over })).toBeNull();
  });
});

describe("parseCanvasMessage: element-tree", () => {
  const HREF = "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html";
  const rect = { x: 1, y: 2, width: 30, height: 40 };
  const root = { depth: 0, name: "Payment", kind: "frame", anchor: { selector: '[data-doan-frame="pay"]', frame: "pay" }, rect };
  const child = { depth: 1, name: "pay-button", kind: "button", anchor: { selector: '[data-doan-id="pay-button"]', doanId: "pay-button" }, rect, selected: true };
  const tree = (over: Record<string, unknown> = {}) => ({ type: "element-tree", href: HREF, document: "doc-1", seq: 3, viewport: 150, nodes: [root, child], truncated: false, ...over });

  test("accepts a well-formed tree and copies only known fields", () => {
    const extra = { ...root, junk: 1, anchor: { ...root.anchor, junk: 2 } };
    expect(parseCanvasMessage({ ...tree({ nodes: [extra, child] }), junk: 3 })).toEqual({
      type: "element-tree", href: HREF, document: "doc-1", seq: 3, viewport: 150, truncated: false,
      nodes: [
        { depth: 0, name: "Payment", kind: "frame", anchor: { selector: '[data-doan-frame="pay"]', frame: "pay" }, rect },
        { depth: 1, name: "pay-button", kind: "button", anchor: { selector: '[data-doan-id="pay-button"]', doanId: "pay-button" }, rect, selected: true },
      ],
    });
  });

  test("accepts an empty tree, the answer for no selection or one outside every frame", () => {
    expect(parseCanvasMessage(tree({ nodes: [] }))).toMatchObject({ type: "element-tree", nodes: [] });
  });

  test("keeps a truncated flag", () => {
    expect(parseCanvasMessage(tree({ truncated: true }))).toMatchObject({ truncated: true });
  });

  test("rejects a bad header field", () => {
    for (const bad of [
      { href: 1 }, { href: "x".repeat(8193) }, { document: "" }, { document: 7 }, { document: "d".repeat(MAX_STRING + 1) },
      { seq: -1 }, { seq: 1.5 }, { seq: "3" }, { viewport: -1 }, { viewport: Number.NaN }, { nodes: {} }, { truncated: "no" }, { truncated: undefined },
    ]) expect(parseCanvasMessage(tree(bad)), JSON.stringify(bad)).toBeNull();
  });

  test("rejects a node with a bad field", () => {
    for (const bad of [
      { name: 1 }, { name: "n".repeat(MAX_STRING + 1) }, { kind: "row" }, { kind: undefined }, { depth: 1.5 }, { depth: -1 },
      { rect: { x: 0, y: 0, width: -1, height: 1 } }, { rect: null }, { selected: false }, { anchor: null }, { anchor: {} },
      { anchor: { selector: "" } }, { anchor: { selector: "s".repeat(MAX_SELECTOR + 1) } }, { anchor: { selector: "a", doanId: 1 } },
      { anchor: { selector: "a", doanId: "i".repeat(MAX_STRING + 1) } }, { anchor: { selector: "a", frame: "f".repeat(MAX_STRING + 1) } },
    ]) expect(parseCanvasMessage(tree({ nodes: [root, { ...child, ...bad }] })), JSON.stringify(bad)).toBeNull();
  });

  test("accepts every kind the menu has an icon for", () => {
    for (const kind of ["frame", "flex-row", "flex-column", "grid", "input", "button", "text", "box"]) {
      expect(parseCanvasMessage(tree({ nodes: [root, { ...child, kind }] })), kind).not.toBeNull();
    }
  });

  test("rejects depths that do not nest in pre-order: a first node below 0, a jump of more than one, a second root", () => {
    expect(parseCanvasMessage(tree({ nodes: [{ ...root, depth: 1 }] }))).toBeNull();
    expect(parseCanvasMessage(tree({ nodes: [root, { ...child, depth: 2 }] }))).toBeNull();
    expect(parseCanvasMessage(tree({ nodes: [root, { ...root }] }))).toBeNull();
    const deep = [root, { ...child, depth: 1, selected: undefined }, { ...child, depth: 2, selected: undefined }, { ...child, depth: 1 }];
    expect(parseCanvasMessage(tree({ nodes: deep }))).not.toBeNull();
  });

  test("rejects more than one selected node", () => {
    expect(parseCanvasMessage(tree({ nodes: [{ ...root, selected: true }, child] }))).toBeNull();
  });

  test(`takes exactly ${MAX_TREE_NODES} nodes and drops a message with one more`, () => {
    expect(MAX_TREE_NODES).toBe(200);
    const nodes = (count: number) => [root, ...Array.from({ length: count - 1 }, () => ({ ...child, selected: undefined }))];
    expect((parseCanvasMessage(tree({ nodes: nodes(MAX_TREE_NODES) })) as { nodes: unknown[] } | null)?.nodes).toHaveLength(MAX_TREE_NODES);
    expect(parseCanvasMessage(tree({ nodes: nodes(MAX_TREE_NODES + 1) }))).toBeNull();
  });
});

describe("parseCanvasMessage: selection-drag", () => {
  test("accepts selection-drag-start, move, and drop end with finite coordinates and drops unknown keys", () => {
    for (const type of ["selection-drag-start", "selection-drag-move", "selection-drag-end"] as const) {
      expect(parseCanvasMessage({ type, document: "doc-1", x: -12.5, y: 420, extra: "forged" })).toEqual({
        type,
        document: "doc-1",
        x: -12.5,
        y: 420,
      });
    }
  });

  test("accepts a cancelled selection-drag-end without coordinates and drops unknown keys", () => {
    expect(parseCanvasMessage({ type: "selection-drag-end", document: "doc-1", cancelled: true, extra: 1 })).toEqual({
      type: "selection-drag-end",
      document: "doc-1",
      cancelled: true,
    });
  });

  test("rejects missing, empty, or over-limit document tokens", () => {
    for (const type of ["selection-drag-start", "selection-drag-move", "selection-drag-end"] as const) {
      for (const bad of [{ document: "" }, { document: undefined }, { document: 42 }, { document: "d".repeat(MAX_STRING + 1) }]) {
        expect(parseCanvasMessage({ type, x: 10, y: 20, ...bad }), `${type} ${JSON.stringify(bad)}`).toBeNull();
      }
    }
  });

  test("rejects non-finite or non-numeric coordinates", () => {
    for (const type of ["selection-drag-start", "selection-drag-move", "selection-drag-end"] as const) {
      for (const bad of [
        { x: Number.NaN, y: 0 },
        { x: 0, y: Number.POSITIVE_INFINITY },
        { x: Number.NEGATIVE_INFINITY, y: 0 },
        { x: "10", y: 20 },
        { x: 10 },
        { y: 20 },
      ]) {
        expect(parseCanvasMessage({ type, document: "doc-1", ...bad }), `${type} ${JSON.stringify(bad)}`).toBeNull();
      }
    }
  });

  test("rejects malformed cancelled payloads on selection-drag-end", () => {
    for (const bad of [
      { cancelled: false },
      { cancelled: "yes" },
      { cancelled: true, x: 10, y: 20 },
      { cancelled: true, x: 10 },
    ]) {
      expect(parseCanvasMessage({ type: "selection-drag-end", document: "doc-1", ...bad }), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("parseCanvasMessage: find", () => {
  const rect = { x: 10, y: 20, width: 30, height: 12 };
  const item = (over: Record<string, unknown> = {}) => ({ rects: [rect], anchor: { selector: '[data-doan-id="pay"]', doanId: "pay" }, frame: "checkout", ...over });
  const find = (over: Record<string, unknown> = {}) => ({ type: "find", document: "doc-1", seq: 4, matches: [item()], ...over });

  test("keeps each match's rects, anchor and frame, and nothing else", () => {
    expect(parseCanvasMessage(find({ extra: 1, matches: [item({ extra: 1, anchor: { selector: "section", frame: "checkout", controlDocument: "doc-1" } })] }))).toEqual({
      type: "find", document: "doc-1", seq: 4,
      matches: [{ rects: [rect], anchor: { selector: "section", frame: "checkout" }, frame: "checkout" }],
    });
  });

  test("a match outside every frame has frame null; no matches is a valid answer", () => {
    expect(parseCanvasMessage(find({ matches: [item({ frame: null })] }))).toMatchObject({ matches: [{ frame: null }] });
    expect(parseCanvasMessage(find({ matches: [] }))).toMatchObject({ matches: [] });
  });

  test(`cuts an answer over ${MAX_FIND_MATCHES} matches to the first ${MAX_FIND_MATCHES}`, () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => item({ rects: [{ ...rect, y: i }] }));
    expect((parseCanvasMessage(find({ matches: many(MAX_FIND_MATCHES - 1) })) as { matches: unknown[] }).matches).toHaveLength(MAX_FIND_MATCHES - 1);
    expect((parseCanvasMessage(find({ matches: many(MAX_FIND_MATCHES) })) as { matches: unknown[] }).matches).toHaveLength(MAX_FIND_MATCHES);
    const cut = parseCanvasMessage(find({ matches: many(MAX_FIND_MATCHES + 1) })) as { matches: { rects: { y: number }[] }[] };
    expect(cut.matches).toHaveLength(MAX_FIND_MATCHES);
    expect(cut.matches.at(-1)!.rects[0]!.y).toBe(MAX_FIND_MATCHES - 1);
  });

  test(`cuts a match over ${MAX_FIND_RECTS} rects to the first ${MAX_FIND_RECTS}`, () => {
    const rects = Array.from({ length: MAX_FIND_RECTS + 5 }, (_, i) => ({ ...rect, y: i }));
    const parsed = parseCanvasMessage(find({ matches: [item({ rects })] })) as { matches: { rects: unknown[] }[] };
    expect(parsed.matches[0]!.rects).toEqual(rects.slice(0, MAX_FIND_RECTS));
  });

  test(`drops a rect beyond ${MAX_FIND_COORD} px, and a match left with no rect`, () => {
    const far = { ...rect, x: MAX_FIND_COORD + 1 };
    const wide = { ...rect, width: MAX_FIND_COORD * 3 };
    expect(parseCanvasMessage(find({ matches: [item({ rects: [far, rect] })] }))).toMatchObject({ matches: [{ rects: [rect] }] });
    expect(parseCanvasMessage(find({ matches: [item({ rects: [wide, rect] })] }))).toMatchObject({ matches: [{ rects: [rect] }] });
    expect(parseCanvasMessage(find({ matches: [item({ rects: [far] }), item()] }))).toMatchObject({ matches: [item()] });
    expect(parseCanvasMessage(find({ matches: [item({ rects: [] })] }))).toMatchObject({ matches: [] });
  });

  test("rejects a malformed answer", () => {
    const bad = [
      find({ document: "" }),
      find({ document: "x".repeat(MAX_STRING + 1) }),
      find({ seq: -1 }),
      find({ seq: 1.5 }),
      find({ matches: "all" }),
      find({ matches: [null] }),
      find({ matches: [item({ rects: "r" })] }),
      find({ matches: [item({ rects: [{ ...rect, width: -1 }] })] }),
      find({ matches: [item({ rects: [{ ...rect, x: Number.NaN }] })] }),
      find({ matches: [item({ anchor: null })] }),
      find({ matches: [item({ anchor: { selector: "" } })] }),
      find({ matches: [item({ anchor: { selector: "x".repeat(MAX_SELECTOR + 1) } })] }),
      find({ matches: [item({ anchor: { selector: "p", doanId: 3 } })] }),
      find({ matches: [item({ anchor: { selector: "p", doanId: "x".repeat(MAX_STRING + 1) } })] }),
      find({ matches: [item({ anchor: { selector: "p", frame: "x".repeat(MAX_STRING + 1) } })] }),
      find({ matches: [item({ frame: undefined })] }),
      find({ matches: [item({ frame: 2 })] }),
      find({ matches: [item({ frame: "x".repeat(MAX_STRING + 1) })] }),
    ];
    for (const message of bad) expect(parseCanvasMessage(message)).toBeNull();
  });
});

describe("parseCanvasMessage: multi-select", () => {
  test("accepts an ordered targets list up to MAX_SELECTIONS", () => {
    const first = target({ tag: "section" });
    const second = target({ tag: "button" });
    const parsed = parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: [first, second] });
    expect(parsed).toEqual({
      type: "select",
      href: HREF,
      seq: 4,
      viewport: 150,
      targets: [first, second],
    });
    expect(parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: [], answer: "select-anchor" })).toEqual({
      type: "select",
      href: HREF,
      seq: 4,
      viewport: 150,
      targets: [],
      answer: "select-anchor",
    });
    const atCap = Array.from({ length: MAX_SELECTIONS }, () => target());
    expect(parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: atCap })).toMatchObject({ targets: atCap });
  });

  test("drops a select message with more than MAX_SELECTIONS targets or a malformed entry", () => {
    const overCap = Array.from({ length: MAX_SELECTIONS + 1 }, () => target());
    expect(parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: overCap })).toBeNull();
    expect(parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: [target(), { bad: true }] })).toBeNull();
    expect(parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: "not-an-array" })).toBeNull();
  });

  test("accepts refused: 'cap' and drops any other refused value", () => {
    expect(parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: [], refused: "cap" })).toEqual({
      type: "select",
      href: HREF,
      seq: 4,
      viewport: 150,
      targets: [],
      refused: "cap",
    });
    for (const refused of ["limit", "", 1, null, true]) {
      expect(parseCanvasMessage({ type: "select", href: HREF, seq: 4, viewport: 150, targets: [], refused })).toBeNull();
    }
  });

  test("accepts layout selectedRects up to MAX_SELECTIONS and rejects over cap or without seq", () => {
    const rects = [rect, { x: 20, y: 30, width: 40, height: 50 }];
    expect(parseCanvasMessage(layout({ seq: 2, selectedRects: rects }))).toMatchObject({ seq: 2, selectedRects: rects });
    expect(parseCanvasMessage(layout({ seq: 2, selectedRects: Array(MAX_SELECTIONS).fill(rect) }))).toMatchObject({ seq: 2 });
    expect(parseCanvasMessage(layout({ seq: 2, selectedRects: Array(MAX_SELECTIONS + 1).fill(rect) }))).toBeNull();
    expect(parseCanvasMessage(layout({ selectedRects: rects }))).toBeNull();
  });
});
