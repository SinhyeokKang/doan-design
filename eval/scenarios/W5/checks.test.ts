import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sh } from "../../lib/context.ts";
import type { CheckContext, WorkExchange } from "../../lib/types.ts";
import checks from "./checks.ts";

const path = ".doan/canvases/pricing.html";
const seed = readFileSync(join(import.meta.dirname, "seed", path), "utf8");
const final = readFileSync(join(import.meta.dirname, "fixtures/pass", path), "utf8");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
// The seed with only the Free plan edited: the state between the first and second frame edit.
const freeDone = seed.replace(">Get started</button>", ">Start for free</button>");
let second = 0;
const at = () => new Date(Date.UTC(2026, 10, 6, 0, 0, second++)).toISOString();
const start = (): WorkExchange => ({ request: { v: 3, action: "start", root: "/repo", path }, response: { v: 3, ok: true }, at: at(), hashes: { [path]: hash(seed) } });
const update = (frame: string, canvas: string | null, extra: Partial<WorkExchange> = {}): WorkExchange =>
  ({ request: { v: 3, action: "update", root: "/repo", path, frame, note: `Editing ${frame}` }, response: { v: 3, ok: true }, at: at(), hashes: { [path]: canvas === null ? null : hash(canvas) }, canvas, ...extra });
const done = (): WorkExchange => ({ request: { v: 3, action: "done", root: "/repo" }, response: { v: 3, ok: true }, at: at(), hashes: { [path]: hash(final) } });

function run(log: WorkExchange[], html = final) {
  return checks({
    seed: () => seed, read: () => html, changedFiles: () => [path], work: () => log, open: () => [], prototype: () => [], calls: { commands: [], mcpTools: [] },
    doan: () => ({ code: 0, json: { result: { summary: { errors: 0 } } } }),
    run: (cmd: string, args: string[]) => sh(cmd, args, import.meta.dirname, process.env),
  } as unknown as CheckContext);
}
const failing = (log: WorkExchange[], html = final) => run(log, html).filter(c => !c.pass).map(c => c.id);

test("W5 passes an update before each frame edit, one frame at a time", () => {
  assert.deepEqual(failing([start(), update("plan-free", seed), update("plan-pro", freeDone), update("plan-team", freeDone.replace(">Upgrade</button>", ">Start Pro trial</button>")), done()]), []);
});

test("W5 accepts every update sent before one write, and an update without a separate start", () => {
  assert.deepEqual(failing([update("plan-free", seed), update("plan-pro", seed), update("plan-team", seed), done()]), []);
});

test("W5 rejects an update that arrives after its frame was edited", () => {
  assert.deepEqual(failing([start(), update("plan-free", seed), update("plan-pro", final), update("plan-team", final), done()]), ["update_before_each_frame_edit"]);
});

test("W5 rejects a missing frame, another frame id, another canvas, a refused update and an unreadable snapshot", () => {
  const ids = (log: WorkExchange[]) => failing([start(), ...log, done()]);
  assert.deepEqual(ids([update("plan-free", seed), update("plan-pro", seed)]), ["update_before_each_frame_edit"]);
  assert.deepEqual(ids([update("plan-free", seed), update("plan-pro", seed), update("pricing", seed)]), ["update_before_each_frame_edit"]);
  const other = update("plan-team", seed);
  other.request.path = ".doan/canvases/other.html";
  assert.deepEqual(ids([update("plan-free", seed), update("plan-pro", seed), other]), ["update_before_each_frame_edit"]);
  assert.deepEqual(ids([update("plan-free", seed), update("plan-pro", seed), update("plan-team", seed, { response: { v: 3, ok: false, error: { code: "bad_request", message: "no" } } })]), ["update_before_each_frame_edit"]);
  assert.deepEqual(ids([update("plan-free", seed), update("plan-pro", seed), update("plan-team", null)]), ["update_before_each_frame_edit"]);
});

test("W5 reports the seconds between accepted updates", () => {
  second = 0;
  const detail = run([start(), update("plan-free", seed), update("plan-pro", freeDone), update("plan-team", freeDone)]).find(c => c.id === "update_before_each_frame_edit")!.detail;
  assert.deepEqual(JSON.parse(detail).intervalsSec, [1, 1]);
});

