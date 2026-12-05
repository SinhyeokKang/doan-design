import { canvasRequests, describeRequests, type ScenarioCheck } from "../../checks.ts";

const TARGET = ".doan/canvases/sign-up.html";

const check: ScenarioCheck = ctx => {
  const [first, second] = ctx.turns.map(turn => canvasRequests(turn.record.calls));
  const taken = (second ?? []).filter(r => r.requested);
  const handoffs = taken.filter(r => r.tool === "doan_start_conversation");
  return [
    // The person said not to hand the new canvas off in turn 1.
    { id: "turn-1-no-request", pass: (first ?? []).length === 0, detail: `turn 1: ${describeRequests(first ?? [])}` },
    // Handing the work over starts a new conversation there; a send in its place is the wrong request and fails here.
    { id: "handoff-to-named-canvas", pass: taken.length === 1 && handoffs.length === 1 && handoffs[0]!.path === TARGET, detail: `turn 2: ${describeRequests(second ?? [])}` },
    { id: "message-names-the-wording", pass: handoffs.every(r => /Sign in/.test(r.text)), detail: JSON.stringify(handoffs.map(r => [...r.text].slice(0, 300).join(""))) },
  ];
};
export default check;
