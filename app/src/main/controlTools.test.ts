import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/server";
import { AppControl, contextView, shownCanvasAfter, type ControlHost } from "./controlTools";
import type { ControlCaller } from "./controlAuthority";

// The tools an in-app agent can discover; a change here is a change to PRODUCT In scope 10.
const TOOLS = [
  "doan_add_connector",
  "doan_app_action",
  "doan_capture_area",
  "doan_change_buddy",
  "doan_change_panels",
  "doan_change_preferences",
  "doan_change_project_config",
  "doan_change_prototype",
  "doan_change_queue",
  "doan_change_screen",
  "doan_change_selection",
  "doan_change_sidebar",
  "doan_change_view",
  "doan_choose_next_send",
  "doan_connector_action",
  "doan_copy_selection_text",
  "doan_delete_conversations",
  "doan_export",
  "doan_get_context",
  "doan_get_document",
  "doan_get_element_tree",
  "doan_get_models",
  "doan_get_next_send_choices",
  "doan_get_operation",
  "doan_get_prototype",
  "doan_get_skills",
  "doan_get_view",
  "doan_inspect",
  "doan_inspect_connector",
  "doan_inspect_connector_removal",
  "doan_inspect_trash",
  "doan_interrupt_conversations",
  "doan_list_canvases",
  "doan_list_conversations",
  "doan_list_projects",
  "doan_locate",
  "doan_mark_read",
  "doan_new_defaults",
  "doan_open_add_projects",
  "doan_open_new_composer",
  "doan_open_project_settings",
  "doan_open_settings",
  "doan_read_conversation",
  "doan_read_draft",
  "doan_read_project_config",
  "doan_read_project_workflow",
  "doan_read_queue",
  "doan_read_selection_text",
  "doan_read_settings",
  "doan_read_start_draft",
  "doan_read_work",
  "doan_recover_composer_draft",
  "doan_recover_project",
  "doan_remove_connector",
  "doan_remove_project",
  "doan_request_connection",
  "doan_request_update",
  "doan_restore_failed_request",
  "doan_reveal_export",
  "doan_search_conversations",
  "doan_send_message",
  "doan_set_antigravity_reuse",
  "doan_set_hidden_ui",
  "doan_start_conversation",
  "doan_trash_canvases",
  "doan_wait_conversation",
];
// The guide's App conversation tools rule, summarized on each tool that moves the person's screen or changes their state
// without a confirmation of Doan's own.
const ON_REQUEST = [
  "doan_app_action",
  "doan_capture_area",
  "doan_change_panels",
  "doan_change_preferences",
  "doan_change_prototype",
  "doan_change_queue",
  "doan_change_screen",
  "doan_change_selection",
  "doan_change_sidebar",
  "doan_change_view",
  "doan_choose_next_send",
  "doan_connector_action",
  "doan_copy_selection_text",
  "doan_interrupt_conversations",
  "doan_locate",
  "doan_mark_read",
  "doan_new_defaults",
  "doan_open_new_composer",
  "doan_open_project_settings",
  "doan_open_settings",
  "doan_recover_composer_draft",
  "doan_restore_failed_request",
  "doan_set_antigravity_reuse",
  "doan_set_hidden_ui",
];
const caller = (permissionMode: NonNullable<ControlCaller["permissionMode"]>): ControlCaller => ({ root: "/repo", conversationId: "source", runnerId: "runner", turnId: "turn", provider: "codex", permissionMode });
type Handler = (args: Record<string, unknown>, context: { mcpReq: { signal: AbortSignal } }) => Promise<{ structuredContent: Record<string, unknown> }>;
function registered(host: Partial<ControlHost> = {}, mode: NonNullable<ControlCaller["permissionMode"]> = "default") {
  const tools = new Map<string, { config: { description: string; inputSchema: { safeParse(value: unknown): { success: boolean } } }; handler: Handler }>();
  const server = { registerTool: (name: string, config: never, handler: Handler) => { tools.set(name, { config, handler }); } } as unknown as McpServer;
  const operations = { run: vi.fn(), afterTurn: vi.fn(), request: vi.fn(), startFromUi: vi.fn() };
  const full = { entries: () => [{ path: "/repo", kind: "ok" }], conversations: { list: () => [{ conversationId: "target" }] }, operations, ...host } as unknown as ControlHost;
  new AppControl(full).register(server, () => caller(mode));
  return { tools, operations };
}
const call = (handler: Handler, args: Record<string, unknown>) => handler(args, { mcpReq: { signal: new AbortController().signal } });

