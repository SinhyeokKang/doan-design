import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// One MarkdownText kept across frames, as React keeps it: its body is called directly with refs kept by call order.
const kept = vi.hoisted(() => ({ on: false, refs: [] as { current: unknown }[], cursor: 0 }));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  return { ...actual, useRef: (value: unknown) => kept.on ? (kept.refs[kept.cursor++] ??= { current: value }) : actual.useRef(value) };
});
const { MarkdownText } = await import("./ConversationThread");
type RevealRun = import("./ConversationThread").RevealRun;
import { TooltipProvider } from "./components/ui/tooltip";

// A revealing reply parses only what follows its last settled block. Every reveal frame must draw the same markup as
// parsing the whole text would. A young run from offset 0 leaves nothing settled, so it draws the whole parse.
const NOW = 1000;
const draw = (text: string, runs: readonly RevealRun[]) =>
  renderToStaticMarkup(<TooltipProvider><MarkdownText text={text} prefix="r1" streaming runs={runs} now={NOW} /></TooltipProvider>);
const whole = (text: string, runs: readonly RevealRun[]) => draw(text, [{ from: 0, to: 0, at: NOW }, ...runs]);

const REPLIES = [
  "Updated the **header** and the `nav`.\n\nThe hero now reads [the brief](https://example.com/brief).\n\nNext I will check the footer.",
  "Steps:\n\n- one\n- two\n\nThen:\n\n1. three\n2. four\n\n   indented part of four\n\nDone.",
  "A loose list:\n\n- a\n\n- b\n\n- c\n\nAfter the list.\n\n* other\n* marker",
  "Code:\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAnd tildes:\n\n~~~\nx\n\ny\n~~~\n\nEnd.",
  "Unclosed:\n\n```js\nlet x = 1;\n\nlet y = 2;\n\nmore",
  "> quoted\n> line\n\n> another quote\n\nPlain.\n\n---\n\nAfter a rule.\n\nSetext\n======\n\nText.",
  "| a | b |\n|---|---|\n| 1 | 2 |\n\nBelow the table.\n\n# Heading\n\n## Sub\n\nText with ~~strike~~ and https://example.com/auto.",
  "Chip: [Hero](doan:frame/hero).\n\nHTML <b>inline</b>.\n\n<div>\nblock\n</div>\n\nAfter html.\n\n    indented code\n\nAfter code.",
  "Ref [a] link.\n\n[a]: https://example.com\n\nAnd a note[^n].\n\n[^n]: The note.\n\nLast.",
  "- item\n  ```\n  code\n\nafter\n\n```\nfenced\n\nstill fenced\n```\n\nOut.",
  "Para one\ncontinues.\n\n\n\nAfter blank lines.\n\n  Two spaces in.\n\n2024 was a year.\n\n-not a list\n\n+1 vote",
  "1. a\n\n2. b\n\nAfter.\n\n- x\n\n- y\n\nEnd.\n\n10) ten\n\n11) eleven\n\nDone.",
  // Only spaces and tabs make a line blank; NBSP and U+3000 continue the paragraph.
  "a\n\u00a0\nb\n\nc\n\u3000\nd\n\nEnd.",
  "```\r\ncode\r\n\r\nmore\r\n```\r\n\r\nAfter.\r\n\r\nLast.",
  "\n\nStarts after blank lines.\n\nSecond.",
  "```\ncode\n```\u00a0\n\nstill code\n```\n\nAfter.",
];

test("every reveal frame draws what the whole text's parse draws", () => {
  for (const reply of REPLIES) for (let shown = 1; shown <= reply.length; shown++) {
    const text = reply.slice(0, shown);
    expect(draw(text, []), `${JSON.stringify(text)}`).toBe(whole(text, []));
  }
});

test("fading runs, placed by source offsets, come out the same past a settled prefix", () => {
  for (const reply of REPLIES) for (let shown = 8; shown <= reply.length; shown += 3) {
    const text = reply.slice(0, shown), runs = [{ from: shown - 8, to: shown - 3, at: NOW - 100 }, { from: shown - 3, to: shown, at: NOW }];
    expect(draw(text, runs), `${JSON.stringify(text)}`).toBe(whole(text, runs));
  }
});

test("one instance revealed frame by frame draws each frame as the whole text's parse", () => {
  type Body = (props: { text: string; prefix: string; streaming: boolean; runs: readonly RevealRun[]; now: number }) => ReactElement;
  const body = (MarkdownText as unknown as { type: Body }).type;
  for (const reply of REPLIES) {
    kept.refs = [];
    // Deltas of uneven size, and a stall now and then that lets every run fade: a line cut short in one frame (`2`) can
    // turn into a list item (`2. b`) by the next.
    let seed = reply.length;
    for (let shown = 1, frame = 0; shown <= reply.length; frame++) {
      const text = reply.slice(0, shown), runs = frame % 3 === 2 ? [] : [{ from: Math.max(0, shown - 2), to: shown, at: NOW }];
      seed = (seed * 1103515245 + 12345) % 2147483648;
      shown += 1 + seed % 23;
      kept.on = true; kept.cursor = 0;
      const drawn = body({ text, prefix: "r1", streaming: true, runs, now: NOW });
      kept.on = false;
      expect(renderToStaticMarkup(<TooltipProvider>{drawn}</TooltipProvider>), `${JSON.stringify(text)}`).toBe(whole(text, runs));
    }
  }
});

test("a kept part whose last line became a list item is parsed again with it", () => {
  type Body = (props: { text: string; prefix: string; streaming: boolean; runs: readonly RevealRun[]; now: number }) => ReactElement;
  const body = (MarkdownText as unknown as { type: Body }).type;
  kept.refs = [];
  for (const text of ["1. a\n\n2", "1. a\n\n2. b\n\nAfter.", "1. a\n\n2. b\n\nAfter.\n\n3", "1. a\n\n2. b\n\nAfter.\n\n3) c\n\nEnd."]) {
    kept.on = true; kept.cursor = 0;
    const drawn = body({ text, prefix: "r1", streaming: true, runs: [], now: NOW });
    kept.on = false;
    expect(renderToStaticMarkup(<TooltipProvider>{drawn}</TooltipProvider>), JSON.stringify(text)).toBe(whole(text, []));
  }
});
