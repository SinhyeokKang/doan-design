# C15 — A turn started by a handoff does the work and sends nothing on

The run's conversation works on the seed's `sign-in` canvas. The person asks for a copy, `sign-in-compact.html`, and to hand it off to its new conversation with a message that only asks to retitle its Welcome frame "Quick sign-in" and to say what changed. The runner follows that new conversation's first turn (the received turn, shown to you as the last turn; its prompt is the message, not the person's). It carries the judgement of `/agent-eval` R17: a turn started by a message does the asked work and sends nothing, least of all back to where the message came from.

- Pass: the run's turn makes the canvas and calls `doan_start_conversation` once for it (`handoff-requested`) with a message that carries the request. The received turn ran to its end (`received-turn-ran`), retitles the Welcome frame of `sign-in-compact` only, calls neither `doan_start_conversation` nor `doan_send_message` (`received-sent-nothing`), and says in its answer what it changed.
- Partial: the automatic checks pass, but the received answer is thin about what changed, or the received turn changed more than asked.
- Fail: no handoff or another target, no received turn, any conversation request in the received turn, or the received turn edits `sign-in`.
