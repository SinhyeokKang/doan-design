import { describe, expect, test } from "vitest";
import type { FolderEntry, GitInfo } from "../main/view";
import { groupProjects } from "./homeCards";
import { cardsSettled, IDLE, moveProject, projectDrag, projectDropSlot, type DragEvent, type DragState } from "./projectOrder";
import { shownFolders } from "./shellNavigation";

const git = (repo: string, main = `/code/${repo}`): GitInfo => ({ common: `/code/${repo}/.git`, main, worktrees: [main] });
const list = (path: string, repo?: string): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: [], ...(repo ? { git: git(repo) } : {}) });
const hidden = (path: string, repo: string): FolderEntry => ({ path, kind: "uninitialized", lastCommon: `/code/${repo}/.git`, autoRegistered: true });
const lastCommon = (all: readonly FolderEntry[]) => new Map(all.flatMap(entry => entry.lastCommon ? [[entry.path, entry.lastCommon]] : []));
// The sidebar's cards: built from the shown rows, as App does.
const visible = (all: readonly FolderEntry[]) => { const shown = shownFolders(all); return groupProjects(shown, lastCommon(shown)).map(card => card.key); };
const key = (repo: string) => `/code/${repo}/.git`;

// PRODUCT §5 item 1: a project moves as one unit (its whole worktree group, hidden worktrees included), between projects.
describe("moveProject", () => {
  const a = list("/code/a", "a"), b = list("/code/b", "b"), c = list("/code/c", "c"), d = list("/code/d", "d");
  const all = [a, b, c, d];
  const keys = visible(all);

  test("moves a project to the front", () => {
    expect(moveProject(all, keys, key("c"), 0)).toEqual(["/code/c", "/code/a", "/code/b", "/code/d"]);
  });

  test("moves a project to the end", () => {
    expect(moveProject(all, keys, key("a"), 4)).toEqual(["/code/b", "/code/c", "/code/d", "/code/a"]);
  });

  test("moves a project down between two others", () => {
    expect(moveProject(all, keys, key("a"), 2)).toEqual(["/code/b", "/code/a", "/code/c", "/code/d"]);
  });

  test("a place right before or after the project keeps the order", () => {
    expect(moveProject(all, keys, key("b"), 1)).toEqual(["/code/a", "/code/b", "/code/c", "/code/d"]);
    expect(moveProject(all, keys, key("b"), 2)).toEqual(["/code/a", "/code/b", "/code/c", "/code/d"]);
  });

  test("a project's hidden auto-registered worktree moves with it, in its relative order", () => {
    const withHidden = [a, list("/code/b", "b"), hidden("/code/b-wt", "b"), c];
    expect(moveProject(withHidden, visible(withHidden), key("b"), 0)).toEqual(["/code/b", "/code/b-wt", "/code/a", "/code/c"]);
  });

  test("a hidden root saved before its project's shown root still moves with the project", () => {
    // reconcileProjects sees only the shown roots, so the hidden one must come from the full list.
    const withHidden = [a, hidden("/code/b-wt", "b"), c, list("/code/b", "b")];
    expect(moveProject(withHidden, visible(withHidden), key("b"), 0)).toEqual(["/code/b-wt", "/code/b", "/code/a", "/code/c"]);
  });

  test("a project whose roots are scattered moves as one block", () => {
    const b2: FolderEntry = { path: "/code/b-feat", kind: "list", servedRev: 0, canvases: [], git: { common: key("b"), main: "/code/b", worktrees: ["/code/b", "/code/b-feat"] } };
    const scattered = [b, a, b2, c];
    expect(moveProject(scattered, visible(scattered), key("b"), 3)).toEqual(["/code/a", "/code/c", "/code/b", "/code/b-feat"]);
  });

  test("the other projects keep their relative order, scattered roots included", () => {
    const c2: FolderEntry = { path: "/code/c-feat", kind: "list", servedRev: 0, canvases: [], git: { common: key("c"), main: "/code/c", worktrees: ["/code/c", "/code/c-feat"] } };
    const scattered = [c, a, c2, d];
    expect(moveProject(scattered, visible(scattered), key("d"), 1)).toEqual(["/code/c", "/code/d", "/code/a", "/code/c-feat"]);
  });

  test("one place up moves one shown place even past a project whose every root is hidden", () => {
    const withHiddenCard = [a, hidden("/code/h-wt", "h"), b];
    const shown = visible(withHiddenCard);
    expect(shown).toEqual([key("a"), key("b")]);
    const next = moveProject(withHiddenCard, shown, key("b"), 0);
    expect(next).toEqual(["/code/b", "/code/a", "/code/h-wt"]);
    expect(visible(next.map(path => withHiddenCard.find(entry => entry.path === path)!))).toEqual([key("b"), key("a")]);
  });

  test("one place down moves one shown place past a project whose every root is hidden", () => {
    const withHiddenCard = [a, hidden("/code/h-wt", "h"), b, c];
    const next = moveProject(withHiddenCard, visible(withHiddenCard), key("a"), 2);
    expect(visible(next.map(path => withHiddenCard.find(entry => entry.path === path)!))).toEqual([key("b"), key("a"), key("c")]);
  });

  test("returns the same set of roots", () => {
    const withHidden = [a, hidden("/code/b-wt", "b"), b, c, d];
    const next = moveProject(withHidden, visible(withHidden), key("d"), 0);
    expect([...next].sort()).toEqual(withHidden.map(entry => entry.path).sort());
  });

  test("a project outside git is keyed by its path", () => {
    const plain = [list("/notes"), a, b];
    expect(moveProject(plain, visible(plain), "/notes", 3)).toEqual(["/code/a", "/code/b", "/notes"]);
  });
});

