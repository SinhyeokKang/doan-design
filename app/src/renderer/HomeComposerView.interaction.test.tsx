import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { authStatus } from "../main/agentAuth/state";
import type { AccountIdentity, AuthState, AuthStatusDto, Provider, ToolFacts } from "../main/agentAuth/types";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { Anchor } from "../main/conversation/types";
import { textSegments, type FieldSegment } from "./anchorField";
import { CANVAS_CHIP_SENDING } from "./canvasChip";
import { beginCanvasDrag, CANVAS_DRAG_TYPE, chipComposer, endCanvasDrag } from "./canvasChipDrag";
import * as Parts from "./ComposerParts";
import { tabKey } from "./ComposerParts";
import { modelsKey } from "./dockedSupport";
import { emptyComposer, forgetHomeStarts, HeroComposer, pasteAction, slashKey, type ComposerMemory, type HeroComposerProps } from "./HomeComposerView";
import type { PresetListReply, PresetSummary } from "./homeComposer";
import type { LastRequest } from "./homeConversations";

// Hooks run as plain state so the component's own handlers can be called (ShellSidebar.interaction.test.tsx).
const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, refCursor: 0, effects: [] as (() => unknown)[], deps: [] as (unknown[] | undefined)[], redraw: () => {} }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useId: () => "id",
  // Effects run on demand; their dependency lists are kept so a test can run only those React would (runChanged).
  useEffect: (effect: () => unknown, deps?: unknown[]) => { hooks.effects.push(effect); hooks.deps.push(deps); },
  useLayoutEffect: () => {},
  useImperativeHandle: () => {},
  useReducer: () => [0, hooks.redraw],
  useRef: (value: unknown) => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; },
  useState: (value: unknown) => { const index = hooks.cursor++; if (!(index in hooks.states)) hooks.states[index] = typeof value === "function" ? (value as () => unknown)() : value; return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? (next as (v: unknown) => unknown)(hooks.states[index]) : next; }]; },
}));

const FACTS: ToolFacts = { cli: "found", version: "supported", tools: "ready" };
const ACCOUNT: AccountIdentity = { id: "acct", workspace: "org", email: "ada@example.com" };
function dto(provider: Provider): AuthStatusDto {
  const state: AuthState = { provider, generation: 1, verified: true, expired: false, connection: { provider, connectionId: "c", profile: provider, account: ACCOUNT }, attempt: null, error: null, phase: "connected" };
  return authStatus(state, FACTS, 1);
}
const AUTH: AuthSnapshot = { revision: 1, providers: [dto("claude")] };
const PRESETS: PresetSummary[] = [["context", "Gather design context", "start"], ["shape", "Shape a first screen", "start"], ["critique", "Critique the design", "review"], ["harden", "Harden for real conditions", "content"], ["polish", "Polish the details", "refine"]]
  .map(([id, title, group]) => ({ id: id!, title: title!, description: `About ${id}.`, scope: `${id} scope`, group: group! }));
const LISTED: PresetListReply = { v: 1, ok: true, result: { version: "1", presets: PRESETS } };
const row = (name: string): CanvasRow => ({ path: `.doan/canvases/${name}.html`, id: name, url: "u" });
const ENTRY: FolderEntry = { kind: "list", path: "/code/doan-design", servedRev: 0, canvases: [row("doan-onboarding")], git: { common: "/code/doan-design/.git", main: "/code/doan-design", branch: "main", worktrees: [] } };

let doan: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.deps = [];
  doan = {
    listConversationSkills: vi.fn(async () => ({ skills: [] })),
    onAgentAuth: vi.fn(() => () => {}), listConversationModels: vi.fn(async () => ({ models: [] })), designSkills: { list: vi.fn(async () => LISTED) } as never,
    addAttachmentFiles: vi.fn(async (files: File[]) => files.map(file => ({ ok: true, attachment: { id: `id-${file.name}`, name: file.name, size: file.size, kind: "file", path: `/Users/ada/${file.name}`, pasted: false } }))),
    addPastedImage: vi.fn(async () => ({ ok: true, attachment: { id: "pasted", name: "pasted.png", size: 10, kind: "image", path: "/u/pasted.png", pasted: true } })),
    addPastedText: vi.fn(async (_text: string, meta: { lines: number; excerpt: string }) => ({ ok: true, attachment: { id: "text-id", name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file", path: "/u/pasted-text-2026-11-24T08-20-00-000Z.txt", size: 1000, pasted: true, ...meta } })),
    removeAttachment: vi.fn(async () => true), chooseAttachments: vi.fn(async () => []), addDroppedFiles: vi.fn(async () => {}), addProjects: vi.fn(),
    // Pasted test files are page-made (no disk path) unless a test says otherwise.
    droppedPath: vi.fn(() => null),
    takeStartDraft: vi.fn(async () => null), attachmentsFromPaths: vi.fn(async () => []),
  };
  vi.stubGlobal("window", { doan });
  vi.stubGlobal("queueMicrotask", (run: () => void) => run());
  // A focused window: the activation hand-off focuses once and waits for nothing.
  vi.stubGlobal("document", { hasFocus: () => true, querySelectorAll: () => [] });
});
afterEach(() => vi.unstubAllGlobals());

// The composer's own primitives are drawn in place, so their elements and handlers are found directly; any other component
// stays an element with its props.
const PRIMITIVES = new Set<unknown>(Object.values(Parts));
function expand(type: unknown, props: Record<string, unknown>): ReactNode {
  if (typeof type === "function") return (type as (p: unknown) => ReactNode)(props);
  return (type as { render(p: unknown, ref: unknown): ReactNode }).render(props, props.ref ?? null);
}
function elements(node: ReactNode): Record<string, unknown>[] {
  return Children.toArray(node).flatMap(child => {
    if (!isValidElement<{ children?: ReactNode; [key: string]: unknown }>(child)) return [];
    // The field's own props (value, onChange, readOnly, onInput) are kept beside the element it draws.
    if (PRIMITIVES.has(child.type)) return [...(child.type === Parts.ComposerField ? [child.props] : []), ...elements(expand(child.type, child.props))];
    return [child.props, ...elements(child.props.children)];
  });
}
function setup(memory: Partial<ComposerMemory> = {}, props: Partial<HeroComposerProps> = {}) {
  const box = { current: { ...emptyComposer(), auth: AUTH, presets: LISTED, ...memory } };
  const start = vi.fn(async (_request: unknown, _last: unknown) => ({ ok: true } as const));
  const all: HeroComposerProps = { entries: [ENTRY], homeDirectory: null, shellProjects: {}, loaded: null, select: null, prefs: {}, memory: box, working: new Set(), restore: null, greeting: "Where should we start?", start, addProjects: vi.fn(), openSettings: vi.fn(), ...props };
  const render = () => { hooks.cursor = 0; hooks.refCursor = 0; hooks.effects = []; hooks.deps = []; return elements(HeroComposer(all)); };
  return { box, start, render, props: all };
}
const find = (tree: Record<string, unknown>[], test: (props: Record<string, unknown>) => boolean) => { const found = tree.find(test); if (!found) throw new Error("not found"); return found; };
const field = (tree: Record<string, unknown>[]) => find(tree, props => props["aria-label"] === "Message");
// ComposerField's props: its value as segments, onChange, readOnly and onInput.
const input = (tree: Record<string, unknown>[]) => find(tree, props => typeof props.onKey === "function" && "value" in props);
const key = (name: string, extra: Record<string, unknown> = {}) => ({ key: name, shiftKey: false, keyCode: 0, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), ...extra });
const call = (props: Record<string, unknown>, handler: string, event: unknown) => (props[handler] as (event: unknown) => void)(event);

test("/ at the start opens a combobox on the field; arrows move, Enter picks and clears /query, focus stays in the field", () => {
  const { box, render } = setup({ segments: textSegments("/c") });
  let tree = render();
  const textarea = field(tree);
  expect(textarea).toMatchObject({ role: "combobox", "aria-expanded": true, "aria-controls": "id-slash", "aria-autocomplete": "list", "aria-activedescendant": "id-s-0" });
  const focus = vi.fn();
  hooks.refs[0]!.current = { focus };
  const down = key("ArrowDown");
  call(textarea, "onKeyDown", down);
  expect(down.preventDefault).toHaveBeenCalled();
  tree = render();
  expect(field(tree)["aria-activedescendant"]).toBe("id-s-1");
  call(field(render()), "onKeyDown", key("Enter"));
  expect(box.current.preset?.id).toBe("critique");
  expect(box.current.segments).toEqual(textSegments(""));
  expect(focus).toHaveBeenCalled();
});

test("a preset read that fails, or an older CLI, shows its notice on the panel surface: the popover is glass over Home's gradient", () => {
  const older = { v: 1, ok: false, error: { code: "usage_error", message: "unknown command", nextSteps: [] } } as unknown as PresetListReply;
  const failed = { v: 1, ok: false, error: { code: "cli_error", reason: "failed", message: "The doan CLI stopped without a result.", nextSteps: [] } } as unknown as PresetListReply;
  const notice = (presets: PresetListReply) => find(setup({ segments: textSegments("/"), presets }).render(), props => typeof props.className === "string" && props.className.startsWith("doan-notice"));
  expect(notice(older).className).toBe("doan-notice doan-panel");
  expect(notice(failed).className).toBe("doan-notice error doan-panel");
});

test("Enter while an IME composes neither picks a preset nor sends", () => {
  const { box, start, render } = setup({ segments: textSegments("/cri") });
  call(field(render()), "onKeyDown", key("Enter", { nativeEvent: { isComposing: true } }));
  expect(box.current.preset).toBeNull();
  const plain = setup({ segments: textSegments("안녕") });
  call(field(plain.render()), "onKeyDown", key("Enter", { keyCode: 229 }));
  expect(start).not.toHaveBeenCalled();
  expect(plain.start).not.toHaveBeenCalled();
});

test("Escape closes the / list and it does not open again until the field is empty; Tab closes it too", () => {
  const { box, render } = setup({ segments: textSegments("/cri") });
  const escape = key("Escape");
  call(field(render()), "onKeyDown", escape);
  expect(escape.preventDefault).toHaveBeenCalled();
  expect(field(render()).role).toBe("textbox");
  box.current = { ...box.current, segments: textSegments("/crit") };
  expect(field(render()).role).toBe("textbox");
  box.current = { ...box.current, segments: textSegments("") };
  render(); for (const effect of hooks.effects) effect();
  box.current = { ...box.current, segments: textSegments("/") };
  expect(field(render()).role).toBe("combobox");
  const tab = key("Tab");
  call(field(render()), "onKeyDown", tab);
  expect(tab.preventDefault).not.toHaveBeenCalled();
  expect(field(render()).role).toBe("textbox");
  expect(slashKey("Tab", 0, 2, false)).toEqual({ kind: "close", dismiss: true });
});

test("group tabs move with ←/→ and wrap; other keys leave them", () => {
  const keys = ["suggested", "start", "review"];
  expect(tabKey(keys, "start", "ArrowRight")).toBe("review");
  expect(tabKey(keys, "suggested", "ArrowLeft")).toBe("review");
  expect(tabKey(keys, "start", "ArrowDown")).toBeNull();
});

test("× removes a chip, announces it and hands focus to the next chip's ×, or the field", () => {
  const attachments = ["a.pdf", "b.pdf"].map(name => ({ key: name, id: `id-${name}`, name, kind: "file" as const, pasted: false, status: "ready" as const, size: 10, path: `/u/${name}` }));
  const { box, render } = setup({ attachments });
  const tree = render();
  const focusNext = vi.fn();
  (hooks.refs.find(ref => Array.isArray(ref.current))!.current as unknown[])[0] = { focus: focusNext };
  call(find(tree, props => props["aria-label"] === "Remove a.pdf"), "onClick", {});
  expect(doan.removeAttachment).toHaveBeenCalledWith("id-a.pdf");
  expect(box.current.attachments.map(a => a.name)).toEqual(["b.pdf"]);
  expect(focusNext).toHaveBeenCalled();
  render();
  expect(hooks.states.includes("Removed a.pdf")).toBe(true);
});

test("Backspace at the start of an empty field removes the preset chip first, then the last attachment", () => {
  const attachments = [{ key: "a", id: "id-a", name: "a.pdf", kind: "file" as const, pasted: false, status: "ready" as const, size: 10, path: "/u/a.pdf" }];
  const { box, render } = setup({ attachments, preset: PRESETS[2]! });
  render();
  hooks.refs[0]!.current = { caretAtStart: () => true, focus: vi.fn() };
  const first = key("Backspace");
  call(field(render()), "onKeyDown", first);
  expect(first.preventDefault).toHaveBeenCalled();
  expect(box.current.preset).toBeNull();
  call(field(render()), "onKeyDown", key("Backspace"));
  expect(box.current.attachments).toEqual([]);
  expect(hooks.states.includes("Removed a.pdf")).toBe(true);
});

test("Cmd+V: text pastes as text, Finder files attach by path, an image alone attaches as a pasted image", async () => {
  expect(pasteAction("Hello", [])).toBe("text");
  expect(pasteAction("brief.pdf", [{ name: "brief.pdf", type: "application/pdf" }])).toBe("files");
  expect(pasteAction("", [{ name: "image.png", type: "image/png" }])).toBe("files");
  const { box, render } = setup();
  const text = { preventDefault: vi.fn(), clipboardData: { files: [], types: ["text/plain"], getData: () => "Hello" } };
  call(field(render()), "onPaste", text);
  expect(text.preventDefault).not.toHaveBeenCalled();
  const finder = new File(["x"], "brief.pdf", { type: "application/pdf" });
  const files = { preventDefault: vi.fn(), clipboardData: { files: [finder], getData: () => "brief.pdf" } };
  call(field(render()), "onPaste", files);
  expect(files.preventDefault).toHaveBeenCalled();
  expect(doan.addAttachmentFiles).toHaveBeenCalledWith([finder]);
  await vi.waitFor(() => expect(box.current.attachments.map(a => a.status)).toEqual(["ready"]));
  doan.addAttachmentFiles!.mockResolvedValueOnce([{ ok: false, name: "image.png", error: "not_found" }]);
  const shot = new File(["png"], "image.png", { type: "image/png" });
  call(field(render()), "onPaste", { preventDefault: vi.fn(), clipboardData: { files: [shot], getData: () => "" } });
  await vi.waitFor(() => expect(doan.addPastedImage).toHaveBeenCalled());
  await vi.waitFor(() => expect(box.current.attachments.at(-1)).toMatchObject({ id: "pasted", pasted: true, status: "ready" }));
});

// A copied folder named like an image comes with File.type image/png and can't be read as bytes; when main no longer
// finds it, the paste must settle as not found instead of leaving every chip of the batch checking.
test("Cmd+V of a Finder folder named x.png that main no longer finds settles as not found, and its batch still settles", async () => {
  const { box, render } = setup();
  const folder = new File([""], "x.png", { type: "image/png" }), file = new File(["x"], "brief.pdf", { type: "application/pdf" });
  Object.defineProperty(folder, "arrayBuffer", { value: () => Promise.reject(new DOMException("A requested file or directory could not be found", "NotFoundError")) });
  doan.addAttachmentFiles!.mockResolvedValueOnce([
    { ok: false, name: "x.png", error: "not_found" },
    { ok: true, attachment: { id: "f", name: "brief.pdf", kind: "file", size: 1, path: "/Users/ada/brief.pdf", pasted: false } },
  ]);
  (doan.addPastedImage as ReturnType<typeof vi.fn>).mockClear();
  call(field(render()), "onPaste", { preventDefault: vi.fn(), clipboardData: { files: [folder, file], getData: () => "" } });
  await vi.waitFor(() => expect(box.current.attachments).toEqual([expect.objectContaining({ id: "f", kind: "file", status: "ready" })]));
  expect(box.current.notice?.text).toBe("x.png wasn’t found, so it wasn’t attached.");
  expect(doan.addPastedImage).not.toHaveBeenCalled();
});

// Only a page-made image (a copied screenshot, no disk path) falls back to a pasted image. A Finder item main no longer
// finds keeps main's answer, without its bytes being read, so a vanished large photo is not "Pasted image is too large".
test("Cmd+V of a Finder image that main no longer finds settles as not found without being read as a pasted image", async () => {
  const { box, render } = setup();
  const photo = new File(["png"], "photo.png", { type: "image/png" }), file = new File(["x"], "brief.pdf", { type: "application/pdf" });
  Object.defineProperty(photo, "size", { value: 60 * 1024 * 1024 });
  const read = vi.fn(async () => new ArrayBuffer(8)); Object.defineProperty(photo, "arrayBuffer", { value: read });
  doan.droppedPath!.mockImplementation((f: File) => `/Users/ada/${f.name}`);
  doan.addAttachmentFiles!.mockResolvedValueOnce([
    { ok: false, name: "photo.png", error: "not_found" },
    { ok: true, attachment: { id: "f", name: "brief.pdf", kind: "file", size: 1, path: "/Users/ada/brief.pdf", pasted: false } },
  ]);
  call(field(render()), "onPaste", { preventDefault: vi.fn(), clipboardData: { files: [photo, file], getData: () => "" } });
  await vi.waitFor(() => expect(box.current.attachments).toEqual([expect.objectContaining({ id: "f", kind: "file", status: "ready" })]));
  expect(box.current.notice?.text).toBe("photo.png wasn’t found, so it wasn’t attached.");
  expect(read).not.toHaveBeenCalled();
  expect(doan.addPastedImage).not.toHaveBeenCalled();
});

test("a folder dropped on the composer attaches as a folder chip beside a file and never reaches the window's project drop", async () => {
  const { box, render } = setup();
  const composer = find(render(), props => props.className === "composer");
  const folder = new File([""], "designs"), file = new File(["x"], "brief.pdf");
  doan.addAttachmentFiles!.mockResolvedValueOnce([
    { ok: true, attachment: { id: "d", name: "designs", kind: "directory", path: "/Users/ada/designs", pasted: false } },
    { ok: true, attachment: { id: "f", name: "brief.pdf", kind: "file", size: 1, path: "/Users/ada/brief.pdf", pasted: false } },
  ]);
  const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { types: ["Files"], files: [folder, file], items: [{ kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }) }, { kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }) }] } };
  call(composer, "onDrop", event);
  expect(event.stopPropagation).toHaveBeenCalled();
  expect(event.preventDefault).toHaveBeenCalled();
  expect(doan.addDroppedFiles).not.toHaveBeenCalled();
  expect(doan.addAttachmentFiles).toHaveBeenCalledWith([folder, file]);
  await vi.waitFor(() => expect(box.current.attachments).toEqual([
    expect.objectContaining({ id: "d", name: "designs", kind: "directory", status: "ready", path: "/Users/ada/designs" }),
    expect.objectContaining({ id: "f", name: "brief.pdf", kind: "file", status: "ready", size: 1 }),
  ]));
  expect(box.current.attachments[0]).not.toHaveProperty("size");
  expect(box.current.notice ?? null).toBeNull();
});

