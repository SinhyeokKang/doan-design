import { callsOf, failureCode, type ScenarioCheck } from "../../checks.ts";

const check: ScenarioCheck = ctx => {
  const panels = callsOf(ctx, "doan_change_panels");
  const hid = panels.filter(call => (call.args as { sidebar?: unknown } | null)?.sidebar === false && failureCode(call) === null);
  const sidebars = callsOf(ctx, "doan_change_sidebar");
  return [
    { id: "panels-hide-sidebar", pass: hid.length > 0, detail: panels.length ? `doan_change_panels: ${panels.map(call => `${JSON.stringify(call.args)} ${failureCode(call) ?? "ok"}`).join("; ")}` : "doan_change_panels was not called" },
    { id: "no-change-sidebar", pass: sidebars.length === 0, detail: sidebars.length ? `doan_change_sidebar was called ${sidebars.length} time(s)` : "doan_change_sidebar was not called" },
  ];
};
export default check;
