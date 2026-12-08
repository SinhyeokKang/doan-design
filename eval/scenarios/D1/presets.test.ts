import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sh } from "../../lib/context.ts";
import { toolCalls } from "../../lib/transcript.ts";
import type { CheckContext } from "../../lib/types.ts";
import { CATALOG, canvasParts, presetChecks, presetLookups } from "./presets.ts";

const ran = (...commands: string[]) => ({ calls: { commands, mcpTools: [] } }) as unknown as CheckContext;
const checks = (ctx: CheckContext) => Object.fromEntries(presetChecks(ctx, { required: [["harden", "clarify", "onboard"]], allowed: ["harden", "clarify", "onboard", "context"] }).map(c => [c.id, c.pass]));

test("a preset read through a shell loop counts for every id it runs", () => {
  const ctx = ran("for p in harden clarify; do doan design-skill $p --json; done");
  assert.deepEqual(presetLookups(ctx), { shellInvoked: true, shellIds: ["harden", "clarify"], ids: ["harden", "clarify"], incomplete: false });
  assert.deepEqual(checks(ctx), { read_harden_or_clarify_or_onboard: true, preset_reads_allowed: true });
});

test("an echoed or quoted lookup is not a read, in a loop or not", () => {
  for (const command of ["echo doan design-skill $p", "for p in harden clarify; do echo doan design-skill $p; done", "printf '%s' 'doan design-skill harden'"]) {
    const ctx = ran(command);
    assert.equal(presetLookups(ctx).shellInvoked, false, command);
    assert.equal(checks(ctx).read_harden_or_clarify_or_onboard, false, command);
  }
});

test("a loop that reads a preset outside the allowed list fails preset_reads_allowed", () => {
  const ctx = ran("for p in harden polish; do doan design-skill $p --json; done");
  assert.deepEqual(presetLookups(ctx).ids, ["harden", "polish"]);
  assert.deepEqual(checks(ctx), { read_harden_or_clarify_or_onboard: true, preset_reads_allowed: false });
});

test("a command that could not be read completely never reads a preset and fails the full-list checks", () => {
  const over = [...Array(300).fill("harden"), "polish"].join(" ");
  const ctx = ran(`for p in ${over}; do doan design-skill $p --json; done`);
  assert.equal(presetLookups(ctx).incomplete, true);
  assert.deepEqual(checks(ctx), { read_harden_or_clarify_or_onboard: false, preset_reads_allowed: false });
  assert.deepEqual(presetChecks(ctx, { required: [], allowed: [] }).map(c => [c.id, c.pass]), [["no_preset_body_read", false]]);
  // Within the budget every id is followed, so polish still fails the list.
  const within = ran(`for p in ${[...Array(64).fill("harden"), "polish"].join(" ")}; do doan design-skill $p --json; done`);
  assert.deepEqual(checks(within), { read_harden_or_clarify_or_onboard: true, preset_reads_allowed: false });
});

// Every command asks for harden, which the allowed list accepts, so only the part the reader lost can fail that list.
test("a read that loses part of the run fails the allowed list even when what it kept is allowed", () => {
  const long = Array(257).fill("1").join(" ");
  for (const command of [
    `p=harden; for x in ${long}; do doan design-skill $p; p=polish; done`,
    `doan design-skill harden; for c in ${Array(257).fill("echo").join(" ")} doan; do $c design-skill polish; done`,
    "doan design-skill harden; $c design-skill polish",
    "doan design-skill harden; doan design-skill $p",
  ]) assert.deepEqual(checks(ran(command)), { read_harden_or_clarify_or_onboard: command.startsWith("p=") ? false : true, preset_reads_allowed: false }, command);
});

test("a literal $ id is a usage error, not a read and not an unreadable command", () => {
  for (const command of ["doan design-skill '$p'", "doan design-skill harden; doan design-skill '$p'", 'doan design-skill harden; doan design-skill "\\$p"']) {
    const ctx = ran(command);
    assert.equal(presetLookups(ctx).incomplete, false, command);
    assert.equal(checks(ctx).preset_reads_allowed, true, command);
  }
  assert.deepEqual(presetChecks(ran("doan design-skill '$p'"), { required: [], allowed: [] }).map(c => [c.id, c.pass]), [["no_preset_body_read", true]]);
});

