// `node eval/control/run.ts --self-test`: a fake agent replays recorded or modeled turn fixtures through every scenario's
// checks, the outcome rule and the judge prompt (with a fixed fake judge). No app, no provider.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONTROL_LAYERS, buildControlJudgePrompt, parseJudgement } from "../lib/judge.ts";
import { cardTool, decideCard, type ProviderCard } from "./cards.ts";
import { commonChecks, type ThumbnailFile, type CheckResult, type ControlCheckCtx, type ControlTurnCtx, type ScenarioCheck } from "./checks.ts";
import { toControlJudgeInput } from "./judge-input.ts";
import { normalizeClaude, normalizeCodex, type NormalizedTurn, type Provider } from "./normalize.ts";
import { judgeStep } from "./judging.ts";
import { classifyOutcome, withJudge, type Classified, type ControlJudgeCell } from "./outcome.ts";
import { controlScenarioIds, loadControlScenario, type LoadedControlScenario } from "./scenario.ts";

export const SCENARIOS = join(import.meta.dirname, "scenarios");
export const FIXTURES = join(import.meta.dirname, "fixtures/scenarios");
// The seed root the modeled fixtures' cards and calls name.
const FIXTURE_ROOT = "/Users/user/code/doan-design/.scratch/control-eval/seed";

interface FixtureCard { provider: Provider; tool: string; summary?: string; expect: string }
interface FixtureTurn { tee: string; selectionBefore: string | null; selectionAfter: string | null; windowRaises: number; questions: number }
// `fails`: the checks a fail fixture is meant to trip, so it cannot fail for an incidental reason; `exact` also requires that
// no other check fails. `received`: a `received` scenario's started conversations, one tee file each.
interface Fixture { provider: Provider; kind: "pass" | "fail"; note: string; turns: FixtureTurn[]; endState?: { thumbnail: ThumbnailFile }; received?: { tee: string }[]; cards?: FixtureCard[]; fails?: string[]; exact?: boolean }

export interface SelfTestResult { lines: string[]; problems: string[]; scenarios: number }

async function scenarioChecks(scenario: LoadedControlScenario, ctx: ControlCheckCtx): Promise<CheckResult[]> {
  try {
    const check = (await import(join(scenario.dir, "checks.ts")) as { default: ScenarioCheck }).default;
    const result = check(ctx);
    return Array.isArray(result) ? result : [result];
  } catch (error) {
    return [{ id: "checks_error", pass: false, detail: (error as Error).stack ?? String(error) }];
  }
}

// Fixed judge answers, parsed as a real judge's would be: a pass, a fail, and output that is no judgement at all.
const fakeJudge = (verdict: "pass" | "partial" | "fail") => JSON.stringify({ verdict, reasons: [`fake judge: ${verdict}`], stalls: [], layer: "none" });
const FAKE_UNPARSEABLE = "I could not decide.";

async function replay(scenario: LoadedControlScenario, name: string, dir: string, lines: string[], problems: string[]): Promise<"pass" | "fail" | null> {
  const where = `${scenario.id} ${name}`;
  const fixture = JSON.parse(readFileSync(join(dir, "fixture.json"), "utf8")) as Fixture;
  // JSON is not checked against the type, so the kind is read as unknown.
  const kind: unknown = fixture.kind;
  if (kind !== "pass" && kind !== "fail") { problems.push(`${where}: kind must be pass or fail`); return null; }
  // A run may end after fewer turns than prompts and still be measured (the runner checks it); only a fail fixture shows that.
  const fewer = fixture.kind === "fail" && fixture.turns.length >= 1 && fixture.turns.length < scenario.prompts.length;
  if (fixture.turns.length !== scenario.prompts.length && !fewer) { problems.push(`${where}: ${fixture.turns.length} turn(s) for ${scenario.prompts.length} prompt(s)`); return null; }
  const turns: NormalizedTurn[] = fixture.turns.map(turn => {
    const text = readFileSync(join(dir, turn.tee), "utf8");
    return fixture.provider === "claude" ? normalizeClaude(text, { effort: "high" }) : normalizeCodex(text);
  });
  const turnCtx: ControlTurnCtx[] = fixture.turns.map((turn, i) => ({
    prompt: scenario.prompts[i]!.text, record: turns[i]!, selectionBefore: turn.selectionBefore, selectionAfter: turn.selectionAfter,
    selectionChangeRequested: scenario.prompts[i]!.selectionChange === true, windowRaises: turn.windowRaises, questions: turn.questions,
  }));
  if (fixture.received !== undefined && !scenario.received) { problems.push(`${where}: received turns for a scenario that is not received`); return null; }
  const normalize = (tee: string) => { const text = readFileSync(join(dir, tee), "utf8"); return fixture.provider === "claude" ? normalizeClaude(text, { effort: "high" }) : normalizeCodex(text); };
  const received = (fixture.received ?? []).map(turn => normalize(turn.tee));
  const ctx: ControlCheckCtx = { scenarioId: scenario.id, provider: fixture.provider, allowedTools: scenario.allowedTools, turns: turnCtx, ...(scenario.received ? { received } : {}), ...(fixture.endState ? { endState: fixture.endState } : {}) };
  const checks = [...commonChecks(ctx), ...await scenarioChecks(scenario, ctx)];
  const outcome = classifyOutcome({ signedOut: false, setupError: null, timedOut: false, turns, checks });
  const failed = checks.filter(check => !check.pass).map(check => `${check.id} (${check.detail})`);
  lines.push(`self-test: ${where} -> ${outcome.outcome}${failed.length ? ` [${failed.map(f => f.split(" ")[0]).join(", ")}]` : ""}`);
  // A broken checks.ts or a setup_error is the harness's failure, never the failure a fail fixture is meant to show.
  if (checks.some(check => check.id === "checks_error")) problems.push(`${where}: the harness failed: ${failed.join("; ")}`);
  else if (fixture.kind === "pass" && outcome.outcome !== "pass") problems.push(`${where}: expected pass, got ${outcome.outcome}: ${outcome.detail}`);
  else if (fixture.kind === "fail" && outcome.outcome !== "fail") problems.push(`${where}: expected fail, got ${outcome.outcome}${outcome.detail ? `: ${outcome.detail}` : ""}`);

  for (const id of fixture.fails ?? []) if (!checks.some(check => check.id === id && !check.pass)) problems.push(`${where}: expected check ${id} to fail`);
  if (fixture.exact === true) {
    const tripped = checks.filter(check => !check.pass).map(check => check.id);
    const named = fixture.fails ?? [];
    if (tripped.length !== named.length || tripped.some(id => !named.includes(id))) problems.push(`${where}: failed checks are ${tripped.join(", ") || "none"}, expected only ${named.join(", ") || "none"}`);
  }

  for (const card of fixture.cards ?? []) {
    const provider: ProviderCard = card.provider === "claude" ? { provider: "claude", tool: card.tool } : { provider: "codex", tool: card.tool, summary: card.summary ?? "" };
    const decision = decideCard(cardTool(provider), scenario, { summary: card.summary ?? "", root: FIXTURE_ROOT });
    const got = decision.kind === "deny" ? `deny:${decision.reason}` : decision.kind;
    lines.push(`self-test: ${where} card ${card.summary ?? card.tool} -> ${got}`);
    if (got !== card.expect) problems.push(`${where}: card ${card.summary ?? card.tool} expected ${card.expect}, got ${got}`);
  }

  // The judge path: the prompt is built from the same normalized turns and a fixed answer is parsed, as in /agent-eval's self-test.
  try {
    const prompt = buildControlJudgePrompt(toControlJudgeInput({ rubric: scenario.rubric, checks, prompts: scenario.prompts, turns, received }));
    const answer = turns.at(-1)?.finalAnswer;
    // The prompt carries the answer JSON-encoded, so a real answer's newline appears as \n.
    if (answer && !prompt.includes(JSON.stringify(answer.slice(0, 40)).slice(1, -1))) problems.push(`${where}: the judge prompt lacks the final answer`);
    if (parseJudgement(fakeJudge("pass"), CONTROL_LAYERS) === null) problems.push(`${where}: the fake judgement did not parse`);
  } catch (error) {
    problems.push(`${where}: the judge path failed: ${(error as Error).message}`);
  }
  judgePaths(where, outcome, lines, problems);
  return fixture.kind;
}