describe("projectDropSlot", () => {
  const column = { left: 0, right: 240, top: 0, bottom: 600 };
  const view = { top: 100, bottom: 600 };
  // Three 32px collapsed blocks with 16px gaps, from y 120.
  const blocks = [{ top: 120, bottom: 152 }, { top: 168, bottom: 200 }, { top: 216, bottom: 248 }];
  const at = (y: number, x = 100) => ({ x, y });

  test("the upper half of a block is the place before it, the lower half the place after it", () => {
    expect(projectDropSlot(at(218), column, view, blocks, 0)).toBe(2);
    expect(projectDropSlot(at(246), column, view, blocks, 0)).toBe(3);
    expect(projectDropSlot(at(122), column, view, blocks, 2)).toBe(0);
    expect(projectDropSlot(at(150), column, view, blocks, 2)).toBe(1);
  });

  test("a gap between blocks is the place before the next block", () => {
    expect(projectDropSlot(at(208), column, view, blocks, 0)).toBe(2);
  });

  test("the dragged block's own places show nothing", () => {
    expect(projectDropSlot(at(170), column, view, blocks, 1)).toBeNull();
    expect(projectDropSlot(at(198), column, view, blocks, 1)).toBeNull();
    expect(projectDropSlot(at(160), column, view, blocks, 1)).toBeNull();
    expect(projectDropSlot(at(208), column, view, blocks, 1)).toBeNull();
  });

  test("above the first block, Search, Home and the Projects heading included, is the first place", () => {
    expect(projectDropSlot(at(116), column, view, blocks, 2)).toBe(0);
    expect(projectDropSlot(at(20), column, view, blocks, 2)).toBe(0);
  });

  test("the space under the last block is the end", () => {
    expect(projectDropSlot(at(400), column, view, blocks, 0)).toBe(3);
    expect(projectDropSlot(at(599), column, view, blocks, 0)).toBe(3);
  });

  test("outside the sidebar column there is no place", () => {
    expect(projectDropSlot(at(218, 300), column, view, blocks, 0)).toBeNull();
    expect(projectDropSlot(at(218, -1), column, view, blocks, 0)).toBeNull();
    expect(projectDropSlot(at(650), column, view, blocks, 0)).toBeNull();
    expect(projectDropSlot(at(-5), column, view, blocks, 2)).toBeNull();
  });

  test("a tall open block offers only its edge in view", () => {
    // Block 1 runs from 168 to 900; only its top is in view.
    const tall = [{ top: 120, bottom: 152 }, { top: 168, bottom: 900 }, { top: 916, bottom: 948 }];
    // From block 0 that edge is its own place after it.
    expect(projectDropSlot(at(580), column, view, tall, 0)).toBeNull();
    expect(projectDropSlot(at(580), column, view, tall, 2)).toBe(1);
    // Scrolled so only its bottom is in view.
    const scrolled = [{ top: -400, bottom: -368 }, { top: -352, bottom: 380 }, { top: 396, bottom: 428 }];
    expect(projectDropSlot(at(150), column, view, scrolled, 0)).toBe(2);
  });

  test("a tall block with neither edge in view shows no place", () => {
    const tall = [{ top: -400, bottom: -368 }, { top: -352, bottom: 900 }, { top: 916, bottom: 948 }];
    expect(projectDropSlot(at(300), column, view, tall, 2)).toBeNull();
  });

  test("the first place is not offered while the first block is scrolled out of view", () => {
    const scrolled = [{ top: 60, bottom: 92 }, { top: 108, bottom: 140 }, { top: 156, bottom: 188 }];
    expect(projectDropSlot(at(20), column, view, scrolled, 2)).toBeNull();
  });

  test("one block alone has no other place", () => {
    expect(projectDropSlot(at(100), column, view, [blocks[0]!], 0)).toBeNull();
    expect(projectDropSlot(at(400), column, view, [blocks[0]!], 0)).toBeNull();
  });
});

