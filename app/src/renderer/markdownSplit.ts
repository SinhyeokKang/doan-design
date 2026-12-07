// Where a revealing reply's settled part ends: the text before it parses alone as it does followed by the rest, or 0.
// The rules and what excludes a split: ARCHITECTURE §7 'Agent conversation runtime and IPC' 'Reveal parse'.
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
