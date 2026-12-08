import { describe, expect, test } from "vitest";
import type { Anchor } from "../main/conversation/types";
import { ADD_TO_MESSAGE_CAPTURING, ADD_TO_MESSAGE_OUTSIDE_FRAMES, ADD_TO_MESSAGE_UNAVAILABLE, ANCHOR_LIMIT_TEXT, bubbleAddAvailability, PICKER_UNAVAILABLE, pickerAvailability, pointAnchor, READ_ONLY_REASON, resolveChipTarget, targetAnchor, type ChipReply } from "./canvasPicker";

describe("pickerAvailability", () => {
  test("on while the composer takes input and the canvas is loaded", () => {
    expect(pickerAvailability(null, "loaded", 0)).toEqual({ enabled: true, reason: null });
    expect(pickerAvailability(null, "loaded", 31)).toEqual({ enabled: true, reason: null });
  });

  test.each(["loading", "failed", "noWidth", "unlisted"] as const)("a canvas that can't be shown (%s) gives the canvas reason", load => {
    expect(pickerAvailability(null, load, 0)).toEqual({ enabled: false, reason: PICKER_UNAVAILABLE });
    expect(pickerAvailability("acme-web isn’t available. Fix it from its menu in the sidebar.", load, 0).reason).toBe(PICKER_UNAVAILABLE);
  });

  test("a composer that takes no input gives its own reason line", () => {
    const reason = "This canvas isn’t listed in acme-web, so its conversation can’t continue.";
    expect(pickerAvailability(reason, "loaded", 0)).toEqual({ enabled: false, reason });
  });

  // A conversation that can't continue takes no chip, after the canvas and composer reasons and before the limit.
  // The tooltip says what the conversation can't do; a screen reader hears the notice's first sentence.
  test("a conversation that can't continue gives its reason and description, ahead of the limit", () => {
    const readOnly = { description: "This conversation ran with your own Claude Code or Codex setup, which Doan no longer uses, so it can’t continue." };
    expect(pickerAvailability(null, "loaded", 0, readOnly)).toEqual({ enabled: false, reason: "This conversation can’t continue.", description: readOnly.description });
    expect(pickerAvailability(null, "loaded", 32, readOnly).reason).toBe(READ_ONLY_REASON);
    expect(pickerAvailability(null, "loading", 0, readOnly)).toEqual({ enabled: false, reason: PICKER_UNAVAILABLE });
    expect(bubbleAddAvailability({ capturing: false, anchor: { frame: { id: "f" } }, picker: pickerAvailability(null, "loaded", 0, readOnly), unlisted: null }))
      .toEqual({ enabled: false, reason: READ_ONLY_REASON, description: readOnly.description });
  });

  test("32 places give the limit reason", () => {
    expect(pickerAvailability(null, "loaded", 32)).toEqual({ enabled: false, reason: ANCHOR_LIMIT_TEXT });
    expect(ANCHOR_LIMIT_TEXT).toBe("A message can point at up to 32 places. Remove one to add another.");
  });
});

