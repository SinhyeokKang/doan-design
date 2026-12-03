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
