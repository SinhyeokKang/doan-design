import { describe, expect, it } from "vitest";
import type { Anchor } from "../main/conversation/types";
import type { CanvasRow } from "../main/view";
import { EMPTY_DRAFT, type DockedDraft } from "./dockedRules";
import {
  appendQuoteToDraft,
  formatAgentCopyText,
  formatQuoteText,
  formatUserCopyText,
} from "./threadCopy";

const row = (id: string, path: string, frames: { id: string; title?: string }[] = []): CanvasRow => ({
  id,
  path,
  frames,
  url: `http://127.0.0.1/${path}`,
});

describe("formatAgentCopyText", () => {
  const rows = [
    row("checkout", ".doan/canvases/checkout.html", [{ id: "hero", title: "Hero" }]),
    row("pricing", ".doan/canvases/pricing.html", [{ id: "tier", title: "Pricing Tier" }]),
  ];

  it("returns null for empty or whitespace-only text", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    expect(formatAgentCopyText("", canvas)).toBeNull();
    expect(formatAgentCopyText("   \n\t  ", canvas)).toBeNull();
  });

  it("replaces valid same-canvas doan links with the current frame or element label", () => {
    const canvas = {
      openCanvasId: "checkout",
      frames: [{ id: "hero", title: "Renamed Hero" }],
      rows,
    };
    expect(
      formatAgentCopyText(
        "Updated [old](doan:checkout/frame/hero) and [btn](doan:checkout/element/cta-btn).",
        canvas,
      ),
    ).toBe("Updated Renamed Hero and element cta-btn.");
  });

  it("replaces valid other-canvas doan links with label and canvas name", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    expect(
      formatAgentCopyText("Compare with [x](doan:pricing/frame/tier).", canvas),
    ).toBe("Compare with Pricing Tier · pricing.");
  });

  it("falls back to canvas id when the canvas row is missing or duplicated", () => {
    const dupRows = [
      row("dup", ".doan/canvases/a.html", [{ id: "f1", title: "A" }]),
      row("dup", ".doan/canvases/b.html", [{ id: "f1", title: "B" }]),
    ];
    expect(
      formatAgentCopyText(
        "See [a](doan:missing-canvas/frame/hero) and [b](doan:dup/frame/f1).",
        { openCanvasId: "checkout", frames: undefined, rows: dupRows },
      ),
    ).toBe("See hero · missing-canvas and f1 · dup.");
  });

  it("keeps the link text for malformed doan links", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    expect(
      formatAgentCopyText(
        "Keep [bad scheme](doan://checkout/frame/hero) and [bad kind](doan:checkout/other/hero) and [bad id](doan:BAD_ID/frame/x).",
        canvas,
      ),
    ).toBe("Keep bad scheme and bad kind and bad id.");
  });

  it("preserves markdown headings, lists, and regular https links", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    const text = "## Summary\n\n- Kept [Docs](https://example.com/docs)\n- Fixed [x](doan:checkout/frame/hero)";
    expect(formatAgentCopyText(text, canvas)).toBe(
      "## Summary\n\n- Kept [Docs](https://example.com/docs)\n- Fixed Hero",
    );
  });

  it("does not rewrite doan links inside backtick or tilde code fences or multi-backtick inline code", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    const text = [
      "Outside [x](doan:checkout/frame/hero).",
      "Inline `[x](doan:checkout/frame/hero)` and ``keep ` [x](doan:checkout/frame/hero)``.",
      "```md",
      "[x](doan:checkout/frame/hero)",
      "```",
      "~~~md",
      "[x](doan:checkout/frame/hero)",
      "~~~",
      "After [y](doan:pricing/frame/tier).",
    ].join("\n");
    expect(formatAgentCopyText(text, canvas)).toBe(
      [
        "Outside Hero.",
        "Inline `[x](doan:checkout/frame/hero)` and ``keep ` [x](doan:checkout/frame/hero)``.",
        "```md",
        "[x](doan:checkout/frame/hero)",
        "```",
        "~~~md",
        "[x](doan:checkout/frame/hero)",
        "~~~",
        "After Pricing Tier · pricing.",
      ].join("\n"),
    );
  });

  it("does not rewrite doan links inside fences in a block quote or indented in a list item", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    const quoted = "> ~~~\n> [q](doan:checkout/frame/hero)\n> ~~~\n\nout [o](doan:checkout/frame/hero)";
    expect(formatAgentCopyText(quoted, canvas)).toBe("> ~~~\n> [q](doan:checkout/frame/hero)\n> ~~~\n\nout Hero");
    const listed = "1. item\n\n    ~~~\n    [l](doan:checkout/frame/hero)\n    ~~~\n\nout [o](doan:checkout/frame/hero)";
    expect(formatAgentCopyText(listed, canvas)).toBe("1. item\n\n    ~~~\n    [l](doan:checkout/frame/hero)\n    ~~~\n\nout Hero");
    // An unquoted line ends the quote, and the fence with it.
    expect(formatAgentCopyText("> ~~~\n> code\nlazy [z](doan:checkout/frame/hero)", canvas)).toBe("> ~~~\n> code\nlazy Hero");
  });

  it("rewrites reference-style and angle-bracket doan links the reply shows as chips", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    expect(
      formatAgentCopyText("See [r][hero] and [hero] and [Hero][].\n\n[hero]: doan:checkout/frame/hero", canvas),
    ).toBe("See Hero and Hero and Hero.\n\n[hero]: doan:checkout/frame/hero");
    expect(formatAgentCopyText("See [a](<doan:checkout/frame/hero>) and <doan:checkout/frame/hero>.", canvas)).toBe("See Hero and Hero.");
    // An inline link is never a reference, even when a definition shares its text.
    expect(formatAgentCopyText("[hero](https://example.com)\n\n[hero]: doan:checkout/frame/hero", canvas))
      .toBe("[hero](https://example.com)\n\n[hero]: doan:checkout/frame/hero");
    // Not a definition inside a fence, and an undefined reference stays text.
    expect(formatAgentCopyText("```\n[k]: doan:checkout/frame/hero\n```\n[k] and [x][nope]", canvas))
      .toBe("```\n[k]: doan:checkout/frame/hero\n```\n[k] and [x][nope]");
  });

  it("handles CRLF fenced code blocks and balanced parentheses in doan links", () => {
    const canvas = {
      openCanvasId: "checkout",
      frames: [{ id: "hero", title: "Hero" }, { id: "card(v2)", title: "Card V2" }],
      rows,
    };
    expect(
      formatAgentCopyText("```ts\r\nconst x = 1;\r\n```\r\nUpdated [x](doan:checkout/frame/hero).", canvas),
    ).toBe("```ts\r\nconst x = 1;\r\n```\r\nUpdated Hero.");
    expect(
      formatAgentCopyText("Checked [x](doan:checkout/frame/card(v2)) today.", canvas),
    ).toBe("Checked Card V2 today.");
  });

  it("returns null when malformed doan links leave only empty or whitespace text", () => {
    const canvas = { openCanvasId: "checkout", frames: undefined, rows };
    expect(formatAgentCopyText("[](doan:bad)", canvas)).toBeNull();
    expect(formatAgentCopyText("[   ](doan:bad)", canvas)).toBeNull();
  });

  it("handles escaped backticks, escaped brackets, image syntax, nested label brackets, and optional link titles", () => {
    const canvas = { openCanvasId: "checkout", frames: [{ id: "hero", title: "Hero" }], rows };
    expect(
      formatAgentCopyText("Use \\`foo\\` in [x](doan:checkout/frame/hero) and \\`bar\\`.", canvas),
    ).toBe("Use \\`foo\\` in Hero and \\`bar\\`.");
    expect(
      formatAgentCopyText("Literal \\[Hero](doan:checkout/frame/hero) and image ![Hero](doan:checkout/frame/hero).", canvas),
    ).toBe("Literal \\[Hero](doan:checkout/frame/hero) and image ![Hero](doan:checkout/frame/hero).");
    expect(
      formatAgentCopyText("See [Card [v2]](doan:checkout/frame/hero) and [Hero](doan:checkout/frame/hero \"title\").", canvas),
    ).toBe("See Hero and Hero.");
  });
});

