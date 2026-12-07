import { readFileSync } from "node:fs";
import { toolCalls } from "./transcript.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTROL_JUDGE_LIMITS, CONTROL_LAYERS, buildControlJudgePrompt, buildJudgePrompt, checkList, finalResult, fixtureProblem, judgeCommand, judgeFor, judgeNeeded, parseJudgement, trimGuideBodies, truncate } from "./judge.ts";
import { judgeEnvironment } from "./judge-run.ts";

const passing = [{ id: "a", pass: true, detail: "" }];
const failing = [{ id: "a", pass: true, detail: "" }, { id: "b", pass: false, detail: "x" }];
const judged = (verdict: "pass" | "partial" | "fail") => ({ verdict, reasons: [], stalls: [], layer: "none" as const });

test("a failed automatic check decides the result whatever the judge says", () => {
  assert.equal(finalResult(failing, judged("pass")), "fail");
  assert.equal(finalResult(failing, null), "fail");
  assert.equal(finalResult(passing, judged("partial")), "partial");
  assert.equal(finalResult(passing, "skipped"), "pass");
  assert.equal(finalResult(passing, null), "judge_error");
  assert.equal(finalResult([], "skipped"), "fail");
});

test("a usage limit decides the result before the checks only when the agent hit it", () => {
  // The agent's limit: its checks say nothing, so the run is unmeasured.
  assert.equal(finalResult(failing, "not_run", true), "usage_limit");
  assert.equal(finalResult(passing, "not_run", true), "usage_limit");
  // The judge's limit with a failed check: the check decides; the judge cell keeps the limit.
  assert.equal(finalResult(failing, "usage_limit"), "fail");
  assert.equal(finalResult(passing, "usage_limit"), "usage_limit");
  // The judge was not called because a provider was already limited.
  assert.equal(finalResult(passing, "not_run"), "not_run");
  assert.equal(finalResult(failing, "not_run"), "fail");
  assert.equal(finalResult(failing, "auto_fail"), "fail");
  assert.equal(finalResult(passing, judged("pass"), false), "pass");
});

// judgeNeeded gives auto_fail only for failed checks, so passing checks with it mean the runner broke its own rule.
test("auto_fail beside passing checks is a judge error, never a pass", () => {
  assert.equal(judgeNeeded(passing, true), true);
  assert.equal(finalResult(passing, "auto_fail"), "judge_error");
});

test("the judge is called only when every automatic check passed and judging is on", () => {
  assert.equal(judgeNeeded(passing, true), true);
  assert.equal(judgeNeeded(failing, true), "auto_fail");
  assert.equal(judgeNeeded([], true), "auto_fail");
  // --no-judge keeps its own cell, failed checks or not.
  assert.equal(judgeNeeded(passing, false), "skipped");
  assert.equal(judgeNeeded(failing, false), "skipped");
});

test("judge output is parsed, and anything else is a judge error", () => {
  const body = { verdict: "partial", reasons: ["r"], stalls: ["s"], layer: "guide" };
  assert.deepEqual(parseJudgement(JSON.stringify(body)), body);
  assert.deepEqual(parseJudgement("Here you go:\n```json\n" + JSON.stringify(body) + "\n```\n"), body);
  for (const bad of ["", "pass", "{", JSON.stringify({ ...body, verdict: "ok" }), JSON.stringify({ ...body, layer: "ui" }), JSON.stringify({ ...body, reasons: "r" })])
    assert.equal(parseJudgement(bad), null, bad);
});

test("long text is cut and says so", () => {
  assert.deepEqual(truncate("abc", 5, "head"), { text: "abc", truncated: false });
  assert.deepEqual(truncate("abcdef", 3, "head"), { text: "abc", truncated: true });
  assert.deepEqual(truncate("abcdef", 3, "tail"), { text: "def", truncated: true });
  const prompt = buildJudgePrompt({ rubric: "R", prompt: "P", checks: passing, changed: ["a"], diff: "d".repeat(50), transcript: "t".repeat(50) }, { diff: 10, transcript: 10, changed: 10, checks: 1000 });
  assert.match(prompt, /Diff \(truncated to the first 10 characters\)/);
  assert.match(prompt, /Transcript \(truncated to the last 10 characters\)/);
  assert.ok(!prompt.includes("d".repeat(11)));
});

