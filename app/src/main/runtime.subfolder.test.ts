import { expect, test, vi } from "vitest";
import type { OnboardingResponse, OpenResponse, WorkOther, WorkRequest } from "../formats/types";
import { validateWorkResponse } from "../formats/validate";
import { cliPlayError } from "./prototype/cliPlay";
import type { FolderState } from "./folderState";
import { answerLine } from "./runtime";
import { othersOnCanvas } from "./workOthers";
import { applyWork, workItems, type WorkState } from "./workState";

// A canvas in a subfolder is work like one at the top: answerLine's path check is the listing rule.
const token = "secret", root = "/repo", path = ".doan/ds/inputs/bo-button.html";
const now = 1_000_000;
function service() {
  let work: WorkState = { roots: [root], sessions: [] };
  return {
    isOpen: (value: string) => value === root, selection: () => null, selections: () => [], conversationWork: vi.fn(),
    work: (request: WorkRequest) => { work = applyWork(work, request, now); },
    workOthers: (request: WorkRequest): WorkOther[] => request.action === "done" ? [] : othersOnCanvas({ request, now, work: workItems(work), conversationWork: [], liveTurns: new Map() }),
    onboarding: async (): Promise<OnboardingResponse> => ({ v: 2, ok: false, error: { code: "bad_request", message: "unused" } }),
    open: async (): Promise<OpenResponse> => ({ v: 4, ok: false, error: { code: "busy", message: "unused" } }), handoff: () => null, send: () => null,
    playPrototype: () => cliPlayError("not_ready", "unused"), remove: async () => ({ v: 7 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }), sort: async () => ({ v: 9 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }), renderCheck: vi.fn(), render: () => ({ v: 10 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }),
    roots: () => [root], readRoot: vi.fn(async (): Promise<FolderState> => ({ kind: "uninitialized" })), adopt: vi.fn(),
  };
}
const send = async (state: ReturnType<typeof service>, request: object) => {
  const answer = await answerLine(JSON.stringify({ v: 3, token, root, ...request }), token, state);
  expect(validateWorkResponse(answer)).toBe(true);
  return answer;
};

test("two sessions on the same subfolder canvas see each other as others", async () => {
  const state = service();
  expect(await send(state, { action: "start", path, session: "a", provider: "claude" })).toEqual({ v: 3, ok: true });
  expect(await send(state, { action: "update", path, frame: "card", note: "Tightening spacing", session: "b", provider: "codex" }))
    .toEqual({ v: 3, ok: true, others: [{ kind: "terminal", provider: "claude" }] });
  expect(await send(state, { action: "start", path, session: "a", provider: "claude" }))
    .toEqual({ v: 3, ok: true, others: [{ kind: "terminal", provider: "codex", frame: "card", note: "Tightening spacing" }] });
  // The same file name in another folder is another canvas.
  expect(await send(state, { action: "start", path: ".doan/ds/bo-button.html", session: "c", provider: "claude" })).toEqual({ v: 3, ok: true });
});

// A hidden file at the top was a valid v3 path before subfolders; it is not a listed canvas, so an older CLI's signal for it
// is refused now (reported there as delivered: false).
test("a work path the listing leaves out is refused at any depth, a hidden file at the top included, and nothing is applied", async () => {
  const state = service();
  const work = vi.spyOn(state, "work");
  for (const bad of [".doan/canvases/.draft.html", ".doan/ds/.drafts/a.html", ".doan/ds/inputs/.a.html", ".doan/ds/inputs//a.html", ".doan/ds/inputs/a.HTML", ".doan/ds/inputs/../a.html"]) {
    expect(await send(state, { action: "start", path: bad }), bad).toMatchObject({ v: 3, ok: false, error: { code: "bad_request" } });
  }
  expect(work).not.toHaveBeenCalled();
});