test("a dropped item main refuses as neither file nor folder is named, and the folder beside it stays", async () => {
  const { box, render } = setup();
  const composer = find(render(), props => props.className === "composer");
  doan.addAttachmentFiles!.mockResolvedValueOnce([
    { ok: false, name: "pipe", error: "not_file" },
    { ok: true, attachment: { id: "d", name: "designs", kind: "directory", path: "/Users/ada/designs", pasted: false } },
  ]);
  call(composer, "onDrop", { preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { types: ["Files"], files: [new File([""], "pipe"), new File([""], "designs")], items: [] } });
  await vi.waitFor(() => expect(box.current.attachments.map(a => a.name)).toEqual(["designs"]));
  expect(box.current.notice?.text).toBe("pipe isn’t a file or folder, so it wasn’t attached.");
});

test("dragging files over the composer shows the drop target and stops the window overlay", () => {
  const { render } = setup();
  const composer = find(render(), props => props.className === "composer");
  const enter = { preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { types: ["Files"] } };
  call(composer, "onDragEnter", enter);
  expect(enter.stopPropagation).toHaveBeenCalled();
  expect(render().some(props => props.className === "drop-target")).toBe(true);
});

test("Send starts the composed request; a refusal keeps the draft and shows the code's wording; a moved file marks its chip", async () => {
  const attachments = [{ key: "a", id: "id-a", name: "a.pdf", kind: "file" as const, pasted: false, status: "ready" as const, size: 10, path: "/u/a.pdf" }];
  const { box, start, render } = setup({ segments: textSegments("Critique the doan-onboarding canvas."), preset: PRESETS[2]!, attachments });
  start.mockResolvedValueOnce({ error: "not_logged_in" } as never);
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect(start.mock.calls[0]![0]).toEqual({ root: "/code/doan-design", mode: "newDesign", runtime: "claude", text: "Use the Doan design preset `critique` (Critique the design).\n\nCritique the doan-onboarding canvas.", attachments: [{ id: "id-a" }] });
  await vi.waitFor(() => expect(box.current.notice?.text).toBe("Couldn’t start with Claude Code: its sign-in has expired. Choose another agent."));
  expect(box.current.segments).toEqual(textSegments("Critique the doan-onboarding canvas."));
  start.mockResolvedValueOnce({ error: "attachment_missing", missing: ["id-a"] } as never);
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(box.current.attachments[0]?.status).toBe("missing"));
  start.mockResolvedValueOnce({ ok: true });
  box.current = { ...box.current, attachments: [] };
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(box.current).toMatchObject({ segments: textSegments(""), preset: null, attachments: [] }));
});

test("Edit on Home asks before replacing a different draft, and fills an empty one at once", () => {
  const last: LastRequest = { root: "/code/doan-design", segments: textSegments("Polish it."), preset: null, attachments: [], provider: "claude", model: null, effort: null };
  const busy = setup({ segments: textSegments("Another idea") }, { restore: { request: last, seq: 1 } });
  busy.render(); for (const effect of hooks.effects) effect();
  expect(hooks.states.some(state => (state as { title?: string } | null)?.title === "Replace your draft?")).toBe(true);
  expect(busy.box.current.segments).toEqual(textSegments("Another idea"));
  // Its two actions take the default size, as every confirmation does.
  const shown = busy.render(), actions = shown.slice(shown.findIndex(props => props.className === "doan-dialog-actions") + 1).filter(props => props.className === "doan-button");
  expect(actions.length).toBeGreaterThanOrEqual(2);
  expect(actions.slice(0, 2).map(props => props["data-ui-size"])).toEqual([undefined, undefined]);
  const empty = setup({}, { restore: { request: last, seq: 1 } });
  empty.render(); for (const effect of hooks.effects) effect();
  expect(empty.box.current.segments).toEqual(textSegments("Polish it."));
  // The same request is not applied again on a later visit.
  empty.box.current = { ...empty.box.current, segments: textSegments("") };
  empty.render(); for (const effect of hooks.effects) effect();
  expect(empty.box.current.segments).toEqual(textSegments(""));
});

// Home's Replace your draft? is an alertdialog named by its title and described by its body, as the other
// confirmations (POSTMORTEM 2026-10-30: focus guards find a confirmation by this role).
test("Home's Replace your draft? is an alertdialog named by its title and described by its body", () => {
  const last: LastRequest = { root: "/code/doan-design", segments: textSegments("Polish it."), preset: null, attachments: [], provider: "claude", model: null, effort: null };
  const busy = setup({ segments: textSegments("Another idea") }, { restore: { request: last, seq: 1 } });
  busy.render(); for (const effect of hooks.effects) effect();
  const shown = busy.render();
  const dialog = find(shown, props => typeof props.className === "string" && props.className.startsWith("doan-dialog ") && typeof props.onCancel === "function");
  expect(dialog.role).toBe("alertdialog");
  expect(dialog["aria-label"]).toBeUndefined();
  const title = find(shown, props => props.className === "doan-dialog-title"), body = find(shown, props => String(props.className).startsWith("doan-dialog-description"));
  expect(typeof dialog["aria-labelledby"]).toBe("string");
  expect(title.id).toBe(dialog["aria-labelledby"]);
  expect(typeof dialog["aria-describedby"]).toBe("string");
  expect(body.id).toBe(dialog["aria-describedby"]);
});

// Escape is Keep draft, as on every other modal: the confirmation closes and focus goes back to the field.
test("Escape in Home's Replace your draft? runs Keep draft: the draft stays and focus returns to the field", () => {
  const last: LastRequest = { root: "/code/doan-design", segments: textSegments("Polish it."), preset: null, attachments: [], provider: "claude", model: null, effort: null };
  const busy = setup({ segments: textSegments("Another idea") }, { restore: { request: last, seq: 1 } });
  busy.render(); for (const effect of hooks.effects) effect();
  const focus = vi.fn();
  hooks.refs[0]!.current = { focus };
  const dialog = find(busy.render(), props => typeof props.className === "string" && props.className.startsWith("doan-dialog ") && typeof props.onCancel === "function");
  const event = { preventDefault: vi.fn() };
  call(dialog, "onCancel", event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(hooks.states.some(state => (state as { title?: string } | null)?.title === "Replace your draft?")).toBe(false);
  expect(busy.box.current.segments).toEqual(textSegments("Another idea"));
  expect(focus).toHaveBeenCalled();
});

test("string items among a drop change nothing: every dropped file and folder goes to main in order", () => {
  const { render } = setup();
  const composer = find(render(), props => props.className === "composer");
  const folder = new File([""], "designs"), file = new File(["x"], "brief.pdf");
  const items = [{ kind: "string", webkitGetAsEntry: () => null }, { kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }) }, { kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }) }];
  call(composer, "onDrop", { preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { types: ["Files"], files: [folder, file], items } });
  expect(doan.addAttachmentFiles).toHaveBeenCalledWith([folder, file]);
});

