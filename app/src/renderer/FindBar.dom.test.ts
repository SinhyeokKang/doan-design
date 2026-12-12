import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// The find bar as App mounts it over the canvas area, with a fake controller that records calls and answers on demand.
// Focus, IME composition, key order and layout come from the engine, which no fake DOM reproduces.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const css = [readFileSync(here("./tokens.css"), "utf8"), readFileSync(here("./ds/controls.css"), "utf8"), readFileSync(here("./ds/surfaces.css"), "utf8"), readFileSync(here("./styles.css"), "utf8")].join("\n");

let dom: ElectronDom;
let script: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./find-bar-probe.tsx", import.meta.url));
  const result = await build({ configFile: false, logLevel: "silent", define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()), "process.env.NODE_ENV": JSON.stringify("development") }, plugins: [{
    name: "find-bar-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return `
        import { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { FindBar } from "./FindBar";
        import { TooltipProvider } from "./components/ui/tooltip";
        import { toolShortcut } from "./canvasTool";
        const calls = window.calls = [];
        let listener = null;
        const host = {
          find: (query, safe) => calls.push(["find", query, safe]),
          findStep: (direction, safe) => calls.push(["step", direction]),
          selectFindMatch: () => { calls.push(["select"]); return true; },
          // Like the controller, an end tells the listener at once.
          clearFind: () => { calls.push(["clear"]); listener?.({ query: null, matches: [], current: -1 }); },
          onFind: next => { listener = next; return () => { if (listener === next) listener = null; }; },
        };
        const match = frame => ({ rects: [{ x: 0, y: 0, width: 10, height: 10 }], anchor: { selector: "#a" }, frame });
        window.answer = (query, total, current, frame = "checkout") => listener?.({ query, matches: Array.from({ length: total }, () => match(frame)), current });
        // The document's host while another page loads: no answer yet.
        window.pending = query => listener?.({ query, matches: [], current: -1, pending: true });
        // The controller ending the find itself: a link to another document in the canvas iframe.
        window.endFind = () => listener?.({ query: null, matches: [], current: -1 });
        // What the canvas controller's window listener would see: an Esc that reached it, a tool key it would take.
        window.addEventListener("keydown", event => {
          // As CanvasController.keydown, which leaves a composing Esc to the input method.
          if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) calls.push(["window-escape"]);
          const shortcut = toolShortcut(event, { canvasPage: true });
          if (shortcut) calls.push(["tool", shortcut.kind]);
        });
        const frames = [{ id: "checkout", title: "Checkout" }, { id: "cart", title: " Cart " }];
        function Probe() {
          const [bar, setBar] = useState(null);
          const [width, setWidth] = useState(800);
          window.openBar = (initial, step = 0, target = "canvas") => setBar(current => ({ initial, target, ask: { seq: (current?.ask.seq ?? 0) + 1, step } }));
          window.ask = step => setBar(current => current && { ...current, ask: { seq: current.ask.seq + 1, step } });
          window.setWidth = setWidth;
          return <TooltipProvider>
            <button id="outside">outside</button>
            <section className="area" id="area" tabIndex={-1} style={{ position: "absolute", left: 0, top: 40, width, height: 600 }}>
              {bar && <FindBar target={bar.target} host={host} initial={bar.initial} ask={bar.ask} frames={frames}
                remember={query => calls.push(["remember", query])}
                close={() => { calls.push(["close"]); setBar(null); }}
                ended={() => { calls.push(["ended"]); setBar(null); }}
                boardEscape={() => calls.push(["board-escape"])} />}
            </section>
          </TooltipProvider>;
        }
        createRoot(document.querySelector("main")).render(<Probe />);
      `;
    },
  }], build: { write: false, lib: { entry, formats: ["iife"], name: "Probe" } } });
  script = ((Array.isArray(result) ? result[0] : result) as Rolldown.RolldownOutput).output[0].code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

type Call = [string, ...unknown[]];
async function probe(): Promise<Frame> {
  const frame = await dom.load(`<!doctype html><meta charset="utf-8"><style>${css} body { margin: 0; }</style><main></main>`);
  frame.page().setDefaultTimeout(4_000);
  await (await frame.frameElement()).evaluate(node => { (node as HTMLElement).style.cssText = "width: 900px; height: 700px; border: 0"; });
  await frame.addScriptTag({ content: script });
  await frame.locator("#area").waitFor();
  return frame;
}
const calls = (frame: Frame) => frame.evaluate(() => (window as unknown as { calls: Call[] }).calls.map(([kind, ...rest]): Call => [kind, ...rest.slice(0, 1)]));
const kinds = async (frame: Frame, kind: string) => (await calls(frame)).filter(call => call[0] === kind);
const open = async (frame: Frame, initial = "", step = 0) => {
  await frame.evaluate(([text, by]) => (window as unknown as { openBar(initial: string, step: number): void }).openBar(text as string, by as number), [initial, step]);
  const field = frame.getByRole("searchbox", { name: "Find in canvas" });
  await expect.poll(() => field.evaluate(node => node === document.activeElement)).toBe(true);
  return field;
};
const answer = (frame: Frame, query: string, total: number, current: number, frameId: string | null = "checkout") =>
  frame.evaluate(([q, t, c, f]) => (window as unknown as { answer(q: string, t: number, c: number, f: string | null): void }).answer(q as string, t as number, c as number, f as string | null), [query, total, current, frameId] as const);
const label = (frame: Frame) => frame.locator(".doan-find .doan-input-label");
const status = (frame: Frame) => frame.locator(".doan-find [role=status]").textContent();
const step = (frame: Frame, name: string) => frame.getByRole("button", { name, exact: true });
const reason = (frame: Frame, name: string) => step(frame, name).evaluate(node => document.getElementById(node.getAttribute("aria-describedby") ?? "")?.textContent ?? null);

test("opens empty as drawn: a search landmark, the field focused, no count, Previous and Next unavailable with their reason", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame);
  expect(await frame.getByRole("search", { name: "Find in canvas" }).count()).toBe(1);
  expect(await field.getAttribute("type")).toBe("search");
  expect(await field.getAttribute("placeholder")).toBe("Find in canvas");
  expect(await label(frame).count()).toBe(0);
  for (const name of ["Previous match", "Next match"]) {
    expect(await step(frame, name).getAttribute("aria-disabled")).toBe("true");
    expect(await reason(frame, name)).toBe("Type text to find.");
  }
  expect(await step(frame, "Close find").getAttribute("aria-disabled")).toBeNull();
  expect(await kinds(frame, "find")).toEqual([]);
  // 360 × 50, 16 px in from the area's top end; the field takes what the three 32 px buttons leave.
  const box = await frame.locator(".doan-find").evaluate(node => { const r = node.getBoundingClientRect(), a = node.parentElement!.getBoundingClientRect(); return [r.width, r.height, r.top - a.top, a.right - r.right, getComputedStyle(node).zIndex]; });
  expect(box).toEqual([360, 50, 16, 16, "4"]);
  expect(await frame.locator(".doan-find button").evaluateAll(nodes => nodes.map(node => [node.getBoundingClientRect().width, node.getBoundingClientRect().height]))).toEqual([[32, 32], [32, 32], [32, 32]]);
});

test("reopens with the remembered query selected and finds it at once", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  expect(await field.evaluate(node => [(node as HTMLInputElement).value, (node as HTMLInputElement).selectionStart, (node as HTMLInputElement).selectionEnd])).toEqual(["order", 0, 5]);
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "order"]]);
  // The safe area is in canvas-area px: under the bar and inside the fit inset.
  const safe = await frame.evaluate(() => (window as unknown as { calls: Call[] }).calls.find(call => call[0] === "find")![2] as { x: number; y: number; width: number; height: number });
  expect(safe.y).toBeGreaterThanOrEqual(80);
  expect(safe.x + safe.width).toBeLessThanOrEqual(800 - 32);
});

test("typing finds once, 150 ms after the last keystroke, keeping the last result meanwhile; the query is remembered", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame);
  await field.pressSequentially("pay");
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "pay"]]);
  expect(await kinds(frame, "remember")).toEqual([["remember", "pay"]]);
  await answer(frame, "pay", 12, 2);
  await expect.poll(() => label(frame).textContent()).toBe("3/12");
  await field.press("Backspace");
  expect(await label(frame).textContent()).toBe("3/12");
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "pay"], ["find", "pa"]]);
});

test("a result shows its count in the field's trailing label and reads one status sentence with the frame", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  await answer(frame, "order", 12, 2);
  await expect.poll(() => label(frame).textContent()).toBe("3/12");
  expect(await status(frame)).toBe("3 of 12, in Checkout");
  expect(await label(frame).getAttribute("aria-hidden")).toBe("true");
  // Caption type in tabular figures, and typed text never runs under the label.
  expect(await label(frame).evaluate(node => { const s = getComputedStyle(node); return [s.fontSize, s.lineHeight, s.fontVariantNumeric]; })).toEqual(["12px", "16px", "tabular-nums"]);
  const [fieldRight, labelLeft] = await Promise.all([field.evaluate(node => node.getBoundingClientRect().right), label(frame).evaluate(node => node.getBoundingClientRect().left)]);
  expect(fieldRight).toBeLessThanOrEqual(labelLeft);
  await answer(frame, "e", 150, 2, "cart");
  await expect.poll(() => label(frame).textContent()).toBe("3/99+");
  expect(await status(frame)).toBe("3 of more than 99, in Cart");
  await answer(frame, "e", 3, 0, null);
  await expect.poll(() => status(frame)).toBe("1 of 3");
});

test("no match reads 0/0 and No results, and Previous and Next give that reason", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "refund");
  await answer(frame, "refund", 0, -1);
  await expect.poll(() => label(frame).textContent()).toBe("0/0");
  expect(await status(frame)).toBe("No results");
  for (const name of ["Previous match", "Next match"]) {
    expect(await step(frame, name).getAttribute("aria-disabled")).toBe("true");
    expect(await reason(frame, name)).toBe("No results.");
  }
  await step(frame, "Next match").click({ force: true });
  expect(await kinds(frame, "step")).toEqual([]);
});

test("Return and ⇧Return step, ⌘Return selects and the bar stays; the buttons step too", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  await answer(frame, "order", 12, 0);
  await field.press("Enter");
  await field.press("Shift+Enter");
  await field.press("Meta+Enter");
  await step(frame, "Next match").click();
  await step(frame, "Previous match").click();
  expect((await calls(frame)).filter(call => call[0] === "step" || call[0] === "select")).toEqual([["step", 1], ["step", -1], ["select"], ["step", 1], ["step", -1]]);
  expect(await kinds(frame, "close")).toEqual([]);
  expect(await field.evaluate(node => node === document.activeElement)).toBe(true);
});

test("while an IME composes, nothing is searched and Return, ⇧Return, ⌘Return and Esc are the IME's; the commit searches", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  await answer(frame, "order", 12, 2);
  await field.evaluate(node => {
    const input = node as HTMLInputElement;
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    input.value = "결";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "결", inputType: "insertCompositionText" }));
    for (const init of [{ key: "Enter" }, { key: "Enter", shiftKey: true }, { key: "Enter", metaKey: true }, { key: "Escape" }]) {
      input.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true, isComposing: true, keyCode: 229 }));
    }
  });
  expect(await label(frame).textContent()).toBe("3/12");
  expect((await calls(frame)).filter(call => ["step", "select", "close"].includes(call[0]))).toEqual([]);
  await field.evaluate(node => {
    const input = node as HTMLInputElement;
    input.value = "결제";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "결제" }));
  });
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "order"], ["find", "결제"]]);
});

test("Esc in the bar closes only the bar: the canvas never sees it, the controller's find ends, and focus goes to the canvas area", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  await field.press("Escape");
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
  expect(await kinds(frame, "window-escape")).toEqual([]);
  await expect.poll(() => kinds(frame, "clear")).toEqual([["clear"]]);
  // From a button in the bar too.
  await open(frame, "order");
  await step(frame, "Close find").focus();
  await frame.page().keyboard.press("Escape");
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"], ["close"]]);
  expect(await kinds(frame, "window-escape")).toEqual([]);
});

test("Esc outside the bar is the canvas's, and the bar stays", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  await frame.locator("#outside").focus();
  await frame.page().keyboard.press("Escape");
  await expect.poll(() => kinds(frame, "window-escape")).toEqual([["window-escape"]]);
  expect(await kinds(frame, "close")).toEqual([]);
  expect(await frame.locator(".doan-find").count()).toBe(1);
});

test("Close find closes the bar", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  await step(frame, "Close find").click();
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
});

test("V, H and Space in the field type text and switch no tool", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame);
  await field.pressSequentially("v h");
  expect(await field.inputValue()).toBe("v h");
  expect(await kinds(frame, "tool")).toEqual([]);
});

test("⌘F with the bar open selects its text again; ⌘G and ⇧⌘G step", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  await answer(frame, "order", 12, 0);
  await frame.locator("#outside").focus();
  await frame.evaluate(() => (window as unknown as { ask(step: number): void }).ask(0));
  await expect.poll(() => field.evaluate(node => node === document.activeElement && (node as HTMLInputElement).selectionStart === 0 && (node as HTMLInputElement).selectionEnd === 5)).toBe(true);
  await frame.evaluate(() => (window as unknown as { ask(step: number): void }).ask(1));
  await frame.evaluate(() => (window as unknown as { ask(step: number): void }).ask(-1));
  await expect.poll(() => kinds(frame, "step")).toEqual([["step", 1], ["step", -1]]);
});

test("⇧⌘G reopening a closed bar goes to the previous match once the first answer arrives", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order", -1);
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "order"]]);
  expect(await kinds(frame, "step")).toEqual([]);
  await answer(frame, "order", 12, 0);
  await expect.poll(() => kinds(frame, "step")).toEqual([["step", -1]]);
  await answer(frame, "order", 12, 11);
  expect(await kinds(frame, "step")).toEqual([["step", -1]]);
});

test("on a narrow board the bar is the board less 32 and the field gives way first", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  await frame.evaluate(() => (window as unknown as { setWidth(width: number): void }).setWidth(360));
  await expect.poll(() => frame.locator(".doan-find").evaluate(node => node.getBoundingClientRect().width)).toBe(328);
  expect(await frame.locator(".doan-find button").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width))).toEqual([32, 32, 32]);
});

const compose = (frame: Frame, steps: readonly (["start"] | ["text", string] | ["end", string])[]) => frame.getByRole("searchbox", { name: "Find in canvas" }).evaluate((node, list) => {
  const input = node as HTMLInputElement;
  for (const [kind, text] of list) {
    if (kind === "start") input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    else if (kind === "text") { input.value = text!; input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: text, inputType: "insertCompositionText" })); }
    else { input.value = text!; input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: text })); }
  }
}, steps);

// macOS Korean IME commits a syllable and opens the next composition at once: nothing is searched in between.
test("a commit followed at once by a new composition searches nothing until the last commit", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame);
  await compose(frame, [["start"], ["text", "결"], ["end", "결"], ["start"], ["text", "결ㅈ"], ["text", "결제"]]);
  // Well past the 150 ms delay the first commit armed.
  await frame.waitForTimeout(400);
  expect(await kinds(frame, "find")).toEqual([]);
  await compose(frame, [["end", "결제"]]);
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "결제"]]);
});

test("Esc while composing with a step's tooltip open is the IME's: the bar stays", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  await answer(frame, "order", 12, 0);
  await step(frame, "Next match").hover();
  await frame.getByRole("tooltip").first().waitFor();
  await field.evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true, keyCode: 229 }));
  });
  await frame.waitForTimeout(200);
  expect(await kinds(frame, "close")).toEqual([]);
  expect(await frame.locator(".doan-find").count()).toBe(1);
  // Not composing, a later Esc (its own task) closes the bar.
  await field.evaluate(node => { node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" })); });
  await frame.waitForTimeout(50);
  await field.evaluate(node => { node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
});

test("after a search with no match, new text leaves Previous and Next available until its own answer", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "refund");
  await answer(frame, "refund", 0, -1);
  await expect.poll(() => step(frame, "Next match").getAttribute("aria-disabled")).toBe("true");
  await field.fill("pay");
  expect(await step(frame, "Next match").getAttribute("aria-disabled")).toBeNull();
  // Sent, not answered yet: still available.
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "refund"], ["find", "pay"]]);
  expect(await step(frame, "Next match").getAttribute("aria-disabled")).toBeNull();
  await answer(frame, "pay", 0, -1);
  await expect.poll(() => reason(frame, "Next match")).toBe("No results.");
});

test("the controller ending the find itself closes the bar; the bar's own clear for blank text does not", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const field = await open(frame, "order");
  await answer(frame, "order", 3, 0);
  await field.fill("");
  await expect.poll(() => kinds(frame, "clear")).toEqual([["clear"]]);
  expect(await kinds(frame, "ended")).toEqual([]);
  await field.fill("order");
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "order"], ["find", "order"]]);
  // Focus outside the bar stays where it is.
  await frame.locator("#outside").focus();
  await frame.evaluate(() => (window as unknown as { endFind(): void }).endFind());
  await expect.poll(() => kinds(frame, "ended")).toEqual([["ended"]]);
  expect(await frame.locator(".doan-find").count()).toBe(0);
  expect(await kinds(frame, "close")).toEqual([]);
});

// PRODUCT 'Closing': a bar closed with focus in it hands focus to the canvas area, which App's close does.
test("the controller ending the find while focus is in the bar closes it the way Esc does", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  await answer(frame, "order", 3, 0);
  await frame.evaluate(() => (window as unknown as { endFind(): void }).endFind());
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
  expect(await kinds(frame, "ended")).toEqual([]);
});

// The real sequence seen with the macOS Korean IME in the app: the key that ends a composition comes again as an
// ordinary keydown right after compositionend.
// One input event: the browser runs microtasks (React's render) between the events but no timer, and the echo comes
// right after compositionend.
// Windows (Microsoft Korean IME) names the composing keydown "Process"; only its code says which key it was.
const endComposition = (frame: Frame, text: string, key: "Enter" | "Escape", windows = false) => frame.getByRole("searchbox", { name: "Find in canvas" }).evaluate(async (node, [value, name, process]) => {
  const tick = async () => { for (let i = 0; i < 3; i++) await Promise.resolve(); };
  const input = node as HTMLInputElement;
  input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
  input.value = value!;
  input.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: value }));
  await tick();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: process ? "Process" : name, code: name, bubbles: true, cancelable: true, isComposing: true, keyCode: 229 }));
  input.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: value }));
  await tick();
  input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: value }));
  await tick();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name, bubbles: true, cancelable: true, keyCode: name === "Enter" ? 13 : 27 }));
}, [text, key, windows] as const);
const press = (frame: Frame, key: "Enter" | "Escape") => frame.getByRole("searchbox", { name: "Find in canvas" }).evaluate((node, name) => {
  node.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, keyCode: name === "Enter" ? 13 : 27 }));
}, key);

test("the Enter that ended a composition, echoed as an ordinary key, neither steps nor searches; a later Enter steps", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame);
  await endComposition(frame, "결제", "Enter");
  // The echo ran nothing: the commit's own search comes after its delay.
  expect(await kinds(frame, "find")).toEqual([]);
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "결제"]]);
  await answer(frame, "결제", 2, 0);
  await frame.waitForTimeout(200);
  expect(await kinds(frame, "step")).toEqual([]);
  await press(frame, "Enter");
  await expect.poll(() => kinds(frame, "step")).toEqual([["step", 1]]);
});

test("the Escape that ended a composition, echoed as an ordinary key, leaves the bar open; a later Escape closes it", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  await endComposition(frame, "order", "Escape");
  await frame.waitForTimeout(200);
  expect(await kinds(frame, "close")).toEqual([]);
  expect(await kinds(frame, "window-escape")).toEqual([]);
  await press(frame, "Escape");
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
});

test("with a step's tooltip open, the echoed Escape leaves the bar open; a later Escape closes it", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  await answer(frame, "order", 12, 0);
  await step(frame, "Next match").hover();
  await frame.getByRole("tooltip").first().waitFor();
  await endComposition(frame, "order", "Escape");
  await frame.waitForTimeout(200);
  expect(await kinds(frame, "close")).toEqual([]);
  expect(await frame.locator(".doan-find").count()).toBe(1);
  await press(frame, "Escape");
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
});


test("Windows: the Enter and Escape that ended a composition (keydown \"Process\") come back once and are dropped", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame);
  await endComposition(frame, "가나", "Enter", true);
  expect(await kinds(frame, "find")).toEqual([]);
  await expect.poll(() => kinds(frame, "find")).toEqual([["find", "가나"]]);
  await answer(frame, "가나", 2, 0);
  await frame.waitForTimeout(200);
  expect(await kinds(frame, "step")).toEqual([]);
  await endComposition(frame, "가나다", "Escape", true);
  await frame.waitForTimeout(200);
  expect(await kinds(frame, "close")).toEqual([]);
  expect(await kinds(frame, "window-escape")).toEqual([]);
  await press(frame, "Escape");
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
});

test("Windows: with a step's tooltip open, the echoed Escape leaves the bar open", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  await answer(frame, "order", 12, 0);
  await step(frame, "Next match").hover();
  await frame.getByRole("tooltip").first().waitFor();
  await endComposition(frame, "order", "Escape", true);
  await frame.waitForTimeout(200);
  expect(await kinds(frame, "close")).toEqual([]);
  await press(frame, "Escape");
  await expect.poll(() => kinds(frame, "close")).toEqual([["close"]]);
});

test("Windows: an Esc while composing (keydown \"Process\") keeps the field's text", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  const prevented = await frame.getByRole("searchbox", { name: "Find in canvas" }).evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    const event = new KeyboardEvent("keydown", { key: "Process", code: "Escape", bubbles: true, cancelable: true, isComposing: true, keyCode: 229 });
    node.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
});

// A search field's Esc clears it by default, and the IME's own Esc reaches the page as that keydown (keyCode 229): with
// its default left, Esc while composing wiped the query in the app.
test("an Esc while composing keeps the field's text: its default (a search field's clear) is prevented", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await open(frame, "order");
  const prevented = await frame.getByRole("searchbox", { name: "Find in canvas" }).evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true, keyCode: 229 });
    node.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
});

// The same bar searches the document panel's page (DocFindHost): its name says which area it searches.
test("a bar for the document is named Find in document, and its status names no frame", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => (window as unknown as { openBar(initial: string, step: number, target: string): void }).openBar("card", 0, "document"));
  const field = frame.getByRole("searchbox", { name: "Find in document" });
  await expect.poll(() => field.evaluate(node => node === document.activeElement)).toBe(true);
  expect(await field.getAttribute("placeholder")).toBe("Find in document");
  expect(await frame.getByRole("search", { name: "Find in document" }).count()).toBe(1);
  await answer(frame, "card", 4, 1, null);
  await expect.poll(() => status(frame)).toBe("2 of 4");
  expect(await label(frame).textContent()).toBe("2/4");
});

test("a pending answer (another document loading) drops the count, keeps the bar, and steps send nothing", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => (window as unknown as { openBar(initial: string, step: number, target: string): void }).openBar("card", 0, "document"));
  await answer(frame, "card", 3, 0, null);
  await expect.poll(() => label(frame).count()).toBe(1);
  await frame.evaluate(() => (window as unknown as { pending(query: string): void }).pending("card"));
  await expect.poll(() => label(frame).count()).toBe(0);
  expect(await status(frame)).toBe("");
  const before = (await kinds(frame, "step")).length;
  await frame.page().keyboard.press("Enter");
  expect(await kinds(frame, "step")).toHaveLength(before);
  expect(await kinds(frame, "close")).toEqual([]);
  expect(await frame.getByRole("search", { name: "Find in document" }).count()).toBe(1);
});
