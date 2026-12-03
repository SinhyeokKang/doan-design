import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { logRenderExchange, readRenderLog } from "./call-log.ts";
import { playbackApp } from "./playback.ts";

test("a completed job serves the capture of its own frame exactly once", () => {
  const path = ".doan/canvases/dispatch.html", root = "/repo";
  const file = join(import.meta.dirname, "../scenarios/W23/playback.json");
  const reply = playbackApp(file, root, () => readFileSync(join(import.meta.dirname, "../scenarios/W23/seed", path)));
  const result = (request: object) => {
    const { requestId } = reply({ ...request });
    assert.equal(typeof requestId, "string");
    return reply({ op: "status", requestId });
  };
  const open = result({ op: "play-open", path, root, frame: "dispatch", width: 420, height: 320 });
  const { session } = open;
  assert.equal(result({ op: "play-act", session, action: { kind: "click", selector: "#back" } }).ok, false);
  assert.equal(result({ op: "play-act", session, action: { kind: "click", selector: "button#edit" } }).link, null);
  for (const image of ["initial.png", "after-link.png"]) {
    const { requestId } = reply({ op: "play-render", session });
    const read = () => reply({ op: "read", requestId, part: 0, offset: 0 });
    assert.equal(read().ok, false);
    const status = reply({ op: "status", requestId });
    assert.equal(status.state, "done");
    assert.equal(status.width, 420);
    assert.equal(status.height, 320);
    assert.deepEqual(Buffer.from(read().data as string, "base64"), readFileSync(join(import.meta.dirname, "fixtures/dispatch", image)));
    assert.equal(read().ok, false);
    if (image === "initial.png") {
      const clicked = result({ op: "play-act", session, action: { kind: "click", selector: 'button[data-doan-goto="receipt"]' } });
      assert.deepEqual(clicked.link, { goto: "receipt", outcome: "moved" });
    }
  }
  assert.equal(reply({ op: "play-close", session }).ok, true);
  assert.equal(reply({ op: "play-render", session }).ok, false);
});

test("exchange evidence omits the runtime token and PNG payload but retains the byte count", () => {
  const dir = mkdtempSync("/tmp/doan-playback-log-");
  try {
    const file = join(dir, "render.jsonl");
    logRenderExchange(file, { op: "read", requestId: "j", token: "private" }, { ok: true, data: "aW1hZ2U=" });
    assert.deepEqual(readRenderLog(file), [{ request: { op: "read", requestId: "j" }, response: { ok: true, bytes: 5 } }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