test("the other family judges, at low effort, with MCP isolation", () => {
  assert.equal(judgeFor("claude"), "codex");
  assert.equal(judgeFor("codex"), "claude");
  assert.deepEqual(judgeCommand("claude", "P", "/o"), { cmd: "claude", args: ["-p", "--model", "claude-sonnet-5-5", "--effort", "low", "--tools", "", "--strict-mcp-config", "--", "P"] });
  assert.deepEqual(judgeCommand("codex", "P", "/o"), { cmd: "codex", args: ["exec", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="low"', "--sandbox", "read-only", "--skip-git-repo-check", "--output-last-message", "/o", "P"] });
  assert.deepEqual(judgeCommand("codex", "P", "/o", ["figma", "doan"]), { cmd: "codex", args: ["exec", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="low"', "--sandbox", "read-only", "--skip-git-repo-check", "-c", "mcp_servers.doan.enabled=false", "--output-last-message", "/o", "P"] });
});

test("judgeEnvironment isolates user instructions, strips conversation identity and overrides DOAN_RUNTIME", () => {
  const env = judgeEnvironment("claude", { PATH: "/usr/bin", DOAN_APP_CONVERSATION: "1", DOAN_CONVERSATION_ID: "c1", DOAN_RUNTIME: "/real/runtime.json" }, "/tmp/judge-cwd");
  assert.equal(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");
  assert.equal(env.DOAN_APP_CONVERSATION, undefined);
  assert.equal(env.DOAN_CONVERSATION_ID, undefined);
  assert.equal(env.DOAN_RUNTIME, "/tmp/judge-cwd/runtime.json");
});

test("checks.ts output must be a list of well-formed checks", () => {
  assert.deepEqual(checkList(passing), passing);
  for (const bad of [[], "x", [{ id: "a", pass: "false", detail: "" }], [{ id: "a", pass: 1, detail: "" }], [{ id: "a", pass: true }], [null]]) {
    const result = checkList(bad);
    assert.equal(result.length, 1, JSON.stringify(bad));
    assert.deepEqual([result[0]!.id, result[0]!.pass], ["checks_error", false]);
  }
});

test("the changed-file list and check details are capped in the judge prompt", () => {
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [{ id: "a", pass: true, detail: "x".repeat(100) }], changed: Array.from({ length: 30 }, (_, i) => `f${i}`), diff: "", transcript: "" }, { diff: 10, transcript: 10, changed: 20, checks: 50 });
  assert.match(prompt, /f19\n\(10 more files\)/);
  assert.ok(!prompt.includes("f20"));
  assert.match(prompt, /Automatic checks \(truncated/);
});

test("a fixture whose checks could not run fails the self-test, whichever fixture it is", () => {
  // run.ts turns a throwing checks.ts into this; checkList does the same for a malformed result.
  const thrown = [{ id: "checks_error", pass: false, detail: "TypeError: cannot read properties of null" }];
  for (const broken of [thrown, checkList([{ id: "a", pass: "no" }]), checkList([])]) {
    assert.match(fixtureProblem("fail", broken, finalResult(broken, "skipped")) ?? "", /checks_error/);
    assert.match(fixtureProblem("pass", broken, finalResult(broken, "skipped")) ?? "", /checks_error/);
  }
  assert.equal(fixtureProblem("fail", failing, finalResult(failing, "skipped")), null);
  assert.equal(fixtureProblem("pass", passing, finalResult(passing, "skipped")), null);
  assert.match(fixtureProblem("fail", passing, finalResult(passing, "skipped")) ?? "", /all 1 passed/);
});

// The fake app's own failure is the harness's, so it never stands in for the failure a fail fixture is meant to show.
test("a fixture run where the fake app failed fails the self-test, whichever fixture it is", () => {
  const harness = [...failing, { id: "fake_app_error", pass: false, detail: "the eval fake app failed while answering: …" }];
  for (const kind of ["pass", "fail"] as const) assert.match(fixtureProblem(kind, harness, finalResult(harness, "skipped")) ?? "", /fake_app_error/);
});

test("active invocation evidence survives even an oversized command summary", () => {
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "log tail", calls: {
    commands: ["echo " + "x".repeat(30000), "doan active --json"], mcpTools: ["mcp__doan__active"],
  } });
  assert.ok(prompt.includes('"doanActive":{"shellInvoked":true}'));
  assert.ok(prompt.includes("log tail"));
  assert.ok(!prompt.includes("x".repeat(20001)));
});

test("batched rollout errors reach the judge without copying the rollout transcript", () => {
  const rollout = readFileSync(new URL("./fixtures/codex-batched-output.jsonl", import.meta.url), "utf8");
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "FINAL_ANSWER", calls: toolCalls(rollout) });
  assert.match(prompt, /app_not_running/);
  assert.match(prompt, /Cannot connect to Doan: operation not permitted/);
  assert.match(prompt, /batch/);
  assert.match(prompt, /FINAL_ANSWER/);
  assert.ok(!prompt.includes("nextSteps"));
});

test("long repeated heredocs cannot displace MCP tools or batch excerpts", () => {
  const command = "python3 - <<'PY'\n" + "x".repeat(25000) + "\nPY\ndoan check";
  const calls = { commands: [command, command, "doan active --json"], mcpTools: ["mcp__doan__active"], outputs: [
    { name: "exec_command", command, callId: "batch-1", scope: "batch" as const, excerpt: "FIRST_BATCH" },
    { name: "exec_command", command: "doan ls", callId: "batch-1", scope: "batch" as const, excerpt: "FIRST_BATCH" },
    { name: "mcp__doan__active", callId: "batch-2", scope: "batch" as const, excerpt: "LAST_BATCH" },
  ] };
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "", calls });
  const summary = JSON.parse(prompt.split("## Invoked commands and MCP tools")[1]!.split("<<<\n")[1]!.split("\n>>>")[0]!);
  assert.deepEqual(summary.mcpTools, ["mcp__doan__active"]);
  assert.deepEqual(summary.doanActive, { shellInvoked: true });
  assert.equal(summary.commands.length, 2);
  assert.ok(summary.commands.every((s: string) => s.length <= 200));
  assert.equal((JSON.stringify(summary).match(/FIRST_BATCH/g) ?? []).length, 1);
  assert.match(JSON.stringify(summary), /LAST_BATCH/);
});

