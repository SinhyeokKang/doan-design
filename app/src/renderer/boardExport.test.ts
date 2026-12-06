import { describe, expect, test } from "vitest";
import type { WebpBatchExportReply, WebpExportReply } from "../main/canvasExport";
import type { SelectionView } from "./selection";
import {
  boardExportKey,
  boardPrototypeRequest,
  boardPrototypeToast,
  boardTargetName,
  webpBatchNames,
  webpBatchProgress,
  webpBatchRequest,
  webpBatchSummary,
  webpBatchToast,
  webpExportToast,
  webpRequest,
} from "./boardExport";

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

describe("webpBatchNames", () => {
  const frameTarget = (id: string) => ({ anchor: { frame: id, selector: `[data-doan-frame="${id}"]` }, tag: "section" });
  const doanIdTarget = (doanId: string, tag = "button") => ({ anchor: { doanId, selector: `[data-doan-id="${doanId}"]` }, tag });
  const tagTarget = (tag?: string) => ({ anchor: { selector: "button" }, ...(tag !== undefined ? { tag } : {}) });

  test("names each target <stem>-<frame id, else data-doan-id, else tag>.webp and suffixes collisions -2, -3", () => {
    const targets = [frameTarget("sign-in"), frameTarget("sign-up"), doanIdTarget("send-link"), tagTarget("button"), tagTarget("button"), tagTarget("button")];
    expect(webpBatchNames(targets, "auth")).toEqual([
      "auth-sign-in.webp",
      "auth-sign-up.webp",
      "auth-send-link.webp",
      "auth-button.webp",
      "auth-button-2.webp",
      "auth-button-3.webp",
    ]);
  });

  test("avoids colliding with an explicit -2, case variant, or NFC/NFD equivalent", () => {
    expect(webpBatchNames([doanIdTarget("signin-button"), tagTarget("hr"), frameTarget("button-2"), tagTarget("button"), tagTarget("button")], "login")).toEqual([
      "login-signin-button.webp",
      "login-hr.webp",
      "login-button-2.webp",
      "login-button.webp",
      "login-button-3.webp",
    ]);
    expect(webpBatchNames([frameTarget("Card"), frameTarget("card")], "ds")).toEqual([
      "ds-Card.webp",
      "ds-card-2.webp",
    ]);
    expect(webpBatchNames([frameTarget("caf\u00e9"), frameTarget("cafe\u0301")], "ds")).toEqual([
      "ds-caf\u00e9.webp",
      "ds-cafe\u0301-2.webp",
    ]);
  });

  test("element batch requests carry no enclosing frame id so elements use data-doan-id else tag, and omit invalid tags", () => {
    const req = webpBatchRequest("/w/a", ".doan/canvases/login.html", [
      element,
      bare,
      { ...bare, tag: "foreignObject:x" },
      { ...bare, element: { doanId: "a/b:c\u0000d", selector: "hr", html: "<hr>" } },
    ]);
    expect(req.targets.map(item => item.anchor.frame)).toEqual([undefined, undefined, undefined, undefined]);
    expect(req.targets[2]).not.toHaveProperty("tag");
    expect(webpBatchNames(req.targets, "login")).toEqual([
      "login-signin-button.webp",
      "login-hr.webp",
      "login.webp",
      "login-a-b-c-d.webp",
    ]);
  });

  test("keeps the .html- prefix of a canvas named .html.html unless omitStem is set, and an id-less target takes the stem", () => {
    expect(webpBatchNames([frameTarget("checkout")], ".html")).toEqual([".html-checkout.webp"]);
    expect(webpBatchNames([frameTarget("checkout")], ".html", true)).toEqual(["checkout.webp"]);
    expect(webpBatchNames([tagTarget()], ".html", true)).toEqual([".html.webp"]);
  });
});

