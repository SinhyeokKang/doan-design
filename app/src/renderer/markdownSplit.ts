// Where a revealing reply's settled part ends: the text before the split parses alone exactly as it does followed by the
// rest, so its tree can be kept while only the rest is parsed again. 0 when there is no such place.
//
// The split is the start of a line, after a blank line, that nothing above can continue: it starts at column 0 and is
// not a list item, so every list, quote, indented code and HTML block of types 6–7 has ended, and it is outside every
// fenced code block. Text with definitions or footnotes (read from the whole document), HTML blocks of types 1–5 (which
// run past blank lines) or an indented fence (which may sit in a list item the split ends) is never split.
const WHOLE_DOCUMENT = /\]:|\[\^|<(?:script|pre|style|textarea|!--|\?|![A-Za-z]|!\[CDATA\[)/i;
const INDENTED_FENCE = /^[ \t]+(?:`{3,}|~{3,})/m;
const FENCE = /^(`{3,}|~{3,})(.*)$/;
const LIST_ITEM = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

export function stableSplit(text: string, before: number): number {
  if (WHOLE_DOCUMENT.test(text) || INDENTED_FENCE.test(text)) return 0;
  // Nothing but blank lines after it leaves no block for the streaming caret.
  const end = text.trimEnd().length;
  let split = 0, fence: { char: string; length: number } | null = null, blank = false;
  for (let at = 0; at < end && at <= before;) {
    const next = text.indexOf("\n", at), stop = next < 0 ? text.length : next;
    const line = text.slice(at, stop);
    if (fence) {
      const close = FENCE.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length && close[2]!.trim() === "") fence = null;
    } else {
      if (blank && at > 0 && /^[^ \t\r\n]/.test(line) && !LIST_ITEM.test(line)) split = at;
      const open = FENCE.exec(line);
      // A backtick fence's info string has no backtick; with one the line is text.
      if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) fence = { char: open[1]![0]!, length: open[1]!.length };
    }
    blank = line.trim() === "";
    if (next < 0) break;
    at = next + 1;
  }
  return split;
}
