import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { MarkdownText, type RevealRun } from "./ConversationThread";

// A revealing reply parses only what follows its last settled block. Every reveal frame must draw the same markup as
// parsing the whole text would. A young run from offset 0 leaves nothing settled, so it draws the whole parse.
const NOW = 1000;
const draw = (text: string, runs: readonly RevealRun[]) =>
  renderToStaticMarkup(<MarkdownText text={text} prefix="r1" streaming runs={runs} now={NOW} />);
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