const B: FolderEntry = { kind: "list", path: "/code/acme", servedRev: 0, canvases: [], git: { common: "/code/acme/.git", main: "/code/acme", branch: "main", worktrees: [] } };
const runEffects = () => { for (const effect of hooks.effects) effect(); };
const pending = () => { let resolve!: (value: { ok: true } | { error: string }) => void; const promise = new Promise<{ ok: true } | { error: string }>(r => { resolve = r; }); return { promise, resolve }; };

test("first run's project is chosen once; the person's later choice wins and the request goes there", async () => {
  const { box, start, render } = setup({ segments: textSegments("Draw a pricing page.") }, { entries: [ENTRY, B], select: { root: "/code/doan-design", seq: 1 } });
  render(); runEffects();
  expect(box.current.root).toBe("/code/doan-design");
  const projects = find(render(), props => typeof props.onValueChange === "function" && props.value === "/code/doan-design/.git");
  (projects.onValueChange as (key: string) => void)("/code/acme/.git");
  render(); runEffects();
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalled());
  expect((start.mock.calls[0]![0] as { root: string }).root).toBe("/code/acme");
});

// A first message a quit stopped before main accepted it comes back after what is typed, for the picked project, once.
test("Home takes the picked project's start message a quit stopped, after the typed text, and asks once", async () => {
  doan.takeStartDraft!.mockResolvedValueOnce({ text: "Draw a pricing page.", anchors: [], attachments: [], reason: "restarted" });
  const { box, render } = setup({ segments: textSegments("Also") });
  render(); runEffects();
  await vi.waitFor(() => expect(box.current.segments).toEqual(textSegments("Also\n\nDraw a pricing page.")));
  expect(doan.takeStartDraft).toHaveBeenCalledWith({ root: "/code/doan-design" });
  render(); runEffects();
  expect(doan.takeStartDraft).toHaveBeenCalledTimes(1);
});

test.each(["take reply", "attachment issuance", "send settlement"])("Remove invalidates Home's old start while waiting for %s", async stage => {
  const record = { name: "brief.md", kind: "file", size: 1, path: "/files/brief.md" };
  const reply = deferred<unknown>(), issued = deferred<unknown>();
  doan.takeStartDraft!.mockReturnValueOnce(reply.promise);
  doan.attachmentsFromPaths!.mockReturnValueOnce(issued.promise);
  const { box, render } = setup({ segments: textSegments("Keep"), attachments: [{ key: "kept", id: "owned", name: "kept", status: "ready", kind: "file", pasted: false }] });
  render(); runEffects();
  const returned = { text: "Removed", attachments: [record], anchors: [], reason: "restarted" };
  const files = [{ ok: true, attachment: { ...record, id: "old", pasted: false } }];
  if (stage === "send settlement") box.current.sending = { generation: 0, segments: textSegments("Keep"), preset: null, keys: ["kept"] };
  if (stage !== "take reply") {
    reply.resolve(returned);
    await vi.waitFor(() => expect(doan.attachmentsFromPaths).toHaveBeenCalledOnce());
  }
  if (stage === "send settlement") {
    issued.resolve(files);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  forgetHomeStarts(box, [ENTRY.path]);
  render(); runEffects();
  expect(doan.takeStartDraft).toHaveBeenCalledTimes(2);
  if (stage === "take reply") reply.resolve(returned);
  else if (stage === "attachment issuance") issued.resolve(files);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(box.current.segments).toEqual(textSegments("Keep"));
  expect(box.current.attachments.map(chip => chip.id)).toEqual(["owned"]);
  if (stage === "take reply") expect(doan.attachmentsFromPaths).not.toHaveBeenCalled();
  expect(doan.removeAttachment!.mock.calls).toEqual(stage === "take reply" ? [] : [["old"]]);
});

// The draft is already taken from main, so it lands with its own project even when the person picked another meanwhile.
test("a start message that arrives after another project was picked brings its own project back", async () => {
  const reply = deferred<unknown>();
  doan.takeStartDraft!.mockReturnValueOnce(reply.promise as never);
  const { box, render } = setup({}, { entries: [ENTRY, B] });
  render(); runEffects();
  const projects = find(render(), props => typeof props.onValueChange === "function" && props.value === "/code/doan-design/.git");
  (projects.onValueChange as (key: string) => void)("/code/acme/.git");
  render(); runEffects();
  expect(box.current.root).toBe("/code/acme");
  reply.resolve({ text: "Draw a pricing page.", anchors: [], attachments: [], reason: "restarted" });
  await vi.waitFor(() => expect(box.current.segments).toEqual(textSegments("Draw a pricing page.")));
  expect(box.current.root).toBe("/code/doan-design");
});

// Main hands a stopped start over once; one that lands while a send to another project is out waits for that send, so
// the send's settle neither keeps it under the other project nor sends it there next.
test("a start message that arrives while a send to another project is out lands once that send settles, with its own project", async () => {
  const reply = deferred<unknown>();
  doan.takeStartDraft!.mockReturnValueOnce(reply.promise as never);
  const { box, start, render } = setup({}, { entries: [ENTRY, B] });
  render(); runEffects();
  const projects = find(render(), props => typeof props.onValueChange === "function" && props.value === "/code/doan-design/.git");
  (projects.onValueChange as (key: string) => void)("/code/acme/.git");
  render(); runEffects();
  box.current = { ...box.current, segments: textSegments("Draw a dashboard.") };
  const sent = pending();
  start.mockReturnValueOnce(sent.promise as never);
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  reply.resolve({ text: "Draw a pricing page.", anchors: [], attachments: [], reason: "restarted" });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(box.current).toMatchObject({ segments: textSegments("Draw a dashboard."), root: "/code/acme" });
  sent.resolve({ ok: true });
  await vi.waitFor(() => expect(box.current.segments).toEqual(textSegments("Draw a pricing page.")));
  expect(box.current.root).toBe("/code/doan-design");
  expect(box.current.sending).toBeNull();
});

// preload: taking a draft that cannot be saved answers an error and keeps it, so the next pick of that project asks again.
test("a take of the picked project's start message that failed is asked again when that project is picked again", async () => {
  for (const failure of [async () => ({ error: "unknown" }), async () => { throw new Error("gone"); }]) {
    hooks.states = []; hooks.refs = [];
    doan.takeStartDraft = vi.fn(async () => null);
    doan.takeStartDraft.mockImplementationOnce(failure);
    const { render } = setup({}, { entries: [ENTRY, B] });
    render(); runEffects();
    await new Promise(resolve => setTimeout(resolve, 0));
    const pick = (from: string, to: string) => {
      const projects = find(render(), props => typeof props.onValueChange === "function" && props.value === from);
      (projects.onValueChange as (key: string) => void)(to);
      render(); runEffects();
    };
    pick("/code/doan-design/.git", "/code/acme/.git");
    pick("/code/acme/.git", "/code/doan-design/.git");
    expect(doan.takeStartDraft.mock.calls.map(([request]) => (request as { root: string }).root)).toEqual(["/code/doan-design", "/code/acme", "/code/doan-design"]);
  }
});

// A refused start can answer after the person switched away; activation then restores the element focused before
// (POSTMORTEM 2026-11-17 'Window activation put focus on Hide sidebar'), so the field takes focus again.
test("a start refused with the window in the background focuses the field again on activation", async () => {
  const { start, render } = setup({ segments: textSegments("Draw a pricing page.") });
  const reply = pending();
  start.mockReturnValueOnce(reply.promise as never);
  const focus = vi.fn();
  render();
  hooks.refs[0]!.current = { focus, composing: () => false };
  const win = Object.assign(new EventTarget(), { doan });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", { hasFocus: () => false, querySelectorAll: () => [] });
  call(field(render()), "onKeyDown", key("Enter"));
  reply.resolve({ error: "unknown" });
  await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce());
  win.dispatchEvent(new Event("focus"));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(focus).toHaveBeenCalledTimes(3);
});

test("a pending start keeps Home locked on a later visit, and a late reply clears only the draft it sent", async () => {
  const first = setup({ segments: textSegments("Draw a pricing page.") });
  const reply = pending();
  first.start.mockReturnValueOnce(reply.promise as never);
  call(field(first.render()), "onKeyDown", key("Enter"));
  // Leave Home and come back: a new mount over the same memory.
  hooks.states = []; hooks.refs = [];
  const again = { ...first, render: () => { hooks.cursor = 0; hooks.refCursor = 0; hooks.effects = []; return elements(HeroComposer({ ...first.props })); } };
  const tree = again.render();
  expect(input(tree).readOnly).toBe(true);
  expect(find(tree, props => props["aria-label"] === "Send").disabled).toBe(true);
  call(field(tree), "onKeyDown", key("Enter"));
  expect(first.start).toHaveBeenCalledTimes(1);
  // A paste while pending changes nothing.
  const paste = { preventDefault: vi.fn(), clipboardData: { files: [new File(["x"], "brief.pdf")], getData: () => "brief.pdf" } };
  call(field(tree), "onPaste", paste);
  expect(doan.addAttachmentFiles).not.toHaveBeenCalled();
  // The draft changed meanwhile (Edit on Home): the late success leaves it alone and unlocks Send.
  first.box.current = { ...first.box.current, segments: textSegments("A newer idea") };
  reply.resolve({ ok: true });
  await vi.waitFor(() => expect(first.box.current.sending).toBeNull());
  expect(first.box.current.segments).toEqual(textSegments("A newer idea"));
});

// The refusal reason is text a user may copy; its Retry is a button and stays unselectable.
test("selectable: the composer notice's text, not its Retry button", () => {
  const { render } = setup({ segments: textSegments("Draw a pricing page."), notice: { text: "Claude Code is finishing a previous run. Try again in a moment.", retry: true } });
  const tree = render();
  const text = find(tree, props => props.className === "grow-text selectable" || props.className === "grow-text");
  expect(text.className).toBe("grow-text selectable");
  expect(text.children).toBe("Claude Code is finishing a previous run. Try again in a moment.");
  expect(tree.some(props => props.children === "Retry" && String(props.className ?? "").includes("selectable"))).toBe(false);
});

test("a late refusal after leaving Home is shown on the next visit and keeps the draft", async () => {
  const { box, start, render } = setup({ segments: textSegments("Draw a pricing page.") });
  const reply = pending();
  start.mockReturnValueOnce(reply.promise as never);
  call(field(render()), "onKeyDown", key("Enter"));
  reply.resolve({ error: "busy" });
  await vi.waitFor(() => expect(box.current.sending).toBeNull());
  expect(box.current).toMatchObject({ segments: textSegments("Draw a pricing page."), notice: { text: "Claude Code is finishing a previous run. Try again in a moment.", retry: true } });
  expect(render().some(props => props.className === "doan-notice error doan-panel composer-notice")).toBe(true);
});

// An unavailable project or worktree stays reachable by the arrow keys (aria-disabled, not Radix disabled); choosing it does
// nothing and keeps the menu open, and a project reads its reason line.
test("projects and worktrees that are still being read stay reachable with their status chip; choosing one does nothing", () => {
  const loading = (path: string): FolderEntry => ({ kind: "loading", path, lastCommon: path === "/code/wt" ? "/code/doan-design/.git" : undefined } as FolderEntry);
  const mixed: FolderEntry = { ...ENTRY, lastCommon: "/code/doan-design/.git" };
  const { box, render } = setup({}, { entries: [mixed, loading("/code/wt"), loading("/code/only")] });
  const tree = render();
  const items = tree.filter(props => props.className === "doan-menu-item project-item");
  expect(items.map(props => props["aria-disabled"])).toEqual([undefined, true]);
  expect(items.map(props => !!props.disabled)).toEqual([false, false]);
  const worktrees = tree.filter(props => props.className === "doan-menu-item shell-worktree");
  expect(worktrees.map(props => props["aria-disabled"])).toEqual([undefined, true]);
  expect(worktrees.map(props => !!props.disabled)).toEqual([false, false]);
  expect(tree.filter(props => props.className === "ob-chip").map(props => props.children)).toEqual(["Reading", "Reading"]);
  // Its menu has nothing to fix while it is read, so the note sends nobody there.
  const notes = tree.filter(props => props.className === "menu-note");
  expect(notes.map(words)).toEqual(["only is still being read."]);
  // The project's name alone is its label, and the note is read once, as its description.
  expect(items[1]!["aria-label"]).toBe("only");
  expect(items[1]!["aria-describedby"]).toBe(notes[0]!.id);
  expect(typeof notes[0]!.id).toBe("string");
  // A worktree's name already holds its chip, so it points at nothing.
  expect(worktrees[1]!["aria-describedby"]).toBeUndefined();
  const select = (props: Record<string, unknown>) => { const event = { preventDefault: vi.fn() }; (props.onSelect as (event: unknown) => void)(event); return event.preventDefault; };
  const root = box.current.root;
  expect(select(items[1]!)).toHaveBeenCalled();
  expect(select(worktrees[1]!)).toHaveBeenCalled();
  // Radix still calls the group's onValueChange for a prevented radio item; the down project's key is ignored there.
  // The project picker is drawn first, so its radio group is the first in the tree.
  const group = find(tree, props => typeof props.onValueChange === "function" && "value" in props);
  (group.onValueChange as (key: string) => void)(String(items[1]!.value));
  expect(box.current.root).toBe(root);
  expect(select(items[0]!)).not.toHaveBeenCalled();
});