describe("webpBatchSummary", () => {
  test("formats progress text", () => {
    expect(webpBatchProgress(2, 5)).toBe("Exporting 2 of 5");
  });

  test("all exported returns success text with the first reveal id", () => {
    expect(webpBatchSummary([
      { name: "Sign in", kind: "exported", reveal: "r-1" },
      { name: "Sign up", kind: "exported", reveal: "r-2" },
      { name: "Send link", kind: "exported", reveal: "r-3" },
      { name: "Continue", kind: "exported", reveal: "r-4" },
      { name: "Cancel", kind: "exported", reveal: "r-5" },
    ])).toEqual({
      text: "Exported 5 as WebP.",
      reveal: "r-1",
    });
  });

  test("partial failures list failed targets in chosen order with name and reason and keep reveal from the first exported item", () => {
    const singleFail = webpBatchSummary([
      { name: "Sign in", kind: "exported", reveal: "r-1" },
      { name: "Sign up", kind: "exported", reveal: "r-2" },
      { name: "divider", kind: "failed", reason: "empty" },
      { name: "Continue", kind: "exported", reveal: "r-4" },
      { name: "Cancel", kind: "exported", reveal: "r-5" },
    ]);
    expect(singleFail).toEqual({
      text: "Exported 4 of 5. Couldn’t export “divider”. It has no size when the canvas file first opens. Export the frame that holds it instead.",
      reveal: "r-1",
    });

    const twoFail = webpBatchSummary([
      { name: "divider", kind: "failed", reason: "empty" },
      { name: "Sign in", kind: "exported", reveal: "r-2" },
      { name: "Sign up", kind: "failed", reason: "tooLarge" },
      { name: "Continue", kind: "exported", reveal: "r-4" },
      { name: "Cancel", kind: "exported", reveal: "r-5" },
    ]);
    expect(twoFail).toEqual({
      text: "Exported 3 of 5. Couldn’t export “divider”. It has no size when the canvas file first opens. Export the frame that holds it instead. Couldn’t export “Sign up”. It’s wider or taller than 8,191 px, the most a WebP image can hold at 2×.",
      reveal: "r-2",
    });
  });

  test("all failing for one reason uses the single-sentence form with no reveal", () => {
    const allSame = webpBatchSummary([
      { name: "Sign in", kind: "failed", reason: "renderFailed" },
      { name: "Sign up", kind: "failed", reason: "renderFailed" },
      { name: "divider", kind: "failed", reason: "renderFailed" },
      { name: "Continue", kind: "failed", reason: "renderFailed" },
      { name: "Cancel", kind: "failed", reason: "renderFailed" },
    ]);
    expect(allSame).toEqual({ text: "Couldn’t export 5 as WebP. Doan couldn’t draw the canvas. Try again." });
  });

  test("all failing for different reasons lists each failure in chosen order with no reveal", () => {
    const allDiff = webpBatchSummary([
      { name: "divider", kind: "failed", reason: "empty" },
      { name: "Sign up", kind: "failed", reason: "tooLarge" },
    ]);
    expect(allDiff).toEqual({
      text: "Couldn’t export “divider”. It has no size when the canvas file first opens. Export the frame that holds it instead. Couldn’t export “Sign up”. It’s wider or taller than 8,191 px, the most a WebP image can hold at 2×.",
    });
  });
});

describe("webpBatchRequest and webpBatchToast", () => {
  test("builds a batch request in selection order and converts batch replies to toasts", () => {
    expect(webpBatchRequest("/w/a", ".doan/canvases/a.html", [frame, element])).toEqual({
      root: "/w/a",
      path: ".doan/canvases/a.html",
      targets: [
        { anchor: { frame: "login", selector: '[data-doan-frame="login"]' }, tag: "section" },
        { anchor: { doanId: "signin-button", selector: '[data-doan-id="signin-button"]' }, tag: "button" },
      ],
    });
    expect(webpBatchToast(["Sign in", "signin-button"], { kind: "cancelled" })).toBeNull();
    expect(webpBatchToast(["Sign in", "signin-button"], { kind: "failed", reason: "insideDoan" })).toEqual({
      text: "Couldn’t export 2 as WebP. Choose a folder outside .doan.",
    });
    expect(webpBatchToast(["Sign in", "signin-button"], { kind: "refused", reason: "exporting" })).toEqual({
      text: "Couldn’t export 2 as WebP. Another export is running. Try again when it ends.",
    });
    const done: WebpBatchExportReply = { kind: "done", items: [{ kind: "exported" }, { kind: "failed", reason: "notFound" }], reveal: "r-9" };
    expect(webpBatchToast(["Sign in", "signin-button"], done)).toEqual({
      text: "Exported 1 of 2. Couldn’t export “signin-button”. It isn’t there when the canvas file first opens, as after a click that shows it. Export the frame that holds it, or ask your agent to show it without a click.",
      reveal: "r-9",
    });
  });
});