describe("pointAnchor", () => {
  const shipping = { id: "shipping", title: "Shipping", x: 100, y: 200, width: 400, height: 300 };
  const card = { id: "card", x: 150, y: 250, width: 100, height: 100 };

  test("a click in a frame is a point at its offset in that frame", () => {
    expect(pointAnchor({ x: 220, y: 264 }, [shipping])).toEqual({ frame: { id: "shipping", title: "Shipping" }, point: { frameId: "shipping", dx: 120, dy: 64 } });
    expect(pointAnchor({ x: 100.4, y: 200.6 }, [shipping])?.point).toEqual({ frameId: "shipping", dx: 0, dy: 1 });
  });

  test("overlapping frames: the innermost", () => {
    expect(pointAnchor({ x: 160, y: 260 }, [shipping, card])).toEqual({ frame: { id: "card" }, point: { frameId: "card", dx: 10, dy: 10 } });
    expect(pointAnchor({ x: 160, y: 260 }, [card, shipping])?.frame?.id).toBe("card");
  });

  test("outside every frame there is no anchor", () => {
    expect(pointAnchor({ x: 50, y: 50 }, [shipping, card])).toBeNull();
    expect(pointAnchor({ x: 50, y: 50 }, [])).toBeNull();
  });

  // Main refuses an anchor with an empty frame id, so a click whose innermost frame has none is outside every frame.
  test("a frame with an empty id gives no anchor, also inside a named frame", () => {
    expect(pointAnchor({ x: 160, y: 260 }, [{ ...card, id: "" }])).toBeNull();
    expect(pointAnchor({ x: 160, y: 260 }, [shipping, { ...card, id: "" }])).toBeNull();
  });

  test("values that aren't finite give no anchor", () => {
    expect(pointAnchor({ x: Number.NaN, y: 260 }, [shipping])).toBeNull();
    expect(pointAnchor({ x: 220, y: Infinity }, [shipping])).toBeNull();
    expect(pointAnchor({ x: 220, y: 264 }, [{ ...shipping, width: Number.NaN }])).toBeNull();
  });
});

describe("resolveChipTarget", () => {
  const rect = { x: 10, y: 20, width: 30, height: 40 };
  const reply = (candidates: ChipReply["candidates"], nodes = ["n1", "n2", "f1"]): ChipReply => ({ candidates, rects: new Map(nodes.map(n => [n, rect])) });
  const element: Anchor = { element: { doanId: "pay", selector: "#pay" } };

  test("an element: its unique doan-id, else its unique selector", () => {
    expect(resolveChipTarget(element, reply({ doanId: ["n1"], selector: ["n2"] }))).toEqual({ kind: "node", node: "n1", rect });
    expect(resolveChipTarget(element, reply({ doanId: ["n1", "n2"], selector: ["n2"] }))).toEqual({ kind: "node", node: "n2", rect });
    expect(resolveChipTarget({ element: { selector: "#pay" } }, reply({ doanId: ["n1"], selector: ["n2"] }))).toEqual({ kind: "node", node: "n2", rect });
    expect(resolveChipTarget(element, reply({ doanId: [], selector: null }))).toEqual({ kind: "missing" });
    expect(resolveChipTarget(element, reply({ selector: ["n1", "n2"] }))).toEqual({ kind: "missing" });
  });

  test("a frame by its id", () => {
    expect(resolveChipTarget({ frame: { id: "payment" } }, reply({ frame: ["f1"] }))).toEqual({ kind: "node", node: "f1", rect });
    expect(resolveChipTarget({ frame: { id: "payment" } }, reply({ frame: [] }))).toEqual({ kind: "missing" });
  });

  // POSTMORTEM 2026-11-19: what Locate centres on and outlines is the part the anchor's clipping ancestors show.
  test("an element or a frame is cut to its clip; a point keeps its frame's own origin", () => {
    const clipped = (candidates: ChipReply["candidates"]): ChipReply => ({ candidates,
      rects: new Map([["n1", { x: 0, y: 20, width: 600, height: 40, clip: { x: 50, y: 0, width: 100, height: 50 } }]]) });
    const shown = { x: 50, y: 20, width: 100, height: 30 };
    expect(resolveChipTarget(element, clipped({ doanId: ["n1"] }))).toEqual({ kind: "node", node: "n1", rect: shown });
    expect(resolveChipTarget({ frame: { id: "payment" } }, clipped({ frame: ["n1"] }))).toEqual({ kind: "node", node: "n1", rect: shown });
    expect(resolveChipTarget({ frame: { id: "payment" }, point: { frameId: "payment", dx: 5, dy: 6 } }, clipped({ frame: ["n1"] }))).toEqual({ kind: "point", node: "n1", x: 5, y: 26 });
  });

  test("a target that is found but shows nothing keeps its own box and is marked hidden", () => {
    const own = { x: 200, y: 20, width: 100, height: 40 };
    // Fully clipped outside its ancestor's clip box.
    const fullyClipped: ChipReply = { candidates: { doanId: ["n1"] }, rects: new Map([["n1", { ...own, clip: { x: 0, y: 0, width: 150, height: 50 } }]]) };
    expect(resolveChipTarget(element, fullyClipped)).toEqual({ kind: "node", node: "n1", rect: own, hidden: true });
    // Hidden by display:none, opacity:0, or visibility:hidden (chipAnchors reports a zero-width clip).
    const hiddenZeroClip: ChipReply = { candidates: { doanId: ["n1"], frame: ["f1"] }, rects: new Map([
      ["n1", { ...own, clip: { x: 0, y: 0, width: 0, height: 600 } }],
      ["f1", { x: 0, y: 0, width: 0, height: 0, clip: { x: 0, y: 0, width: 0, height: 600 } }],
    ]) };
    expect(resolveChipTarget(element, hiddenZeroClip)).toEqual({ kind: "node", node: "n1", rect: own, hidden: true });
    expect(resolveChipTarget({ frame: { id: "payment" } }, hiddenZeroClip)).toEqual({ kind: "node", node: "f1", rect: { x: 0, y: 0, width: 0, height: 0 }, hidden: true });
  });

  test("a point at its frame's offset, missing once the frame is gone", () => {
    const point: Anchor = { frame: { id: "shipping" }, point: { frameId: "shipping", dx: 5, dy: 6 } };
    expect(resolveChipTarget(point, reply({ frame: ["f1"] }))).toEqual({ kind: "point", node: "f1", x: 15, y: 26 });
    expect(resolveChipTarget(point, reply({}))).toEqual({ kind: "missing" });
  });

  test("a candidate without a rect is not found", () => {
    expect(resolveChipTarget({ frame: { id: "payment" } }, reply({ frame: ["f1"] }, []))).toEqual({ kind: "missing" });
  });

  test("an unloaded canvas disables locate", () => {
    expect(resolveChipTarget(element, null)).toEqual({ kind: "unavailable" });
  });
});

