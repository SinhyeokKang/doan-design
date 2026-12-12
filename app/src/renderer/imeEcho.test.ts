import { afterEach, expect, test, vi } from "vitest";
import { imeEcho, imeEnded, imeKey } from "./imeEcho";

// macOS Chromium's sequence for a key that ends a composition: a composing keydown (229), compositionend, then the same
// key as an ordinary keydown (POSTMORTEM 2026-12-06).
const composing = (key: string) => ({ key, native: { code: key, isComposing: true, keyCode: 229 } });
const plain = (key: string) => ({ key, native: { code: key, isComposing: false, keyCode: key === "Enter" ? 13 : 27 } });
// Windows (Microsoft Korean IME) names the composing keydown "Process"; its code still names the physical key.
const windowsComposing = (code: string) => ({ key: "Process", native: { code, isComposing: true, keyCode: 229 } });
const press = (own: ReturnType<typeof imeEcho>, event: { key: string; native: { code: string; isComposing: boolean; keyCode: number } }) => imeKey(own, event.key, event.native);
afterEach(() => vi.useRealTimers());

test("the key that ended a composition is dropped once as it comes back; the next press of it is genuine", () => {
  for (const key of ["Escape", "Enter"]) {
    const own = imeEcho();
    expect(press(own, composing(key))).toBe("composing");
    expect(press(own, plain(key))).toBe("echo");
    expect(press(own, plain(key))).toBeNull();
  }
});

test("a 229 keydown without isComposing is a composing one too", () => {
  const own = imeEcho();
  expect(imeKey(own, "Escape", { code: "Escape", isComposing: false, keyCode: 229 })).toBe("composing");
  expect(press(own, plain("Escape"))).toBe("echo");
});

test("another key after the composition forgets the echo", () => {
  const own = imeEcho();
  press(own, composing("Escape"));
  expect(press(own, plain("Enter"))).toBeNull();
  expect(press(own, plain("Escape"))).toBeNull();
});

test("a field and its container asking about one keydown get one answer", () => {
  const own = imeEcho();
  press(own, composing("Enter"));
  const echo = plain("Enter");
  expect(press(own, echo)).toBe("echo");
  expect(press(own, echo)).toBe("echo");
  expect(press(own, plain("Enter"))).toBeNull();
});

test("an input method that sends no echo does not cost the next real press", () => {
  vi.useFakeTimers();
  const own = imeEcho();
  press(own, composing("Enter"));
  imeEnded(own);
  vi.runAllTimers();
  expect(press(own, plain("Enter"))).toBeNull();
});

test("the echo arriving right after compositionend, before its timer, is still dropped", () => {
  vi.useFakeTimers();
  const own = imeEcho();
  press(own, composing("Escape"));
  imeEnded(own);
  expect(press(own, plain("Escape"))).toBe("echo");
});

test("Windows: the Escape or Enter that ended a composition (keydown \"Process\") is dropped once as it comes back", () => {
  for (const [code, key] of [["Escape", "Escape"], ["Enter", "Enter"], ["NumpadEnter", "Enter"]] as const) {
    const own = imeEcho();
    expect(press(own, windowsComposing(code)), code).toBe("composing");
    expect(press(own, plain(key)), code).toBe("echo");
    expect(press(own, plain(key)), code).toBeNull();
  }
});

test("Windows: a composing letter arms no echo, so the next Escape or Enter is genuine", () => {
  for (const key of ["Escape", "Enter"]) {
    const own = imeEcho();
    press(own, windowsComposing("KeyR"));
    expect(press(own, plain(key)), key).toBeNull();
  }
});
