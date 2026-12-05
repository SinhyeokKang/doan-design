import { describe, expect, it } from "vitest";
import { editLinesLabel, headName } from "./editLinesLabel";

// The visible numbers use U+2212 for the minus, so a screen reader would read them as symbols: the name says it in words.
describe("editLinesLabel", () => {
  it("shows added and removed lines with a real minus sign and names them in words", () => {
    expect(editLinesLabel({ added: 12, removed: 3 })).toEqual({ text: "+12 −3", name: "12 lines added, 3 removed" });
  });
  it("keeps a side that is zero", () => {
    expect(editLinesLabel({ added: 12, removed: 0 })).toEqual({ text: "+12 −0", name: "12 lines added, 0 removed" });
    expect(editLinesLabel({ added: 0, removed: 0 })).toEqual({ text: "+0 −0", name: "0 lines added, 0 removed" });
  });
  it("groups thousands with commas", () => {
    expect(editLinesLabel({ added: 12_345, removed: 2_048 })).toEqual({ text: "+12,345 −2,048", name: "12,345 lines added, 2,048 removed" });
  });
  it("names a single line in the singular", () => {
    expect(editLinesLabel({ added: 1, removed: 1 })).toEqual({ text: "+1 −1", name: "1 line added, 1 removed" });
  });
});

describe("headName", () => {
  const summary = { groups: [{ text: "Preset Clarify copy", steps: 1 }, { text: "Edited 3 files", steps: 3 }], steps: 4, name: "Read preset Clarify copy, Edited 3 files" };
  it("names the summary and the row's line totals", () => {
    expect(headName(summary, { added: 42, removed: 10 })).toBe("Read preset Clarify copy, Edited 3 files, 42 lines added, 10 removed");
  });
  it("names the summary alone when the row has no line counts", () => {
    expect(headName(summary, undefined)).toBe("Read preset Clarify copy, Edited 3 files");
  });
  it("uses the singular for one line", () => {
    expect(headName(summary, { added: 1, removed: 0 })).toBe("Read preset Clarify copy, Edited 3 files, 1 line added, 0 removed");
  });
});