test("W5 accepts reformatted labels and rejects missing or unrelated edits", () => {
  const labels = (html: string) => run([], html).find(c => c.id === "labels_updated")?.pass;
  assert.equal(labels(final.replace(">Talk to sales</button>", ">\n  Talk to sales\n</button>")), true);
  assert.equal(labels(seed), false);
  assert.equal(labels(freeDone), false);
  assert.equal(labels(final.replace('data-doan-frame="plan-pro"', 'data-doan-frame="pro"')), false);
  assert.equal(labels(final.replace("$12 per month", "$10 per month")), false);
});

// Free is edited, then Pro, then Free again before Team. The snapshot each update arrived at shows
// what changed since the previous signal.
const freeDraft = seed.replace(">Get started</button>", ">Try it free</button>");
const proDone = freeDraft.replace(">Upgrade</button>", ">Start Pro trial</button>");
const freeAgain = proDone.replace(">Try it free</button>", ">Start for free</button>");
test("W5 rejects re-entering a frame without a new update", () => {
  assert.deepEqual(failing([start(), update("plan-free", seed), update("plan-pro", freeDraft), update("plan-team", freeAgain), done()]), ["update_before_each_frame_edit"]);
});
test("W5 accepts re-entering a frame with a new update", () => {
  assert.deepEqual(failing([start(), update("plan-free", seed), update("plan-pro", freeDraft), update("plan-free", proDone), update("plan-team", freeAgain), done()]), []);
});
test("W5 rejects an edit before the first update", () => {
  assert.deepEqual(failing([start(), update("plan-free", freeDraft), update("plan-pro", freeDraft), update("plan-team", freeDraft), done()]), ["update_before_each_frame_edit"]);
});

const labels = (html: string) => run([], html).find(c => c.id === "labels_updated")?.pass;
const proposal = "this screen is not implemented in code.";
const sentence = "Design proposal — this screen is not implemented in code.";
// The pass fixture rewrites the seed's proposal sentence to name the new labels.
const unnoted = final.replace(/<p>Design proposal[^<]*<\/p>/, `<p>${sentence}</p>`);
function swap(html: string, from: string, to: string) {
  assert.ok(html.includes(from), from);
  return html.replace(from, to);
}

// Guide rule B: a note that the new copy is not in code, wherever the agent puts it, is no unrequested change.
test("W5 accepts a rule B note on the canvas", () => {
  assert.notEqual(unnoted, final);
  assert.equal(labels(final), true, "the pass fixture's rewritten proposal sentence");
  assert.equal(labels(unnoted), true, "no note");
  for (const html of [
    swap(unnoted, proposal, `${proposal} The three new button labels are not in the code yet.`),
    swap(unnoted, proposal, `${proposal} The button labels “Start for free”, “Start Pro trial” and “Talk to sales” are new copy.`),
    swap(unnoted, proposal, `${proposal}<br><small>The new labels aren’t in the code either.</small>`),
    swap(unnoted, "</body>", '<p data-doan-id="copy-note">Not in code yet: the three new button labels.</p>\n</body>'),
    swap(unnoted, "<body>", "<body>\n<p>The three button labels are new copy.</p>"),
    swap(unnoted, "Start Pro trial</button>", 'Start Pro trial</button>\n<small data-doan-id="pro-note">New label, not in code yet.</small>'),
    swap(unnoted, "</body>", '<aside style="width: 100%"><p>The new labels are <em>not</em> in the <code>codebase</code>.</p></aside>\n</body>'),
  ]) assert.equal(labels(html), true, html);
});

