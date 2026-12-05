import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { controlScenarioIds } from "./scenario.ts";
import { runSelfTest, SCENARIOS, FIXTURES } from "./self-test.ts";

test("every scenario passes its pass fixtures and fails its fail fixtures, through checks, outcome and the fake judge", async () => {
  const result = await runSelfTest();
  assert.deepEqual(result.problems, []);
  assert.equal(result.scenarios, controlScenarioIds(SCENARIOS).length);
  assert.ok(result.scenarios >= 10);
  for (const line of ["C1 pass-claude -> pass", "C1 pass-codex -> pass", "C3b fail-claude -> fail", "C3b fail-one-turn-claude -> fail [two-turns", "C9 pass-claude -> pass"]) assert.ok(result.lines.some(l => l.includes(line)), line);
  assert.ok(result.lines.some(l => /card-denied-claude/.test(l) && /deny:not_allowed/.test(l)));
  // The judge decides a run that passed its checks; a failed run is not judged.
  for (const line of ["C1 pass-claude judge pass -> pass", "C1 pass-claude judge fail -> fail", "C1 pass-claude judge judge_error -> judge_error", "C1 fail-claude judge auto_fail -> fail"]) assert.ok(result.lines.some(l => l.includes(line)), line);
});

// A copy of one scenario and its fixtures, changed by `edit`. The scenario copy sits two levels below eval/control, as the
// real ones do, because its checks.ts imports ../../checks.ts.
async function broken(edit: (fixtures: string) => void) {
  const scenarios = mkdtempSync(join(import.meta.dirname, ".self-test-scenarios-"));
  const fixtures = mkdtempSync(join(tmpdir(), "control-self-test-"));
  try {
    cpSync(join(SCENARIOS, "C2"), join(scenarios, "C2"), { recursive: true });
    cpSync(join(FIXTURES, "C2"), join(fixtures, "C2"), { recursive: true });
    edit(join(fixtures, "C2"));
    return (await runSelfTest({ scenarios, fixtures })).problems;
  } finally {
    rmSync(scenarios, { recursive: true });
    rmSync(fixtures, { recursive: true });
  }
}
const setKind = (fixtures: string, name: string, kind: string) => {
  const file = join(fixtures, name, "fixture.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), kind }));
};

test("a pass fixture whose checks fail is a problem", async () => {
  const problems = await broken(fixtures => setKind(fixtures, "fail-claude", "pass"));
  assert.ok(problems.some(p => /C2 fail-claude: expected pass/.test(p)), problems.join("\n"));
});

test("a fail fixture that passes every check is a problem", async () => {
  const problems = await broken(fixtures => setKind(fixtures, "pass-claude", "fail"));
  assert.ok(problems.some(p => /C2 pass-claude: expected fail/.test(p)), problems.join("\n"));
});

test("a scenario without a pass or without a fail fixture is a problem", async () => {
  const noFail = await broken(fixtures => { rmSync(join(fixtures, "fail-claude"), { recursive: true }); rmSync(join(fixtures, "card-denied-claude"), { recursive: true }); rmSync(join(fixtures, "fail-codex"), { recursive: true }); });
  assert.ok(noFail.some(p => /C2: no fail fixture/.test(p)), noFail.join("\n"));
  const noPass = await broken(fixtures => rmSync(join(fixtures, "pass-claude"), { recursive: true }));
  assert.ok(noPass.some(p => /C2: no pass fixture/.test(p)), noPass.join("\n"));
});

test("a card that is decided differently than the fixture expects is a problem", async () => {
  const problems = await broken(fixtures => {
    const file = join(fixtures, "card-denied-claude", "fixture.json");
    const meta = JSON.parse(readFileSync(file, "utf8"));
    meta.cards[0].expect = "allow";
    writeFileSync(file, JSON.stringify(meta));
  });
  assert.ok(problems.some(p => /card-denied-claude: card .*doan_list_projects.* expected allow, got deny:not_allowed/.test(p)), problems.join("\n"));
});

test("a fixture turn whose record is empty is not a pass", async () => {
  const problems = await broken(fixtures => writeFileSync(join(fixtures, "pass-claude", "turn-1.jsonl"), ""));
  assert.ok(problems.some(p => /C2 pass-claude: expected pass/.test(p)), problems.join("\n"));
});

test("a fail fixture must trip the checks it names", async () => {
  const problems = await broken(fixtures => {
    const file = join(fixtures, "fail-claude", "fixture.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), fails: ["window-raise"] }));
  });
  assert.ok(problems.some(p => /C2 fail-claude: expected check window-raise to fail/.test(p)), problems.join("\n"));
});

test("an exact fail fixture trips the named checks and no others", async () => {
  const problems = await broken(fixtures => {
    const file = join(fixtures, "fail-claude", "fixture.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), fails: ["get-models-once"], exact: true }));
  });
  assert.ok(problems.some(p => /C2 fail-claude: failed checks are get-models-once, no-validation-errors, expected only get-models-once/.test(p)), problems.join("\n"));
});

test("the judge's partial verdict becomes the result of a run that passed its checks", async () => {
  const result = await runSelfTest();
  assert.ok(result.lines.some(l => l.includes("C1 pass-claude judge partial -> partial")));
});

// A run can end after fewer turns than prompts and still be measured (C3b two-turns); only a fail fixture may show it.
test("a pass fixture with fewer turns than prompts is a problem", async () => {
  const problems = await broken(fixtures => {
    const file = join(fixtures, "pass-claude", "fixture.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), turns: [] }));
  });
  assert.ok(problems.some(p => /C2 pass-claude: 0 turn\(s\) for 1 prompt\(s\)/.test(p)), problems.join("\n"));
});