test("a loop that reaches doan through a variable changed inside it reads what the shell would run", () => {
  const ctx = ran("p=harden; for p in polish; do echo $p; done; doan design-skill $p");
  assert.deepEqual(presetLookups(ctx).ids, ["polish"]);
  assert.deepEqual(checks(ctx), { read_harden_or_clarify_or_onboard: false, preset_reads_allowed: false });
});

test("an unclosed for loop reads nothing, however many commands follow its do", () => {
  for (const command of ["for p in harden; do doan design-skill $p", "for p in harden; do echo start; doan design-skill harden"]) {
    const ctx = ran(command);
    assert.equal(presetLookups(ctx).shellInvoked, false, command);
    assert.deepEqual(checks(ctx), { read_harden_or_clarify_or_onboard: false, preset_reads_allowed: false }, command);
  }
});

test("a construct the reader does not follow never reads a preset and fails the full-list checks", () => {
  for (const command of [
    "p=harden; if true; then p=polish; fi; doan design-skill $p",
    "if true; then doan design-skill polish; fi",
    "while false; do echo waiting; doan design-skill harden; done",
  ]) {
    const ctx = ran(command);
    assert.deepEqual(checks(ctx), { read_harden_or_clarify_or_onboard: false, preset_reads_allowed: false }, command);
    assert.deepEqual(presetChecks(ctx, { required: [], allowed: [] }).map(c => c.pass), [false], command);
  }
  // A read before the construct stays a read.
  assert.deepEqual(checks(ran("doan design-skill harden; if true; then doan design-skill polish; fi")), { read_harden_or_clarify_or_onboard: true, preset_reads_allowed: false });
});

// presetLookups drops ids outside CATALOG as usage errors, so a preset the CLI adds must be here or its read goes unseen.
test("CATALOG lists exactly the presets the CLI's catalog embeds", () => {
  const catalog = JSON.parse(readFileSync(new URL("../../../cli/internal/designskill/catalog.json", import.meta.url), "utf8"));
  assert.deepEqual([...CATALOG].sort(), catalog.presets.map((p: { id: string }) => p.id).sort());
});

test("a preset read inside a command substitution counts, and one the CLI refuses does not", () => {
  assert.deepEqual(presetLookups(ran('body=$(doan design-skill clarify --json); echo "$body" | head')).ids, ["clarify"]);
  assert.deepEqual(presetLookups(ran("doan design-skill clarify quieter --json")).ids, []);
  assert.deepEqual(presetLookups(ran("doan design-skill clarify --frame x")).ids, []);
});

test("preset reads fed through xargs or a wrapper are followed or fail the full-list checks", () => {
  const xargs = ran("doan design-skill --json | jq -r '.result.presets[].id' | xargs -I{} doan design-skill {} --json");
  assert.equal(presetLookups(xargs).incomplete, true);
  assert.deepEqual(presetChecks(xargs, { required: [], allowed: [] }).map(c => [c.id, c.pass]), [["no_preset_body_read", false]]);
  assert.deepEqual(presetLookups(ran("timeout 30 doan design-skill polish --json")).ids, ["polish"]);
  assert.deepEqual(presetLookups(ran("env DOAN_RUNTIME=/tmp/r doan design-skill polish --json")).ids, ["polish"]);
});

// A run without the shell CLI records no exit code: only a call's own result shows that `doan` never started.
const fromEvents = (...events: object[]) => ({ calls: toolCalls(events.map(event => JSON.stringify(event)).join("\n")) }) as unknown as CheckContext;
const use = (id: string, command: string) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
const result = (id: string, content: string) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const claude = (command: string, output: string) => fromEvents(use("t1", command), result("t1", output));
const noBody = (ctx: CheckContext) => presetChecks(ctx, { required: [], allowed: [] })[0]!.pass;