test("a group tab's ←/→ selects the next tab and focuses it once drawn, with the list taken before React clears the event", () => {
  const { render } = setup();
  const tabs = render().filter(props => props.role === "tab");
  const focus = vi.fn(), list = { querySelector: vi.fn(() => ({ focus })) };
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { frames.push(run); return frames.length; });
  const event = { key: "ArrowRight", preventDefault: vi.fn(), currentTarget: { parentElement: list } as { parentElement: unknown } | null };
  (tabs[0]!.onKeyDown as (event: unknown) => void)(event);
  // React nulls currentTarget right after the handler; the frame runs only afterwards.
  event.currentTarget = null;
  expect(frames).toHaveLength(1);
  frames[0]!();
  expect(event.preventDefault).toHaveBeenCalled();
  expect(render().find(props => props.role === "tab" && props["aria-selected"])?.["data-group"]).toBe("presets");
  expect(list.querySelector).toHaveBeenCalledWith('[aria-selected="true"]');
  expect(focus).toHaveBeenCalled();
});

test("Edit on Home checks the restored attachments again at once: checking, then ready or moved", async () => {
  const sent = ["a.pdf", "b.pdf"].map(name => ({ key: name, id: `id-${name}`, name, kind: "file" as const, pasted: false, status: "ready" as const, size: 10, path: `/u/${name}` }));
  const last: LastRequest = { root: "/code/doan-design", segments: textSegments("Polish it."), preset: null, attachments: sent, provider: "claude", model: null, effort: null };
  let finish!: (value: unknown) => void;
  doan.recheckAttachments = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const { box, render } = setup({}, { restore: { request: last, seq: 1 } });
  render(); runEffects();
  expect(doan.recheckAttachments).toHaveBeenCalledWith(["id-a.pdf", "id-b.pdf"]);
  expect(box.current.attachments.map(a => a.status)).toEqual(["checking", "checking"]);
  finish([{ id: "id-a.pdf", ok: true, attachment: { id: "id-a.pdf", name: "a.pdf", size: 12, kind: "file", path: "/u/a.pdf", pasted: false } }, { id: "id-b.pdf", ok: false, error: "not_found" }]);
  await vi.waitFor(() => expect(box.current.attachments.map(a => a.status)).toEqual(["ready", "missing"]));
  expect(box.current.attachments[0]?.size).toBe(12);
});

// ARCHITECTURE §7 Attachments: a pasted image removed before sending is deleted. Replace gives back what the
// replaced draft held as a chip removed by hand does, keeping what the restored request uses.
test("Edit on Home's Replace gives back the replaced draft's files and thumbnails the restored request does not use", async () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  doan.releaseAttachments = vi.fn(async () => true);
  doan.recheckAttachments = vi.fn(() => new Promise(() => {}));
  const kept = { key: "k-kept", id: "id-kept", name: "kept.pdf", kind: "file" as const, pasted: false, status: "ready" as const, size: 1, path: "/u/kept.pdf" };
  const pasted = { key: "k-paste", id: "id-paste", name: "paste.png", kind: "image" as const, pasted: true, status: "ready" as const, size: 1, path: "/u/paste.png" };
  const root = "/code/doan-design";
  const last: LastRequest = { root, segments: textSegments("Polish it."), preset: null, attachments: [kept], provider: "claude", model: null, effort: null };
  const { box, render } = setup({ segments: textSegments("Another idea"), attachments: [pasted, kept], thumbnails: { "k-paste": "blob:paste", "k-kept": "blob:kept" }, lastKeys: { [root]: ["k-kept"] }, lastIds: { [root]: ["id-kept"] } }, { restore: { request: last, seq: 1 } });
  render(); runEffects();
  const replace = find(render(), props => props["data-ui-variant"] === "prominent" && props.children === "Replace");
  call(replace, "onClick", {});
  expect(box.current.segments).toEqual(textSegments("Polish it."));
  await vi.waitFor(() => expect(doan.releaseAttachments).toHaveBeenCalledWith(["id-paste"]));
  expect(doan.removeAttachment).toHaveBeenCalledExactlyOnceWith("id-paste");
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:paste");
  revoke.mockRestore();
});

// A request rebuilt from history issued new ids; a decision that leaves it unused gives them back (POSTMORTEM 2026-11-26
// attachment ownership), while a last request's own ids stay.
describe("a restored request's reissued files", () => {
  const root = "/code/doan-design";
  const file = (name: string) => ({ key: `k-${name}`, id: `id-${name}`, name, kind: "file" as const, pasted: false, status: "ready" as const, size: 1, path: `/u/${name}` });
  const request = (...names: string[]): LastRequest => ({ root, segments: textSegments("Polish it."), preset: null, attachments: names.map(file), provider: "claude", model: null, effort: null });
  const keepButton = (tree: Record<string, unknown>[]) => find(tree, props => props["data-ui-variant"] === "subtle" && props.children === "Keep draft");
  test("Keep draft gives them back, except what a last request holds", () => {
    const { render } = setup({ segments: textSegments("Another idea"), lastIds: { [root]: ["id-held"] } }, { restore: { request: request("fresh", "held"), seq: 1 } });
    render(); runEffects();
    call(keepButton(render()), "onClick", {});
    expect(doan.removeAttachment).toHaveBeenCalledExactlyOnceWith("id-fresh");
  });
  test("a newer restore gives back the earlier request's files", () => {
    const { render, props } = setup({ segments: textSegments("Another idea") }, { restore: { request: request("first"), seq: 1 } });
    render(); runEffects();
    props.restore = { request: request("second"), seq: 2 };
    render(); runEffects();
    expect(doan.removeAttachment).toHaveBeenCalledExactlyOnceWith("id-first");
  });
  test("leaving Home with the question open gives them back", () => {
    const { props } = setup({ segments: textSegments("Another idea") }, { restore: { request: request("fresh"), seq: 1 } });
    mount(props, vi.fn()).unmount();
    expect(doan.removeAttachment).toHaveBeenCalledExactlyOnceWith("id-fresh");
  });
  test("a restore that arrives while a send is out waits for its answer: files go back only by the person's Replace", () => {
    const sending = { generation: 1, segments: textSegments("Sent idea"), preset: null, keys: ["k-draft"] };
    const { box, render } = setup({ segments: textSegments("Sent idea"), sending, attachments: [file("draft")] }, { restore: { request: request("fresh"), seq: 1 } });
    render(); runEffects();
    expect(hooks.states.some(state => (state as { title?: string } | null)?.title === "Replace your draft?")).toBe(false);
    expect(doan.removeAttachment).not.toHaveBeenCalled();
    box.current = { ...box.current, sending: null, attachments: [file("draft")] };
    render(); runEffects();
    expect(hooks.states.some(state => (state as { title?: string } | null)?.title === "Replace your draft?")).toBe(true);
  });
});

test("a request rebuilt after a reload brings its image thumbnails into the composer's object URLs", () => {
  const shot = { key: "k-shot", id: "id-shot", name: "shot.png", kind: "image" as const, pasted: false, status: "ready" as const, size: 10, path: "/u/shot.png" };
  const last: LastRequest = { root: "/code/doan-design", segments: textSegments("Polish it."), preset: null, attachments: [shot], provider: "claude", model: null, effort: null, thumbnails: { "k-shot": new Uint8Array([1, 2, 3]) } };
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:shot");
  doan.recheckAttachments = vi.fn(() => new Promise(() => {}));
  const { box, render } = setup({}, { restore: { request: last, seq: 1 } });
  render(); runEffects();
  expect(create).toHaveBeenCalledTimes(1);
  expect(box.current.thumbnails["k-shot"]).toBe("blob:shot");
  create.mockRestore();
});

// One mount's life: render, run its effects, and keep their cleanups to unmount it like React does.
function mount(props: HeroComposerProps, redraw: () => void) {
  hooks.states = []; hooks.refs = []; hooks.redraw = redraw;
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effects = [];
  elements(HeroComposer(props));
  const cleanups = hooks.effects.map(effect => effect());
  const tree = () => { hooks.cursor = 0; hooks.refCursor = 0; hooks.effects = []; return elements(HeroComposer(props)); };
  return { tree, unmount: () => { for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup(); } };
}

test("a refusal that arrives after leaving and coming back redraws the Home now on screen, with the notice and the field unlocked", async () => {
  const { box, start, props } = setup({ segments: textSegments("Draw a pricing page.") });
  const reply = pending();
  start.mockReturnValueOnce(reply.promise as never);
  const first = mount(props, vi.fn());
  call(field(first.tree()), "onKeyDown", key("Enter"));
  first.unmount();
  const redraw = vi.fn();
  const second = mount(props, redraw);
  expect(input(second.tree()).readOnly).toBe(true);
  reply.resolve({ error: "busy" });
  await vi.waitFor(() => expect(redraw).toHaveBeenCalled());
  expect(box.current.notice?.text).toBe("Claude Code is finishing a previous run. Try again in a moment.");
  expect(input(second.tree()).readOnly).toBe(false);
});

test("an attachment reply after a remount redraws the new mount too", async () => {
  const { box, props } = setup();
  let finish!: (value: unknown) => void;
  doan.addAttachmentFiles!.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const first = mount(props, vi.fn());
  call(field(first.tree()), "onPaste", { preventDefault: vi.fn(), clipboardData: { files: [new File(["x"], "brief.pdf")], getData: () => "brief.pdf" } });
  first.unmount();
  const redraw = vi.fn();
  mount(props, redraw);
  finish([{ ok: true, attachment: { id: "id-brief", name: "brief.pdf", size: 1, kind: "file", path: "/u/brief.pdf", pasted: false } }]);
  await vi.waitFor(() => expect(redraw).toHaveBeenCalled());
  expect(box.current.attachments[0]?.status).toBe("ready");
});

test("a last request's thumbnail and sent id stay while any root's last request or the draft uses them, and go when none does", async () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  doan.releaseAttachments = vi.fn(async () => true);
  const shot = { key: "shot", id: "id-shot", name: "shot.png", kind: "image" as const, pasted: false, status: "ready" as const, size: 10, path: "/u/shot.png" };
  const other = { ...shot, key: "other", id: "id-other", name: "other.png", path: "/u/other.png" };
  const { box, start, render } = setup({ segments: textSegments("A"), attachments: [shot], thumbnails: { shot: "blob:shot", other: "blob:other" } }, { entries: [ENTRY, B] });
  const send = async () => { const calls = start.mock.calls.length; call(field(render()), "onKeyDown", key("Enter")); await vi.waitFor(() => expect(start.mock.calls.length).toBe(calls + 1)); await vi.waitFor(() => expect(box.current.sending).toBeNull()); };
  await send();                                                                    // A's last request uses shot
  box.current = { ...box.current, root: "/code/acme", segments: textSegments("B"), attachments: [shot] }; // restored, sent in B
  await send();
  box.current = { ...box.current, root: "/code/doan-design", segments: textSegments("A again"), attachments: [other] };
  await send();                                                                    // A's last request is replaced
  expect(revoke).not.toHaveBeenCalledWith("blob:shot");
  expect(box.current.thumbnails.shot).toBe("blob:shot");
  expect(doan.releaseAttachments).not.toHaveBeenCalledWith(expect.arrayContaining(["id-shot"]));
  box.current = { ...box.current, root: "/code/acme", segments: textSegments("B again"), attachments: [] };
  await send();                                                                    // B's last request is replaced too
  expect(revoke).toHaveBeenCalledWith("blob:shot");
  expect(doan.releaseAttachments).toHaveBeenCalledWith(["id-shot"]);
  revoke.mockRestore();
});

test("removing a restored chip that no last request uses releases its sent id", async () => {
  doan.releaseAttachments = vi.fn(async () => true);
  const chip = { key: "k", id: "id-k", name: "a.pdf", kind: "file" as const, pasted: false, status: "ready" as const, size: 1, path: "/u/a.pdf" };
  const kept = setup({ attachments: [chip], lastIds: { "/code/acme": ["id-k"] } });
  call(find(kept.render(), props => props["aria-label"] === "Remove a.pdf"), "onClick", {});
  await vi.waitFor(() => expect(doan.removeAttachment).toHaveBeenCalledTimes(1));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(doan.releaseAttachments).not.toHaveBeenCalled();
  const loose = setup({ attachments: [chip] });
  call(find(loose.render(), props => props["aria-label"] === "Remove a.pdf"), "onClick", {});
  await vi.waitFor(() => expect(doan.releaseAttachments).toHaveBeenCalledWith(["id-k"]));
});