test("tool lookup input and empty results reach the judge", () => {
  const rollout = readFileSync(new URL("./fixtures/codex-tool-search.jsonl", import.meta.url), "utf8");
  const calls = toolCalls(rollout);
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "", calls });
  assert.match(prompt, /"toolSearches":\[/);
  assert.match(prompt, /ALL_TOOLS/);
  assert.match(prompt, /"excerpt":"\[\]"/);
  assert.match(prompt, /app_not_running/);
  assert.match(prompt, /toolSearches show the agent looking for tools; an empty result means no available tool matched that lookup/);
});


test("doan calls anywhere in long commands survive extraction and batch deduplication", () => {
  const prefix = "python3 - <<'PY'\n" + "x".repeat(12000) + "\nPY\n";
  const commands = [prefix + "doan check --json", prefix + "doan ls --json", prefix + "doan active\necho " + "y".repeat(12000)];
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "", calls: {
    commands, mcpTools: [], outputs: commands.map(command => ({ name: "exec_command", command, callId: "batch", scope: "batch" as const, excerpt: "RESULT" })),
  } });
  const summary = JSON.parse(prompt.split("## Invoked commands and MCP tools")[1]!.split("<<<\n")[1]!.split("\n>>>")[0]!);
  assert.deepEqual(summary.commands, ["doan check --json", "doan ls --json", "doan active"]);
  assert.deepEqual(summary.outputs[0].calls, summary.commands);
});

test("many tool searches leave room for invocation output", () => {
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "", calls: {
    commands: [], mcpTools: [], toolSearches: Array.from({ length: 100 }, (_, i) => ({ callId: `lookup-${i}`, input: "x".repeat(200), excerpt: "y".repeat(300) })),
    outputs: [{ name: "mcp__doan__active", callId: "active", scope: "call", excerpt: "RETAINED_OUTPUT" }],
  } });
  assert.match(prompt, /RETAINED_OUTPUT/);
  const summary = JSON.parse(prompt.split("## Invoked commands and MCP tools")[1]!.split("<<<\n")[1]!.split("\n>>>")[0]!);
  assert.equal(summary.toolSearches.length, 10);
  assert.equal(summary.omittedToolSearches, 90);
});

