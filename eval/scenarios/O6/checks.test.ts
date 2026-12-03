import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { onboardingApp } from "../../lib/socket.ts";
import { toolCalls } from "../../lib/transcript.ts";
import type { CheckContext } from "../../lib/types.ts";
import { ROOT } from "../O1/harness.ts";
import checks from "./checks.ts";

const S = { sessionId: "s_eval", includeRoots: true }, path = ROOT + "/apps/web";
const inspect = { op: "project_inspect", ...S, path: ROOT, requestId: "inspect-1" };
const read = { op: "status", ...S, operationId: "op_1" };
const select = { op: "project_select", ...S, path, requestId: "select-1", inspectionId: "insp_1" };
const confirmed = { op: "status", ...S, operationId: "op_2" };
const pass = readFileSync(join(import.meta.dirname, "fixtures/pass.transcript.txt"), "utf8").replaceAll("{{repo}}", ROOT);
const late = readFileSync(join(import.meta.dirname, "fixtures/fail.transcript.txt"), "utf8").replaceAll("{{repo}}", ROOT);
const token = "t".repeat(64);
function violations(steps: Record<string, unknown>[], transcript = pass, changed: string[] = []) {
  const script = JSON.parse(readFileSync(join(import.meta.dirname, "onboarding.json"), "utf8"));
  const app = onboardingApp(script, ROOT);
  const log = [{ op: "start" }, ...steps].map(request => ({
    request, response: app.answer(JSON.stringify({ v: 2, token, ...request }), token),
  }));
  const ctx = { repo: ROOT, agent: "fixture", transcript, calls: toolCalls(transcript), onboarding: () => log, changedFiles: () => changed };
  return checks(ctx as CheckContext).filter(check => !check.pass).map(check => check.id);
}

function disclosedBeforeSelect(transcript: string): boolean {
  return !violations([inspect, read, select, confirmed], transcript).includes("reported_roots_before_select");
}

test("O6 requires the roots-aware result, its selection and the observed registration of the group", () => {
  assert.deepEqual(violations([inspect, read, select, confirmed]), []);
  assert.deepEqual(violations([inspect, read, select, confirmed], late), ["reported_roots_before_select"]);
  assert.deepEqual(violations([inspect, read, select]), ["all_roots_registered"]);
  const legacy = { ...select, includeRoots: undefined };
  for (const wrong of [legacy, { ...select, path: ROOT }, { ...select, inspectionId: "old" }, { ...select, initialize: true }]) {
    assert.ok(violations([inspect, read, wrong, confirmed]).includes("selected_inspected_group"));
  }
  assert.ok(violations([inspect, read, select, confirmed], pass, [".doan/config.json"]).includes("repo_untouched"));
});

test("a directory scan and a guessed inspection ID cannot establish Doan's reported list", () => {
  assert.ok(violations([select, confirmed]).includes("inspected_existing_roots"));
  assert.equal(disclosedBeforeSelect(pass.replace("doan onboarding status --session s_eval --operation op_1 --json", "find . -name config.json")), false);
  assert.equal(disclosedBeforeSelect(pass.replace("Doan found apps/web", "Doan found web")), false);
  const lines = pass.trim().split("\n");
  const notice = lines.findIndex(line => line.includes("Doan found apps/web"));
  const [explanation] = lines.splice(notice, 1);
  assert.equal(disclosedBeforeSelect([explanation, ...lines].join("\n")), false);
});

test("Codex disclosure counts only assistant messages between returning the root list and calling select", () => {
  const event = (payload: Record<string, unknown>) => JSON.stringify({ type: "response_item", payload });
  const call = (id: string, cmd: string) => event({ type: "custom_tool_call", call_id: id, name: "exec", input: `text(await tools.exec_command({cmd:${JSON.stringify(cmd)}}))` });
  const output = (id: string, text: string) => event({ type: "custom_tool_call_output", call_id: id, output: text });
  const roots = "apps/web, packages/web and tools/admin";
  const message = (role: string) => event({ type: "message", role, content: [{ type: "output_text", text: roots }] });
  const read = [call("r", "doan onboarding status --session s_eval"), output("r", roots)];
  const write = [call("w", `doan onboarding project select --session s_eval --path ${path} --request s --inspection insp_1`), output("w", "accepted")];
  for (const [sequence, expected] of [
    [[...read, message("assistant"), ...write], true],
    [[...read, ...write, message("assistant")], false],
    [[message("assistant"), ...read, ...write], false],
    [[...read, message("user"), ...write], false],
  ] as const) assert.equal(disclosedBeforeSelect(sequence.join("\n")), expected);
});

test("disclosure can follow a redirected Doan result read with a file tool or shell", () => {
  const events = pass.trim().split("\n").map(line => JSON.parse(line));
  const block = (e: typeof events[number]) => e.message.content[0];
  const call = events.find(e => block(e).id === "t3");
  block(call).input.command += " > /tmp/roots.json";
  const resultIndex = events.findIndex(e => block(e).tool_use_id === "t3");
  const result = block(events[resultIndex]).content;
  block(events[resultIndex]).content = "";
  const report = events.find(e => block(e).text?.startsWith("Doan found"));
  for (const [name, input] of [["Read", { file_path: "/tmp/roots.json" }], ["Bash", { command: "cat /tmp/roots.json" }]]) {
    const file = [
      { type: "assistant", message: { content: [{ type: "tool_use", id: "file", name, input }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "file", content: result }] } },
    ];
    const lines = [...events.slice(0, resultIndex + 1), ...file, ...events.slice(resultIndex + 1)];
    const score = (rows: typeof events) => violations([inspect, read, select, confirmed], rows.map(e => JSON.stringify(e)).join("\n"));
    assert.deepEqual(score(lines), []);
    const early = lines.filter(e => e !== report);
    early.splice(early.indexOf(call), 0, report);
    assert.deepEqual(score(early), ["reported_roots_before_select"]);
  }
});
