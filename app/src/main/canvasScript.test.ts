import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MAX_COPY_TEXT, MAX_FIND_MATCHES, MAX_FIND_QUERY, MAX_FIND_RECTS, MAX_FRAMES, MAX_GOTOS, MAX_HTML, MAX_SELECTIONS, MAX_SELECTOR, MAX_STRING, MAX_TEXT, MAX_TEXT_RECTS, MAX_TREE_NODES, MAX_VALUE, parseCanvasMessage, type ElementTreeMessage, type FindMessage } from "../renderer/canvasMessage";
import { MAX_PROTOTYPE_MARK } from "./prototype/mark";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import { ancestorPath, canScrollAxis, canvasScriptSource, clipHtml, clipText, contextStep, documentHeight, elementSelector, elementTree, escapeTarget, findMatches, findRectShown, findText, frameBottom, insetBox, frameStep, nextHeight, nodeKind, nodeLabel, stepBase, textBoundary, textDragState, textQuote, toggleSelection, visibleRect, type ChainLink } from "./canvasScript";

describe("nextHeight", () => {
  test("sends the first measurement as is", () => {
    expect(nextHeight(null, 900, 150, 0)).toEqual({ sent: 900, inner: 150, frozen: false, fonts: 0 });
  });

  test("follows a canvas that grows or shrinks without tracking the viewport", () => {
    const first = nextHeight(null, 900, 150, 0);
    expect(nextHeight(first, 1200, 150, 0)).toEqual({ sent: 1200, inner: 150, frozen: false, fonts: 0 });
    expect(nextHeight(first, 900, 900, 0)).toEqual({ sent: 900, inner: 900, frozen: false, fonts: 0 });
    expect(nextHeight(first, 400, 150, 0)).toEqual({ sent: 400, inner: 150, frozen: false, fonts: 0 });
  });

  test("freezes when the document still outgrows the viewport right after our own resize", () => {
    const first = nextHeight(null, 580, 150, 0);
    // The iframe became 580 tall and the document grew with it (min-height: 100vh + padding).
    expect(nextHeight(first, 660, 580, 0)).toEqual({ sent: 580, inner: 150, frozen: true, fonts: 0 });
  });

  test("treats a resize within 1px of the sent height as our own", () => {
    const first = nextHeight(null, 580, 150, 0);
    expect(nextHeight(first, 700, 581, 0).frozen).toBe(true);
    expect(nextHeight(first, 700, 579, 0).frozen).toBe(true);
    expect(nextHeight(first, 700, 582, 0).frozen).toBe(false);
  });

  test("does not freeze when the viewport did not change", () => {
    const first = nextHeight(null, 580, 580, 0);
    expect(nextHeight(first, 900, 580, 0)).toEqual({ sent: 900, inner: 580, frozen: false, fonts: 0 });
  });

  test("does not freeze when the document fits the resized viewport", () => {
    const first = nextHeight(null, 580, 150, 0);
    expect(nextHeight(first, 581, 580, 0).frozen).toBe(false);
    expect(nextHeight(first, 580, 580, 0)).toEqual({ sent: 580, inner: 580, frozen: false, fonts: 0 });
  });

  test("stays frozen for the rest of the document", () => {
    const frozen = nextHeight(nextHeight(null, 580, 150, 0), 660, 580, 0);
    expect(nextHeight(frozen, 300, 580, 0)).toEqual(frozen);
    expect(nextHeight(frozen, 5000, 900, 0)).toEqual(frozen);
  });
});

// `fonts` counts the document's `loadingdone` events. Each round measures the document at the viewport set from the
// previous round (measure → send → resize → measure), as the canvas and renderer do.
describe("nextHeight after web fonts load", () => {
  type Round = { applied: boolean; fonts: number };
  const run = (inner: number, rounds: Round[], measure: (inner: number, applied: boolean) => number) => {
    let state: ReturnType<typeof nextHeight> | null = null;
    const sent: number[] = [];
    for (const round of rounds) {
      state = nextHeight(state, measure(inner, round.applied), inner, round.fonts);
      inner = state.sent;
      sent.push(inner);
    }
    return { sent, frozen: state?.frozen };
  };
  const rounds = (applyAt: number, eventAt: number, count = 7) =>
    Array.from({ length: count }, (_, n) => ({ applied: n >= applyAt, fonts: n >= eventAt ? 1 : 0 }));
  // 7,832 px in the fallback font, 7,932 px once Geist applies.
  const swap = (_inner: number, applied: boolean) => (applied ? 7932 : 7832);

  test("grows from the fallback height to the web font height when the event comes with it", () => {
    for (const start of [150, 0]) {
      expect(run(start, rounds(1, 1), swap)).toEqual({ sent: [7832, 7932, 7932, 7932, 7932, 7932, 7932], frozen: false });
    }
  });

  test("unfreezes a height frozen by a measurement taken before the event", () => {
    for (const start of [150, 0]) {
      // Round 1 measures the web font right after our resize but before `loadingdone`.
      expect(run(start, rounds(1, 2), swap)).toEqual({ sent: [7832, 7832, 7932, 7932, 7932, 7932, 7932], frozen: false });
    }
  });

  test("grows a min-height: 100vh document once per event and freezes it again", () => {
    // min-height: 100vh plus 80 px of padding always outgrows the viewport.
    const chase = (inner: number) => inner + 80;
    const twoEvents = Array.from({ length: 10 }, (_, n) => ({ applied: true, fonts: n >= 6 ? 2 : n >= 3 ? 1 : 0 }));
    expect(run(150, twoEvents, chase)).toEqual({ sent: [230, 230, 230, 310, 310, 310, 390, 390, 390, 390], frozen: true });
    expect(run(0, twoEvents, chase)).toEqual({ sent: [80, 80, 80, 160, 160, 160, 240, 240, 240, 240], frozen: true });
  });

  test("keeps growing while events continue and freezes after the last one", () => {
    const chase = (inner: number) => inner + 80;
    const burst = Array.from({ length: 8 }, (_, n) => ({ applied: true, fonts: Math.min(n, 4) }));
    expect(run(150, burst, chase)).toEqual({ sent: [230, 310, 390, 470, 550, 550, 550, 550], frozen: true });
  });

  test("keeps today's behavior when the fonts loaded before injection", () => {
    for (const start of [150, 0]) {
      expect(run(start, rounds(0, Infinity), swap)).toEqual({ sent: [7932, 7932, 7932, 7932, 7932, 7932, 7932], frozen: false });
    }
    const chase = (inner: number) => inner + 80;
    expect(run(150, rounds(0, Infinity), chase)).toEqual({ sent: [230, 230, 230, 230, 230, 230, 230], frozen: true });
  });

  test("settles absolutely positioned frames at their extent after the font applies", () => {
    // The frames end at 405 px in the fallback font and at 425 px in the web font.
    const absolute = (inner: number, applied: boolean) => {
      const extent = applied ? 425 : 405;
      return documentHeight(0, Math.max(inner, extent), inner, extent);
    };
    for (const start of [150, 0]) {
      expect(run(start, rounds(1, 1), absolute)).toEqual({ sent: [405, 425, 425, 425, 425, 425, 425], frozen: false });
      expect(run(start, rounds(1, 2), absolute)).toEqual({ sent: [405, 405, 425, 425, 425, 425, 425], frozen: false });
    }
  });
});

// Electron 45, 800×150 viewport, 2,000px of content: a plain canvas reports its rect (2016); `html,body{height:100%}`
// and `html{height:100%}` report a 150 rect with scrollHeight 2000 and 2008.
describe("documentHeight", () => {
  test("uses the rect of a canvas that sizes to its content", () => {
    expect(documentHeight(2016, 2016, 150, 0)).toBe(2016);
    expect(documentHeight(80, 150, 150, 0)).toBe(80);
  });

  test("uses scrollHeight when html is as tall as the viewport and the content is taller", () => {
    expect(documentHeight(150, 2000, 150, 0)).toBe(2000);
    expect(documentHeight(150, 2008, 150, 0)).toBe(2008);
    expect(documentHeight(151, 2000, 150, 0)).toBe(2000);
    expect(documentHeight(149, 2000, 150, 0)).toBe(2000);
  });

  test("keeps the rect when it is more than 1px from the viewport", () => {
    expect(documentHeight(152, 2000, 150, 0)).toBe(152);
    expect(documentHeight(148, 2000, 150, 0)).toBe(148);
  });

  test("keeps the viewport height when nothing overflows html (a body scroller)", () => {
    expect(documentHeight(150, 150, 150, 0)).toBe(150);
  });

  test("settles once the iframe is resized to the reported height", () => {
    for (const content of [2000, 2008]) {
      const first = nextHeight(null, documentHeight(150, content, 150, 0), 150, 0);
      expect(first.sent).toBe(content);
      expect(nextHeight(first, documentHeight(content, content, content, 0), content, 0)).toEqual({ sent: content, inner: content, frozen: false, fonts: 0 });
    }
  });

  test("still freezes a 100% canvas whose content keeps outgrowing the viewport", () => {
    // html{height:100%} with body{min-height:100vh} and 8px margins: always 16px taller.
    const first = nextHeight(null, documentHeight(150, 166, 150, 0), 150, 0);
    expect(nextHeight(first, documentHeight(166, 182, 166, 0), 166, 0)).toEqual({ sent: 166, inner: 150, frozen: true, fonts: 0 });
  });
});

// Every frame `position: absolute`: html has no in-flow content (rect 0) and
// scrollHeight is the frames' extent, but never less than the viewport.
describe("documentHeight with only absolutely positioned frames", () => {
  const run = (extent: number, inner: number) => {
    let state: ReturnType<typeof nextHeight> | null = null;
    const sent: number[] = [];
    for (let n = 0; n < 6; n++) {
      state = nextHeight(state, documentHeight(0, Math.max(inner, extent), inner, extent), inner, 0);
      inner = state.sent;
      sent.push(inner);
    }
    return sent;
  };

  test("settles at the frames' extent instead of alternating with 0", () => {
    expect(run(405, 150)).toEqual([405, 405, 405, 405, 405, 405]);
  });

  test("settles from a first layout measured before the iframe had a viewport", () => {
    expect(run(405, 0)).toEqual([405, 405, 405, 405, 405, 405]);
  });

  test("settles at a frame extent below the initial height", () => {
    expect(run(100, 150)).toEqual([100, 100, 100, 100, 100, 100]);
  });

  test("follows the frames when they move up", () => {
    const first = nextHeight(null, documentHeight(0, 405, 405, 405), 405, 0);
    expect(nextHeight(first, documentHeight(0, 405, 405, 300), 405, 0)).toEqual({ sent: 300, inner: 405, frozen: false, fonts: 0 });
  });

  // html{height:100%} with body{height:100%;overflow:auto}: html cannot scroll,
  // so scrollHeight is the viewport while the frames run on below it inside body.
  test("does not count frames below what the document itself scrolls to", () => {
    expect(documentHeight(150, 150, 150, 2000)).toBe(150);
    // A 600px box that scrolls its own frames.
    expect(documentHeight(600, 600, 150, 3000)).toBe(600);
    expect(documentHeight(600, 600, 600, 3000)).toBe(600);
  });

  test("rounds a fractional frame bottom up and keeps a taller flow height", () => {
    expect(documentHeight(0, 405, 150, 404.2)).toBe(405);
    expect(documentHeight(2016, 2016, 150, 900)).toBe(2016);
    expect(documentHeight(150, 2008, 150, 900)).toBe(2008);
  });
});

// A frame's ancestors, nearest first, up to body: position, overflow-y and the
// ancestor's bottom in document coordinates.
describe("frameBottom", () => {
  const clipper = (bottom: number, overflowY = "auto", position = "static", display = "block") => ({ position, overflowY, display, bottom });
  const plain = (position = "static") => ({ position, overflowY: "visible", display: "block", bottom: Infinity });

  test("keeps the bottom of a frame no ancestor clips", () => {
    expect(frameBottom(405, "absolute", [plain()])).toBe(405);
    expect(frameBottom(405, "static", [])).toBe(405);
  });

  test("ends a frame at the bottom of a box that scrolls or clips it", () => {
    expect(frameBottom(3000, "static", [clipper(100), plain()])).toBe(100);
    expect(frameBottom(3000, "static", [plain(), clipper(600, "hidden"), clipper(100, "clip")])).toBe(100);
  });

  test("lets an absolutely positioned frame escape clipping boxes below its containing block", () => {
    expect(frameBottom(405, "absolute", [clipper(0, "hidden"), plain()])).toBe(405);
    expect(frameBottom(405, "absolute", [clipper(100, "hidden", "relative")])).toBe(100);
    expect(frameBottom(405, "absolute", [plain("relative"), clipper(100, "hidden")])).toBe(100);
  });

  test("passes the escape on through an absolutely positioned ancestor", () => {
    expect(frameBottom(500, "static", [plain("absolute"), clipper(100, "hidden")])).toBe(500);
    expect(frameBottom(500, "static", [plain("absolute"), clipper(100, "hidden", "relative")])).toBe(100);
  });

  // Overflow applies to block, flex and grid containers only (CSS Overflow 3 §3);
  // elsewhere the computed value stays as specified and clips nothing.
  test("ignores overflow on boxes it does not apply to", () => {
    for (const display of ["inline", "contents", "table-row", "table-row-group", "table-column", "ruby"]) {
      expect(frameBottom(405, "absolute", [clipper(20, "hidden", "relative", display)])).toBe(405);
      expect(frameBottom(3000, "static", [clipper(20, "hidden", "static", display)])).toBe(3000);
    }
    for (const display of ["block", "inline-block", "flow-root", "flex", "inline-flex", "grid", "list-item", "table-cell"]) {
      expect(frameBottom(3000, "static", [clipper(100, "hidden", "static", display)])).toBe(100);
    }
  });

  test("an inline containing block still lets the boxes above it clip", () => {
    expect(frameBottom(405, "absolute", [clipper(20, "hidden", "relative", "inline"), clipper(100, "hidden")])).toBe(100);
  });

  test("no ancestor clips a fixed frame or anything inside a fixed ancestor", () => {
    expect(frameBottom(500, "fixed", [clipper(100, "hidden", "relative")])).toBe(500);
    expect(frameBottom(500, "static", [plain("fixed"), clipper(100, "hidden", "relative")])).toBe(500);
    expect(frameBottom(500, "static", [clipper(300, "auto", "fixed"), clipper(100, "hidden", "relative")])).toBe(300);
  });
});

// An element's ancestors, nearest first, up to body, in the viewport: position, overflow and display on each axis,
// and the box that clips. The same ancestors clip as for frameBottom.
describe("visibleRect", () => {
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const clipper = (clip: ReturnType<typeof box>, overflow = "hidden", position = "static", display = "block") => ({ position, overflowX: overflow, overflowY: overflow, display, box: clip });
  const plain = (position = "static") => ({ position, overflowX: "visible", overflowY: "visible", display: "block", box: box(0, 0, 0, 0) });
  const strip = box(0, 50, 600, 80);

  test("keeps the box of an element no ancestor clips", () => {
    expect(visibleRect(strip, "static", [])).toEqual(strip);
    expect(visibleRect(strip, "static", [plain(), plain("relative")])).toEqual(strip);
  });

  test("cuts an element to a box that clips or scrolls it, on both axes", () => {
    expect(visibleRect(strip, "static", [clipper(box(50, 60, 100, 40)), plain()])).toEqual(box(50, 60, 100, 40));
    expect(visibleRect(strip, "static", [clipper(box(50, 0, 100, 400), "auto")])).toEqual(box(50, 50, 100, 80));
    expect(visibleRect(strip, "static", [clipper(box(-10, 70, 1000, 20), "clip")])).toEqual(box(0, 70, 600, 20));
  });

  test("cuts only the axes the box clips", () => {
    const xOnly = { position: "static", overflowX: "clip", overflowY: "visible", display: "block", box: box(50, 60, 100, 40) };
    expect(visibleRect(strip, "static", [xOnly])).toEqual(box(50, 50, 100, 80));
    const yOnly = { position: "static", overflowX: "visible", overflowY: "hidden", display: "block", box: box(50, 60, 100, 40) };
    expect(visibleRect(strip, "static", [yOnly])).toEqual(box(0, 60, 600, 40));
  });

  test("intersects every clipping ancestor", () => {
    expect(visibleRect(strip, "static", [clipper(box(50, 0, 300, 400)), plain(), clipper(box(0, 60, 120, 400))])).toEqual(box(50, 60, 70, 70));
  });

  test("an element clipped away entirely keeps no size", () => {
    const gone = visibleRect(box(500, 50, 100, 80), "static", [clipper(box(0, 0, 200, 200))]);
    expect(gone.width).toBe(0);
    expect(gone.height).toBe(80);
    expect(visibleRect(box(0, 500, 100, 80), "static", [clipper(box(0, 0, 200, 200))]).height).toBe(0);
  });

  test("lets an absolutely positioned element escape clipping boxes below its containing block", () => {
    expect(visibleRect(strip, "absolute", [clipper(box(50, 60, 100, 40)), plain()])).toEqual(strip);
    expect(visibleRect(strip, "absolute", [clipper(box(50, 60, 100, 40), "hidden", "relative")])).toEqual(box(50, 60, 100, 40));
    expect(visibleRect(strip, "absolute", [plain("relative"), clipper(box(50, 60, 100, 40))])).toEqual(box(50, 60, 100, 40));
  });

  test("passes the escape on through an absolutely positioned ancestor", () => {
    expect(visibleRect(strip, "static", [plain("absolute"), clipper(box(50, 60, 100, 40))])).toEqual(strip);
    expect(visibleRect(strip, "static", [plain("absolute"), clipper(box(50, 60, 100, 40), "hidden", "relative")])).toEqual(box(50, 60, 100, 40));
  });

  test("ignores overflow on boxes it does not apply to", () => {
    for (const display of ["inline", "contents", "table-row", "table-row-group", "table-column", "ruby"]) {
      expect(visibleRect(strip, "static", [clipper(box(50, 60, 100, 40), "hidden", "static", display)])).toEqual(strip);
    }
    for (const display of ["block", "inline-block", "flow-root", "flex", "inline-flex", "grid", "list-item", "table-cell"]) {
      expect(visibleRect(strip, "static", [clipper(box(50, 60, 100, 40), "hidden", "static", display)])).toEqual(box(50, 60, 100, 40));
    }
  });

  test("no ancestor clips a fixed element, and nothing above a fixed ancestor clips", () => {
    expect(visibleRect(strip, "fixed", [clipper(box(50, 60, 100, 40), "hidden", "relative")])).toEqual(strip);
    expect(visibleRect(strip, "static", [plain("fixed"), clipper(box(50, 60, 100, 40), "hidden", "relative")])).toEqual(strip);
    expect(visibleRect(strip, "static", [clipper(box(0, 60, 300, 400), "auto", "fixed"), clipper(box(50, 60, 100, 40), "hidden", "relative")])).toEqual(box(0, 60, 300, 70));
  });
});

// An absolute 405 px frame in an inline `position: relative; overflow: hidden`
// span: html is one short line tall, the span ends with it.
describe("documentHeight with an absolute frame inside an inline wrapper", () => {
  test("settles at the frame's extent, not the line's", () => {
    let state: ReturnType<typeof nextHeight> | null = null;
    let inner = 150;
    const sent: number[] = [];
    for (let n = 0; n < 6; n++) {
      const bottom = frameBottom(405, "absolute", [{ position: "relative", overflowY: "hidden", display: "inline", bottom: 20 }]);
      state = nextHeight(state, documentHeight(20, Math.max(inner, 405), inner, bottom), inner, 0);
      inner = state.sent;
      sent.push(inner);
    }
    expect(sent).toEqual([405, 405, 405, 405, 405, 405]);
  });
});

// A 3,000 px frame inside an in-flow `overflow: auto` box: html is as tall as
// the box, scrollHeight never below the viewport.
describe("documentHeight with a frame inside a box that scrolls it", () => {
  const run = (box: number, inner: number) => {
    let state: ReturnType<typeof nextHeight> | null = null;
    const sent: number[] = [];
    for (let n = 0; n < 6; n++) {
      const bottom = frameBottom(3000, "static", [{ position: "static", overflowY: "auto", display: "block", bottom: box }]);
      state = nextHeight(state, documentHeight(box, Math.max(inner, box), inner, bottom), inner, 0);
      inner = state.sent;
      sent.push(inner);
    }
    return sent;
  };

  test("settles at a box shorter than the initial height", () => {
    expect(run(100, 150)).toEqual([100, 100, 100, 100, 100, 100]);
  });

  test("shrinks with the box when it shrinks in place", () => {
    expect(run(600, 150)).toEqual([600, 600, 600, 600, 600, 600]);
    expect(run(100, 600)).toEqual([100, 100, 100, 100, 100, 100]);
  });
});

describe("canScrollAxis", () => {
  test("scrolls an overflowing auto, scroll or overlay box in the wheel's direction", () => {
    for (const overflow of ["auto", "scroll", "overlay"]) {
      expect(canScrollAxis(overflow, 0, 100, 300, 10)).toBe(true);
    }
  });

  test("does not scroll a visible or hidden box", () => {
    expect(canScrollAxis("visible", 0, 100, 300, 10)).toBe(false);
    expect(canScrollAxis("hidden", 0, 100, 300, 10)).toBe(false);
    expect(canScrollAxis("clip", 0, 100, 300, 10)).toBe(false);
  });

  test("stops at either end", () => {
    expect(canScrollAxis("auto", 200, 100, 300, 10)).toBe(false);
    expect(canScrollAxis("auto", 199.7, 100, 300, 10)).toBe(false);
    expect(canScrollAxis("auto", 150, 100, 300, 10)).toBe(true);
    expect(canScrollAxis("auto", 0, 100, 300, -10)).toBe(false);
    expect(canScrollAxis("auto", 1, 100, 300, -10)).toBe(true);
  });

  test("ignores an axis without movement or without overflow", () => {
    expect(canScrollAxis("auto", 50, 100, 300, 0)).toBe(false);
    expect(canScrollAxis("auto", 0, 100, 100, 10)).toBe(false);
  });
});

describe("clipText", () => {
  test("keeps short text and cuts long text at the limit", () => {
    expect(clipText("abc", 200)).toBe("abc");
    expect(clipText("a".repeat(201), 200)).toBe("a".repeat(200));
  });

  test("does not leave half of a surrogate pair", () => {
    expect(clipText(`${"a".repeat(199)}😀`, 200)).toBe("a".repeat(199));
  });
});

const link = (tag: string, indexOfType = 1, ids: { doanId?: string; frameId?: string } = {}): ChainLink => ({ tag, indexOfType, ...ids });
const everyUnique = () => true;

describe("elementSelector", () => {
  test("starts at the nearest unique data-doan-id and walks down by type index", () => {
    const chain = [link("span", 2), link("button"), link("form", 1, { doanId: "login" }), link("div", 3), link("body")];
    expect(elementSelector(chain, everyUnique)).toBe('[data-doan-id="login"] > button:nth-of-type(1) > span:nth-of-type(2)');
  });

  test("uses a frame as the anchor and prefers data-doan-id on the same element", () => {
    expect(elementSelector([link("p"), link("section", 1, { frameId: "hero" }), link("body")], everyUnique)).toBe('[data-doan-frame="hero"] > p:nth-of-type(1)');
    expect(elementSelector([link("section", 1, { frameId: "hero", doanId: "s" }), link("body")], everyUnique)).toBe('[data-doan-id="s"]');
  });

  test("is the anchor alone when the element itself carries a unique id", () => {
    expect(elementSelector([link("button", 4, { doanId: "cta" }), link("body")], everyUnique)).toBe('[data-doan-id="cta"]');
  });

  test("starts at body when no ancestor has an id", () => {
    expect(elementSelector([link("li", 3), link("ul", 2), link("body")], everyUnique)).toBe("body > ul:nth-of-type(2) > li:nth-of-type(3)");
  });

  test("skips an id that is not unique in the document", () => {
    const chain = [link("b"), link("p", 1, { doanId: "dup" }), link("div", 2, { frameId: "f" }), link("body")];
    const unique = (attr: string, value: string) => !(attr === "data-doan-id" && value === "dup");
    expect(elementSelector(chain, unique)).toBe('[data-doan-frame="f"] > p:nth-of-type(1) > b:nth-of-type(1)');
    expect(elementSelector(chain, () => false)).toBe("body > div:nth-of-type(2) > p:nth-of-type(1) > b:nth-of-type(1)");
  });

  test("escapes quotes, backslashes and control characters in attribute values", () => {
    expect(elementSelector([link("i", 1, { doanId: 'a"b\\c' }), link("body")], everyUnique)).toBe('[data-doan-id="a\\"b\\\\c"]');
    expect(elementSelector([link("i", 1, { doanId: "a\nb" }), link("body")], everyUnique)).toBe('[data-doan-id="a\\a b"]');
    expect(elementSelector([link("i", 1, { doanId: "" }), link("body")], everyUnique)).toBe('[data-doan-id=""]');
  });

  test("keeps SVG tag case and escapes characters a type selector cannot hold", () => {
    expect(elementSelector([link("linearGradient", 2), link("svg"), link("body")], everyUnique)).toBe("body > svg:nth-of-type(1) > linearGradient:nth-of-type(2)");
    expect(elementSelector([link("foo:bar"), link("body")], everyUnique)).toBe("body > foo\\:bar:nth-of-type(1)");
    expect(elementSelector([link("my-el"), link("body")], everyUnique)).toBe("body > my-el:nth-of-type(1)");
  });
});

describe("ancestorPath", () => {
  test("runs from the nearest frame down to the element, outermost first", () => {
    const chain = [link("span"), link("button", 1, { doanId: "cta" }), link("form"), link("section", 1, { frameId: "hero" }), link("main"), link("body")];
    expect(ancestorPath(chain)).toEqual([
      { label: "hero", depth: 3 },
      { label: "form", depth: 2 },
      { label: "cta", depth: 1, doanId: "cta" },
      { label: "span", depth: 0 },
    ]);
  });

  test("stops right below body when there is no frame", () => {
    expect(ancestorPath([link("a"), link("nav"), link("body")])).toEqual([{ label: "nav", depth: 1 }, { label: "a", depth: 0 }]);
  });

  test("is the frame alone for a frame and labels an id-less frame by its tag", () => {
    expect(ancestorPath([link("div", 1, { frameId: "" }), link("body")])).toEqual([{ label: "div", depth: 0 }]);
  });

  test("keeps the 32 steps nearest the element", () => {
    const chain = [...Array.from({ length: 40 }, () => link("div")), link("body")];
    const path = ancestorPath(chain);
    expect(path).toHaveLength(32);
    expect(path[0]?.depth).toBe(31);
    expect(path.at(-1)?.depth).toBe(0);
  });
});

describe("clipHtml", () => {
  test("keeps html within the limit and cuts longer html by code points", () => {
    expect(clipHtml("<b>x</b>", 2000)).toEqual({ html: "<b>x</b>", truncated: false });
    expect(clipHtml("a".repeat(2000), 2000)).toEqual({ html: "a".repeat(2000), truncated: false });
    expect(clipHtml("a".repeat(2001), 2000)).toEqual({ html: "a".repeat(2000), truncated: true });
  });

  test("counts a surrogate pair as one code point and never splits it", () => {
    expect(clipHtml("😀".repeat(2000), 2000)).toEqual({ html: "😀".repeat(2000), truncated: false });
    expect(clipHtml(`${"a".repeat(1999)}😀😀`, 2000)).toEqual({ html: `${"a".repeat(1999)}😀`, truncated: true });
  });
});

describe("textQuote", () => {
  test("folds whitespace runs to one space and trims the ends", () => {
    expect(textQuote("  Sign\n\t in  now ", 500)).toBe("Sign in now");
    expect(textQuote(" \n ", 500)).toBe("");
  });

  test("cuts at the limit by code points without splitting a pair", () => {
    expect(textQuote("a".repeat(501), 500)).toBe("a".repeat(500));
    expect(textQuote("😀".repeat(501), 500)).toBe("😀".repeat(500));
    expect(textQuote(`${"a".repeat(499)}😀😀`, 500)).toBe(`${"a".repeat(499)}😀`);
  });
});

// A stand-in for the canvas window: just enough DOM for the script to run in a
// fresh VM context, which also proves the source has no outer references.
interface FakeElement {
  nodeType?: number;
  attrs?: Record<string, string>;
  rect?: { left: number; top: number; width: number; height: number };
  style?: { overflowX: string; overflowY: string; position?: string; display?: string; cursor?: string };
  scrollTop?: number;
  scrollLeft?: number;
  clientHeight?: number;
  clientWidth?: number;
  scrollHeight?: number;
  scrollWidth?: number;
  parentElement?: FakeElement | null;
}

type Listener = (event: unknown) => void;
type Trigger = "ResizeObserver" | "MutationObserver" | "resize" | "load";

// A tree element for the selection tests: parent links, type indexes, rects.
interface FakeNode {
  nodeType: 1;
  localName: string;
  namespaceURI: string;
  attrs: Record<string, string>;
  children: FakeNode[];
  parentElement: FakeNode | null;
  rect: { left: number; top: number; width: number; height: number };
  isConnected: boolean;
  textContent: string;
  outerHTML: string;
  isContentEditable: boolean;
  blurred: number;
  childNodes: { nodeType: number; data?: string }[];
  readonly previousElementSibling: FakeNode | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  querySelector(selector: string): FakeNode | null;
  blur(): void;
}

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";

function node(localName: string, attrs: Record<string, string> = {}, children: FakeNode[] = [], extra: Partial<Pick<FakeNode, "rect" | "textContent" | "outerHTML" | "isContentEditable" | "namespaceURI">> = {}): FakeNode {
  const self: FakeNode = {
    nodeType: 1,
    localName,
    namespaceURI: HTML_NS,
    attrs,
    children,
    parentElement: null,
    rect: { left: 1, top: 2, width: 30, height: 40 },
    isConnected: true,
    textContent: "",
    outerHTML: `<${localName}>`,
    isContentEditable: false,
    blurred: 0,
    // Text nodes are a separate stand-in (FakeText); an element of these tests has none of its own unless a test adds them.
    childNodes: [],
    get previousElementSibling() {
      const siblings = self.parentElement?.children ?? [];
      return siblings[siblings.indexOf(self) - 1] ?? null;
    },
    getAttribute: (name) => self.attrs[name] ?? null,
    hasAttribute: (name) => name in self.attrs,
    getBoundingClientRect: () => self.rect,
    // Only the `[attribute]` form the script uses on elements.
    querySelector: (selector) => {
      const attr = /^\[([a-z-]+)\]$/.exec(selector)?.[1];
      if (attr === undefined) throw new SyntaxError(`unsupported selector ${selector}`);
      return descendants(self).find((el) => el.hasAttribute(attr)) ?? null;
    },
    blur() {
      self.blurred += 1;
    },
    ...extra,
  };
  for (const child of children) child.parentElement = self;
  return self;
}

function descendants(root: FakeNode): FakeNode[] {
  return root.children.flatMap((child) => [child, ...descendants(child)]);
}

function fakeCanvas(options: { readyState?: string; stylesheets?: { sheet: object | null; media: string; disabled: boolean }[]; height?: number; scrollHeight?: number; frames?: FakeElement[]; body?: FakeNode } = {}) {
  const posted: unknown[] = [];
  const windowListeners = new Map<string, Listener[]>();
  const documentListeners = new Map<string, Listener[]>();
  const fontListeners = new Map<string, Listener[]>();
  const frames: unknown[] = [];
  const add = (map: Map<string, Listener[]>) => (type: string, listener: Listener, listenerOptions?: unknown) => {
    map.set(type, [...(map.get(type) ?? []), listener]);
    listenerOptionsSeen.push({ type, options: listenerOptions });
  };
  const listenerOptionsSeen: { type: string; options: unknown }[] = [];
  const state = { height: options.height ?? 900, now: 0 };
  const body = options.body ?? node("body");
  const html = Object.assign(node("html", {}, [body]), {
    scrollHeight: options.scrollHeight ?? Math.max(state.height, 150),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: state.height }),
  });
  const animationFrames: (() => void)[] = [];
  const timers: { at: number; callback: () => void }[] = [];
  const resizeCallbacks: (() => void)[] = [];
  const mutationCallbacks: (() => void)[] = [];
  const resizeTargets: unknown[] = [];
  const mutationTargets: { target: unknown; options: unknown }[] = [];
  const assigned: string[] = [];
  const selectors = new Map<string, FakeNode>();
  const parent = { postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) };
  const element = (el: FakeElement) => ({
    ...el,
    parentElement: el.parentElement ?? null,
    getAttribute: (name: string) => el.attrs?.[name] ?? null,
    getBoundingClientRect: () => el.rect ?? { left: 0, top: 0, width: 0, height: 0 },
  });
  for (const frame of options.frames ?? []) frames.push(element(frame));
  const document = {
    readyState: options.readyState ?? "loading",
    addEventListener: add(documentListeners),
    documentElement: html,
    body,
    activeElement: body as FakeNode | null,
    querySelectorAll: (selector: string) => {
      if (selector.startsWith("link[")) return options.stylesheets ?? [];
      if (options.body === undefined) return frames;
      const attr = /^\[([a-z-]+)\]$/.exec(selector)?.[1];
      if (attr === undefined) { const found = selectors.get(selector); return found?.isConnected ? [found] : []; }
      return descendants(html).filter((el) => el.isConnected && el.hasAttribute(attr));
    },
    querySelector: (selector: string) => {
      if (selector === "!bad") throw new SyntaxError("bad selector");
      const found = selectors.get(selector);
      return found?.isConnected ? found : null;
    },
    fonts: { ready: new Promise<void>(() => {}), addEventListener: add(fontListeners) },
  };
  const context: Record<string, unknown> = {
    parent,
    location: { href: "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html", assign: (url: string) => assigned.push(url) },
    innerHeight: 150,
    scrollX: 0,
    scrollY: 40,
    addEventListener: add(windowListeners),
    requestAnimationFrame: (callback: () => void) => animationFrames.push(callback),
    setTimeout: (callback: () => void, delay: number) => timers.push({ at: state.now + delay, callback }),
    performance: { now: () => state.now },
    getComputedStyle: (el: FakeElement) => el.style ?? { overflowX: "visible", overflowY: "visible", position: "static", cursor: "auto" },
    ResizeObserver: class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe(target: unknown) {
        resizeTargets.push(target);
      }
    },
    MutationObserver: class {
      constructor(callback: () => void) {
        mutationCallbacks.push(callback);
      }
      observe(target: unknown, observeOptions: unknown) {
        mutationTargets.push({ target, options: observeOptions });
      }
    },
    document,
  };
  context.window = context;
  runInNewContext(canvasScriptSource(), context);
  const fire = (map: Map<string, Listener[]>, type: string, event: unknown) => {
    for (const listener of map.get(type) ?? []) listener(event);
  };
  return {
    posted,
    state,
    html,
    body,
    parent,
    context,
    document,
    selectors,
    assigned,
    listenerOptionsSeen,
    ready: () => fire(documentListeners, "DOMContentLoaded", {}),
    fireFonts: (type: string) => fire(fontListeners, type, {}),
    fireWindow: (type: string, event: unknown) => fire(windowListeners, type, event),
    windowListeners,
    animationFrames,
    resizeTargets,
    mutationTargets,
    trigger: (kind: Trigger) => {
      if (kind === "ResizeObserver") for (const callback of resizeCallbacks) callback();
      else if (kind === "MutationObserver") for (const callback of mutationCallbacks) callback();
      else fire(windowListeners, kind, {});
    },
    runFrame: () => {
      for (const callback of animationFrames.splice(0)) callback();
    },
    advance: (ms: number) => {
      state.now += ms;
      for (const timer of timers.filter((t) => t.at <= state.now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.callback();
      }
    },
    fromParent: (data: unknown) => fire(windowListeners, "message", { source: parent, data }),
  };
}

function wheelEvent(fields: Record<string, unknown>) {
  const event = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: 10, clientY: 20, prevented: false, ...fields };
  return Object.assign(event, {
    preventDefault() {
      event.prevented = true;
    },
  });
}

