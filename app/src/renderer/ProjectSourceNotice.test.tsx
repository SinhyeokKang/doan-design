import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as ({ deps: unknown[] | undefined; cleanup?: () => void } | undefined)[],
  pending: [] as (() => void)[], cursor: 0, refCursor: 0, effectCursor: 0,
}));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  const effect = (run: () => unknown, deps?: unknown[]) => {
    const index = hooks.effectCursor++, previous = hooks.effects[index];
    if (previous && deps && previous.deps && deps.length === previous.deps.length && deps.every((dep, i) => Object.is(dep, previous.deps![i]))) return;
    const slot: { deps: unknown[] | undefined; cleanup?: () => void } = { deps };
    hooks.effects[index] = slot;
    hooks.pending.push(() => { previous?.cleanup?.(); const cleanup = run(); if (typeof cleanup === "function") slot.cleanup = cleanup as () => void; });
  };
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = hooks.cursor++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.states[index]) : next; }];
    },
    useRef: (value: unknown) => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; },
    useEffect: effect,
  };
});

import type { ProjectSource } from "../main/source";
import { ProjectSourceNotice } from "./ProjectSourceNotice";

function all(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Object.values(node.props).flatMap(value => Array.isArray(value) || isValidElement(value) ? all(value as ReactNode) : [])];
}
const words = (node: unknown): string => Array.isArray(node) ? node.map(words).join("") : typeof node === "string" || typeof node === "number" ? String(node) : isValidElement<Record<string, unknown>>(node) ? words(node.props.children) : "";

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
let chooseConfigPath: ReturnType<typeof vi.fn>;
let writeConfig: ReturnType<typeof vi.fn>;
let tree: ReactNode;

function render(source: ProjectSource | undefined) {
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  tree = ProjectSourceNotice({ root: "/work/doan", source, home: "/Users/alex" });
  const pending = hooks.pending;
  hooks.pending = [];
  for (const fn of pending) fn();
}

beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  chooseConfigPath = vi.fn();
  writeConfig = vi.fn();
  vi.stubGlobal("window", { doan: { chooseConfigPath, writeConfig } });
});
afterEach(() => {
  for (const slot of hooks.effects) slot?.cleanup?.();
  vi.unstubAllGlobals();
});

test("clears stale refusal failure when source recovers to mapped", async () => {
  const missing: ProjectSource = { remote: "github.com/acme/app", state: "missing", path: "/work/app", scope: [] };
  const mapped: ProjectSource = { remote: "github.com/acme/app", state: "mapped", path: "/work/app", scope: [] };
  chooseConfigPath.mockResolvedValueOnce({ kind: "selected", choiceId: "c1", path: "/work/wrong" });
  writeConfig.mockResolvedValueOnce({ kind: "error", message: "Wrong repository" });

  render(missing);
  const btn = all(tree).find(el => el.type === "button")!;
  (btn.props.onClick as () => void)();
  await flush();
  render(missing);
  expect(all(tree).find(el => el.props.role === "alert")).toBeDefined();
  expect(words(tree)).toContain("Wrong repository");

  // Source recovers to mapped, then later goes missing again: old refusal must not reappear.
  render(mapped);
  expect(tree).toBeNull();
  render(missing);
  expect(all(tree).find(el => el.props.role === "alert")).toBeUndefined();
  expect(words(tree)).not.toContain("Wrong repository");
});

test("ignores rejection from an older remote after source switches to another remote", async () => {
  const remoteA: ProjectSource = { remote: "github.com/acme/a", state: "missing", path: "/work/a", scope: [] };
  const remoteB: ProjectSource = { remote: "github.com/acme/b", state: "missing", path: "/work/b", scope: [] };
  let rejectPick!: (err: Error) => void;
  chooseConfigPath.mockReturnValueOnce(new Promise((_, reject) => { rejectPick = reject; }));

  render(remoteA);
  const btn = all(tree).find(el => el.type === "button")!;
  (btn.props.onClick as () => void)();
  // While picking for remoteA, source switches to remoteB, then rejects, then switches back to remoteA.
  render(remoteB);
  rejectPick(new Error("picker boom"));
  await flush();
  render(remoteA);
  expect(all(tree).find(el => el.props.role === "alert")).toBeUndefined();
  expect(words(tree)).not.toContain("picker boom");
});
