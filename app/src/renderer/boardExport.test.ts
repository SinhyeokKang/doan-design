import { describe, expect, test } from "vitest";
import type { WebpExportReply } from "../main/canvasExport";
import type { SelectionView } from "./selection";
import { boardExportKey, boardPrototypeRequest, boardPrototypeToast, boardTargetName, webpExportToast, webpRequest } from "./boardExport";

const frame: SelectionView = { tag: "section", frame: { id: "login", title: "Sign in" }, frameIndex: 0, path: [{ label: "login", selector: '[data-doan-frame="login"]' }] };
const untitled: SelectionView = { tag: "section", frame: { id: "login" }, frameIndex: 0, path: [{ label: "login", selector: '[data-doan-frame="login"]' }] };
const element: SelectionView = { tag: "button", frame: { id: "login" }, frameIndex: 0, element: { doanId: "signin-button", selector: '[data-doan-id="signin-button"]', html: "<button>", text: "Sign in" }, path: [] };
const bare: SelectionView = { tag: "hr", frame: { id: "login" }, frameIndex: 0, element: { selector: "section > hr", html: "<hr>" }, path: [] };
const texted: SelectionView = { tag: "p", frame: { id: "login" }, frameIndex: 0, element: { selector: "section > p", html: "<p>", text: "Forgot your password? We can send you a link" }, path: [] };

describe("boardTargetName", () => {
  test("names the target as the inspector does: a frame by title else id, an element by data-doan-id else tag and its text", () => {
    expect(boardTargetName(frame)).toBe("Sign in");
    expect(boardTargetName(untitled)).toBe("login");
    expect(boardTargetName(element)).toBe("signin-button");
    expect(boardTargetName(bare)).toBe("hr");
    expect(boardTargetName(texted)).toBe("p “Forgot your password? We…”");
  });
});

describe("boardTargetName with the canvas's own-text name", () => {
  test("a wrapper whose text is all in a child is named by its tag", () => {
    const wrapper: SelectionView = { tag: "div", frame: { id: "login" }, frameIndex: 0, element: { selector: "section > div", html: "<div><button>Pay</button></div>", text: "Pay" }, path: [], name: "div" };
    expect(boardTargetName(wrapper)).toBe("div");
  });
});

describe("boardPrototypeToast", () => {
  test("a refusal because another export of the canvas runs says so, as Export as WebP… does", () => {
    expect(boardPrototypeToast("Cart", { kind: "refused", reason: "exporting" })).toEqual({ text: "Couldn’t export “Cart”. Another export is running. Try again when it ends." });
    expect(boardPrototypeToast("Cart", { kind: "exported", external: 0, reveal: "r" })).toEqual({ text: "Exported “Cart”. The file also contains the rest of the canvas.", reveal: "r" });
    expect(boardPrototypeToast("Cart", { kind: "cancelled" })).toBeNull();
  });
});

describe("requests", () => {
  test("Export as WebP… sends the selection's reload anchor and its tag", () => {
    expect(webpRequest("/w/a", ".doan/canvases/a.html", element)).toEqual({ root: "/w/a", path: ".doan/canvases/a.html", anchor: { doanId: "signin-button", selector: '[data-doan-id="signin-button"]' }, tag: "button" });
    expect(webpRequest("/w/a", ".doan/canvases/a.html", frame)).toEqual({ root: "/w/a", path: ".doan/canvases/a.html", anchor: { frame: "login", selector: '[data-doan-frame="login"]' }, tag: "section" });
  });

  test("a tag main would refuse is left out, so the request still names its target", () => {
    const svg: SelectionView = { ...bare, tag: "foreignObject:x" };
    expect(webpRequest("/w/a", "c.html", svg)).not.toHaveProperty("tag");
    expect(webpRequest("/w/a", "c.html", { ...bare, tag: "linearGradient" })).toHaveProperty("tag", "linearGradient");
  });

  test("Export prototype… sends the frame's id; an element or a frame without an id sends nothing", () => {
    expect(boardPrototypeRequest("/w/a", "c.html", frame)).toEqual({ root: "/w/a", path: "c.html", frame: "login" });
    expect(boardPrototypeRequest("/w/a", "c.html", element)).toBeNull();
    expect(boardPrototypeRequest("/w/a", "c.html", { ...frame, frame: { id: "" } })).toBeNull();
  });

  test("the running key holds the root, the canvas and the kind", () => {
    expect(boardExportKey("/w/a", "c.html", "webp")).not.toBe(boardExportKey("/w/a", "c.html", "prototype"));
    expect(boardExportKey("/w/a", "c.html", "webp")).not.toBe(boardExportKey("/w/b", "c.html", "webp"));
  });
});

describe("webpExportToast", () => {
  const toast = (reply: WebpExportReply) => webpExportToast("signin-button", reply);
  test("a cancelled panel shows nothing; an export says so and carries the reveal id", () => {
    expect(toast({ kind: "cancelled" })).toBeNull();
    expect(toast({ kind: "exported", reveal: "r-1" })).toEqual({ text: "Exported “signin-button”.", reveal: "r-1" });
  });

  test.each<[WebpExportReply, string]>([
    [{ kind: "failed", reason: "notFound" }, "Couldn’t export “signin-button”. It isn’t there when the canvas file first opens, as after a click that shows it. Export the frame that holds it, or ask your agent to show it without a click."],
    [{ kind: "failed", reason: "empty" }, "Couldn’t export “signin-button”. It has no size when the canvas file first opens. Export the frame that holds it instead."],
    [{ kind: "failed", reason: "tooLarge" }, "Couldn’t export “signin-button”. It’s wider or taller than 8,191 px, the most a WebP image can hold at 2×."],
    [{ kind: "failed", reason: "renderFailed" }, "Couldn’t export “signin-button”. Doan couldn’t draw the canvas. Try again."],
    [{ kind: "failed", reason: "busy" }, "Couldn’t export “signin-button”. Another export is running. Try again when it ends."],
    [{ kind: "refused", reason: "exporting" }, "Couldn’t export “signin-button”. Another export is running. Try again when it ends."],
    [{ kind: "failed", reason: "insideDoan" }, "Couldn’t export “signin-button”. Choose a folder outside .doan."],
    [{ kind: "failed", reason: "failed" }, "Couldn’t export “signin-button”. Try again."],
    [{ kind: "refused", reason: "notListed" }, "Couldn’t export “signin-button”. Try again."],
  ])("%j", (reply, text) => {
    expect(toast(reply)).toEqual({ text });
  });
});
