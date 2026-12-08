import { Children, isValidElement, type ReactElement, type ReactNode, type RefObject } from "react";
import { expect, it, test, vi } from "vitest";
import { App, CanvasLoading, conversationOpenRefusal, menuCommand } from "./App";

const harness = vi.hoisted(() => ({ effects: [] as (() => (() => void) | undefined)[], dispose: vi.fn(), command: vi.fn(), updateEntries: vi.fn() }));
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect: (effect: () => (() => void) | undefined) => { harness.effects.push(effect); },
  useLayoutEffect: () => {},
  useRef: <T,>(initial: T) => ({ current: initial }),
  useCallback: <T,>(callback: T) => callback,
  useMemo: <T,>(factory: () => T) => factory(),
  useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, vi.fn()],
}));
vi.mock("./Toast", () => ({ useToast: () => ({ toast: null, element: null, show: vi.fn(), action: vi.fn() }) }));
vi.mock("./CanvasController", async importOriginal => ({
  ...await importOriginal<typeof import("./CanvasController")>(),
  CanvasController: class {
    dispose = harness.dispose;
    command = harness.command;
    updateEntries = harness.updateEntries;
    onPicked = vi.fn();
    onCapture = vi.fn();
  },
}));

it("unsubscribes both preload bridges across StrictMode effect setup, cleanup and setup", () => {
  const folders = new Set<(value: []) => void>();
  const commands = new Set<(value: "fit") => void>();
  const folderOff = vi.fn();
  const commandOff = vi.fn();
  vi.stubGlobal("window", { doan: {
    onFolders: (listener: (value: []) => void) => { folders.add(listener); return () => { folders.delete(listener); folderOff(); }; },
    onViewCommand: (listener: (value: "fit") => void) => { commands.add(listener); return () => { commands.delete(listener); commandOff(); }; },
  } });
  try {
    const tree = App();
    const workspace = Children.toArray(tree.props.children).find((child): child is ReactElement<{ children: ReactNode }> =>
      isValidElement(child) && child.type === "main");
    if (!workspace) throw new Error("Missing workspace");
    type CanvasRefs = Record<"viewport" | "board" | "overlay" | "dragLayer", RefObject<unknown>>;
    const pane = Children.toArray(workspace.props.children).find((child): child is ReactElement<CanvasRefs> =>
      isValidElement<CanvasRefs>(child) && "viewport" in child.props);
    if (!pane) throw new Error("Missing canvas pane");
    // React attaches the canvas nodes before running passive effects.
    for (const ref of [pane.props.viewport, pane.props.board, pane.props.overlay, pane.props.dragLayer]) ref.current = {};
    const setup = harness.effects[0];
    expect(setup).toBeTypeOf("function");
    const firstCleanup = setup?.();
    firstCleanup?.();
    const finalCleanup = setup?.();
    expect(folders.size).toBe(1);
    expect(commands.size).toBe(1);
    folders.forEach(listener => listener([]));
    commands.forEach(listener => listener("fit"));
    expect(harness.updateEntries).toHaveBeenCalledTimes(1);
    expect(harness.command).not.toHaveBeenCalled();
    finalCleanup?.();
    expect(folderOff).toHaveBeenCalledTimes(2);
    expect(commandOff).toHaveBeenCalledTimes(2);
    expect(harness.dispose).toHaveBeenCalledTimes(2);
    expect(folders.size).toBe(0);
    expect(commands.size).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});

it("routes each menu command to its own handler, and an unknown or removed command reaches none", () => {
  const to = { home: vi.fn(), quickOpen: vi.fn(), newConversation: vi.fn(), pickFromCanvas: vi.fn(), toggleSidebar: vi.fn(), toggleUi: vi.fn(), collapseAll: vi.fn(), find: vi.fn(), undoSelection: vi.fn(), redoSelection: vi.fn() };
  for (const name of ["nextResolved", "previousResolved", "future"]) menuCommand(name as never, to);
  for (const handler of Object.values(to)) expect(handler).not.toHaveBeenCalled();
  menuCommand("home", to); menuCommand("quickOpen", to);
  expect(to.home).toHaveBeenCalledOnce();
  expect(to.quickOpen).toHaveBeenCalledOnce();
  menuCommand("newConversation", to);
  expect(to.newConversation).toHaveBeenCalledOnce();
  menuCommand("addSelectionToConversation" as never, to);
  expect(to.pickFromCanvas).not.toHaveBeenCalled();
  menuCommand("pickFromCanvas", to);
  expect(to.pickFromCanvas).toHaveBeenCalledOnce();
  menuCommand("toggleSidebar", to);
  expect(to.toggleSidebar).toHaveBeenCalledOnce();
  menuCommand("toggleUi", to);
  expect(to.toggleUi).toHaveBeenCalledOnce();
  expect(to.toggleSidebar).toHaveBeenCalledOnce();
  menuCommand("collapseAll", to);
  expect(to.collapseAll).toHaveBeenCalledOnce();
  expect(to.toggleSidebar).toHaveBeenCalledOnce();
  // Edit > Find…, Find Next and Find Previous share one handler, which tells them apart.
  menuCommand("find", to); menuCommand("findNext", to); menuCommand("findPrevious", to);
  expect(to.find.mock.calls).toEqual([["find"], ["findNext"], ["findPrevious"]]);
  menuCommand("undoSelection", to); menuCommand("redoSelection", to);
  expect(to.undoSelection).toHaveBeenCalledOnce();
  expect(to.redoSelection).toHaveBeenCalledOnce();
  expect(to.home).toHaveBeenCalledOnce();
});

test("a Quick Open conversation that can no longer be opened names its quoted title and the cause", () => {
  expect(conversationOpenRefusal("deleted", "Tighten the checkout copy", "acme-web")).toBe("Couldn’t open “Tighten the checkout copy”. It was deleted.");
  expect(conversationOpenRefusal("missing", "Tighten the checkout copy", "acme-web")).toBe("Couldn’t open “Tighten the checkout copy”. The canvas isn’t in acme-web.");
  expect(conversationOpenRefusal("duplicate", "Tighten the checkout copy", "acme-web")).toBe("Couldn’t open “Tighten the checkout copy”. More than one canvas in acme-web uses this ID. Run doan check in a terminal to find them.");
  expect(conversationOpenRefusal("deleted", "Onboarding checklist for teams invited from the admin console, with the empty state", "acme-web"))
    .toBe("Couldn’t open “Onboarding checklist for teams invited from the admin consol…”. It was deleted.");
  expect(conversationOpenRefusal("deleted", "  ", "acme-web")).toBe("Couldn’t open this conversation. It was deleted.");
});

// A canvas that loads quickly never flashes its Loading line.
test("the canvas page's Loading line draws nothing first and waits 300 ms", () => {
  harness.effects.length = 0;
  expect(CanvasLoading()).toBeNull();
  const timeout = vi.spyOn(globalThis, "setTimeout");
  const cleanup = harness.effects.at(-1)!();
  expect(timeout).toHaveBeenCalledWith(expect.any(Function), 300);
  timeout.mockRestore();
  cleanup?.();
});
