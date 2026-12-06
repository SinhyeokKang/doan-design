import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { findSensitive, PLACEHOLDER_EMAIL, redactJsonl, redactText, redactValue } from "./redact.ts";

const FIXTURES = new URL("./fixtures/", import.meta.url);

test("emails, home paths and token shapes are scrubbed from text", () => {
  const out = redactText([
    "mail jane.doe+x@example-corp.co.kr and cwd /Users/jane/code/app or /home/jane/.config",
    "Authorization: Bearer abcDEF123456789xyz",
    "key sk-ant-api03-abcdefghijklmnop1234 gh token ghp_abcdefghijklmnopqrstuvwx1234",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig_abc-123",
    "opaque Zk3pQ9vL2mX8aB7cD4eF6gH1jK5nR0sT9uWyV3z",
  ].join("\n"));
  assert.deepEqual(findSensitive(out), []);
  assert.match(out, /user@example\.test/);
  assert.match(out, /\/Users\/user\/code\/app/);
  assert.match(out, /\/Users\/user\/\.config|\/Users\/user\/\.config/);
  assert.ok(!/jane/.test(out));
});

test("call ids and ordinary words are not mistaken for tokens", () => {
  const text = "toolu_01L6zbepZmejHfLTpd2HxeyQ msg_0edfca6b5ed5bb0d016b143b0aeadc87d093f46839a2a8bc90 mcp____doan_control__doan_get_context exec-00000000-0000-4000-8000-000000000001 .scratch/control-eval/seed";
  assert.equal(redactText(text), text);
  assert.deepEqual(findSensitive(text), []);
});

test("uuids map to stable placeholders so references stay linked", () => {
  const a = "3f2b8c1e-5d4a-4b7c-9e0f-1a2b3c4d5e6f";
  const b = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const out = redactJsonl([JSON.stringify({ id: a, nested: { ref: a, other: b } }), JSON.stringify({ text: `see ${a.toUpperCase()}` })].join("\n"));
  const [first, second] = out.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(first.id, first.nested.ref);
  assert.notEqual(first.id, first.nested.other);
  assert.equal(second.text, `see ${first.id}`);
  assert.deepEqual(findSensitive(out), []);
});

test("account-shaped keys are replaced whatever their value, null and booleans survive", () => {
  const out = redactValue({ account: { emailAddress: "x" }, credits: { balance: "0" }, planType: "plus", organizationName: "Acme", displayName: "J", limitName: null, isUsingOverage: false, usedPercent: 97 }) as Record<string, unknown>;
  assert.deepEqual(out, { account: "REDACTED", credits: "REDACTED", planType: "REDACTED", organizationName: "REDACTED", displayName: "REDACTED", limitName: null, isUsingOverage: false, usedPercent: 97 });
});

test("literals are replaced and non-JSON lines are still scrubbed", () => {
  const out = redactJsonl(`not json a@b.example\n${JSON.stringify({ text: "project secret-proj" })}`, { literals: { "secret-proj": "other-project" } });
  const [first, second] = out.trim().split("\n");
  assert.equal(first, `not json ${PLACEHOLDER_EMAIL}`);
  assert.equal(JSON.parse(second ?? "").text, "project other-project");
  assert.equal(redactJsonl(""), "");
});

test("findSensitive reports what is left", () => {
  const hits = findSensitive("a@b.example /Users/jane/x 3f2b8c1e-5d4a-4b7c-9e0f-1a2b3c4d5e6f");
  assert.equal(hits.length, 3);
});

test("committed fixtures contain no email, token, account id or home path", () => {
  const names = (readdirSync(FIXTURES, { recursive: true }) as string[]).filter(name => name.endsWith(".jsonl")).sort();
  assert.ok(names.length >= 100);
  for (const name of names) {
    const text = readFileSync(new URL(name, FIXTURES), "utf8");
    assert.deepEqual(findSensitive(text), [], name);
    assert.ok(!/stream_event|"thinking"|"signature"|control_response/.test(text), `${name} carries an untrimmed frame`);
  }
});
