import { expect, test } from "vitest";
import type { DocPageCommand } from "../docPage/protocol";
import { DocFindHost } from "./docFind";

// The find bar's host for the document page: it keeps the query, sends it to the page that is listening (again after
// every ready, POSTMORTEM 2026-12-07 srcdoc) and turns the page's answers into the bar's view.
function setup() {
  const host = new DocFindHost(() => "#973be1");
  const sent: DocPageCommand[] = [];
  const views: { query: string | null; total: number; current: number; frames: (string | null)[]; pending?: true }[] = [];
  host.onFind(view => views.push({ query: view.query, total: view.matches.length, current: view.current, frames: [...new Set(view.matches.map(match => match.frame))], ...(view.pending ? { pending: true as const } : {}) }));
  return { host, sent, views, send: (command: DocPageCommand) => { sent.push(command); } };
}

test("a find before the page listens is sent once it says ready, and again after every later ready", () => {
  const { host, sent, send } = setup();
  host.find("card", { x: 0, y: 0, width: 0, height: 0 });
  expect(sent).toEqual([]);
  host.connect(send);
  expect(sent).toEqual([{ type: "doan-doc", kind: "find", query: "card", accent: "#973be1" }]);
  host.connect(send);
  expect(sent).toHaveLength(2);
});

test("an answer for the current query is the bar's view, with no frame; one for an older query is dropped", () => {
  const { host, views, send } = setup();
  host.connect(send);
  host.find("car", { x: 0, y: 0, width: 0, height: 0 });
  host.find("card", { x: 0, y: 0, width: 0, height: 0 });
  host.receive({ type: "doan-doc", kind: "found", query: "car", total: 9, current: 0 });
  host.receive({ type: "doan-doc", kind: "found", query: "card", total: 4, current: 1 });
  expect(views).toEqual([{ query: "card", total: 4, current: 1, frames: [null] }]);
});

test("steps go to the page; ⌘Return selects nothing; a blank query clears", () => {
  const { host, sent, views, send } = setup();
  host.connect(send);
  host.findStep(1, { x: 0, y: 0, width: 0, height: 0 });
  expect(sent).toEqual([]);
  host.find("card", { x: 0, y: 0, width: 0, height: 0 });
  host.findStep(-1, { x: 0, y: 0, width: 0, height: 0 });
  expect(sent.at(-1)).toEqual({ type: "doan-doc", kind: "find-step", direction: -1 });
  expect(host.selectFindMatch()).toBe(false);
  host.find("  ", { x: 0, y: 0, width: 0, height: 0 });
  expect(sent.at(-1)).toEqual({ type: "doan-doc", kind: "find-clear" });
  expect(views.at(-1)).toEqual({ query: null, total: 0, current: -1, frames: [] });
  host.receive({ type: "doan-doc", kind: "found", query: "card", total: 4, current: 1 });
  expect(views).toHaveLength(1);
});

test("clear tells the page and the bar; a disconnected page is sent nothing", () => {
  const { host, sent, views, send } = setup();
  host.connect(send);
  host.find("card", { x: 0, y: 0, width: 0, height: 0 });
  host.clearFind();
  expect(sent.at(-1)).toEqual({ type: "doan-doc", kind: "find-clear" });
  expect(views).toEqual([{ query: null, total: 0, current: -1, frames: [] }]);
  host.clearFind();
  expect(views).toHaveLength(1);
  host.disconnect(send);
  host.find("card", { x: 0, y: 0, width: 0, height: 0 });
  expect(sent.at(-1)).toEqual({ type: "doan-doc", kind: "find-clear" });
});

test("an accent that is not a six-digit hex colour is sent empty", () => {
  const sent: DocPageCommand[] = [];
  const host = new DocFindHost(() => "rgb(1, 2, 3)");
  host.connect(command => { sent.push(command); });
  host.find("card", { x: 0, y: 0, width: 0, height: 0 });
  expect(sent).toEqual([{ type: "doan-doc", kind: "find", query: "card", accent: "" }]);
});

// Another document, or one without a page: the old document's count must not stay, and steps wait for an answer.
test("a page change leaves the bar without a count until the new page answers; steps send nothing meanwhile", () => {
  const { host, sent, views, send } = setup();
  host.connect(send);
  host.find("card", { x: 0, y: 0, width: 0, height: 0 });
  host.receive({ type: "doan-doc", kind: "found", query: "card", total: 3, current: 0 });
  host.disconnect(send);
  expect(views.at(-1)).toEqual({ query: "card", total: 0, current: -1, frames: [], pending: true });
  const pending = sent.length;
  host.findStep(1, { x: 0, y: 0, width: 0, height: 0 });
  expect(sent).toHaveLength(pending);
  host.connect(send);
  expect(sent.at(-1)).toEqual({ type: "doan-doc", kind: "find", query: "card", accent: "#973be1" });
});

test("a page change with no find on tells the bar nothing", () => {
  const { host, views, send } = setup();
  host.connect(send);
  host.disconnect(send);
  expect(views).toEqual([]);
});