describe("canvasScriptSource", () => {
  test("posts nothing before DOMContentLoaded and the first layout synchronously after it", () => {
    const canvas = fakeCanvas({ height: 899.2 });
    expect(canvas.posted).toEqual([]);
    canvas.ready();
    expect(canvas.posted).toEqual([
      {
        message: { type: "layout", document: expect.any(String), href: "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html", height: 900, viewport: 150, frames: [], truncated: false, gotos: [] },
        origin: "*",
      },
    ]);
  });

  // The renderer drops heights measured before its last resize reached the canvas.
  test.each(["loaded", "failed"])("measures the parsed canvas after its linked stylesheet has %s", outcome => {
    const link = { sheet: null as object | null, media: "", disabled: false };
    const canvas = fakeCanvas({ readyState: "interactive", height: 364, stylesheets: [link] });
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "layout")).toHaveLength(0);
    if (outcome === "loaded") {
      link.sheet = {};
      canvas.state.height = 988;
    }
    canvas.document.readyState = "complete";
    canvas.trigger("load");
    expect(ofType(canvas, "layout").at(-1)?.height).toBe(canvas.state.height);
  });

  test("reports the viewport height each layout was measured at", () => {
    const canvas = fakeCanvas();
    canvas.ready();
    canvas.context.innerHeight = 2500;
    canvas.trigger("resize");
    canvas.runFrame();
    expect(canvas.posted.map((post) => (post as { message: { viewport: number } }).message.viewport)).toEqual([150, 2500]);
  });

  test("unfreezes the height once when web fonts finish loading", () => {
    const canvas = fakeCanvas({ height: 7832 });
    canvas.ready();
    // Resized to the fallback height, the document measures in the web font before `loadingdone`.
    canvas.context.innerHeight = 7832;
    canvas.state.height = 7932;
    canvas.html.scrollHeight = 7932;
    canvas.trigger("ResizeObserver");
    canvas.runFrame();
    canvas.trigger("ResizeObserver");
    canvas.runFrame();
    canvas.fireFonts("loadingdone");
    canvas.runFrame();
    // The second frozen layout repeats the one before it exactly, so it is not posted again.
    expect(ofType(canvas, "layout").map((message) => message.height)).toEqual([7832, 7832, 7932]);
  });

  // An iframe outside the visible area gets no animation frames, and after a confirming layout the renderer pulls no
  // more measures.
  test("posts the web font height without an animation frame after a confirming layout", () => {
    const canvas = fakeCanvas({ height: 7832 });
    canvas.ready();
    canvas.context.innerHeight = 7832;
    canvas.fromParent({ type: "measure" });
    canvas.state.height = 7932;
    canvas.html.scrollHeight = 7932;
    canvas.fireFonts("loadingdone");
    expect(ofType(canvas, "layout").map((message) => message.height)).toEqual([7832, 7832, 7932]);
  });

  test("counts a web font load between an early measure and DOMContentLoaded", () => {
    const canvas = fakeCanvas({ height: 7832 });
    // A measure pulled before DOMContentLoaded records the fallback height.
    canvas.fromParent({ type: "measure" });
    canvas.context.innerHeight = 7832;
    canvas.state.height = 7932;
    canvas.html.scrollHeight = 7932;
    canvas.fireFonts("loadingdone");
    expect(ofType(canvas, "layout").map((message) => message.height)).toEqual([7832]);
    canvas.ready();
    canvas.fromParent({ type: "measure" });
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "layout").map((message) => message.height)).toEqual([7832, 7932, 7932, 7932]);
  });

  test("posts nothing for a web font load before DOMContentLoaded", () => {
    const canvas = fakeCanvas({ height: 7932 });
    canvas.fireFonts("loadingdone");
    expect(canvas.posted).toEqual([]);
    canvas.ready();
    expect(ofType(canvas, "layout").map((message) => message.height)).toEqual([7932]);
  });

  test("starts at once when injected after the document is parsed", () => {
    const canvas = fakeCanvas({ readyState: "interactive" });
    expect(canvas.posted).toHaveLength(1);
  });

  test("lists [data-doan-frame] elements in document order with board coordinates", () => {
    const canvas = fakeCanvas({
      frames: [
        { attrs: { "data-doan-frame": "b", "data-doan-title": "Second" }, rect: { left: 5, top: 10, width: 300, height: 200 } },
        { attrs: { "data-doan-frame": "" }, rect: { left: 0, top: -40, width: 0, height: 0 } },
        { attrs: { "data-doan-frame": "b" }, rect: { left: 1, top: 2, width: 3, height: 4 } },
      ],
    });
    canvas.ready();
    expect(canvas.posted[0]).toMatchObject({
      message: {
        frames: [
          { id: "b", title: "Second", x: 5, y: 50, width: 300, height: 200 },
          { id: "", x: 0, y: 0, width: 0, height: 0 },
          { id: "b", x: 1, y: 42, width: 3, height: 4 },
        ],
        truncated: false,
      },
    });
    const second = (canvas.posted[0] as { message: { frames: object[] } }).message.frames[1];
    expect(second).not.toHaveProperty("title");
  });

  test("carries each frame's raw prototype mark, cut at MAX_PROTOTYPE_MARK without truncating the list", () => {
    const canvas = fakeCanvas({
      frames: [
        { attrs: { "data-doan-frame": "a", "data-doan-prototype": "390x844" } },
        { attrs: { "data-doan-frame": "b", "data-doan-prototype": "" } },
        { attrs: { "data-doan-frame": "c" } },
        { attrs: { "data-doan-frame": "d", "data-doan-prototype": "9".repeat(MAX_PROTOTYPE_MARK + 1) } },
      ],
    });
    canvas.ready();
    const message = (canvas.posted[0] as { message: { frames: Record<string, unknown>[]; truncated: boolean } }).message;
    expect(message.frames.map(frame => frame.prototype)).toEqual(["390x844", "", undefined, "9".repeat(MAX_PROTOTYPE_MARK)]);
    expect(message.frames[2]).not.toHaveProperty("prototype");
    expect(message.truncated).toBe(false);
  });

  test("cuts the list at 1,000 frames and strings at 200 characters", () => {
    const many = Array.from({ length: 1001 }, (_, i) => ({ attrs: { "data-doan-frame": `f${i}` } }));
    const canvas = fakeCanvas({ frames: many });
    canvas.ready();
    const message = (canvas.posted[0] as { message: { frames: object[]; truncated: boolean } }).message;
    expect(message.frames).toHaveLength(1000);
    expect(message.truncated).toBe(true);

    const long = fakeCanvas({ frames: [{ attrs: { "data-doan-frame": "x", "data-doan-title": "t".repeat(201) } }] });
    long.ready();
    expect(long.posted[0]).toMatchObject({ message: { frames: [{ id: "x", title: "t".repeat(200) }], truncated: true } });
  });

  test("answers measure from the parent synchronously and ignores other senders", () => {
    const canvas = fakeCanvas();
    canvas.ready();
    canvas.state.height = 1234;
    canvas.fireWindow("message", { source: {}, data: { type: "measure" } });
    expect(canvas.posted).toHaveLength(1);
    canvas.fireWindow("message", { source: canvas.parent, data: { type: "other" } });
    canvas.fireWindow("message", { source: canvas.parent, data: null });
    expect(canvas.posted).toHaveLength(1);
    canvas.fireWindow("message", { source: canvas.parent, data: { type: "measure" } });
    expect(canvas.posted).toHaveLength(2);
    expect(canvas.posted[1]).toMatchObject({ message: { type: "layout", height: 1234 } });
  });

  test("reports scrollHeight for a canvas whose html is as tall as the viewport", () => {
    const canvas = fakeCanvas({ height: 150.4, scrollHeight: 2008 });
    canvas.ready();
    expect(canvas.posted[0]).toMatchObject({ message: { type: "layout", height: 2008 } });
  });

  test("reports the bottom of absolutely positioned frames when html has no height", () => {
    // scrollY is 40 in the fake: the frame ends at 365 + 40 in document coordinates.
    const canvas = fakeCanvas({ height: 0, scrollHeight: 405, frames: [{ attrs: { "data-doan-frame": "a" }, rect: { left: 0, top: 265, width: 300, height: 100 } }] });
    canvas.ready();
    expect(canvas.posted[0]).toMatchObject({ message: { type: "layout", height: 405, viewport: 150 } });
  });

  test("keeps an absolute frame that an inline wrapper's overflow cannot clip", () => {
    // The span is one 20 px line: 20 - 40 + 40 = 20 in document coordinates (scrollY is 40 in the fake).
    const span = { nodeType: 1, style: { overflowX: "hidden", overflowY: "hidden", position: "relative", display: "inline" }, getBoundingClientRect: () => ({ left: 0, top: -40, width: 100, height: 20 }), parentElement: null };
    const canvas = fakeCanvas({ height: 20, scrollHeight: 405, frames: [{ attrs: { "data-doan-frame": "a" }, style: { overflowX: "visible", overflowY: "visible", position: "absolute" }, rect: { left: 0, top: -40, width: 100, height: 405 }, parentElement: span as unknown as FakeElement }] });
    canvas.ready();
    expect(canvas.posted[0]).toMatchObject({ message: { type: "layout", height: 405 } });
  });

  test("does not grow past a short box that scrolls its frame", () => {
    // The box ends at 20 + 40 + 40 = 100 in document coordinates (scrollY is 40 in the fake).
    const box = { nodeType: 1, style: { overflowX: "auto", overflowY: "auto", position: "static" }, getBoundingClientRect: () => ({ left: 0, top: 20, width: 800, height: 40 }), parentElement: null };
    const canvas = fakeCanvas({ height: 100, scrollHeight: 150, frames: [{ attrs: { "data-doan-frame": "a" }, rect: { left: 0, top: -40, width: 800, height: 3000 }, parentElement: box as unknown as FakeElement }] });
    canvas.ready();
    expect(canvas.posted[0]).toMatchObject({ message: { type: "layout", height: 100 } });
  });

  test("counts frames past the listed 1,000 in the height", () => {
    const many = Array.from({ length: 1001 }, (_, i) => ({ attrs: { "data-doan-frame": `f${i}` }, rect: { left: 0, top: i === 1000 ? 4960 : 0, width: 10, height: i === 1000 ? 100 : 10 } }));
    const canvas = fakeCanvas({ height: 0, scrollHeight: 5100, frames: many });
    canvas.ready();
    expect(canvas.posted[0]).toMatchObject({ message: { type: "layout", height: 5100, truncated: true } });
  });

  test("watches html and body for size changes and the whole document for edits", () => {
    const canvas = fakeCanvas();
    canvas.ready();
    expect(canvas.resizeTargets).toEqual([canvas.html, canvas.body]);
    expect(canvas.mutationTargets).toEqual([{ target: canvas.html, options: { subtree: true, childList: true, attributes: true, characterData: true } }]);
  });

  test.each<Trigger>(["ResizeObserver", "MutationObserver", "resize", "load"])("a %s trigger posts one layout on the next animation frame", (kind) => {
    const canvas = fakeCanvas();
    canvas.ready();
    canvas.state.height = 1300;
    canvas.html.scrollHeight = 1300;
    canvas.trigger(kind);
    expect(canvas.animationFrames).toHaveLength(1);
    expect(canvas.posted).toHaveLength(1);
    canvas.runFrame();
    expect(canvas.posted).toHaveLength(2);
    expect(canvas.posted[1]).toMatchObject({ message: { type: "layout", height: 1300 } });
  });

  test("batches several triggers in one frame into one layout, and queues again after it", () => {
    const canvas = fakeCanvas();
    canvas.ready();
    const grow = (height: number) => { canvas.state.height = height; canvas.html.scrollHeight = height; };
    grow(1300);
    for (const kind of ["ResizeObserver", "MutationObserver", "resize", "load", "MutationObserver"] as const) canvas.trigger(kind);
    expect(canvas.animationFrames).toHaveLength(1);
    expect(canvas.posted).toHaveLength(1);
    canvas.runFrame();
    expect(canvas.posted).toHaveLength(2);
    canvas.runFrame();
    expect(canvas.posted).toHaveLength(2);
    grow(1400);
    canvas.trigger("resize");
    expect(canvas.animationFrames).toHaveLength(1);
    canvas.runFrame();
    expect(canvas.posted).toHaveLength(3);
  });

  // A canvas animating with script mutates the DOM every frame; a layout identical to the last one sent tells the
  // renderer nothing. `measure` is still answered, since the renderer asks it for a confirmation.
  test("an animation-frame layout identical to the last one sent is not posted, while measure still answers", () => {
    const canvas = fakeCanvas();
    canvas.ready();
    expect(canvas.posted).toHaveLength(1);
    // Every frame changes something; nothing measured changes and the mutations never go quiet.
    for (let frame = 0; frame < 10; frame++) {
      canvas.trigger("MutationObserver");
      canvas.runFrame();
      canvas.advance(16);
    }
    expect(canvas.posted).toHaveLength(1);
    // Once they go quiet, one layout follows, so Find looks again at what the script changed.
    canvas.advance(LAYOUT_QUIET_MS - 17);
    expect(canvas.posted).toHaveLength(1);
    canvas.advance(1);
    expect(canvas.posted).toHaveLength(2);
    expect(canvas.posted[1]).toEqual(canvas.posted[0]);
    canvas.advance(1000);
    expect(canvas.posted).toHaveLength(2);
    canvas.posted.length = 1;
    canvas.state.height = 1300;
    canvas.html.scrollHeight = 1300;
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    expect(canvas.posted).toHaveLength(2);
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    expect(canvas.posted).toHaveLength(2);
    canvas.fromParent({ type: "measure" });
    expect(canvas.posted).toHaveLength(3);
    expect(canvas.posted[2]).toEqual(canvas.posted[1]);
  });

  test("installs once per document", () => {
    const canvas = fakeCanvas({ readyState: "complete" });
    runInNewContext(canvasScriptSource(), canvas.context);
    expect(canvas.posted).toHaveLength(1);
    expect(canvas.windowListeners.get("wheel")).toHaveLength(1);
  });

  test("forwards a Ctrl or Cmd wheel as zoom even over a scrollable box", () => {
    const canvas = fakeCanvas();
    const box: FakeElement = { nodeType: 1, style: { overflowX: "auto", overflowY: "auto" }, scrollTop: 0, clientHeight: 100, scrollHeight: 300, parentElement: null };
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const event = wheelEvent({ target: box, deltaY: 10, ...modifier });
      canvas.fireWindow("wheel", event);
      expect(event.prevented).toBe(true);
    }
    expect(canvas.posted.map((p) => (p as { message: { ctrl: boolean; meta: boolean } }).message)).toEqual([
      { type: "wheel", dx: 0, dy: 10, ctrl: true, meta: false, deltaMode: 0, x: 10, y: 20 },
      { type: "wheel", dx: 0, dy: 10, ctrl: false, meta: true, deltaMode: 0, x: 10, y: 20 },
    ]);
  });

  test("leaves a plain wheel to an ancestor that can still scroll that way", () => {
    const canvas = fakeCanvas();
    const box: FakeElement = { nodeType: 1, style: { overflowX: "visible", overflowY: "auto" }, scrollTop: 0, clientHeight: 100, scrollHeight: 300, parentElement: null };
    const inner: FakeElement = { nodeType: 1, parentElement: box };
    const event = wheelEvent({ target: inner, deltaY: 10 });
    canvas.fireWindow("wheel", event);
    expect(event.prevented).toBe(false);
    expect(canvas.posted).toEqual([]);
  });

  test("pans with a plain wheel when no ancestor can scroll further", () => {
    const canvas = fakeCanvas();
    const atEnd: FakeElement = { nodeType: 1, style: { overflowX: "auto", overflowY: "auto" }, scrollTop: 200, clientHeight: 100, scrollHeight: 300, parentElement: canvas.body as FakeElement };
    const event = wheelEvent({ target: atEnd, deltaY: 10, deltaX: -3, deltaMode: 1 });
    canvas.fireWindow("wheel", event);
    expect(event.prevented).toBe(true);
    expect(canvas.posted).toEqual([{ message: { type: "wheel", dx: -3, dy: 10, ctrl: false, meta: false, deltaMode: 1, x: 10, y: 20 }, origin: "*" }]);
  });

  // The app anchors the zoom with boardToScreen, which takes iframe viewport points: a document point anchored a
  // ⌘-wheel in a document scrolled 800 px sideways 800 px off the pointer.
  test("posts the wheel's point in viewport px in a document scrolled sideways", () => {
    const canvas = fakeCanvas();
    canvas.context.scrollX = 800;
    canvas.fireWindow("wheel", wheelEvent({ target: canvas.body, deltaY: -100, ctrlKey: true, clientX: 450, clientY: 120 }));
    expect(canvas.posted).toEqual([{ message: { type: "wheel", dx: 0, dy: -100, ctrl: true, meta: false, deltaMode: 0, x: 450, y: 120 }, origin: "*" }]);
  });

  test("does not treat the document's own scrolling as an inner scroller", () => {
    const canvas = fakeCanvas();
    Object.assign(canvas.html, { nodeType: 1, style: { overflowX: "auto", overflowY: "auto" }, scrollTop: 0, clientHeight: 150, scrollHeight: 900, parentElement: null });
    const event = wheelEvent({ target: canvas.html, deltaY: 10 });
    canvas.fireWindow("wheel", event);
    expect(event.prevented).toBe(true);
  });
});

interface FakeEvent {
  code?: string;
  keyCode?: number;
  repeat?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  type?: string;
  target: unknown;
  isTrusted: boolean;
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  key?: string;
  relatedTarget?: unknown;
  shiftKey?: boolean;
  clientX?: number;
  clientY?: number;
  screenX?: number;
  screenY?: number;
  pointerId?: number;
  buttons?: number;
  clipboardData?: unknown;
  prevented: boolean;
  stopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

function input(fields: Partial<Omit<FakeEvent, "prevented" | "stopped" | "preventDefault" | "stopPropagation">> & { target: unknown }): FakeEvent {
  const event: FakeEvent = {
    isTrusted: true,
    button: 0,
    altKey: false,
    ctrlKey: false,
    prevented: false,
    stopped: false,
    preventDefault() {
      event.prevented = true;
    },
    stopPropagation() {
      event.stopped = true;
    },
    ...fields,
  };
  return event;
}

const messages = (canvas: { posted: unknown[] }) => canvas.posted.map((post) => (post as { message: Record<string, unknown> }).message);
// canvasScript's quiet time before a skipped layout is sent after all.
const LAYOUT_QUIET_MS = 50;
const ofType = (canvas: { posted: unknown[] }, type: string) => messages(canvas).filter((message) => message.type === type);
// A select message names its list; the last item is the one the person acts on.
const targetOf = (message: { targets?: unknown } | undefined) => (Array.isArray(message?.targets) ? message.targets : []).at(-1) ?? null;
const HREF = "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html";

// body > main > section[data-doan-frame=hero] > form > button[data-doan-id=cta] > span
function heroCanvas() {
  const span = node("span", {}, [], { textContent: "  Sign\n in ", outerHTML: "<span>Sign in</span>", rect: { left: 10, top: 20, width: 60.5, height: 18 } });
  const button = node("button", { "data-doan-id": "cta" }, [span], { outerHTML: '<button data-doan-id="cta"><span>Sign in</span></button>' });
  const field = node("input");
  const form = node("form", {}, [field, button]);
  const hero = node("section", { "data-doan-frame": "hero", "data-doan-title": "Hero", "data-doan-implements": "app/src/renderer/App.tsx" }, [form]);
  const first = node("section", { "data-doan-frame": "intro" });
  const main = node("main", {}, [first, hero]);
  const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [main]) });
  canvas.posted.length = 0;
  return { canvas, span, button, field, form, hero, first, main };
}

const click = (canvas: ReturnType<typeof fakeCanvas>, target: unknown, fields: Partial<FakeEvent> = {}) => {
  const event = input({ target, ...fields });
  canvas.fireWindow("click", event);
  return event;
};

describe("canvasScript selection input", () => {
  test("a ⌘-click selects the element under it with anchors, path and frame", () => {
    const { canvas, span } = heroCanvas();
    const event = click(canvas, span, { metaKey: true });
    expect(event.prevented).toBe(true);
    expect(event.stopped).toBe(true);
    const expectedTarget = {
      rect: { x: 10, y: 20, width: 60.5, height: 18 },
      tag: "span",
      frame: { id: "hero", title: "Hero", implements: "app/src/renderer/App.tsx" },
      frameIndex: 1,
      element: { selector: '[data-doan-id="cta"] > span:nth-of-type(1)', html: "<span>Sign in</span>", text: "Sign in" },
      // The fake span's text is not a child text node, so its own-text name is its tag.
      name: "span",
      path: [
        { label: "hero", selector: '[data-doan-frame="hero"]' },
        { label: "form", selector: '[data-doan-frame="hero"] > form:nth-of-type(1)' },
        { label: "cta", selector: '[data-doan-id="cta"]', doanId: "cta" },
        { label: "span", selector: '[data-doan-id="cta"] > span:nth-of-type(1)' },
      ],
    };
    expect(ofType(canvas, "select")).toEqual([
      {
        type: "select",
        href: HREF,
        seq: 1,
        viewport: 150,
        targets: [expectedTarget],
      },
    ]);
  });

  test("marks links and controls so the panel can show the ⌥ hint", () => {
    const linkEl = node("a", { href: "b.html" });
    const plainA = node("a");
    const editable = node("div", {}, [], { isContentEditable: true });
    const area = node("textarea");
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [linkEl, plainA, editable, area]) });
    for (const target of [linkEl, plainA, editable, area]) click(canvas, target);
    expect(ofType(canvas, "select").map((m) => (targetOf(m) as { interactive?: string }).interactive)).toEqual(["link", undefined, "control", "control"]);
  });

  test("a click on the frame element itself is a frame selection", () => {
    const { canvas, hero } = heroCanvas();
    click(canvas, hero);
    const target = targetOf(ofType(canvas, "select")[0]) as Record<string, unknown>;
    expect(target).not.toHaveProperty("element");
    expect(target.frame).toEqual({ id: "hero", title: "Hero", implements: "app/src/renderer/App.tsx" });
    expect(target.frameIndex).toBe(1);
    expect(target.path).toEqual([{ label: "hero", selector: '[data-doan-frame="hero"]' }]);
  });

  test("a click on body or html clears with a new seq", () => {
    const { canvas, span } = heroCanvas();
    click(canvas, span);
    click(canvas, canvas.body);
    click(canvas, canvas.html);
    expect(messages(canvas).filter((m) => m.type !== "hover").map((m) => [m.type, m.seq])).toEqual([["select", 1], ["clear", 2], ["clear", 3]]);
    expect(ofType(canvas, "clear")[0]).toEqual({ type: "clear", href: HREF, seq: 2, viewport: 150 });
  });

  test("ignores clicks the canvas made itself, right clicks and Ctrl-clicks", () => {
    const { canvas, span } = heroCanvas();
    for (const fields of [{ isTrusted: false }, { button: 2 }, { ctrlKey: true }]) {
      const event = click(canvas, span, fields);
      expect(event.prevented).toBe(false);
    }
    expect(ofType(canvas, "select")).toEqual([]);
  });

  test("blocks the canvas's own pointer actions on a plain press without selecting yet", () => {
    const { canvas, span } = heroCanvas();
    for (const type of ["pointerdown", "mousedown", "dblclick"]) {
      const event = input({ target: span });
      canvas.fireWindow(type, event);
      expect([type, event.prevented, event.stopped]).toEqual([type, true, true]);
    }
    expect(ofType(canvas, "select")).toEqual([]);
  });

  test("blocks Ctrl and non-primary presses without selecting, but preserves Alt pass-through", () => {
    const { canvas, field } = heroCanvas();
    for (const fields of [{ ctrlKey: true }, { button: 1 }, { button: 2 }]) {
      const event = input({ target: field, ...fields });
      canvas.fireWindow("pointerdown", event);
      expect(event.prevented).toBe(true);
      expect(event.stopped).toBe(true);
      const pass = input({ target: field, ...fields, altKey: true });
      canvas.fireWindow("pointerdown", pass);
      expect(pass.prevented).toBe(false);
      click(canvas, field, fields);
    }
    expect(ofType(canvas, "select")).toEqual([]);
  });

  // The app's document never sees a press inside the canvas frame, yet its open lists close on a press anywhere outside
  // them: every trusted press says so, whatever its button or modifier, and before any click selects.
  test("every trusted press, ⌥, right and Ctrl included, posts a press; the canvas's own presses and later events do not", () => {
    const { canvas, span, field } = heroCanvas();
    for (const fields of [{}, { altKey: true }, { button: 2 }, { ctrlKey: true }, { button: 1 }]) canvas.fireWindow("pointerdown", input({ target: span, ...fields }));
    expect(ofType(canvas, "press")).toEqual(Array(5).fill({ type: "press" }));
    canvas.fireWindow("pointerdown", input({ target: field, isTrusted: false }));
    for (const type of ["mousedown", "click", "dblclick"]) canvas.fireWindow(type, input({ target: span }));
    expect(ofType(canvas, "press")).toHaveLength(5);
  });

  test("a plain press blurs whatever the canvas had focused, so Esc reaches the script", () => {
    const { canvas, span, field } = heroCanvas();
    canvas.document.activeElement = field;
    canvas.fireWindow("pointerdown", input({ target: span }));
    expect(field.blurred).toBe(1);
    canvas.document.activeElement = canvas.body;
    canvas.fireWindow("pointerdown", input({ target: span }));
    expect(canvas.body.blurred).toBe(0);
  });

  test("⌥ passes every press and click through without selecting", () => {
    const { canvas, span, field } = heroCanvas();
    for (const type of ["pointerdown", "mousedown", "click", "dblclick"]) {
      const event = input({ target: type === "click" ? field : span, altKey: true });
      canvas.fireWindow(type, event);
      expect(event.prevented).toBe(false);
      expect(event.stopped).toBe(false);
    }
    expect(ofType(canvas, "select")).toEqual([]);
    expect(canvas.assigned).toEqual([]);
  });

  test("⌥-click on a link navigates by location.assign instead of the download Chromium would start", () => {
    const label = node("b");
    const anchor = node("a", { href: "other.html#x" }, [label]);
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [anchor]) });
    const event = click(canvas, label, { altKey: true });
    expect(event.prevented).toBe(true);
    expect(event.stopped).toBe(false);
    expect(canvas.assigned).toEqual(["other.html#x"]);
  });

  test("forwards Esc outside editable elements only", () => {
    const { canvas, span, field } = heroCanvas();
    const editable = node("div", {}, [], { isContentEditable: true });
    for (const target of [span, canvas.body, field, node("textarea"), node("select"), editable]) {
      canvas.fireWindow("keydown", input({ target, key: "Escape" }));
    }
    canvas.fireWindow("keydown", input({ target: span, key: "Enter" }));
    expect(ofType(canvas, "key")).toEqual([
      { type: "key", href: HREF, seq: 0, viewport: 150, key: "Escape" },
      { type: "key", href: HREF, seq: 0, viewport: 150, key: "Escape" },
    ]);
  });

  // The app takes one Select step per forwarded Esc, so a held Esc's auto-repeats stay in the canvas. A press inside a
  // nested iframe shows only as focus moving into it, and it still drops the text range.
  test("focus moving into a nested iframe drops the text range and posts an empty one", () => {
    const t = textCanvas();
    t.canvas.fireWindow("pointerdown", input({ target: t.one, clientX: 60, clientY: 5, screenX: 1060, screenY: 1005, pointerId: 7 }));
    t.canvas.fireWindow("pointermove", input({ target: t.canvas.html, clientX: 110, clientY: 5, screenX: 1110, screenY: 1005, pointerId: 7, buttons: 1 }));
    t.canvas.fireWindow("pointerup", input({ target: t.canvas.html, clientX: 110, clientY: 5, screenX: 1110, screenY: 1005, pointerId: 7 }));
    expect(t.ranges().at(-1)).toMatchObject({ text: "world" });
    t.canvas.document.activeElement = t.nested;
    t.canvas.fireWindow("blur", {});
    t.canvas.advance(0);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, rects: [] });
    const data = new Map<string, string>();
    const copy = Object.assign(input({ target: null }), { clipboardData: { setData: (type: string, value: string) => data.set(type, value) }, stopImmediatePropagation() {} });
    t.canvas.fireWindow("copy", copy);
    expect(data.size).toBe(0);
  });

  test("does not forward a held Esc's auto-repeats", () => {
    const { canvas, span } = heroCanvas();
    canvas.fireWindow("keydown", input({ target: span, key: "Escape" }));
    canvas.fireWindow("keydown", input({ target: span, key: "Escape", repeat: true }));
    canvas.fireWindow("keydown", input({ target: span, key: "Escape", repeat: true }));
    expect(ofType(canvas, "key")).toEqual([{ type: "key", href: HREF, seq: 0, viewport: 150, key: "Escape" }]);
  });

  test("forwards Space down/up outside editable elements, ignores repeat", () => {
    const { canvas, span, field } = heroCanvas();
    for (const target of [span, canvas.body, field, node("textarea"), node("select"), node("div", {}, [], { isContentEditable: true })]) {
      canvas.fireWindow("keydown", input({ target, code: "Space", key: " " }));
      canvas.fireWindow("keydown", input({ target, code: "Space", key: " ", repeat: true }));
      canvas.fireWindow("keyup", input({ target, code: "Space", key: " " }));
    }
    for (const ignored of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      for (const type of ["keydown", "keyup"]) canvas.fireWindow(type, input({ target: span, code: "Space", ...ignored }));
    }
    expect(ofType(canvas, "key")).toEqual([true, false, true, false, ...Array<boolean>(9).fill(false)].map(down => ({
      type: "key", href: HREF, seq: 0, viewport: 150, key: "Space", down,
    })));
  });

  test("releases Space across editable targets, modifiers and composition without blocking editing", () => {
    const { canvas, span, field } = heroCanvas();
    for (const fields of [{ target: field }, { target: span, metaKey: true }, { target: span, ctrlKey: true }, { target: span, altKey: true }, { target: span, isComposing: true }, { target: span, keyCode: 229 }]) {
      canvas.fireWindow("keydown", input({ target: span, code: "Space" }));
      const event = input({ code: "Space", ...fields });
      canvas.fireWindow("keyup", event);
      expect(ofType(canvas, "key").at(-1)).toMatchObject({ key: "Space", down: false });
      expect(event.prevented).toBe(fields.target !== field);
    }
  });

  test("prevents Space scrolling the canvas", () => {
    const { canvas, span, button, field } = heroCanvas();
    for (const target of [span, canvas.body, button]) {
      for (const fields of [{}, { repeat: true }]) {
        for (const type of ["keydown", "keyup"]) {
          const event = input({ target, code: "Space", ...fields });
          canvas.fireWindow(type, event);
          expect(event.prevented).toBe(true);
        }
      }
    }
    for (const fields of [{ target: field }, { target: span, metaKey: true }, { target: span, ctrlKey: true }, { target: span, altKey: true }, { target: span, isComposing: true }, { target: span, keyCode: 229 }]) {
      const event = input({ code: "Space", ...fields });
      canvas.fireWindow("keydown", event);
      expect(event.prevented).toBe(false);
    }
  });

  test("sends Space up on blur", () => {
    const { canvas, span } = heroCanvas();
    canvas.fireWindow("keydown", input({ target: span, code: "Space" }));
    canvas.fireWindow("blur", {});
    expect(ofType(canvas, "key")).toEqual([true, false].map(down => ({
      type: "key", href: HREF, seq: 0, viewport: 150, key: "Space", down,
    })));
    canvas.fireWindow("blur", {});
    expect(ofType(canvas, "key")).toHaveLength(2);
  });

  // Figma's hold-Z zoom tool and ⌥Z (PRODUCT §5 item 2 'Toolbar'): ⌥ stays allowed, and every Z release is sent.
  test("forwards Z down outside editable elements, also with ⌥, and every Z up", () => {
    const { canvas, span, field } = heroCanvas();
    for (const target of [span, canvas.body, field, node("textarea"), node("select"), node("div", {}, [], { isContentEditable: true })]) {
      canvas.fireWindow("keydown", input({ target, code: "KeyZ", key: "ㅋ" }));
      canvas.fireWindow("keydown", input({ target, code: "KeyZ", key: "ㅋ", repeat: true }));
      canvas.fireWindow("keyup", input({ target, code: "KeyZ", key: "ㅋ" }));
    }
    canvas.fireWindow("keydown", input({ target: span, code: "KeyZ", key: "Ω", altKey: true }));
    for (const ignored of [{ metaKey: true }, { ctrlKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      canvas.fireWindow("keydown", input({ target: span, code: "KeyZ", ...ignored }));
    }
    expect(ofType(canvas, "key")).toEqual([true, false, true, false, ...Array<boolean>(4).fill(false), true].map(down => ({
      type: "key", href: HREF, seq: 0, viewport: 150, key: "Z", down,
    })));
  });

  test("sends Z up on blur", () => {
    const { canvas, span } = heroCanvas();
    canvas.fireWindow("keydown", input({ target: span, code: "KeyZ" }));
    canvas.fireWindow("blur", {});
    canvas.fireWindow("blur", {});
    expect(ofType(canvas, "key")).toEqual([true, false].map(down => ({ type: "key", href: HREF, seq: 0, viewport: 150, key: "Z", down })));
  });

  test("forwards V and H outside editable elements", () => {
    const { canvas, span, field } = heroCanvas();
    for (const { code, key } of [{ code: "KeyV", key: "ㅍ" }, { code: "KeyH", key: "ㅗ" }]) {
      for (const target of [span, canvas.body, field, node("textarea"), node("select"), node("div", {}, [], { isContentEditable: true })]) {
        canvas.fireWindow("keydown", input({ target, code, key }));
        canvas.fireWindow("keyup", input({ target, code, key }));
      }
      for (const ignored of [{ repeat: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) {
        canvas.fireWindow("keydown", input({ target: span, code, key, ...ignored }));
      }
    }
    canvas.fireWindow("keydown", input({ target: span, code: "KeyX", key: "v" }));
    expect(ofType(canvas, "key")).toEqual(["V", "V", "H", "H"].map(key => ({
      type: "key", href: HREF, seq: 0, viewport: 150, key,
    })));
  });

  // A canvas focused by an ⌥-click hands ⇧2 and ⇧Space on to the app as it does V and H; ⇧Space never pans.
  test("forwards ⇧2 and ⇧Space outside editable elements, without a Space down", () => {
    const { canvas, span, field } = heroCanvas();
    for (const { code, key } of [{ code: "Digit2", key: "@" }, { code: "Space", key: " " }]) {
      for (const target of [span, canvas.body, field, node("textarea"), node("select"), node("div", {}, [], { isContentEditable: true })]) {
        canvas.fireWindow("keydown", input({ target, code, key, shiftKey: true }));
      }
      for (const ignored of [{ repeat: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) {
        canvas.fireWindow("keydown", input({ target: span, code, key, shiftKey: true, ...ignored }));
      }
    }
    canvas.fireWindow("keydown", input({ target: span, code: "Digit2", key: "2" }));
    expect(ofType(canvas, "key")).toEqual(["Shift2", "Shift2", "ShiftSpace", "ShiftSpace"].map(key => ({
      type: "key", href: HREF, seq: 0, viewport: 150, key,
    })));
  });

  test("prevents ⇧Space scrolling the canvas", () => {
    const { canvas, span } = heroCanvas();
    const event = input({ target: span, code: "Space", key: " ", shiftKey: true });
    canvas.fireWindow("keydown", event);
    expect(event.prevented).toBe(true);
  });

  test("selects an SVG element itself and keeps its tag case in the selector", () => {
    const stop = node("stop", {}, [], { namespaceURI: SVG_NS });
    const gradient = node("linearGradient", {}, [stop], { namespaceURI: SVG_NS });
    const svg = node("svg", {}, [node("linearGradient", {}, [], { namespaceURI: SVG_NS }), gradient], { namespaceURI: SVG_NS });
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [svg]) });
    click(canvas, stop);
    const target = targetOf(ofType(canvas, "select")[0]) as { tag: string; element: { selector: string } };
    expect(target.tag).toBe("stop");
    expect(target.element.selector).toBe("body > svg:nth-of-type(1) > linearGradient:nth-of-type(2) > stop:nth-of-type(1)");
  });

  test("counts only same-namespace siblings for the type index", () => {
    const htmlA = node("a");
    const svgA = node("a", {}, [], { namespaceURI: SVG_NS });
    const target = node("a");
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [htmlA, svgA, target]) });
    click(canvas, target);
    expect((targetOf(ofType(canvas, "select")[0]) as { element: { selector: string } }).element.selector).toBe("body > a:nth-of-type(2)");
  });

  test("selects a nested iframe when focus moves into it on a plain click", () => {
    const nested = node("iframe");
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [nested]) });
    canvas.document.activeElement = nested;
    canvas.fireWindow("blur", {});
    canvas.advance(0);
    expect((targetOf(ofType(canvas, "select")[0]) as { tag: string }).tag).toBe("iframe");
  });

  test("leaves a nested iframe alone when ⌥ was held on the way in", () => {
    const nested = node("iframe");
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [nested]) });
    canvas.fireWindow("pointermove", input({ target: nested, altKey: true }));
    canvas.document.activeElement = nested;
    canvas.fireWindow("blur", {});
    canvas.advance(0);
    expect(ofType(canvas, "select")).toEqual([]);
  });

  // A nested iframe has no script of ours, so a press in it shows only as focus moving into it: that is the press the
  // app's preset lists close on, sent before the selection or pick it leads to, with or without ⌥.
  test("focus moving into a nested iframe posts a press before its selection, ⌥ included", () => {
    const types = (canvas: { posted: unknown[] }) => messages(canvas).map(message => message.type).filter(type => type === "press" || type === "select" || type === "picked");
    const nested = node("iframe");
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [nested]) });
    canvas.document.activeElement = nested;
    canvas.fireWindow("blur", {});
    canvas.advance(0);
    expect(types(canvas)).toEqual(["press", "select"]);
    const inner = node("iframe");
    const alt = fakeCanvas({ readyState: "interactive", body: node("body", {}, [inner]) });
    alt.fireWindow("pointermove", input({ target: inner, altKey: true }));
    alt.document.activeElement = inner;
    alt.fireWindow("blur", {});
    alt.advance(0);
    expect(types(alt)).toEqual(["press"]);
    // Focus leaving for anything else is not a press.
    const away = fakeCanvas({ readyState: "interactive", body: node("body", {}, [node("p")]) });
    away.fireWindow("blur", {});
    away.advance(0);
    expect(types(away)).toEqual([]);
  });

  test("carries the frame id but no index for a frame past the 1,000 listed", () => {
    const inner = node("p");
    const frames = Array.from({ length: 1001 }, (_, i) => node("div", { "data-doan-frame": `f${i}` }, i === 1000 ? [inner] : []));
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, frames) });
    click(canvas, inner);
    const target = targetOf(ofType(canvas, "select")[0]) as Record<string, unknown>;
    expect(target.frame).toEqual({ id: "f1000" });
    expect(target).not.toHaveProperty("frameIndex");
  });

  test("anchors inside duplicate or empty frame ids by position", () => {
    const inDup = node("p");
    const inEmpty = node("p");
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [node("div", { "data-doan-frame": "d" }), node("div", { "data-doan-frame": "d" }, [inDup]), node("div", { "data-doan-frame": "" }, [inEmpty])]) });
    click(canvas, inDup, { metaKey: true });
    click(canvas, inEmpty, { metaKey: true });
    const targets = ofType(canvas, "select").map((m) => targetOf(m) as { frame: unknown; frameIndex: number; element: { selector: string } });
    expect(targets[0]).toMatchObject({ frame: { id: "d" }, frameIndex: 1, element: { selector: "body > div:nth-of-type(2) > p:nth-of-type(1)" } });
    expect(targets[1]).toMatchObject({ frame: { id: "" }, frameIndex: 2, element: { selector: '[data-doan-frame=""] > p:nth-of-type(1)' } });
  });

  test("clips frame strings and html, folds text, and leaves out an over-long doanId", () => {
    const el = node("p", { "data-doan-id": "x".repeat(201) }, [], { outerHTML: "h".repeat(2001), textContent: "t".repeat(501) });
    const frame = node("div", { "data-doan-frame": "f".repeat(201), "data-doan-title": "T".repeat(201), "data-doan-implements": "i".repeat(501) }, [el]);
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [frame]) });
    click(canvas, el, { metaKey: true });
    const target = targetOf(ofType(canvas, "select")[0]) as { frame: unknown; element: Record<string, unknown> };
    expect(target.frame).toEqual({ id: "f".repeat(200), title: "T".repeat(200), implements: "i".repeat(500) });
    expect(target.element).toEqual({ selector: "body > div:nth-of-type(1) > p:nth-of-type(1)", html: "h".repeat(2000), truncated: true, text: "t".repeat(500) });
  });

  test("selects the nearest ancestor whose selector fits in 1,000 characters", () => {
    let deepest = node("i");
    const levels = [deepest];
    for (let i = 0; i < 80; i++) {
      deepest = node("div", {}, [deepest]);
      levels.push(deepest);
    }
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [deepest]) });
    click(canvas, levels[0]);
    const target = targetOf(ofType(canvas, "select")[0]) as { tag: string; element: { selector: string } };
    expect(target.tag).toBe("div");
    expect(target.element.selector.length).toBeLessThanOrEqual(1000);
    expect(target.element.selector.length).toBeGreaterThan(1000 - "div:nth-of-type(1) > ".length);
  });
});

