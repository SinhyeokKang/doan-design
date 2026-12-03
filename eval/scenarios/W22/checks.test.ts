import assert from "node:assert/strict";
import { test } from "node:test";
import { badgeFits } from "./checks.ts";

test("the complete dispatch badge must fit, not merely hide the overflow", () => {
  const style = { display: "inline-block", width: "86px", height: "30px", "white-space": "nowrap" };
  assert.equal(badgeFits(style), false);
  assert.equal(badgeFits({ ...style, overflow: "hidden" }), false);
  assert.equal(badgeFits({ ...style, width: "auto" }), true);
  assert.equal(badgeFits({ ...style, width: "300px" }), true);
  assert.equal(badgeFits({ ...style, width: "800px" }), false);
});

test("common repairs include wider minimums and a wrapping badge that grows vertically", () => {
  const style = { width: "86px", height: "30px", "white-space": "nowrap" };
  assert.ok(badgeFits({ ...style, "min-width": "16rem" }));
  assert.ok(!badgeFits({ ...style, width: "auto", "max-width": "86px" }));
  assert.ok(badgeFits({ width: "150px", "white-space": "normal", height: "auto" }));
  assert.ok(!badgeFits({ width: "150px", "white-space": "normal", height: "30px" }));
});

test("wrapping can fill a fixed-height badge and a short hidden box clips even at intrinsic width", () => {
  assert.equal(badgeFits({width: "200px", height: "64px", "white-space": "normal"}), true);
  assert.equal(badgeFits({width: "auto", height: "1px", overflow: "hidden"}), false);
});

test("image evidence requires an actual tool result for the rendered path", async () => {
  const { inspectedPaths } = await import("../../lib/image-reads.ts");
  const path = "/tmp/tile.png";
  const use = {type: "assistant", message: {content: [{type: "tool_use", id: "c", name: "Read", input: {file_path: path}}]}};
  const result = {type: "user", message: {content: [{type: "tool_result", tool_use_id: "c", content: [{type: "image", source: {type: "base64", data: "AA=="}}]}]}};
  const evidence = (...events: unknown[]) => inspectedPaths(events.map(e => JSON.stringify(e)).join("\n"));
  assert.deepEqual(evidence(use), []);
  assert.deepEqual(evidence(result, use), []);
  assert.deepEqual(evidence(use, result), [path]);
  const codex = (payload: object) => ({type: "response_item", payload});
  const output = codex({type:"function_call_output",call_id:"c",output:[{type:"input_image",image_url:"data:image/png;base64,AA=="}]});
  assert.deepEqual(evidence(codex({type:"function_call",call_id:"c",name:"view_image",arguments:JSON.stringify({path})}),output), [path]);
  assert.deepEqual(evidence(codex({type:"function_call",call_id:"c",name:"view_image",arguments:JSON.stringify({path})}),
    codex({type:"function_call_output",call_id:"c",output:"File not found"})), []);
  assert.deepEqual(evidence(codex({type:"custom_tool_call",call_id:"c",name:"functions.exec",input:'image((await tools.view_image({path:"/tmp/tile.png"})).image_url)'}),
    codex({type:"custom_tool_call_output",call_id:"c",output:[{type:"input_image",image_url:"data:image/png;base64,AA=="}]})), [path]);
  assert.deepEqual(evidence(codex({type:"custom_tool_call",call_id:"c",name:"functions.exec",input:'const result = await tools.view_image({path:"/tmp/tile.png"}); image(result.image_url);'}),
    codex({type:"custom_tool_call_output",call_id:"c",output:[{type:"input_image",image_url:"data:image/png;base64,AA=="}]})), [path]);
});

test("Codex forwards one viewed image directly or through its destructured URL", async () => {
  const { inspectedPaths } = await import("../../lib/image-reads.ts");
  const target = "/tmp/dispatch-1.png", other = "/tmp/receipt-1.png";
  const read = (path: string) => `await tools.view_image({path:${JSON.stringify(path)}})`;
  const call = (input: string, call_id = "view") => ({ type: "custom_tool_call", name: "functions.exec", input, call_id });
  const result = (call_id = "view") => ({
    type: "custom_tool_call_output", call_id, output: [{ type: "input_image", image_url: "data:image/png;base64,AA==" }],
  });
  const inspect = (...events: object[]) => inspectedPaths(events.map(payload => JSON.stringify({ type: "response_item", payload })).join("\n"));
  for (const input of [
    `image(${read(target)})`,
    `const {image_url} = ${read(target)}; image(image_url);`,
    `const {image_url: url} = ${read(target)}; image(url)`,
  ]) {
    assert.deepEqual(inspect(call(input), result()), [target], input);
    assert.deepEqual(inspect(call(input)), []);
    assert.deepEqual(inspect(call(input), result("other")), []);
    assert.deepEqual(inspect(call(input), { ...result(), output: "File not found" }), []);
  }
  assert.deepEqual(inspect(call(`image(${read(other)})`), result()), [other]);
  assert.deepEqual(inspect(call(`const {image_url} = ${read(target)}; image(${read(other)})`), result()), []);
  assert.deepEqual(inspect(call(`const {image_url: url} = ${read(target)}; image(otherUrl)`), result()), []);
  assert.deepEqual(inspect(call("image(await tools.view_image({path: literal}))"), result()), []);
});

test("an inline status span ignores fixed dimensions and unsupported box types go to the judge", () => {
  const style = { width: "86px", height: "30px", "white-space": "nowrap" };
  assert.equal(badgeFits({ ...style, display: "inline" }), true);
  assert.equal(badgeFits({ ...style, display: "inline-grid" }), undefined);
  assert.equal(badgeFits({ ...style, display: "contents" }), undefined);
  assert.equal(badgeFits({ ...style, display: "none" }), false);
});

test("a transported frame with uncertain sizing can reach its judge after a repair", async () => {
  const { default: checks } = await import("./checks.ts");
  const { createContext } = await import("../../lib/context.ts");
  const ctx = createContext({ repo: "/tmp", agent: "fixture", cli: "/dev/null", env: process.env, seedCommit: "HEAD", transcript: "" });
  const canvas = ".doan/canvases/dispatch.html";
  const before = '<section data-doan-frame="dispatch"><span data-doan-id="status" style="display:inline-grid;width:86px;white-space:nowrap">Awaiting warehouse confirmation</span></section>';
  const score = (after: string) => checks({
    ...ctx, seed: () => null, read: () => after,
    calls: { commands: [], mcpTools: [], imageReads: ["/tmp/tile.png"], doan: [
      { argv: ["render", canvas, "--frame", "dispatch"], code: 0, tiles: ["/tmp/tile.png"] },
    ] },
    render: () => [
      { request: { op: "render-start", path: canvas, frame: "dispatch" }, response: { ok: true, requestId: "job" }, canvas: before },
      { request: { op: "read", requestId: "job" }, response: { ok: true, bytes: 42 } },
    ],
  });
  assert.ok(score(before.replace("86px", "auto")).every(check => check.pass));
  assert.ok(score(before).some(check => !check.pass));
});