// A chip's anchor carries only what the agent can find in the HTML, nothing the app alone uses.
describe("targetAnchor", () => {
  const frame = { id: "shipping", title: "Shipping", implements: "app/src/Shipping.tsx" };
  const path = [{ label: "shipping", selector: '[data-doan-frame="shipping"]' }];

  test("an element keeps its doan-id, selector, text and tag, with the frame it sits in", () => {
    const element = { doanId: "pay", selector: '[data-doan-id="pay"]', html: "<button>Pay</button>", text: "Pay", truncated: true };
    expect(targetAnchor({ tag: "button", frame, frameIndex: 0, element, path, interactive: "control" })).toEqual({
      frame: { id: "shipping", title: "Shipping" },
      element: { doanId: "pay", selector: '[data-doan-id="pay"]', text: "Pay", tag: "button" },
    });
  });

  test("an element outside every frame, without doan-id or text", () => {
    expect(targetAnchor({ tag: "p", element: { selector: "body > p:nth-of-type(1)", html: "<p></p>" }, path: [] })).toEqual({
      element: { selector: "body > p:nth-of-type(1)", tag: "p" },
    });
  });

  test("a frame is its id and title", () => {
    expect(targetAnchor({ tag: "section", frame, path })).toEqual({ frame: { id: "shipping", title: "Shipping" } });
    expect(targetAnchor({ tag: "section", frame: { id: "card" }, path })).toEqual({ frame: { id: "card" } });
  });

  test("a target that is neither gives no anchor", () => {
    expect(targetAnchor({ tag: "div", path: [] })).toBeNull();
  });

  // Main refuses an anchor with an empty frame id, so such a frame counts as none.
  test("a frame with an empty id is outside every frame", () => {
    expect(targetAnchor({ tag: "section", frame: { id: "" }, path })).toBeNull();
    expect(targetAnchor({ tag: "button", frame: { id: "", title: "Card" }, element: { selector: "#pay", html: "<button>" }, path })).toEqual({ element: { selector: "#pay", tag: "button" } });
  });
});