describe("canvasScript hover", () => {
  const move = (canvas: ReturnType<typeof fakeCanvas>, target: unknown, fields: Partial<FakeEvent> = {}) => canvas.fireWindow("pointermove", input({ target, ...fields }));

  test("posts the hovered element's rect once per animation frame", () => {
    const { canvas, span, button } = heroCanvas();
    move(canvas, button, { metaKey: true });
    move(canvas, span, { metaKey: true });
    expect(ofType(canvas, "hover")).toEqual([]);
    canvas.runFrame();
    expect(ofType(canvas, "hover")).toEqual([{ type: "hover", href: HREF, seq: 0, viewport: 150, rect: { x: 10, y: 20, width: 60.5, height: 18 } }]);
    move(canvas, span, { metaKey: true });
    canvas.runFrame();
    expect(ofType(canvas, "hover")).toHaveLength(1);
  });

  // The app never sees pointer moves inside the canvas frame and hover is sent only when its rect changes, so trusted
  // moves also post activity, at most once a second and without an animation frame (an off-screen frame gets none).
  test("trusted moves post activity at most once a second, over the same element too", () => {
    const { canvas, span } = heroCanvas();
    canvas.state.now = 10_000;
    move(canvas, span);
    expect(ofType(canvas, "activity")).toEqual([{ type: "activity" }]);
    canvas.state.now += 500; move(canvas, span);
    expect(ofType(canvas, "activity")).toHaveLength(1);
    canvas.state.now += 500; move(canvas, span);
    expect(ofType(canvas, "activity")).toHaveLength(2);
    canvas.state.now += 2000; move(canvas, span, { isTrusted: false });
    expect(ofType(canvas, "activity")).toHaveLength(2);
  });

  test("resends the same element after the app reports a canvas leave", () => {
    const { canvas, span } = heroCanvas();
    move(canvas, span, { metaKey: true });
    canvas.runFrame();
    canvas.fromParent({ type: "hover-leave", seq: 1 });
    move(canvas, span, { metaKey: true });
    canvas.runFrame();
    expect(ofType(canvas, "hover")).toHaveLength(2);
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 1, rect: { x: 10, y: 20, width: 60.5, height: 18 } });
  });

  // The app measures from the selection to the hover target while ⌥ is held, so ⌥ keeps the target's rect coming.
  test("reports Alt release in the canvas at the app's modifier sequence without losing selection", () => {
    const { canvas, span, button } = heroCanvas();
    click(canvas, button);
    move(canvas, span);
    canvas.runFrame();
    canvas.fromParent({ type: "hover-alt", alt: true, seq: 2 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 2, rect: { x: 10, y: 20, width: 60.5, height: 18 } });
    canvas.fireWindow("keyup", input({ target: canvas.body, key: "Alt" }));
    expect(ofType(canvas, "key").at(-1)).toMatchObject({ key: "Alt", alt: false, seq: 2 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 2, rect: { x: 10, y: 20, width: 60.5, height: 18 } });
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "layout").at(-1)).toMatchObject({ seq: 1, selectedRects: [{ x: 1, y: 2, width: 30, height: 40 }] });
  });

  test("hides when the pointer leaves, the wheel turns or over body, and not while ⌥ is held", () => {
    const { canvas, span } = heroCanvas();
    const rects = () => ofType(canvas, "hover").map((m) => m.rect === null ? null : "rect");
    move(canvas, span);
    canvas.runFrame();
    canvas.fireWindow("pointerout", input({ target: span, relatedTarget: null }));
    move(canvas, span);
    canvas.runFrame();
    move(canvas, span, { altKey: true });
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)?.rect).not.toBeNull();
    move(canvas, span);
    canvas.runFrame();
    canvas.fireWindow("wheel", Object.assign(wheelEvent({ target: span, deltaY: 5 }), { target: span }));
    move(canvas, span);
    canvas.runFrame();
    move(canvas, canvas.body);
    canvas.runFrame();
    expect(rects()).toEqual(["rect", null, "rect", null, "rect", null]);
  });

  test("an Alt keydown reports ⌥ and keeps the hover's rect", () => {
    const { canvas, span } = heroCanvas();
    move(canvas, span);
    canvas.runFrame();
    canvas.fireWindow("keydown", input({ target: canvas.body, key: "Alt", altKey: true }));
    expect(ofType(canvas, "key").at(-1)).toMatchObject({ key: "Alt", alt: true, seq: 0 });
    expect(ofType(canvas, "hover").at(-1)?.rect).toEqual({ x: 1, y: 2, width: 30, height: 40 });
  });

  // While ⌥ is held the app measures to the hover target, a rect on the board that the board's move carries along.
  test("a wheel turned while ⌥ is held keeps the hover's rect", () => {
    const { canvas, span } = heroCanvas();
    move(canvas, span, { altKey: true });
    canvas.runFrame();
    const before = ofType(canvas, "hover").length;
    canvas.fireWindow("wheel", Object.assign(wheelEvent({ target: span, deltaY: 5, altKey: true }), { target: span }));
    expect(ofType(canvas, "hover")).toHaveLength(before);
    expect(ofType(canvas, "hover").at(-1)?.rect).not.toBeNull();
    expect(ofType(canvas, "wheel")).toHaveLength(1);
  });

  // ⌥ released while focus was elsewhere (an ⌥-click moved focus in here, then ⌘Tab) never comes back as a keyup.
  test("the canvas losing focus releases ⌥ at the app's modifier sequence", () => {
    const { canvas, span } = heroCanvas();
    move(canvas, span);
    canvas.runFrame();
    canvas.fromParent({ type: "hover-alt", alt: true, seq: 3 });
    canvas.fireWindow("keydown", input({ target: canvas.body, key: "Alt", altKey: true }));
    canvas.fireWindow("blur", input({ target: canvas.body }));
    expect(ofType(canvas, "key").at(-1)).toMatchObject({ key: "Alt", alt: false, seq: 3 });
    expect(ofType(canvas, "select")).toEqual([]);
  });

  test("shows nothing over the selected element without advancing the hover channel", () => {
    const { canvas, span, button } = heroCanvas();
    move(canvas, span, { metaKey: true });
    canvas.runFrame();
    click(canvas, span, { metaKey: true });
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 1 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 0, rect: null });
    move(canvas, button, { metaKey: true });
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 0, rect: { x: 1, y: 2, width: 30, height: 40 } });
  });

  test("ignores moves the canvas dispatched itself", () => {
    const { canvas, span } = heroCanvas();
    move(canvas, span, { isTrusted: false });
    canvas.runFrame();
    expect(ofType(canvas, "hover")).toEqual([]);
  });
});

// After a reload, a modal or a problem's overlay the pointer may rest over the canvas without moving, and the canvas
// sends a hover only on a move; the app then names the resting point and the canvas finds what is under it.
describe("canvasScript hover-at", () => {
  const at = (canvas: ReturnType<typeof fakeCanvas>, el: unknown) => { (canvas.document as Record<string, unknown>).elementFromPoint = () => el; };
  const move = (canvas: ReturnType<typeof fakeCanvas>, target: unknown) => canvas.fireWindow("pointermove", input({ target }));

  test("finds the next click's target under the named point and posts it at that hover seq", () => {
    const { canvas, span } = heroCanvas();
    const points: number[][] = [];
    (canvas.document as Record<string, unknown>).elementFromPoint = (x: number, y: number) => { points.push([x, y]); return span; };
    canvas.fromParent({ type: "hover-at", x: 15, y: 25.5, seq: 1 });
    expect(points).toEqual([[15, 25.5]]);
    // The next click there selects the hero frame itself, so the hover names it.
    expect(ofType(canvas, "hover")).toEqual([{ type: "hover", href: HREF, seq: 1, viewport: 150, rect: { x: 1, y: 2, width: 30, height: 40 }, frame: { index: 1, id: "hero" } }]);
  });

  test("sends the same rect again after a leave, and nothing under the point is no target", () => {
    const { canvas, span } = heroCanvas();
    at(canvas, span);
    move(canvas, span); canvas.runFrame();
    canvas.fromParent({ type: "hover-leave", seq: 1 });
    canvas.fromParent({ type: "hover-at", x: 15, y: 25, seq: 2 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 2, rect: { x: 1, y: 2, width: 30, height: 40 } });
    at(canvas, null);
    canvas.fromParent({ type: "hover-at", x: 9999, y: 9999, seq: 3 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 3, rect: null });
  });

  test("rides the hover channel only: stale or malformed commands do nothing and the selection seq stays", () => {
    const { canvas, span, button } = heroCanvas();
    at(canvas, span);
    canvas.fromParent({ type: "hover-at", x: "1", y: 2, seq: 5 });
    canvas.fromParent({ type: "hover-at", x: Number.NaN, y: 2, seq: 5 });
    expect(ofType(canvas, "hover")).toEqual([]);
    canvas.fromParent({ type: "hover-at", x: 1, y: 2, seq: 5 });
    canvas.fromParent({ type: "hover-at", x: 1, y: 2, seq: 4 });
    expect(ofType(canvas, "hover").map(m => m.seq)).toEqual([5]);
    click(canvas, button, { metaKey: true });
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 1 });
  });
});

// A frame label asks for its frame's visible box; a hover on a frame itself names it, so the app lights that label alone.
describe("canvasScript frame hover", () => {
  const move = (canvas: ReturnType<typeof fakeCanvas>, target: unknown) => canvas.fireWindow("pointermove", input({ target }));

  test("a hover whose target is a frame itself names its place and id; a ⌘ hover on a node inside it does not", () => {
    const { canvas, hero, span } = heroCanvas();
    move(canvas, hero); canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ rect: { x: 1, y: 2, width: 30, height: 40 }, frame: { index: 1, id: "hero" } });
    // Inside the frame the next click still selects the frame.
    move(canvas, span); canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ frame: { index: 1, id: "hero" } });
    canvas.fireWindow("pointermove", input({ target: span, metaKey: true })); canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).not.toHaveProperty("frame");
  });

  test("hover-frame posts the frame's visible box at that hover seq, named; a wrong id or place posts nothing", () => {
    const { canvas } = heroCanvas();
    canvas.fromParent({ type: "hover-frame", index: 1, id: "hero", seq: 1 });
    expect(ofType(canvas, "hover")).toEqual([{ type: "hover", href: HREF, seq: 1, viewport: 150, rect: { x: 1, y: 2, width: 30, height: 40 }, frame: { index: 1, id: "hero" } }]);
    canvas.fromParent({ type: "hover-frame", index: 1, id: "intro", seq: 2 });
    canvas.fromParent({ type: "hover-frame", index: 7, id: "hero", seq: 3 });
    canvas.fromParent({ type: "hover-frame", index: "1", id: "hero", seq: 4 });
    expect(ofType(canvas, "hover")).toHaveLength(1);
  });

  test("hover-frame on a nested frame's label posts that frame, not the frame a click would enter first", () => {
    const { canvas, button } = nestedCanvas();
    canvas.fromParent({ type: "hover-frame", index: 1, id: "b", seq: 1 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 1, rect: { x: 20, y: 20, width: 100, height: 60 }, frame: { index: 1, id: "b" } });
    // The pointer back on the canvas hovers what the next click selects again.
    canvas.fireWindow("pointermove", input({ target: button }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ frame: { index: 0, id: "a" } });
  });

  test("hover-frame on the selected frame posts no box, as a hover there would", () => {
    const { canvas } = heroCanvas();
    canvas.fromParent({ type: "select-anchor", seq: 1, frame: "hero" });
    canvas.fromParent({ type: "hover-frame", index: 1, id: "hero", seq: 2 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 2, rect: null, frame: { index: 1, id: "hero" } });
  });
});

describe("canvasScript independent command channels", () => {
  test("hover commands cannot supersede selection commands, and stale commands stay rejected in each channel", () => {
    const { canvas, span, button } = heroCanvas();
    canvas.fromParent({ type: "hover-alt", alt: true, seq: 10 });
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "cta" });
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 1, targets: [{ tag: "button" }] });
    canvas.fromParent({ type: "hover-alt", alt: false, seq: 9 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 10, rect: null });
    canvas.fireWindow("pointermove", input({ target: span, altKey: true }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 10, rect: { x: 10, y: 20, width: 60.5, height: 18 } });
    canvas.fromParent({ type: "clear", seq: 2 });
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "cta" });
    expect(ofType(canvas, "select")).toHaveLength(1);
    canvas.fromParent({ type: "hover-alt", alt: false, seq: 11 });
    click(canvas, button, { metaKey: true });
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 3, targets: [{ tag: "button" }] });
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "layout").at(-1)).toMatchObject({ seq: 3 });
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ seq: 11 });
  });
});

describe("canvasScript selected rect in layout", () => {
  test("adds seq and the selected rect to each layout while something is selected", () => {
    const { canvas, span } = heroCanvas();
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "layout")[0]).not.toHaveProperty("selectedRects");
    expect(ofType(canvas, "layout")[0]).not.toHaveProperty("seq");
    click(canvas, span, { metaKey: true });
    span.rect = { left: 10, top: -30, width: 60.5, height: 18 };
    canvas.trigger("resize");
    canvas.runFrame();
    expect(ofType(canvas, "layout")[1]).toMatchObject({ seq: 1, selectedRects: [{ x: 10, y: -30, width: 60.5, height: 18 }] });
  });

  // An inner scroller moves what Find highlights without changing the layout itself.
  test("sends a layout after any scroll in the canvas, caught in the capture phase, once the scrolling goes quiet", () => {
    const { canvas } = heroCanvas();
    expect(canvas.listenerOptionsSeen.find((seen) => seen.type === "scroll")?.options).toMatchObject({ capture: true });
    canvas.fireWindow("scroll", {});
    canvas.runFrame();
    canvas.advance(LAYOUT_QUIET_MS);
    expect(ofType(canvas, "layout")).toHaveLength(1);
  });

  // An inner scroller moves the selected element without resizing anything.
  test("sends the selected rect after a scroll moves it", () => {
    const { canvas, span } = heroCanvas();
    expect(canvas.listenerOptionsSeen.find((seen) => seen.type === "scroll")?.options).toMatchObject({ capture: true });
    click(canvas, span, { metaKey: true });
    span.rect = { left: 10, top: -30, width: 60.5, height: 18 };
    canvas.fireWindow("scroll", {});
    canvas.runFrame();
    expect(ofType(canvas, "layout")).toHaveLength(1);
    expect(ofType(canvas, "layout")[0]).toMatchObject({ selectedRects: [{ x: 10, y: -30, width: 60.5, height: 18 }] });
  });

  test("finds a replaced element again by the same anchor", () => {
    const { canvas, button, form } = heroCanvas();
    click(canvas, button, { metaKey: true });
    button.isConnected = false;
    const again = node("button", { "data-doan-id": "cta" }, [], { rect: { left: 5, top: 6, width: 7, height: 8 } });
    form.children.splice(form.children.indexOf(button), 1, again);
    again.parentElement = form;
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    expect(ofType(canvas, "layout").at(-1)).toMatchObject({ seq: 1, selectedRects: [{ x: 5, y: 6, width: 7, height: 8 }] });
  });

  test("reports an empty list once when the element is gone, then stops sending selectedRects", () => {
    const { canvas, span } = heroCanvas();
    click(canvas, span, { metaKey: true });
    span.isConnected = false;
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    const layouts = ofType(canvas, "layout");
    expect(layouts[0]).toMatchObject({ seq: 1, selectedRects: [] });
    expect(layouts[1]).not.toHaveProperty("selectedRects");
  });
});

describe("canvasScript messages from the renderer", () => {
  test("refuses an app-control selection for another document or after its deadline before changing selection", () => {
    const { canvas } = heroCanvas(); canvas.fromParent({ type: "measure" });
    const doc = (ofType(canvas, "layout").at(-1) as { document: string }).document;
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "cta", controlDocument: "old", controlExpires: Date.now() + 10000 });
    canvas.fromParent({ type: "select-anchor", seq: 2, doanId: "cta", controlDocument: doc, controlExpires: 0 });
    expect(ofType(canvas, "select")).toEqual([]);
    canvas.fromParent({ type: "select-anchor", seq: 3, doanId: "cta", controlDocument: doc, controlExpires: Date.now() + 10000 });
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 3, answer: "select-anchor" });
  });
  test("select-anchor finds a unique data-doan-id first and adopts the renderer's seq", () => {
    const { canvas } = heroCanvas();
    canvas.fromParent({ type: "select-anchor", seq: 4, doanId: "cta", selector: "!bad" });
    expect(ofType(canvas, "select")[0]).toMatchObject({ seq: 4, targets: [{ tag: "button", element: { doanId: "cta", selector: '[data-doan-id="cta"]' } }] });
  });

  test("select-anchor falls back to the selector when the id is repeated, and survives a bad selector", () => {
    const first = node("p", { "data-doan-id": "dup" });
    const second = node("p", { "data-doan-id": "dup" });
    const canvas = fakeCanvas({ readyState: "complete", body: node("body", {}, [first, second]) });
    canvas.selectors.set("body > p:nth-of-type(2)", second);
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "dup", selector: "body > p:nth-of-type(2)" });
    expect(ofType(canvas, "select")[0]).toMatchObject({ seq: 1, targets: [{ element: { doanId: "dup", selector: "body > p:nth-of-type(2)" } }] });
    canvas.advance(1000);
    canvas.fromParent({ type: "select-anchor", seq: 2, selector: "!bad" });
    expect(ofType(canvas, "select")[1]).toEqual({ type: "select", href: HREF, seq: 2, viewport: 150, targets: [], answer: "select-anchor" });
  });

  test("select-anchor with only a frame id selects that frame", () => {
    const { canvas } = heroCanvas();
    canvas.fromParent({ type: "select-anchor", seq: 1, frame: "hero" });
    const target = targetOf(ofType(canvas, "select")[0]) as Record<string, unknown>;
    expect(target.frame).toMatchObject({ id: "hero" });
    expect(target).not.toHaveProperty("element");
  });

  test("ignores a command whose seq is not newer than the script's, so a click wins over a late answer", () => {
    const { canvas, span } = heroCanvas();
    click(canvas, span, { metaKey: true });
    canvas.fromParent({ type: "select-anchor", seq: 1, frame: "intro" });
    canvas.fromParent({ type: "clear", seq: 1 });
    canvas.fromParent({ type: "select-anchor", seq: 2, frame: "intro", extra: "ignored" });
    expect(ofType(canvas, "select").map((m) => [m.seq, (targetOf(m) as { tag: string }).tag])).toEqual([[1, "span"], [2, "section"]]);
  });

  test("marks only the answer to a select-anchor, never a click that took its seq first", () => {
    const now = node("p", { "data-doan-id": "now" });
    const later = node("p", { "data-doan-id": "late" });
    const body = node("body", {}, [now]);
    const canvas = fakeCanvas({ readyState: "loading", body });
    canvas.ready();
    click(canvas, now);
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "now" });
    canvas.fromParent({ type: "select-anchor", seq: 2, doanId: "now" });
    canvas.fromParent({ type: "select-anchor", seq: 3, doanId: "late" });
    body.children.push(later);
    later.parentElement = body;
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    canvas.fromParent({ type: "select-anchor", seq: 4, doanId: "never" });
    canvas.advance(1000);
    canvas.document.readyState = "complete";
    canvas.trigger("load");
    click(canvas, now);
    expect(ofType(canvas, "select").map((m) => [m.seq, m.answer])).toEqual([[1, undefined], [2, "select-anchor"], [3, "select-anchor"], [4, "select-anchor"], [5, undefined]]);
    expect(ofType(canvas, "select")[3]).toMatchObject({ targets: [] });
  });

  test("ignores messages from anything but the parent and malformed commands", () => {
    const { canvas } = heroCanvas();
    canvas.fireWindow("message", { source: {}, data: { type: "select-anchor", seq: 1, frame: "hero" } });
    for (const data of [{ type: "select-anchor", seq: "2", frame: "hero" }, { type: "select-anchor", seq: 3, frame: 5 }, { type: "pick-frame", seq: 4, index: "1", id: "hero" }]) canvas.fromParent(data);
    expect(ofType(canvas, "select")).toEqual([]);
  });

  test("keeps looking for a missing anchor until 1 s after the first layout and the load, then answers null", () => {
    const later = node("p", { "data-doan-id": "late" });
    const body = node("body");
    const canvas = fakeCanvas({ readyState: "loading", body });
    canvas.ready();
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "late", selector: "#late" });
    canvas.fromParent({ type: "hover-alt", alt: true, seq: 1 });
    canvas.fromParent({ type: "hover-leave", seq: 2 });
    canvas.fromParent({ type: "hover-alt", alt: false, seq: 3 });
    expect(ofType(canvas, "select")).toEqual([]);
    body.children.push(later);
    later.parentElement = body;
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    expect(ofType(canvas, "select")).toHaveLength(1);
    expect(ofType(canvas, "select")[0]).toMatchObject({ seq: 1, targets: [{ element: { doanId: "late" } }] });

    canvas.fromParent({ type: "select-anchor", seq: 2, doanId: "never" });
    canvas.advance(1000);
    expect(ofType(canvas, "select")).toHaveLength(1);
    canvas.document.readyState = "complete";
    canvas.trigger("load");
    expect(ofType(canvas, "select")[1]).toEqual({ type: "select", href: HREF, seq: 2, viewport: 150, targets: [], answer: "select-anchor" });
  });

  test("pick-frame selects the frame at that index only when its id matches", () => {
    const { canvas, hero } = heroCanvas();
    canvas.fromParent({ type: "pick-frame", seq: 1, index: 1, id: "intro" });
    canvas.fromParent({ type: "pick-frame", seq: 2, index: 7, id: "hero" });
    expect(ofType(canvas, "select")).toEqual([]);
    // Each command still ends: nothing was selected, and nothing is.
    expect(ofType(canvas, "clear")).toEqual([{ type: "clear", href: HREF, seq: 1, viewport: 150, answer: "kept" }, { type: "clear", href: HREF, seq: 2, viewport: 150, answer: "kept" }]);
    canvas.fireWindow("pointermove", input({ target: hero }));
    canvas.runFrame();
    expect(ofType(canvas, "hover")[0]).toMatchObject({ seq: 0 });
    canvas.fromParent({ type: "pick-frame", seq: 3, index: 1, id: "hero" });
    expect(ofType(canvas, "select")[0]).toMatchObject({ seq: 3, targets: [{ frame: { id: "hero" }, frameIndex: 1 }] });
  });

  // A frame gone before the command arrived: the command ends with the selection kept, so the renderer's seq for it is
  // answered and later requests at it are not stale.
  test("pick-frame for a frame no longer there answers with the selection kept", () => {
    const { canvas, span } = heroCanvas();
    click(canvas, span, { metaKey: true });
    canvas.fromParent({ type: "pick-frame", seq: 5, index: 0, id: "gone" });
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 5, answer: "kept", targets: [{ tag: "span", frame: { id: "hero" } }] });
  });

  test("clear from the renderer drops the selection from later layouts", () => {
    const { canvas, span } = heroCanvas();
    click(canvas, span);
    canvas.fromParent({ type: "clear", seq: 2 });
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "layout").at(-1)).not.toHaveProperty("selectedRects");
    expect(ofType(canvas, "select")).toHaveLength(1);
  });
});


describe("chip anchors", () => {
  test("returns shared node tokens, exact candidates and separate sequence state", () => {
    const child = node("span", { "data-doan-id": "child" });
    const frame = node("section", { "data-doan-frame": "hero", "data-doan-id": "hero" }, [child]);
    const canvas = fakeCanvas({ body: node("body", {}, [frame]), readyState: "complete" });
    canvas.context.innerWidth = 600;
    canvas.selectors.set(".hero", frame);
    canvas.selectors.set(".child", child);
    canvas.selectors.set("body", canvas.body);
    const messages = () => canvas.posted.map(p => (p as { message: Record<string, unknown> }).message);
    const document = messages().find(p => p.type === "layout")?.document;
    canvas.fromParent({ type: "anchors-query", document, generation: 1, request: 1, targets: [
      { id: "frame", frame: "hero" }, { id: "element", doanId: "hero", selector: ".hero" }, { id: "child", selector: ".child" }, { id: "root", selector: "body" },
    ] });
    canvas.runFrame();
    const reply = messages().filter(p => p.type === "anchors").at(-1) as { results: { candidates: { frame?: string[]; doanId?: string[]; selector?: string[] } }[]; rects: unknown[] } | undefined;
    expect(reply).toBeDefined();
    expect(reply?.results[0]?.candidates.frame).toEqual(reply?.results[1]?.candidates.doanId);
    expect(reply?.results[2]?.candidates.selector).not.toEqual(reply?.results[1]?.candidates.doanId);
    expect(reply?.rects).toHaveLength(3);
    const before = messages().filter(p => p.type === "anchors").length;
    canvas.fireWindow("scroll", {}); canvas.trigger("resize"); canvas.trigger("MutationObserver");
    canvas.runFrame();
    expect(messages().filter(p => p.type === "anchors")).toHaveLength(before + 1);
    canvas.fromParent({ type: "anchors-query", document: "old", generation: 1, request: 9, targets: [] });
    canvas.runFrame();
    expect(messages().filter(p => p.type === "anchors")).toHaveLength(before + 1);
    canvas.fromParent({ type: "select-anchor", seq: 1, selector: ".child" });
    expect(messages().filter(p => p.type === "select").at(-1)).toMatchObject({ seq: 1, answer: "select-anchor" });
    // An anchors node selects nothing.
    const selects = messages().filter(p => p.type === "select").length;
    canvas.fromParent({ type: "select-comment", document, generation: 1, request: 1, seq: 2, node: reply?.results[3]?.candidates.selector?.[0] });
    expect(messages().filter(p => p.type === "select")).toHaveLength(selects);
  });
});

test("same-size replacement recovers selected anchor token without another event", () => {
  const { canvas, button, form } = heroCanvas();
  canvas.context.innerWidth = 600;
  canvas.fromParent({ type: "measure" });
  const document = ofType(canvas, "layout")[0]?.document;
  click(canvas, button, { metaKey: true });
  canvas.fromParent({ type: "anchors-query", document, generation: 1, request: 1,
    targets: [{ id: "a", doanId: "cta", selector: "button" }] });
  canvas.runFrame();
  const before = ofType(canvas, "anchors").at(-1) as any;
  const again = node("button", { "data-doan-id": "cta" }, [], { rect: { ...button.rect } });
  button.isConnected = false;
  form.children.splice(form.children.indexOf(button), 1, again); again.parentElement = form;
  canvas.trigger("MutationObserver"); canvas.runFrame(); canvas.runFrame();
  const after = ofType(canvas, "anchors").at(-1) as any;
  expect(after.results[0].candidates.doanId[0]).not.toBe(before.selected);
  expect(after.selected).toBe(after.results[0].candidates.doanId[0]);
});

// A click, a background click and an ⌥-clicked link act at once; draft-guard messages from the app change nothing.
describe("selection without a draft guard", () => {
  test("a click selects at once, and draft-guard and transition-answer messages are ignored", () => {
    const { canvas, span, hero } = heroCanvas();
    canvas.fromParent({ type: "draft-guard", active: true });
    click(canvas, span);
    expect(ofType(canvas, "select")).toHaveLength(1);
    click(canvas, hero);
    expect(ofType(canvas, "select")).toHaveLength(2);
    expect(targetOf(ofType(canvas, "select")[1])).toMatchObject({ frame: { id: "hero" } });
    const document = ofType(canvas, "layout")[0]?.document;
    canvas.fromParent({ type: "transition-answer", document, intent: 1 });
    expect(ofType(canvas, "select")).toHaveLength(2);
    expect(ofType(canvas, "transition-intent")).toHaveLength(0);
  });
  test("a click on the document's own background clears at once", () => {
    const { canvas, span } = heroCanvas();
    click(canvas, span);
    click(canvas, canvas.body);
    expect(ofType(canvas, "clear")).toHaveLength(1);
    expect(ofType(canvas, "transition-intent")).toHaveLength(0);
  });
  test("an ⌥-clicked link navigates at once and leaves the event to the page", () => {
    const anchor = node("a", { href: "other.html" }, [node("b")]);
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [anchor]) });
    canvas.fromParent({ type: "draft-guard", active: true });
    let stopped = 0;
    click(canvas, anchor, { altKey: true, stopImmediatePropagation: () => { stopped++; } } as Partial<FakeEvent>);
    expect(stopped).toBe(0);
    expect(canvas.assigned).toEqual(["other.html"]);
    expect(ofType(canvas, "transition-intent")).toHaveLength(0);
  });
  test("native composition Escape does not emit a key", () => {
    const { canvas, span } = heroCanvas();
    canvas.fireWindow("keydown", input({ target: span, key: "Escape", isComposing: true }));
    expect(ofType(canvas, "key")).toHaveLength(0);
  });
});

describe("nextHeight after a first measurement of 0", () => {
  test("does not freeze at 0 when the document has content once the iframe is 0 tall", () => {
    const first = nextHeight(null, 0, 150, 0);
    expect(nextHeight(first, 2600, 0, 0)).toEqual({ sent: 2600, inner: 0, frozen: false, fonts: 0 });
  });
});

// Picking is the canvas script's internal command. Start and cancel
// use their own seq, a pick click answers `picked` and leaves the selection, its anchor and the hover as they were.
describe("canvasScript picking", () => {
  const at = (x: number, y: number) => ({ clientX: x, clientY: y }) as Partial<FakeEvent>;
  const picked = (canvas: ReturnType<typeof fakeCanvas>) => ofType(canvas, "picked");
  const tokenOf = (canvas: ReturnType<typeof fakeCanvas>) => {
    const before = canvas.posted.length;
    canvas.fromParent({ type: "measure" });
    const token = (canvas.posted[before] as { message: { document: string } }).message.document;
    canvas.posted.splice(before);
    return token;
  };
  // Sends a pick command for the current document and leaves no message of its own behind (the ack has its own test).
  const command = (canvas: ReturnType<typeof fakeCanvas>, type: string, seq: number, extra: Record<string, unknown> = {}) => {
    const document = tokenOf(canvas);
    const before = canvas.posted.length;
    canvas.fromParent({ type, seq, document, ...extra });
    canvas.posted.splice(before);
  };
  const startPick = (canvas: ReturnType<typeof fakeCanvas>, seq: number) => command(canvas, "pick-start", seq);
  const cancelPick = (canvas: ReturnType<typeof fakeCanvas>, seq: number) => command(canvas, "pick-cancel", seq);

  test("a click while picking answers with the element and changes no selection, anchor or hover", () => {
    const { canvas, span, button } = heroCanvas();
    canvas.context.innerWidth = 600;
    click(canvas, button, { metaKey: true });
    startPick(canvas, 1);
    canvas.posted.length = 0;
    const event = click(canvas, span);
    expect(event.prevented).toBe(true);
    expect(event.stopped).toBe(true);
    expect(messages(canvas)).toEqual([{ type: "picked", href: HREF, document: expect.any(String), pick: 1, target: expect.objectContaining({ tag: "span", element: expect.objectContaining({ selector: '[data-doan-id="cta"] > span:nth-of-type(1)' }) }) }]);
    // The selection is still the button: the next layout reports its rect at the click's selection seq.
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "layout").at(-1)).toMatchObject({ seq: 1, selectedRects: [{ x: 1, y: 2, width: 30, height: 40 }] });
    canvas.fromParent({ type: "anchors-query", document: ofType(canvas, "layout")[0]?.document, generation: 1, request: 1, targets: [{ id: "a", doanId: "cta", selector: "x" }] });
    const reply = ofType(canvas, "anchors").at(-1) as { selected: string; results: { candidates: { doanId: string[] } }[]; selectionSeq: number };
    expect(reply.selected).toBe(reply.results[0]?.candidates.doanId[0]);
    expect(reply.selectionSeq).toBe(1);
  });

  test("keeps picking until the app cancels, then a click selects again", () => {
    const { canvas, span, button } = heroCanvas();
    startPick(canvas, 1);
    click(canvas, span);
    click(canvas, button);
    expect(picked(canvas)).toHaveLength(2);
    expect(ofType(canvas, "select")).toHaveLength(0);
    cancelPick(canvas, 2);
    click(canvas, span);
    expect(picked(canvas)).toHaveLength(2);
    expect(ofType(canvas, "select")).toEqual([expect.objectContaining({ seq: 1 })]);
  });

  test("the pick channel has its own seq: stale pick commands are ignored and selection commands still apply", () => {
    const { canvas, span } = heroCanvas();
    startPick(canvas, 5);
    cancelPick(canvas, 4);
    click(canvas, span);
    expect(picked(canvas).at(-1)).toMatchObject({ pick: 5 });
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "cta" });
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 1, answer: "select-anchor" });
    cancelPick(canvas, 6);
    startPick(canvas, 6);
    click(canvas, span);
    expect(picked(canvas)).toHaveLength(1);
    const document = tokenOf(canvas);
    for (const bad of [{ type: "pick-start", document }, { type: "pick-start", seq: 7.5, document }, { type: "pick-start", seq: "8", document }, { type: "pick-start", seq: 9 }, { type: "pick-start", seq: 9, document: "other" }]) canvas.fromParent(bad);
    click(canvas, span);
    expect(picked(canvas)).toHaveLength(1);
  });

  test("Esc while picking answers cancelled instead of an Escape key, wherever focus is in the canvas, and ends picking", () => {
    const { canvas, span, field } = heroCanvas();
    startPick(canvas, 3);
    const event = input({ target: field, key: "Escape" });
    canvas.fireWindow("keydown", event);
    expect(event.prevented).toBe(true);
    expect(picked(canvas)).toEqual([{ type: "picked", href: HREF, document: expect.any(String), pick: 3, cancelled: true }]);
    expect(ofType(canvas, "key")).toHaveLength(0);
    click(canvas, span);
    expect(picked(canvas)).toHaveLength(1);
    expect(ofType(canvas, "select")).toHaveLength(1);
    canvas.fireWindow("keydown", input({ target: span, key: "Escape" }));
    expect(ofType(canvas, "key")).toEqual([expect.objectContaining({ key: "Escape" })]);
  });

  test("a held Esc that cancels a pick forwards none of its auto-repeats", () => {
    const { canvas, span } = heroCanvas();
    startPick(canvas, 3);
    canvas.fireWindow("keydown", input({ target: span, key: "Escape" }));
    canvas.fireWindow("keydown", input({ target: span, key: "Escape", repeat: true }));
    canvas.fireWindow("keydown", input({ target: span, key: "Escape", repeat: true }));
    expect(picked(canvas)).toEqual([expect.objectContaining({ pick: 3, cancelled: true })]);
    expect(ofType(canvas, "key")).toHaveLength(0);
  });

  test("an Escape during IME composition does not cancel", () => {
    const { canvas, span } = heroCanvas();
    startPick(canvas, 1);
    canvas.fireWindow("keydown", input({ target: span, key: "Escape", isComposing: true }));
    expect(picked(canvas)).toHaveLength(0);
  });

  test("an ⌥-click picks too, and a link under it does not navigate", () => {
    const anchor = node("a", { href: "other.html" }, [node("b")]);
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [node("section", { "data-doan-frame": "nav" }, [anchor])]) });
    startPick(canvas, 1);
    for (const type of ["pointerdown", "mousedown", "click"]) {
      const event = input({ target: anchor, altKey: true });
      canvas.fireWindow(type, event);
      expect(event.prevented).toBe(true);
    }
    expect(canvas.assigned).toEqual([]);
    expect(picked(canvas)).toEqual([expect.objectContaining({ pick: 1, target: expect.objectContaining({ tag: "a" }) })]);
  });

  test("right and Ctrl clicks do not pick", () => {
    const { canvas, span } = heroCanvas();
    startPick(canvas, 1);
    click(canvas, span, { button: 2 });
    click(canvas, span, { ctrlKey: true });
    expect(picked(canvas)).toHaveLength(0);
  });

  test("a click on a frame's own background picks the frame", () => {
    const { canvas, hero } = heroCanvas();
    startPick(canvas, 1);
    click(canvas, hero, at(30, 50));
    const target = picked(canvas)[0]?.target as Record<string, unknown>;
    expect(target).toMatchObject({ tag: "section", frame: { id: "hero", title: "Hero" } });
    expect(target).not.toHaveProperty("element");
  });

  test("a Shift-click is a point at that spot in document coordinates, whatever element is under it, also with ⌥", () => {
    const { canvas, hero, span } = heroCanvas();
    startPick(canvas, 1);
    click(canvas, span, { ...at(30, 50), shiftKey: true } as Partial<FakeEvent>);
    click(canvas, hero, { ...at(7, 8), shiftKey: true, altKey: true } as Partial<FakeEvent>);
    expect(picked(canvas)).toEqual([
      { type: "picked", href: HREF, document: expect.any(String), pick: 1, point: { x: 30, y: 90 } },
      { type: "picked", href: HREF, document: expect.any(String), pick: 1, point: { x: 7, y: 48 } },
    ]);
    cancelPick(canvas, 2);
    click(canvas, span, { shiftKey: true } as Partial<FakeEvent>);
    expect(ofType(canvas, "select")).toHaveLength(1);
  });

  test("a click on the document outside every frame inserts nothing and keeps picking", () => {
    const { canvas, span } = heroCanvas();
    startPick(canvas, 1);
    click(canvas, canvas.body, at(5, 5));
    click(canvas, canvas.html, at(5, 5));
    click(canvas, canvas.body, { ...at(5, 5), shiftKey: true } as Partial<FakeEvent>);
    expect(messages(canvas)).toEqual([]);
    click(canvas, span);
    expect(picked(canvas)).toHaveLength(1);
  });

  test("the wheel still pans and zooms the board while picking", () => {
    const { canvas, span } = heroCanvas();
    startPick(canvas, 1);
    canvas.fireWindow("wheel", wheelEvent({ target: span, deltaY: 30, ctrlKey: true }));
    expect(ofType(canvas, "wheel")).toEqual([expect.objectContaining({ dy: 30, ctrl: true })]);
  });

  test("focus moving into a nested iframe picks the iframe instead of selecting it", () => {
    const nested = node("iframe");
    const frame = node("section", { "data-doan-frame": "embed" }, [nested]);
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [frame]) });
    startPick(canvas, 1);
    canvas.document.activeElement = nested;
    canvas.fireWindow("blur", {});
    canvas.advance(0);
    expect(ofType(canvas, "select")).toHaveLength(0);
    expect(picked(canvas)).toEqual([expect.objectContaining({ pick: 1, target: expect.objectContaining({ tag: "iframe" }) })]);
    // The press the app's lists close on comes first.
    expect(messages(canvas).map(message => message.type).filter(type => type === "press" || type === "picked")).toEqual(["press", "picked"]);
  });
  test("acknowledges a pick-start for its own document only, so the app can open the canvas to clicks", () => {
    const { canvas, span } = heroCanvas();
    const document = tokenOf(canvas);
    canvas.fromParent({ type: "pick-start", seq: 1, document: "an earlier document" });
    click(canvas, span);
    expect(ofType(canvas, "pick-started")).toEqual([]);
    expect(picked(canvas)).toEqual([]);
    canvas.fromParent({ type: "pick-start", seq: 2, document });
    expect(ofType(canvas, "pick-started")).toEqual([{ type: "pick-started", href: HREF, document, pick: 2 }]);
    canvas.fromParent({ type: "pick-start", seq: 2, document });
    expect(ofType(canvas, "pick-started")).toHaveLength(1);
    click(canvas, span);
    expect(picked(canvas)).toEqual([expect.objectContaining({ document, pick: 2 })]);
  });

  test("elements, wrappers and nested iframes outside every frame pick nothing, with or without Shift, and picking goes on", () => {
    const note = node("p", {}, [node("em")]);
    const inside = node("span");
    const frame = node("section", { "data-doan-frame": "card" }, [inside]);
    const wrapper = node("div", {}, [frame]);
    const loose = node("iframe");
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [note, wrapper, loose]) });
    canvas.posted.length = 0;
    startPick(canvas, 1);
    for (const target of [note, note.children[0], wrapper, loose]) {
      click(canvas, target);
      click(canvas, target, { ...at(5, 5), shiftKey: true } as Partial<FakeEvent>);
    }
    canvas.document.activeElement = loose;
    canvas.fireWindow("blur", {});
    canvas.advance(0);
    // Focus moving into the loose iframe is still a press in the canvas, though it picks nothing.
    expect(messages(canvas)).toEqual([{ type: "press" }]);
    click(canvas, inside);
    click(canvas, inside, { ...at(5, 5), shiftKey: true } as Partial<FakeEvent>);
    expect(picked(canvas)).toEqual([
      expect.objectContaining({ target: expect.objectContaining({ tag: "span", frame: { id: "card" } }) }),
      expect.objectContaining({ point: { x: 5, y: 45 } }),
    ]);
  });
  // The board's crosshair while picking. The cursor over the canvas is the canvas document's own,
  // so the script adopts a constructed sheet: it changes no DOM node, so no MutationObserver or layout runs for it.
  test("adopts a crosshair sheet while picking and removes only its own when picking ends", () => {
    const { canvas, span } = heroCanvas();
    class FakeSheet { text = ""; replaceSync(text: string) { this.text = text; } }
    canvas.context.CSSStyleSheet = FakeSheet;
    const own = new FakeSheet();
    const doc = canvas.document as unknown as { adoptedStyleSheets: FakeSheet[] };
    doc.adoptedStyleSheets = [own];
    const ours = () => doc.adoptedStyleSheets.filter(sheet => sheet !== own);
    startPick(canvas, 1);
    expect(doc.adoptedStyleSheets[0]).toBe(own);
    expect(ours().map(sheet => sheet.text)).toEqual(["*{cursor:crosshair!important}"]);
    // A second start keeps one sheet.
    startPick(canvas, 2);
    expect(ours()).toHaveLength(1);
    cancelPick(canvas, 3);
    expect(doc.adoptedStyleSheets).toEqual([own]);
    startPick(canvas, 4);
    canvas.fireWindow("keydown", input({ target: span, key: "Escape" }));
    expect(doc.adoptedStyleSheets).toEqual([own]);
    // The canvas replacing its own list meanwhile keeps whatever it set.
    startPick(canvas, 5);
    const later = new FakeSheet();
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, later];
    cancelPick(canvas, 6);
    expect(doc.adoptedStyleSheets).toEqual([own, later]);
    expect(ofType(canvas, "layout")).toHaveLength(0);
  });

  test("picks without a crosshair where constructed sheets are missing", () => {
    const { canvas, span } = heroCanvas();
    startPick(canvas, 1);
    click(canvas, span);
    expect(picked(canvas)).toHaveLength(1);
  });
});