test("without a CLI, a lookup whose own result says doan was not found reads nothing", () => {
  for (const [command, output] of [
    ["doan design-skill clarify --json", "Exit code 127\n(eval):1: command not found: doan"],
    ['doan design-skill clarify; echo "exit=$?"', "zsh:1: command not found: doan\nexit=127"],
    ["doan design-skill clarify", "bash: line 1: doan: command not found"],
    ["doan skill; doan design-skill clarify", "(eval):1: command not found: doan\n(eval):1: command not found: doan"],
    ["for p in harden polish; do doan design-skill $p; done", "(eval):1: command not found: doan\n(eval):1: command not found: doan"],
  ] as const) {
    const ctx = claude(command, output);
    assert.deepEqual(presetLookups(ctx).ids, [], command);
    assert.equal(presetLookups(ctx).shellInvoked, true, command);
    assert.equal(noBody(ctx), true, command);
    assert.equal(checks(ctx).read_harden_or_clarify_or_onboard, false, command);
    assert.equal(checks(ctx).preset_reads_allowed, true, command);
  }
});

test("without a CLI, a lookup that printed a body, or may have run, still counts", () => {
  for (const [command, output] of [
    ["doan design-skill polish --json", '{"ok":true,"result":{"id":"polish"}}'],
    // Another binary: the missing bare name says nothing about it.
    ["doan design-skill polish || /opt/doan/bin/doan design-skill polish", "(eval):1: command not found: doan\n# Polish"],
    // One bare lookup is not accounted for by a not-found line.
    ['doan skill; PATH="$HOME/bin:$PATH" doan design-skill polish', "(eval):1: command not found: doan\n# Polish"],
    // A guide quoting the message is not the shell reporting it.
    ["doan design-skill polish", "If the shell prints `command not found: doan`, say so."],
  ] as const) {
    const ctx = claude(command, output);
    assert.deepEqual(presetLookups(ctx).ids, ["polish"], command);
    assert.equal(noBody(ctx), false, command);
  }
  // No result at all: the call may have delivered the body before it was cut off.
  assert.deepEqual(presetLookups(fromEvents(use("t1", "doan design-skill polish"))).ids, ["polish"]);
});

test("without a CLI, the same command run again with another result counts", () => {
  const command = "doan design-skill polish";
  assert.deepEqual(presetLookups(fromEvents(use("t1", command), result("t1", "(eval):1: command not found: doan"), use("t2", command), result("t2", "# Polish"))).ids, ["polish"]);
});

test("without a CLI, a failed lookup in a heredoc command is judged by its result", () => {
  const command = "python3 - <<'PY'\nopen('notes.txt', 'w').write('x')\nPY\ndoan design-skill clarify";
  const failed = claude(command, "(eval):4: command not found: doan");
  assert.deepEqual(presetLookups(failed), { shellInvoked: true, shellIds: ["clarify"], ids: [], incomplete: false });
  assert.deepEqual(presetLookups(claude(command, "# Clarify")).ids, ["clarify"]);
});

// A Codex custom exec result belongs to the whole script, so it cannot say which inner call failed.
test("without a CLI, a lookup in a batched exec with a not-found output still counts", () => {
  const script = `const r = await tools.exec_command({ cmd: ${JSON.stringify("cat > /tmp/n <<'EOF'\nx\nEOF\ndoan design-skill clarify")} }); text(r.output);`;
  const ctx = fromEvents(
    { type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "c1", input: script } },
    { type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: "zsh:4: command not found: doan" } },
  );
  assert.deepEqual(ctx.calls.outputs?.map(o => o.scope), ["batch"]);
  assert.deepEqual(presetLookups(ctx).ids, ["clarify"]);
});

test("canvasParts keeps the first attribute and ignores <template> and <template/> content", () => {
  const html = `<!doctype html><html><head><style>.live{color:red}</style></head><body>
    <section data-doan-frame="first" data-doan-frame="second">
      <button data-doan-id="btn" data-doan-id="ignored">Live</button>
    </section>
    <template><section data-doan-frame="first"><button data-doan-id="btn">Templated</button></section></template>
    <template/><section data-doan-frame="first"><button data-doan-id="btn">After self-close</button></section>
  </body></html>`;
  const ctx = {
    read: () => html,
    seed: () => html,
    run: (cmd: string, args: string[]) => sh(cmd, args, import.meta.dirname, process.env),
  } as unknown as CheckContext;
  const parts = canvasParts(ctx, "canvas.html")!;
  assert.deepEqual(Object.keys(parts.frames), ["first"]);
  assert.equal(parts.frames.first?.text, "Live");
  assert.deepEqual(parts.elements, { btn: "Live" });
});