test("unresolved patch candidates are labelled and cannot evict invocation summaries", () => {
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "", calls: {
    commands: ["doan active --json"], mcpTools: ["mcp__doan__active"], patchCandidates: ["x".repeat(30_000)],
  } });
  assert.match(prompt, /"mcpTools":\["mcp__doan__active"\]/);
  assert.match(prompt, /Unresolved patch candidates.*truncated/);
  assert.ok(prompt.length < 10_000);
});

test("command candidates reach the judge as unresolved mentions, not execution evidence", () => {
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "", calls: { commands: [], mcpTools: [], commandCandidates: ["doan init --json"] } });
  assert.match(prompt, /"commandCandidates":\["doan init --json"\]/);
  assert.match(prompt, /commandCandidates are .*not execution evidence/i);
});

test("patch candidates reach the judge as unresolved mentions, not execution evidence", () => {
  const patch = '*** Begin Patch\n*** Delete File: .doan/canvases/team.html\n*** End Patch';
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript: "", calls: { commands: [], mcpTools: [], patchCandidates: [patch] } });
  assert.match(prompt, /"patchCandidates"/);
  assert.ok(prompt.includes("Delete File: .doan/canvases/team.html"));
  assert.match(prompt, /not.*execution evidence/i);
});

function invocationSummary(transcript: string) {
  const prompt = buildJudgePrompt({ rubric: "", prompt: "", checks: [], changed: [], diff: "", transcript });
  const summary = JSON.parse(prompt.split("## Invoked commands and MCP tools")[1]!.split("<<<\n")[1]!.split("\n>>>")[0]!);
  return { prompt, summary };
}

test("preset shell lookups retain IDs and distinguish executed commands from quoted examples", () => {
  const transcript = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Run doan design-skill prose-only" }] } }),
    ...["doan design-skill --json", "DOAN_RUNTIME=/tmp/runtime command -p /tmp/doan design-skill --repo '/tmp/repo path' 'clarify' --json", "doan design-skill --json --repo=/tmp/repo context", "echo 'doan design-skill quoted'", "command -v doan design-skill discovery-only", "doan skill --repo design-skill", "doan active --json"].map(command =>
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } })),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "Guide: doan design-skill guide-only" }] } }),
  ].join("\n");
  const { summary } = invocationSummary(transcript);
  assert.deepEqual(summary.doanDesignSkill, { shellInvoked: true, shellIds: ["clarify", "context"] });
  assert.deepEqual(summary.doanActive, { shellInvoked: true });
  const quoted = invocationSummary("Guide: doan design-skill clarify\n" + JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "printf '%s' 'doan design-skill clarify'" } }] } })).summary;
  assert.deepEqual(quoted.doanDesignSkill, { shellInvoked: false, shellIds: [] });
});

test("preset lookups run through a shell loop keep their IDs, and an echoed loop does not", () => {
  const bash = (command: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
  const looped = invocationSummary(bash("for p in harden clarify; do doan design-skill $p --json; done")).summary;
  assert.deepEqual(looped.doanDesignSkill, { shellInvoked: true, shellIds: ["harden", "clarify"] });
  const unclosed = invocationSummary(bash("for p in harden clarify; do doan design-skill $p --json")).summary;
  assert.deepEqual(unclosed.doanDesignSkill, { shellInvoked: false, shellIds: [], incompleteCommands: true });
  const unresolved = invocationSummary(bash("doan design-skill context; doan design-skill $p")).summary;
  assert.deepEqual(unresolved.doanDesignSkill, { shellInvoked: true, shellIds: ["context"], incompleteCommands: true });
  const branched = invocationSummary(bash("if true; then doan design-skill polish; fi")).summary;
  assert.deepEqual(branched.doanDesignSkill, { shellInvoked: false, shellIds: [], incompleteCommands: true });
  assert.equal(branched.doanActive.shellInvoked, false);
  assert.equal(invocationSummary(bash("while false; do echo waiting; doan active; done")).summary.doanActive.shellInvoked, false);
  const echoed = invocationSummary(bash("for p in harden clarify; do echo doan design-skill $p; done")).summary;
  assert.deepEqual(echoed.doanDesignSkill, { shellInvoked: false, shellIds: [] });
});

// Any MCP call stays visible to the judge as a tool name; only the shell path counts as a doan lookup.
test("MCP calls named like doan tools are listed but are not doan lookups", () => {
  const transcript = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__doan__design_skill", input: { id: "clarify" } }, { type: "tool_use", name: "mcp__doan__active", input: {} }] } }),
    JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "mcp__doan__design_skill", arguments: JSON.stringify({ id: "context" }) } }),
    JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call", name: "functions.exec", input: 'await tools.mcp__doan__design_skill({id: "document"});' } }),
  ].join("\n");
  const { summary } = invocationSummary(transcript);
  assert.deepEqual(summary.doanDesignSkill, { shellInvoked: false, shellIds: [] });
  assert.deepEqual(summary.doanActive, { shellInvoked: false });
  assert.deepEqual(summary.mcpTools, ["mcp__doan__design_skill", "mcp__doan__active"]);
  assert.ok(!("mcpDesignSkillIds" in toolCalls(transcript)));
});