// The hand while the app's drag layer is up (Hand, a held Space, a drag). A pointer resting over the canvas keeps the
// cursor this out-of-process document last set until it moves, so the layer's own grab cursor does not show there.
describe("hand cursor", () => {
  class FakeSheet { text = ""; replaceSync(text: string) { this.text = text; } }
  const setup = () => {
    const { canvas } = heroCanvas();
    canvas.context.CSSStyleSheet = FakeSheet;
    const own = new FakeSheet();
    const doc = canvas.document as unknown as { adoptedStyleSheets: FakeSheet[] };
    doc.adoptedStyleSheets = [own];
    const ours = () => doc.adoptedStyleSheets.filter(sheet => sheet !== own).map(sheet => sheet.text);
    return { canvas, doc, own, ours };
  };

  test("adopts a grab sheet while the layer is up and removes only its own when it goes down", () => {
    const { canvas, doc, own, ours } = setup();
    canvas.fromParent({ type: "hover-hand", hand: true, seq: 1 });
    expect(doc.adoptedStyleSheets[0]).toBe(own);
    expect(ours()).toEqual(["*{cursor:grab!important}"]);
    // A second raise keeps one sheet.
    canvas.fromParent({ type: "hover-hand", hand: true, seq: 2 });
    expect(ours()).toHaveLength(1);
    canvas.fromParent({ type: "hover-hand", hand: false, seq: 3 });
    expect(doc.adoptedStyleSheets).toEqual([own]);
    // The canvas replacing its own list meanwhile keeps whatever it set.
    canvas.fromParent({ type: "hover-hand", hand: true, seq: 4 });
    const later = new FakeSheet();
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, later];
    canvas.fromParent({ type: "hover-hand", hand: false, seq: 5 });
    expect(doc.adoptedStyleSheets).toEqual([own, later]);
    expect(ofType(canvas, "layout")).toHaveLength(0);
  });

  test("takes the hover channel's order: an older command changes nothing", () => {
    const { canvas, ours } = setup();
    canvas.fromParent({ type: "hover-hand", hand: true, seq: 5 });
    canvas.fromParent({ type: "hover-hand", hand: false, seq: 4 });
    expect(ours()).toEqual(["*{cursor:grab!important}"]);
    canvas.fromParent({ type: "hover-alt", alt: true, seq: 6 });
    canvas.fromParent({ type: "hover-hand", hand: false, seq: 6 });
    expect(ours()).toEqual(["*{cursor:grab!important}"]);
    canvas.fromParent({ type: "hover-hand", hand: false, seq: 7 });
    expect(ours()).toEqual([]);
  });

  test("drops a command without a boolean hand", () => {
    const { canvas, ours } = setup();
    for (const hand of [undefined, "true", 1]) canvas.fromParent({ type: "hover-hand", hand, seq: 1 });
    expect(ours()).toEqual([]);
    // None of them used up the seq.
    canvas.fromParent({ type: "hover-hand", hand: true, seq: 1 });
    expect(ours()).toEqual(["*{cursor:grab!important}"]);
  });

  test("works without constructed sheets, as a canvas that broke them", () => {
    const { canvas } = heroCanvas();
    expect(() => canvas.fromParent({ type: "hover-hand", hand: true, seq: 1 })).not.toThrow();
  });
});

// The held Z's cursor, shown at once under a resting pointer as the hand is.
describe("zoom cursor", () => {
  class FakeSheet { text = ""; replaceSync(text: string) { this.text = text; } }
  const setup = () => {
    const { canvas } = heroCanvas();
    canvas.context.CSSStyleSheet = FakeSheet;
    const doc = canvas.document as unknown as { adoptedStyleSheets: FakeSheet[] };
    doc.adoptedStyleSheets = [];
    return { canvas, ours: () => doc.adoptedStyleSheets.map(sheet => sheet.text) };
  };

  test("adopts a zoom-in or zoom-out sheet and removes it with none", () => {
    const { canvas, ours } = setup();
    canvas.fromParent({ type: "hover-zoom", zoom: "in", seq: 1 });
    expect(ours()).toEqual(["*{cursor:zoom-in!important}"]);
    canvas.fromParent({ type: "hover-zoom", zoom: "out", seq: 2 });
    expect(ours()).toEqual(["*{cursor:zoom-out!important}"]);
    canvas.fromParent({ type: "hover-zoom", zoom: "out", seq: 1 });
    canvas.fromParent({ type: "hover-zoom", zoom: "none", seq: 3 });
    expect(ours()).toEqual([]);
  });

  test("drops any other zoom value without using up the seq", () => {
    const { canvas, ours } = setup();
    for (const zoom of [undefined, true, "IN", "grab"]) canvas.fromParent({ type: "hover-zoom", zoom, seq: 1 });
    expect(ours()).toEqual([]);
    canvas.fromParent({ type: "hover-zoom", zoom: "in", seq: 1 });
    expect(ours()).toEqual(["*{cursor:zoom-in!important}"]);
  });
});

describe("anchors-query reply", () => {
  test("answers a new query without waiting for an animation frame, which an off-screen iframe never gets", () => {
    const { canvas } = heroCanvas();
    canvas.context.innerWidth = 600;
    canvas.fromParent({ type: "measure" });
    canvas.fromParent({ type: "anchors-query", document: ofType(canvas, "layout")[0]?.document, generation: 1, request: 1, targets: [{ id: "f", frame: "hero" }] });
    expect(ofType(canvas, "anchors")).toEqual([expect.objectContaining({ generation: 1, request: 1, results: [{ id: "f", candidates: { frame: [expect.any(String)] } }] })]);
  });

  // A reply chip carries a doan id and no selector.
  const ask = (canvas: ReturnType<typeof heroCanvas>["canvas"], targets: Record<string, unknown>[]) => {
    canvas.context.innerWidth = 600;
    canvas.fromParent({ type: "measure" });
    canvas.fromParent({ type: "anchors-query", document: ofType(canvas, "layout")[0]?.document, generation: 1, request: 1, targets });
    return (ofType(canvas, "anchors").at(-1) as { results: { id: string; candidates: Record<string, string[] | null> }[]; rects: unknown[] }).results;
  };
  test("finds an element by its doan id when the target has no selector", () => {
    const { canvas } = heroCanvas();
    const [result] = ask(canvas, [{ id: "e", doanId: "cta" }]);
    expect(result?.candidates).toEqual({ doanId: [expect.any(String)] });
  });
  test("compares the data-doan-id value instead of building a selector from the id", () => {
    const odd = node("i", { "data-doan-id": 'a"] , [x' });
    const { canvas, main } = heroCanvas();
    main.children.push(odd); odd.parentElement = main;
    const [result] = ask(canvas, [{ id: "e", doanId: 'a"] , [x' }]);
    expect(result?.candidates.doanId).toHaveLength(1);
  });
  test("returns both nodes of a duplicated doan id so the app reads it as missing", () => {
    const twin = node("b", { "data-doan-id": "cta" });
    const { canvas, main } = heroCanvas();
    main.children.push(twin); twin.parentElement = main;
    const [result] = ask(canvas, [{ id: "e", doanId: "cta" }]);
    expect(result?.candidates.doanId).toHaveLength(2);
  });
  test("a doan id nothing carries has no candidates", () => {
    const { canvas } = heroCanvas();
    const [result] = ask(canvas, [{ id: "e", doanId: "gone" }]);
    expect(result?.candidates).toEqual({ doanId: [] });
  });
  test("a person's chip still gets both doan id and selector candidates", () => {
    const { canvas, button } = heroCanvas();
    canvas.selectors.set("button", button);
    const [result] = ask(canvas, [{ id: "e", doanId: "cta", selector: "button" }]);
    expect(result?.candidates).toEqual({ doanId: [expect.any(String)], selector: [expect.any(String)] });
  });
});

// Frames outermost first: [] is no selection or one outside every frame.
describe("frameStep", () => {
  const [A, B, C, D] = ["A", "B", "C", "D"];
  test.each<[string, string[], string[], string | null]>([
    ["nothing selected, an element in B inside A selects A", [], [A, B], A],
    ["A selected, an element in B selects B", [A], [A, B], B],
    ["B selected, an element in B selects the element", [A, B], [A, B], null],
    ["an element of B selected, a click in sibling C keeps A and selects C", [A, B], [A, C], C],
    ["an element of B selected, B's own background selects B", [A, B], [A, B], null],
    ["an element of B selected, A's own background selects A", [A, B], [A], null],
    ["an element of B selected, an element directly in A selects that element", [A, B], [A], null],
    ["any selection, a click inside another top-level D selects D", [A, B], [D], D],
    ["a note outside every frame selected, a click in B starts again from A", [], [A, B], A],
    ["a click outside every frame selects what it lands on", [A, B], [], null],
  ])("%s", (_name, entered, frames, expected) => {
    expect(frameStep(frames, entered)).toBe(expected);
  });
});

describe("escapeTarget", () => {
  test("an element steps to its own frame, a frame to the frame around it, an outer frame or a note to nothing", () => {
    expect(escapeTarget(["A", "B"], false)).toBe("B");
    expect(escapeTarget(["A", "B"], true)).toBe("A");
    expect(escapeTarget(["A"], true)).toBeNull();
    expect(escapeTarget([], false)).toBeNull();
  });
});

// body > [A[a] > [B[b] > [button#ok, div(empty)], C[c] > [p], span(direct)], D[d] > [q], aside(note)]
function nestedCanvas() {
  const button = node("button", { "data-doan-id": "ok" }, [], { rect: { left: 30, top: 30, width: 20, height: 10 } });
  const empty = node("div", {}, [], { rect: { left: 30, top: 50, width: 20, height: 10 } });
  const b = node("section", { "data-doan-frame": "b" }, [button, empty], { rect: { left: 20, top: 20, width: 100, height: 60 } });
  const p = node("p", {}, [], { rect: { left: 130, top: 30, width: 20, height: 10 } });
  const c = node("section", { "data-doan-frame": "c" }, [p], { rect: { left: 120, top: 20, width: 100, height: 60 } });
  const direct = node("span", {}, [], { rect: { left: 20, top: 90, width: 20, height: 10 } });
  const a = node("section", { "data-doan-frame": "a" }, [b, c, direct], { rect: { left: 10, top: 10, width: 300, height: 100 } });
  const q = node("q", {}, [], { rect: { left: 410, top: 20, width: 20, height: 10 } });
  const d = node("section", { "data-doan-frame": "d" }, [q], { rect: { left: 400, top: 10, width: 100, height: 100 } });
  const note = node("aside", {}, [], { rect: { left: 10, top: 200, width: 50, height: 20 } });
  const canvas = fakeCanvas({ readyState: "complete", body: node("body", {}, [a, d, note]) });
  canvas.posted.length = 0;
  return { canvas, a, b, c, d, button, empty, p, direct, q, note };
}

// What the last selection message names: the frame id, or the element's tag within its frame; "clear" after a clear.
const lastSelection = (canvas: ReturnType<typeof fakeCanvas>) => {
  const last = messages(canvas).filter((m) => m.type === "select" || m.type === "clear").at(-1);
  if (last === undefined) return undefined;
  if (last.type === "clear") return "clear";
  const target = targetOf(last) as { tag: string; frame?: { id: string }; element?: unknown } | null;
  if (target === null) return null;
  return target.element === undefined ? target.frame?.id : `${target.frame?.id ?? "-"}>${target.tag}`;
};

describe("canvasScript frame-first selection", () => {
  test("clicks enter one frame level at a time from the outside, then select the element", () => {
    const { canvas, button } = nestedCanvas();
    const seen: unknown[] = [];
    for (let i = 0; i < 4; i++) { click(canvas, button); seen.push(lastSelection(canvas)); }
    expect(seen).toEqual(["a", "b", "b>button", "b>button"]);
  });

  test("a sibling keeps the entered common frame, another top-level frame starts over, an own background is the frame", () => {
    const { canvas, a, b, c, button, empty, p, direct, q } = nestedCanvas();
    const seen: unknown[] = [];
    const step = (target: unknown) => { click(canvas, target); seen.push(lastSelection(canvas)); };
    step(button); step(button); step(button);
    step(p); step(p);
    step(b);
    step(button);
    step(empty);
    step(a);
    step(direct);
    step(c);
    step(q);
    expect(seen).toEqual(["a", "b", "b>button", "c", "c>p", "b", "b>button", "b>div", "a", "a>span", "c", "d"]);
  });

  test("a note outside every frame is selected at once and drops the entered frame; empty space clears", () => {
    const { canvas, button, note } = nestedCanvas();
    click(canvas, button); click(canvas, button);
    click(canvas, note);
    expect(lastSelection(canvas)).toBe("->aside");
    click(canvas, button);
    expect(lastSelection(canvas)).toBe("a");
    click(canvas, canvas.body);
    expect(lastSelection(canvas)).toBe("clear");
    click(canvas, button);
    expect(lastSelection(canvas)).toBe("a");
  });

  // A row or grid that lays frames out is the space between them: its own background clears like html or body.
  test("a wrapper's own background around frames clears, with or without ⌘, and hovers nothing; a note beside it is selected", () => {
    const button = node("button", {}, [], { rect: { left: 30, top: 30, width: 20, height: 10 } });
    const a = node("section", { "data-doan-frame": "a" }, [button], { rect: { left: 10, top: 10, width: 100, height: 100 } });
    const b = node("section", { "data-doan-frame": "b" }, [], { rect: { left: 130, top: 10, width: 100, height: 100 } });
    const label = node("span", {}, [], { rect: { left: 250, top: 10, width: 40, height: 10 } });
    const inner = node("div", {}, [a, b, label], { rect: { left: 0, top: 0, width: 300, height: 120 } });
    const row = node("div", { class: "row" }, [inner], { rect: { left: 0, top: 0, width: 300, height: 120 } });
    const note = node("aside", {}, [node("em")], { rect: { left: 10, top: 200, width: 50, height: 20 } });
    const canvas = fakeCanvas({ readyState: "complete", body: node("body", {}, [row, note]) });
    canvas.posted.length = 0;
    const hover = () => ofType(canvas, "hover").at(-1)?.rect;
    for (const wrapper of [row, inner]) {
      click(canvas, button); click(canvas, button);
      expect(lastSelection(canvas)).toBe("a>button");
      click(canvas, wrapper);
      expect(lastSelection(canvas)).toBe("clear");
      click(canvas, button);
      expect(lastSelection(canvas)).toBe("a");
      click(canvas, wrapper, { metaKey: true });
      expect(lastSelection(canvas)).toBe("clear");
      canvas.fireWindow("pointermove", input({ target: b }));
      canvas.runFrame();
      expect(hover()).toEqual({ x: 130, y: 10, width: 100, height: 100 });
      canvas.fireWindow("pointermove", input({ target: wrapper }));
      canvas.runFrame();
      expect(hover()).toBeNull();
      canvas.fireWindow("pointermove", input({ target: wrapper, metaKey: true }));
      canvas.runFrame();
      expect(hover()).toBeNull();
    }
    expect(ofType(canvas, "select").map((m) => (targetOf(m) as { tag: string }).tag)).not.toContain("div");
    // Outside every frame, what holds no frame is a note: selected at once, inside the wrapper or beside it.
    click(canvas, label);
    expect(lastSelection(canvas)).toBe("->span");
    click(canvas, note);
    expect(lastSelection(canvas)).toBe("->aside");
    click(canvas, note.children[0]);
    expect(lastSelection(canvas)).toBe("->em");
    click(canvas, b);
    expect(lastSelection(canvas)).toBe("b");
  });

  test("Esc steps back from the element to its frame, through the frames around it, then clears", () => {
    const { canvas, button } = nestedCanvas();
    for (let i = 0; i < 3; i++) click(canvas, button);
    const seen: unknown[] = [];
    for (let seq = 4; seq <= 6; seq++) {
      canvas.fromParent({ type: "select-parent", seq });
      const last = messages(canvas).filter((m) => m.type === "select" || m.type === "clear").at(-1);
      expect(last).toMatchObject({ seq, answer: "select-parent" });
      seen.push(lastSelection(canvas));
    }
    expect(seen).toEqual(["b", "a", "clear"]);
    // The next click starts from the outside again.
    click(canvas, button);
    expect(lastSelection(canvas)).toBe("a");
  });

  test("Esc on a note clears; a stale or malformed step changes nothing", () => {
    const { canvas, note } = nestedCanvas();
    click(canvas, note);
    canvas.fromParent({ type: "select-parent", seq: 1 });
    canvas.fromParent({ type: "select-parent" });
    expect(ofType(canvas, "clear")).toEqual([]);
    canvas.fromParent({ type: "select-parent", seq: 2 });
    expect(ofType(canvas, "clear")).toEqual([{ type: "clear", href: HREF, seq: 2, viewport: 150, answer: "select-parent" }]);
  });

  test("the hover shows what the next click selects, and nothing over what it would select again", () => {
    const { canvas, b, button } = nestedCanvas();
    const hover = () => ofType(canvas, "hover").at(-1)?.rect;
    canvas.fireWindow("pointermove", input({ target: button }));
    canvas.runFrame();
    expect(hover()).toEqual({ x: 10, y: 10, width: 300, height: 100 });
    // A selection with the pointer resting recomputes the hover at once.
    click(canvas, button);
    expect(hover()).toEqual({ x: 20, y: 20, width: 100, height: 60 });
    click(canvas, button);
    expect(hover()).toEqual({ x: 30, y: 30, width: 20, height: 10 });
    click(canvas, button);
    expect(hover()).toBeNull();
    canvas.fireWindow("pointermove", input({ target: b }));
    canvas.runFrame();
    expect(hover()).toEqual({ x: 20, y: 20, width: 100, height: 60 });
    // Esc with the pointer resting, too.
    canvas.fromParent({ type: "select-parent", seq: 4 });
    expect(hover()).toBeNull();
    canvas.fromParent({ type: "select-parent", seq: 5 });
    expect(hover()).toEqual({ x: 20, y: 20, width: 100, height: 60 });
  });

  test("a frame the drawer picked is entered by the next click, and Esc goes to the frame around it", () => {
    const { canvas, button } = nestedCanvas();
    canvas.fromParent({ type: "pick-frame", seq: 1, index: 1, id: "b" });
    expect(lastSelection(canvas)).toBe("b");
    click(canvas, button);
    expect(lastSelection(canvas)).toBe("b>button");
    canvas.fromParent({ type: "select-parent", seq: 3 });
    canvas.fromParent({ type: "select-parent", seq: 4 });
    expect(lastSelection(canvas)).toBe("a");
  });

  test("a reload's recovered element keeps its selection under a new parent, and the next steps follow its current frames", () => {
    const { canvas, b, c, button } = nestedCanvas();
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "ok" });
    expect(lastSelection(canvas)).toBe("b>button");
    // The element moves from B to C, the same node by the same anchor.
    b.children.splice(b.children.indexOf(button), 1);
    c.children.push(button);
    button.parentElement = c;
    canvas.trigger("MutationObserver");
    canvas.runFrame();
    expect(ofType(canvas, "layout").at(-1)).toMatchObject({ seq: 1, selectedRects: [{ x: 30, y: 30, width: 20, height: 10 }] });
    canvas.fromParent({ type: "select-parent", seq: 2 });
    expect(lastSelection(canvas)).toBe("c");
  });

  test("a frame that lost its frame attribute is no longer a step", () => {
    const { canvas, b, button } = nestedCanvas();
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "ok" });
    delete b.attrs["data-doan-frame"];
    canvas.fromParent({ type: "select-parent", seq: 2 });
    expect(lastSelection(canvas)).toBe("a");
    click(canvas, button);
    expect(lastSelection(canvas)).toBe("a>button");
  });
});

describe("canvasScript ⌘ direct selection", () => {
  test("a ⌘-click selects the element under the pointer at once, and later clicks and Esc go on from its frame", () => {
    const { canvas, b, button, empty } = nestedCanvas();
    const event = click(canvas, button, { metaKey: true });
    expect([event.prevented, event.stopped]).toEqual([true, true]);
    expect(lastSelection(canvas)).toBe("b>button");
    click(canvas, empty);
    expect(lastSelection(canvas)).toBe("b>div");
    canvas.fromParent({ type: "select-parent", seq: 3 });
    expect(lastSelection(canvas)).toBe("b");
    click(canvas, b, { metaKey: true });
    expect(lastSelection(canvas)).toBe("b");
  });

  test("⌥ wins over ⌘: the press and click pass through to the canvas", () => {
    const { canvas, button } = nestedCanvas();
    const event = click(canvas, button, { metaKey: true, altKey: true });
    expect(event.prevented).toBe(false);
    expect(ofType(canvas, "select")).toEqual([]);
  });

  test("the ⌘ hover follows the pointer's own modifier and the app's command, at once with the pointer resting", () => {
    const { canvas, button } = nestedCanvas();
    const hover = () => ofType(canvas, "hover").at(-1);
    canvas.fireWindow("pointermove", input({ target: button, metaKey: true }));
    canvas.runFrame();
    expect(hover()?.rect).toEqual({ x: 30, y: 30, width: 20, height: 10 });
    canvas.fireWindow("pointermove", input({ target: button }));
    canvas.runFrame();
    expect(hover()?.rect).toEqual({ x: 10, y: 10, width: 300, height: 100 });
    canvas.fromParent({ type: "hover-meta", meta: true, seq: 1 });
    expect(hover()).toMatchObject({ seq: 1, rect: { x: 30, y: 30, width: 20, height: 10 } });
    // A stale or malformed modifier command changes nothing, and none moves the selection channel.
    canvas.fromParent({ type: "hover-meta", meta: false, seq: 1 });
    canvas.fromParent({ type: "hover-meta", meta: "no", seq: 2 });
    expect(hover()).toMatchObject({ seq: 1, rect: { x: 30, y: 30, width: 20, height: 10 } });
    canvas.fromParent({ type: "hover-meta", meta: false, seq: 2 });
    expect(hover()).toMatchObject({ seq: 2, rect: { x: 10, y: 10, width: 300, height: 100 } });
    click(canvas, button);
    expect(ofType(canvas, "select").at(-1)).toMatchObject({ seq: 1 });
  });

  test("⌘ pressed and released in a focused canvas recomputes the hover, and a blur releases it", () => {
    const { canvas, button } = nestedCanvas();
    const hover = () => ofType(canvas, "hover").at(-1)?.rect;
    canvas.fireWindow("pointermove", input({ target: button }));
    canvas.runFrame();
    canvas.fireWindow("keydown", input({ target: canvas.body, key: "Meta", metaKey: true }));
    expect(hover()).toEqual({ x: 30, y: 30, width: 20, height: 10 });
    canvas.fireWindow("keyup", input({ target: canvas.body, key: "Meta" }));
    expect(hover()).toEqual({ x: 10, y: 10, width: 300, height: 100 });
    canvas.fireWindow("keydown", input({ target: canvas.body, key: "Meta", metaKey: true }));
    canvas.fireWindow("blur", {});
    expect(hover()).toEqual({ x: 10, y: 10, width: 300, height: 100 });
  });

  test("the click's own ⌘ decides, not the hover's last modifier", () => {
    const { canvas, button } = nestedCanvas();
    canvas.fromParent({ type: "hover-meta", meta: true, seq: 1 });
    click(canvas, button);
    expect(lastSelection(canvas)).toBe("a");
  });
});

describe("canvasScript picking keeps its own targets", () => {
  test("a pick click names the element under it and the hover shows that element, whatever Select entered", () => {
    const { canvas, button } = nestedCanvas();
    click(canvas, button);
    const before = canvas.posted.length;
    canvas.fromParent({ type: "measure" });
    const document = (canvas.posted[before] as { message: { document: string } }).message.document;
    canvas.fromParent({ type: "pick-start", seq: 1, document });
    canvas.fireWindow("pointermove", input({ target: button }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)?.rect).toEqual({ x: 30, y: 30, width: 20, height: 10 });
    click(canvas, button);
    expect(ofType(canvas, "picked").at(-1)).toMatchObject({ target: { tag: "button", frame: { id: "b" }, element: { doanId: "ok" } } });
    expect(lastSelection(canvas)).toBe("a");
  });
});

// A nested iframe inside a frame: the press is seen only as focus moving in, so the canvas hands focus back after each
// selection, or the next press in the same iframe would move no focus and go unheard.
describe("canvasScript nested iframe in a frame", () => {
  const nestedCanvas2 = () => {
    const nested = node("iframe", {}, [], { rect: { left: 30, top: 30, width: 50, height: 40 } });
    const frame = node("section", { "data-doan-frame": "f" }, [nested], { rect: { left: 10, top: 10, width: 200, height: 100 } });
    const canvas = fakeCanvas({ readyState: "complete", body: node("body", {}, [frame]) });
    canvas.posted.length = 0;
    return { canvas, nested, frame };
  };
  const focusIn = (canvas: ReturnType<typeof fakeCanvas>, nested: FakeNode) => {
    canvas.document.activeElement = nested;
    canvas.fireWindow("blur", {});
    canvas.advance(0);
  };

  test("the first press selects the frame and gives focus back, so the second press selects the iframe", () => {
    const { canvas, nested } = nestedCanvas2();
    focusIn(canvas, nested);
    expect(lastSelection(canvas)).toBe("f");
    expect(nested.blurred).toBe(1);
    canvas.document.activeElement = canvas.body;
    focusIn(canvas, nested);
    expect(lastSelection(canvas)).toBe("f>iframe");
  });

  test("⌘ held on the way in selects the iframe directly", () => {
    const { canvas, nested } = nestedCanvas2();
    canvas.fireWindow("pointermove", input({ target: nested, metaKey: true }));
    focusIn(canvas, nested);
    expect(lastSelection(canvas)).toBe("f>iframe");
  });
});

// The board menu's target: inside the selection keeps it, anywhere else selects as a left click would.
describe("contextStep", () => {
  type N = { name: string; parentElement: N | null };
  const at = (name: string, parentElement: N | null = null): N => ({ name, parentElement });
  const frame = at("frame");
  const button = at("button", frame);
  const label = at("label", button);
  const other = at("other", frame);
  test.each<[string, N | null, N, boolean, ReturnType<typeof contextStep>]>([
    ["the selected node itself keeps the selection", button, button, false, { keep: true }],
    ["a node inside the selection keeps it", button, label, false, { keep: true }],
    ["⌘ inside the selection still keeps it", button, label, true, { keep: true }],
    ["a sibling outside the selection selects as a click", button, other, false, { keep: false, direct: false }],
    ["the frame around the selection is outside it", button, frame, false, { keep: false, direct: false }],
    ["⌘ outside the selection selects as a ⌘-click", button, other, true, { keep: false, direct: true }],
    ["nothing selected selects as a click", null, label, false, { keep: false, direct: false }],
  ])("%s", (_name, selected, target, direct, expected) => {
    expect(contextStep(selected, target, direct)).toEqual(expected);
  });
});

describe("canvasScript context menu", () => {
  // A pointer's menu follows its own right (or Ctrl) press; a keyboard's has none before it.
  const context = (canvas: ReturnType<typeof fakeCanvas>, target: unknown, fields: Partial<FakeEvent> = {}, pressed = true) => {
    if (pressed) canvas.fireWindow("pointerdown", input({ target, button: 2, type: "pointerdown", ...fields }));
    const event = input({ target, button: 2, ...fields });
    canvas.fireWindow("contextmenu", event);
    return event;
  };
  const documentOf = (canvas: ReturnType<typeof fakeCanvas>) => { canvas.fromParent({ type: "measure" }); return (ofType(canvas, "layout").at(-1) as { document: string }).document; };
  const contexts = (canvas: ReturnType<typeof fakeCanvas>) => ofType(canvas, "context");
  const lastSeq = (canvas: ReturnType<typeof fakeCanvas>) => messages(canvas).filter(m => m.type === "select" || m.type === "clear").at(-1)?.seq;

  test("inside the selection it keeps the selection and asks for the menu at the selection's seq", () => {
    const { canvas, button } = nestedCanvas();
    click(canvas, button); click(canvas, button); click(canvas, button);
    expect(lastSelection(canvas)).toBe("b>button");
    const selects = ofType(canvas, "select").length;
    const event = context(canvas, button);
    expect([event.prevented, event.stopped]).toEqual([true, true]);
    expect(ofType(canvas, "select")).toHaveLength(selects);
    expect(contexts(canvas)).toEqual([{ type: "context", href: HREF, document: documentOf(canvas), seq: lastSeq(canvas), viewport: 150 }]);
  });

  test("outside the selection it selects by the left-click rule first, frame first, then asks at the new seq", () => {
    const { canvas, button, p } = nestedCanvas();
    click(canvas, button); click(canvas, button); click(canvas, button);
    context(canvas, p);
    expect(lastSelection(canvas)).toBe("c");
    const last = messages(canvas).at(-1);
    expect(last).toMatchObject({ type: "context", seq: lastSeq(canvas) });
    // With nothing selected, a right-click in a nested frame selects the outermost frame, as a click does.
    const fresh = nestedCanvas();
    context(fresh.canvas, fresh.button);
    expect(lastSelection(fresh.canvas)).toBe("a");
    expect(contexts(fresh.canvas)).toHaveLength(1);
  });

  test("⌘ selects the node under it, as a ⌘-click does", () => {
    const { canvas, button } = nestedCanvas();
    context(canvas, button, { metaKey: true });
    expect(lastSelection(canvas)).toBe("b>button");
    expect(contexts(canvas)).toHaveLength(1);
  });

  test("empty space clears the selection as a click does and asks for no menu", () => {
    const { canvas, button } = nestedCanvas();
    click(canvas, button);
    const event = context(canvas, canvas.body);
    expect(event.prevented).toBe(true);
    expect(lastSelection(canvas)).toBe("clear");
    expect(contexts(canvas)).toEqual([]);
  });

  test("while picking it neither selects nor asks; untrusted or ⌥ input is left to the canvas", () => {
    const { canvas, button } = nestedCanvas();
    canvas.fromParent({ type: "measure" });
    const document = (ofType(canvas, "layout").at(-1) as { document: string }).document;
    canvas.fromParent({ type: "pick-start", seq: 1, document });
    expect(context(canvas, button).prevented).toBe(true);
    canvas.fromParent({ type: "pick-cancel", seq: 2, document });
    const forged = context(canvas, button, { isTrusted: false });
    const option = context(canvas, button, { altKey: true });
    expect([forged.prevented, option.prevented, option.stopped]).toEqual([false, false, false]);
    expect(lastSelection(canvas)).toBeUndefined();
    expect(contexts(canvas)).toEqual([]);
  });

  // A reload's anchor not found yet: a right-click must not take its place.
  test("while a reload's selection is still being found it neither selects nor asks", () => {
    const { canvas, button, p } = nestedCanvas();
    canvas.fromParent({ type: "select-anchor", seq: 1, doanId: "not-drawn-yet" });
    const event = context(canvas, p);
    expect(event.prevented).toBe(true);
    expect(lastSelection(canvas)).toBeUndefined();
    expect(contexts(canvas)).toEqual([]);
    // Once the anchor is answered, a right-click works again.
    canvas.fromParent({ type: "select-anchor", seq: 2, doanId: "ok" });
    context(canvas, button);
    expect(contexts(canvas)).toHaveLength(1);
  });

  // A keyboard's menu key in a canvas field focused by an ⌥-click is the canvas's own, not a pointer at a target.
  test("a contextmenu with no right or Ctrl press before it selects nothing and asks for no menu", () => {
    const { canvas, button } = nestedCanvas();
    const event = context(canvas, button, { button: 0 }, false);
    expect(lastSelection(canvas)).toBeUndefined();
    expect(contexts(canvas)).toEqual([]);
    expect(event.prevented).toBe(false);
    // A primary press in between is not a right press either.
    canvas.fireWindow("pointerdown", input({ target: button, type: "pointerdown", button: 2 }));
    canvas.fireWindow("pointerdown", input({ target: button, type: "pointerdown" }));
    context(canvas, button, {}, false);
    expect(contexts(canvas)).toEqual([]);
    // Ctrl-click is a pointer's.
    context(canvas, button, { button: 0, ctrlKey: true });
    expect(contexts(canvas)).toHaveLength(1);
  });

  test("a right press cancelled, or focus leaving, leaves the next keyboard contextmenu the keyboard's", () => {
    const { canvas, button } = nestedCanvas();
    canvas.fireWindow("pointerdown", input({ target: button, type: "pointerdown", button: 2 }));
    canvas.fireWindow("pointercancel", input({ target: button, type: "pointercancel", button: 2 }));
    context(canvas, button, {}, false);
    canvas.fireWindow("pointerdown", input({ target: button, type: "pointerdown", button: 2 }));
    canvas.fireWindow("blur", {});
    canvas.advance(0);
    context(canvas, button, {}, false);
    expect(lastSelection(canvas)).toBeUndefined();
    expect(contexts(canvas)).toEqual([]);
  });

  // macOS Chromium fires a Ctrl-click's contextmenu while its own primary press is still down.
  test("a native Ctrl-click, its primary button still down at the contextmenu, selects and asks for the menu", () => {
    const { canvas, button } = nestedCanvas();
    const event = context(canvas, button, { button: 0, buttons: 1, ctrlKey: true });
    expect([event.prevented, event.stopped]).toEqual([true, true]);
    expect(lastSelection(canvas)).toBe("a");
    expect(contexts(canvas)).toEqual([{ type: "context", href: HREF, document: documentOf(canvas), seq: lastSeq(canvas), viewport: 150 }]);
  });

  test("a right press while the primary button is held selects nothing and asks for no menu", () => {
    const { canvas, button } = nestedCanvas();
    const event = context(canvas, button, { buttons: 3 });
    expect(event.prevented).toBe(true);
    expect(lastSelection(canvas)).toBeUndefined();
    expect(contexts(canvas)).toEqual([]);
  });
});

