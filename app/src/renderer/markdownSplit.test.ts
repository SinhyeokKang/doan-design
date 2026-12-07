import { expect, test } from "vitest";
import { stableSplit } from "./markdownSplit";

// A split is where everything before it parses the same alone as followed by the rest: the start of a line after a blank
// line that nothing before can continue.
test("splits at the last line that starts a new top-level block after a blank line", () => {
  const text = "One.\n\nTwo.\n\nThree.";
  expect(stableSplit(text, text.length)).toBe(text.indexOf("Three"));
  expect(stableSplit(text, text.indexOf("Three") - 1)).toBe(text.indexOf("Two"));
  expect(stableSplit(text, 3)).toBe(0);
});

test("keeps something after the split, so the streaming caret has a block to go in", () => {
  expect(stableSplit("One.\n\nTwo.\n\n", 100)).toBe(6);
  expect(stableSplit("One.\n\n   \n", 100)).toBe(0);
});

test("no split without a blank line before it", () => {
  expect(stableSplit("One.\nTwo.\nThree.", 100)).toBe(0);
  expect(stableSplit("", 100)).toBe(0);
});

test("a line that could continue the block before it is no split", () => {
  // A list item would join the list above and make it loose; an indented line may belong to a list item or be code.
  expect(stableSplit("- a\n\n- b", 100)).toBe(0);
  expect(stableSplit("1. a\n\n2) b", 100)).toBe(0);
  expect(stableSplit("* a\n\n+ b", 100)).toBe(0);
  expect(stableSplit("- a\n\n  more of a", 100)).toBe(0);
  expect(stableSplit("Code:\n\n\tindented", 100)).toBe(0);
  // A paragraph after the list ends it.
  expect(stableSplit("- a\n- b\n\nAfter.", 100)).toBe("- a\n- b\n\n".length);
});

test("never inside an open fenced code block", () => {
  expect(stableSplit("```\ncode\n\nmore code", 100)).toBe(0);
  expect(stableSplit("~~~~\ncode\n~~~\n\nstill code", 100)).toBe(0);
  const closed = "```ts\ncode\n\nmore\n```\n\nAfter.";
  expect(stableSplit(closed, 100)).toBe(closed.indexOf("After"));
  expect(stableSplit(closed, closed.indexOf("After") - 1)).toBe(0);
  // A backtick in the info string makes it no fence.
  expect(stableSplit("```a`b\n\nAfter.", 100)).toBe("```a`b\n\n".length);
});

test("text whose parse reaches across blocks is never split", () => {
  // Definitions and footnotes are read from the whole document; some HTML blocks run past blank lines; an indented fence
  // may sit in a list item the split would end.
  expect(stableSplit("See [a].\n\n[a]: https://example.com\n\nAfter.", 100)).toBe(0);
  expect(stableSplit("Note[^1].\n\nAfter.\n\n[^1]: Text.", 100)).toBe(0);
  expect(stableSplit("<!-- a\n\nb -->\n\nAfter.", 100)).toBe(0);
  expect(stableSplit("<pre>\na\n\nb</pre>\n\nAfter.", 100)).toBe(0);
  expect(stableSplit("- a\n  ```\n  code\n\nb\n\n```\ncode\n\nmore", 100)).toBe(0);
});

test("only spaces and tabs make a blank line, and CRLF text is never split", () => {
  expect(stableSplit("a\n\u00a0\nb", 100)).toBe(0);
  expect(stableSplit("a\n\u3000\nb", 100)).toBe(0);
  expect(stableSplit("a\n \t\nb", 100)).toBe("a\n \t\n".length);
  expect(stableSplit("```\r\ncode\r\n\r\nmore\r\n```\r\n\r\nAfter.", 100)).toBe(0);
});

test("a split leaves content before it", () => {
  expect(stableSplit("\n\nText.", 100)).toBe(0);
});