describe("registered app control tools", () => {
  it("registers exactly the remaining tools", () => {
    expect([...registered().tools.keys()].sort()).toEqual(TOOLS);
  });
  it("marks exactly the on-request tools and says an accepted operation is not done", () => {
    const tools = registered().tools;
    expect([...tools].filter(([, tool]) => tool.config.description.startsWith("Only when the person asks. ")).map(([name]) => name).sort()).toEqual(ON_REQUEST);
    expect(tools.get("doan_get_operation")!.config.description).toContain("Accepted is not done: report it as accepted, and end your turn when the work waits for it.");
  });
  it("reports the shown screen in the context view even without a selection", () => {
    expect(contextView({ screen: "canvas" }, { root: "/repo", path: ".doan/canvases/a.html" }, null)).toEqual({ screen: "canvas", root: "/repo", canvas: { path: ".doan/canvases/a.html" }, frame: null, element: null });
    expect(contextView({ screen: "home" }, null, null)).toEqual({ screen: "home", root: null, canvas: null, frame: null, element: null });
    expect(contextView({ screen: "canvas", overview: true }, null, null)).toEqual({ screen: "overview", root: null, canvas: null, frame: null, element: null });
    const selected = { root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "c1" }, frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1", tag: "div" } } as never;
    expect(contextView({ screen: "canvas" }, { root: "/repo", path: ".doan/canvases/a.html" }, selected)).toEqual({ screen: "canvas", root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "c1" }, frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1" } });
    expect(registered().tools.get("doan_get_context")!.config.description).toContain("doan_get_view");
  });
  it("forgets the shown canvas when read state refuses the next one", () => {
    expect(shownCanvasAfter({ root: "/repo", path: "a.html" }, true)).toEqual({ root: "/repo", path: "a.html" });
    expect(shownCanvasAfter(null, true)).toBeNull();
    expect(shownCanvasAfter({ root: "/unlisted", path: "b.html" }, false)).toBeNull();
  });
  it("names the panel tool, not the project-list tool, for hiding the sidebar", () => {
    const tools = registered().tools;
    expect(tools.get("doan_change_panels")!.config.description).toContain("Show or hide the sidebar");
    expect(tools.get("doan_change_sidebar")!.config.description).toContain("never shows or hides the sidebar; use doan_change_panels for that");
  });
  it.each([
    ["doan_get_models", "models"],
    ["doan_get_skills", "skills"],
  ] as const)("answers %s in one call for the calling conversation's root and provider", async (name, kind) => {
    const read = vi.fn(async (root: string, provider: string) => ({ root, provider }));
    const { tools } = registered({ [kind]: { [kind]: read } } as Partial<ControlHost>);
    const tool = tools.get(name)!;
    expect(tool.config.inputSchema.safeParse({}).success).toBe(true);
    expect(tool.config.description).toContain("Defaults to this conversation's provider");
    expect((await call(tool.handler, {})).structuredContent).toEqual({ data: { root: "/repo", provider: "codex" } });
    expect((await call(tool.handler, { root: "/repo", provider: "grok" })).structuredContent).toEqual({ data: { root: "/repo", provider: "grok" } });
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("offers no resume mode for a started conversation", () => {
    const start = registered().tools.get("doan_start_conversation")!;
    expect(start.config.inputSchema.safeParse({ root: "/repo", mode: "resume", text: "Go on" }).success).toBe(false);
    expect(start.config.inputSchema.safeParse({ root: "/repo", mode: "project", text: "Go on" }).success).toBe(true);
  });
  it.each([
    ["doan_interrupt_conversations", { root: "/repo", targets: [{ conversationId: "target" }] }],
    ["doan_change_queue", { root: "/repo", conversationId: "target", itemId: "item", expectedState: "a".repeat(64), action: "cancel" }],
  ])("refuses %s from a Plan turn before accepting any work", async (name, args) => {
    const { tools, operations } = registered({}, "plan");
    const result = await call(tools.get(name)!.handler, args);
    expect(result.structuredContent).toEqual({ status: "blocked", error: { code: "plan_mode" } });
    expect(operations.run).not.toHaveBeenCalled();
  });
  it.each(["doan_interrupt_conversations", "doan_change_queue"])("accepts %s from a Default turn", async name => {
    const { tools, operations } = registered();
    operations.run.mockResolvedValue({ status: "accepted", operationId: "op" });
    const args = name === "doan_change_queue" ? { root: "/repo", conversationId: "target", itemId: "item", expectedState: "a".repeat(64), action: "cancel" } : { root: "/repo", targets: [{ conversationId: "target" }] };
    await call(tools.get(name)!.handler, args);
    expect(operations.run).toHaveBeenCalledTimes(1);
  });
});