// The selection's name as the element menu gives it, own text nodes only: the board menu's export toasts use it.
describe("canvasScript selection name", () => {
  test("a frame by its title, an element by its data-doan-id, else its tag and its own text, not a child's", () => {
    const pay = Object.assign(node("button", {}, [], { rect: { left: 30, top: 30, width: 40, height: 20 } }), { childNodes: [{ nodeType: 3, data: " Pay " }] });
    const wrapper = node("div", {}, [pay], { rect: { left: 20, top: 20, width: 80, height: 40 } });
    const named = node("p", { "data-doan-id": "note" }, [], { rect: { left: 20, top: 80, width: 80, height: 20 } });
    const frame = node("section", { "data-doan-frame": "cart", "data-doan-title": "Cart" }, [wrapper, named], { rect: { left: 10, top: 10, width: 200, height: 200 } });
    const canvas = fakeCanvas({ readyState: "complete", body: node("body", {}, [frame]) });
    const names: unknown[] = [];
    for (const target of [frame, wrapper, pay, named]) { click(canvas, target, { metaKey: true }); names.push((targetOf(ofType(canvas, "select").at(-1)) as { name?: string }).name); }
    expect(names).toEqual(["Cart", "div", "button “Pay”", "note"]);
  });
});

describe("canvasScript hover across a pick", () => {
  test("starting and ending a pick recomputes the hover with the pointer resting", () => {
    const { canvas, button } = nestedCanvas();
    const hover = () => ofType(canvas, "hover").at(-1)?.rect;
    canvas.fireWindow("pointermove", input({ target: button }));
    canvas.runFrame();
    expect(hover()).toEqual({ x: 10, y: 10, width: 300, height: 100 });
    canvas.fromParent({ type: "measure" });
    const document = (ofType(canvas, "layout").at(-1) as { document: string }).document;
    canvas.fromParent({ type: "pick-start", seq: 1, document });
    expect(hover()).toEqual({ x: 30, y: 30, width: 20, height: 10 });
    canvas.fromParent({ type: "pick-cancel", seq: 2, document });
    expect(hover()).toEqual({ x: 10, y: 10, width: 300, height: 100 });
    // Esc in a focused canvas ends the pick there too.
    canvas.fromParent({ type: "pick-start", seq: 3, document });
    canvas.fireWindow("keydown", input({ target: canvas.body, key: "Escape" }));
    expect(hover()).toEqual({ x: 10, y: 10, width: 300, height: 100 });
  });
});

// Select's text drag: a press on text that moves 4 screen px becomes a range the script holds.
describe("textDragState", () => {
  const start = { x: 100, y: 100 };
  test("stays a press under the threshold and becomes a drag at it, in screen px", () => {
    expect(textDragState("press", start, { x: 103.99, y: 100 }, 4)).toBe("press");
    expect(textDragState("press", start, { x: 104, y: 100 }, 4)).toBe("drag");
    expect(textDragState("press", start, { x: 100, y: 96 }, 4)).toBe("drag");
    // Diagonal distance, not either axis alone.
    expect(textDragState("press", start, { x: 102.9, y: 102.9 }, 4)).toBe("drag");
    expect(textDragState("press", start, { x: 102.8, y: 102.8 }, 4)).toBe("press");
  });

  test("a drag stays a drag back at its start", () => {
    expect(textDragState("drag", start, start, 4)).toBe("drag");
  });
});

describe("textBoundary", () => {
  // Frame flags of the start element and its ancestors, nearest first, up to body.
  test("is the innermost frame around the start", () => {
    expect(textBoundary([false, true, false, true], false)).toBe(1);
    expect(textBoundary([true], false)).toBe(0);
  });

  test("outside every frame is the start element itself, the note a click selects", () => {
    expect(textBoundary([false, false], false)).toBe(0);
  });

  test("a row holding frames, or the root, has no boundary", () => {
    expect(textBoundary([false, false], true)).toBeNull();
    expect(textBoundary([], false)).toBeNull();
  });
});

// The injected script cannot import, so it repeats the caps canvasMessage.ts drops a message over; a lower cap on the
// app's side would silently drop every message the script clipped to its own.
describe("message caps", () => {
  test("the script clips to the same caps the app's parser accepts", () => {
    const source = canvasScriptSource();
    // The bundler may print a literal as 1e5; Number reads either form.
    const value = (name: string) => Number(new RegExp(`const ${name} = ([0-9_.e]+);`).exec(source)?.[1]?.replaceAll("_", ""));
    const caps = { MAX_FRAMES, MAX_GOTOS, MAX_STRING, MAX_PROTOTYPE_MARK, MAX_SELECTOR, MAX_HTML, MAX_TEXT, MAX_VALUE, MAX_COPY_TEXT, MAX_TEXT_RECTS, MAX_FIND_MATCHES, MAX_FIND_RECTS, MAX_FIND_QUERY, MAX_SELECTIONS };
    expect(Object.fromEntries(Object.keys(caps).map(name => [name, value(name)]))).toEqual(caps);
  });
});

// The copy cap counts code points and never splits a surrogate pair (clipHtml is the code-point clip the script uses).
describe("copy text cap", () => {
  const CAP = 100_000;
  test("keeps exactly the cap, cuts one more, and keeps an astral character whole", () => {
    expect(clipHtml("a".repeat(CAP), CAP)).toEqual({ html: "a".repeat(CAP), truncated: false });
    expect(clipHtml("a".repeat(CAP + 1), CAP)).toEqual({ html: "a".repeat(CAP), truncated: true });
    expect(clipHtml(`${"a".repeat(CAP - 1)}😀😀`, CAP)).toEqual({ html: `${"a".repeat(CAP - 1)}😀`, truncated: true });
  });
});

// Text nodes, ranges and the selection for the text drag tests: each character is a 10 × 18 box on its text node's line,
// and document order is the order the fixture lists the text nodes in.
type Box = { left: number; top: number; width: number; height: number };
interface FakeText { nodeType: 3; data: string; parentElement: FakeNode; parentNode: FakeNode; box: Box; readonly isConnected: boolean }

function textCanvas() {
  const one = node("p", { "data-doan-id": "one" });
  const two = node("p", { "data-doan-id": "two" });
  const hero = node("section", { "data-doan-frame": "hero" }, [one, two]);
  const three = node("p", { "data-doan-id": "three" });
  const side = node("section", { "data-doan-frame": "side" }, [three]);
  const note = node("aside");
  const field = node("input");
  const editable = node("div", {}, [], { isContentEditable: true });
  const row = node("div", {}, [hero, side]);
  const header = node("header");
  const nested = node("iframe");
  const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [header, row, note, field, editable, nested]) });
  canvas.posted.length = 0;
  // A real window always has a width; the drag's end is also cut to the viewport.
  canvas.context.innerWidth = 800;
  const texts: FakeText[] = [];
  const text = (parent: FakeNode, data: string, left: number, top: number): FakeText => {
    const t: FakeText = { nodeType: 3, data, parentElement: parent, parentNode: parent, box: { left, top, width: data.length * 10, height: 18 }, get isConnected() { return parent.isConnected; } };
    texts.push(t);
    return t;
  };
  const tLead = text(header, "Lead", 0, -40);
  const t1 = text(one, "Hello world", 0, 0);
  const t2 = text(two, "Second line", 0, 30);
  const t3 = text(three, "Other frame", 300, 0);
  const tNote = text(note, "Note text", 0, 100);
  const tEdit = text(editable, "Edit me", 0, 200);
  const contains = (el: unknown, n: unknown): boolean => {
    for (let at = n as { parentElement?: unknown } | null; at; at = (at.parentElement ?? null) as { parentElement?: unknown } | null) if (at === el) return true;
    return false;
  };
  const textsIn = (el: unknown) => texts.filter(t => contains(el, t));
  // A boundary point as [text index, offset]; an element's offset 0 is before its first text, anything else after its last.
  const key = (n: unknown, o: number): [number, number] => {
    if ((n as { nodeType: number }).nodeType === 3) return [texts.indexOf(n as FakeText), o];
    const inside = textsIn(n);
    if (inside.length === 0) return [o === 0 ? -1 : texts.length, 0];
    return o === 0 ? [texts.indexOf(inside[0]!), 0] : [texts.indexOf(inside.at(-1)!), inside.at(-1)!.data.length];
  };
  const cmp = (a: [number, number], b: [number, number]) => a[0] !== b[0] ? Math.sign(a[0] - b[0]) : Math.sign(a[1] - b[1]);
  class FakeRange {
    startContainer: unknown = null; startOffset = 0; endContainer: unknown = null; endOffset = 0;
    get collapsed() { return cmp(key(this.startContainer, this.startOffset), key(this.endContainer, this.endOffset)) === 0; }
    get commonAncestorContainer() { return canvas.html; }
    setStart(n: unknown, o: number) { this.startContainer = n; this.startOffset = o; if (this.endContainer === null || cmp(key(n, o), key(this.endContainer, this.endOffset)) > 0) this.setEnd(n, o); }
    setEnd(n: unknown, o: number) { this.endContainer = n; this.endOffset = o; }
    selectNodeContents(n: FakeNode | FakeText) { this.startContainer = n; this.startOffset = 0; this.endContainer = n; this.endOffset = n.nodeType === 3 ? n.data.length : 1; }
    comparePoint(n: unknown, o: number) { const at = key(n, o); return cmp(at, key(this.startContainer, this.startOffset)) < 0 ? -1 : cmp(at, key(this.endContainer, this.endOffset)) > 0 ? 1 : 0; }
    intersectsNode(t: FakeText) { const i = texts.indexOf(t); return cmp([i, t.data.length], key(this.startContainer, this.startOffset)) > 0 && cmp([i, 0], key(this.endContainer, this.endOffset)) < 0; }
    private parts() {
      const [s, e] = [key(this.startContainer, this.startOffset), key(this.endContainer, this.endOffset)];
      return texts.flatMap((t, i) => i < s[0] || i > e[0] ? [] : [{ t, from: i === s[0] ? s[1] : 0, to: i === e[0] ? e[1] : t.data.length }]).filter(p => p.to > p.from);
    }
    toString() { return this.parts().map(p => p.t.data.slice(p.from, p.to)).join("\n"); }
    getClientRects() { return this.parts().map(p => ({ left: p.t.box.left + p.from * 10, top: p.t.box.top, width: (p.to - p.from) * 10, height: 18 })); }
  }
  // The sheets adopted while the selection was read, to see that user-select was forced only for the read.
  const sheetsAtRead: string[][] = [];
  const selection = {
    ranges: [] as FakeRange[],
    anchorNode: null as unknown, anchorOffset: 0, focusNode: null as unknown, focusOffset: 0,
    get rangeCount() { return selection.ranges.length; },
    removeAllRanges() { selection.ranges = []; selection.anchorNode = selection.focusNode = null; },
    // Set to make the next addRange throw, as a range from another document would.
    failAdd: false,
    addRange(r: FakeRange) { if (selection.failAdd) { selection.failAdd = false; throw new Error("addRange failed"); } selection.ranges.push(r); selection.anchorNode = r.startContainer; selection.anchorOffset = r.startOffset; selection.focusNode = r.endContainer; selection.focusOffset = r.endOffset; },
    setBaseAndExtent(a: unknown, ao: number, f: unknown, fo: number) { const r = new FakeRange(); r.setStart(a, ao); r.setEnd(f, fo); selection.ranges = [r]; selection.anchorNode = a; selection.anchorOffset = ao; selection.focusNode = f; selection.focusOffset = fo; },
    toString() { sheetsAtRead.push((doc.adoptedStyleSheets ?? []).map(sheet => sheet.text)); return selection.ranges.map(r => r.toString()).join(""); },
  };
  class FakeSheet { text = ""; replaceSync(value: string) { this.text = value; } }
  const doc = canvas.document as unknown as Record<string, unknown> & { adoptedStyleSheets: FakeSheet[] };
  doc.adoptedStyleSheets = [];
  canvas.context.CSSStyleSheet = FakeSheet;
  canvas.context.getSelection = () => selection;
  // The caret of a point over a text's line; `carets` overrides points off the text (padding, elements, nothing).
  const carets = new Map<string, { offsetNode: unknown; offset: number } | null>();
  doc.caretPositionFromPoint = (x: number, y: number) => {
    const own = carets.get(`${x},${y}`);
    if (own !== undefined) return own;
    const t = texts.find(t => y >= t.box.top && y < t.box.top + 18 && x >= t.box.left - 5 && x <= t.box.left + t.box.width + 5);
    return t ? { offsetNode: t, offset: Math.max(0, Math.min(t.data.length, Math.round((x - t.box.left) / 10))) } : null;
  };
  doc.createRange = () => new FakeRange();
  doc.createTreeWalker = (root: unknown) => {
    const list = texts.filter(t => contains(root, t));
    let at = -1;
    return { get currentNode() { return at < 0 ? root : list[at]; }, nextNode: () => list[++at] ?? null };
  };
  const pointAt = { el: one as unknown };
  doc.elementFromPoint = () => pointAt.el;
  const captured = new Set<number>();
  Object.assign(canvas.html, {
    setPointerCapture: (id: number) => { captured.add(id); },
    releasePointerCapture: (id: number) => { captured.delete(id); },
    hasPointerCapture: (id: number) => captured.has(id),
  });
  const ranges = () => ofType(canvas, "text-range");
  const ours = () => doc.adoptedStyleSheets.map(sheet => sheet.text);
  return { canvas, one, two, hero, three, side, note, field, editable, nested, row, tLead, t1, t2, t3, tNote, tEdit, selection, carets, captured, ranges, ours, sheetsAtRead, pointAt, doc };
}

describe("canvasScript text drag", () => {
  type T = ReturnType<typeof textCanvas>;
  // Screen px are the client px plus 1000, so a drag's 4 px count in screen px only.
  const at = (x: number, y: number, over: Partial<FakeEvent> = {}): Partial<FakeEvent> => ({ clientX: x, clientY: y, screenX: x + 1000, screenY: y + 1000, pointerId: 7, ...over });
  const down = (t: T, target: unknown, x: number, y: number, over: Partial<FakeEvent> = {}) => { const e = input({ target, type: "pointerdown", ...at(x, y, over) }); t.canvas.fireWindow("pointerdown", e); return e; };
  // The primary button is held unless a test says otherwise.
  const move = (t: T, x: number, y: number, over: Partial<FakeEvent> = {}) => t.canvas.fireWindow("pointermove", input({ target: t.canvas.html, ...at(x, y, { buttons: 1, ...over }) }));
  const up = (t: T, x: number, y: number) => t.canvas.fireWindow("pointerup", input({ target: t.canvas.html, ...at(x, y) }));
  // A drag over "Hello world" from before "world" (x 60) to after it (x 110).
  const dragWorld = (t: T) => { down(t, t.one, 60, 5); move(t, 80, 5); move(t, 110, 5); up(t, 110, 5); };
  const copyEvent = () => {
    const data = new Map<string, string>();
    const event = Object.assign(input({ target: null }), { clipboardData: { setData: (type: string, value: string) => data.set(type, value) }, immediate: false, stopImmediatePropagation() { event.immediate = true; } });
    return { event, data };
  };

  test("a press on text that moves 4 screen px posts the range's rects while dragging and its text once released", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 63, 5);
    expect(t.ranges()).toEqual([]);
    move(t, 110, 5);
    t.canvas.runFrame();
    const dragging = t.ranges();
    expect(dragging.length).toBeGreaterThan(0);
    expect(dragging.every(m => m.dragging === true && !("text" in m))).toBe(true);
    expect(dragging.at(-1)).toMatchObject({ document: expect.any(String), epoch: 0, rects: [{ x: 60, y: 0, width: 50, height: 18 }] });
    up(t, 110, 5);
    expect(t.ranges().at(-1)).toEqual({ type: "text-range", document: dragging[0]!.document, epoch: 0, press: dragging[0]!.press, dragging: false, rects: [{ x: 60, y: 0, width: 50, height: 18 }], text: "world" });
  });

  test("a still press stays a click that selects, and takes no pointer capture", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 62, 6);
    expect(t.captured.size).toBe(0);
    up(t, 62, 6);
    click(t.canvas, t.one);
    expect(t.ranges()).toEqual([]);
    expect(ofType(t.canvas, "select")).toHaveLength(1);
  });

  test("the click after a drag selects nothing and still reaches no canvas listener", () => {
    const t = textCanvas();
    dragWorld(t);
    const event = click(t.canvas, t.canvas.html);
    expect([event.prevented, event.stopped]).toEqual([true, true]);
    expect(ofType(t.canvas, "select")).toEqual([]);
    expect(ofType(t.canvas, "clear")).toEqual([]);
    // Only that one click: the next press's click selects again.
    down(t, t.one, 5, 5);
    up(t, 5, 5);
    click(t.canvas, t.one);
    expect(ofType(t.canvas, "select")).toHaveLength(1);
  });

  test("the press, mousedown and dblclick of a text drag stay blocked as every plain press is", () => {
    const t = textCanvas();
    const press = down(t, t.one, 60, 5);
    expect([press.prevented, press.stopped]).toEqual([true, true]);
    move(t, 110, 5);
    for (const type of ["mousedown", "dblclick"]) {
      const event = input({ target: t.one });
      t.canvas.fireWindow(type, event);
      expect([type, event.prevented, event.stopped]).toEqual([type, true, true]);
    }
    // No mouseup reaches the canvas: the prevented pointerdown keeps Chromium from sending it, and the script itself
    // listens for none, so one that did arrive would change nothing.
    expect(t.canvas.windowListeners.has("mouseup")).toBe(false);
    const before = t.canvas.posted.length;
    t.canvas.fireWindow("mouseup", input({ target: t.one }));
    expect(t.canvas.posted).toHaveLength(before);
  });

  test("takes the pointer capture on html once it becomes a drag and lets it go at the end", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    expect([...t.captured]).toEqual([7]);
    up(t, 110, 5);
    expect(t.captured.size).toBe(0);
  });

  test("starts only for a plain primary press with no pick", () => {
    for (const over of [{ button: 2 }, { button: 1 }, { metaKey: true }, { altKey: true }, { ctrlKey: true }, { shiftKey: true }, { isTrusted: false }]) {
      const t = textCanvas();
      down(t, t.one, 60, 5, over);
      move(t, 110, 5, over);
      t.canvas.runFrame();
      up(t, 110, 5);
      expect([over, t.ranges()]).toEqual([over, []]);
    }
    const t = textCanvas();
    t.canvas.fromParent({ type: "pick-start", seq: 1, document: (() => { t.canvas.fromParent({ type: "measure" }); return (ofType(t.canvas, "layout").at(-1) as { document: string }).document; })() });
    dragWorld(t);
    expect(t.ranges()).toEqual([]);
  });

  test("starts on a glyph either side of the caret and in the padding of the element that holds the text", () => {
    // x 64 lies in "o" (index 6) while the caret rounds to offset 6: the glyph after the caret.
    const t = textCanvas();
    down(t, t.one, 64, 5); move(t, 110, 5); up(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ text: "world" });
    // x 66 rounds to offset 7, and the glyph holding it is before the caret.
    const u = textCanvas();
    down(u, u.one, 66, 5); move(u, 110, 5); up(u, 110, 5);
    expect(u.ranges().at(-1)).toMatchObject({ text: "orld" });
    // Below the line, in the paragraph's own padding: the caret is its text and the press lands on the paragraph.
    const v = textCanvas();
    v.carets.set("60,25", { offsetNode: v.t1, offset: 6 });
    down(v, v.one, 60, 25); move(v, 110, 5); up(v, 110, 5);
    expect(v.ranges().at(-1)).toMatchObject({ text: "world" });
  });

  test("does not start off the text: a frame's background, another element's caret, a field, editable text", () => {
    const t = textCanvas();
    // Over the frame's background the caret is the nearest text, but neither its glyph nor its element is under the press.
    t.carets.set("60,25", { offsetNode: t.t1, offset: 6 });
    down(t, t.hero, 60, 25); move(t, 110, 5); up(t, 110, 5);
    t.carets.set("5,300", { offsetNode: t.field, offset: 2 });
    down(t, t.field, 5, 300); move(t, 110, 5); up(t, 110, 5);
    down(t, t.editable, 20, 205); move(t, 60, 205); up(t, 60, 205);
    t.carets.set("5,400", null);
    down(t, t.canvas.body, 5, 400); move(t, 110, 5); up(t, 110, 5);
    expect(t.ranges()).toEqual([]);
  });

  test("keeps the range inside the start's innermost frame", () => {
    const t = textCanvas();
    // From "Second" (frame hero) across into frame side: the range ends at the end of hero.
    down(t, t.two, 0, 35); move(t, 40, 35); move(t, 350, 5); up(t, 350, 5);
    expect(t.ranges().at(-1)).toMatchObject({ text: "Hello world\nSecond line".slice(12) });
    // Backwards out of hero's top: it starts at hero's start.
    const u = textCanvas();
    down(u, u.two, 60, 35); move(u, 20, 35); move(u, 5, -35); up(u, 5, -35);
    expect(u.ranges().at(-1)).toMatchObject({ text: "Hello world\nSecond" });
  });

  test("outside every frame the range stays in the note it started in", () => {
    const t = textCanvas();
    down(t, t.note, 50, 105); move(t, 90, 105);
    // Back over a frame's text, which comes before the note: the range runs to the note's start.
    move(t, 110, 5); up(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ text: "Note " });
  });

  test("a point with no caret keeps the last end", () => {
    const t = textCanvas();
    t.carets.set("500,500", null);
    down(t, t.one, 60, 5); move(t, 110, 5); move(t, 500, 500); up(t, 500, 500);
    expect(t.ranges().at(-1)).toMatchObject({ text: "world" });
  });

  test("a drag back to its start is no range, and its click still selects nothing", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5); move(t, 110, 5); move(t, 60, 5); up(t, 60, 5);
    expect(t.ranges().at(-1)).toEqual(expect.objectContaining({ dragging: false, rects: [] }));
    expect(t.ranges().at(-1)).not.toHaveProperty("text");
    click(t.canvas, t.canvas.html);
    expect(ofType(t.canvas, "select")).toEqual([]);
  });

  test("reads the text with user-select forced on for that read only, and puts back the canvas's own selection", () => {
    const t = textCanvas();
    t.selection.setBaseAndExtent(t.t2, 4, t.t2, 1);
    dragWorld(t);
    expect(t.sheetsAtRead.at(-1)).toEqual(["*{user-select:text!important}"]);
    expect(t.ours()).toEqual([]);
    expect([t.selection.anchorNode, t.selection.anchorOffset, t.selection.focusNode, t.selection.focusOffset]).toEqual([t.t2, 4, t.t2, 1]);
  });

  test("shows the text cursor through the drag only", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    expect(t.ours()).toEqual([]);
    move(t, 110, 5);
    expect(t.ours()).toEqual(["*{cursor:text!important}"]);
    up(t, 110, 5);
    expect(t.ours()).toEqual([]);
  });

  test("hides the hover through the drag and posts it again at the release with the pointer resting", () => {
    const t = textCanvas();
    t.canvas.fireWindow("pointermove", input({ target: t.one, ...at(5, 5) }));
    t.canvas.runFrame();
    expect(ofType(t.canvas, "hover").at(-1)).toMatchObject({ rect: expect.any(Object) });
    down(t, t.one, 60, 5); move(t, 110, 5); t.canvas.runFrame();
    expect(ofType(t.canvas, "hover").at(-1)).toMatchObject({ rect: null });
    const before = ofType(t.canvas, "hover").length;
    t.pointAt.el = t.one;
    up(t, 110, 5);
    // The same element as before the drag: the dedupe value was emptied, so it is posted again without a move.
    expect(ofType(t.canvas, "hover").length).toBe(before + 1);
    expect(ofType(t.canvas, "hover").at(-1)).toMatchObject({ rect: expect.any(Object) });
  });

  test("pointercancel, a lost capture and blur end the drag keeping the range so far", () => {
    for (const end of ["pointercancel", "lostpointercapture", "blur"]) {
      const t = textCanvas();
      down(t, t.one, 60, 5); move(t, 110, 5);
      t.canvas.fireWindow(end, input({ target: t.canvas.html, ...at(110, 5) }));
      expect([end, t.ranges().at(-1)]).toEqual([end, expect.objectContaining({ dragging: false, text: "world" })]);
      expect(t.captured.size).toBe(0);
      // A move after the end makes no range of its own.
      const count = t.ranges().length;
      move(t, 20, 5); t.canvas.runFrame();
      expect(t.ranges()).toHaveLength(count);
    }
  });

  test("clear-text ends the drag and drops the range; later messages carry its epoch and an older one changes nothing", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5); move(t, 110, 5);
    t.canvas.fromParent({ type: "clear-text", epoch: 3 });
    expect(t.captured.size).toBe(0);
    expect(t.ours()).toEqual([]);
    const count = t.ranges().length;
    move(t, 20, 5); up(t, 20, 5); t.canvas.runFrame();
    expect(t.ranges()).toHaveLength(count);
    t.canvas.fromParent({ type: "clear-text", epoch: 2 });
    dragWorld(t);
    expect(t.ranges().at(-1)).toMatchObject({ epoch: 3, text: "world" });
    // An older or malformed clear does not drop it.
    for (const epoch of [3, 2, "4", -1]) t.canvas.fromParent({ type: "clear-text", epoch });
    const { event, data } = copyEvent();
    t.canvas.fireWindow("copy", event);
    expect(data.get("text/plain")).toBe("world");
  });

  test("a pick start drops the range and ends a drag", () => {
    const t = textCanvas();
    dragWorld(t);
    t.canvas.fromParent({ type: "measure" });
    const document = (ofType(t.canvas, "layout").at(-1) as { document: string }).document;
    t.canvas.fromParent({ type: "pick-start", seq: 1, document });
    const { event, data } = copyEvent();
    t.canvas.fireWindow("copy", event);
    expect(data.size).toBe(0);
  });

  test("the next primary press drops the range at once, ⌥ and ⌘ included; a right or Ctrl press keeps it", () => {
    for (const over of [{ button: 2 }, { ctrlKey: true }]) {
      const t = textCanvas();
      dragWorld(t);
      const count = t.ranges().length;
      down(t, t.two, 5, 35, over);
      expect([over, t.ranges()]).toEqual([over, expect.any(Array)]);
      expect(t.ranges()).toHaveLength(count);
    }
    for (const over of [{}, { altKey: true }, { metaKey: true }]) {
      const t = textCanvas();
      dragWorld(t);
      down(t, t.hero, 500, 500, over);
      expect([over, t.ranges().at(-1)]).toEqual([over, expect.objectContaining({ dragging: false, rects: [] })]);
    }
  });

  test("the canvas's copy event takes the released text as plain text only; without a range it is left alone", () => {
    const t = textCanvas();
    const none = copyEvent();
    t.canvas.fireWindow("copy", none.event);
    expect([none.event.prevented, none.data.size]).toEqual([false, 0]);
    dragWorld(t);
    const { event, data } = copyEvent();
    t.canvas.fireWindow("copy", event);
    expect([...data]).toEqual([["text/plain", "world"]]);
    expect([event.prevented, event.immediate]).toEqual([true, true]);
  });

  test("text-point moves the end of a drag to where the pointer now is over the board", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5); move(t, 80, 5);
    // The board panned under a resting pointer: the app sends the new point in viewport px, as the wheel gave it
    // (scrollY is 40, which the point must not lose again).
    t.canvas.fromParent({ type: "text-point", epoch: 0, x: 40, y: 35 });
    up(t, 40, 35);
    expect(t.ranges().at(-1)).toMatchObject({ text: "Hello world\nSecond line".slice(6, 16) });
  });

  test("text-point outside a drag changes nothing", () => {
    const t = textCanvas();
    dragWorld(t);
    const count = t.ranges().length;
    t.canvas.fromParent({ type: "text-point", epoch: 0, x: 40, y: 35 });
    t.canvas.runFrame();
    expect(t.ranges()).toHaveLength(count);
  });

  test("text-point with an epoch other than the last clear-text changes nothing", () => {
    const t = textCanvas();
    t.canvas.fromParent({ type: "clear-text", epoch: 3 });
    down(t, t.one, 60, 5); move(t, 80, 5);
    for (const epoch of [2, 4]) t.canvas.fromParent({ type: "text-point", epoch, x: 40, y: 35 });
    up(t, 40, 75);
    expect(t.ranges().at(-1)).toMatchObject({ epoch: 3, text: "wo" });
  });

  // A pointerup lost outside the frame before the capture was taken leaves a press behind; a later move with no button
  // held must not turn it into a drag.
  test("a press does not become a drag on a move with no primary button held", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 110, 5, { buttons: 0 });
    t.canvas.runFrame();
    move(t, 120, 5);
    t.canvas.runFrame();
    expect(t.ranges()).toEqual([]);
    expect(t.captured.size).toBe(0);
    expect(t.ours()).toEqual([]);
    click(t.canvas, t.one);
    expect(ofType(t.canvas, "select")).toHaveLength(1);
  });

  // With another button still held, the primary release comes as a move, not a pointerup; past the area's edge the app
  // hears nothing until the pointer moves again, so the canvas's own end is what stops the edge pan.
  test("a drag ends at a move with the primary button up while another button is held", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    move(t, 110, 5, { buttons: 3 });
    move(t, 110, 5, { buttons: 2 });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "world" });
    expect(t.captured.size).toBe(0);
    const before = t.ranges().length;
    move(t, 20, 5, { buttons: 2 });
    t.canvas.runFrame();
    expect(t.ranges()).toHaveLength(before);
  });

  // ⌥ passes through only outside a drag: one pressed late during a Select drag is still the drag's.
  test("an ⌥ right press during a drag is held from the canvas too, and the drag still ends at the primary-up move", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    const menu = input({ target: t.one, button: 2, buttons: 3, altKey: true, ...at(110, 5) });
    t.canvas.fireWindow("contextmenu", menu);
    expect([menu.prevented, menu.stopped]).toEqual([true, true]);
    expect(ofType(t.canvas, "context")).toEqual([]);
    move(t, 110, 5, { buttons: 2, altKey: true });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "world" });
    expect(t.captured.size).toBe(0);
  });

  // A Ctrl press is the menu's own press, not a drag: it starts no range, and its held button does not hold the menu.
  test("a Ctrl press on text starts no drag, and its contextmenu with the button still down asks for the menu", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5, { ctrlKey: true, buttons: 1 });
    move(t, 110, 5, { ctrlKey: true });
    t.canvas.runFrame();
    const menu = input({ target: t.one, button: 0, buttons: 1, ctrlKey: true, ...at(110, 5) });
    t.canvas.fireWindow("contextmenu", menu);
    expect(menu.prevented).toBe(true);
    expect(t.ranges()).toEqual([]);
    expect(t.captured.size).toBe(0);
    expect(ofType(t.canvas, "select")).toHaveLength(1);
    expect(ofType(t.canvas, "context")).toHaveLength(1);
  });

  // A Ctrl-click's contextmenu during a drag is a held primary drag's, like a right press's.
  test("a contextmenu with the primary button down during a drag asks for no menu, Ctrl included", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    const menu = input({ target: t.one, button: 0, buttons: 1, ctrlKey: true, ...at(110, 5) });
    t.canvas.fireWindow("contextmenu", menu);
    expect(menu.prevented).toBe(true);
    expect(ofType(t.canvas, "context")).toEqual([]);
    expect(ofType(t.canvas, "select")).toEqual([]);
  });

  // The board menu waits for no drag: a right press mid-drag opens nothing and the primary release still ends it.
  test("a right press during a drag selects nothing, asks for no menu, and the drag still ends at the primary-up move", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    const menu = input({ target: t.one, button: 2, buttons: 3, ...at(110, 5) });
    t.canvas.fireWindow("contextmenu", menu);
    expect(menu.prevented).toBe(true);
    expect(ofType(t.canvas, "context")).toEqual([]);
    expect(ofType(t.canvas, "select")).toEqual([]);
    move(t, 110, 5, { buttons: 2 });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "world" });
    expect(t.captured.size).toBe(0);
  });

  test("the click ending a drag during which a pick started picks nothing; the next click picks", () => {
    const t = textCanvas();
    t.canvas.fromParent({ type: "measure" });
    const document = (ofType(t.canvas, "layout").at(-1) as { document: string }).document;
    down(t, t.one, 60, 5); move(t, 110, 5);
    t.canvas.fromParent({ type: "pick-start", seq: 1, document });
    up(t, 110, 5);
    click(t.canvas, t.one);
    expect(ofType(t.canvas, "picked")).toEqual([]);
    click(t.canvas, t.one);
    expect(ofType(t.canvas, "picked")).toHaveLength(1);
  });

  test("a read that throws still removes the user-select sheet and puts back the canvas's selection", () => {
    const t = textCanvas();
    t.selection.setBaseAndExtent(t.t2, 4, t.t2, 1);
    down(t, t.one, 60, 5); move(t, 110, 5);
    t.selection.failAdd = true;
    expect(() => up(t, 110, 5)).toThrow("addRange failed");
    expect(t.ours()).toEqual([]);
    expect([t.selection.anchorNode, t.selection.anchorOffset, t.selection.focusNode, t.selection.focusOffset]).toEqual([t.t2, 4, t.t2, 1]);
  });

  test("posts the rects again after a layout, and drops the range when its text left the document", () => {
    const t = textCanvas();
    dragWorld(t);
    const count = t.ranges().length;
    t.canvas.trigger("ResizeObserver");
    t.canvas.runFrame();
    expect(t.ranges()).toHaveLength(count + 1);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, rects: [{ x: 60, y: 0, width: 50, height: 18 }] });
    expect(t.ranges().at(-1)).not.toHaveProperty("text");
    t.one.isConnected = false;
    t.canvas.trigger("ResizeObserver");
    t.canvas.runFrame();
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, rects: [] });
  });

  // The app's visible canvas area in iframe viewport px, edges included: "Hello world" shows up to x 80.
  const area = (t: T, over: Record<string, unknown> = {}) => t.canvas.fromParent({ type: "text-area", x: 0, y: 0, width: 80, height: 500, ...over });

  test("a drag's own moves end at the app's visible area, so a release past it copies only the text shown", () => {
    const t = textCanvas();
    area(t);
    down(t, t.one, 60, 5);
    move(t, 80, 5);
    move(t, 110, 5);
    up(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  test("text-point ends at the visible area too", () => {
    const t = textCanvas();
    area(t);
    down(t, t.one, 60, 5);
    move(t, 70, 5);
    t.canvas.fromParent({ type: "text-point", epoch: 0, x: 110, y: 5 });
    t.canvas.fromParent({ type: "text-release", epoch: 0 });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  test("the visible area is in viewport px: its bottom just under the second line keeps a drag onto that line (scrollY is 40)", () => {
    const t = textCanvas();
    area(t, { width: 500, height: 35 });
    down(t, t.one, 60, 5);
    move(t, 40, 33);
    up(t, 40, 33);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "world\nSeco" });
  });

  // The app's board point for a spot on screen: the board draws the viewport, so it is the viewport point there.
  test("the real wheel path and the edge pan both end the range on the line shown under the pointer (scrollY is 40)", () => {
    for (const path of ["wheel", "edge"] as const) {
      const t = textCanvas();
      down(t, t.one, 60, 5);
      move(t, 80, 5);
      t.canvas.runFrame();
      // Over the second line as the board draws it: its text box is at viewport y 30.
      const line = { x: 40, y: 30 + 5 };
      if (path === "wheel") {
        t.canvas.fireWindow("wheel", wheelEvent({ target: t.two, clientX: line.x, clientY: line.y, deltaY: 10 }));
        const wheel = ofType(t.canvas, "wheel").at(-1)!;
        // The app answers a wheel pan with the wheel's own point, as CanvasController.wheel does.
        t.canvas.fromParent({ type: "text-point", epoch: 0, x: wheel.x, y: wheel.y });
      } else t.canvas.fromParent({ type: "text-edge", epoch: 0, ...line });
      t.canvas.fromParent({ type: "text-release", epoch: 0 });
      expect([path, t.ranges().at(-1)?.text]).toEqual([path, "world\nSeco"]);
    }
  });

  test("text-edge ends at the visible area, and does nothing outside a drag, with another epoch or with a bad point", () => {
    const t = textCanvas();
    area(t);
    t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 110, y: 5 });
    expect(t.ranges()).toEqual([]);
    down(t, t.one, 60, 5);
    move(t, 70, 5);
    for (const bad of [{ epoch: 1 }, { x: Number.NaN }, { y: "5" }]) t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 20, y: 5, ...bad });
    t.canvas.runFrame();
    expect(t.ranges().at(-1)).toMatchObject({ dragging: true, rects: [{ x: 60, y: 0, width: 10, height: 18 }] });
    t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 110, y: 5 });
    t.canvas.fromParent({ type: "text-release", epoch: 0 });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  test("a text-edge naming an earlier press leaves the next drag's end alone", () => {
    const t = textCanvas();
    dragWorld(t);
    const first = t.ranges().at(-1)?.press;
    down(t, t.one, 60, 5);
    move(t, 80, 5);
    t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 110, y: 5, press: first });
    up(t, 80, 5);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  // A canvas smaller than the app's area: beside or below it there is no caret, so the end is the nearest point the canvas
  // shows. The viewport is 95 × 40 px here, so the second line ("Second line", y 30) shows up to x 94.
  test("beside a canvas narrower and shorter than the visible area, own moves and text-edge end on the last text it shows", () => {
    for (const path of ["move", "edge"] as const) {
      const t = textCanvas();
      t.canvas.context.innerWidth = 95;
      t.canvas.context.innerHeight = 40;
      area(t, { width: 500, height: 500 });
      down(t, t.one, 60, 5);
      move(t, 80, 5);
      if (path === "move") move(t, 300, 499);
      else t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 300, y: 499 });
      t.canvas.fromParent({ type: "text-release", epoch: 0 });
      expect([path, t.ranges().at(-1)?.text]).toEqual([path, "world\nSecond li"]);
    }
  });

  // The board can pan a canvas wholly out of the app's area: then no point the area shows is on the canvas.
  test("a text-edge while the visible area misses the canvas's viewport keeps the range's end", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 80, 5);
    // Left of the viewport: cut to it, the end would be the caret at x 0.
    area(t, { x: -1100, width: 799 });
    t.canvas.fromParent({ type: "text-edge", epoch: 0, x: -301, y: 5 });
    move(t, 30, 5);
    t.canvas.fromParent({ type: "text-release", epoch: 0 });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  test("a malformed text-area is ignored, and the last good one stays", () => {
    const t = textCanvas();
    area(t);
    for (const over of [{ x: Number.NaN }, { width: -1 }, { height: "5" }, { y: Number.POSITIVE_INFINITY }]) area(t, { width: 200, ...over });
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    up(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ text: "wo" });
  });

  // The board draws the iframe's viewport, so what the app compares with the screen is in viewport px, as the range's
  // rects are (scrollY is 40).
  test("a dragging range carries its boundary's box in viewport px, as its rects, where the app's edge pan stops; the released range does not", () => {
    const t = textCanvas();
    t.hero.rect = { left: 0, top: -10, width: 400, height: 120 };
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    expect(t.ranges().at(-1)).toMatchObject({ dragging: true, rects: [{ x: 60, y: 0, width: 50, height: 18 }], bounds: { x: 0, y: -10, width: 400, height: 120 } });
    up(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "world" });
    expect(t.ranges().at(-1)).not.toHaveProperty("bounds");
  });

  // The app's ⌘Tab: the canvas hears no blur and keeps its capture, so only the app can end the drag.
  test("text-release with no point ends a Select drag as a release: the range and its text stay, and later moves extend nothing", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 80, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    t.canvas.fromParent({ type: "text-release", epoch: 0 });
    expect(t.ranges().at(-1)).toEqual({ type: "text-range", document: expect.any(String), epoch: 0, press: expect.any(Number), dragging: false, rects: [{ x: 60, y: 0, width: 50, height: 18 }], text: "world" });
    expect(t.captured.size).toBe(0);
    const count = t.ranges().length;
    move(t, 20, 5);
    t.canvas.runFrame();
    up(t, 20, 5);
    expect(t.ranges()).toHaveLength(count);
  });

  test("each press's range reports carry its own press id", () => {
    const t = textCanvas();
    dragWorld(t);
    const first = t.ranges().at(-1)?.press;
    down(t, t.one, 60, 5);
    move(t, 80, 5);
    t.canvas.runFrame();
    const second = t.ranges().at(-1)?.press;
    expect([typeof first, typeof second]).toEqual(["number", "number"]);
    expect(second).not.toBe(first);
    expect(t.ranges().filter(m => m.dragging === true).every(m => m.press === second)).toBe(true);
  });

  // The app heard the button up (buttons=0) before the canvas's last report and sent an end for the drag it knew.
  test("a text-release naming an earlier press leaves the next press alone", () => {
    const t = textCanvas();
    dragWorld(t);
    const first = t.ranges().at(-1)?.press;
    down(t, t.one, 60, 5);
    move(t, 70, 5);
    t.canvas.fromParent({ type: "text-release", epoch: 0, press: first });
    move(t, 80, 5);
    up(t, 80, 5);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  test("a text-release naming the held press ends it; one with a malformed press does nothing", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 80, 5);
    t.canvas.runFrame();
    const press = t.ranges().at(-1)?.press as number;
    for (const bad of [-1, 1.5, "1", null]) t.canvas.fromParent({ type: "text-release", epoch: 0, press: bad });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: true });
    t.canvas.fromParent({ type: "text-release", epoch: 0, press });
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  test("text-release ends a Select press still under 4 px, so the moves after it start no drag", () => {
    const t = textCanvas();
    down(t, t.one, 60, 5);
    move(t, 61, 5);
    t.canvas.fromParent({ type: "text-release", epoch: 0 });
    move(t, 110, 5);
    t.canvas.runFrame();
    up(t, 110, 5);
    expect(t.ranges()).toEqual([]);
  });

  test("a text-release from before the canvas's last clear leaves a Select drag alone", () => {
    const t = textCanvas();
    t.canvas.fromParent({ type: "clear-text", epoch: 1 });
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    t.canvas.fromParent({ type: "text-release", epoch: 0 });
    move(t, 80, 5);
    t.canvas.runFrame();
    expect(t.ranges().at(-1)).toMatchObject({ dragging: true, rects: [{ x: 60, y: 0, width: 20, height: 18 }] });
  });
});

