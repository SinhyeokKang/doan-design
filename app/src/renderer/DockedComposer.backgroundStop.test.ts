import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Hooks run as plain state, kept by call order, so the host's hook can be called without React rendering it.
const hooks = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, mocked: false }));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!hooks.mocked) return actual.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.states[index]) : next; }];
    },
  };
});
const { useBackgroundStop } = await import("./DockedComposer");

type Background = { turnId: string; stopping?: true } | null;
let answers: ((ok: boolean) => void)[];
let stop: ReturnType<typeof vi.fn<(conversationId: string, turnId: string) => Promise<boolean>>>;
beforeEach(() => {
  hooks.states = []; hooks.mocked = true; answers = [];
  stop = vi.fn(() => new Promise<boolean>(resolve => { answers.push(resolve); }));
});
afterEach(() => { hooks.mocked = false; });
// One render; a render that changed state runs again, as React would before it commits.
function hook(conversationId: string | null, background: Background) {
  for (let round = 0; round < 5; round++) {
    const before = [...hooks.states];
    hooks.cursor = 0;
    const result = useBackgroundStop(conversationId, background, stop);
    if (before.length === hooks.states.length && before.every((value, i) => Object.is(value, hooks.states[i]))) return result;
  }
  throw new Error("did not settle");
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test("a press stops that conversation's work once, by its turn, and shows Stopping until main answers", async () => {
  expect(hook("c1", { turnId: "t1" }).stopping).toBe(false);
  hook("c1", { turnId: "t1" }).press("t1");
  expect(stop).toHaveBeenCalledExactlyOnceWith("c1", "t1");
  expect(hook("c1", { turnId: "t1" }).stopping).toBe(true);
  hook("c1", { turnId: "t1" }).press("t1");
  expect(stop).toHaveBeenCalledOnce();
  answers[0]!(true);
  await settle();
  // Main drops the work once its process group is gone.
  expect(hook("c1", { turnId: "t1", stopping: true }).stopping).toBe(true);
  expect(hook("c1", null).stopping).toBe(false);
});

test("a stop that failed takes the press away, so the slot is Stop again", async () => {
  hook("c1", { turnId: "t1" }).press("t1");
  answers[0]!(false);
  await settle();
  expect(hook("c1", { turnId: "t1" }).stopping).toBe(false);
  stop.mockRejectedValueOnce(new Error("gone"));
  hook("c1", { turnId: "t1" }).press("t1");
  await settle();
  expect(hook("c1", { turnId: "t1" }).stopping).toBe(false);
});

test("main's own stopping, from another window's press, shows Stopping and takes no press", () => {
  expect(hook("c1", { turnId: "t1", stopping: true }).stopping).toBe(true);
  hook("c1", { turnId: "t1", stopping: true }).press("t1");
  expect(stop).not.toHaveBeenCalled();
});

// Main answers this press at once while the other window's Stop is under way; that one then fails.
test("a press main answered for another window's stop goes when main's stopping ends without the work ending", async () => {
  hook("c1", { turnId: "t1" }).press("t1");
  hook("c1", { turnId: "t1", stopping: true });
  answers[0]!(true);
  await settle();
  expect(hook("c1", { turnId: "t1", stopping: true }).stopping).toBe(true);
  expect(hook("c1", { turnId: "t1" }).stopping).toBe(false);
});

test("the press belongs to its conversation: another one shown is not stopping, and none shown takes no press", () => {
  hook("c1", { turnId: "t1" }).press("t1");
  expect(hook("c2", { turnId: "t1" }).stopping).toBe(false);
  expect(hook("c1", { turnId: "t1" }).stopping).toBe(true);
  hooks.states = [];
  hook(null, null).press("t1");
  expect(stop).toHaveBeenCalledOnce();
});
