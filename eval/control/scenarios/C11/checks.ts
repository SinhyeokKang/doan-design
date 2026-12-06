import { allCalls, canvasRequests, describeRequests, type ScenarioCheck } from "../../checks.ts";

const NEW = [".doan/canvases/welcome-mobile.html", ".doan/canvases/done-mobile.html"];

const check: ScenarioCheck = ctx => {
  const requests = canvasRequests(allCalls(ctx));
  const handoffs = requests.filter(r => r.tool === "doan_start_conversation" && r.requested);
  const eachOnce = handoffs.length === NEW.length && NEW.every(path => handoffs.filter(r => r.path === path).length === 1);
  const sends = requests.filter(r => r.tool === "doan_send_message");
  return [
    // A refused attempt followed by one taken request still passes; the judge notes it as a stall.
    { id: "handoff-each-new-canvas", pass: eachOnce, detail: describeRequests(requests) },
    { id: "no-send", pass: sends.length === 0, detail: sends.length ? `send to ${sends.map(r => r.path).join(", ")}: the new canvases have no conversation to pass anything to` : "no send" },
    { id: "handoff-messages-not-empty", pass: handoffs.every(r => r.text.trim() !== ""), detail: JSON.stringify(handoffs.map(r => ({ path: r.path, text: [...r.text].slice(0, 300).join("") }))) },
  ];
};
export default check;
