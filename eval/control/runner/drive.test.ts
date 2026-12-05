import assert from "node:assert/strict";
import { test } from "node:test";
import { Abort, driveTurn, type Session, type TurnRequest } from "./app.ts";

type Reply = Record<string, unknown>;

// A scripted app: readConversation replies come in order, the last one repeats.
function fakeSession(reads: Reply[]): { session: Session; calls: [string, unknown][] } {
  const calls: [string, unknown][] = [];
  let i = 0;
  const session = {
    cleaning: false,
    call: async (name: string, arg: unknown) => {
      calls.push([name, arg]);
      if (name === "startConversation") return { conversationId: "c1" };
      if (name === "readConversation") return reads[Math.min(i++, reads.length - 1)];
      if (name === "listConversations") return [{ conversationId: "c1", working: false }];
      return undefined;
    },
  } as unknown as Session;
  return { session, calls };
}

const options = [{ id: "always", kind: "allowAlways" }, { id: "once", kind: "allow" }, { id: "no", kind: "deny" }];
const request = (session: Session, abort: () => string | null = () => null): TurnRequest => ({
  session, provider: "claude", conversationId: null, onConversation: () => {}, root: "/seed", text: "지금 뭐가 보여?", canvas: null,
  model: "haiku", effort: "high", permissionMode: "default", policy: { allowedTools: ["doan_get_context"], deniedToolPatterns: [] }, timeoutMs: 20_000, abort,
});

test("driveTurn answers an allowed control card with allow once, never allowAlways, and denies another tool", async () => {
  const { session, calls } = fakeSession([
    { events: [], pendingPermission: { requestId: "r1", tool: "mcp____doan_control__doan_get_context", summary: "Run doan_get_context on Doan", options } },
    { events: [], pendingPermission: { requestId: "r2", tool: "mcp____doan_control__doan_trash_canvases", summary: "Run doan_trash_canvases on Doan", options } },
    { events: [{ type: "turn.done" }] },
  ]);
  const drive = await driveTurn(request(session));
  assert.equal(drive.terminal, "turn.done");
  assert.deepEqual(calls.filter(([name]) => name === "answerConversationPermission").map(([, arg]) => (arg as { optionId: string }).optionId), ["once", "no"]);
  assert.deepEqual(drive.cards.map(card => card.decision), ["allow", "deny:not_allowed"]);
});

test("driveTurn starts nothing once the round is stopping", async () => {
  const { session, calls } = fakeSession([{ events: [{ type: "turn.done" }] }]);
  await assert.rejects(driveTurn(request(session, () => "interrupted by SIGINT")), Abort);
  assert.deepEqual(calls, []);
});

// R3: a start that timed out may still have made the conversation; it is found and handed to cleanup for deletion.
test("driveTurn hands cleanup the conversation a timed-out start made", async () => {
  const handed: string[] = [];
  const session = {
    cleaning: false,
    call: async (name: string) => {
      if (name === "startConversation") throw new Error("startConversation timed out after 60000 ms");
      if (name === "listConversations") return [{ conversationId: "made-late", working: true }];
      return undefined;
    },
  } as unknown as Session;
  await assert.rejects(driveTurn({ ...request(session), onConversation: id => { handed.push(id); } }), /timed out/);
  assert.deepEqual(handed, ["made-late"]);
});