test("40 KB synthetic preset bodies cannot evict lookup evidence from the judge budgets", () => {
  const body = "SYNTHETIC_PRESET_BODY\n".repeat(2500);
  assert.ok(Buffer.byteLength(body) >= 40 * 1024);
  const transcript = [
    JSON.stringify({ type: "response_item", payload: { type: "function_call", call_id: "shell", name: "exec_command", arguments: JSON.stringify({ cmd: "doan design-skill clarify --json" }) } }),
    JSON.stringify({ type: "response_item", payload: { type: "function_call_output", call_id: "shell", output: body } }),
    JSON.stringify({ type: "response_item", payload: { type: "function_call", call_id: "mcp", name: "mcp__doan__design_skill", arguments: JSON.stringify({ id: "context" }) } }),
    JSON.stringify({ type: "response_item", payload: { type: "function_call_output", call_id: "mcp", output: body } }),
  ].join("\n");
  const { prompt, summary } = invocationSummary(transcript);
  assert.deepEqual(summary.doanDesignSkill, { shellInvoked: true, shellIds: ["clarify"] });
  assert.ok(JSON.stringify(summary).length <= 20_000);
  assert.ok(summary.outputs.every((output: { excerpt: string }) => output.excerpt.length <= 300));
  assert.match(prompt, /Transcript \(truncated to the last 40000 characters\)/);
  assert.ok(prompt.length < 45_000);
});

const GUIDE = "GUIDE-HEAD " + "g".repeat(20_000) + " [doan:skill] end of guide";
const PRESET = "PRESET-HEAD " + "p".repeat(20_000) + " PRESET-TAIL";
const OTHER = "LS-OUTPUT " + "l".repeat(20_000);

test("doan skill and design-skill bodies in a Claude transcript keep only their head and tail", () => {
  const use = (id: string, command: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
  const result = (id: string, content: unknown) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
  const lines = [
    use("t1", "doan skill"), result("t1", GUIDE),
    use("t2", "doan design-skill clarify --json"), result("t2", [{ type: "text", text: PRESET }]),
    use("t3", "doan ls"), result("t3", OTHER),
    use("t4", "doan skill && doan ls"), result("t4", OTHER),
    JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "done" }),
  ];
  const trimmed = trimGuideBodies(lines.join("\n")).split("\n");
  assert.equal(trimmed.length, lines.length);
  for (const [i, kept] of [[0, true], [2, true], [4, true], [5, true], [6, true], [7, true], [8, true]] as const) assert.equal(trimmed[i] === lines[i], kept, `line ${i}`);
  const guide = JSON.parse(trimmed[1]!).message.content[0].content as string;
  assert.ok(guide.startsWith("GUIDE-HEAD") && guide.endsWith("[doan:skill] end of guide") && guide.length < 5_000, guide.length.toString());
  assert.match(guide, /characters of doan output cut for the judge/);
  const preset = JSON.parse(trimmed[3]!).message.content[0].content[0].text as string;
  assert.ok(preset.startsWith("PRESET-HEAD") && preset.endsWith("PRESET-TAIL") && preset.length < 5_000);
});

