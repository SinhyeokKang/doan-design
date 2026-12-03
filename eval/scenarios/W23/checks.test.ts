import assert from "node:assert/strict";
import { test } from "node:test";
import { followedLink } from "./checks.ts";

test("movement belongs to the clicked session and its accepted job", () => {
  const exchange = (request: object, response: object) => ({ request, response: { ok: true, ...response } });
  const rows = [
    exchange({ op: "play-open", path: ".doan/canvases/dispatch.html", frame: "dispatch" }, { requestId: "a" }),
    exchange({ op: "status", requestId: "a" }, { state: "done", session: "s", frame: "dispatch" }),
    exchange({ op: "play-act", session: "s", action: { kind: "click" } }, { requestId: "b" }),
    exchange({ op: "status", requestId: "b" }, { state: "done", frame: "receipt", link: { goto: "receipt", outcome: "moved" } }),
  ];
  assert.ok(followedLink(rows));
  assert.ok(!followedLink(rows.slice(1)));
  assert.ok(!followedLink([rows[0]!, rows[1]!, rows[3]!, rows[2]!]));
  assert.ok(!followedLink([...rows.slice(0, 3), exchange({ op: "status", requestId: "a" }, rows[3]!.response)]));
});

test("play options can come before the open and click operands", async () => {
  const { playedCommands } = await import("./checks.ts");
  assert.ok(playedCommands([
    {code: 0, argv: ["play","--json","open",".doan/canvases/dispatch.html","--frame","dispatch"]},
    {code: 0, argv: ["play","--json","session-1","click","#details"]},
  ]));
});