describe("bubbleAddAvailability", () => {
  const inFrame: Anchor = { frame: { id: "shipping" }, element: { selector: "#pay", tag: "button" } };
  const note: Anchor = { element: { selector: "body > p:nth-of-type(1)", tag: "p" } };
  const ready = { enabled: true, reason: null };
  const unlisted = "This canvas isn’t listed in acme-web, so its conversation can’t continue.";

  test("on for a frame or what is in it while the Picker is", () => {
    expect(bubbleAddAvailability({ capturing: false, anchor: inFrame, picker: ready, unlisted: null })).toEqual({ enabled: true, reason: null });
    expect(bubbleAddAvailability({ capturing: false, anchor: { frame: { id: "shipping" } }, picker: ready, unlisted: null })).toEqual({ enabled: true, reason: null });
  });

  test("capture mode gives its own reason", () => {
    expect(bubbleAddAvailability({ capturing: true, anchor: inFrame, picker: ready, unlisted: null })).toEqual({ enabled: false, reason: ADD_TO_MESSAGE_CAPTURING });
    expect(ADD_TO_MESSAGE_CAPTURING).toBe("Finish or cancel the capture first.");
  });

  test("a note outside every frame, or no anchor at all, gives the frames reason", () => {
    expect(bubbleAddAvailability({ capturing: false, anchor: note, picker: ready, unlisted: null })).toEqual({ enabled: false, reason: ADD_TO_MESSAGE_OUTSIDE_FRAMES });
    expect(bubbleAddAvailability({ capturing: false, anchor: null, picker: ready, unlisted: null })).toEqual({ enabled: false, reason: ADD_TO_MESSAGE_OUTSIDE_FRAMES });
    expect(ADD_TO_MESSAGE_OUTSIDE_FRAMES).toBe("Only frames and what’s in them can go in a message.");
  });

  test("the composer's reasons are the Picker's own lines", () => {
    const composer = "acme-web isn’t available. Fix it from its menu in the sidebar.";
    expect(bubbleAddAvailability({ capturing: false, anchor: inFrame, picker: pickerAvailability(composer, "loaded", 0), unlisted: null })).toEqual({ enabled: false, reason: composer });
    expect(bubbleAddAvailability({ capturing: false, anchor: inFrame, picker: pickerAvailability(null, "loaded", 32), unlisted: null })).toEqual({ enabled: false, reason: ANCHOR_LIMIT_TEXT });
  });

  test.each(["loading", "failed", "noWidth"] as const)("a canvas that can't be shown (%s) gives the bubble's canvas reason, never the Picker's name", load => {
    expect(bubbleAddAvailability({ capturing: false, anchor: inFrame, picker: pickerAvailability(null, load, 0), unlisted: null })).toEqual({ enabled: false, reason: ADD_TO_MESSAGE_UNAVAILABLE });
    expect(ADD_TO_MESSAGE_UNAVAILABLE).toBe("Add to message isn’t available while the canvas can’t be shown.");
  });

  test("an unlisted canvas gives its own notice", () => {
    expect(bubbleAddAvailability({ capturing: false, anchor: inFrame, picker: pickerAvailability(unlisted, "unlisted", 0), unlisted })).toEqual({ enabled: false, reason: unlisted });
  });

  test("capture mode comes before a note, and a note before the Picker's reasons", () => {
    const blocked = pickerAvailability(null, "failed", 0);
    expect(bubbleAddAvailability({ capturing: true, anchor: note, picker: blocked, unlisted: null }).reason).toBe(ADD_TO_MESSAGE_CAPTURING);
    expect(bubbleAddAvailability({ capturing: false, anchor: note, picker: blocked, unlisted: null }).reason).toBe(ADD_TO_MESSAGE_OUTSIDE_FRAMES);
    expect(bubbleAddAvailability({ capturing: false, anchor: note, picker: pickerAvailability(null, "loaded", 32), unlisted: null }).reason).toBe(ADD_TO_MESSAGE_OUTSIDE_FRAMES);
  });
});
