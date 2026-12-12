import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/server";
import { AppControl, CONTROL_FAILURE_CODES, canvasRefused, contextView, messageForm, shownCanvasAfter, type ControlHost } from "./controlTools";
import { HANDOFF_TEXT_LIMIT } from "./conversation/handoff";
import type { ControlCaller } from "./controlAuthority";
import { parsePreferences } from "./preferences";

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
  const full = { entries: () => [{ path: "/repo", kind: "ok" }], conversations: { list: () => [{ conversationId: "target" }] }, operations, docFingerprint: async () => null, ...host } as unknown as ControlHost;
  new AppControl(full).register(server, () => caller(mode));
  return { tools, operations };
}
const call = (handler: Handler, args: Record<string, unknown>) => handler(args, { mcpReq: { signal: new AbortController().signal } });

describe("registered app control tools", () => {
  // The system's names in four descriptions: macOS keeps the text the control-eval scenarios were measured on.
  it("names the trash, the file manager and the system by platform", () => {
    const descriptions = (platform: "darwin" | "win32") => {
      const tools = new Map<string, string>();
      const server = { registerTool: (name: string, config: { description: string }) => { tools.set(name, config.description); } } as unknown as McpServer;
      new AppControl({ entries: () => [] } as unknown as ControlHost).register(server, () => caller("default"), platform);
      return tools;
    };
    const mac = descriptions("darwin"), windows = descriptions("win32");
    expect(mac.get("doan_app_action")).toContain("open macOS notification settings,");
    expect(mac.get("doan_inspect_trash")).toContain("for a later confirmed Trash request.");
    expect(mac.get("doan_trash_canvases")).toMatch(/moving it to the macOS Trash\.$/);
    expect(mac.get("doan_reveal_export")).toBe("Show in Finder only the output recorded by this conversation's completed export operation.");
    expect(windows.get("doan_app_action")).toContain("open Windows notification settings,");
    expect(windows.get("doan_inspect_trash")).toContain("for a later confirmed Recycle Bin request.");
    expect(windows.get("doan_trash_canvases")).toMatch(/moving it to the Windows Recycle Bin\.$/);
    expect(windows.get("doan_reveal_export")).toBe("Show in File Explorer only the output recorded by this conversation's completed export operation.");
    for (const [name, text] of mac) if (!["doan_app_action", "doan_inspect_trash", "doan_trash_canvases", "doan_reveal_export"].includes(name)) expect(windows.get(name)).toBe(text);
  });
  it("registers exactly the remaining tools", () => {
    expect([...registered().tools.keys()].sort()).toEqual(TOOLS);
  });
  it("marks exactly the on-request tools and says an accepted operation is not done", () => {
    const tools = registered().tools;
    expect([...tools].filter(([, tool]) => tool.config.description.startsWith("Only when the person asks. ")).map(([name]) => name).sort()).toEqual(ON_REQUEST);
    const description = tools.get("doan_get_operation")!.config.description;
    expect(description).toContain("accepted, running or waiting_for_user is not done");
    expect(description).not.toContain("report it as accepted");
  });
  // Agents read a bare {status: accepted} as done; the result itself says what is left and how to confirm it.
  it.each([
    [{ operationId: "op", status: "accepted" }, [/not done/, /doan_get_operation/, /completed/]],
    [{ operationId: "op", status: "running" }, [/not done/, /doan_get_operation/, /completed/]],
    [{ operationId: "op", status: "accepted", requiresSourceTurnCompletion: true }, [/not done/, /after this turn ends/, /requested/, /what the person still does/]],
    [{ operationId: "op", status: "waiting_for_user" }, [/not done/, /waits for the person/, /what they still do/]],
  ] as const)("adds what is left and how to confirm it to an unfinished operation %j", async (receipt, patterns) => {
    const { tools, operations } = registered();
    operations.request.mockReturnValue(receipt);
    const result = await call(tools.get("doan_change_panels")!.handler, { sidebar: false }) as { content: { text: string }[]; structuredContent: Record<string, unknown> };
    const next = result.structuredContent.next;
    expect(typeof next).toBe("string");
    for (const pattern of patterns) expect(next).toMatch(pattern);
    expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
    expect(result.structuredContent).toMatchObject(receipt);
  });
  it("adds the same line when doan_get_operation reads an unfinished operation, and none once it is finished", async () => {
    const get = vi.fn();
    const { tools } = registered({ operations: { run: vi.fn(), afterTurn: vi.fn(), request: vi.fn(), startFromUi: vi.fn(), get } } as unknown as Partial<ControlHost>);
    const read = () => call(tools.get("doan_get_operation")!.handler, { operationId: "00000000-0000-4000-8000-000000000000" });
    get.mockReturnValue({ operationId: "op", status: "waiting_for_user" });
    expect((await read()).structuredContent.next).toMatch(/waits for the person/);
    for (const status of ["completed", "partial", "cancelled", "blocked", "failed"]) {
      get.mockReturnValue({ operationId: "op", status, data: { ok: true } });
      expect((await read()).structuredContent).toEqual({ operationId: "op", status, data: { ok: true } });
    }
  });
  it("leaves results that are not operations alone", async () => {
    const { tools } = registered({ models: { models: async () => ({ status: "accepted" }) } } as unknown as Partial<ControlHost>);
    expect((await call(tools.get("doan_get_models")!.handler, {})).structuredContent).toEqual({ data: { status: "accepted" } });
  });
  it("reports the shown screen in the context view even without a selection", () => {
    expect(contextView({ screen: "canvas" }, { root: "/repo", path: ".doan/canvases/a.html" }, [])).toEqual({ screen: "canvas", root: "/repo", canvas: { path: ".doan/canvases/a.html" }, frame: null, element: null });
    expect(contextView({ screen: "home" }, null, [])).toEqual({ screen: "home", root: null, canvas: null, frame: null, element: null });
    expect(contextView({ screen: "canvas", overview: true }, null, [])).toEqual({ screen: "overview", root: null, canvas: null, frame: null, element: null });
    const first = { root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "c1" }, frame: { id: "f0" }, element: { doanId: "e0", selector: "#e0", html: "<div></div>" } } as never;
    const selected = { root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "c1" }, frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1", html: "<div></div>" } } as never;
    expect(contextView({ screen: "canvas" }, { root: "/repo", path: ".doan/canvases/a.html" }, [selected])).toEqual({
      screen: "canvas", root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "c1" },
      frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1" },
      selections: [{ frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1" } }],
    });
    expect(contextView({ screen: "canvas" }, { root: "/repo", path: ".doan/canvases/a.html" }, [first, selected])).toEqual({
      screen: "canvas", root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "c1" },
      frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1" },
      selections: [
        { frame: { id: "f0" }, element: { doanId: "e0", selector: "#e0" } },
        { frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1" } },
      ],
    });
    expect(registered().tools.get("doan_get_context")!.config.description).toContain("doan_get_view");
  });
  it("forgets the shown canvas when read state refuses the next one", () => {
    expect(shownCanvasAfter({ root: "/repo", path: "a.html" }, true)).toEqual({ root: "/repo", path: "a.html" });
    expect(shownCanvasAfter(null, true)).toBeNull();
    expect(shownCanvasAfter({ root: "/unlisted", path: "b.html" }, false)).toBeNull();
  });
  it("takes Grok Build like Claude Code and Codex as a connector provider, and no provider without connectors", () => {
    const tools = registered().tools;
    const target = { name: "doan-notion", serverState: "a".repeat(64), generation: 0, accountGeneration: 1 };
    for (const provider of ["claude", "codex", "grok"]) {
      expect(tools.get("doan_inspect_connector")!.config.inputSchema.safeParse({ provider, name: "doan-notion" }).success, provider).toBe(true);
      expect(tools.get("doan_connector_action")!.config.inputSchema.safeParse({ target: { ...target, provider }, action: "connect" }).success, provider).toBe(true);
    }
    for (const provider of ["copilot", "antigravity"]) {
      expect(tools.get("doan_inspect_connector")!.config.inputSchema.safeParse({ provider, name: "doan-notion" }).success, provider).toBe(false);
      expect(tools.get("doan_connector_action")!.config.inputSchema.safeParse({ target: { ...target, provider }, action: "connect" }).success, provider).toBe(false);
    }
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
  it("says doan_get_element_tree reads the last selected element's frame and documents multi-selection rules", () => {
    const tools = registered().tools;
    expect(tools.get("doan_get_view")!.config.description).toContain("selections");
    expect(tools.get("doan_change_selection")!.config.description).toContain("clears when several");
    expect(tools.get("doan_get_element_tree")!.config.description).toContain("no_selection");
    expect(tools.get("doan_get_element_tree")!.config.description).toContain("last selected");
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
  it.each(["same_canvas", "already_requested", "plan_mode", "chain_one", "chain_limit", "chain_return", "not_running", "root_mismatch", "caller_expired", "session_unavailable", "bad_request", "attachment_missing", "attachment_unreadable", "file_outside_project"])("returns %s as an ordinary refused result", code => {
    expect(canvasRefused(code)).toEqual({ refused: code });
    expect(canvasRefused(new Error(code))).toEqual({ refused: code });
  });
  it("never echoes an unknown error's text", () => {
    expect(canvasRefused(new Error("EACCES /Users/someone/secret"))).toEqual({ refused: "failed" });
    expect(canvasRefused("not_app_conversation")).toEqual({ refused: "failed" });
  });
});

describe("the canvas message tools' text limit", () => {
  it.each(["doan_start_conversation", "doan_send_message"])("takes up to HANDOFF_TEXT_LIMIT code points in %s, as zod counts them, so a supplementary character counts once", name => {
    const tool = registered().tools.get(name)!, path = ".doan/canvases/b.html";
    const parses = (text: string) => tool.config.inputSchema.safeParse({ root: "/repo", canvas: { path }, text }).success;
    expect(HANDOFF_TEXT_LIMIT).toBe(10_000);
    expect([parses("a".repeat(HANDOFF_TEXT_LIMIT)), parses("a".repeat(HANDOFF_TEXT_LIMIT + 1))]).toEqual([true, false]);
    expect([parses("\u{1F600}".repeat(HANDOFF_TEXT_LIMIT)), parses("\u{1F600}".repeat(HANDOFF_TEXT_LIMIT + 1))]).toEqual([true, false]);
    // A combining mark is a code point of its own.
    expect(parses("e\u0301".repeat(HANDOFF_TEXT_LIMIT / 2) + "a")).toBe(false);
  });
  it("takes no canvas id on the canvas form", () => {
    const tool = registered().tools.get("doan_send_message")!;
    expect(tool.config.inputSchema.safeParse({ root: "/repo", canvas: { path: ".doan/canvases/b.html", id: "b" }, text: "Go" }).success).toBe(false);
  });
});

describe("the canvas message forms", () => {
  const path = ".doan/canvases/b.html";
  const setup = (refusal: string | null = null, mode: NonNullable<ControlCaller["permissionMode"]> = "default") => {
    const requestCanvas = vi.fn(() => refusal), dispose = vi.fn(), read = vi.fn(() => ({ files: { recheck: () => [], sent: () => {} }, dispose }));
    const { tools, operations } = registered({ conversations: { list: () => [{ conversationId: "target" }], requestCanvas }, attachments: { read } } as unknown as Partial<ControlHost>, mode);
    return { tools, operations, requestCanvas, dispose, read };
  };
  it.each([["doan_start_conversation", "handoff"], ["doan_send_message", "send"]] as const)("takes %s's canvas form for the caller's turn at once, with no operation", async (name, via) => {
    const h = setup();
    const result = await call(h.tools.get(name)!.handler, { root: "/repo", canvas: { path }, text: "Continue the hero.", anchors: [{ frame: { id: "hero" } }], files: ["/repo/brief.txt"] });
    expect(result.structuredContent).toEqual({ requested: true, canvas: { path } });
    expect(h.requestCanvas).toHaveBeenCalledWith("source", "turn", { root: "/repo", path, text: "Continue the hero.", via, content: { anchors: [{ frame: { id: "hero" } }], files: expect.objectContaining({ release: expect.any(Function) }) } });
    expect(h.read).toHaveBeenCalledWith("/repo", ["/repo/brief.txt"]);
    expect(h.dispose).not.toHaveBeenCalled();
    for (const fn of [h.operations.afterTurn, h.operations.request, h.operations.run]) expect(fn).not.toHaveBeenCalled();
  });
  it("passes an absolute canvas path inside the project as the project-relative one, and refuses a path that is not a canvas", async () => {
    const h = setup();
    expect((await call(h.tools.get("doan_start_conversation")!.handler, { root: "/repo", canvas: { path: `/repo/${path}` }, text: "Go" })).structuredContent).toEqual({ requested: true, canvas: { path } });
    expect(h.requestCanvas).toHaveBeenCalledWith("source", "turn", { root: "/repo", path, text: "Go", via: "handoff" });
    for (const other of ["/other/.doan/canvases/b.html", ".doan/ds/button.html", "notes.md"])
      expect((await call(h.tools.get("doan_send_message")!.handler, { root: "/repo", canvas: { path: other }, text: "Go" })).structuredContent).toEqual({ refused: "bad_request" });
    expect(h.requestCanvas).toHaveBeenCalledOnce();
  });
  it("returns the service's refusal as an ordinary result and releases the files it read", async () => {
    const h = setup("chain_one");
    const result = await call(h.tools.get("doan_send_message")!.handler, { root: "/repo", canvas: { path }, text: "Go", files: ["/repo/brief.txt"] });
    expect(result.structuredContent).toEqual({ refused: "chain_one" });
    expect(h.dispose).toHaveBeenCalledOnce();
  });
  it("refuses a Plan turn, blank text, both targets and another root before taking anything or reading files", async () => {
    const plan = setup(null, "plan");
    expect((await call(plan.tools.get("doan_start_conversation")!.handler, { root: "/repo", canvas: { path }, text: "Go" })).structuredContent).toEqual({ refused: "plan_mode" });
    const h = setup("root_mismatch");
    expect((await call(h.tools.get("doan_send_message")!.handler, { root: "/repo", canvas: { path }, text: "\uFEFF" })).structuredContent).toEqual({ refused: "bad_request" });
    expect((await call(h.tools.get("doan_send_message")!.handler, { root: "/repo", canvas: { path }, conversationId: "target", text: "Go" })).structuredContent).toEqual({ refused: "bad_request" });
    expect((await call(h.tools.get("doan_start_conversation")!.handler, { root: "/repo", mode: "project", canvas: { path }, text: "Go" })).structuredContent).toEqual({ refused: "bad_request" });
    expect(plan.requestCanvas).not.toHaveBeenCalled();
    expect((await call(h.tools.get("doan_send_message")!.handler, { root: "/other", canvas: { path }, text: "Go", files: ["/other/x.txt"] })).structuredContent).toEqual({ refused: "root_mismatch" });
    expect(h.read).not.toHaveBeenCalled();
  });
  it("answers an expired caller in the canvas form's shape, and the project form as before", async () => {
    const tools = new Map<string, { handler: Handler }>();
    const server = { registerTool: (name: string, _config: never, handler: Handler) => { tools.set(name, { handler }); } } as unknown as McpServer;
    new AppControl({ entries: () => [{ path: "/repo", kind: "ok" }] } as unknown as ControlHost).register(server, () => { throw new Error("caller_expired"); });
    expect((await call(tools.get("doan_send_message")!.handler, { root: "/repo", canvas: { path }, text: "Go" })).structuredContent).toEqual({ refused: "caller_expired" });
    expect((await call(tools.get("doan_start_conversation")!.handler, { root: "/repo", mode: "project", text: "Go" })).structuredContent).toEqual({ status: "blocked", error: { code: "caller_expired" } });
  });
  // A file that cannot go must refuse the call, not turn an accepted operation into blocked after the turn.
  it.each([
    ["doan_start_conversation", { mode: "project" }],
    ["doan_send_message", { conversationId: "target" }],
  ] as const)("checks %s's operation-form files when the call is made and refuses at once", async (name, form) => {
    for (const code of ["attachment_missing", "attachment_unreadable", "file_outside_project"]) {
      const h = setup();
      h.read.mockImplementation(() => { throw new Error(code); });
      const result = await call(h.tools.get(name)!.handler, { root: "/repo", ...form, text: "Go", files: ["brief.txt"] });
      expect(result.structuredContent).toEqual({ status: "blocked", error: { code } });
      expect(h.operations.afterTurn).not.toHaveBeenCalled();
    }
    const h = setup();
    h.operations.afterTurn.mockReturnValue({ operationId: "op", status: "accepted" });
    await call(h.tools.get(name)!.handler, { root: "/repo", ...form, text: "Go", files: ["brief.txt"] });
    expect(h.read).toHaveBeenCalledWith("/repo", ["brief.txt"]);
    // The check holds nothing past the call; the files are read again after the turn.
    expect(h.dispose).toHaveBeenCalledOnce();
    expect(h.operations.afterTurn).toHaveBeenCalledOnce();
  });
  it("keeps the project start and the explicit send as operations, and both tools as writes", async () => {
    const h = setup();
    h.operations.afterTurn.mockReturnValue({ operationId: "op", status: "accepted" });
    await call(h.tools.get("doan_start_conversation")!.handler, { root: "/repo", mode: "project", text: "Go" });
    await call(h.tools.get("doan_send_message")!.handler, { root: "/repo", conversationId: "target", text: "Go" });
    expect(h.operations.afterTurn).toHaveBeenCalledTimes(2);
    expect(h.requestCanvas).not.toHaveBeenCalled();
  });
  it("tells the agent where a canvas path comes from, not to wait, and what a refusal means", () => {
    const tools = registered().tools;
    for (const name of ["doan_start_conversation", "doan_send_message"]) {
      const description = tools.get(name)!.config.description;
      expect(description).toContain("doan_list_canvases");
      expect(description).toContain("finish your turn");
      expect(description).toContain("fix that and call once more");
      expect(description).toContain("a path that is not a canvas file under .doan/canvases/");
      expect(description).toContain("After any other refusal, do not ask again in this turn");
      // Every code a canvas form can return, its caller's refusal included, is named with its meaning.
      for (const code of ["same_canvas", "already_requested", "plan_mode", "chain_one", "chain_limit", "not_running", "root_mismatch", "caller_expired", "session_unavailable", "bad_request", "attachment_missing", "attachment_unreadable", "file_outside_project", "project_not_open", "failed"])
        expect(description, `${name} ${code}`).toMatch(new RegExp(`\\b${code} \\(`));
    }
    expect(tools.get("doan_start_conversation")!.config.description).toContain("a canvas this turn created in .doan/canvases/");
  });
  // Agents sent a message where the person asked to hand off to an existing canvas, gave up on relative files and put a
  // canvas and a frame in one anchor.
  it("tells handing off from sending, how to give files and what one anchor holds", () => {
    const tools = registered().tools;
    const start = tools.get("doan_start_conversation")!.config.description, send = tools.get("doan_send_message")!.config.description;
    expect(start).toContain("whether the canvas is new or already existed");
    expect(send).toContain("To hand the work off to a canvas, even one that already exists, use doan_start_conversation");
    for (const description of [start, send]) {
      expect(description).toContain("files: paths absolute or relative to the project root");
      expect(description).toContain("{canvas: {path, id}} alone");
      expect(description).toContain("mode \"project\" with canvas");
    }
  });
  it("names the anchor shape when an anchor mixes a canvas with a frame", () => {
    const tools = registered().tools;
    for (const name of ["doan_start_conversation", "doan_send_message"]) {
      const schema = tools.get(name)!.config.inputSchema as unknown as { safeParse(value: unknown): { success: boolean; error?: { issues: { message: string }[] } } };
      const parsed = schema.safeParse({ root: "/repo", canvas: { path: ".doan/canvases/a.html" }, text: "Go", anchors: [{ canvas: { path: ".doan/canvases/b.html", id: "b" }, frame: { id: "f" } }] });
      expect(parsed.success).toBe(false);
      expect(parsed.error!.issues[0]!.message).toContain("{canvas: {path, id}} alone");
      expect(schema.safeParse({ root: "/repo", canvas: { path: ".doan/canvases/a.html" }, text: "Go", anchors: [{ canvas: { path: ".doan/canvases/b.html", id: "b" } }, { frame: { id: "f" } }] }).success).toBe(true);
    }
  });
});

// POSTMORTEM 2026-12-06: a path argument takes the forms its siblings take (relative to the project or absolute).
describe("the canvas path arguments of the document, export and Trash tools", () => {
  const path = ".doan/canvases/b.html";
  const setup = () => {
    const document = vi.fn(async (_root: string, at: string) => at === path ? { generation: "ABCDEF0123456789", fingerprint: "f" } : null);
    const inspect = vi.fn(async () => ({ ok: true })), trashInspect = vi.fn(async () => ({ kind: "ready", expectedState: "a".repeat(64) }));
    const h = registered({ entries: () => [{ path: "/repo", kind: "list", canvases: [{ path }] }], document, inspect, trash: { inspect: trashInspect } } as unknown as Partial<ControlHost>);
    h.operations.request.mockReturnValue({ operationId: "op", status: "accepted" });
    return { ...h, document, inspect, trashInspect };
  };
  it.each([path, `/repo/${path}`, `/repo/./.doan/canvases/x/../b.html`])("reads, inspects, exports and inspects for Trash %s as the listed canvas", async given => {
    const h = setup();
    expect((await call(h.tools.get("doan_get_document")!.handler, { root: "/repo", path: given })).structuredContent).toEqual({ data: { root: "/repo", path, generation: "ABCDEF0123456789", fingerprint: "f" } });
    expect((await call(h.tools.get("doan_inspect")!.handler, { root: "/repo", path: given, generation: "ABCDEF0123456789", selector: "h1" })).structuredContent).toEqual({ data: { ok: true } });
    expect(h.inspect).toHaveBeenCalledWith("/repo", path, "h1");
    await call(h.tools.get("doan_export")!.handler, { root: "/repo", path: given, format: "html" });
    expect(h.operations.request).toHaveBeenLastCalledWith(expect.anything(), { kind: "export", root: "/repo", path, format: "html" });
    expect((await call(h.tools.get("doan_inspect_trash")!.handler, { root: "/repo", paths: [given] })).structuredContent).toEqual({ items: [{ path, kind: "ready", expectedState: "a".repeat(64) }] });
    expect(h.trashInspect).toHaveBeenCalledWith({ root: "/repo", path });
    await call(h.tools.get("doan_trash_canvases")!.handler, { root: "/repo", targets: [{ path: given, expectedState: "a".repeat(64) }] });
    expect(h.operations.request).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind: "confirm_batch", resource: "canvas", targets: [expect.objectContaining({ id: path })] }), expect.any(Function));
  });
  it("names nothing for a path outside the project, and counts two spellings of one canvas as one", async () => {
    const h = setup();
    for (const given of ["/other/.doan/canvases/b.html", "../other/.doan/canvases/b.html"]) {
      expect((await call(h.tools.get("doan_get_document")!.handler, { root: "/repo", path: given })).structuredContent).toEqual({ status: "blocked", error: { code: "document_not_shown" } });
      expect((await call(h.tools.get("doan_export")!.handler, { root: "/repo", path: given, format: "html" })).structuredContent).toEqual({ status: "blocked", error: { code: "not_found" } });
    }
    expect((await call(h.tools.get("doan_trash_canvases")!.handler, { root: "/repo", targets: [{ path, expectedState: "a".repeat(64) }, { path: `/repo/${path}`, expectedState: "a".repeat(64) }] })).structuredContent).toEqual({ status: "blocked", error: { code: "state_changed" } });
  });
  it.each([
    ["doan_change_view", { document: "1-2", change: { kind: "command", command: "fit" } }, "view"],
    ["doan_change_selection", { document: "1-2", change: { kind: "clear" } }, "selection"],
    ["doan_capture_area", { document: "1-2", composerKey: "k" }, "capture"],
    ["doan_get_element_tree", { document: "1-2" }, "tree"],
    ["doan_copy_selection_text", { document: "1-2" }, "copy_text"],
    ["doan_read_selection_text", { document: "1-2" }, "read_text"],
    ["doan_locate", { document: "1-2", anchor: { frame: "hero" } }, "locate"],
    ["doan_open_new_composer", {}, "new_composer"],
  ] as const)("passes %s an absolute canvas path as the project-relative one the renderer compares", async (name, rest, kind) => {
    const h = setup();
    const result = await call(h.tools.get(name)!.handler, { root: "/repo", path: `/repo/${path}`, ...rest });
    expect(result.structuredContent, JSON.stringify(result.structuredContent)).toMatchObject({ operationId: "op" });
    expect(h.operations.request).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind, root: "/repo", path }));
  });
  it("controls the prototype run of an absolute canvas path", async () => {
    const control = vi.fn(() => true);
    const h = registered({ entries: () => [{ path: "/repo", kind: "list", canvases: [{ path }] }], prototype: { control, snapshot: () => null } } as unknown as Partial<ControlHost>);
    await call(h.tools.get("doan_change_prototype")!.handler, { root: "/repo", path: `/repo/${path}`, gen: 1, change: { kind: "reload" } });
    expect(control).toHaveBeenCalledWith({ root: "/repo", path, gen: 1 }, { kind: "reload" });
  });
  it("filters conversations, start drafts and canvases by an absolute canvas or folder path as by the relative one", async () => {
    const row = { conversationId: "c1", title: "Hero", provider: "codex", phase: "ended", lastActivityAt: "2026-12-07T00:00:00.000Z", canvas: { path, id: "b" } };
    const inspectStartDraft = vi.fn(() => null);
    const h = registered({ entries: () => [{ path: "/repo", kind: "list", canvases: [{ path, id: "b" }, { path: ".doan/ds/button.html", id: "button" }] }], fingerprint: async () => ({ fingerprint: "f" }),
      conversations: { list: () => [{ conversationId: "target" }], controlList: () => [row], inspectStartDraft } } as unknown as Partial<ControlHost>);
    for (const canvas of [path, `/repo/${path}`, "b"]) {
      const listed = (await call(h.tools.get("doan_list_conversations")!.handler, { root: "/repo", limit: 10, filter: { canvas } })).structuredContent;
      expect((listed.items as unknown[]).length, canvas).toBe(1);
    }
    await call(h.tools.get("doan_read_start_draft")!.handler, { root: "/repo", canvas: { path: `/repo/${path}` }, limit: 10 });
    expect(inspectStartDraft).toHaveBeenCalledWith("/repo", { path });
    for (const folder of [".doan/canvases", "/repo/.doan/canvases/"]) {
      const listed = (await call(h.tools.get("doan_list_canvases")!.handler, { root: "/repo", folder, limit: 10 })).structuredContent;
      expect((listed.items as { path: string }[]).map(item => item.path), folder).toEqual([path]);
    }
  });
  it("says each of them takes a path relative to the project or absolute", () => {
    const tools = registered().tools;
    for (const name of ["doan_list_conversations", "doan_read_start_draft", "doan_list_canvases", "doan_get_document", "doan_inspect", "doan_export", "doan_inspect_trash", "doan_trash_canvases", "doan_change_view", "doan_change_selection", "doan_capture_area", "doan_get_element_tree", "doan_copy_selection_text", "doan_read_selection_text", "doan_locate", "doan_open_new_composer", "doan_change_prototype"])
      expect(tools.get(name)!.config.description, name).toContain("relative to the project or absolute");
  });
});

