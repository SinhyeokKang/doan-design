import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/server";
import { AppControl, canvasRefused, contextView, messageForm, shownCanvasAfter, type ControlHost } from "./controlTools";
import { HANDOFF_TEXT_LIMIT } from "./conversation/handoff";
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
  const shown = { root: "/repo", path: ".doan/canvases/a.html" };
  const viewTools: [string, Record<string, unknown>][] = [
    ["doan_change_view", { change: { kind: "pan", dx: 1, dy: 1 } }],
    ["doan_change_selection", { change: { kind: "clear" } }],
    ["doan_capture_area", { composerKey: "k" }],
    ["doan_get_element_tree", {}],
    ["doan_copy_selection_text", {}],
    ["doan_read_selection_text", {}],
    ["doan_locate", { anchor: { frame: "welcome" } }],
  ];
  it.each(viewTools)("names doan_get_view's canvas.document as the identifier %s takes", name => {
    expect(registered().tools.get(name)!.config.description).toContain("`document` is canvas.document from doan_get_view");
  });
  it.each(viewTools.flatMap(([name, rest]) => ["welcome", "8F1C2A3B4D5E6F708192A3B4C5D6E7F8"].map(document => [name, rest, document] as const)))("refuses %s given another kind of identifier with a code naming the right source", async (name, rest, document) => {
    const { tools, operations } = registered();
    expect((await call(tools.get(name)!.handler, { ...shown, document, ...rest })).structuredContent).toEqual({ status: "blocked", error: { code: "document_not_from_get_view" } });
    expect(operations.request).not.toHaveBeenCalled();
  });
  it.each(viewTools)("passes a doan_get_view document token through %s", async (name, rest) => {
    const { tools, operations } = registered();
    operations.request.mockReturnValue({ operationId: "op", status: "accepted" });
    await call(tools.get(name)!.handler, { ...shown, document: "1733390000000-0.123456789", ...rest });
    expect(operations.request).toHaveBeenCalledTimes(1);
  });
  it("accepts the token the canvas script actually makes", async () => {
    // The tools' format check mirrors this template; a new template must change both.
    expect(readFileSync(new URL("./canvasScript.ts", import.meta.url), "utf8")).toContain("const documentToken = `${Date.now()}-${Math.random()}`;");
    const { tools, operations } = registered();
    operations.request.mockReturnValue({ operationId: "op", status: "accepted" });
    for (const random of [Math.random(), 0, 1e-7]) await call(tools.get("doan_get_element_tree")!.handler, { ...shown, document: `${Date.now()}-${random}` });
    expect(operations.request).toHaveBeenCalledTimes(3);
  });
  it("tells doan_inspect's generation from a doan_get_view token", async () => {
    const document = vi.fn(async () => ({ generation: "8F1C2A3B4D5E6F708192A3B4C5D6E7F8", fingerprint: "f" }));
    const inspect = vi.fn(async () => ({ ok: true }));
    const tool = registered({ document, inspect } as Partial<ControlHost>).tools.get("doan_inspect")!;
    expect(tool.config.description).toContain("`generation` is generation from doan_get_document");
    const ask = (generation: string) => call(tool.handler, { ...shown, generation, selector: "h1" });
    expect((await ask("1733390000000-0.123456789")).structuredContent).toEqual({ status: "blocked", error: { code: "generation_not_from_get_document" } });
    expect((await ask("welcome")).structuredContent).toEqual({ status: "blocked", error: { code: "generation_not_from_get_document" } });
    expect((await ask("0000000000000000000000000000000A")).structuredContent).toEqual({ status: "blocked", error: { code: "document_changed" } });
    expect((await ask("8F1C2A3B4D5E6F708192A3B4C5D6E7F8")).structuredContent).toEqual({ data: { ok: true } });
    expect(inspect).toHaveBeenCalledTimes(1);
  });
  it("takes zoom as the canvas's own scale factor and range", () => {
    const tool = registered().tools.get("doan_change_view")!;
    const zoom = (scale: number) => tool.config.inputSchema.safeParse({ ...shown, document: "1-0.5", change: { kind: "zoom", scale } }).success;
    expect(tool.config.description).toContain("1.5 is 150%");
    expect([zoom(1.5), zoom(0.05), zoom(4), zoom(150), zoom(4.01), zoom(0.04)]).toEqual([true, true, true, false, false, false]);
  });
  it("tells showing a frame or element apart from selecting it", () => {
    const tools = registered().tools;
    expect(tools.get("doan_locate")!.config.description).toContain("Use this to show where a frame or element is");
    expect(tools.get("doan_change_selection")!.config.description).toContain("only when the person asks to select");
    expect(tools.get("doan_change_selection")!.config.description).toContain("use doan_locate");
  });
  it("says doan_get_element_tree reads the selected element's frame", () => {
    expect(registered().tools.get("doan_get_element_tree")!.config.description).toContain("no_selection");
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

describe("messageForm", () => {
  const path = ".doan/canvases/b.html";
  it("sends a canvas start to the handoff path and a canvas send to the send path", () => {
    expect(messageForm("doan_start_conversation", { canvas: { path } })).toEqual({ kind: "canvas", via: "handoff", path });
    expect(messageForm("doan_send_message", { canvas: { path } })).toEqual({ kind: "canvas", via: "send", path });
  });
  it("keeps an explicit send and a project start on the control path", () => {
    expect(messageForm("doan_send_message", { conversationId: "target" })).toEqual({ kind: "explicit_send", conversationId: "target" });
    expect(messageForm("doan_start_conversation", { mode: "project" })).toEqual({ kind: "project_start" });
  });
  it("refuses both targets or neither as bad_request", () => {
    expect(messageForm("doan_send_message", { canvas: { path }, conversationId: "target" })).toEqual({ kind: "bad_request" });
    expect(messageForm("doan_send_message", {})).toEqual({ kind: "bad_request" });
    expect(messageForm("doan_start_conversation", { mode: "project", canvas: { path } })).toEqual({ kind: "bad_request" });
    expect(messageForm("doan_start_conversation", {})).toEqual({ kind: "bad_request" });
  });
});

describe("canvasRefused", () => {
  it.each(["same_canvas", "already_requested", "plan_mode", "chain_one", "chain_limit", "chain_return", "not_running", "root_mismatch", "caller_expired", "session_unavailable", "bad_request"])("returns %s as an ordinary refused result", code => {
    expect(canvasRefused(code)).toEqual({ refused: code });
    expect(canvasRefused(new Error(code))).toEqual({ refused: code });
  });
  it("never echoes an unknown error's text", () => {
    expect(canvasRefused(new Error("EACCES /Users/someone/secret"))).toEqual({ refused: "failed" });
    expect(canvasRefused("not_app_conversation")).toEqual({ refused: "failed" });
  });
});

describe("the canvas message tools' text limit", () => {
  it.each(["doan_start_conversation", "doan_send_message"])("takes up to HANDOFF_TEXT_LIMIT UTF-16 units in %s, so a supplementary character counts twice", name => {
    const tool = registered().tools.get(name)!, path = ".doan/canvases/b.html";
    const parses = (text: string) => tool.config.inputSchema.safeParse({ root: "/repo", canvas: { path }, text }).success;
    expect(HANDOFF_TEXT_LIMIT).toBe(10_000);
    expect([parses("a".repeat(HANDOFF_TEXT_LIMIT)), parses("a".repeat(HANDOFF_TEXT_LIMIT + 1))]).toEqual([true, false]);
    expect([parses("\u{1F600}".repeat(HANDOFF_TEXT_LIMIT / 2)), parses("\u{1F600}".repeat(HANDOFF_TEXT_LIMIT / 2 + 1))]).toEqual([true, false]);
  });
  it("takes no canvas id on the canvas form", () => {
    const tool = registered().tools.get("doan_send_message")!;
    expect(tool.config.inputSchema.safeParse({ root: "/repo", canvas: { path: ".doan/canvases/b.html", id: "b" }, text: "Go" }).success).toBe(false);
  });
});