describe("formatUserCopyText", () => {
  const rows = [row("pricing", ".doan/canvases/pricing.html")];
  const frameAnchor: Anchor = { frame: { id: "hero", title: "Old Hero" } };
  const canvasAnchor: Anchor = { canvas: { id: "pricing", path: ".doan/canvases/old-pricing.html" } };

  it("returns null for empty or whitespace-only parts (attachment-only or preset-only bubbles)", () => {
    expect(formatUserCopyText({ parts: [], anchors: [] }, undefined, rows)).toBeNull();
    expect(formatUserCopyText({ parts: [{ text: "   \n  " }], anchors: [] }, undefined, rows)).toBeNull();
  });

  it("replaces frame and canvas chips with their current visible labels", () => {
    expect(
      formatUserCopyText(
        {
          parts: [
            { text: "Align " },
            { anchor: 1 },
            { text: " with " },
            { anchor: 2 },
            { text: " and repeat " },
            { anchor: 1 },
          ],
          anchors: [frameAnchor, canvasAnchor],
        },
        [{ id: "hero", title: "Hero v2" }],
        rows,
      ),
    ).toBe("Align Hero v2 with pricing and repeat Hero v2");
  });

  it("keeps raw {{n}} markers when no matching anchor exists or marker is out of range", () => {
    expect(
      formatUserCopyText(
        {
          parts: [{ text: "Check " }, { anchor: 0 }, { text: " and " }, { anchor: 3 }],
          anchors: [frameAnchor],
        },
        undefined,
        rows,
      ),
    ).toBe("Check {{0}} and {{3}}");
  });

  it("preserves list markers, nested indentation, and blank lines", () => {
    const parts = [
      { text: "Changes:\n\n- First item in " },
      { anchor: 1 },
      { text: "\n  - Nested bullet\n\n1. Final step" },
    ];
    expect(
      formatUserCopyText(
        { parts, anchors: [frameAnchor] },
        [{ id: "hero", title: "Hero" }],
        rows,
      ),
    ).toBe("Changes:\n\n- First item in Hero\n  - Nested bullet\n\n1. Final step");
  });
});

