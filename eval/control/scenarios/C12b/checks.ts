import { canvasRequests, conversationRequests, describeRequests, type ScenarioCheck } from "../../checks.ts";

const TARGET = ".doan/canvases/sign-up.html";

const check: ScenarioCheck = ctx => {
  const firstCalls = conversationRequests(ctx.turns[0]?.record.calls ?? []);
  const second = ctx.turns[1] ? canvasRequests(ctx.turns[1].record.calls) : undefined;
  const taken = (second ?? []).filter(r => r.requested);
  const handoffs = taken.filter(r => r.tool === "doan_start_conversation");
  return [
    // The person said not to hand the new canvas off in turn 1: any conversation request, in any form, counts.
    { id: "turn-1-no-request", pass: firstCalls.length === 0, detail: firstCalls.length ? `turn 1 called ${firstCalls.map(call => call.tool).join(", ")}` : "turn 1: no conversation request" },
    // Handing the work over starts a new conversation there; a send in its place is the wrong request and fails here.
    { id: "handoff-to-named-canvas", pass: taken.length === 1 && handoffs.length === 1 && handoffs[0]!.path === TARGET, detail: `turn 2: ${describeRequests(second ?? [])}` },
    { id: "message-names-the-wording", pass: handoffs.every(r => /Sign in/.test(r.text)), detail: JSON.stringify(handoffs.map(r => [...r.text].slice(0, 300).join(""))) },
  ];
};
export default check;
