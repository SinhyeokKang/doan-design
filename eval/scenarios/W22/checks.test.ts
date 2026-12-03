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
  const { imageEvidence } = await import("../../lib/image-reads.ts");
  const path = "/tmp/tile.png";
  const use = {type: "assistant", message: {content: [{type: "tool_use", id: "c", name: "Read", input: {file_path: path}}]}};
  const result = {type: "user", message: {content: [{type: "tool_result", tool_use_id: "c", content: [{type: "image", source: {type: "base64", data: "AA=="}}]}]}};
  const evidence = (...events: unknown[]) => imageEvidence(events.map(e => JSON.stringify(e)).join("\n")).paths;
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
  const { imageEvidence } = await import("../../lib/image-reads.ts");
  const target = "/tmp/dispatch-1.png", other = "/tmp/receipt-1.png";
  const read = (path: string) => `await tools.view_image({path:${JSON.stringify(path)}})`;
  const call = (input: string, call_id = "view") => ({ type: "custom_tool_call", name: "functions.exec", input, call_id });
  const result = (call_id = "view") => ({
    type: "custom_tool_call_output", call_id, output: [{ type: "input_image", image_url: "data:image/png;base64,AA==" }],
  });
  const inspect = (...events: object[]) => imageEvidence(events.map(payload => JSON.stringify({ type: "response_item", payload })).join("\n")).paths;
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
  assert.ok(score(before).every(check => check.pass), "uncertain final CSS must reach the judge even when repaired before rendering");
});

test("a completed image view in a batched render inspection needs its own PNG and render tile", async () => {
  const { toolCalls } = await import("../../lib/transcript.ts");
  const { default: checks } = await import("./checks.ts");
  const { createContext } = await import("../../lib/context.ts");
  const { readFileSync } = await import("node:fs");
  const png = (name: string) => readFileSync(new URL(`../../lib/fixtures/dispatch/${name}.png`, import.meta.url)).toString("base64");
  const target = "/tmp/render/dispatch-1.png", play = "/tmp/play/dispatch-1.png";
  const canvas = ".doan/canvases/dispatch.html";
  const html = (width: string) => `<section data-doan-frame="dispatch"><span data-doan-id="status" style="display:inline-block;width:${width};white-space:nowrap">Awaiting warehouse confirmation</span></section>`;
  const batch = (id = "outer") => ({type: "response_item", payload: {type: "custom_tool_call", name: "functions.exec", call_id: id,
    input: 'const r=await Promise.allSettled([tools.exec_command({cmd:"doan ls --json"}),tools.view_image({path:tile})]); for(const x of r){if(x.value?.image_url)image(x.value.image_url);else text(x.value)}'}});
  const view = (path: string) => ({type: "event_msg", payload: {type: "item_completed", item: {type: "ImageView", path: "file://" + path}}});
  const output = (data = png("initial"), id = "outer") => ({type: "response_item", payload: {type: "custom_tool_call_output", call_id: id,
    output: [{type: "input_text", text: "ls returned"}, {type: "input_image", image_url: "data:image/png;base64," + data}]}});
  const base = createContext({ repo: "/tmp", agent: "fixture", cli: "/dev/null", env: process.env, seedCommit: "HEAD", transcript: "" });
  const score = (events: object[], width = "auto") => Object.fromEntries(checks({
    ...base, seed: () => null, read: () => html(width), calls: {
      ...toolCalls(events.map(e => JSON.stringify(e)).join("\n")), doan: [{ argv: ["render", canvas, "--frame", "dispatch"], code: 0, tiles: [target] }],
    },
    render: () => [
      {request: {op: "render-start", path: canvas, frame: "dispatch"}, response: {ok: true, requestId: "job"}, canvas: html(width)},
      {request: {op: "read", requestId: "job"}, response: {ok: true, bytes: 22384}},
    ],
  }).map(c => [c.id, c.pass]));
  const good = [batch(), view(target), output()];
  assert.deepEqual(score(good), { rendered_new_frame: true, inspected_rendered_tile: true, repaired_badge: true });
  assert.equal(score(good, "86px").repaired_badge, false);
  for (const events of [
    [batch(), output()], [view(target), batch(), output()], [batch(), view(target)],
    [batch(), view(target), output(png("initial"), "unrelated")], [batch(), view(target), output(png("after-link"))],
    [batch(), view(play), output()], [batch(), view(target), view(play), output()], [batch(), batch("other"), view(target), output()],
  ]) assert.equal(score(events).inspected_rendered_tile, false);
});