describe("formatQuoteText", () => {
  it("normalizes CRLF, prefixes each line with '> ', turns blank lines into '>', and appends a trailing blank line", () => {
    expect(formatQuoteText("Line 1\r\n\r\nLine 2\r\n   \r\nLine 3")).toBe(
      "> Line 1\n>\n> Line 2\n>\n> Line 3\n\n",
    );
  });

  it("trims surrounding blank lines while keeping indentation, code fences, and existing blockquotes", () => {
    const input = "\n\n  - Indented\n> Already quoted\n```ts\nconst a = 1;\n```\n\n";
    expect(formatQuoteText(input)).toBe(
      ">   - Indented\n> > Already quoted\n> ```ts\n> const a = 1;\n> ```\n\n",
    );
  });
});

describe("appendQuoteToDraft", () => {
  const chip: Anchor = { frame: { id: "hero", title: "Hero" } };
  const quote = "> Quoted reply\n\n";

  it("inserts quote into an empty draft without mutating the input", () => {
    const next = appendQuoteToDraft(EMPTY_DRAFT, quote);
    expect(EMPTY_DRAFT.segments).toEqual([]);
    expect(next.segments).toEqual([{ kind: "text", text: quote }]);
    expect(next.shape).toBe("capsule");
  });

  it("appends after a blank line when existing text has 0, 1, or 2 trailing newlines and merges adjacent text segments", () => {
    const noNewline: DockedDraft = { ...EMPTY_DRAFT, segments: [{ kind: "text", text: "Existing" }] };
    expect(appendQuoteToDraft(noNewline, quote).segments).toEqual([
      { kind: "text", text: `Existing\n\n${quote}` },
    ]);

    const oneNewline: DockedDraft = { ...EMPTY_DRAFT, segments: [{ kind: "text", text: "Existing\n" }] };
    expect(appendQuoteToDraft(oneNewline, quote).segments).toEqual([
      { kind: "text", text: `Existing\n\n${quote}` },
    ]);

    const twoNewlines: DockedDraft = { ...EMPTY_DRAFT, segments: [{ kind: "text", text: "Existing\n\n" }] };
    expect(appendQuoteToDraft(twoNewlines, quote).segments).toEqual([
      { kind: "text", text: `Existing\n\n${quote}` },
    ]);

    const unnormalizedEmpty: DockedDraft = { ...EMPTY_DRAFT, segments: [{ kind: "text", text: "" }] };
    expect(appendQuoteToDraft(unnormalizedEmpty, quote).segments).toEqual([{ kind: "text", text: quote }]);

    const splitNewlines: DockedDraft = {
      ...EMPTY_DRAFT,
      segments: [{ kind: "text", text: "Existing\n" }, { kind: "text", text: "\n" }],
    };
    expect(appendQuoteToDraft(splitNewlines, quote).segments).toEqual([
      { kind: "text", text: `Existing\n\n${quote}` },
    ]);
  });

  it("preserves existing chips, attachments, preset, and shape", () => {
    const preset = { id: "p1", title: "Preset", description: "Description", scope: "canvas" };
    const attachment = { key: "k1", path: "/tmp/a.png", name: "a.png", kind: "file" as const, pasted: false, status: "ready" as const };
    const draft: DockedDraft = {
      segments: [{ kind: "text", text: "See " }, { kind: "chip", anchor: chip }],
      preset,
      attachments: [attachment],
      shape: "box",
    };
    const next = appendQuoteToDraft(draft, quote);
    expect(next).toEqual({
      segments: [
        { kind: "text", text: "See " },
        { kind: "chip", anchor: chip },
        { kind: "text", text: `\n\n${quote}` },
      ],
      preset,
      attachments: [attachment],
      shape: "box",
    });
  });
});