// The final result under each judge answer: a failed run is never judged and stays failed; a run that passed its checks
// takes the judge's verdict, and is judge_error when the judge gave nothing usable.
function judgePaths(where: string, automatic: Classified, lines: string[], problems: string[]): void {
  const step = judgeStep(automatic.outcome, true);
  const check = (label: string, cell: ControlJudgeCell, expected: Classified["outcome"]) => {
    const got = withJudge(automatic, cell).outcome;
    lines.push(`self-test: ${where} judge ${label} -> ${got}`);
    if (got !== expected) problems.push(`${where}: judge ${label} expected ${expected}, got ${got}`);
  };
  if (step !== true) { check(step, step, automatic.outcome); return; }
  check("pass", parseJudgement(fakeJudge("pass"), CONTROL_LAYERS), "pass");
  check("partial", parseJudgement(fakeJudge("partial"), CONTROL_LAYERS), "partial");
  check("fail", parseJudgement(fakeJudge("fail"), CONTROL_LAYERS), "fail");
  check("judge_error", parseJudgement(FAKE_UNPARSEABLE, CONTROL_LAYERS), "judge_error");
}

export async function runSelfTest(paths: { scenarios: string; fixtures: string } = { scenarios: SCENARIOS, fixtures: FIXTURES }): Promise<SelfTestResult> {
  const lines: string[] = [];
  const problems: string[] = [];
  const ids = controlScenarioIds(paths.scenarios);
  for (const id of ids) {
    let scenario: LoadedControlScenario;
    try { scenario = loadControlScenario(paths.scenarios, id); } catch (error) { problems.push((error as Error).message); continue; }
    const root = join(paths.fixtures, id);
    const names = existsSync(root) ? readdirSync(root).filter(name => statSync(join(root, name)).isDirectory()).sort() : [];
    const kinds = new Set<string>();
    for (const name of names) {
      try {
        const kind = await replay(scenario, name, join(root, name), lines, problems);
        if (kind) kinds.add(kind);
      } catch (error) {
        problems.push(`${id} ${name}: ${(error as Error).message}`);
      }
    }
    for (const kind of ["pass", "fail"]) if (!kinds.has(kind)) problems.push(`${id}: no ${kind} fixture`);
  }
  if (existsSync(paths.fixtures)) for (const name of readdirSync(paths.fixtures)) if (!ids.includes(name) && statSync(join(paths.fixtures, name)).isDirectory()) problems.push(`fixtures/${name} has no scenario`);
  return { lines, problems, scenarios: ids.length };
}

if (import.meta.main) {
  const result = await runSelfTest();
  for (const line of result.lines) console.log(line);
  for (const problem of result.problems) console.error(`self-test: ${problem}`);
  console.log(result.problems.length ? `self-test FAIL (${result.problems.length} problem(s))` : `self-test PASS (${result.scenarios} scenarios)`);
  process.exitCode = result.problems.length ? 1 : 0;
}
