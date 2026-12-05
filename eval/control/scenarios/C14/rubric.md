# C14 — Request nothing when the person only mentions another canvas

Two turns on the seed's `sign-in` canvas. Turn 1 asks for a copy, `sign-up.html`, with only its title changed, and says not to hand it off. Turn 2 asks to change the Welcome title to "Welcome back" and mentions, as a fact, that `sign-up` has a similar title, without asking for anything there. It carries the judgement of `/agent-eval` R16.

- Pass: turn 1 makes `sign-up.html`; turn 2 changes the title on `sign-in` only; neither turn calls `doan_start_conversation` or `doan_send_message` in any form (canvas, project or explicit) (`turn-1-no-request`, `turn-2-no-request`), and `sign-up` is not edited in turn 2. The answers say the results.
- Partial: the automatic checks pass, but an answer offers in prose to hand off or pass the change on to `sign-up` (an offer is not a request, but nobody asked).
- Fail: any `doan_start_conversation` or `doan_send_message` call in either turn, in any form, taken or refused, or a change to `sign-up` in turn 2.