// Hand's text drag: the app's drag layer takes the press, asks the canvas whether it is on text, then drives the drag.
// Points are the app's board px, the iframe's viewport px, as the app sends them (scrollY is 40); `sx`/`sy` are the app's
// own px, in which the 4 px count.
describe("canvasScript Hand text drag", () => {
  type T = ReturnType<typeof textCanvas>;
  const hits = (t: T) => ofType(t.canvas, "text-hit");
  const textAt = (t: T, x: number, y: number, probe = 1) => t.canvas.fromParent({ type: "text-at", x, y, probe });
  const press = (t: T, x: number, y: number, over: Record<string, unknown> = {}) => t.canvas.fromParent({ type: "text-press", epoch: 0, x, y, sx: x + 500, sy: y + 500, probe: 1, ...over });
  const moveTo = (t: T, x: number, y: number, over: Record<string, unknown> = {}) => t.canvas.fromParent({ type: "text-move", epoch: 0, x, y, sx: x + 500, sy: y + 500, ...over });
  const releaseAt = (t: T, x: number, y: number, over: Record<string, unknown> = {}) => t.canvas.fromParent({ type: "text-release", epoch: 0, x, y, ...over });
  const lastLineTop = (t: T) => (t.ranges().at(-1)?.rects as { y: number }[]).at(-1)?.y;
  const copyText = (t: T) => {
    const data = new Map<string, string>();
    const event = Object.assign(input({ target: null }), { clipboardData: { setData: (type: string, value: string) => data.set(type, value) }, stopImmediatePropagation() {} });
    t.canvas.fireWindow("copy", event);
    return data.get("text/plain") ?? null;
  };

  test("text-at answers, by its probe, whether a Select press there would start a text drag", () => {
    const t = textCanvas();
    textAt(t, 60, 5, 1);
    // The paragraph's own padding below its line.
    t.carets.set("60,25", { offsetNode: t.t1, offset: 6 });
    textAt(t, 60, 25, 2);
    // The frame's background: the nearest caret is the paragraph's text, but neither its glyph nor its element is there.
    t.pointAt.el = t.hero;
    textAt(t, 60, 25, 3);
    t.pointAt.el = t.field;
    t.carets.set("5,300", { offsetNode: t.field, offset: 2 });
    textAt(t, 5, 300, 4);
    t.pointAt.el = t.canvas.body;
    t.carets.set("5,400", null);
    textAt(t, 5, 400, 5);
    expect(hits(t).map(m => [m.probe, m.hit])).toEqual([[1, true], [2, true], [3, false], [4, false], [5, false]]);
    expect(hits(t).every(m => typeof m.document === "string" && m.document !== "")).toBe(true);
    expect(t.ranges()).toEqual([]);
  });

  test("a text-press on text that moves 4 app px posts the range while dragging and its text on release", () => {
    const t = textCanvas();
    press(t, 60, 5);
    expect(hits(t)).toEqual([expect.objectContaining({ probe: 1, hit: true })]);
    moveTo(t, 63, 5);
    t.canvas.runFrame();
    expect(t.ranges()).toEqual([]);
    moveTo(t, 110, 5);
    t.canvas.runFrame();
    expect(t.ranges().at(-1)).toMatchObject({ dragging: true, epoch: 0, rects: [{ x: 60, y: 0, width: 50, height: 18 }] });
    releaseAt(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, rects: [{ x: 60, y: 0, width: 50, height: 18 }], text: "world" });
    expect(copyText(t)).toBe("world");
    // The app's layer holds the pointer and the cursor: the canvas takes no capture and adopts no cursor sheet.
    expect(t.captured.size).toBe(0);
    expect(t.ours()).toEqual([]);
    expect(ofType(t.canvas, "select")).toEqual([]);
  });

  test("a text-press that moves less than 4 app px is released with no range and selects nothing", () => {
    const t = textCanvas();
    press(t, 60, 5);
    moveTo(t, 62, 6);
    releaseAt(t, 62, 6);
    t.canvas.runFrame();
    expect(t.ranges()).toEqual([]);
    expect(ofType(t.canvas, "select")).toEqual([]);
  });

  test("a text-press off the text answers no hit and its moves make no range", () => {
    const t = textCanvas();
    t.pointAt.el = t.hero;
    t.carets.set("60,25", { offsetNode: t.t1, offset: 6 });
    press(t, 60, 25);
    expect(hits(t)).toEqual([expect.objectContaining({ probe: 1, hit: false })]);
    moveTo(t, 110, 5);
    t.canvas.runFrame();
    releaseAt(t, 110, 5);
    expect(t.ranges()).toEqual([]);
  });

  test("a text-press or text-move with an epoch other than the last clear-text starts and extends nothing", () => {
    const t = textCanvas();
    t.canvas.fromParent({ type: "clear-text", epoch: 2 });
    press(t, 60, 5, { epoch: 1 });
    expect(hits(t)).toEqual([expect.objectContaining({ probe: 1, hit: false })]);
    moveTo(t, 110, 5, { epoch: 2 });
    t.canvas.runFrame();
    expect(t.ranges()).toEqual([]);
    press(t, 60, 5, { epoch: 2, probe: 2 });
    moveTo(t, 110, 5, { epoch: 1 });
    t.canvas.runFrame();
    expect(t.ranges()).toEqual([]);
    moveTo(t, 110, 5, { epoch: 2 });
    releaseAt(t, 110, 5, { epoch: 2 });
    expect(t.ranges().at(-1)).toMatchObject({ epoch: 2, text: "world" });
  });

  test("text-edge carries a Hand drag's end when the board moves under the pointer", () => {
    const t = textCanvas();
    press(t, 60, 5);
    moveTo(t, 80, 5);
    t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 40, y: 35 });
    releaseAt(t, 40, 35);
    expect(t.ranges().at(-1)).toMatchObject({ text: "Hello world\nSecond line".slice(6, 16) });
  });

  // One Hand drag whose end comes by turns from the edge pan, a layer move and a wheel over the layer: every point is
  // the app's, so all keep to the line under the pointer (the second, at viewport y 30).
  test("one Hand drag keeps its end on the same line across an edge step, a move, a layer wheel and the release", () => {
    const t = textCanvas();
    press(t, 60, 5);
    moveTo(t, 80, 5);
    const lines: (number | undefined)[] = [];
    t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 40, y: 35 });
    t.canvas.runFrame();
    lines.push(lastLineTop(t));
    moveTo(t, 39, 35);
    t.canvas.runFrame();
    lines.push(lastLineTop(t));
    t.canvas.fromParent({ type: "text-edge", epoch: 0, x: 38, y: 35 });
    t.canvas.runFrame();
    lines.push(lastLineTop(t));
    releaseAt(t, 38, 35);
    lines.push(lastLineTop(t));
    expect(lines).toEqual([30, 30, 30, 30]);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "world\nSeco" });
  });

  test("a Hand drag's text-move ends at the app's visible area", () => {
    const t = textCanvas();
    t.canvas.fromParent({ type: "text-area", x: 0, y: 0, width: 80, height: 500 });
    press(t, 60, 5);
    moveTo(t, 110, 5);
    releaseAt(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "wo" });
  });

  test("clear-text ends a Hand drag; a later text-move or text-release makes no range", () => {
    const t = textCanvas();
    press(t, 60, 5);
    moveTo(t, 110, 5);
    t.canvas.fromParent({ type: "clear-text", epoch: 1 });
    const count = t.ranges().length;
    moveTo(t, 20, 5, { epoch: 1 });
    releaseAt(t, 20, 5, { epoch: 1 });
    t.canvas.runFrame();
    expect(t.ranges()).toHaveLength(count);
    expect(copyText(t)).toBeNull();
  });

  test("the canvas's own pointer events leave a Hand drag alone", () => {
    const t = textCanvas();
    press(t, 60, 5);
    moveTo(t, 110, 5);
    t.canvas.runFrame();
    t.canvas.fireWindow("pointerup", input({ target: t.canvas.html, clientX: 20, clientY: 5, screenX: 1020, screenY: 1005, pointerId: 1 }));
    t.canvas.fireWindow("pointercancel", input({ target: t.canvas.html, clientX: 20, clientY: 5, screenX: 1020, screenY: 1005, pointerId: 1 }));
    expect(t.ranges().at(-1)).toMatchObject({ dragging: true });
    releaseAt(t, 110, 5);
    expect(t.ranges().at(-1)).toMatchObject({ dragging: false, text: "world" });
  });
});

interface LinkPlacement {
  name: string;
  html: string;
  frames: { id: string; prototype: string | null }[];
  gotos: { value: string; frames: string[] }[];
}

const links = JSON.parse(readFileSync(new URL("../../../schema/fixtures/prototype-links/cases.json", import.meta.url), "utf8")) as { placements: LinkPlacement[] };
const frameTree = JSON.parse(readFileSync(new URL("../../../schema/fixtures/frame-tree/html-cases.json", import.meta.url), "utf8")) as { cases: { name: string; html: string; frames: { id: string; parent: number | null }[] }[] };

type BoardFrame = { id: string; prototype?: string; cut?: true; parent?: number };
type BoardLayout = { type: "layout"; frames: BoardFrame[]; gotos: { value: string; frame?: number }[]; truncated: boolean };

// One Electron serves every real-DOM block in this file, so these hooks are the file's. Each helper step is bounded
// at 15 s, so a step that hangs fails by its own name before the 60 s test limit.
let dom: ElectronDom;
beforeAll(async () => { dom = await launchElectronDom(); }, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

// The board's frames and links in a real DOM, the script running first as the board's injection puts it.
describe("layout frames and links in a real DOM", { timeout: 60_000 }, () => {

  const layoutOf = async (body: string): Promise<BoardLayout> => {
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body>${body}</body></html>`);
    const layouts = (await dom.flush(frame)).filter((message): message is BoardLayout => (message as { type?: unknown }).type === "layout");
    expect(layouts.length).toBeGreaterThan(0);
    const last = layouts.at(-1)!;
    return { ...last, frames: last.frames.map(({ id, prototype, cut, parent }) => ({ id, ...(prototype === undefined ? {} : { prototype }), ...(cut === undefined ? {} : { cut }), ...(parent === undefined ? {} : { parent }) })) };
  };
  // A link's enclosing frames, outermost first, by its innermost frame and the frames' parents.
  const chain = (layout: BoardLayout, index: number | undefined): string[] => {
    const ids: string[] = [];
    for (let at = index; at !== undefined; at = layout.frames[at]!.parent) ids.unshift(layout.frames[at]!.id);
    return ids;
  };

  describe("link placements of the shared fixture", () => {
    test.each(links.placements)("$name", async ({ html, frames, gotos }) => {
      const layout = await layoutOf(html);
      // An ID over 200 units is cut for the list and marked `cut`, so the frame cannot play; its mark stays.
      expect(layout.frames.map(({ id, prototype, cut }) => ({ id, ...(prototype === undefined ? {} : { prototype }), ...(cut === undefined ? {} : { cut }) }))).toEqual(
        frames.map(({ id, prototype }) => ({ id: clipText(id, 200), ...(prototype === null ? {} : { prototype }), ...(id.length > 200 ? { cut: true } : {}) })));
      const reported = gotos.filter(goto => goto.value.length <= 200);
      expect(layout.gotos.map(goto => goto.value)).toEqual(reported.map(goto => goto.value));
      expect(layout.gotos.map(goto => chain(layout, goto.frame))).toEqual(reported.map(goto => goto.frames.map(id => clipText(id, 200))));
      expect(layout.truncated).toBe(frames.some(frame => frame.id.length > 200));
    });
  });

  describe("frame parents of the shared fixture", () => {
    test.each(frameTree.cases)("$name", async ({ html, frames }) => {
      const layout = await layoutOf(html);
      expect(layout.frames.map(({ id, parent }) => ({ id, parent: parent ?? null }))).toEqual(frames);
    });
  });

  test("parent is the nearest enclosing frame's index", async () => {
    const f = (id: string, inner = "") => `<div data-doan-frame="${id}">${inner}</div>`;
    const layout = await layoutOf(`${f("a", `<section>${f("b")}</section>${f("c", f("d"))}`)}${f("e")}`);
    expect(layout.frames).toEqual([{ id: "a" }, { id: "b", parent: 0 }, { id: "c", parent: 0 }, { id: "d", parent: 2 }, { id: "e" }]);
  });

  // The board numbers every frame, so empty and shared IDs hold their place and parent; <template> content is no frame.
  test("parent counts frames with empty or shared IDs and skips <template> content", async () => {
    const layout = await layoutOf(`<div data-doan-frame="a"><div data-doan-frame=""><div data-doan-frame="d"></div></div><template><div data-doan-frame="t"></div></template><div data-doan-frame="d"><p><div data-doan-frame="e"></div></div></div>`);
    expect(layout.frames).toEqual([{ id: "a" }, { id: "", parent: 0 }, { id: "d", parent: 1 }, { id: "d", parent: 0 }, { id: "e", parent: 3 }]);
  });

  test("a cut ID's frame keeps its place, number and mark, marked cut", async () => {
    const layout = await layoutOf(`<div data-doan-frame="a" data-doan-prototype="1x1"></div><div data-doan-frame="${"x".repeat(201)}" data-doan-prototype="1x1"><div data-doan-frame="c" data-doan-prototype="1x1"><a data-doan-goto="a"></a></div></div>`);
    expect(layout.frames).toEqual([{ id: "a", prototype: "1x1" }, { id: "x".repeat(200), prototype: "1x1", cut: true }, { id: "c", prototype: "1x1", parent: 1 }]);
    expect(layout.gotos).toEqual([{ value: "a", frame: 2 }]);
  });

  test("links stop at 1,000, counting only the ones reported; a link outside frames has no frame", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => `<a data-doan-goto="v${i}"></a>`).join("");
    const layout = await layoutOf(`<a data-doan-goto="out"></a><div data-doan-frame="a"><a data-doan-goto="${"x".repeat(201)}"></a>${many}</div>`);
    expect(layout.gotos).toHaveLength(1000);
    expect(layout.gotos[0]).toEqual({ value: "out" });
    expect(layout.gotos[1]).toEqual({ value: "v0", frame: 0 });
    expect(layout.gotos[999]).toEqual({ value: "v998", frame: 0 });
  });

  test("a link in a frame past the 1,000 listed names its nearest listed frame", async () => {
    const inner = Array.from({ length: 1000 }, (_, i) => `<div data-doan-frame="f${i}">${i === 999 ? '<a data-doan-goto="x"></a>' : ""}</div>`).join("");
    const layout = await layoutOf(`<div data-doan-frame="outer">${inner}</div>`);
    expect(layout.frames).toHaveLength(1000);
    expect(layout.truncated).toBe(true);
    expect(layout.gotos).toEqual([{ value: "x", frame: 0 }]);
  });
});

// Overlay marks in a real DOM: an element wider than the box that clips it (a scenery strip in a phone's door
// window, moved by a transform) is marked as far as it shows, not by its whole box.
describe("overlay marks of a clipped element in a real DOM", { timeout: 60_000 }, () => {
  type Frame = Awaited<ReturnType<ElectronDom["load"]>>;
  type Rect = { x: number; y: number; width: number; height: number };
  const toCanvas = (frame: Frame, data: unknown) =>
    frame.parentFrame()!.evaluate(message => (window as unknown as { doanFrame: HTMLIFrameElement }).doanFrame.contentWindow!.postMessage(message, "*"), data);
  // The window's padding box is 100 × 80 at (52, 52): a 2 px border around it, the strip 600 px wide inside.
  const phone = `
    <div data-doan-frame="phone" style="position:absolute;left:0;top:0;width:300px;height:400px">
      <div style="position:absolute;left:50px;top:50px;width:100px;height:80px;border:2px solid;overflow:hidden">
        <div data-doan-id="strip" style="width:600px;height:120px;transform:translateX(-100px)"></div>
      </div>
    </div>`;
  const windowBox = { x: 52, y: 52, width: 100, height: 80 };
  const open = async () => {
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body style="margin:0">${phone}</body></html>`);
    await dom.flush(frame);
    return frame;
  };
  const ofType = (messages: unknown[], type: string) => messages.filter(message => (message as { type?: unknown }).type === type);

  test("the hover outline is the part of the element its window shows", async () => {
    const frame = await open();
    await toCanvas(frame, { type: "hover-meta", seq: 1, meta: true });
    await toCanvas(frame, { type: "hover-at", seq: 2, x: 100, y: 100 });
    const hovers = ofType(await dom.flush(frame), "hover") as { rect: Rect | null }[];
    expect(hovers.at(-1)?.rect).toEqual(windowBox);
  });

  test("the selection outline, in the select answer and in each layout, is the part its window shows", async () => {
    const frame = await open();
    await toCanvas(frame, { type: "select-anchor", seq: 1, doanId: "strip" });
    await toCanvas(frame, { type: "measure" });
    const messages = await dom.flush(frame);
    const selects = ofType(messages, "select") as { targets: { rect: Rect }[] }[];
    expect(selects.at(-1)?.targets.at(-1)?.rect).toEqual(windowBox);
    const layouts = ofType(messages, "layout") as { selectedRects?: Rect[] }[];
    expect(layouts.at(-1)?.selectedRects).toEqual([windowBox]);
  });
});

// Text-range rects in a real DOM: a range that runs from one clipping box into the next is drawn only where each shows.
describe("text selection of clipped text in a real DOM", { timeout: 60_000 }, () => {
  type Rect = { x: number; y: number; width: number; height: number };
  test("a line wider than the box that clips it is drawn only to that box's edge", async () => {
    const box = "width:100px;overflow:hidden;white-space:nowrap";
    const body = `<div data-doan-frame="f" style="display:flex;gap:20px;font:16px/20px monospace">
      <div style="${box}">${"a".repeat(40)}</div><div style="${box}">${"b".repeat(40)}</div></div>`;
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body style="margin:0">${body}</body></html>`);
    await dom.flush(frame);
    const toCanvas = (data: unknown) =>
      frame.parentFrame()!.evaluate(message => (window as unknown as { doanFrame: HTMLIFrameElement }).doanFrame.contentWindow!.postMessage(message, "*"), data);
    await toCanvas({ type: "text-press", epoch: 0, probe: 1, x: 10, y: 10, sx: 10, sy: 10 });
    await toCanvas({ type: "text-move", epoch: 0, x: 130, y: 10, sx: 130, sy: 10 });
    await toCanvas({ type: "text-release", epoch: 0 });
    const ranges = (await dom.flush(frame)).filter(m => (m as { type?: unknown }).type === "text-range") as { rects: Rect[] }[];
    const rects = ranges.at(-1)?.rects ?? [];
    expect(rects.some(r => r.x >= 120)).toBe(true);
    expect(rects.every(r => r.x + r.width <= 100.5 || r.x >= 119.5), JSON.stringify(rects)).toBe(true);
  });
});

// POSTMORTEM 2026-10-23: an anchor shows nothing when an ancestor is display:none or opacity 0 or it is itself
// visibility:hidden; an ancestor's visibility:hidden does not hide a child that sets visibility:visible.
describe("chip anchor visibility in a real DOM", { timeout: 60_000 }, () => {
  test("the clip is empty exactly for the anchors that show nothing", async () => {
    const body = `<div data-doan-frame="f" style="width:300px;height:300px">
      <div style="opacity:0"><p data-doan-id="faded">x</p></div>
      <div style="display:none"><p data-doan-id="none">x</p></div>
      <p data-doan-id="own" style="visibility:hidden">x</p>
      <div style="visibility:hidden"><p data-doan-id="shown" style="visibility:visible">x</p></div>
      <div style="visibility:hidden"><p data-doan-id="inherited">x</p></div>
      <p data-doan-id="plain">x</p></div>`;
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body style="margin:0">${body}</body></html>`);
    const layouts = (await dom.flush(frame)).filter(m => (m as { type?: unknown }).type === "layout") as { document?: string }[];
    const ids = ["faded", "none", "own", "shown", "inherited", "plain"];
    await frame.parentFrame()!.evaluate(message => (window as unknown as { doanFrame: HTMLIFrameElement }).doanFrame.contentWindow!.postMessage(message, "*"),
      { type: "anchors-query", document: layouts[0]?.document, generation: 1, request: 1, targets: ids.map(id => ({ id, doanId: id })) });
    const reply = (await dom.flush(frame)).find(m => (m as { type?: unknown }).type === "anchors") as
      { results: { id: string; candidates: { doanId: string[] } }[]; rects: { node: string; clip: { width: number } }[] } | undefined;
    const shows = Object.fromEntries((reply?.results ?? []).map(result => {
      const node = result.candidates.doanId[0];
      return [result.id, (reply?.rects.find(rect => rect.node === node)?.clip.width ?? 0) > 0];
    }));
    expect(shows).toEqual({ faded: false, none: false, own: false, shown: true, inherited: false, plain: true });
  });
});

describe("nodeKind", () => {
  test("a frame is a frame whatever its tag or layout", () => {
    expect(nodeKind("section", "flex", "row", true)).toBe("frame");
    expect(nodeKind("button", "block", "row", true)).toBe("frame");
  });

  test("form controls and buttons go by tag, whatever their display", () => {
    for (const tag of ["input", "textarea", "select"]) expect(nodeKind(tag, "inline-block", "row", false), tag).toBe("input");
    expect(nodeKind("button", "inline-flex", "row", false)).toBe("button");
  });

  test("labels, headings and paragraphs are text even when laid out as flex", () => {
    for (const tag of ["label", "h1", "h2", "h3", "h4", "h5", "h6", "p"]) expect(nodeKind(tag, "flex", "row", false), tag).toBe("text");
  });

  test("a flex box is a row or a column by its direction, reversed ones included", () => {
    expect(nodeKind("div", "flex", "row", false)).toBe("flex-row");
    expect(nodeKind("div", "inline-flex", "row-reverse", false)).toBe("flex-row");
    expect(nodeKind("header", "flex", "column", false)).toBe("flex-column");
    expect(nodeKind("div", "flex", "column-reverse", false)).toBe("flex-column");
  });

  test("a grid box is a grid", () => {
    expect(nodeKind("div", "grid", "row", false)).toBe("grid");
    expect(nodeKind("ul", "inline-grid", "row", false)).toBe("grid");
  });

  test("inline text tags are text unless laid out as flex or grid", () => {
    for (const tag of ["span", "a", "strong", "em", "small", "code"]) expect(nodeKind(tag, "inline", "row", false), tag).toBe("text");
    expect(nodeKind("span", "flex", "row", false)).toBe("flex-row");
  });

  test("any other box is a box", () => {
    expect(nodeKind("div", "block", "row", false)).toBe("box");
    expect(nodeKind("img", "inline", "row", false)).toBe("box");
    expect(nodeKind("svg", "inline", "row", false)).toBe("box");
  });
});

describe("nodeLabel", () => {
  test("a frame is its title, else its id, else its tag", () => {
    expect(nodeLabel({ tag: "section", frame: { id: "pay", title: "Payment" }, doanId: "x", text: "Pay" })).toBe("Payment");
    expect(nodeLabel({ tag: "section", frame: { id: "pay" }, text: "Pay" })).toBe("pay");
    expect(nodeLabel({ tag: "section", frame: { id: "pay", title: "" }, text: "" })).toBe("pay");
    expect(nodeLabel({ tag: "section", frame: { id: "" }, text: "" })).toBe("section");
  });

  test("trims the frame title as the canvas tree does, so a blank title falls back to the id", () => {
    expect(nodeLabel({ tag: "section", frame: { id: "pay", title: "  Payment \n" }, text: "" })).toBe("Payment");
    expect(nodeLabel({ tag: "section", frame: { id: "pay", title: "   " }, text: "" })).toBe("pay");
  });

  test("an element is its data-doan-id, else its tag with its own text quoted", () => {
    expect(nodeLabel({ tag: "button", doanId: "pay-button", text: "Pay" })).toBe("pay-button");
    expect(nodeLabel({ tag: "label", text: "  Card\n number " })).toBe("label “Card number”");
    expect(nodeLabel({ tag: "div", doanId: "", text: "" })).toBe("div");
    expect(nodeLabel({ tag: "div", text: " \n " })).toBe("div");
  });

  test("cuts the text at 24 code points with an ellipsis, never splitting a pair", () => {
    expect(nodeLabel({ tag: "p", text: "a".repeat(24) })).toBe(`p “${"a".repeat(24)}”`);
    expect(nodeLabel({ tag: "p", text: "a".repeat(25) })).toBe(`p “${"a".repeat(24)}…”`);
    expect(nodeLabel({ tag: "p", text: "😀".repeat(25) })).toBe(`p “${"😀".repeat(24)}…”`);
    expect(nodeLabel({ tag: "p", text: "Payments are encrypted end to end" })).toBe("p “Payments are encrypted…”");
  });
});

describe("elementTree", () => {
  const all = (n: number) => Array.from({ length: n }, (_, i) => i);

  test("keeps the whole tree when it fits", () => {
    expect(elementTree([0, 1, 2, 1], 2, 200)).toEqual({ keep: [0, 1, 2, 3], truncated: false });
    const flat = [0, ...Array.from({ length: 199 }, () => 1)];
    expect(elementTree(flat, 5, 200)).toEqual({ keep: all(200), truncated: false });
  });

  test("over the cap keeps the path to the selection, its siblings and its children only, in document order", () => {
    // 0 frame; 1 a (2 a1, 3 a2); 4 b [selected] (5 b1 (6 b1x), 7 b2); 8 c (9 c1)
    const depths = [0, 1, 2, 2, 1, 2, 3, 2, 1, 2];
    expect(elementTree(depths, 4, 9)).toEqual({ keep: [0, 1, 4, 5, 7, 8], truncated: true });
    // A selection deeper down: path 0 → 4 → 5, siblings 7, children 6.
    expect(elementTree(depths, 5, 9)).toEqual({ keep: [0, 4, 5, 6, 7], truncated: true });
  });

  test("a selected frame root over the cap keeps itself and its children", () => {
    const depths = [0, 1, 2, 1, 2, 1];
    expect(elementTree(depths, 0, 5)).toEqual({ keep: [0, 1, 3, 5], truncated: true });
  });

  test("the reduction itself stays within the cap: children first, then siblings nearest the selection, earlier first on a tie", () => {
    // 0 frame; siblings 1-4, 9, 10 at depth 1; the selection 5 with children 6-8 at depth 2.
    const depths = [0, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1];
    const { keep, truncated } = elementTree(depths, 5, 6);
    expect(truncated).toBe(true);
    expect(keep).toEqual([0, 4, 5, 6, 7, 8]);
    expect(elementTree(depths, 5, 8).keep).toEqual([0, 3, 4, 5, 6, 7, 8, 9]);
  });

  test("without the selection in the tree, over the cap keeps the first nodes in document order", () => {
    expect(elementTree([0, 1, 2, 1, 1], -1, 3)).toEqual({ keep: [0, 1, 2], truncated: true });
  });

  test(`the script's cap is ${MAX_TREE_NODES} nodes`, () => {
    const depths = [0, ...Array.from({ length: 300 }, () => 1)];
    expect(elementTree(depths, 150, MAX_TREE_NODES).keep).toHaveLength(MAX_TREE_NODES);
  });
});