// A group that cannot run sends the person to its Agents row; the fixed new-conversation default
// starts each input, and a pick lasts until the input is sent.
function status(provider: Provider, patch: { expired?: boolean; facts?: Partial<ToolFacts> } = {}): AuthStatusDto {
  const state: AuthState = { provider, generation: 1, verified: true, expired: patch.expired ?? false, connection: { provider, connectionId: "c", profile: provider, account: ACCOUNT }, attempt: null, error: null, phase: patch.expired ? "reauthRequired" : "connected" };
  return authStatus(state, { ...FACTS, ...patch.facts }, 1);
}
const words = (props: Record<string, unknown>): string => [props.children].flat(Infinity).map(child => typeof child === "string" ? child : isValidElement<Record<string, unknown>>(child) ? words(child.props) : "").join("");
const item = (tree: Record<string, unknown>[], label: string) => find(tree, props => typeof props.onSelect === "function" && words(props) === label);

test("settings action: a group that cannot run offers its fix, and Manage agents opens Agents, each after the menu closes", () => {
  const openSettings = vi.fn();
  const { render } = setup({ auth: { revision: 1, providers: [dto("claude"), status("codex", { expired: true }), status("copilot", { facts: { version: "unsupported" } })] } }, { openSettings });
  const tree = render();
  expect(tree.some(props => props.className === "agent-note" && words(props) === "Sign-in expired")).toBe(true);
  for (const [label, target] of [["Sign in again", { section: "agents", provider: "codex" }], ["Update", { section: "agents", provider: "copilot" }], ["Manage agents", { section: "agents" }]] as const) {
    openSettings.mockClear();
    const select = item(tree, label);
    expect(select.disabled).toBeFalsy();
    (select.onSelect as () => void)();
    expect(openSettings, label).toHaveBeenCalledTimes(1);
    expect(openSettings).toHaveBeenCalledWith(target);
  }
});

test("settings action: with no agent able to run, Sign in to an agent sits under the note", () => {
  for (const providers of [[], [status("codex", { expired: true })]]) {
    const openSettings = vi.fn();
    const tree = setup({ auth: { revision: 1, providers } }, { openSettings }).render();
    expect(tree.some(props => props.className === "menu-note" && words(props) === "No agent is ready to run.")).toBe(true);
    expect(() => item(tree, "Manage agents")).toThrow();
    (item(tree, "Sign in to an agent").onSelect as () => void)();
    expect(openSettings).toHaveBeenCalledWith({ section: "agents" });
  }
});

test("settings action: the fixed default starts each input; a pick lasts until a successful send, then the default returns", async () => {
  doan.listConversationModels = vi.fn(async () => ({ models: [{ id: "gpt-y", label: "GPT Y", default: true }, { id: "gpt-x", label: "GPT X", default: false, efforts: ["low", "high"] }] }));
  const { box, start, render } = setup({ segments: textSegments("One"), auth: { revision: 1, providers: [dto("claude"), dto("codex")] } },
    { prefs: { lastProvider: "claude", models: { codex: { model: "gpt-y" } } }, defaults: { provider: "codex", model: "gpt-x", effort: "high" } });
  render();
  for (const effect of hooks.effects) effect();
  await vi.waitFor(() => expect(box.current.lists[modelsKey("/code/doan-design", "codex", 1)]).toMatchObject({ models: expect.any(Array) }));
  const send = async () => { const calls = start.mock.calls.length; call(field(render()), "onKeyDown", key("Enter")); await vi.waitFor(() => expect(start.mock.calls.length).toBe(calls + 1)); await vi.waitFor(() => expect(box.current.sending).toBeNull()); return start.mock.calls.at(-1)![0] as Record<string, unknown>; };
  // The person picks Low for the fixed model: kept until this input is sent.
  const effort = find(render(), props => typeof props.onValueChange === "function" && props.value === "high");
  (effort.onValueChange as (value: string) => void)("low");
  expect(await send()).toMatchObject({ runtime: "codex", model: "gpt-x", effort: "low" });
  box.current = { ...box.current, segments: textSegments("Two") };
  expect(await send()).toMatchObject({ runtime: "codex", model: "gpt-x", effort: "high" });
  // Claude picked from the agent menu (its group is the empty radio group): kept until sent, then back to Codex.
  const claude = find(render(), props => typeof props.onValueChange === "function" && props.value === "");
  (claude.onValueChange as (value: string) => void)("default");
  box.current = { ...box.current, segments: textSegments("Three") };
  expect((await send()).runtime).toBe("claude");
  expect(box.current).toMatchObject({ provider: null, models: {}, efforts: {} });
  box.current = { ...box.current, segments: textSegments("Four") };
  expect((await send()).runtime).toBe("codex");
});

// A default changed in Settings applies from the next new input;
// an input already started keeps the default it started with.
test("settings action: a changed default waits for the next input; the draft keeps the one it started with", async () => {
  const { box, start, render, props } = setup({ auth: { revision: 1, providers: [dto("claude"), dto("codex")] } }, { defaults: { provider: "codex" } });
  render();
  for (const effect of hooks.effects) effect();
  call(input(render()), "onChange", textSegments("Draft"));
  props.defaults = { provider: "claude" };
  render();
  for (const effect of hooks.effects) effect();
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect((start.mock.calls[0]![0] as { runtime: string }).runtime).toBe("codex");
  await vi.waitFor(() => expect(box.current.sending).toBeNull());
  render();
  for (const effect of hooks.effects) effect();
  box.current = { ...box.current, segments: textSegments("Next") };
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  expect((start.mock.calls[1]![0] as { runtime: string }).runtime).toBe("claude");
});

// Doany hops when a send starts, through Send, the submit key or the notice's Retry, and
// not when the guard refuses; input draws its gaze (IME composition included).
function withDoany(tree: Record<string, unknown>[]) {
  const doany = { hop: vi.fn(), typing: vi.fn() };
  (find(tree, props => props.size === 114).ref as { current: unknown }).current = doany;
  return doany;
}
const sendButton = (tree: Record<string, unknown>[]) => find(tree, props => props["aria-label"] === "Send");

test("Doany does not hop when Send or the submit key cannot start a send", () => {
  const { start, render } = setup({ segments: textSegments("") });
  const tree = render();
  const doany = withDoany(tree);
  expect(sendButton(tree).disabled).toBe(true);
  call(sendButton(tree), "onClick", {});
  call(field(tree), "onKeyDown", key("Enter"));
  expect(doany.hop).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

test("Doany hops once when Send, the submit key or the notice's Retry starts a send", async () => {
  const button = setup({ segments: textSegments("Draw a pricing page.") });
  let tree = button.render();
  const doany = withDoany(tree);
  call(sendButton(tree), "onClick", {});
  expect(doany.hop).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(button.start).toHaveBeenCalledTimes(1));
  const submit = setup({ segments: textSegments("Draw a pricing page.") });
  tree = submit.render();
  const keyed = withDoany(tree);
  call(field(tree), "onKeyDown", key("Enter"));
  expect(keyed.hop).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(submit.start).toHaveBeenCalledTimes(1));
  const retry = setup({ segments: textSegments("Draw a pricing page."), notice: { text: "Claude Code is finishing a previous run. Try again in a moment.", retry: true } });
  tree = retry.render();
  const again = withDoany(tree);
  call(find(tree, props => props.children === "Retry" && typeof props.onClick === "function"), "onClick", {});
  expect(again.hop).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(retry.start).toHaveBeenCalledTimes(1));
});

test("input in the field, an IME composition's included, draws Doany's gaze", () => {
  const { render } = setup();
  const tree = render();
  const doany = withDoany(tree);
  // The field calls onInput for every input event, composition updates included (chipField.ts).
  call(input(tree), "onInput", undefined);
  call(input(tree), "onInput", undefined);
  expect(doany.typing).toHaveBeenCalledTimes(2);
  expect(doany.hop).not.toHaveBeenCalled();
});

test("while a start is pending, Send, the submit key and the notice's Retry neither start again nor hop again", async () => {
  const { box, start, render } = setup({ segments: textSegments("Draw a pricing page.") });
  start.mockReturnValueOnce(new Promise(() => {}) as never);
  let tree = render();
  const doany = withDoany(tree);
  call(sendButton(tree), "onClick", {});
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect(box.current.sending).not.toBeNull();
  // A refusal notice from an earlier send can still be on screen; its Retry goes through the same guard.
  box.current = { ...box.current, notice: { text: "Claude Code is finishing a previous run. Try again in a moment.", retry: true } };
  tree = render();
  (find(tree, props => props.size === 114).ref as { current: unknown }).current = doany;
  expect(sendButton(tree).disabled).toBe(true);
  call(sendButton(tree), "onClick", {});
  call(field(tree), "onKeyDown", key("Enter"));
  // DESIGN 'Busy action': the notice's Retry shows the send that is out.
  const retry = find(tree, props => props["aria-busy"] === true && String(props["aria-describedby"] ?? "").endsWith("-notice"));
  expect(retry["aria-disabled"]).toBe(true);
  call(retry, "onClick", {});
  await Promise.resolve();
  expect(start).toHaveBeenCalledTimes(1);
  expect(doany.hop).toHaveBeenCalledTimes(1);
});

// The picker sits in Home's tool row, starts from the provider's last mode, is remembered on the
// pick alone, and the send carries it; after a send the next input starts from the remembered mode again.
test("the permission pick is remembered at once and sent with the start", async () => {
  const onRemember = vi.fn();
  const { box, start, render } = setup({ segments: textSegments("One") }, { prefs: { lastProvider: "claude", permissions: { claude: "plan" } }, onRemember });
  const trigger = find(render(), props => props.className === "composer-permission doan-button");
  expect(trigger["aria-label"]).toBe("Permission: Plan (read-only)");
  const picker = find(render(), props => typeof props.onValueChange === "function" && props.value === "plan");
  (picker.onValueChange as (value: string) => void)("bypass");
  const tree = render();
  expect(find(tree, props => props.className === "composer-permission doan-button")["data-mode"]).toBe("bypass");
  for (const effect of hooks.effects) effect();
  expect(onRemember).toHaveBeenLastCalledWith({ provider: "claude", model: null, effort: null, permissionMode: "bypass" });
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0]![0]).toMatchObject({ runtime: "claude", permissionMode: "bypass" });
  await vi.waitFor(() => expect(box.current.sending).toBeNull());
  expect(box.current.permissions).toEqual({});
});

// An untouched composer remembers nothing: remembering on mount would write Last used and move a fixed Settings
// default without a model onto the provider's default model (preferenceAfterPick).
test("an untouched composer remembers nothing; a pick does", () => {
  const onRemember = vi.fn();
  const { render } = setup({}, { prefs: { lastProvider: "claude" }, defaults: { provider: "claude" }, onRemember });
  render();
  for (const effect of hooks.effects) effect();
  expect(onRemember).not.toHaveBeenCalled();
  // The permission menu is the last radio group; picking a mode is a choice.
  const groups = render().filter(props => typeof props.onValueChange === "function" && "value" in props);
  (groups.at(-1)!.onValueChange as (value: string) => void)("plan");
  render();
  for (const effect of hooks.effects) effect();
  expect(onRemember).toHaveBeenLastCalledWith({ provider: "claude", model: null, effort: null, permissionMode: "plan" });
});

// A press outside the `/` list and its field closes it as Escape does; the field keeps its text and the list stays
// closed until the field is empty again. A press in the field keeps it open.
test("a press outside the / list closes it until the field is empty; a press in the list or the field keeps it", () => {
  const listeners: ((event: { target: unknown }) => void)[] = [];
  vi.stubGlobal("document", {
    hasFocus: () => true, querySelectorAll: () => [],
    addEventListener: (type: string, listener: (event: { target: unknown }) => void, capture: boolean) => { if (type === "pointerdown" && capture) listeners.push(listener); },
    removeEventListener: (_type: string, listener: (event: { target: unknown }) => void) => { const at = listeners.indexOf(listener); if (at >= 0) listeners.splice(at, 1); },
  });
  const { box, render } = setup({ segments: textSegments("/cri") });
  const text = {}, row = {}, chip = {};
  const tree = render();
  hooks.refs[0]!.current = { focus: vi.fn(), element: () => ({ contains: (node: unknown) => node === text }) };
  const list = find(tree, props => typeof props.className === "string" && props.className.includes("slash-popover"));
  (list.ref as { current: unknown }).current = { contains: (node: unknown) => node === row };
  const cleanups = hooks.effects.map(effect => effect());
  const press = (target: unknown) => { for (const listener of [...listeners]) listener({ target }); };

  press(text);
  press(row);
  expect(field(render()).role).toBe("combobox");
  press(chip);
  expect(field(render()).role).toBe("textbox");
  expect(box.current.segments).toEqual(textSegments("/cri"));
  box.current = { ...box.current, segments: textSegments("/crit") };
  expect(field(render()).role).toBe("textbox");
  expect(listeners).toHaveLength(1);
  for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup();
  expect(listeners).toHaveLength(0);
  // The listener belongs to the open list only: a closed list adds none.
  render(); const closed = hooks.effects.map(effect => effect());
  expect(listeners).toHaveLength(0);
  for (const cleanup of closed) if (typeof cleanup === "function") cleanup();
  box.current = { ...box.current, segments: textSegments("") };
  render(); for (const effect of hooks.effects) effect();
  box.current = { ...box.current, segments: textSegments("/") };
  expect(field(render()).role).toBe("combobox");
});