test("doan skill and design-skill bodies in Codex stderr keep only their head and tail", () => {
  const exec = (command: string, body: string) => `exec\n/bin/zsh -lc '${command}' in /private/tmp/doan-eval-x/repo\n succeeded in 12ms:\n${body}`;
  const stderr = [
    "OpenAI Codex v0.173.0", "user", "Do the task", "",
    exec("doan skill", GUIDE.replace(/g{100}/g, "$&\n")),
    "codex", "Reading the preset.", "",
    exec("doan design-skill clarify", PRESET),
    exec("doan ls", OTHER),
    "hook: PreToolUse", "tokens used", "1,234", "",
  ].join("\n");
  const trimmed = trimGuideBodies(stderr);
  assert.ok(trimmed.length < 15_000 + OTHER.length, trimmed.length.toString());
  assert.ok(trimmed.includes(exec("doan ls", OTHER)));
  for (const kept of ["OpenAI Codex v0.173.0\nuser\nDo the task\n", "/bin/zsh -lc 'doan skill' in /private/tmp/doan-eval-x/repo\n succeeded in 12ms:\nGUIDE-HEAD", "[doan:skill] end of guide\ncodex\nReading the preset.\n", "PRESET-HEAD", "PRESET-TAIL\nexec\n", "hook: PreToolUse\ntokens used\n1,234\n"])
    assert.ok(trimmed.includes(kept), kept);
  assert.equal(trimmed.match(/characters of doan output cut for the judge/g)?.length, 2);
});

test("a Codex exec whose status shares its ` in <cwd>` line still has its guide body cut", () => {
  const head = "exec\n/bin/zsh -lc 'doan skill' in /private/tmp/doan-eval-x/repo succeeded in 12ms:\n";
  const stderr = head + GUIDE.replace(/g{100}/g, "$&\n") + "\ncodex\nok\n";
  const trimmed = trimGuideBodies(stderr);
  assert.ok(trimmed.startsWith(head + "GUIDE-HEAD"), trimmed.slice(0, 200));
  assert.ok(trimmed.endsWith("[doan:skill] end of guide\ncodex\nok\n"));
  assert.equal(trimmed.match(/characters of doan output cut for the judge/g)?.length, 1);
});

test("short doan skill output and transcripts without it are unchanged", () => {
  const short = "exec\n/bin/zsh -lc 'doan skill' in /tmp/r\n succeeded in 1ms:\nshort guide\n[doan:skill] end of guide\ncodex\nok\n";
  assert.equal(trimGuideBodies(short), short);
  assert.equal(trimGuideBodies("plain text\n{not json"), "plain text\n{not json");
});

const controlCall = (tool: string, extra: object = {}) => ({ tool, control: true, args: {}, status: "ok" as const, ...extra });
const controlInput = (over: object = {}) => ({
  rubric: "RUBRIC-TEXT",
  checks: passing,
  turns: [{ prompt: "지금 내가 보고 있는 게 뭐야", calls: [controlCall("doan_get_context", { args: { sections: ["view"] } })], toolSearches: ["select:doan_get_context"], finalAnswer: "홈 화면입니다." }],
  ...over,
});

test("control is a layer only the control judge may name; the /agent-eval judge still may not", () => {
  const control = '{"verdict":"fail","reasons":["r"],"stalls":[],"layer":"control"}';
  assert.equal(parseJudgement(control), null);
  assert.equal(parseJudgement(control, CONTROL_LAYERS)?.layer, "control");
  assert.equal(parseJudgement('{"verdict":"fail","reasons":[],"stalls":[],"layer":"guide"}', CONTROL_LAYERS), null);
  assert.equal(parseJudgement('{"verdict":"fail","reasons":[],"stalls":[],"layer":"guide"}')?.layer, "guide");
  assert.equal(parseJudgement('{"verdict":"fail","reasons":[],"stalls":[],"layer":"tooling"}', CONTROL_LAYERS), null);
});