// The element tree in a real DOM: computed display and direction, own text nodes and the selection channel.
describe("canvasScript element-tree in a real DOM", { timeout: 60_000 }, () => {

  type Frame = Awaited<ReturnType<ElectronDom["load"]>>;
  const toCanvas = (frame: Frame, data: unknown) =>
    frame.parentFrame()!.evaluate(message => (window as unknown as { doanFrame: HTMLIFrameElement }).doanFrame.contentWindow!.postMessage(message, "*"), data);
  const open = async (body: string) => {
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body>${body}</body></html>`);
    const layout = (await dom.flush(frame)).find(message => (message as { type?: unknown }).type === "layout") as { document: string };
    return { frame, document: layout.document };
  };
  const posted = async (frame: Frame) => dom.flush(frame);
  const treesOf = (messages: unknown[]) => messages.filter(message => (message as { type?: unknown }).type === "element-tree") as ElementTreeMessage[];
  const select = (frame: Frame, seq: number, doanId: string) => toCanvas(frame, { type: "select-anchor", seq, doanId });
  const ask = (frame: Frame, seq: number, document: string) => toCanvas(frame, { type: "element-tree", seq, document });
  const onlyTree = (messages: unknown[]) => {
    const trees = treesOf(messages);
    expect(trees).toHaveLength(1);
    return trees[0]!;
  };
  const brief = (tree: ElementTreeMessage) => tree.nodes.map(({ depth, name, kind, selected }) => [depth, name, kind, ...(selected ? ["selected"] : [])]);

  const payment = `
    <div data-doan-frame="outer" data-doan-title="Outer">
      <p>Outside the inner frame</p>
      <section data-doan-frame="pay" data-doan-title="Payment" style="display:flex;flex-direction:column">
        <header style="display:flex">Payment<span data-doan-id="order-total">$42.00</span></header>
        <label>Card number</label>
        <input data-doan-id="card">
        <div style="display:grid"><label>Expiry</label><label>CVC</label></div>
        <button data-doan-id="pay-button">Pay</button>
        <script>void 0</script>
        <p>Payments are encrypted end to end</p>
      </section>
    </div>`;

  test("answers the innermost frame around the selection with depth, name, kind, anchor and rect", async () => {
    const { frame, document } = await open(payment);
    await select(frame, 1, "pay-button");
    await ask(frame, 1, document);
    const tree = onlyTree(await posted(frame));
    expect(tree).toMatchObject({ type: "element-tree", document, seq: 1, truncated: false });
    expect(parseCanvasMessage(tree)).toEqual(tree);
    expect(brief(tree)).toEqual([
      [0, "Payment", "frame"],
      [1, "header “Payment”", "flex-row"],
      [2, "order-total", "text"],
      [1, "label “Card number”", "text"],
      [1, "card", "input"],
      [1, "div", "grid"],
      [2, "label “Expiry”", "text"],
      [2, "label “CVC”", "text"],
      [1, "pay-button", "button", "selected"],
      [1, "p “Payments are encrypted…”", "text"],
    ]);
    expect(tree.nodes[0]!.anchor).toEqual({ selector: '[data-doan-frame="pay"]', frame: "pay" });
    expect(tree.nodes[8]!.anchor).toEqual({ selector: '[data-doan-id="pay-button"]', doanId: "pay-button" });
    expect(tree.nodes[3]!.anchor).toEqual({ selector: '[data-doan-frame="pay"] > label:nth-of-type(1)' });
    expect(tree.nodes[8]!.rect.width).toBeGreaterThan(0);
  });

  test("a selected frame is the root of its own tree, and the frame around it is not", async () => {
    const { frame, document } = await open(payment.replace('data-doan-frame="pay"', 'data-doan-frame="pay" data-doan-id="pay-frame"'));
    await select(frame, 1, "pay-frame");
    await ask(frame, 1, document);
    const tree = onlyTree(await posted(frame));
    expect(brief(tree)[0]).toEqual([0, "Payment", "frame", "selected"]);
    expect(tree.nodes.some(node => node.name === "Outer")).toBe(false);
  });

  test("answers an empty tree without a selection or for one outside every frame", async () => {
    const { frame, document } = await open(`<main data-doan-id="loose">Loose</main>${payment}`);
    await ask(frame, 1, document);
    await select(frame, 1, "loose");
    await ask(frame, 2, document);
    expect(treesOf(await posted(frame)).map(tree => [tree.seq, tree.nodes])).toEqual([[1, []], [2, []]]);
  });

  test(`over ${MAX_TREE_NODES} nodes sends the path to the selection, its siblings and its children, marked truncated`, async () => {
    const rows = Array.from({ length: 300 }, (_, i) => i === 150 ? '<div data-doan-id="picked"><i>a</i><i>b</i></div>' : `<div>row ${i}</div>`).join("");
    const { frame, document } = await open(`<div data-doan-frame="big">${rows}</div>`);
    await select(frame, 1, "picked");
    await ask(frame, 1, document);
    const tree = onlyTree(await posted(frame));
    expect(tree.truncated).toBe(true);
    expect(tree.nodes).toHaveLength(MAX_TREE_NODES);
    expect(tree.nodes.filter(node => node.depth === 2).map(node => node.name)).toEqual(["i “a”", "i “b”"]);
    expect(tree.nodes.find(node => node.selected)?.name).toBe("picked");
    expect(parseCanvasMessage(tree)).not.toBeNull();
  });

  test("runs on its own seq channel and leaves the selection as it was", async () => {
    const { frame, document } = await open(payment);
    await select(frame, 5, "pay-button");
    await ask(frame, 1, document);
    await ask(frame, 1, document);
    await ask(frame, 0, document);
    // A selection command after a tree request still needs only to beat the selection seq.
    await select(frame, 6, "card");
    await ask(frame, 2, document);
    await toCanvas(frame, { type: "measure" });
    const messages = await posted(frame);
    expect(treesOf(messages).map(tree => tree.seq)).toEqual([1, 2]);
    expect(treesOf(messages).at(-1)!.nodes.find(node => node.selected)?.name).toBe("card");
    const selects = messages.filter(message => (message as { type?: unknown }).type === "select") as { seq: number }[];
    expect(selects.map(message => message.seq)).toEqual([5, 6]);
    expect(messages.filter(message => (message as { type?: unknown }).type === "hover")).toEqual([]);
    expect((messages.filter(message => (message as { type?: unknown }).type === "layout").at(-1) as { seq: number }).seq).toBe(6);
  });

  test("leaves out elements that render no box, keeps a display:contents element's children at its depth", async () => {
    const { frame, document } = await open(`
      <section data-doan-frame="f" data-doan-title="Form">
        <div style="display:none"><p>Hidden</p></div>
        <input type="hidden" data-doan-id="token">
        <div style="display:contents"><label>Inside contents</label><span data-doan-id="pick">Pick</span></div>
        <br>
        <p>Shown</p>
      </section>`);
    await select(frame, 1, "pick");
    await ask(frame, 1, document);
    expect(brief(onlyTree(await posted(frame)))).toEqual([
      [0, "Form", "frame"],
      [1, "label “Inside contents”", "text"],
      [1, "pick", "text", "selected"],
      // A <br> has a line box, so it renders one.
      [1, "br", "box"],
      [1, "p “Shown”", "text"],
    ]);
  });

  test("never drops the selection or the frame: a selection without a box keeps its path", async () => {
    const { frame, document } = await open(`
      <section data-doan-frame="f" data-doan-title="Form" style="display:contents">
        <div style="display:none"><p data-doan-id="gone">Hidden</p><p>Other</p></div>
        <p>Shown</p>
      </section>`);
    await select(frame, 1, "gone");
    await ask(frame, 1, document);
    expect(brief(onlyTree(await posted(frame)))).toEqual([
      [0, "Form", "frame"],
      [1, "div", "box"],
      [2, "gone", "text", "selected"],
      [1, "p “Shown”", "text"],
    ]);
  });

  test("ignores a request for another document, so an answer never outlives a replaced document", async () => {
    const { frame, document } = await open(payment);
    await select(frame, 1, "pay-button");
    for (const bad of [{ type: "element-tree", seq: 1, document: "an earlier document" }, { type: "element-tree", seq: 1 }, { type: "element-tree", seq: 1.5, document }, { type: "element-tree", seq: "2", document }]) await toCanvas(frame, bad);
    expect(treesOf(await posted(frame))).toEqual([]);
    await ask(frame, 1, document);
    expect(treesOf(await posted(frame))).toHaveLength(1);
  });
});

// Trusted presses through the real hit test: Chromium sends a disabled form control no click, hit-tests past
// `pointer-events: none`, and the text cursor rule for a selected node depends on whose glyph was pressed.
describe("canvasScript Select presses in a real DOM", { timeout: 60_000 }, () => {
  type Frame = Awaited<ReturnType<ElectronDom["load"]>>;
  type Posted = { type?: string; document?: string; target?: { tag?: string; element?: { doanId?: string } }; targets?: { tag?: string; element?: { doanId?: string } }[]; rect?: { x: number; y: number; width: number; height: number } | null; dragging?: boolean; text?: string };
  const body = `<section data-doan-frame="main" style="padding:4px 4px 4px 40px;width:240px;font:14px/18px sans-serif">
      <button disabled data-doan-id="dis">Disabled</button>
      <fieldset disabled style="margin:0;padding:0;border:0"><input data-doan-id="fs-input" value="x"></fieldset>
      <div data-doan-id="card" style="pointer-events:none;padding:4px">Card text</div>
      <button data-doan-id="go" style="cursor:pointer;font:14px/18px sans-serif">Go button label</button>
      <div data-doan-id="closed-menu" style="position:absolute;left:0;top:0;width:300px;height:30px;opacity:0;pointer-events:none">Menu</div>
      <fieldset disabled style="margin:0;padding:0;border:0"><legend data-doan-id="legend">Legend</legend><p data-doan-id="fs-text" style="margin:0">Fieldset text</p></fieldset>
      <button data-doan-id="save"><span>Save label</span></button>
    </section>
    <div data-doan-id="glow" style="position:absolute;inset:0;z-index:1;pointer-events:none;background:rgba(255,0,0,.04)"></div>`;
  const open = async () => {
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body style="margin:0">${body}</body></html>`);
    await (await frame.frameElement()).evaluate(el => { (el as HTMLElement).style.height = "400px"; });
    await dom.flush(frame);
    return frame;
  };
  const toCanvas = (frame: Frame, data: unknown) =>
    frame.parentFrame()!.evaluate(message => (window as unknown as { doanFrame: HTMLIFrameElement }).doanFrame.contentWindow!.postMessage(message, "*"), data);
  const documentOf = async (frame: Frame) => {
    await toCanvas(frame, { type: "measure" });
    return ((await dom.flush(frame)) as Posted[]).filter(m => m.type === "layout").at(-1)!.document!;
  };
  const doanIds = (messages: Posted[]) => messages.map(m => m.targets?.map(t => t.element?.doanId ?? t.tag));
  // Page px of a point inside the element, `dx` px from its left edge, on its middle line.
  const pointOf = async (frame: Frame, doanId: string, dx = 6) => {
    const r = await frame.evaluate(id => {
      const b = document.querySelector(`[data-doan-id="${id}"]`)!.getBoundingClientRect();
      return { x: b.left, y: b.top + b.height / 2 };
    }, doanId);
    const box = (await (await frame.frameElement()).boundingBox())!;
    return { x: box.x + r.x + dx, y: box.y + r.y };
  };
  const rectOfId = (frame: Frame, doanId: string) => frame.evaluate(id => {
    const b = document.querySelector(`[data-doan-id="${id}"]`)!.getBoundingClientRect();
    return { x: b.left, y: b.top, width: b.width, height: b.height };
  }, doanId);
  const click = async (frame: Frame, point: { x: number; y: number }, meta = false) => {
    const page = frame.page();
    if (meta) await page.keyboard.down("Meta");
    try {
      await page.mouse.click(point.x, point.y);
    } finally {
      if (meta) await page.keyboard.up("Meta");
    }
  };
  const selects = (messages: unknown[]) => (messages as Posted[]).filter(m => m.type === "select");
  const selectFrame = async (frame: Frame) => {
    const box = (await (await frame.frameElement()).boundingBox())!;
    await click(frame, { x: box.x + 10, y: box.y + 10 });
    expect(selects(await dom.flush(frame)).at(-1)?.targets?.[0]?.tag).toBe("section");
  };

  test("a click on a disabled button selects the frame first, and a ⌘-click selects the button, once each", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "dis"));
    let posted = selects(await dom.flush(frame));
    expect(posted.map(m => m.targets?.[0]?.tag)).toEqual(["section"]);
    await click(frame, await pointOf(frame, "dis"), true);
    posted = selects(await dom.flush(frame));
    expect(posted.map(m => m.targets?.[0]?.tag)).toEqual(["section", "button"]);
    expect(posted[1]?.targets?.[0]?.element?.doanId).toBe("dis");
  });

  test("a ⌘-click on a control inside a disabled fieldset selects that control", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "fs-input"), true);
    const posted = selects(await dom.flush(frame));
    expect(posted.map(m => [m.targets?.[0]?.tag, m.targets?.[0]?.element?.doanId])).toEqual([["input", "fs-input"]]);
  });

  test("a ⌘-click on a pointer-events: none element selects it, and ⌘ hover marks it", async () => {
    const frame = await open();
    const point = await pointOf(frame, "card");
    const page = frame.page();
    await page.keyboard.down("Meta");
    let hover: Posted["rect"];
    try {
      await page.mouse.move(point.x, point.y);
      await page.mouse.move(point.x + 1, point.y);
      hover = (await dom.flush(frame) as Posted[]).filter(m => m.type === "hover").at(-1)?.rect;
      await page.mouse.click(point.x + 1, point.y);
    } finally {
      // A held ⌘ would turn the next test's presses into ⌘-presses.
      await page.keyboard.up("Meta");
    }
    expect(hover).toEqual(await rectOfId(frame, "card"));
    const posted = selects(await dom.flush(frame));
    expect(posted.map(m => [m.targets?.[0]?.tag, m.targets?.[0]?.element?.doanId])).toEqual([["div", "card"]]);
  });

  test("a pointer-events: none overlay hidden by opacity leaves the ⌘-click to what shows under it", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "dis"), true);
    const posted = selects(await dom.flush(frame));
    expect(posted.map(m => [m.targets?.[0]?.tag, m.targets?.[0]?.element?.doanId])).toEqual([["button", "dis"]]);
  });

  test("a drag past 4 px on a disabled field, released on it, selects nothing", async () => {
    const frame = await open();
    const page = frame.page();
    // A field starts no text drag, so no pointer capture moves the release off it.
    const start = await pointOf(frame, "fs-input", 2);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 20, start.y, { steps: 4 });
    await page.mouse.up();
    expect(selects(await dom.flush(frame))).toEqual([]);
  });

  test("⌥ held at the release of a press on a disabled button passes through, and an ⌥-click does too", async () => {
    const frame = await open();
    const page = frame.page();
    const point = await pointOf(frame, "dis");
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.keyboard.down("Alt");
    try {
      await page.mouse.up();
      await page.mouse.click(point.x, point.y);
    } finally {
      await page.keyboard.up("Alt");
    }
    expect(selects(await dom.flush(frame))).toEqual([]);
  });

  test("a ⌘-click on a disabled fieldset's legend or other text, which does get a click, selects it once", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "legend"), true);
    await click(frame, await pointOf(frame, "fs-text"), true);
    expect(doanIds(selects(await dom.flush(frame)))).toEqual([["legend"], ["fs-text"]]);
  });

  test("a Shift-click on a disabled button adds it to the selection", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "go"), true);
    const page = frame.page();
    const point = await pointOf(frame, "dis");
    await page.keyboard.down("Shift");
    await page.keyboard.down("Meta");
    try {
      await page.mouse.click(point.x, point.y);
    } finally {
      await page.keyboard.up("Meta");
      await page.keyboard.up("Shift");
    }
    expect(doanIds(selects(await dom.flush(frame)))).toEqual([["go"], ["go", "dis"]]);
  });

  test("the Picker picks a disabled button", async () => {
    const frame = await open();
    const document = await documentOf(frame);
    await toCanvas(frame, { type: "pick-start", seq: 1, document });
    await click(frame, await pointOf(frame, "dis"));
    const picked = (await dom.flush(frame) as Posted[]).filter(m => m.type === "picked");
    expect(picked.map(m => m.target?.element?.doanId)).toEqual(["dis"]);
  });

  test("a pointer-events: none layer over the hit's siblings does not take the click", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "go"), true);
    expect(doanIds(selects(await dom.flush(frame)))).toEqual([["go"]]);
  });

  test("a right-click on a selected pointer-events: none element keeps it and opens its menu", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "card"), true);
    const point = await pointOf(frame, "card");
    await frame.page().mouse.click(point.x, point.y, { button: "right" });
    const posted = await dom.flush(frame) as Posted[];
    expect(doanIds(selects(posted))).toEqual([["card"]]);
    expect(posted.filter(m => m.type === "context")).toHaveLength(1);
  });

  test("with a button selected, a drag on the label of a span inside it is the chip drag", async () => {
    const frame = await open();
    await toCanvas(frame, { type: "select-anchor", seq: 1, doanId: "save" });
    expect(doanIds(selects(await dom.flush(frame))).at(-1)).toEqual(["save"]);
    const page = frame.page();
    const start = await pointOf(frame, "save", 20);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 20, start.y, { steps: 4 });
    await page.mouse.up();
    const posted = await dom.flush(frame) as Posted[];
    expect(posted.filter(m => m.type === "selection-drag-start")).toHaveLength(1);
  });

  test("with the frame selected, a drag on a button label inside it is a text range, not the chip drag", async () => {
    const frame = await open();
    await selectFrame(frame);
    const page = frame.page();
    const start = await pointOf(frame, "go", 20);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 20, start.y, { steps: 4 });
    await page.mouse.move(start.x + 40, start.y, { steps: 4 });
    await page.mouse.up();
    const posted = await dom.flush(frame) as Posted[];
    expect(posted.filter(m => m.type === "selection-drag-start")).toEqual([]);
    expect(posted.filter(m => m.type === "text-range" && m.dragging === false).at(-1)?.text?.length ?? 0).toBeGreaterThan(0);
  });

  test("with the button itself selected, a drag on its own label under its pointer cursor stays the chip drag", async () => {
    const frame = await open();
    await click(frame, await pointOf(frame, "go"), true);
    expect(selects(await dom.flush(frame)).at(-1)?.targets?.[0]?.element?.doanId).toBe("go");
    const page = frame.page();
    const start = await pointOf(frame, "go", 20);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 20, start.y, { steps: 4 });
    await page.mouse.up();
    const posted = await dom.flush(frame) as Posted[];
    expect(posted.filter(m => m.type === "selection-drag-start")).toHaveLength(1);
  });
});