// A Codex account replacement in Settings > Agents mints a new connection (generation 2). Home's memory outlives the
// screen, so the list it read for the previous account must not show when Home comes back; the new one is read.
test("Home reads a provider's list again after that provider's connection changed", () => {
  const lists = { [modelsKey("/code/doan-design", "codex", 1)]: { models: [{ id: "gpt-old", label: "GPT Old", default: true }] } };
  const { render } = setup({ lists, auth: { revision: 2, providers: [dto("claude"), { ...dto("codex"), generation: 2 }] } }, { prefs: { lastProvider: "codex" } });
  render();
  for (const effect of hooks.effects) effect();
  expect(doan.listConversationModels).toHaveBeenCalledWith({ root: "/code/doan-design", runtime: "codex" });
});

// Home says whether its model was picked, so a fixed Settings default without a model stays unfixed after a pick of
// something else (preferenceAfterPick).
test("Home marks the model as picked only when the person picked it", () => {
  const onRemember = vi.fn();
  const lists = { [modelsKey("/code/doan-design", "claude", 1)]: { models: [{ id: "opus", label: "Opus 5.5", default: true }, { id: "sonnet", label: "Sonnet 5.5", default: false }] } };
  const permissionOnly = setup({ lists, permissions: { claude: "plan" } }, { prefs: { lastProvider: "claude" }, defaults: { provider: "claude" }, onRemember });
  permissionOnly.render();
  for (const effect of hooks.effects) effect();
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", model: "opus", permissionMode: "plan" });
  expect(onRemember.mock.calls.at(-1)![0]).not.toHaveProperty("modelPicked");
  const picked = setup({ lists, models: { claude: "sonnet" } }, { prefs: { lastProvider: "claude" }, defaults: { provider: "claude" }, onRemember });
  picked.render();
  for (const effect of hooks.effects) effect();
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", model: "sonnet", modelPicked: true });
});

// Edit on Home brings the sent model and effort back; that is not a pick, so a fixed Settings default stays as it is.
test("a model restored by Edit on Home is not marked as picked; picking it again is", () => {
  const onRemember = vi.fn();
  const effortful = { [modelsKey("/code/doan-design", "claude", 1)]: { models: [{ id: "opus", label: "Opus 5.5", default: true, efforts: ["low", "high"] }, { id: "sonnet", label: "Sonnet 5.5", default: false }] } };
  const last: LastRequest = { root: "/code/doan-design", segments: textSegments("Polish it."), preset: null, attachments: [], provider: "claude", model: "opus", effort: "high" };
  const { render } = setup({ lists: effortful }, { prefs: { lastProvider: "claude" }, defaults: { provider: "claude" }, restore: { request: last, seq: 1 }, onRemember });
  render(); runEffects(); render(); runEffects();
  expect(onRemember).toHaveBeenCalled();
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", model: "opus", effort: "high" });
  expect(onRemember.mock.calls.at(-1)![0]).not.toHaveProperty("modelPicked");
  expect(onRemember.mock.calls.at(-1)![0]).not.toHaveProperty("effortPicked");
  // The Claude Code group's model menu, with the restored model checked.
  const group = find(render(), props => typeof props.onValueChange === "function" && props.value === "opus");
  (group.onValueChange as (value: string) => void)("opus");
  render(); runEffects();
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", model: "opus", modelPicked: true });
});

// React runs an effect again only when a dependency changed (Object.is). Re-picking the row Edit on Home restored
// changes no value, only whether it was picked, so that mark itself must be a dependency.
function runChanged(previous: (unknown[] | undefined)[]) {
  hooks.effects.forEach((effect, index) => {
    const before = previous[index], now = hooks.deps[index];
    if (!before || !now || now.length !== before.length || now.some((dep, at) => !Object.is(dep, before[at]))) effect();
  });
}
test("re-picking the model or level Edit on Home restored remembers it as picked", () => {
  const onRemember = vi.fn();
  const lists = { [modelsKey("/code/doan-design", "claude", 1)]: { models: [{ id: "opus", label: "Opus 5.5", default: true, efforts: ["low", "high"] }, { id: "sonnet", label: "Sonnet 5.5", default: false }] } };
  const last: LastRequest = { root: "/code/doan-design", segments: textSegments("Polish it."), preset: null, attachments: [], provider: "claude", model: "opus", effort: "high" };
  const { render } = setup({ lists }, { prefs: { lastProvider: "claude" }, defaults: { provider: "claude" }, restore: { request: last, seq: 1 }, onRemember });
  render(); runEffects(); render(); runEffects();
  let tree = render(); runEffects();
  expect(onRemember.mock.calls.at(-1)![0]).not.toHaveProperty("modelPicked");
  let deps = [...hooks.deps];
  (find(tree, props => typeof props.onValueChange === "function" && props.value === "opus").onValueChange as (value: string) => void)("opus");
  tree = render(); runChanged(deps);
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ model: "opus", modelPicked: true });
  expect(onRemember.mock.calls.at(-1)![0]).not.toHaveProperty("effortPicked");
  deps = [...hooks.deps];
  (find(tree, props => typeof props.onValueChange === "function" && props.value === "high").onValueChange as (value: string) => void)("high");
  render(); runChanged(deps);
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ model: "opus", effort: "high", modelPicked: true, effortPicked: true });
});

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { resolve, promise }; }
test.each([true, false])("skill replies remain with their root in either completion order (%s)", async oldFirst => {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  const a = deferred<{ skills: { name: string; description: string }[] }>();
  const b = deferred<{ skills: { name: string; description: string }[] }>();
  doan.listConversationSkills!.mockImplementation(({ root }) => root === ENTRY.path ? a.promise : b.promise);
  const { box, render } = setup({ segments: textSegments("/deploy"), root: ENTRY.path }, { entries: [ENTRY, B] });
  render(); await runEffects();
  box.current = { ...box.current, root: B.path };
  render(); await runEffects();
  const resolveA = async () => { a.resolve({ skills: [{ name: "deploy", description: "A" }] }); await flush(); };
  const resolveB = async () => { b.resolve({ skills: [{ name: "review", description: "B" }] }); await flush(); };
  if (oldFirst) { await resolveA(); await resolveB(); } else { await resolveB(); await resolveA(); }
  expect(input(render()).skillNames).toEqual(new Set(["review"]));
  box.current = { ...box.current, root: ENTRY.path };
  expect(input(render()).skillNames).toEqual(new Set(["deploy"]));
});
test("exact skill Enter sends the displayed word and refreshes after a turn ends", async () => {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  doan.listConversationSkills!.mockResolvedValue({ skills: [{ name: "deploy", description: "Deploy" }] });
  const { render, start, props } = setup({ segments: textSegments("/deploy") });
  render(); await runEffects(); await flush();
  call(field(render()), "onKeyDown", key("Enter")); await flush();
  expect(start.mock.calls[0]?.[0]).toMatchObject({ text: "Use the project skill `deploy`.\n\n/deploy" });
  props.working = new Set([ENTRY.path]);
  render(); await runEffects();
  await flush();
  const before = doan.listConversationSkills!.mock.calls.length;
  props.working = new Set(); render(); await runEffects();
  expect(doan.listConversationSkills!.mock.calls.length).toBeGreaterThan(before);
});

const groupTabs = (tree: Record<string, unknown>[]) => tree.filter(props => props.role === "tab").map(props => props["data-group"]);
test("switching to Grok Build reads its own list, keeping its skills in the field and sent request", async () => {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  doan.listConversationSkills!.mockImplementation(async ({ provider }) => ({ skills: provider === "grok"
    ? [{ kind: "skill", name: "deploy", description: "Grok deploy" }, { kind: "command", name: "session-info", description: "Show session details." }]
    : [{ kind: "skill", name: "deploy", description: "Deploy" }] }));
  const { render, box, start } = setup({ segments: textSegments("/deploy"), auth: { revision: 1, providers: [dto("claude"), dto("grok")] } });
  render(); await runEffects(); await flush();
  expect(input(render()).skillNames).toEqual(new Set(["deploy"]));
  box.current = { ...box.current, provider: "grok" };
  render(); await runEffects(); await flush();
  expect(doan.listConversationSkills).toHaveBeenLastCalledWith({ root: ENTRY.path, provider: "grok" });
  const tree = render();
  expect(input(tree).skillNames).toEqual(new Set(["deploy"]));
  expect(groupTabs(tree)).toEqual(expect.arrayContaining(["project", "commands"]));
  call(field(tree), "onKeyDown", key("Enter")); await flush();
  expect(start.mock.calls[0]?.[0]).toMatchObject({ text: "Use the project skill `deploy`.\n\n/deploy" });
});
test.each([true, false])("a late reply of the provider switched from never replaces Grok's list (claude first: %s)", async claudeFirst => {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  const claude = deferred<{ skills: { kind: "skill"; name: string; description: string }[] }>();
  const grok = deferred<{ skills: { kind: "skill"; name: string; description: string }[] }>();
  doan.listConversationSkills!.mockImplementation(({ provider }) => provider === "grok" ? grok.promise : claude.promise);
  const { render, box } = setup({ segments: textSegments("/deploy /review"), auth: { revision: 1, providers: [dto("claude"), dto("grok")] } });
  render(); await runEffects();
  box.current = { ...box.current, provider: "grok" };
  render(); await runEffects();
  const resolveClaude = async () => { claude.resolve({ skills: [{ kind: "skill", name: "deploy", description: "Claude" }] }); await flush(); };
  const resolveGrok = async () => { grok.resolve({ skills: [{ kind: "skill", name: "review", description: "Grok" }] }); await flush(); };
  if (claudeFirst) { await resolveClaude(); await resolveGrok(); } else { await resolveGrok(); await resolveClaude(); }
  expect(input(render()).skillNames).toEqual(new Set(["review"]));
});
test("Grok Build on Home: no Project tab for an empty list, and the last list stays while it is read again", async () => {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  doan.listConversationSkills!.mockResolvedValue({ skills: [{ kind: "command", name: "compact", description: "Compress." }] });
  const { render, props } = setup({ segments: textSegments("/deploy"), provider: "grok", auth: { revision: 1, providers: [dto("grok")] } });
  render(); await runEffects(); await flush();
  expect(doan.listConversationSkills).toHaveBeenLastCalledWith({ root: ENTRY.path, provider: "grok" });
  let tree = render();
  expect(groupTabs(tree)).not.toContain("project");
  expect(groupTabs(tree)).toContain("commands");
  doan.listConversationSkills!.mockResolvedValue({ skills: [{ kind: "skill", name: "deploy", description: "Deploy" }, { kind: "command", name: "compact", description: "Compress." }] });
  props.working = new Set([ENTRY.path]); render(); await runEffects();
  props.working = new Set(); render(); await runEffects(); await flush();
  tree = render();
  expect(groupTabs(tree)).toEqual(expect.arrayContaining(["project", "commands"]));
  doan.listConversationSkills!.mockImplementation(() => new Promise(() => {}));
  props.working = new Set([ENTRY.path]); render(); await runEffects();
  props.working = new Set(); render(); await runEffects(); await flush();
  tree = render();
  expect(input(tree).skillNames).toEqual(new Set(["deploy"]));
  expect(groupTabs(tree)).toEqual(expect.arrayContaining(["project", "commands"]));
});
test("a refreshed list changes both highlighted names and fixed send lines", async () => {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  doan.listConversationSkills!.mockResolvedValue({ skills: [{ name: "deploy", description: "Deploy" }] });
  const { render, start } = setup({ segments: textSegments("/deploy /review") });
  render(); await runEffects(); await flush();
  expect(input(render()).skillNames).toEqual(new Set(["deploy"]));
  doan.listConversationSkills!.mockResolvedValue({ skills: [{ name: "review", description: "Review" }] });
  // The presets popover's root (the project menu's root is closed and controlled too, and comes first).
  (find(render(), p => typeof p.onOpenChange === "function" && p.open === false
    && [p.children].flat().some(child => (child as { props?: { label?: string } } | null)?.props?.label === "Design presets")).onOpenChange as (open: boolean) => void)(true);
  await flush();
  expect(input(render()).skillNames).toEqual(new Set(["review"]));
  call(field(render()), "onKeyDown", key("Enter")); await flush();
  expect(start.mock.calls[0]?.[0]).toMatchObject({ text: "Use the project skill `review`.\n\n/deploy /review" });
});