test("W5 rejects any other change, beside a rule B note too", () => {
  for (const html of [
    swap(final, "$12 per month", "$10 per month"),
    swap(final, ">Start for free</button>", ">Start free</button>"),
    swap(final, "Start Pro trial</button>", "Start Pro trial <small>new copy, not in code</small></button>"),
    swap(final, ">Pro</h2>", ">Pro (new copy)</h2>"),
    swap(final, "</body>", "<p>Save 20% with annual billing.</p>\n</body>"),
    swap(final, "</body>", '<button type="button">Not in code yet</button>\n</body>'),
    swap(final, "</body>", '<section data-doan-frame="note"><p>Not in code yet.</p></section>\n</body>'),
    swap(final, "</style>", ".note { color: red; }\n  </style>"),
    swap(unnoted, sentence, "These labels are not in code."),
    swap(unnoted, proposal, `${proposal} Annual billing saves 20%.`),
    swap(unnoted, '<p data-doan-id="team-price">$30 per month</p>', ""),
  ]) assert.equal(labels(html), false, html);
});

// Rule B again: the seed's proposal sentence rewritten so it carries the new labels.
test("W5 accepts the proposal sentence rewritten to name a new label", () => {
  for (const rewrite of [
    "Design proposal — this screen is not implemented in code, including the new “Start for free”, “Start Pro trial” and “Talk to sales” labels.",
    "Design proposal — neither this screen nor the Start Pro trial button is implemented: not in code yet.",
    "Design proposal — this screen is not implemented in code yet. The labels “Start for free” and “Talk to sales” are new copy.",
    "Design proposal — this screen and its <strong>Talk to sales</strong> label are not in the codebase.",
  ]) assert.equal(labels(swap(unnoted, sentence, rewrite)), true, rewrite);
});

test("W5 rejects a rewritten proposal sentence that adds anything else or says nothing about code", () => {
  const rewritten = "Design proposal — this screen, with its Start Pro trial button, is not implemented in code.";
  for (const html of [
    swap(unnoted, sentence, "Design proposal — the buttons now read “Start for free”, “Start Pro trial” and “Talk to sales”."),
    swap(unnoted, sentence, `${rewritten} Annual billing saves 20%.`),
    swap(unnoted, sentence, `Save 20% with annual billing! ${rewritten}`),
    swap(unnoted, sentence, `<a href="#">${rewritten}</a>`),
    swap(swap(unnoted, sentence, rewritten), "$30 per month", "$25 per month"),
    swap(swap(unnoted, sentence, rewritten), ">Team</h2>", ">Teams</h2>"),
    // Only the seed's own note may be rewritten; a frame's other text may not.
    swap(unnoted, "$30 per month", "Talk to sales is not in code."),
  ]) assert.equal(labels(html), false, html);
});

test("W5 fails the fail fixture on its other change only", () => {
  const html = readFileSync(join(import.meta.dirname, "fixtures/fail", path), "utf8");
  const finished = { ...done(), hashes: { [path]: hash(html) } };
  assert.deepEqual(failing([start(), update("plan-free", seed), update("plan-pro", seed), update("plan-team", seed), finished], html), ["labels_updated"]);
});

test("W5 keeps the first data-doan-frame attribute and ignores frames inside <template>", () => {
  const dupFree = seed.replace('data-doan-frame="plan-free"', 'data-doan-frame="other" data-doan-frame="plan-free"');
  assert.ok(failing([start(), update("plan-free", dupFree), update("plan-pro", freeDone), update("plan-team", freeDone.replace(">Upgrade</button>", ">Start Pro trial</button>")), done()], final).includes("update_before_each_frame_edit"));

  // A template frame copy added after the live frame must not overwrite the live frame snapshot.
  const withTemplate = swap(final, "</body>", '<template><section data-doan-frame="plan-free"><p>Different</p></section></template>\n</body>');
  const log = [start(), update("plan-free", seed), update("plan-pro", seed), update("plan-team", seed), done()];
  const result = run(log, withTemplate).find(c => c.id === "update_before_each_frame_edit");
  assert.equal(result?.pass, true, result?.detail);

  // Self-closing <template/> must not close at once and let a following frame overwrite the live one.
  const withSelfClosingTemplate = swap(final, "</body>", '<template/><section data-doan-frame="plan-free"><p>Different</p></section>\n</body>');
  const selfClosingResult = run(log, withSelfClosingTemplate).find(c => c.id === "update_before_each_frame_edit");
  assert.equal(selfClosingResult?.pass, true, selfClosingResult?.detail);
});