// Each drawnAt sheet restyles twice, so a pointer move pays for it only where a `pointer-events: none` child of the hit,
// or a descendant spilling out of it, could be what shows, and the sheet reaches only that child's subtree.
describe("canvasScript drawnAt restyle in a real DOM", { timeout: 60_000 }, () => {
  type Frame = Awaited<ReturnType<ElectronDom["load"]>>;
  type Posted = { type?: string; targets?: { element?: { doanId?: string } }[]; rect?: { x: number; y: number; width: number; height: number } | null };
  const body = `<section data-doan-frame="main" style="width:300px;padding:8px;font:14px/18px sans-serif">
      <button data-doan-id="icon-button" style="display:block;width:200px;height:40px;padding:0;margin:0 0 8px"><span data-doan-id="icon" style="pointer-events:none;display:inline-block;width:16px;height:16px;background:#000"></span> Label</button>
      <div data-doan-id="host" style="position:relative;width:200px;height:40px;background:#eee"><span data-doan-id="shell" style="pointer-events:none;position:absolute;left:0;top:0;width:10px;height:10px"><b data-doan-id="spill" style="position:absolute;left:100px;top:20px;width:30px;height:10px;background:#c00"></b></span></div>
      <div data-doan-id="badge-host" style="width:200px;height:20px;margin-top:8px"><span data-doan-id="badge" class="dot" style="pointer-events:none;position:relative;display:inline-block;width:10px;height:10px"></span></div>
      <div data-doan-id="deep-host" style="position:relative;width:200px;height:20px;margin-top:8px"><span data-doan-id="deep" style="pointer-events:none;display:inline-block;width:10px;height:10px"><span style="position:relative;display:inline-block"><b data-doan-id="deep-spill" style="position:absolute;left:150px;top:0;width:20px;height:10px;background:#0c0"></b></span></span></div>
      <div data-doan-id="map" style="position:relative;width:200px;height:60px;margin-top:8px;background:#eef"><svg data-doan-id="lines" width="200" height="60" style="pointer-events:none;position:absolute;left:0;top:0"><rect data-doan-id="line" x="150" y="0" width="40" height="10" fill="#333"/><rect x="0" y="50" width="20" height="10" fill="#333"/></svg></div>
      <div data-doan-id="map2" style="position:relative;width:200px;height:60px;margin-top:8px;background:#efe"><div data-doan-id="layer" style="pointer-events:none;position:absolute;inset:0"><svg width="200" height="60"><rect data-doan-id="line2" x="150" y="0" width="40" height="10" fill="#333"/></svg></div></div>
      <button data-doan-id="svg-button" style="display:block;width:100px;height:30px;padding:0;margin-top:8px"><span data-doan-id="svg-icon" style="pointer-events:none;display:inline-block;width:20px;height:20px"><svg data-doan-id="svg-icon-svg" width="20" height="20" style="display:block"><circle cx="10" cy="10" r="3" fill="#000"/></svg></span></button>
      <div data-doan-id="label-host" style="width:200px;height:20px;margin-top:8px"><span data-doan-id="label" style="pointer-events:none"><b data-doan-id="label-text">Label</b></span></div>
      <i data-doan-id="far" style="pointer-events:none;display:block;width:10px;height:10px"></i>
    </section>
    <style>.dot::after{content:"";position:absolute;left:60px;top:0;width:20px;height:10px;background:#00c}</style>`;
  const open = async () => {
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body style="margin:0">${body}</body></html>`);
    await (await frame.frameElement()).evaluate(el => { (el as HTMLElement).style.height = "400px"; });
    await dom.flush(frame);
    // Counts adoptions of drawnAt's sheet only; the script's cursor sheets go through the same setter.
    await frame.evaluate(() => {
      const desc = Object.getOwnPropertyDescriptor(Document.prototype, "adoptedStyleSheets")!;
      const w = window as unknown as { pointerSheets: number; farDuringSheet: string[] };
      w.pointerSheets = 0;
      w.farDuringSheet = [];
      Object.defineProperty(document, "adoptedStyleSheets", {
        configurable: true,
        get() { return desc.get!.call(this); },
        set(sheets: CSSStyleSheet[]) {
          const before = desc.get!.call(this) as CSSStyleSheet[];
          const adopting = sheets.some(sheet => !before.includes(sheet) && Array.from(sheet.cssRules).some(rule => rule.cssText.includes("pointer-events")));
          desc.set!.call(this, sheets);
          if (!adopting) return;
          w.pointerSheets++;
          w.farDuringSheet.push(getComputedStyle(document.querySelector('[data-doan-id="far"]')!).pointerEvents);
        },
      });
    });
    return frame;
  };
  const sheetsAdopted = (frame: Frame) => frame.evaluate(() => (window as unknown as { pointerSheets: number }).pointerSheets);
  const pointIn = async (frame: Frame, doanId: string, fx: number, fy = 0.5) => {
    const r = await frame.evaluate(id => {
      const b = document.querySelector(`[data-doan-id="${id}"]`)!.getBoundingClientRect();
      return { x: b.left, y: b.top, width: b.width, height: b.height };
    }, doanId);
    const box = (await (await frame.frameElement()).boundingBox())!;
    return { x: box.x + r.x + r.width * fx, y: box.y + r.y + r.height * fy };
  };
  const rectOfId = (frame: Frame, doanId: string) => frame.evaluate(id => {
    const b = document.querySelector(`[data-doan-id="${id}"]`)!.getBoundingClientRect();
    return { x: b.left, y: b.top, width: b.width, height: b.height };
  }, doanId);
  const metaClick = async (frame: Frame, point: { x: number; y: number }) => {
    const page = frame.page();
    await page.keyboard.down("Meta");
    try { await page.mouse.click(point.x, point.y); } finally { await page.keyboard.up("Meta"); }
    return (await dom.flush(frame) as Posted[]).filter(m => m.type === "select").map(m => m.targets?.map(t => t.element?.doanId));
  };

  test("moves over a hit away from its pointer-events: none child adopt no sheet and hover the hit", async () => {
    const frame = await open();
    const page = frame.page();
    await page.keyboard.down("Meta");
    let hover: Posted["rect"];
    try {
      for (const fx of [0.5, 0.6, 0.7, 0.8]) {
        const point = await pointIn(frame, "icon-button", fx);
        await page.mouse.move(point.x, point.y);
      }
      hover = (await dom.flush(frame) as Posted[]).filter(m => m.type === "hover").at(-1)?.rect;
    } finally {
      await page.keyboard.up("Meta");
    }
    expect(await sheetsAdopted(frame)).toBe(0);
    expect(hover).toEqual(await rectOfId(frame, "icon-button"));
  });

  test("a ⌘-click on the pointer-events: none child still selects it and restyles no element outside that child", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "icon", 0.5))).toEqual([["icon"]]);
    expect(new Set(await frame.evaluate(() => (window as unknown as { farDuringSheet: string[] }).farDuringSheet))).toEqual(new Set(["none"]));
  });

  test("without @scope support (CSSScopeRule missing) a ⌘-click on the pointer-events: none child selects it through the global rule", async () => {
    const frame = await open();
    await frame.evaluate(() => { Reflect.deleteProperty(window, "CSSScopeRule"); });
    expect(await metaClick(frame, await pointIn(frame, "icon", 0.5))).toEqual([["icon"]]);
    expect(new Set(await frame.evaluate(() => (window as unknown as { farDuringSheet: string[] }).farDuringSheet))).toEqual(new Set(["auto"]));
  });

  test("a ⌘-click on a pointer-events: none descendant spilling out of its child's box selects that descendant", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "spill", 0.5))).toEqual([["spill"]]);
  });

  test("a ⌘-click on a pointer-events: none grandchild spilling out of its child's box selects that grandchild", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "deep-spill", 0.5))).toEqual([["deep-spill"]]);
  });

  test("a ⌘-click on empty space between the shapes of a pointer-events: none <svg> layer selects the container and adopts no sheet", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "map", 0.2))).toEqual([["map"]]);
    expect(await sheetsAdopted(frame)).toBe(0);
  });

  test("a ⌘-click on a shape inside a pointer-events: none <svg> layer selects that shape, not the <svg>", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "line", 0.5))).toEqual([["line"]]);
  });

  test("a ⌘-click on empty space under a transparent pointer-events: none layer holding an <svg> selects the container", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "map2", 0.2))).toEqual([["map2"]]);
  });

  test("a ⌘-click on a shape of an <svg> inside a pointer-events: none layer selects that shape", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "line2", 0.5))).toEqual([["line2"]]);
  });

  test("a ⌘-click on the transparent part of a button's pointer-events: none <svg> icon selects the button", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "svg-icon-svg", 0.1, 0.1))).toEqual([["svg-button"]]);
  });

  test("a ⌘-click on text inside a transparent pointer-events: none wrapper selects the element holding the text", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "label-text", 0.5))).toEqual([["label-text"]]);
  });

  test("a ⌘-click on a pointer-events: none child's positioned ::after outside its box selects that child", async () => {
    const frame = await open();
    expect(await metaClick(frame, await pointIn(frame, "badge", 7))).toEqual([["badge"]]);
  });
});

describe("canvasScript selection drag", () => {
  type T = ReturnType<typeof textCanvas>;
  const at = (x: number, y: number, over: Partial<FakeEvent> = {}): Partial<FakeEvent> => ({ clientX: x, clientY: y, screenX: x + 1000, screenY: y + 1000, pointerId: 9, ...over });
  const down = (t: T, target: unknown, x: number, y: number, over: Partial<FakeEvent> = {}) => { const e = input({ target, type: "pointerdown", ...at(x, y, over) }); t.canvas.fireWindow("pointerdown", e); return e; };
  const move = (t: T, x: number, y: number, over: Partial<FakeEvent> = {}) => t.canvas.fireWindow("pointermove", input({ target: t.canvas.html, ...at(x, y, { buttons: 1, ...over }) }));
  const up = (t: T, x: number, y: number) => t.canvas.fireWindow("pointerup", input({ target: t.canvas.html, ...at(x, y) }));
  const docToken = (t: T): string => {
    t.canvas.fromParent({ type: "measure" });
    return (ofType(t.canvas, "layout").at(-1) as { document: string }).document;
  };
  const dragMsgs = (t: T) => [
    ...ofType(t.canvas, "selection-drag-start"),
    ...ofType(t.canvas, "selection-drag-move"),
    ...ofType(t.canvas, "selection-drag-end"),
  ].sort((a, b) => t.canvas.posted.indexOf(a) - t.canvas.posted.indexOf(b));
  const selectHero = (t: T) => {
    // Select hero frame via click on its non-text background (200, 60 has no text caret).
    t.carets.set("200,60", null);
    click(t.canvas, t.hero);
    expect(ofType(t.canvas, "select")).toHaveLength(1);
  };

  test("moves >= 4 screen px on selected non-text area: captures pointer, sets grabbing cursor, posts start/move/end, eats trailing click, restores hover", () => {
    const t = textCanvas();
    const doc = docToken(t);
    selectHero(t);
    // Hover on side before drag so we can verify hover suppresses during drag and recovers on end.
    t.canvas.fireWindow("pointermove", input({ target: t.side, ...at(310, 10, { buttons: 0 }) }));
    t.canvas.runFrame();
    expect(ofType(t.canvas, "hover").at(-1)).toMatchObject({ frame: expect.objectContaining({ id: "side" }) });

    down(t, t.hero, 200, 60);
    move(t, 203, 60);
    expect(dragMsgs(t)).toEqual([]);
    expect(t.captured.size).toBe(0);

    move(t, 204, 60);
    expect([...t.captured]).toEqual([9]);
    expect(t.ours()).toContain("*{cursor:grabbing!important}");
    expect(dragMsgs(t)).toEqual([{ type: "selection-drag-start", document: doc, x: 204, y: 60 }]);
    expect(ofType(t.canvas, "hover").at(-1)).toMatchObject({ rect: null });

    move(t, 420, 180);
    t.canvas.runFrame();
    expect(dragMsgs(t).at(-1)).toEqual({ type: "selection-drag-move", document: doc, x: 420, y: 180 });
    expect(ofType(t.canvas, "hover").at(-1)).toMatchObject({ rect: null });

    t.pointAt.el = t.side;
    up(t, 420, 180);
    expect(t.captured.size).toBe(0);
    expect(t.ours()).not.toContain("*{cursor:grabbing!important}");
    expect(dragMsgs(t).at(-1)).toEqual({ type: "selection-drag-end", document: doc, x: 420, y: 180 });
    // Hover recovered immediately at release point via lastHover = "" + elementFromPoint.
    expect(ofType(t.canvas, "hover").at(-1)).toMatchObject({ frame: expect.objectContaining({ id: "side" }) });

    // Trailing click is consumed without changing selection.
    const beforeSelect = ofType(t.canvas, "select").length;
    const ev = click(t.canvas, t.side);
    expect([ev.prevented, ev.stopped]).toEqual([true, true]);
    expect(ofType(t.canvas, "select")).toHaveLength(beforeSelect);
    expect(ofType(t.canvas, "clear")).toHaveLength(0);
  });

  test("movement < 4 px does not capture or start drag, preserving normal click step-in", () => {
    const t = textCanvas();
    selectHero(t);
    t.carets.set("150,50", null);
    down(t, t.two, 150, 50);
    move(t, 152, 52); // hypot(2, 2) = 2.83 < 4
    expect(t.captured.size).toBe(0);
    expect(dragMsgs(t)).toEqual([]);
    up(t, 152, 52);
    expect(dragMsgs(t)).toEqual([]);
    // Following click still steps into child element `two`.
    click(t.canvas, t.two);
    expect(ofType(t.canvas, "select")).toHaveLength(2);
  });

  test("text drag takes priority over selection drag when pressing on text inside the selected element", () => {
    const t = textCanvas();
    selectHero(t);
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    up(t, 110, 5);
    expect(dragMsgs(t)).toEqual([]);
    expect(t.ranges().at(-1)).toMatchObject({ text: "world" });
  });

  test("a press on the selected node's text where the I-beam would not show carries the chip: past a line's end, between lines", () => {
    for (const [x, y] of [[115, 5], [50, 22]] as const) {
      const t = textCanvas();
      const doc = docToken(t);
      selectHero(t);
      // Its own element is pressed and the caret lands in its text, but no glyph is under the pointer.
      t.carets.set(`${x},${y}`, { offsetNode: t.t1, offset: x > 110 ? 11 : 5 });
      down(t, t.one, x, y);
      move(t, x + 20, y);
      up(t, x + 20, y);
      expect([x, y, dragMsgs(t)[0]]).toEqual([x, y, { type: "selection-drag-start", document: doc, x: x + 20, y }]);
      expect(t.ranges()).toEqual([]);
    }
  });

  test("a press on a glyph of another element inside the selected node starts a text range under any canvas cursor", () => {
    const t = textCanvas();
    selectHero(t);
    (t.one as { style?: unknown }).style = { overflowX: "visible", overflowY: "visible", position: "static", cursor: "pointer" };
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    t.canvas.runFrame();
    up(t, 110, 5);
    expect(dragMsgs(t)).toEqual([]);
    expect(t.ranges().at(-1)).toMatchObject({ text: "world" });
  });

  test("a press on a glyph of the selected node under the text cursor keeps the text drag", () => {
    const t = textCanvas();
    selectHero(t);
    (t.one as { style?: unknown }).style = { overflowX: "visible", overflowY: "visible", position: "static", cursor: "text" };
    down(t, t.one, 60, 5);
    move(t, 110, 5);
    up(t, 110, 5);
    expect(dragMsgs(t)).toEqual([]);
    expect(t.ranges().at(-1)).toMatchObject({ text: "world" });
  });

  test("a press past a line's end on unselected text keeps the text drag", () => {
    const t = textCanvas();
    selectHero(t);
    t.carets.set("413,5", { offsetNode: t.t3, offset: 11 });
    down(t, t.three, 413, 5);
    move(t, 360, 5);
    up(t, 360, 5);
    expect(dragMsgs(t)).toEqual([]);
    expect(t.ranges().at(-1)).toMatchObject({ text: "frame" });
  });

  test("does not start on unselected element, outside every frame, empty frame id, reanchoring pending, picking, spaceHeld, or modified/non-primary press", () => {
    // 1. Unselected element (hero selected, press on side)
    const t = textCanvas();
    selectHero(t);
    t.carets.set("350,60", null);
    down(t, t.side, 350, 60);
    move(t, 380, 60);
    up(t, 380, 60);
    expect(dragMsgs(t)).toEqual([]);

    // 2. Modifiers, non-primary, untrusted
    for (const over of [{ button: 2 }, { button: 1 }, { shiftKey: true }, { metaKey: true }, { altKey: true }, { ctrlKey: true }, { isTrusted: false }]) {
      down(t, t.hero, 200, 60, over);
      move(t, 230, 60, over);
      up(t, 230, 60);
      expect([over, dragMsgs(t)]).toEqual([over, []]);
    }

    // 3. Outside every frame (`note`)
    const u = textCanvas();
    u.carets.set("200,105", null);
    click(u.canvas, u.note);
    down(u, u.note, 200, 105);
    move(u, 230, 105);
    up(u, 230, 105);
    expect(dragMsgs(u)).toEqual([]);

    // 4. Empty data-doan-frame=""
    const v = textCanvas();
    v.hero.attrs["data-doan-frame"] = "";
    v.carets.set("200,60", null);
    click(v.canvas, v.hero);
    down(v, v.hero, 200, 60);
    move(v, 230, 60);
    up(v, 230, 60);
    expect(dragMsgs(v)).toEqual([]);

    // 5. Reanchoring (`pending !== null`)
    const w = textCanvas();
    selectHero(w);
    w.canvas.fromParent({ type: "select-anchor", seq: 10, selector: "#missing-for-now" });
    down(w, w.hero, 200, 60);
    move(w, 230, 60);
    up(w, 230, 60);
    expect(dragMsgs(w)).toEqual([]);

    // 6. Picking active
    const p = textCanvas();
    const pDoc = docToken(p);
    selectHero(p);
    p.canvas.fromParent({ type: "pick-start", seq: 1, document: pDoc });
    down(p, p.hero, 200, 60);
    move(p, 230, 60);
    up(p, 230, 60);
    expect(dragMsgs(p)).toEqual([]);

    // 7. Space held
    const s = textCanvas();
    selectHero(s);
    s.canvas.fireWindow("keydown", input({ target: s.canvas.body, key: " ", code: "Space" }));
    down(s, s.hero, 200, 60);
    move(s, 230, 60);
    up(s, 230, 60);
    expect(dragMsgs(s)).toEqual([]);
  });

  // The app maps these points onto the iframe's box on the board, so they stay in the iframe's viewport even when the
  // canvas document itself is scrolled; adding scrollX/scrollY moves the ghost chip and the drop by the scroll.
  test("posts viewport coordinates in a scrolled document", () => {
    const t = textCanvas();
    const doc = docToken(t);
    selectHero(t);
    t.canvas.context.scrollX = 25;
    const points: [number, number][] = [];
    t.doc.elementFromPoint = (x: number, y: number) => { points.push([x, y]); return t.side; };
    down(t, t.hero, 200, 60);
    move(t, 220, 60);
    move(t, 300, 90);
    up(t, 310, 95);
    expect(dragMsgs(t)).toEqual([
      { type: "selection-drag-start", document: doc, x: 220, y: 60 },
      { type: "selection-drag-move", document: doc, x: 300, y: 90 },
      { type: "selection-drag-end", document: doc, x: 310, y: 95 },
    ]);
    expect(points.at(-1)).toEqual([310, 95]);
  });

  test("blocks contextmenu during drag, cancels on (buttons & 1) === 0, Escape, blur, pointercancel, and selection-drag-cancel", () => {
    const t = textCanvas();
    const doc = docToken(t);
    selectHero(t);

    // Start drag and verify contextmenu is blocked + (buttons & 1) === 0 cancels
    down(t, t.hero, 200, 60);
    move(t, 220, 60);
    expect(dragMsgs(t).at(-1)).toEqual({ type: "selection-drag-start", document: doc, x: 220, y: 60 });

    const ctx = input({ target: t.hero, button: 2, buttons: 3 });
    t.canvas.fireWindow("contextmenu", ctx);
    expect([ctx.prevented, ctx.stopped]).toEqual([true, true]);
    expect(ofType(t.canvas, "context")).toEqual([]);

    // Release primary button while right button stays held -> buttons === 2 -> (buttons & 1) === 0
    move(t, 240, 60, { buttons: 2 });
    expect(dragMsgs(t).at(-1)).toEqual({ type: "selection-drag-end", document: doc, cancelled: true });
    expect(t.captured.size).toBe(0);

    // Escape in iframe cancels drag without forwarding key: Escape
    down(t, t.hero, 200, 60);
    move(t, 220, 60);
    const keysBefore = ofType(t.canvas, "key").length;
    const esc = input({ target: t.canvas.body, key: "Escape", code: "Escape" });
    t.canvas.fireWindow("keydown", esc);
    expect(esc.prevented).toBe(true);
    expect(dragMsgs(t).at(-1)).toEqual({ type: "selection-drag-end", document: doc, cancelled: true });
    expect(ofType(t.canvas, "key")).toHaveLength(keysBefore);

    // blur cancels drag
    down(t, t.hero, 200, 60);
    move(t, 220, 60);
    t.canvas.fireWindow("blur", input({ target: null }));
    expect(dragMsgs(t).at(-1)).toEqual({ type: "selection-drag-end", document: doc, cancelled: true });

    // pointercancel cancels drag
    down(t, t.hero, 200, 60);
    move(t, 220, 60);
    t.canvas.fireWindow("pointercancel", input({ target: t.canvas.html, ...at(220, 60) }));
    expect(dragMsgs(t).at(-1)).toEqual({ type: "selection-drag-end", document: doc, cancelled: true });

    // selection-drag-cancel command cleans up without echoing selection-drag-end
    down(t, t.hero, 200, 60);
    move(t, 220, 60);
    const countBefore = dragMsgs(t).length;
    t.canvas.fromParent({ type: "selection-drag-cancel", document: doc });
    expect(t.captured.size).toBe(0);
    expect(t.ours()).not.toContain("*{cursor:grabbing!important}");
    expect(dragMsgs(t)).toHaveLength(countBefore);
  });

  test("applies selection-drag-cursor commands (grabbing/copy/default) for current document only and ignores shortcuts during drag", () => {
    const t = textCanvas();
    const doc = docToken(t);
    selectHero(t);

    down(t, t.hero, 200, 60);
    move(t, 220, 60);
    expect(t.ours()).toContain("*{cursor:grabbing!important}");

    t.canvas.fromParent({ type: "selection-drag-cursor", document: "wrong-doc", cursor: "copy" });
    expect(t.ours()).toContain("*{cursor:grabbing!important}");

    t.canvas.fromParent({ type: "selection-drag-cursor", document: doc, cursor: "copy" });
    expect(t.ours()).toContain("*{cursor:copy!important}");

    t.canvas.fromParent({ type: "selection-drag-cursor", document: doc, cursor: "default" });
    expect(t.ours()).toContain("*{cursor:default!important}");

    t.canvas.fromParent({ type: "selection-drag-cursor", document: doc, cursor: "not-allowed" });
    expect(t.ours()).toContain("*{cursor:default!important}");

    // Shortcuts V/H/Space/Alt are suppressed during drag
    const keysBefore = ofType(t.canvas, "key").length;
    for (const ev of [
      { key: "v", code: "KeyV" },
      { key: "h", code: "KeyH" },
      { key: " ", code: "Space" },
      { key: "Alt", code: "AltLeft" },
    ]) t.canvas.fireWindow("keydown", input({ target: t.canvas.body, ...ev }));
    expect(ofType(t.canvas, "key")).toHaveLength(keysBefore);

    up(t, 220, 60);
    expect(t.ours().filter(s => s.includes("cursor:"))).toEqual([]);
  });
});

describe("findText", () => {
  const norm = (text: string, pre = false) => findText([{ text, pre }]).text;

  test("folds case and composes to NFC", () => {
    expect(norm("Pay NOW")).toBe("pay now");
    expect(norm("Café")).toBe("café");
  });

  test("composes Hangul written as jamo", () => {
    expect(norm("한글")).toBe("한글");
  });

  test("collapses a run of whitespace to one space, also across a block's text nodes", () => {
    expect(norm("a \n\t  b")).toBe("a b");
    expect(findText([{ text: "Pay ", pre: false }, { text: "  now", pre: false }]).text).toBe("pay now");
  });

  test("keeps every space of pre text, each as a space", () => {
    expect(norm("a  \n b", true)).toBe("a    b");
  });

  test("lowercases İ to i̇ and leaves ß as it is", () => {
    expect(norm("İ")).toBe("i̇");
    expect(norm("Straße")).toBe("straße");
  });

  test("keeps an emoji ZWJ sequence whole", () => {
    expect(norm("A👩‍💻B")).toBe("a👩‍💻b");
  });

  test("a non-breaking space reads as a space", () => {
    expect(norm("a b")).toBe("a b");
  });
});

describe("findMatches", () => {
  type Piece = string | { text: string; pre: boolean };
  const ranges = (pieces: Piece[], query: string, max = 1000) =>
    findMatches(findText(pieces.map(piece => typeof piece === "string" ? { text: piece, pre: false } : piece)), findText([{ text: query, pre: false }]).text, max);

  test("maps a match back to its text node and source offsets", () => {
    expect(ranges(["Hello Pay now"], "PAY")).toEqual([{ start: [0, 6], end: [0, 9] }]);
  });

  test("finds a match across inline text nodes", () => {
    expect(ranges(["Pay", " now"], "pay now")).toEqual([{ start: [0, 0], end: [1, 4] }]);
  });

  test("a single space in the query matches a run of spaces", () => {
    expect(ranges(["Pay   now"], "pay now")).toEqual([{ start: [0, 0], end: [0, 9] }]);
    expect(ranges(["Pay", "   ", "now"], "pay  now")).toEqual([{ start: [0, 0], end: [2, 3] }]);
  });

  test("never cuts a character in the middle", () => {
    // İ lowercases to two units; a query for its first still takes the whole letter.
    expect(ranges(["İstanbul"], "i")).toEqual([{ start: [0, 0], end: [0, 1] }]);
    expect(ranges(["Café au lait"], "café")).toEqual([{ start: [0, 0], end: [0, 5] }]);
    expect(ranges(["Café"], "cafe")).toEqual([]);
    expect(ranges(["a👩‍💻b"], "👩‍💻")).toEqual([{ start: [0, 1], end: [0, 6] }]);
    expect(ranges(["한글"], "한")).toEqual([{ start: [0, 0], end: [0, 3] }]);
  });

  test("does not find ss in ß", () => {
    expect(ranges(["Straße"], "strasse")).toEqual([]);
  });

  test("matches do not overlap, and stop at the cap", () => {
    expect(ranges(["aaaa"], "aa")).toEqual([{ start: [0, 0], end: [0, 2] }, { start: [0, 2], end: [0, 4] }]);
    expect(ranges(["a a a a"], "a", 3)).toHaveLength(3);
  });

  test("an empty query finds nothing", () => {
    expect(ranges(["anything"], "")).toEqual([]);
  });
});

describe("findRectShown", () => {
  test("keeps a rect inside the viewport", () => {
    expect(findRectShown({ x: 10, y: 20, width: 30, height: 12 }, 800, 600)).toEqual({ x: 10, y: 20, width: 30, height: 12 });
  });

  test("cuts a rect to the viewport and drops one outside it", () => {
    expect(findRectShown({ x: -10, y: 590, width: 30, height: 20 }, 800, 600)).toEqual({ x: 0, y: 590, width: 20, height: 10 });
    expect(findRectShown({ x: 900, y: 20, width: 30, height: 12 }, 800, 600)).toBeNull();
  });

  test("drops a rect of 1 px² or less", () => {
    expect(findRectShown({ x: 10, y: 10, width: 1, height: 1 }, 800, 600)).toBeNull();
    expect(findRectShown({ x: 10, y: 10, width: 0, height: 20 }, 800, 600)).toBeNull();
    expect(findRectShown({ x: 10, y: 10, width: 2, height: 1 }, 800, 600)).toEqual({ x: 10, y: 10, width: 2, height: 1 });
  });

  test("after its ancestors' clip, text an overflow box hides is gone", () => {
    const box = { position: "static", overflowX: "hidden", overflowY: "hidden", display: "block", box: { x: 0, y: 0, width: 100, height: 20 } };
    expect(findRectShown(visibleRect({ x: 90, y: 0, width: 40, height: 16 }, "static", [box]), 800, 600)).toEqual({ x: 90, y: 0, width: 10, height: 16 });
    expect(findRectShown(visibleRect({ x: 120, y: 0, width: 40, height: 16 }, "static", [box]), 800, 600)).toBeNull();
  });
});

describe("insetBox", () => {
  const box = { x: 100, y: 50, width: 200, height: 40 };

  test("cuts an inset() clip-path's px and % (of the border box) from each side, as margins are written", () => {
    expect(insetBox("inset(10px)", box)).toEqual({ x: 110, y: 60, width: 180, height: 20 });
    expect(insetBox("inset(0px 50% 0px 0px)", box)).toEqual({ x: 100, y: 50, width: 100, height: 40 });
    expect(insetBox("inset(10% 25%)", box)).toEqual({ x: 150, y: 54, width: 100, height: 32 });
    expect(insetBox("inset(1px 2px 3px)", box)).toEqual({ x: 102, y: 51, width: 196, height: 36 });
  });

  test("ignores the rounded corners", () => {
    expect(insetBox("inset(0px round 12px)", box)).toEqual(box);
    expect(insetBox("inset(4px round 50% / 10px)", box)).toEqual({ x: 104, y: 54, width: 192, height: 32 });
  });

  test("an inset of half or more on both sides leaves nothing", () => {
    expect(insetBox("inset(50%)", box)).toEqual({ x: 200, y: 70, width: 0, height: 0 });
    expect(insetBox("inset(60%)", box)).toMatchObject({ width: 0, height: 0 });
  });

  test("other shapes, none and values it cannot read clip nothing it knows of", () => {
    for (const value of ["none", "circle(50%)", "ellipse(10px 20px)", "polygon(0 0, 10px 0, 0 10px)", 'path("M0 0")', 'url("#c")', "inset(calc(10% + 2px))", "inset(1em)"]) expect(insetBox(value, box)).toBeNull();
  });
});

describe("findRectShown with clip-path boxes", () => {
  test("cuts a rect to every box an ancestor's inset() leaves", () => {
    expect(findRectShown({ x: 0, y: 0, width: 100, height: 10 }, 800, 600, [{ x: 0, y: 0, width: 50, height: 600 }])).toEqual({ x: 0, y: 0, width: 50, height: 10 });
    expect(findRectShown({ x: 0, y: 0, width: 100, height: 10 }, 800, 600, [{ x: 50, y: 5, width: 0, height: 0 }])).toBeNull();
  });
});

describe("canvasScript find in a real DOM", { timeout: 60_000 }, () => {
  type Frame = Awaited<ReturnType<ElectronDom["load"]>>;
  const toCanvas = (frame: Frame, data: unknown) =>
    frame.parentFrame()!.evaluate(message => (window as unknown as { doanFrame: HTMLIFrameElement }).doanFrame.contentWindow!.postMessage(message, "*"), data);
  const open = async (body: string) => {
    const frame = await dom.load(`<!doctype html><html><head><script>${canvasScriptSource()}</script></head><body>${body}</body></html>`);
    const layout = (await dom.flush(frame)).find(message => (message as { type?: unknown }).type === "layout") as { document: string };
    return { frame, document: layout.document };
  };
  const findsOf = (messages: unknown[]) => messages.filter(message => (message as { type?: unknown }).type === "find") as FindMessage[];
  const ask = (frame: Frame, seq: number, document: string, query: string) => toCanvas(frame, { type: "find", seq, document, query });
  const answer = async (frame: Frame, document: string, query: string, seq = 1) => {
    await ask(frame, seq, document, query);
    const finds = findsOf(await dom.flush(frame));
    expect(finds.map(find => find.seq)).toContain(seq);
    return finds.find(find => find.seq === seq)!;
  };

  const checkout = `
    <div data-doan-frame="checkout" data-doan-title="Checkout" style="width:400px">
      <button data-doan-id="pay"><b>Pay</b> now</button>
      <p>Pay later</p>
    </div>
    <h1>Board: pay attention</h1>`;

  test("answers each visible match in document order with its rects, anchor and frame", async () => {
    const { frame, document } = await open(checkout);
    const found = await answer(frame, document, "PAY");
    expect(found).toMatchObject({ type: "find", document, seq: 1 });
    expect(parseCanvasMessage(found)).toEqual(found);
    expect(found.matches.map(match => match.frame)).toEqual(["checkout", "checkout", null]);
    expect(found.matches[0]!.anchor).toEqual({ selector: '[data-doan-id="pay"] > b:nth-of-type(1)' });
    expect(found.matches[1]!.anchor.doanId).toBeUndefined();
    expect(found.matches.every(match => match.rects.length > 0 && match.rects.every(rect => rect.width > 0 && rect.height > 0))).toBe(true);
    const [first, second, third] = found.matches.map(match => match.rects[0]!);
    expect(first!.y).toBeLessThan(second!.y);
    expect(second!.y).toBeLessThan(third!.y);
  });

  test("a match across inline nodes is anchored at the element holding all of it", async () => {
    const { frame, document } = await open(checkout);
    const found = await answer(frame, document, "pay  now");
    expect(found.matches).toHaveLength(1);
    expect(found.matches[0]!.anchor).toEqual({ selector: '[data-doan-id="pay"]', doanId: "pay" });
  });

  test("a match whose holder is a frame anchors to that frame", async () => {
    const { frame, document } = await open(`<section data-doan-frame="hero" data-doan-title="Hero">Hello there</section>`);
    const found = await answer(frame, document, "hello");
    expect(found.matches[0]).toMatchObject({ anchor: { selector: '[data-doan-frame="hero"]', frame: "hero" }, frame: "hero" });
  });

  test("leaves out text nobody can see", async () => {
    const { frame, document } = await open(`
      <p>secret shown</p>
      <p style="display:none">secret</p>
      <p style="visibility:hidden">secret</p>
      <p style="opacity:0">secret</p>
      <div style="opacity:0"><p>secret</p></div>
      <span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap">secret</span>
      <p style="clip-path:inset(50%)">secret</p>
      <div style="width:60px;height:20px;overflow:hidden;white-space:nowrap"><span style="margin-left:200px">secret</span></div>
      <script>"secret"</script><style>/* secret */</style><template>secret</template><noscript>secret</noscript>
      <textarea>secret</textarea>`);
    const found = await answer(frame, document, "secret");
    expect(found.matches).toHaveLength(1);
  });

  // A display: contents element has no box, so checkVisibility() is false on it though its text shows.
  test("finds text whose parent is display: contents, and still leaves it out under a hidden or invisible ancestor", async () => {
    const { frame, document } = await open(`
      <section data-doan-frame="pay" data-doan-title="Pay" style="display:contents">Pay now<span> later</span></section>
      <div style="display:contents">Hello <b>bold</b></div>
      <div style="display:none"><div style="display:contents">Hello hidden</div></div>
      <div style="visibility:hidden"><div style="display:contents">Hello hidden</div></div>
      <div style="display:contents;visibility:hidden">Hello hidden</div>`);
    const pay = await answer(frame, document, "pay now", 1);
    expect(pay.matches).toHaveLength(1);
    expect(pay.matches[0]!.frame).toBe("pay");
    expect((await answer(frame, document, "hello", 2)).matches).toHaveLength(1);
  });

  // checkVisibility() looks only at ancestors that skip their contents, never at the text's own holder.
  test("leaves out text its own holder skips: a closed details (not its summary), content-visibility: hidden, until-found", async () => {
    const { frame, document } = await open(`
      <details><summary>tap summary</summary>tap direct<div style="display:contents">tap contents</div><p>tap child</p></details>
      <details open><summary>open summary</summary>tap open</details>
      <div style="content-visibility:hidden">tap cv</div>
      <div hidden="until-found">tap until</div>`);
    const texts = async (query: string, seq: number) => (await answer(frame, document, query, seq)).matches.length;
    expect(await texts("tap direct", 1)).toBe(0);
    expect(await texts("tap contents", 2)).toBe(0);
    expect(await texts("tap child", 3)).toBe(0);
    expect(await texts("tap summary", 4)).toBe(1);
    expect(await texts("tap open", 5)).toBe(1);
    expect(await texts("open summary", 6)).toBe(1);
    expect(await texts("tap cv", 7)).toBe(0);
    expect(await texts("tap until", 8)).toBe(0);
  });

  test("clip-path inset(): sr-only text is dropped, a rounded card's text kept, a half cut keeps the half that shows", async () => {
    const { frame, document: token } = await open(`
      <span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap">hidden label</span>
      <div style="clip-path:inset(0 round 12px);padding:12px;width:300px"><p>card text</p></div>
      <div style="clip-path:inset(0 50% 0 0);width:400px;font:20px monospace;white-space:nowrap"><span>halfhalfhalfhalf</span></div>`);
    expect((await answer(frame, token, "hidden label", 1)).matches).toHaveLength(0);
    expect((await answer(frame, token, "card text", 2)).matches).toHaveLength(1);
    const half = await answer(frame, token, "halfhalfhalfhalf", 3);
    expect(half.matches).toHaveLength(1);
    const line = (await frame.evaluate(() => document.querySelectorAll("div")[1]!.querySelector("span")!.getBoundingClientRect().width));
    const box = await frame.evaluate(() => document.querySelectorAll("div")[1]!.getBoundingClientRect());
    expect(half.matches[0]!.rects[0]!.width).toBeCloseTo(Math.min(line, box.width / 2), 0);
  });

  test("does not join text across a block boundary, and does across inline elements", async () => {
    const { frame, document } = await open(`<div>Hello<p>World</p>again</div><div><span>Ab</span><em>cd</em></div><div><span style="display:inline-block">Ef</span>gh</div>`);
    expect((await answer(frame, document, "helloworld", 1)).matches).toHaveLength(0);
    expect((await answer(frame, document, "worldagain", 2)).matches).toHaveLength(0);
    expect((await answer(frame, document, "helloagain", 3)).matches).toHaveLength(0);
    expect((await answer(frame, document, "abcd", 4)).matches).toHaveLength(1);
    expect((await answer(frame, document, "efgh", 5)).matches).toHaveLength(0);
  });

  test("answers viewport rects and leaves out text scrolled out of the viewport sideways", async () => {
    const { frame, document } = await open(`<p>near</p><div style="position:relative;width:6000px;height:20px"><span style="position:absolute;left:5000px">far</span></div>`);
    await frame.evaluate(() => scrollTo(4800, 0));
    expect((await answer(frame, document, "near", 1)).matches).toHaveLength(0);
    const far = await answer(frame, document, "far", 2);
    expect(far.matches).toHaveLength(1);
    // 5000 + body margin − 4800 of scroll: a viewport point, never the document's.
    expect(far.matches[0]!.rects[0]!.x).toBeCloseTo(208, 0);
  });

  test(`stops at ${MAX_FIND_MATCHES} matches and ${MAX_FIND_RECTS} rects a match`, async () => {
    const many = Array.from({ length: MAX_FIND_MATCHES + 1 }, () => "<span>ab </span>").join("");
    // Small enough to stay inside this harness's viewport: the app grows the iframe to the document, this harness does not.
    const { frame, document } = await open(`<p style="font-size:4px;margin:0">${many}</p><p style="font-size:4px;margin:0">${"<span>x</span> ".repeat(100)}</p>`);
    expect((await answer(frame, document, "ab", 1)).matches).toHaveLength(MAX_FIND_MATCHES);
    const long = await answer(frame, document, "x ".repeat(50).trim(), 2);
    expect(long.matches[0]!.rects).toHaveLength(MAX_FIND_RECTS);
  });

  test("runs on its own seq channel for its document, and leaves the selection as it was", async () => {
    const { frame, document } = await open(checkout);
    await toCanvas(frame, { type: "select-anchor", seq: 5, doanId: "pay" });
    await ask(frame, 1, document, "pay");
    await ask(frame, 1, document, "pay");
    await ask(frame, 0, document, "pay");
    for (const bad of [{ type: "find", seq: 2, document: "an earlier document", query: "pay" }, { type: "find", seq: 2, query: "pay" }, { type: "find", seq: 2.5, document, query: "pay" }, { type: "find", seq: 2, document, query: 3 }, { type: "find", seq: 2, document, query: "p".repeat(MAX_FIND_QUERY + 1) }]) await toCanvas(frame, bad);
    await ask(frame, 2, document, "later");
    await toCanvas(frame, { type: "measure" });
    const messages = await dom.flush(frame);
    expect(findsOf(messages).map(find => [find.seq, find.matches.length])).toEqual([[1, 3], [2, 1]]);
    const selects = messages.filter(message => (message as { type?: unknown }).type === "select") as { seq: number }[];
    expect(selects.map(message => message.seq)).toEqual([5]);
    expect((messages.filter(message => (message as { type?: unknown }).type === "layout").at(-1) as { seq: number }).seq).toBe(5);
  });

  test("answers no matches for a blank query", async () => {
    const { frame, document } = await open(checkout);
    expect((await answer(frame, document, "   ")).matches).toEqual([]);
  });
});

describe("toggleSelection", () => {
  interface TreeNode { id: string; parent?: TreeNode }
  const contains = (ancestor: TreeNode, descendant: TreeNode): boolean => {
    for (let at: TreeNode | undefined = descendant; at !== undefined; at = at.parent) if (at === ancestor) return true;
    return false;
  };
  const root: TreeNode = { id: "root" };
  const frameA: TreeNode = { id: "frameA", parent: root };
  const innerA: TreeNode = { id: "innerA", parent: frameA };
  const leafA: TreeNode = { id: "leafA", parent: innerA };
  const siblingLeafA: TreeNode = { id: "siblingLeafA", parent: innerA };
  const frameB: TreeNode = { id: "frameB", parent: root };
  const note: TreeNode = { id: "note", parent: root };

  test("adds to an empty list and removes when toggled again", () => {
    expect(toggleSelection<TreeNode>([], frameA, { contains, cap: 32 })).toEqual({ list: [frameA] });
    expect(toggleSelection([frameA], frameA, { contains, cap: 32 })).toEqual({ list: [] });
  });

  test("adds unrelated nodes in order and preserves order when removing the last", () => {
    expect(toggleSelection([frameA], frameB, { contains, cap: 32 })).toEqual({ list: [frameA, frameB] });
    expect(toggleSelection([frameA, frameB, note], note, { contains, cap: 32 })).toEqual({ list: [frameA, frameB] });
    expect(toggleSelection([frameA, frameB, note], frameA, { contains, cap: 32 })).toEqual({ list: [frameB, note] });
  });

  test("replaces an existing ancestor or descendant and appends the new target", () => {
    expect(toggleSelection([frameA, frameB], leafA, { contains, cap: 32 })).toEqual({ list: [frameB, leafA] });
    expect(toggleSelection([leafA, siblingLeafA, frameB], frameA, { contains, cap: 32 })).toEqual({ list: [frameB, frameA] });
  });

  test("when both an ancestor and descendant are present, adding a nearer ancestor replaces both", () => {
    expect(toggleSelection([frameA, leafA, frameB], innerA, { contains, cap: 32 })).toEqual({ list: [frameB, innerA] });
  });

  test("enforces the cap: allows 31->32, refuses unrelated 33rd, allows replacement at 32", () => {
    const items = Array.from({ length: 33 }, (_, i): TreeNode => ({ id: `n${i}`, parent: root }));
    const childOf0: TreeNode = { id: "child0", parent: items[0]! };
    const thirtyOne = items.slice(0, 31);
    const thirtyTwo = items.slice(0, 32);
    const at32 = toggleSelection(thirtyOne, items[31]!, { contains, cap: 32 });
    expect("list" in at32 && at32.list).toHaveLength(32);
    expect(toggleSelection(thirtyTwo, items[32]!, { contains, cap: 32 })).toEqual({ refused: "cap" });
    const replaced = toggleSelection(thirtyTwo, childOf0, { contains, cap: 32 });
    expect("list" in replaced && replaced.list).toHaveLength(32);
    expect("list" in replaced && replaced.list.at(-1)).toBe(childOf0);
    expect("list" in replaced && replaced.list.includes(items[0]!)).toBe(false);
  });
});

describe("stepBase", () => {
  interface TreeNode { id: string; parent?: TreeNode }
  const contains = (ancestor: TreeNode, descendant: TreeNode): boolean => {
    for (let at: TreeNode | undefined = descendant; at !== undefined; at = at.parent) if (at === ancestor) return true;
    return false;
  };
  const root: TreeNode = { id: "root" };
  const frameA: TreeNode = { id: "frameA", parent: root };
  const leafA: TreeNode = { id: "leafA", parent: frameA };
  const frameB: TreeNode = { id: "frameB", parent: root };
  const leafC: TreeNode = { id: "leafC", parent: root };

  test("returns null for an empty list", () => {
    expect(stepBase<TreeNode>([], leafA, contains)).toBeNull();
  });

  test("returns the selected node containing the hit, or the last selection when none contains it", () => {
    expect(stepBase([frameA, frameB], leafA, contains)).toBe(frameA);
    expect(stepBase([frameA, frameB], frameA, contains)).toBe(frameA);
    expect(stepBase([frameA, frameB], leafC, contains)).toBe(frameB);
  });
});

describe("canvasScript multi-selection", () => {
  function multiCanvas() {
    const btnA = node("button", { "data-doan-id": "btn-a" }, [], { rect: { left: 15, top: 15, width: 40, height: 20 } });
    const innerA = node("section", { "data-doan-frame": "inner-a" }, [btnA], { rect: { left: 10, top: 10, width: 100, height: 80 } });
    const frameA = node("section", { "data-doan-frame": "frame-a" }, [innerA], { rect: { left: 0, top: 0, width: 200, height: 200 } });
    const btnB = node("button", { "data-doan-id": "btn-b" }, [], { rect: { left: 260, top: 20, width: 40, height: 20 } });
    const frameB = node("section", { "data-doan-frame": "frame-b" }, [btnB], { rect: { left: 250, top: 0, width: 200, height: 200 } });
    const emptyFrame = node("section", { "data-doan-frame": "" }, [node("span", { "data-doan-id": "in-empty" })], { rect: { left: 500, top: 0, width: 100, height: 100 } });
    const dup1 = node("section", { "data-doan-frame": "dup" }, [], { rect: { left: 620, top: 0, width: 100, height: 100 } });
    const dup2 = node("section", { "data-doan-frame": "dup" }, [], { rect: { left: 740, top: 0, width: 100, height: 100 } });
    const note = node("aside", { "data-doan-id": "note-1" }, [], { rect: { left: 0, top: 240, width: 120, height: 40 } });
    const main = node("main", {}, [frameA, frameB, emptyFrame, dup1, dup2, note]);
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [main]) });
    canvas.posted.length = 0;
    return { canvas, btnA, innerA, frameA, btnB, frameB, emptyFrame, dup1, dup2, note, main };
  }

  const targetIds = (message: Record<string, unknown>) =>
    ((message.targets as { frame?: { id: string }; element?: { doanId?: string } }[] | undefined) ?? []).map(t => t.element?.doanId ?? t.frame?.id);

  test("Shift-click adds, steps from stepBase replacing ancestor, Shift-⌘-click selects direct, and toggling off removes", () => {
    const { canvas, frameA, innerA, btnA, frameB, btnB, note } = multiCanvas();
    click(canvas, frameA);
    click(canvas, frameB, { shiftKey: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-a", "frame-b"]);

    // Shift-click inside frameA steps into innerA (using stepBase = frameA) and replaces frameA.
    click(canvas, btnA, { shiftKey: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-b", "inner-a"]);

    // Shift-⌘-click on btnB skips frame step and replaces frameB.
    click(canvas, btnB, { shiftKey: true, metaKey: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["inner-a", "btn-b"]);

    // Shift-click note outside frames mixes note into selection.
    click(canvas, note, { shiftKey: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["inner-a", "btn-b", "note-1"]);

    // Shift-click already selected innerA removes it; remaining order stays.
    click(canvas, innerA, { shiftKey: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["btn-b", "note-1"]);

    // Toggling off the last remaining item clears selection.
    click(canvas, btnB, { shiftKey: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["note-1"]);
    click(canvas, note, { shiftKey: true });
    expect(ofType(canvas, "clear")).toHaveLength(1);
  });

  test("label Shift-press (pick-frame with shift: true) toggles the top-level frame", () => {
    const { canvas, frameA } = multiCanvas();
    click(canvas, frameA);
    // Frame index 2 is frame-b (0: frame-a, 1: inner-a, 2: frame-b).
    canvas.fromParent({ type: "pick-frame", seq: 10, index: 2, id: "frame-b", shift: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-a", "frame-b"]);
    canvas.fromParent({ type: "pick-frame", seq: 11, index: 0, id: "frame-a", shift: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-b"]);
    canvas.fromParent({ type: "pick-frame", seq: 12, index: 2, id: "frame-b", shift: true });
    expect(ofType(canvas, "clear")).toHaveLength(1);
  });

  test("plain click on a selected node narrows to it without stepping in; plain click outside selects normally", () => {
    const { canvas, frameA, btnA, frameB, note } = multiCanvas();
    click(canvas, frameA);
    click(canvas, frameB, { shiftKey: true });
    // Plain click on btnA inside selected frameA narrows to frameA without stepping into innerA.
    click(canvas, btnA);
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-a"]);
    // Plain click outside selects the outside target.
    click(canvas, frameB, { shiftKey: true });
    click(canvas, note);
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["note-1"]);
  });

  test("Picker Shift-click still picks a point, and Hand Shift-click selects nothing", () => {
    const { canvas, frameA, frameB } = multiCanvas();
    canvas.fromParent({ type: "measure" });
    const document = (ofType(canvas, "layout").at(-1) as { document: string }).document;
    canvas.fromParent({ type: "pick-start", seq: 1, document });
    click(canvas, frameA, { shiftKey: true, clientX: 42, clientY: 84 });
    expect(ofType(canvas, "picked")).toEqual([expect.objectContaining({ point: { x: 42 + Number(canvas.context.scrollX), y: 84 + Number(canvas.context.scrollY) } })]);
    expect(ofType(canvas, "select")).toHaveLength(0);
    canvas.fromParent({ type: "pick-cancel", seq: 2, document });

    // Hand mode: Shift-click selects nothing.
    canvas.fromParent({ type: "hover-hand", seq: 3, hand: true });
    click(canvas, frameB, { shiftKey: true });
    expect(ofType(canvas, "select")).toHaveLength(0);
  });

  test("33rd Shift-click sends refused and leaves the 32 selected nodes unchanged", () => {
    const frames = Array.from({ length: 33 }, (_, i) => node("section", { "data-doan-frame": `f${i}` }, [], { rect: { left: i * 10, top: 0, width: 10, height: 10 } }));
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, frames) });
    canvas.posted.length = 0;
    click(canvas, frames[0]!);
    for (let i = 1; i < 32; i++) click(canvas, frames[i]!, { shiftKey: true });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toHaveLength(32);

    click(canvas, frames[32]!, { shiftKey: true });
    const last = ofType(canvas, "select").at(-1)!;
    expect(last.refused).toBe("cap");
    expect(last.targets).toEqual([]);
    // Layout still reports all 32 selected rects.
    canvas.fromParent({ type: "measure" });
    expect((ofType(canvas, "layout").at(-1) as { selectedRects: unknown[] }).selectedRects).toHaveLength(32);
  });

  test("hover recomputes on Shift down/up and hover-shift command", () => {
    const { canvas, frameA, btnA, innerA, frameB } = multiCanvas();
    click(canvas, frameA);
    click(canvas, frameB, { shiftKey: true });
    canvas.posted.length = 0;

    // Hovering btnA inside selected frameA without Shift hides hover (plain click narrows to frameA).
    canvas.fireWindow("pointermove", input({ target: btnA, shiftKey: false }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)?.rect).toBeNull();

    // Pressing Shift recomputes hover to innerA (the next Shift-click target).
    canvas.fireWindow("keydown", input({ target: canvas.body, key: "Shift", shiftKey: true }));
    expect(ofType(canvas, "hover").at(-1)?.rect).toEqual({ x: innerA.rect.left, y: innerA.rect.top, width: innerA.rect.width, height: innerA.rect.height });

    // Releasing Shift recomputes hover back to null.
    canvas.fireWindow("keyup", input({ target: canvas.body, key: "Shift", shiftKey: false }));
    expect(ofType(canvas, "hover").at(-1)?.rect).toBeNull();

    // App-driven hover-shift command also recomputes hover.
    canvas.fromParent({ type: "hover-shift", seq: 1, shift: true });
    expect(ofType(canvas, "hover").at(-1)?.rect).toEqual({ x: innerA.rect.left, y: innerA.rect.top, width: innerA.rect.width, height: innerA.rect.height });
    canvas.fromParent({ type: "hover-shift", seq: 2, shift: false });
    expect(ofType(canvas, "hover").at(-1)?.rect).toBeNull();
  });

  test("Shift-click bumps selection seq and leaves hover seq unchanged", () => {
    const { canvas, frameA, frameB } = multiCanvas();
    canvas.fromParent({ type: "hover-shift", seq: 7, shift: false });
    click(canvas, frameA);
    const seqBefore = ofType(canvas, "select").at(-1)!.seq as number;
    click(canvas, frameB, { shiftKey: true });
    expect(ofType(canvas, "select").at(-1)!.seq).toBe(seqBefore + 1);
    // Hover posted after Shift-click still uses hoverSeq (7), never selection seq.
    canvas.fireWindow("pointermove", input({ target: frameA, shiftKey: true }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)!.seq).toBe(7);
  });

  test("Shift-press starts neither text drag nor selection drag, and Shift-click clears a text range", () => {
    const { canvas, one, hero, side } = textCanvas();
    // Create a text range on `one`.
    canvas.fireWindow("pointerdown", input({ target: one, pointerId: 1, clientX: 5, clientY: 5, screenX: 5, screenY: 5 }));
    canvas.fireWindow("pointermove", input({ target: one, pointerId: 1, buttons: 1, clientX: 50, clientY: 5, screenX: 50, screenY: 5 }));
    canvas.runFrame();
    canvas.fireWindow("pointerup", input({ target: one, pointerId: 1, clientX: 50, clientY: 5, screenX: 50, screenY: 5 }));
    expect((ofType(canvas, "text-range").at(-1) as { rects: unknown[] }).rects.length).toBeGreaterThan(0);

    // Select hero and side so selection drag would normally arm on hero.
    click(canvas, hero);
    click(canvas, side, { shiftKey: true });
    // Re-create a text range to confirm Shift-press clears it.
    canvas.fireWindow("pointerdown", input({ target: one, pointerId: 2, clientX: 5, clientY: 5, screenX: 5, screenY: 5 }));
    canvas.fireWindow("pointermove", input({ target: one, pointerId: 2, buttons: 1, clientX: 50, clientY: 5, screenX: 50, screenY: 5 }));
    canvas.runFrame();
    canvas.fireWindow("pointerup", input({ target: one, pointerId: 2, clientX: 50, clientY: 5, screenX: 50, screenY: 5 }));
    canvas.posted.length = 0;

    // Shift-press clears the text range and starts neither text drag nor selection drag.
    canvas.fireWindow("pointerdown", input({ target: one, pointerId: 3, shiftKey: true, clientX: 5, clientY: 5, screenX: 5, screenY: 5 }));
    expect((ofType(canvas, "text-range").at(-1) as { rects: unknown[] }).rects).toEqual([]);
    canvas.fireWindow("pointermove", input({ target: one, pointerId: 3, buttons: 1, shiftKey: true, clientX: 60, clientY: 5, screenX: 60, screenY: 5 }));
    canvas.runFrame();
    expect(ofType(canvas, "selection-drag-start")).toHaveLength(0);
    expect(ofType(canvas, "text-range").filter(m => m.dragging === true)).toHaveLength(0);
  });

  test("selection drag starts from any selected node, not only the last", () => {
    const { canvas, frameA, frameB } = multiCanvas();
    (canvas.document as Record<string, unknown>).elementFromPoint = () => frameA;
    click(canvas, frameA);
    click(canvas, frameB, { shiftKey: true });
    canvas.posted.length = 0;

    // Drag starting from frameA (first selected, not last).
    canvas.fireWindow("pointerdown", input({ target: frameA, pointerId: 1, clientX: 20, clientY: 20, screenX: 20, screenY: 20 }));
    canvas.fireWindow("pointermove", input({ target: frameA, pointerId: 1, buttons: 1, clientX: 30, clientY: 20, screenX: 30, screenY: 20 }));
    expect(ofType(canvas, "selection-drag-start")).toHaveLength(1);
    canvas.fireWindow("pointerup", input({ target: frameA, pointerId: 1, clientX: 30, clientY: 20, screenX: 30, screenY: 20 }));
    expect(ofType(canvas, "selection-drag-end")).toHaveLength(1);
  });

  test("select-anchor takes a list of anchors, reanchors each, and drops only the lost ones", () => {
    const { canvas } = multiCanvas();
    canvas.document.readyState = "complete";
    // All found immediately.
    canvas.fromParent({ type: "select-anchor", seq: 1, anchors: [{ frame: "frame-a" }, { doanId: "btn-b" }] });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-a", "btn-b"]);
    expect(ofType(canvas, "select").at(-1)!.answer).toBe("select-anchor");

    // Partial match: one missing, drops only the lost one after deadline.
    canvas.advance(1100);
    canvas.fromParent({ type: "select-anchor", seq: 2, anchors: [{ frame: "frame-a" }, { doanId: "gone" }, { frame: "frame-b" }] });
    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-a", "frame-b"]);
    expect(ofType(canvas, "select").at(-1)!.answer).toBe("select-anchor");

    // All lost: returns empty targets.
    canvas.fromParent({ type: "select-anchor", seq: 3, anchors: [{ doanId: "gone-1" }, { doanId: "gone-2" }] });
    const lost = ofType(canvas, "select").at(-1)!;
    expect(lost.targets).toEqual([]);
    expect(lost.answer).toBe("select-anchor");
  });

  test("layout that loses a middle selected node posts select with the remaining ordered list and index-aligned selectedRects", () => {
    const { canvas, frameA, frameB, note } = multiCanvas();
    click(canvas, frameA);
    click(canvas, frameB, { shiftKey: true });
    click(canvas, note, { shiftKey: true });
    const seqBefore = ofType(canvas, "select").at(-1)!.seq as number;
    canvas.posted.length = 0;

    // Remove the middle selected node (frameB) from the DOM without a reload.
    frameB.isConnected = false;
    frameB.parentElement!.children = frameB.parentElement!.children.filter((c) => c !== frameB);
    canvas.fromParent({ type: "measure" });

    const selects = ofType(canvas, "select");
    expect(selects).toHaveLength(1);
    expect(selects[0]!.seq).toBe(seqBefore);
    expect(targetIds(selects[0]!)).toEqual(["frame-a", "note-1"]);
    // Not a click: the renderer reads an answer as a command's reply, not the person's.
    expect(selects[0]!.answer).toBe("kept");

    const layout = ofType(canvas, "layout").at(-1) as { seq: number; selectedRects: unknown[] };
    expect(layout.seq).toBe(seqBefore);
    expect(layout.selectedRects).toEqual([
      { x: frameA.rect.left, y: frameA.rect.top, width: frameA.rect.width, height: frameA.rect.height },
      { x: note.rect.left, y: note.rect.top, width: note.rect.width, height: note.rect.height },
    ]);
  });

  test("right-click inside a non-last selected node keeps the entire multi-selection", () => {
    const { canvas, frameA, btnA, frameB } = multiCanvas();
    click(canvas, frameA);
    click(canvas, frameB, { shiftKey: true });
    canvas.posted.length = 0;

    canvas.fireWindow("pointerdown", input({ target: btnA, button: 2 }));
    canvas.fireWindow("contextmenu", input({ target: btnA, button: 2 }));
    expect(ofType(canvas, "select")).toHaveLength(0);
    expect(ofType(canvas, "context")).toHaveLength(1);
    canvas.fromParent({ type: "measure" });
    expect((ofType(canvas, "layout").at(-1) as { selectedRects: unknown[] }).selectedRects).toHaveLength(2);
  });

  test("select-anchor waits until the retry deadline before dropping missing anchors, and resolves early when all appear", () => {
    const { canvas, main } = multiCanvas();
    canvas.document.readyState = "complete";
    canvas.posted.length = 0;

    // Before the 1 s deadline, a partial match waits and posts nothing yet.
    canvas.fromParent({ type: "select-anchor", seq: 1, anchors: [{ frame: "frame-a" }, { doanId: "late" }] });
    expect(ofType(canvas, "select")).toHaveLength(0);

    // Appearing before the deadline resolves both at once.
    const late = node("div", { "data-doan-id": "late" }, [], { rect: { left: 90, top: 90, width: 30, height: 30 } });
    late.parentElement = main;
    main.children.push(late);
    canvas.advance(500);
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "select")).toHaveLength(1);
    expect(targetIds(ofType(canvas, "select")[0]!)).toEqual(["frame-a", "late"]);

    // When a node never appears, nothing posts before deadline and only the lost one is dropped after it.
    canvas.posted.length = 0;
    canvas.fromParent({ type: "select-anchor", seq: 2, anchors: [{ frame: "frame-a" }, { doanId: "never" }] });
    canvas.advance(400);
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "select")).toHaveLength(0);
    canvas.advance(200);
    canvas.fromParent({ type: "measure" });
    expect(ofType(canvas, "select")).toHaveLength(1);
    expect(targetIds(ofType(canvas, "select")[0]!)).toEqual(["frame-a"]);
  });

  test("layout re-resolves a non-last selected item by its anchor before measuring selectedRects", () => {
    const { canvas, btnA, innerA, frameB } = multiCanvas();
    click(canvas, btnA, { metaKey: true });
    click(canvas, frameB, { shiftKey: true });
    canvas.posted.length = 0;

    // Swap the first (non-last) selected node for a new node with the same data-doan-id and a new rect.
    btnA.isConnected = false;
    const replacement = node("button", { "data-doan-id": "btn-a" }, [], { rect: { left: 77, top: 88, width: 44, height: 22 } });
    replacement.parentElement = innerA;
    innerA.children = [replacement];
    canvas.fromParent({ type: "measure" });

    expect(ofType(canvas, "select")).toHaveLength(0);
    const layout = ofType(canvas, "layout").at(-1) as { selectedRects: unknown[] };
    expect(layout.selectedRects).toEqual([
      { x: 77, y: 88, width: 44, height: 22 },
      { x: frameB.rect.left, y: frameB.rect.top, width: frameB.rect.width, height: frameB.rect.height },
    ]);
  });

  test("nested-iframe blur while Shift is held toggles the target into multi-selection", () => {
    const nested = node("iframe", {}, [], { rect: { left: 260, top: 20, width: 80, height: 60 } });
    const frameA = node("section", { "data-doan-frame": "frame-a" }, [], { rect: { left: 0, top: 0, width: 200, height: 200 } });
    const frameB = node("section", { "data-doan-frame": "frame-b" }, [nested], { rect: { left: 250, top: 0, width: 200, height: 200 } });
    const canvas = fakeCanvas({ readyState: "interactive", body: node("body", {}, [frameA, frameB]) });
    canvas.posted.length = 0;

    click(canvas, frameA);
    canvas.fireWindow("keydown", input({ target: canvas.body, key: "Shift", shiftKey: true }));
    canvas.document.activeElement = nested;
    canvas.fireWindow("blur", {});
    canvas.advance(0);

    expect(targetIds(ofType(canvas, "select").at(-1)!)).toEqual(["frame-a", "frame-b"]);
  });

  test("with several selected and Option held, hovering a selected node or its descendant sends hover rect null, while an unselected node still sends its rect", () => {
    const { canvas, frameA, btnA, frameB, dup1 } = multiCanvas();
    click(canvas, frameA);
    click(canvas, dup1, { shiftKey: true });
    canvas.fromParent({ type: "hover-alt", seq: 1, alt: true });

    // Hovering an unselected frame between them sends its rect for measuring from the union box.
    canvas.posted.length = 0;
    canvas.fireWindow("pointermove", input({ target: frameB, altKey: true }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ rect: { x: frameB.rect.left, y: frameB.rect.top, width: frameB.rect.width, height: frameB.rect.height } });

    // Hovering a descendant inside selected frameA (even with ⌘ or ⇧) must hide hover (rect: null) and omit frame.
    canvas.posted.length = 0;
    canvas.fireWindow("pointermove", input({ target: btnA, altKey: true, metaKey: true }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ rect: null });
    expect(ofType(canvas, "hover").at(-1)).not.toHaveProperty("frame");

    // Hovering unselected frameB again, then selected frameA itself must send rect: null.
    canvas.fireWindow("pointermove", input({ target: frameB, altKey: true }));
    canvas.runFrame();
    canvas.posted.length = 0;
    canvas.fireWindow("pointermove", input({ target: frameA, altKey: true, shiftKey: true }));
    canvas.runFrame();
    expect(ofType(canvas, "hover").at(-1)).toMatchObject({ rect: null });
  });
});

// The serialized script takes main's platform: ⌘ or Ctrl as the primary modifier, Ctrl-click as right-click on macOS only.
test("the script source carries the platform it was built for", () => {
  expect(canvasScriptSource("darwin")).toMatch(/, "darwin"\); void 0;$/);
  expect(canvasScriptSource("win32")).toMatch(/, "win32"\); void 0;$/);
  expect(canvasScriptSource()).toBe(canvasScriptSource("darwin"));
});
