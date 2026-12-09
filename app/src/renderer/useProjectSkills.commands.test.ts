import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import type { Provider } from "../main/agentAuth/types";
import type { SkillsCalls } from "./useProjectSkills";

// An ACP agent's commands are its conversation's: main answers only for a conversationId,
// with the server's unconfirmed commands as `passthrough`.
const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as { deps: unknown[] }[], pending: [] as (() => void)[], cursor: 0, refCursor: 0, effectCursor: 0 }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.states)) hooks.states[index] = initial;
    return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.states[index]) : next; }];
  },
  useRef: (value: unknown) => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; },
  useEffect: (run: () => void, deps: unknown[]) => {
    const index = hooks.effectCursor++, previous = hooks.effects[index];
    if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
    hooks.effects[index] = { deps };
    hooks.pending.push(run);
  },
}));
const { useProjectSkills } = await import("./useProjectSkills");

let list: Mock<SkillsCalls["listConversationSkills"]>;
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = [];
  list = vi.fn<SkillsCalls["listConversationSkills"]>(async () => ({ skills: [{ kind: "command", name: "compact", description: "" }], passthrough: ["share"] }));
});
afterEach(() => vi.unstubAllGlobals());
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
async function render(provider: Provider, conversationId?: string) {
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  let result = useProjectSkills({ listConversationSkills: list }, "/code/doan", provider, "idle", 0, conversationId);
  for (const run of hooks.pending) run();
  await settle();
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  result = useProjectSkills({ listConversationSkills: list }, "/code/doan", provider, "idle", 0, conversationId);
  return result;
}

test("an ACP conversation reads its commands and unconfirmed names by its id", async () => {
  const result = await render("copilot", "c1");
  expect(list).toHaveBeenCalledWith({ root: "/code/doan", provider: "copilot", conversationId: "c1" });
  expect(result.skills).toEqual([{ kind: "command", name: "compact", description: "" }]);
  expect(result.passthrough).toEqual(["share"]);
});

test("an ACP agent without a conversation reads nothing and lists nothing", async () => {
  const result = await render("copilot");
  expect(list).not.toHaveBeenCalled();
  expect(result.skills).toEqual([]);
  expect(result.passthrough).toEqual([]);
});

// Claude Code's and Codex's commands are the fixed allowlist of the folder's read, the same in every conversation of the root.
test("Claude Code and Codex read by the root alone, with or without a conversation", async () => {
  const result = await render("codex", "c2");
  expect(list).toHaveBeenCalledWith({ root: "/code/doan", provider: "codex" });
  expect(result.skills).toHaveLength(1);
});

test("another conversation's list is not shown while its own is read", async () => {
  list.mockImplementationOnce(async () => ({ skills: [{ kind: "command", name: "share-a", description: "" }], passthrough: ["a"] }));
  await render("copilot", "c1");
  list.mockImplementationOnce(() => new Promise(() => {}));
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  const other = useProjectSkills({ listConversationSkills: list }, "/code/doan", "copilot", "idle", 0, "c2");
  expect(other.skills).toEqual([]);
  expect(other.passthrough).toEqual([]);
});

test("Antigravity reads project skills and fixed commands without a conversation, and passes conversationId once one exists", async () => {
  list.mockResolvedValueOnce({
    skills: [
      { kind: "skill", name: "deploy", description: "Ship." },
      { kind: "command", name: "compact", description: "Compact." },
    ],
  });
  const pre = await render("antigravity");
  expect(list).toHaveBeenCalledWith({ root: "/code/doan", provider: "antigravity" });
  expect(pre.skills).toEqual([
    { kind: "skill", name: "deploy", description: "Ship." },
    { kind: "command", name: "compact", description: "Compact." },
  ]);
  expect(pre.passthrough).toEqual([]);

  // Transitioning from null to c1 keeps the root skills/commands while c1's read is still pending (no flicker).
  let resolveC1!: (reply: { skills: { kind: "skill" | "command"; name: string; description: string }[]; passthrough: string[] }) => void;
  list.mockImplementationOnce(() => new Promise(resolve => { resolveC1 = resolve; }));
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  const pendingC1 = useProjectSkills({ listConversationSkills: list }, "/code/doan", "antigravity", "idle", 0, "c1");
  for (const run of hooks.pending) run();
  expect(list).toHaveBeenLastCalledWith({ root: "/code/doan", provider: "antigravity", conversationId: "c1" });
  expect(pendingC1.skills).toEqual(pre.skills);
  expect(pendingC1.passthrough).toEqual([]);

  resolveC1({ skills: pre.skills as { kind: "skill" | "command"; name: string; description: string }[], passthrough: ["goal", "learn"] });
  await settle();
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  const loadedC1 = useProjectSkills({ listConversationSkills: list }, "/code/doan", "antigravity", "idle", 0, "c1");
  expect(loadedC1.skills).toEqual(pre.skills);
  expect(loadedC1.passthrough).toEqual(["goal", "learn"]);

  // Switching to c2 keeps root skills/commands while dropping c1's passthrough until c2 answers.
  list.mockImplementationOnce(() => new Promise(() => {}));
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  const pendingC2 = useProjectSkills({ listConversationSkills: list }, "/code/doan", "antigravity", "idle", 0, "c2");
  expect(pendingC2.skills).toEqual(pre.skills);
  expect(pendingC2.passthrough).toEqual([]);
});

test("Grok reads the root's skills and commands without a conversation, keeps them while a conversation's read is out, and adds its passthrough", async () => {
  const rows = [{ kind: "skill" as const, name: "alpha", description: "Alpha." }, { kind: "command" as const, name: "compact", description: "Compress." }];
  list.mockResolvedValueOnce({ skills: rows });
  const home = await render("grok");
  expect(list).toHaveBeenCalledWith({ root: "/code/doan", provider: "grok" });
  expect(home.skills).toEqual(rows);
  expect(home.passthrough).toEqual([]);
  list.mockImplementationOnce(() => new Promise(() => {}));
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  const pending = useProjectSkills({ listConversationSkills: list }, "/code/doan", "grok", "idle", 0, "c1");
  for (const run of hooks.pending) run();
  expect(list).toHaveBeenLastCalledWith({ root: "/code/doan", provider: "grok", conversationId: "c1" });
  expect(pending.skills).toEqual(rows);
  expect(pending.passthrough).toEqual([]);
});

// A failed list read keeps the last skills, and still takes the conversation's passthrough names main answered with it.
test("Grok keeps its last skills and takes the conversation's passthrough when the list read fails", async () => {
  const rows = [{ kind: "skill" as const, name: "alpha", description: "Alpha." }];
  list.mockResolvedValueOnce({ skills: rows });
  await render("grok");
  list.mockResolvedValueOnce({ error: "session_unavailable", passthrough: ["goal"] });
  const failed = await render("grok", "c1");
  expect(list).toHaveBeenLastCalledWith({ root: "/code/doan", provider: "grok", conversationId: "c1" });
  expect(failed.skills).toEqual(rows);
  expect(failed.passthrough).toEqual(["goal"]);
});
