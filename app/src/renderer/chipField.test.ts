import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { ChipField, multiChipGhostNode } from "./chipField";

// Electron's context-menu selectionText, which names the Look Up item, takes the selected DOM text, and the chip's
// screen-reader kind prefix is text; only user-select keeps it out.
test("the composer chip's kind prefix cannot be selected", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.anchor-chip \.sr-only \{[^}]*\buser-select: none;/);
});

// The prototype window's playing frame goes with every message outside the field: the field's place limit counts it.
test("a chip past the limit with the host's reserved places is refused", () => {
  const chips = Array.from({ length: 31 }, (_, i) => ({ kind: "chip" as const, anchor: { element: { doanId: `e${i}`, selector: `#e${i}` } } }));
  const make = (reserved?: () => { kind: "chip"; anchor: { frame: { id: string } } }[]) => {
    const value = Object.create(ChipField.prototype);
    Object.defineProperty(value, "segments", { value: chips });
    Object.assign(value, { pending: [], composing: () => false, readSelection: () => ({ anchor: 31, focus: 31 }), replace: vi.fn(),
      hooks: { scope: () => "canvas", onAnnounce: vi.fn(), ...(reserved ? { reserved } : {}) } });
    return value;
  };
  const anchor = { element: { doanId: "new", selector: "#new" } };
  expect(make().insertChip(anchor)).toBe("inserted");
  expect(make(() => [{ kind: "chip", anchor: { frame: { id: "pay" } } }]).insertChip(anchor)).toBe("limit");
  // The reserved frame chip itself is no new place.
  expect(make(() => [{ kind: "chip", anchor: { frame: { id: "pay" } } }]).insertChip({ frame: { id: "pay" } })).toBe("inserted");
});

test("insertChips inserts anchors in selection order with spaces in a single undo step and queues while composing", () => {
  const replace = vi.fn();
  const onAnnounce = vi.fn();
  const make = (over: { composing?: boolean; segments?: { kind: "chip"; anchor: { frame: { id: string } } }[] } = {}) => {
    const value = Object.create(ChipField.prototype);
    Object.defineProperty(value, "segments", { value: over.segments ?? [] });
    Object.assign(value, {
      pending: [],
      composing: () => over.composing ?? false,
      readSelection: () => ({ anchor: 0, focus: 0 }),
      replace,
      hooks: { scope: () => "canvas", onAnnounce },
    });
    return value;
  };
  const a = { frame: { id: "sign-in", title: "Sign in" } };
  const b = { frame: { id: "sign-up", title: "Sign up" } };
  expect(make().insertChips([a, b])).toBe("inserted");
  expect(replace).toHaveBeenCalledExactlyOnceWith(0, 0, [{ kind: "chip", anchor: a }, { kind: "text", text: " " }, { kind: "chip", anchor: b }], "own");
  expect(onAnnounce).toHaveBeenCalledWith("Added 2 items");

  // During IME composition: queues without calling replace
  replace.mockClear();
  const composingField = make({ composing: true });
  expect(composingField.insertChips([a, b])).toBe("pending");
  expect(replace).not.toHaveBeenCalled();

  // Flushing two separate single queued chips inserts them one by one (two undo steps), whereas one queued batch flushes as one.
  const flushSeparate = make({ composing: true });
  expect(flushSeparate.insertChip(a)).toBe("pending");
  expect(flushSeparate.insertChip(b)).toBe("pending");
  flushSeparate.composing = () => false;
  flushSeparate.flushPending();
  expect(replace).toHaveBeenCalledTimes(2);
  expect(replace).toHaveBeenNthCalledWith(1, 0, 0, [{ kind: "chip", anchor: a }], "own");
  expect(replace).toHaveBeenNthCalledWith(2, 0, 0, [{ kind: "chip", anchor: b }], "own");

  replace.mockClear();
  composingField.composing = () => false;
  composingField.flushPending();
  expect(replace).toHaveBeenCalledExactlyOnceWith(0, 0, [{ kind: "chip", anchor: a }, { kind: "text", text: " " }, { kind: "chip", anchor: b }], "own");

  // Past 32-place limit: refused with "limit"
  const thirtyOne = Array.from({ length: 31 }, (_, i) => ({ kind: "chip" as const, anchor: { frame: { id: `f${i}` } } }));
  expect(make({ segments: thirtyOne }).insertChips([a, b])).toBe("limit");
});

// A drag of several selected nodes carries one chip that counts them, with the layers icon, not one ghost per node.
test("the ghost of a several-node drag is one chip reading the count", () => {
  type Fake = { tag: string; className: string; textContent: string; attrs: Record<string, string>; children: Fake[] };
  const make = (tag: string): Fake & { setAttribute(n: string, v: string): void; append(...c: Fake[]): void } => {
    const node = { tag, className: "", textContent: "", attrs: {} as Record<string, string>, children: [] as Fake[],
      setAttribute(n: string, v: string) { node.attrs[n] = v; }, append(...c: Fake[]) { node.children.push(...c); } };
    return node;
  };
  const doc = { createElement: make, createElementNS: (_ns: string, tag: string) => make(tag) } as unknown as Document;
  const ghost = multiChipGhostNode(3, doc) as unknown as Fake;
  expect(ghost.className).toBe("anchor-chip");
  const [icon, label] = ghost.children;
  expect(icon!.tag).toBe("svg");
  expect(icon!.attrs["aria-hidden"]).toBe("true");
  expect(icon!.children.length).toBe(3);
  expect(label!.textContent).toBe("3 items");
});