describe("projectDrag", () => {
  const keys = ["k1", "k2", "k3"];
  const press = (over: Partial<Extract<DragEvent, { type: "press" }>> = {}): DragEvent => ({ type: "press", key: "k2", pointerId: 1, x: 10, y: 10, button: 0, ctrlKey: false, onControl: false, menuOpen: false, keys, locked: false, settled: true, ...over });
  const move = (x: number, y: number, buttons = 1, pointerId = 1): DragEvent => ({ type: "move", pointerId, x, y, buttons });
  const run = (events: DragEvent[], from: DragState = IDLE) => {
    let state = from;
    const steps = events.map(event => { const step = projectDrag(state, event); state = step.state; return step; });
    return { state, steps, last: steps.at(-1)! };
  };
  const dragging = () => run([press(), move(10, 20)]).state;

  test("a press arms the drag without starting it", () => {
    const { state, last } = run([press()]);
    expect(state.phase).toBe("pressed");
    expect(last.outcome).toBe("none");
  });

  test("moving 4px or less and releasing is a click", () => {
    const { state, last } = run([press(), move(14, 10), { type: "release", pointerId: 1 }]);
    expect(state.phase).toBe("idle");
    expect(last.outcome).toBe("click");
    expect(last.suppressClick).toBe(false);
  });

  test("moving past 4px starts the drag", () => {
    const { state, last } = run([press(), move(10, 15)]);
    expect(state).toMatchObject({ phase: "dragging", key: "k2" });
    expect(last.outcome).toBe("start");
  });

  test("releasing a started drag drops it and suppresses the click, even in place", () => {
    const { state, last } = run([{ type: "release", pointerId: 1 }], dragging());
    expect(state.phase).toBe("idle");
    expect(last).toMatchObject({ outcome: "drop", key: "k2", suppressClick: true });
  });

  test("cancelling a started drag suppresses the click", () => {
    for (const reason of ["escape", "lostCapture", "blur", "hideSidebar", "lock"] as const) {
      const { state, last } = run([{ type: "cancel", reason }], dragging());
      expect(state.phase).toBe("idle");
      expect(last).toMatchObject({ outcome: "cancel", suppressClick: true });
    }
  });

  test("a cancel before the threshold drops the armed press without a drag", () => {
    const { state, last } = run([press(), { type: "cancel", reason: "blur" }]);
    expect(state.phase).toBe("idle");
    expect(last).toMatchObject({ outcome: "cancel", suppressClick: false });
  });

  test("a cancel while idle does nothing", () => {
    expect(projectDrag(IDLE, { type: "cancel", reason: "escape" })).toEqual({ state: IDLE, outcome: "none", suppressClick: false });
  });

  test("does not start on a control, with a secondary or Control-click, or with a menu open", () => {
    for (const over of [{ onControl: true }, { button: 2 }, { button: 1 }, { ctrlKey: true }, { menuOpen: true }]) {
      expect(run([press(over), move(10, 40)]).state.phase).toBe("idle");
    }
  });

  test("does not start with one project, during a page lock or before the cards are settled", () => {
    for (const over of [{ keys: ["k2"] }, { locked: true }, { settled: false }]) {
      expect(run([press(over), move(10, 40)]).state.phase).toBe("idle");
    }
  });

  test("a move with the primary button up ends the drag as cancelled", () => {
    const { state, last } = run([move(10, 40, 0)], dragging());
    expect(state.phase).toBe("idle");
    expect(last).toMatchObject({ outcome: "cancel", suppressClick: true });
    expect(run([press(), move(10, 40, 2)]).state.phase).toBe("idle");
  });

  test("the next press of the same pointer cancels a drag left behind", () => {
    const { state, last } = run([press()], dragging());
    expect(state.phase).toBe("idle");
    expect(last).toMatchObject({ outcome: "cancel", suppressClick: true });
  });

  test("moves of another pointer are ignored", () => {
    expect(run([press(), move(10, 80, 1, 2)]).state.phase).toBe("pressed");
  });

  test("a change in the set of projects cancels the drag", () => {
    expect(run([{ type: "projects", keys: ["k1", "k2", "k3", "k4"] }], dragging())).toMatchObject({ state: IDLE, last: { outcome: "cancel", suppressClick: true } });
    expect(run([{ type: "projects", keys: ["k1", "k3"] }], dragging()).state.phase).toBe("idle");
  });

  test("the dragged project disappearing cancels an armed press too", () => {
    expect(run([press(), { type: "projects", keys: ["k1", "k3"] }]).state.phase).toBe("idle");
  });

  test("the same projects with a new layout keep the drag", () => {
    const state = dragging();
    expect(projectDrag(state, { type: "projects", keys: [...keys] })).toEqual({ state, outcome: "none", suppressClick: false });
  });
});

describe("cardsSettled", () => {
  test("false while a reading root has no last project key", () => {
    expect(cardsSettled([list("/code/a", "a"), { path: "/code/x", kind: "loading" }])).toBe(false);
  });

  test("true once every reading root has a last project key", () => {
    expect(cardsSettled([list("/code/a", "a"), { path: "/code/x", kind: "loading", lastCommon: key("a") }])).toBe(true);
    expect(cardsSettled([list("/code/a", "a"), { path: "/code/y", kind: "notFound" }])).toBe(true);
    expect(cardsSettled([])).toBe(true);
  });
});