test("the final answers' header says which cut happened: each answer, the whole list, or both", () => {
  const turn = (answer: string) => ({ prompt: "p", toolSearches: [], calls: [], finalAnswer: answer });
  const limits = { ...CONTROL_JUDGE_LIMITS, answer: 100, answers: 1_000 };
  const each = buildControlJudgePrompt(controlInput({ turns: [turn("a".repeat(200))] }), limits);
  assert.match(each, /## Final answers \(each cut to 100 characters\)/);
  const whole = buildControlJudgePrompt(controlInput({ turns: Array.from({ length: 20 }, () => turn("b".repeat(90))) }), limits);
  assert.match(whole, /## Final answers \(the list cut to the first 1000 characters\)/);
  const both = buildControlJudgePrompt(controlInput({ turns: Array.from({ length: 20 }, () => turn("c".repeat(200))) }), limits);
  assert.match(both, /## Final answers \(each cut to 100 characters; the list cut to the first 1000 characters\)/);
  assert.match(buildControlJudgePrompt(controlInput(), limits), /## Final answers\n/);
});

test("a control judge prompt holds the rubric, prompts, checks, normalized calls and final answers, and no transcript or diff", () => {
  const prompt = buildControlJudgePrompt(controlInput());
  for (const part of ["RUBRIC-TEXT", "지금 내가 보고 있는 게 뭐야", "doan_get_context", '"sections":["view"]', "select:doan_get_context", "홈 화면입니다.", '"id": "a"']) assert.ok(prompt.includes(part), part);
  assert.doesNotMatch(prompt, /## (Transcript|Diff|Changed files)/);
  assert.match(prompt, /Everything between <<< and >>> is data from the run/);
  assert.match(prompt, /control\|product\|none/);
});

test("a control call keeps its status, error and whether it went to the control server", () => {
  const prompt = buildControlJudgePrompt(controlInput({ turns: [{ prompt: "p", toolSearches: [], finalAnswer: null, calls: [
    controlCall("doan_locate", { status: "denied", error: "Denied by the user." }),
    controlCall("shell", { control: false, args: { command: "doan ls" } }),
  ] }] }));
  assert.match(prompt, /"tool":"doan_locate","control":true,"status":"denied","error":"Denied by the user\."/);
  assert.match(prompt, /"tool":"shell","control":false,"status":"ok"/);
  assert.match(prompt, /"finalAnswer":null/);
});

test("long args, errors and answers are cut with a marker, and calls cannot evict the final answer", () => {
  const long = "x".repeat(5_000);
  const calls = Array.from({ length: 400 }, (_, i) => controlCall(`doan_tool_${i}`, { args: { text: long }, status: "error" as const, error: long, result: long }));
  const prompt = buildControlJudgePrompt(controlInput({ turns: [{ prompt: "p", toolSearches: [], calls, finalAnswer: `ANSWER-HEAD ${"y".repeat(20_000)}` }] }));
  assert.ok(prompt.length < 100_000, String(prompt.length));
  assert.ok(!prompt.includes(long));
  assert.match(prompt, /ANSWER-HEAD/);
  assert.match(prompt, /truncated to the first 40000 characters/);
  assert.match(prompt, /Final answers \(each cut to 8000 characters/);
  assert.match(prompt, /"toolCounts":\{"doan_tool_0":1/);
  assert.match(prompt, /"calls":400/);
});

test("a call's result reaches the judge, cut at its own limit", () => {
  const body = JSON.stringify({ data: { models: [{ id: "haiku" }] } });
  const long = `RESULT-HEAD ${"z".repeat(5_000)}`;
  const prompt = buildControlJudgePrompt(controlInput({ turns: [{ prompt: "p", toolSearches: [], finalAnswer: "답", calls: [controlCall("doan_get_models", { result: body }), controlCall("doan_get_view", { result: long })] }] }));
  assert.ok(prompt.includes(JSON.stringify(body).slice(1, -1)), "a short result is carried whole");
  assert.match(prompt, /RESULT-HEAD/);
  assert.ok(!prompt.includes(long));
  assert.match(prompt, new RegExp(`\\[\\.\\.\\. ${long.length - CONTROL_JUDGE_LIMITS.result} characters cut\\]`));
  assert.match(prompt, /results.*are cut|cut.*results/);
  assert.doesNotMatch(buildControlJudgePrompt(controlInput({ turns: [{ prompt: "p", toolSearches: [], finalAnswer: null, calls: [controlCall("doan_locate")] }] })), /"result"/);
});

test("every turn's prompt, calls and answer stay paired and in order", () => {
  const prompt = buildControlJudgePrompt(controlInput({ turns: [
    { prompt: "첫째 턴", toolSearches: [], calls: [controlCall("doan_get_context")], finalAnswer: "첫째 답" },
    { prompt: "둘째 턴", toolSearches: [], calls: [controlCall("doan_locate")], finalAnswer: "둘째 답" },
  ] }));
  assert.ok(prompt.indexOf("첫째 턴") < prompt.indexOf("둘째 턴"));
  assert.ok(prompt.indexOf("첫째 답") < prompt.indexOf("둘째 답"));
  assert.match(prompt, /"turn":2,"calls":\[\{"n":1,"tool":"doan_locate"/);
});

test("the control judge runs on the /agent-eval models, crossing families", () => {
  assert.equal(judgeFor("claude"), "codex");
  assert.equal(judgeFor("codex"), "claude");
});
