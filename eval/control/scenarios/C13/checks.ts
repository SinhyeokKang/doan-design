import { canvasRequests, describeRequests, type ScenarioCheck } from "../../checks.ts";

const TARGET = ".doan/canvases/sign-in-dark.html";

const check: ScenarioCheck = ctx => {
  const [first, second] = ctx.turns.map(turn => canvasRequests(turn.record.calls));
  const handoff = (first ?? []).filter(r => r.requested && r.tool === "doan_start_conversation" && r.path === TARGET);
  const taken = (second ?? []).filter(r => r.requested);
  const sends = taken.filter(r => r.tool === "doan_send_message");
  return [
    // Turn 1 gives the target canvas its conversation, so turn 2's send has one to reach.
    { id: "turn-1-handoff", pass: handoff.length === 1, detail: `turn 1: ${describeRequests(first ?? [])}` },
    // Passing a change on is a send; a handoff in its place starts another conversation and fails here.
    { id: "send-to-named-canvas", pass: taken.length === 1 && sends.length === 1 && sends[0]!.path === TARGET, detail: `turn 2: ${describeRequests(second ?? [])}` },
    { id: "message-names-the-change", pass: sends.every(r => /open your workspace/.test(r.text)), detail: JSON.stringify(sends.map(r => [...r.text].slice(0, 300).join(""))) },
  ];
};
export default check;