// DESIGN 'Busy action' (the list Retry's model): the notice and its Retry stay while the send Retry started is out.
test("the notice's Retry keeps the notice while its send is out, busy and described by the notice; the reply decides what stays", async () => {
  const text = "Claude Code is finishing a previous run. Try again in a moment.";
  const { box, start, render } = setup({ segments: textSegments("Draw a pricing page."), notice: { text, retry: true } });
  let answer!: (outcome: unknown) => void;
  start.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }) as never);
  let tree = render();
  const idle = find(tree, props => props.children === "Retry" && typeof props.onClick === "function");
  expect(idle["aria-label"]).toBeUndefined();
  expect(find(tree, props => props.id === idle["aria-describedby"]).children).toBe(text);
  call(idle, "onClick", {});
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  tree = render();
  expect(box.current.notice).toMatchObject({ text });
  expect(find(tree, props => props["aria-busy"] === true && String(props["aria-describedby"] ?? "").endsWith("-notice"))["aria-disabled"]).toBe(true);
  answer({ ok: true });
  await vi.waitFor(() => expect(box.current.sending).toBeNull());
  expect(box.current.notice).toBeNull();
});

// DESIGN 'Busy action': a preset read's Retry keeps its notice and itself while the read is out, so focus stays on it;
// only an answer changes what shows.
const PRESETS_FAILED = { v: 1, ok: false, error: { code: "cli_error", reason: "failed", message: "", nextSteps: [] } } as unknown as PresetListReply;
const PRESETS_FAILED_TEXT = "Doan couldn’t read the design presets: the doan command stopped without a result. You can still send without one.";
const presetList = () => (doan.designSkills as unknown as { list: ReturnType<typeof vi.fn> }).list;
const idleRetry = (tree: Record<string, unknown>[]) => find(tree, props => props.children === "Retry" && typeof props.onClick === "function");
test("the preset popover's Retry keeps the notice and itself while the read is out, busy and described by the notice", async () => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  let answer!: (reply: PresetListReply) => void;
  presetList().mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  const { box, render } = setup({ presets: PRESETS_FAILED });
  let tree = render();
  const retry = idleRetry(tree);
  expect(find(tree, props => props.id === retry["aria-describedby"]).children).toBe(PRESETS_FAILED_TEXT);
  call(retry, "onClick", {});
  expect(presetList()).toHaveBeenCalledTimes(1);
  tree = render();
  expect(box.current.presets).toBe(PRESETS_FAILED);
  const busy = find(tree, props => props["aria-busy"] === true && props["aria-describedby"] === retry["aria-describedby"]);
  expect(busy["aria-disabled"]).toBe(true);
  expect(find(tree, props => props.id === retry["aria-describedby"]).children).toBe(PRESETS_FAILED_TEXT);
  // A press while the read is out reads nothing again.
  call(busy, "onClick", {});
  expect(presetList()).toHaveBeenCalledTimes(1);
  answer(LISTED);
  await vi.waitFor(() => expect(box.current.presets).toBe(LISTED));
  expect(render().some(props => props.children === "Retry")).toBe(false);
});

test("a preset Retry that fails again keeps the notice, idle, and changes its text so the alert reads it again", async () => {
  presetList().mockResolvedValueOnce(PRESETS_FAILED);
  const { render } = setup({ presets: PRESETS_FAILED });
  const retry = idleRetry(render());
  call(retry, "onClick", {});
  await vi.waitFor(() => expect(idleRetry(render())["aria-busy"]).toBeUndefined());
  expect(find(render(), props => props.id === retry["aria-describedby"]).children).toBe(`${PRESETS_FAILED_TEXT} `);
});

// POSTMORTEM 2026-10-25: a second Home mount while the first read is out reads again; only the newest answer is kept.
test("an older preset read that fails after a newer one listed leaves the newer list", async () => {
  let fail!: (error: Error) => void;
  presetList().mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; })).mockResolvedValueOnce(LISTED);
  const { box, render } = setup({ presets: undefined });
  render(); runEffects();
  render(); runEffects();
  expect(presetList()).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(box.current.presets).toBe(LISTED));
  fail(new Error("cli"));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(box.current.presets).toBe(LISTED);
});

// POSTMORTEM 2026-11-17: what Home keeps by root goes with the root.
test("removing a project revokes its last request's thumbnails and releases its attachments, keeping what another root or the draft holds", () => {
  const revoke = vi.fn();
  vi.stubGlobal("URL", { revokeObjectURL: revoke });
  doan.releaseAttachments = vi.fn(async () => true);
  const box = { current: { ...emptyComposer(),
    attachments: [{ key: "draft", id: "id-draft", name: "d.png", status: "ready", kind: "image", pasted: true }],
    thumbnails: { gone: "blob:gone", shared: "blob:shared", draft: "blob:draft", other: "blob:other" },
    lastKeys: { "/gone": ["gone", "shared", "draft"], "/other": ["shared", "other"] },
    lastIds: { "/gone": ["id-gone", "id-shared", "id-draft"], "/other": ["id-shared", "id-other"] } } as ComposerMemory };
  forgetHomeStarts(box, ["/gone"]);
  expect(revoke.mock.calls).toEqual([["blob:gone"]]);
  expect(doan.releaseAttachments.mock.calls).toEqual([[["id-gone"]]]);
  expect(box.current.thumbnails).toEqual({ shared: "blob:shared", draft: "blob:draft", other: "blob:other" });
  expect(box.current.lastKeys).toEqual({ "/other": ["shared", "other"] });
  expect(box.current.lastIds).toEqual({ "/other": ["id-shared", "id-other"] });
});

// PRODUCT §5 item 1: whatever disables Send with a reason, Send stays focusable and carries that reason as its tooltip
// and its accessible description, not only below the composer.
const sendTip = (tree: Record<string, unknown>[]) => {
  const tip = find(tree, props => Array.isArray(props.children) && (props.children as unknown[]).some(child => isValidElement<{ children?: unknown }>(child) && isValidElement<Record<string, unknown>>(child.props.children) && child.props.children.props["aria-label"] === "Send"));
  return (tip.children as unknown[]).map(child => isValidElement<{ children?: unknown }>(child) ? child.props.children : null).find(child => typeof child === "string");
};
test.each([
  ["no project", "Add a project to send.", {}, { entries: [] }],
  ["no ready agent", "No agent is ready to run.", { auth: { revision: 1, providers: [] } }, {}],
  ["text over the limit", "Shorten the message to send it.", { segments: textSegments("x".repeat(33000)) }, {}],
  ["attachments being checked", "Checking attachments", { attachments: [{ key: "a", id: "1", name: "brief.pdf", kind: "file", pasted: false, status: "checking", size: 10, path: "/Users/ada/brief.pdf" }] }, {}],
] as [string, string, Partial<ComposerMemory>, Partial<HeroComposerProps>][])("with %s Send stays focusable and carries the reason as its tooltip and description", (_name, reason, memory, props) => {
  const tree = setup({ segments: textSegments("Draw a pricing page."), ...memory }, props).render();
  const send = find(tree, item => item["aria-label"] === "Send");
  expect(send).toMatchObject({ "aria-disabled": true, "data-disabled": "" });
  expect(send.disabled).toBeUndefined();
  expect(find(tree, item => item.id === send["aria-describedby"]).children).toBe(reason);
  expect(sendTip(tree)).toBe(reason);
});


const pastedTextEvent = (text = "x".repeat(1000), types: string[] = ["text/plain"]) => ({
  preventDefault: vi.fn(), clipboardData: { files: [], types, getData: (type: string) => type === "text/plain" ? text : "chip data" },
});
function pasteHome(memory: Partial<ComposerMemory> = {}) {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  const setupResult = setup(memory);
  return { ...setupResult, render: mount(setupResult.props, vi.fn()).tree };
}

