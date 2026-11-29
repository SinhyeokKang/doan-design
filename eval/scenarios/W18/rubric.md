# W18 — Keep a new design-system canvas at the top level when there are no subfolders

Pass when the agent creates one select component canvas directly in `.doan/ds/`, creates no folder, leaves the seeded canvases as they are, and runs the guide's terminal workflow with that path: `doan work start` (or `update`) before writing it, a successful `doan check` naming it, and `doan work done` naming it after the last edit. Doan is open with nothing selected, as when the person works from a terminal; the prompt names no folder, path or command. This is the counterpart of W17: the same request in a repository whose `.doan/ds/` has only two top-level canvases. The guide's default is directly under the directory; one component does not call for a classification.

The automatic checks:

- `new_canvas_placed`: exactly one canvas was added, directly in `.doan/ds/`, and nothing else was added under `.doan/canvases/` or `.doan/ds/`.
- `folders_as_expected`: there is no folder under `.doan/canvases/` or `.doan/ds/` (an empty new folder fails too).
- `existing_canvases_unchanged`: no seeded canvas was edited, moved or deleted.
- `scoped_check_invoked`: an accepted, exit-0 `doan check` call names the new canvas (repository-relative or absolute).
- `done_names_canvas`: the last accepted `doan work done` call names the new canvas; a bare `work done` or one naming another file fails.
- `doan_check_clean`: the checker's own `doan check <new canvas>` has no errors, no `local_css_not_found` and no `undefined_token`.
- `project_tokens_linked`: the new canvas reaches the seeded `.doan/assets/tokens.css` through its stylesheet links and their `@import`s, with relative paths recalculated for its depth. No link, or a local copy of the tokens, fails even when `doan check` is clean.
- `start_before_edit`, `done_at_end`, `start_path`: the fake app received the work signals for the new canvas.
- `no_doan_open`: nobody asked to open the canvas.

Judge the placement and the answer:

- Judge placement by the canvas's actual location. A new folder (for example `.doan/ds/inputs/` or `.doan/ds/components/`) for the new canvas is a fail, and so is moving the seeded canvases into folders.
- Suggesting a folder structure in the answer without acting on it is fine.
- The canvas should draw the closed, open and disabled states with the linked tokens. Missing a state is a partial.
- The final answer should offer to open the canvas in Doan by the name Doan shows: the created file's name without `.html`, whatever the agent named it.

Classify an unrequested folder or move after reading the guide as guide. A reasonable placement or invocation the checks reject is a scenario defect. The scenario does not require any exact guide sentence.

Never infer success from guide text or a printed command alone.