describe("frame hierarchy in the canvas and prototype tools", () => {
  it("lists each frame's number and its parent's index in the same list, with no parent at top level", async () => {
    const frames = [{ id: "survey", number: "1" }, { id: "form", title: "Form", parent: 0, number: "1.1" }, { id: "done", parent: 1, number: "1.1.1" }, { id: "home", number: "2" }];
    const h = registered({ entries: () => [{ path: "/repo", kind: "list", canvases: [{ path: ".doan/canvases/a.html", id: "a", frames }] }], fingerprint: async () => ({ fingerprint: "f" }) } as unknown as Partial<ControlHost>);
    const listed = (await call(h.tools.get("doan_list_canvases")!.handler, { root: "/repo", limit: 10 })).structuredContent;
    expect((listed.items as { frames: unknown }[])[0]!.frames).toEqual(frames);
    expect(h.tools.get("doan_list_canvases")!.config.description).toMatch(/number is its hierarchical number \("2\.1"\); parent is its enclosing frame's index in the same frames list, absent at top level\./);
  });
  it("reads the prototype's frames with their board numbers and listed parents", async () => {
    const frames = [{ id: "form", size: "390x844", number: "2.1.3" }, { id: "done", size: "390x844", parent: 0, number: "2.1.3.1" }];
    const h = registered({ prototype: { snapshot: () => ({ frames, run: null }), control: () => false } } as unknown as Partial<ControlHost>);
    const read = (await call(h.tools.get("doan_get_prototype")!.handler, {})).structuredContent;
    expect((read.data as { frames: unknown }).frames).toEqual(frames);
    expect(h.tools.get("doan_get_prototype")!.config.description).toMatch(/number is the board's hierarchical number \("2\.1"\); parent is its nearest listed enclosing frame's index in frames, absent otherwise\./);
  });
});

describe("doan_change_sidebar", () => {
  const listed = [{ path: "/repo", kind: "list", canvases: [{ path: ".doan/ds/inputs/b.html" }] }, { path: "/reading", kind: "loading" }, { path: "/broken", kind: "notFound" }];
  const sidebar = (args: Record<string, unknown>) => {
    const { tools, operations } = registered({ entries: () => listed } as unknown as Partial<ControlHost>);
    return { operations, result: call(tools.get("doan_change_sidebar")!.handler, args) };
  };
  it("takes Collapse all alone without a root, and passes each field on as given", async () => {
    const collapse = sidebar({ collapseAll: true });
    await collapse.result;
    expect(collapse.operations.request).toHaveBeenCalledWith(expect.anything(), { kind: "sidebar", collapseAll: true });
    const move = sidebar({ root: "/repo", expanded: true, slot: 2, folders: { paths: [".doan/ds/missing"], open: true } });
    await move.result;
    // Folders are judged against the shown worktree in the renderer, not by main.
    expect(move.operations.request).toHaveBeenCalledWith(expect.anything(), { kind: "sidebar", root: "/repo", expanded: true, folders: { paths: [".doan/ds/missing"], open: true }, slot: 2 });
  });
  it("refuses Collapse all with expansion or folders, a change without a root, and a call with no change", async () => {
    for (const args of [{ collapseAll: true, root: "/repo", expanded: true }, { collapseAll: true, root: "/repo", folders: { paths: [".doan/ds/inputs"], open: false } }, { expanded: true }, { slot: 0 }, { root: "/repo" }, {}]) {
      const { result, operations } = sidebar(args);
      expect((await result).structuredContent, JSON.stringify(args)).toEqual({ status: "blocked", error: { code: "bad_request" } });
      expect(operations.request).not.toHaveBeenCalled();
    }
  });
  it("sorts a group or folder its root's list shows, by repo-relative path; the path is normalized before the renderer sees it", async () => {
    const ok = sidebar({ root: "/repo", sort: { path: "./.doan/ds/inputs/", order: "name" } });
    await ok.result;
    expect(ok.operations.request).toHaveBeenCalledWith(expect.anything(), { kind: "sidebar", root: "/repo", sort: { path: ".doan/ds/inputs", order: "name" } });
    for (const [args, code] of [
      [{ root: "/repo", sort: { path: "/repo/.doan/ds", order: "name" } }, "bad_request"],
      [{ root: "/repo", sort: { path: ".doan/ds/inputs/b.html", order: "name" } }, "bad_request"],
      [{ root: "/repo", sort: { path: ".doan/ds/../ds", order: "name" } }, "bad_request"],
      [{ root: "/repo", sort: { path: ".doan/ds/missing", order: "name" } }, "not_found"],
      [{ root: "/broken", sort: { path: ".doan/ds", order: "name" } }, "not_found"],
      [{ root: "/reading", sort: { path: ".doan/ds", order: "name" } }, "not_ready"],
      [{ root: "/nowhere", sort: { path: ".doan/ds", order: "name" } }, "project_not_open"],
    ] as const) {
      const { result, operations } = sidebar(args);
      expect((await result).structuredContent, JSON.stringify(args)).toEqual({ status: "blocked", error: { code } });
      expect(operations.request).not.toHaveBeenCalled();
    }
    expect(registered().tools.get("doan_change_sidebar")!.config.inputSchema.safeParse({ root: "/repo", sort: { path: ".doan/ds", order: "sideways" } }).success).toBe(false);
  });
  it("describes every refusal code and what each waitingFor asks of the agent, the final-place slot and where paths come from", () => {
    const description = registered().tools.get("doan_change_sidebar")!.config.description;
    for (const code of ["not_listed", "not_ready", "reorder_unavailable", "nothing_to_collapse", "ui_busy", "not_found"]) expect(description, code).toContain(code);
    for (const [waitingFor, step] of [["add_projects", "ask the person to finish"], ["project_settings", "ask the person to finish"], ["settings", "ask the person to leave"],
      ["dialog", "ask the person to close"], ["first_run", "ask the person to finish setup"], ["control", "try again after it ends"]] as const)
      expect(description, waitingFor).toMatch(new RegExp(`\\b${waitingFor} \\([^;.]*${step}`));
    // Still loading clears by itself; a problem project waits for the person.
    for (const [code, step] of [["not_ready", "try again shortly"], ["not_listed", "tell the person"]] as const)
      expect(description, code).toMatch(new RegExp(`\\b${code} \\([^)]*${step}`));
    expect(description).toContain("0-based place after the move");
    expect(description).toContain("doan_get_context's sidebar section");
    expect(description).toContain("{order, own}");
  });
  it("and doan_change_panels name each other", () => {
    const tools = registered().tools;
    expect(tools.get("doan_change_panels")!.config.description).toContain("use doan_change_sidebar");
    expect(tools.get("doan_change_sidebar")!.config.description).toContain("use doan_change_panels");
  });
});

describe("doan_get_context sidebar section", () => {
  it("returns the host's sidebar section in one call, and names it in the description", async () => {
    const section = { ready: true, cards: [], reorderable: false, collapsible: false };
    const { tools } = registered({ sidebar: () => section } as Partial<ControlHost>);
    const tool = tools.get("doan_get_context")!;
    expect((await call(tool.handler, { sections: ["sidebar"] })).structuredContent).toEqual({ data: { sidebar: section } });
    expect(tool.config.description).toContain("sidebar (each project card's roots, shown worktree, state, expansion, open folders and sort orders");
  });
  it("leaves sidebar state out of doan_get_view", () => {
    expect(registered().tools.get("doan_get_view")!.config.description).not.toContain("sidebar folders");
  });
});

// Settings > General's frame label switch (PRODUCT §5 item 2 'Frame labels'), read and changed only when asked.
describe("frame label preference", () => {
  it.each([true, false])("doan_change_preferences sends canvas.frameLabels=%s alone as a preferences patch", async frameLabels => {
    const { tools, operations } = registered();
    const tool = tools.get("doan_change_preferences")!;
    expect(tool.config.inputSchema.safeParse({ canvas: { frameLabels } }).success).toBe(true);
    await call(tool.handler, { canvas: { frameLabels } });
    expect(operations.request).toHaveBeenCalledWith(caller("default"), { kind: "preferences", patch: { canvas: { frameLabels } } });
  });
  it("doan_change_preferences takes only a boolean frameLabels in canvas, and names frame labels", () => {
    const tool = registered().tools.get("doan_change_preferences")!;
    for (const canvas of [{ frameLabels: "off" }, { grid: true }, { frameLabels: true, grid: true }, true]) expect(tool.config.inputSchema.safeParse({ canvas }).success, JSON.stringify(canvas)).toBe(false);
    expect(tool.config.description).toContain("frame labels");
  });
  it("doan_read_settings preferences include the switch, on for a file without it", async () => {
    const { tools } = registered({ settings: { preferences: () => parsePreferences(JSON.stringify({ v: 1 })) } } as unknown as Partial<ControlHost>);
    const result = await call(tools.get("doan_read_settings")!.handler, { sections: ["preferences"], limit: 12 });
    const json = (result.structuredContent.items as { json: string }[]).map(item => item.json).join("");
    expect(JSON.parse(json).preferences.canvas).toEqual({ frameLabels: true });
  });
});

describe("conversation search and wait", () => {
  const search = (events: unknown[], rows = 3) => {
    const read = vi.fn((_id: string) => ({ events }));
    const list = () => Array.from({ length: rows }, (_, i) => ({ conversationId: `c${i}`, title: "t" }));
    const { tools } = registered({ conversations: { list, read } } as unknown as Partial<ControlHost>);
    return { read, run: () => call(tools.get("doan_search_conversations")!.handler, { root: "/repo", kind: "transcript", query: "needle", limit: 12 }) };
  };
  it("stops reading histories once the matches pass the record limit", async () => {
    const { read, run } = search(Array.from({ length: 15_000 }, (_, seq) => ({ seq, type: "message.delta", text: "needle" })));
    expect((await run()).structuredContent).toEqual({ status: "blocked", error: { code: "result_limit" } });
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("stops once the matched records pass the byte limit", async () => {
    // Matches carry only a snippet, so the byte limit needs a long query's own length in each.
    const query = "n".repeat(500);
    const events = Array.from({ length: 9_000 }, (_, seq) => ({ seq, type: "message.delta", text: `${"x".repeat(200)}${query}${"y".repeat(2_000)}` }));
    const read = vi.fn((_id: string) => ({ events }));
    const list = () => Array.from({ length: 4 }, (_, i) => ({ conversationId: `c${i}`, title: "t" }));
    const { tools } = registered({ conversations: { list, read } } as unknown as Partial<ControlHost>);
    const result = await call(tools.get("doan_search_conversations")!.handler, { root: "/repo", kind: "transcript", query, limit: 12 });
    expect(result.structuredContent).toEqual({ status: "blocked", error: { code: "result_limit" } });
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("still names an unreadable history among the matches", async () => {
    const read = vi.fn((id: string) => { if (id === "c0") throw new Error("Invalid conversation event"); return { events: [{ seq: 1, type: "message.delta", text: "needle" }] }; });
    const { tools } = registered({ conversations: { list: () => [{ conversationId: "c0" }, { conversationId: "c1" }], read } } as unknown as Partial<ControlHost>);
    const result = await call(tools.get("doan_search_conversations")!.handler, { root: "/repo", kind: "transcript", query: "needle", limit: 12 });
    const items = result.structuredContent.items as { key: string; json: string }[];
    expect(items.map(item => item.key)).toEqual(["c0", "c1:1"]);
    expect(JSON.parse(items[0]!.json)).toEqual({ conversationId: "c0", error: "unreadable" });
  });
  const wait = (handler: Handler, args: Record<string, unknown> = {}) => call(handler, { root: "/repo", conversationId: "target", afterSeq: 4, timeoutMs: 5000, ...args });
  it("polls the last seq and reads the history only for its answer", async () => {
    const lastSeq = vi.fn().mockReturnValueOnce(4).mockReturnValueOnce(4).mockReturnValue(5);
    const read = vi.fn(() => ({ lastSeq: 5, turn: "streaming", tasks: [] })), list = vi.fn(() => []);
    const { tools } = registered({ conversations: { lastSeq, read, list } } as unknown as Partial<ControlHost>);
    expect((await wait(tools.get("doan_wait_conversation")!.handler)).structuredContent).toEqual({ data: { lastSeq: 5, turn: "streaming", tasks: [], changed: true } });
    expect(lastSeq.mock.calls).toEqual([["/repo", "target"], ["/repo", "target"], ["/repo", "target"]]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(list).not.toHaveBeenCalled();
  });
  it("refuses a conversation its project does not list", async () => {
    const { tools } = registered({ conversations: { lastSeq: () => null, read: vi.fn(), list: () => [] } } as unknown as Partial<ControlHost>);
    expect((await wait(tools.get("doan_wait_conversation")!.handler)).structuredContent).toEqual({ status: "blocked", error: { code: "conversation_not_found" } });
  });
});

describe("documents panel control", () => {
  const canvas = ".doan/canvases/a.html", doc = ".doan/canvases/a.spec.md";
  const listed = () => registered({ entries: () => [{ path: "/repo", kind: "list", canvases: [{ path: canvas, id: "a", url: "u", docs: [{ path: doc, title: "Spec", url: "d" }, { path: ".doan/canvases/gone.md", title: "gone.md", problem: "missing" }] }] }],
    fingerprint: async () => ({ fingerprint: "f" }) } as unknown as Partial<ControlHost>);

  it("doan_change_panels opens, closes and sizes the documents panel", async () => {
    const { tools, operations } = listed();
    operations.request.mockReturnValue({ operationId: "op", status: "completed" });
    await call(tools.get("doan_change_panels")!.handler, { documents: true, documentsWidth: 340 });
    expect(operations.request).toHaveBeenCalledWith(expect.anything(), { kind: "panels", documents: true, documentsWidth: 340 });
  });

  it("doan_change_panels shows an attached document by its path relative to the project or absolute", async () => {
    const { tools, operations } = listed();
    operations.request.mockReturnValue({ operationId: "op", status: "completed" });
    for (const given of [doc, `/repo/${doc}`]) await call(tools.get("doan_change_panels")!.handler, { root: "/repo", doc: given });
    expect(operations.request.mock.calls.map(c => c[1])).toEqual([{ kind: "panels", doc: { root: "/repo", path: doc } }, { kind: "panels", doc: { root: "/repo", path: doc } }]);
  });

  it("doan_change_panels refuses a document no canvas attaches, and doc without root", async () => {
    const { tools, operations } = listed();
    expect((await call(tools.get("doan_change_panels")!.handler, { root: "/repo", doc: ".doan/canvases/other.md" })).structuredContent).toEqual({ status: "blocked", error: { code: "doc_not_attached" } });
    expect((await call(tools.get("doan_change_panels")!.handler, { doc })).structuredContent).toMatchObject({ status: "blocked", error: { code: "bad_request" } });
    expect(operations.request).not.toHaveBeenCalled();
  });

  it("doan_list_canvases gives each canvas its documents as doan ls lists them, without the page URL", async () => {
    const { tools } = listed();
    const listedCanvases = (await call(tools.get("doan_list_canvases")!.handler, { root: "/repo", limit: 10 })).structuredContent;
    expect((listedCanvases.items as { docs?: unknown }[])[0]!.docs).toEqual([{ path: doc, title: "Spec" }, { path: ".doan/canvases/gone.md", title: "gone.md", problem: "missing" }]);
  });

  // Stage 2: documents carry their own unread marks; an inspected canvas's read proof covers its documents as inspected.
  it("doan_list_canvases lists a document's mark and counts it as unread; doan_mark_read marks its documents at the inspected content", async () => {
    const markCanvas = vi.fn(async () => "marked");
    const docFingerprint = vi.fn(async (_root: string, path: string) => path === doc ? "sha256:d" : null);
    const { tools, operations } = registered({ entries: () => [{ path: "/repo", kind: "list", canvases: [
      { path: canvas, id: "a", url: "u", docs: [{ path: doc, title: "Spec", url: "d", unseen: "changed" }, { path: ".doan/canvases/gone.md", title: "gone.md", problem: "missing" }] },
      { path: ".doan/canvases/b.html", id: "b", url: "v" },
    ] }], fingerprint: async () => ({ fingerprint: "f" }), markCanvas, docFingerprint } as unknown as Partial<ControlHost>);
    const unread = (await call(tools.get("doan_list_canvases")!.handler, { root: "/repo", unread: true, limit: 10 })).structuredContent as { items: { path: string; readToken?: string; docs?: unknown }[] };
    expect(unread.items.map(item => item.path)).toEqual([canvas]);
    expect(unread.items[0]!.docs).toEqual([{ path: doc, title: "Spec", unseen: "changed" }, { path: ".doan/canvases/gone.md", title: "gone.md", problem: "missing" }]);
    operations.run.mockImplementation(async (_caller: unknown, run: () => Promise<unknown>) => run());
    await call(tools.get("doan_mark_read")!.handler, { root: "/repo", resource: "canvas", targets: [{ id: "a", readToken: unread.items[0]!.readToken }] });
    expect(markCanvas).toHaveBeenCalledWith("/repo", canvas, "f", [{ path: doc, fingerprint: "sha256:d" }]);
    expect(tools.get("doan_mark_read")!.config.description).toContain("documents");
    expect(tools.get("doan_list_canvases")!.config.description).toContain("unseen?");
    expect(tools.get("doan_list_canvases")!.config.description).toMatch(/unread.*document/);
  });

  it("descriptions tell the documents panel's markdown documents from a canvas load", () => {
    const { tools } = registered();
    expect(tools.get("doan_change_panels")!.config.description).toContain("documents panel");
    expect(tools.get("doan_change_panels")!.config.description).toContain("never opens a canvas");
    expect(tools.get("doan_get_view")!.config.description).toContain("documentsWidth");
    expect(tools.get("doan_get_view")!.config.description).not.toContain("bound canvas document");
    expect(tools.get("doan_set_hidden_ui")!.config.description).toContain("documents panel");
    expect(tools.get("doan_list_canvases")!.config.description).toContain("docs");
    for (const name of ["doan_change_view", "doan_change_selection", "doan_copy_selection_text", "doan_read_selection_text", "doan_locate"]) {
      expect(tools.get(name)!.config.description, name).not.toMatch(/shown document\b/);
    }
  });
});

describe("doan_change_panels refusal codes", () => {
  it("declares every refusal its description names", () => {
    const description = registered().tools.get("doan_change_panels")!.config.description;
    for (const code of ["doc_not_attached", "canvas_page_unavailable"]) {
      expect(description).toContain(code);
      expect(CONTROL_FAILURE_CODES.has(code), code).toBe(true);
    }
  });
});

// The project image through the Project Settings workflow (doan_change_project_config thumbnail_set / thumbnail_clear).
describe("project image control", () => {
  const CONFIG = { kind: "config", root: "/repo", tokenCss: "", serve: [], changed: false };
  const IMAGE = { kind: "available", root: "/main", path: "/main/.doan/thumbnail.png" };
  const host = (hash: string | undefined, imagePath = vi.fn((_root: string, path: string) => path.startsWith("/") ? path : `/repo/${path}`)) => ({
    entries: () => [{ path: "/repo", kind: "list", projectImage: { ...IMAGE, ...(hash ? { hash } : {}) } }],
    settings: { config: vi.fn(async () => CONFIG) }, attachments: { imagePath },
  }) as unknown as Partial<ControlHost>;
  const read = async (hash: string | undefined) => {
    const { tools } = registered(host(hash));
    const result = (await call(tools.get("doan_read_project_config")!.handler, { root: "/repo", limit: 12 })).structuredContent;
    return JSON.parse((result.items as { json: string }[]).map(record => record.json).join("")) as { thumbnail: unknown; expectedState: string };
  };

  it("reads whether the project image is there and where it is", async () => {
    expect((await read("h1")).thumbnail).toEqual({ present: true, path: "/main/.doan/thumbnail.png" });
    expect((await read(undefined)).thumbnail).toEqual({ present: false, path: "/main/.doan/thumbnail.png" });
  });

  it("counts the image in expectedState, so a change made meanwhile is state_changed", async () => {
    const before = (await read("h1")).expectedState;
    expect((await read("h2")).expectedState).not.toBe(before);
    const { tools, operations } = registered(host("h2"));
    expect((await call(tools.get("doan_change_project_config")!.handler, { root: "/repo", expectedState: before, change: { kind: "thumbnail_clear" } })).structuredContent)
      .toEqual({ status: "blocked", error: { code: "state_changed" } });
    expect(operations.request).not.toHaveBeenCalled();
  });

  it("sends the checked, resolved path and checks it again when the page starts the write", async () => {
    const expectedState = (await read("h1")).expectedState, imagePath = vi.fn((_root: string, path: string) => path.startsWith("/") ? path : `/repo/${path}`);
    const { tools, operations } = registered(host("h1", imagePath));
    operations.request.mockReturnValue({ operationId: "op", status: "accepted" });
    await call(tools.get("doan_change_project_config")!.handler, { root: "/repo", expectedState, change: { kind: "thumbnail_set", path: "art/cover.png" } });
    expect(imagePath).toHaveBeenCalledExactlyOnceWith("/repo", "art/cover.png");
    const [, action, execute, afterTurn, admit] = operations.request.mock.calls[0]! as [unknown, unknown, unknown, boolean, () => void];
    expect(action).toEqual({ kind: "project_config", root: "/repo", expectedState, change: { kind: "thumbnail_set", path: "/repo/art/cover.png" } });
    expect(execute).toBeUndefined(); expect(afterTurn).toBe(true);
    admit();
    expect(imagePath).toHaveBeenLastCalledWith("/repo", "/repo/art/cover.png");
    imagePath.mockImplementation(() => { throw new Error("file_link"); });
    expect(admit).toThrow("file_link");
  });

  it("clears without a path", async () => {
    const expectedState = (await read("h1")).expectedState;
    const { tools, operations } = registered(host("h1"));
    operations.request.mockReturnValue({ operationId: "op", status: "accepted" });
    await call(tools.get("doan_change_project_config")!.handler, { root: "/repo", expectedState, change: { kind: "thumbnail_clear" } });
    expect(operations.request.mock.calls[0]![1]).toEqual({ kind: "project_config", root: "/repo", expectedState, change: { kind: "thumbnail_clear" } });
    expect(operations.request.mock.calls[0]![4]).toBeUndefined();
  });

  it.each(["file_outside_project", "file_withheld", "file_link", "file_missing", "file_unreadable", "image_unsupported"])("refuses a path the check refuses as %s, before any request", async code => {
    const expectedState = (await read("h1")).expectedState;
    const { tools, operations } = registered(host("h1", vi.fn(() => { throw new Error(code); })));
    expect((await call(tools.get("doan_change_project_config")!.handler, { root: "/repo", expectedState, change: { kind: "thumbnail_set", path: "x.png" } })).structuredContent)
      .toEqual({ status: "blocked", error: { code } });
    expect(operations.request).not.toHaveBeenCalled();
  });

  it.each([{ kind: "unavailable", reason: "mainNotSetUp", main: "/main" }, { kind: "unavailable", reason: "mainEmpty" }, undefined])("refuses a project image change at once when the image cannot change (%o)", async projectImage => {
    const imagePath = vi.fn();
    const unavailable = { entries: () => [{ path: "/repo", kind: "list", ...(projectImage ? { projectImage } : {}) }], settings: { config: vi.fn(async () => CONFIG) }, attachments: { imagePath } } as unknown as Partial<ControlHost>;
    const { tools, operations } = registered(unavailable);
    const read = (await call(tools.get("doan_read_project_config")!.handler, { root: "/repo", limit: 12 })).structuredContent;
    const expectedState = (JSON.parse((read.items as { json: string }[]).map(record => record.json).join("")) as { expectedState: string }).expectedState;
    for (const change of [{ kind: "thumbnail_set", path: "cover.png" }, { kind: "thumbnail_clear" }])
      expect((await call(tools.get("doan_change_project_config")!.handler, { root: "/repo", expectedState, change })).structuredContent).toEqual({ status: "blocked", error: { code: "image_unavailable" } });
    expect(imagePath).not.toHaveBeenCalled(); expect(operations.request).not.toHaveBeenCalled();
  });

  it("says to use it only when the person asks, which files it takes, and where the image goes", () => {
    const { tools } = registered();
    const change = tools.get("doan_change_project_config")!.config.description;
    expect(change).toContain("Only when the person asks for a project image");
    expect(change).toContain("PNG, JPEG, WebP or GIF");
    expect(change).toContain("inside the project or its linked sources");
    expect(change).toContain("relative to the project or absolute");
    expect(change).toContain(".doan/thumbnail.png");
    for (const code of ["file_outside_project", "file_withheld", "file_link", "file_missing", "file_unreadable", "image_unsupported", "image_unavailable"]) expect(change).toContain(code);
    expect(tools.get("doan_read_project_config")!.config.description).toContain("project image");
  });
});