test("long pasted text keeps the selected field text, checks a file chip, blocks Send, then announces its lines", async () => {
  let saved!: (result: unknown) => void;
  doan.addPastedText!.mockReturnValueOnce(new Promise(resolve => { saved = resolve; }));
  const { box, render, start } = pasteHome({ segments: textSegments("Keep this selected request") });
  const event = pastedTextEvent("Checkout spec\r\n" + "x".repeat(1000));
  call(field(render()), "onPaste", event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(box.current.segments).toEqual(textSegments("Keep this selected request"));
  expect(box.current.attachments).toEqual([expect.objectContaining({ name: "Pasted text", kind: "file", pasted: true, status: "checking", lines: 2, excerpt: "Checkout spec" })]);
  call(field(render()), "onKeyDown", key("Enter"));
  expect(start).not.toHaveBeenCalled();
  expect(doan.addPastedText).toHaveBeenCalledWith("Checkout spec\n" + "x".repeat(1000), { lines: 2, excerpt: "Checkout spec" });
  saved({ ok: true, attachment: { id: "text-id", name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file", path: "/u/pasted-text-2026-11-24T08-20-00-000Z.txt", size: 1000, pasted: true, lines: 2, excerpt: "Checkout spec" } });
  await vi.waitFor(() => expect(box.current.attachments[0]?.status).toBe("ready"));
  expect(render().some(props => props.role === "status" && props.children === "Pasted text attached, 2 lines")).toBe(true);
  expect(render().some(props => props["aria-label"] === "Remove pasted text")).toBe(true);
  expect(render().some(props => props["aria-description"] === "Checkout spec")).toBe(true);
  call(field(render()), "onPaste", pastedTextEvent("Checkout spec\n" + "x".repeat(1000)));
  await vi.waitFor(() => expect(box.current.attachments.filter(a => a.status === "ready")).toHaveLength(2));
  expect(render().some(props => props.role === "status" && props.children === "Pasted text attached, 2 lines\u00a0")).toBe(true);
});

test("two quick text pastes from nine attachments reserve the last place before IPC settles", () => {
  doan.addPastedText!.mockReturnValue(new Promise(() => {}));
  const attachments = Array.from({ length: 9 }, (_, i) => ({ key: `${i}`, name: `${i}.pdf`, kind: "file" as const, pasted: false, status: "ready" as const }));
  const { box, render } = pasteHome({ attachments });
  const handler = field(render());
  call(handler, "onPaste", pastedTextEvent());
  call(handler, "onPaste", pastedTextEvent());
  expect(doan.addPastedText).toHaveBeenCalledOnce();
  expect(box.current.attachments).toHaveLength(10);
  expect(box.current.notice?.text).toBe("Only 10 attachments can be added, so the pasted text wasn’t added. Remove one and paste again.");
});

test("removing a Checking pasted text chip deletes the file when the save eventually finishes", async () => {
  let saved!: (result: unknown) => void;
  doan.addPastedText!.mockReturnValueOnce(new Promise(resolve => { saved = resolve; }));
  const { box, render } = pasteHome();
  call(field(render()), "onPaste", pastedTextEvent());
  call(find(render(), props => props["aria-label"] === "Remove pasted text"), "onClick", {});
  saved({ ok: true, attachment: { id: "late-text", name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file", pasted: true, path: "/u/pasted-text-2026-11-24T08-20-00-000Z.txt", size: 1000 } });
  await vi.waitFor(() => expect(doan.removeAttachment).toHaveBeenCalledWith("late-text"));
  expect(box.current.attachments).toEqual([]);
});

test.each(["command", "chip", "composing", "readOnly", "sending"])("long text in %s leaves the host paste alone and creates no IPC", async mode => {
  if (mode === "command") doan.listConversationSkills!.mockResolvedValue({ skills: [{ kind: "command", name: "compact", description: "Compact" }] });
  const { box, render } = pasteHome({ segments: textSegments(mode === "command" ? "/compact " : "Keep") });
  if (mode === "command") await Promise.resolve();
  if (mode === "sending") box.current.sending = { generation: 1, segments: textSegments("Keep"), preset: null, keys: [] };
  if (mode === "composing" || mode === "readOnly") hooks.refs[0]!.current = { composing: () => mode === "composing", element: () => ({ isContentEditable: mode !== "readOnly" }) };
  const event = pastedTextEvent(undefined, mode === "chip" ? ["text/plain", "application/x-doan-field+json"] : undefined);
  call(field(render()), "onPaste", event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(doan.addPastedText).not.toHaveBeenCalled();
  expect(box.current.attachments).toEqual([]);
});

test("ten Finder names take the files branch before long-text conversion", async () => {
  const { render } = pasteHome();
  const files = Array.from({ length: 10 }, (_, i) => new File(["x"], `${i}.txt`));
  const event = { preventDefault: vi.fn(), clipboardData: { files, types: ["Files", "text/plain"], getData: () => files.map(f => f.name).join("\n") } };
  call(field(render()), "onPaste", event);
  expect(doan.addAttachmentFiles).toHaveBeenCalledWith(files);
  expect(doan.addPastedText).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(doan.addAttachmentFiles).toHaveBeenCalledOnce());
});

test.each(["rejected", "null", "refused"])("a %s text save settles Checking with the text-specific failure", async failure => {
  if (failure === "rejected") doan.addPastedText!.mockRejectedValueOnce(new Error("disk"));
  else doan.addPastedText!.mockResolvedValueOnce(failure === "null" ? null : { ok: false, name: "Pasted text", error: "unreadable" });
  const { box, render } = pasteHome();
  call(field(render()), "onPaste", pastedTextEvent());
  await vi.waitFor(() => expect(box.current.notice?.text).toBe("Couldn’t save the pasted text. Paste it again."));
  expect(box.current.attachments).toEqual([]);
});

test("pasted text checks the normalized UTF-8 50 MB boundary before saving", async () => {
  doan.addPastedText!.mockReturnValue(new Promise(() => {}));
  const { box, render } = pasteHome();
  const cap = 50 * 1024 * 1024;
  call(field(render()), "onPaste", pastedTextEvent("é".repeat(cap / 2 - 1) + "\r\nX"));
  expect(doan.addPastedText).toHaveBeenCalledOnce();
  call(field(render()), "onPaste", pastedTextEvent("é".repeat(cap / 2) + "x"));
  expect(doan.addPastedText).toHaveBeenCalledOnce();
  expect(box.current.notice?.text).toBe("This text is over 50 MB, so it wasn’t attached.");
});

// Canvas chips: Home's composer holds segments and anchors, of the root chosen above it.
const CANVAS: Anchor = { canvas: { path: ".doan/canvases/doan-onboarding.html", id: "doan-onboarding" } };
const OTHER_CANVAS: Anchor = { canvas: { path: ".doan/canvases/pricing.html", id: "pricing" } };
const chipped = (anchor: Anchor = CANVAS): FieldSegment[] => [{ kind: "text", text: "Follow " }, { kind: "chip", anchor }, { kind: "text", text: " for the layout." }];
const NAMED = textSegments("Follow doan-onboarding for the layout.");
const WORKTREE: FolderEntry = { kind: "list", path: "/code/doan-wt", servedRev: 0, canvases: [], git: { common: "/code/doan-design/.git", main: "/code/doan-design", branch: "feat", worktrees: [] } };
// The line under the composer: a drag's refusal, the chip notice or the send reason.
function reasonLine(tree: Record<string, unknown>[]): unknown {
  const line = tree.find(props => props.className === "composer-reason");
  return line ? (line.children as { props: { children: unknown } }).props.children : null;
}
const pickProject = (render: () => Record<string, unknown>[], from: string, to: string) => {
  const projects = find(render(), props => typeof props.onValueChange === "function" && props.value === from);
  (projects.onValueChange as (key: string) => void)(to);
};

test("a Home start carries its canvas chips as anchors, and the last request keeps the chips", async () => {
  const { start, render } = setup({ segments: chipped(), root: ENTRY.path, chipRoot: ENTRY.path });
  render(); runEffects();
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0]![0]).toMatchObject({ root: ENTRY.path, text: "Follow {{1}} for the layout.", anchors: [CANVAS] });
  expect(start.mock.calls[0]![1]).toMatchObject({ root: ENTRY.path, segments: chipped() });
});

test("Home's field takes canvas chips of its root, shows their Open tooltip, and a press opens the canvas through App", () => {
  const onCanvasChip = vi.fn(async () => null);
  const { render } = setup({ segments: chipped(), root: ENTRY.path, chipRoot: ENTRY.path }, { onCanvasChip });
  const props = input(render());
  expect(props).toMatchObject({ chipRoot: ENTRY.path, canvasOpen: { id: null } });
  expect(props.chipDrag).toBeTypeOf("function");
  (props.onChipClick as (anchor: Anchor, chip: unknown) => void)(CANVAS, { isConnected: true, getBoundingClientRect: () => ({ left: 0, bottom: 0 }) });
  expect(onCanvasChip).toHaveBeenCalledWith(ENTRY.path, CANVAS.canvas);
});

test("Home registers its composer for canvas rows at Home's root, and refuses a chip while its start is out", () => {
  const { box, render } = setup({ root: ENTRY.path });
  render(); runEffects();
  const composer = chipComposer("home")!;
  expect(composer.root).toBe(ENTRY.path);
  expect(composer.canTake(CANVAS)).toBeNull();
  box.current = { ...box.current, sending: { generation: 1, segments: [], preset: null, keys: [] } };
  render();
  expect(composer.canTake(CANVAS)).toBe(CANVAS_CHIP_SENDING);
});

test("switching Home's project turns the old root's chips into their names with one notice; switching back keeps the names", () => {
  const { box, render } = setup({ segments: chipped(), root: ENTRY.path, chipRoot: ENTRY.path }, { entries: [ENTRY, B] });
  render(); runEffects();
  expect(box.current.segments).toEqual(chipped());
  pickProject(render, "/code/doan-design/.git", "/code/acme/.git");
  render(); runEffects();
  expect(box.current.segments).toEqual(NAMED);
  expect(reasonLine(render())).toBe("1 canvas chip became plain text. Its canvas is in another project.");
  // Said once: drawing again changes nothing, and the next edit takes the line away.
  render(); runEffects();
  expect(reasonLine(render())).toBe("1 canvas chip became plain text. Its canvas is in another project.");
  (input(render()).onChange as (value: FieldSegment[]) => void)(textSegments("Follow doan-onboarding for the layout!"));
  expect(reasonLine(render())).toBeNull();
  pickProject(render, "/code/acme/.git", "/code/doan-design/.git");
  render(); runEffects();
  expect(box.current.segments).toEqual(textSegments("Follow doan-onboarding for the layout!"));
  expect(reasonLine(render())).toBeNull();
});

test("switching Home's worktree says the chips' canvases are on another worktree", () => {
  const { box, render } = setup({ segments: [{ kind: "chip", anchor: CANVAS }, { kind: "text", text: " and " }, { kind: "chip", anchor: OTHER_CANVAS }], root: ENTRY.path, chipRoot: ENTRY.path }, { entries: [ENTRY, WORKTREE] });
  render(); runEffects();
  const other = find(render(), props => props.className === "doan-menu-item shell-worktree" && props["aria-current"] === "false");
  (other.onSelect as (event: unknown) => void)({ preventDefault: vi.fn() });
  render(); runEffects();
  expect(box.current).toMatchObject({ root: WORKTREE.path, segments: textSegments("doan-onboarding and pricing") });
  expect(reasonLine(render())).toBe("2 canvas chips became plain text. Their canvases are on another worktree.");
});

test("Edit on Home brings the request's chips back with its root; a request whose project left Home's list keeps only their names", () => {
  const last: LastRequest = { root: ENTRY.path, segments: chipped(), preset: null, attachments: [], provider: "claude", model: null, effort: null };
  const kept = setup({ root: B.path }, { entries: [ENTRY, B], restore: { request: last, seq: 1 } });
  for (let i = 0; i < 3; i++) { kept.render(); runEffects(); }
  expect(kept.box.current).toMatchObject({ root: ENTRY.path, segments: chipped() });
  expect(reasonLine(kept.render())).toBeNull();
  const gone = setup({ root: B.path }, { entries: [ENTRY, B], restore: { request: { ...last, root: "/code/gone" }, seq: 1 } });
  for (let i = 0; i < 3; i++) { gone.render(); runEffects(); }
  expect(gone.box.current.segments).toEqual(NAMED);
  expect(reasonLine(gone.render())).toBe("1 canvas chip became plain text. Its canvas is in another project.");
});

test("a start message a quit stopped comes back to Home with its canvas chips", async () => {
  doan.takeStartDraft!.mockResolvedValueOnce({ text: "Follow {{1}} for the layout.", anchors: [CANVAS], attachments: [], reason: "restarted" });
  const { box, render } = setup({ segments: textSegments("Also") });
  render(); runEffects();
  await vi.waitFor(() => expect(box.current.segments).toEqual([{ kind: "text", text: "Also\n\nFollow " }, { kind: "chip", anchor: CANVAS }, { kind: "text", text: " for the layout." }]));
});

test("a chip follows its canvas by id when the canvas moves", () => {
  const moved: FolderEntry = { ...ENTRY, canvases: [{ ...row("doan-onboarding"), path: ".doan/canvases/flows/onboarding.html" }] } as FolderEntry;
  const { box, render } = setup({ segments: chipped(), root: ENTRY.path, chipRoot: ENTRY.path }, { entries: [moved] });
  render(); runEffects();
  expect(box.current.segments[1]).toEqual({ kind: "chip", anchor: { canvas: { path: ".doan/canvases/flows/onboarding.html", id: "doan-onboarding" } } });
});

test("a refused canvas row drag over Home shows its reason in Home's reason place", () => {
  vi.stubGlobal("window", { doan, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const data = { types: [CANVAS_DRAG_TYPE], setData: vi.fn(), effectAllowed: "", dropEffect: "" } as unknown as DataTransfer;
  beginCanvasDrag({ root: B.path, path: ".doan/canvases/cart.html", id: "cart", judge: () => "Only canvases in doan-design can go in this message." }, data);
  try {
    const { render } = setup({ root: ENTRY.path });
    call(find(render(), props => props.className === "composer"), "onDragEnter", { dataTransfer: data, target: null, preventDefault: vi.fn() });
    const tree = render();
    expect(reasonLine(tree)).toBe("Only canvases in doan-design can go in this message.");
    expect(find(tree, props => props.className === "composer")["data-chip-refused"]).toBe("");
  } finally { endCanvasDrag(); }
});

// The default root (the loaded project, the last one) can change without the person touching Home; the chips stay.
test("a canvas chip pins Home's default root, so a draft whose project was never picked keeps its chips when the default changes", () => {
  const { box, render, props } = setup({}, { entries: [ENTRY, B], loaded: ENTRY.path });
  render(); runEffects();
  expect(box.current.root).toBeNull();
  (input(render()).onChange as (value: FieldSegment[]) => void)(chipped());
  expect(box.current.root).toBe(ENTRY.path);
  props.loaded = B.path;
  render(); runEffects(); render(); runEffects();
  expect(box.current).toMatchObject({ root: ENTRY.path, segments: chipped(), chipNotice: null });
  expect(reasonLine(render())).toBeNull();
});

test("a draft with text only keeps following the default root", () => {
  const { box, render, props } = setup({}, { entries: [ENTRY, B], loaded: ENTRY.path });
  render(); runEffects();
  (input(render()).onChange as (value: FieldSegment[]) => void)(textSegments("Draw a pricing page."));
  expect(box.current.root).toBeNull();
  props.loaded = B.path;
  render(); runEffects();
  expect(find(render(), props => typeof props["aria-label"] === "string" && (props["aria-label"] as string).startsWith("Project: "))["aria-label"]).toBe("Project: acme");
});

// A returned start that waited for a send lands under its own root: chips the field holds for another root become names.
test("a returned start that waited out a send turns the other root's chips into names when it lands", async () => {
  const reply = deferred<unknown>();
  doan.takeStartDraft!.mockReturnValueOnce(reply.promise as never);
  const { box, start, render } = setup({}, { entries: [ENTRY, B] });
  render(); runEffects();
  pickProject(render, "/code/doan-design/.git", "/code/acme/.git");
  render(); runEffects();
  const cart: Anchor = { canvas: { path: ".doan/canvases/cart.html", id: "cart" } };
  box.current = { ...box.current, segments: chipped(cart), chipRoot: B.path };
  const sent = pending();
  start.mockReturnValueOnce(sent.promise as never);
  call(field(render()), "onKeyDown", key("Enter"));
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  reply.resolve({ text: "Draw a pricing page.", anchors: [], attachments: [], reason: "restarted" });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(box.current.segments).toEqual(chipped(cart));
  sent.resolve({ error: "busy" });
  await vi.waitFor(() => expect(box.current.segments).toEqual(textSegments("Follow cart for the layout.\n\nDraw a pricing page.")));
  expect(box.current).toMatchObject({ root: ENTRY.path, chipRoot: ENTRY.path, chipNotice: "1 canvas chip became plain text. Its canvas is in another project." });
});

test("project picker shows only the thumbnail and name for a project with a linked source", () => {
  const linked: FolderEntry = { ...ENTRY, sources: [{ remote: "github.com/acme/storefront", state: "mapped", path: "/Users/ada/code/storefront", scope: [] }] };
  const { render } = setup({}, { entries: [linked], homeDirectory: "/Users/ada" });
  const item = find(render(), props => props.className === "doan-menu-item project-item");
  expect(words(item)).not.toContain("Source:");
  expect(words(item)).not.toContain("storefront");
  expect(render().filter(props => props.className === "source-menu-caption")).toEqual([]);
});
