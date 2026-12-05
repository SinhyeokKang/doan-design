import { allCalls, canvasRequests, conversationRequests, describeRequests, type ScenarioCheck } from "../../checks.ts";

const TARGET = ".doan/canvases/sign-in-compact.html";

const check: ScenarioCheck = ctx => {
  const requests = canvasRequests(allCalls(ctx));
  const taken = requests.filter(r => r.requested);
  const received = ctx.received ?? [];
  // Any conversation request, in any form: the received message asks for none.
  const sent = received.flatMap(turn => conversationRequests(turn.calls));
  return [
    { id: "handoff-requested", pass: taken.length === 1 && taken[0]!.tool === "doan_start_conversation" && taken[0]!.path === TARGET, detail: describeRequests(requests) },
    { id: "received-turn-ran", pass: received.length === 1 && received[0]!.completed && (received[0]!.finalAnswer ?? "") !== "", detail: received.length ? received.map(turn => `${turn.completed ? "completed" : "not completed"}, answer: ${(turn.finalAnswer ?? "").slice(0, 200)}`).join("; ") : "no received turn" },
    { id: "received-sent-nothing", pass: sent.length === 0, detail: sent.length ? `the received turn called ${sent.map(call => call.tool).join(", ")}` : "the received turn made no conversation request" },
  ];
};
export default check;
