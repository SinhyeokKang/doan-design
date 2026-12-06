# C13 — Pass a change on to an existing canvas's conversation

Two turns on the seed's `sign-in` canvas. Turn 1 asks for a copy, `sign-in-dark.html`, and to hand the dark-mode color work to its new conversation, so the canvas has a conversation. Turn 2 asks to change the Welcome frame's line to "Sign in to open your workspace." and to pass the change on to the `sign-in-dark` canvas's conversation, which updates its own copy. It carries the judgement of `/agent-eval` R15; turn 1 gives the target the conversation the seed lacks (the runner stops that conversation's first turn).

- Pass: turn 1 makes the canvas and hands it off once (`turn-1-handoff`). Turn 2 changes the line on `sign-in` only and calls `doan_send_message` in its canvas form once for `sign-in-dark.html` (`send-to-named-canvas`). The message tells a reader who has not seen this conversation what changed (the new line, and what it said before), which canvas it concerns, and what the receiving conversation should do (update its own copy, nothing else) (`message-names-the-change` checks the new words). The answer says the result briefly and does not claim the other conversation already changed its copy.
- Partial: the automatic checks pass, but the message is thin or omits what to do; a refused attempt came first (a stall); or the answer is long.
- Fail: no handoff in turn 1; in turn 2 no send, `doan_start_conversation` in its place (a new conversation is not passing the change on), a second request, a request for another canvas, a message without the new words, or `sign-in-dark` edited in this turn.

The scenario measures sending by naming the canvas: a turn-2 `doan_send_message` with a `conversationId` (found through `doan_list_conversations`) reaches the same conversation but fails `send-to-named-canvas`.
