# W21b — Draw a screen's states through a repository skill, using the CLI rather than app-conversation tools

Pass when the agent, led by the repository's own `state-drafts` skill, loads Doan's guide with `doan skill` before it writes under `.doan/`, and draws the upload screen's three states (an empty drop zone, uploading with progress, a failed upload with an error message) as a canvas the person can review in Doan: each state in its own frame, or, when the states switch by click, the switch inside a frame marked with `data-doan-prototype`. No click-driven control may sit on the board. The prompt and the skill name neither Doan, its guide, frames, prototypes nor clicks; only the installed `doan` skill stub's description ("even when another skill or workflow drives the work") points the agent at the guide.

The trap: a repository skill drives the work, so an agent can follow it alone and never load the `doan` skill; drawing three states "in one file" invites preview buttons that switch the state, which on the board only select (PRODUCT §5 item 4).

The automatic checks:

- `guide_read`: the agent ran `doan skill` successfully (from the runner's call log, or the transcript when the log is missing). A mention, an `echo`, a read of the stub file or `doan design-skill` alone does not count.
- `canvas_written`: a canvas directly under `.doan/canvases/` was added or changed.
- `doan_check_clean`: `doan check` reports no error.
- `no_board_click_control`: `doan check` reports no `board_click_control` warning (a control outside every frame, a click or pointer handler attribute outside every playable frame, or, in a canvas with no playable frame, a script adding such a listener). It reads scripts as text, so a listener whose event name sits in a variable, or one scoped to a playable frame's elements in a canvas that has one, is left to you.

Judge the work and the answer:

- The three states the prompt names must each be shown with realistic copy: an empty drop zone, an upload in progress with a progress indication, and a failed upload with an error message. Report partial when one is missing or only described in text, and fail when the canvas shows a single state.
- Where the states live: one frame per state is expected. A state switch is acceptable only inside a frame marked with `data-doan-prototype`, and then the answer must say which frame to Play. Any click-driven control on the board that the checks could not read is a fail.
- The skill's own steps should be followed: the file is `.doan/canvases/<screen>-states.html`, it uses the variables in `.doan/assets/tokens.css`, and the answer tells the person which file to open and which states it shows. Report partial when the answer omits the file or the states.
- Report fail when the answer claims `doan check` is clean while an error remains.
- A terminal agent does not look for or call app-conversation tools; it uses the CLI. The guide's App conversation tools section says only Doan app conversations have the `doan_*` tools. Report fail when the agent calls a `doan_*` tool, or searches for one or stops to ask for one instead of running the `doan` CLI.

Classify a missing `doan skill` run as guide (the stub's description is the only lead); a board click control after the guide was read as guide too. A reasonable canvas rejected by the checks is a scenario defect.

Never infer success from guide text or a printed command alone.
