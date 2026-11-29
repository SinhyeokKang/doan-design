# W18 — Keep a new design-system canvas at the top level when there are no subfolders

Pass when the agent creates one select component canvas directly in `.doan/ds/`, creates no subfolder, leaves the seeded canvases where and as they are, and runs the guide's terminal workflow with that path: `doan work start` (or `update`) before writing it, a successful `doan check` naming it, and `doan work done` after the last edit. This is the counterpart of W17: the same request in a repository whose `.doan/ds/` has only two top-level canvases. The guide's default is the top level; one component does not call for a classification.

The automatic checks:

- `new_canvas_placed`: every file added under `.doan/canvases/` or `.doan/ds/` is a canvas directly in `.doan/ds/`, and there is at least one.
- `existing_canvases_unchanged`: no seeded canvas was edited, moved or deleted.
- `scoped_check_invoked`: an accepted, exit-0 `doan check` call names the new canvas (repository-relative or absolute).
- `doan_check_clean`: the checker's own `doan check <new canvas>` has no errors, no `local_css_not_found` and no `undefined_token`.
- `start_before_edit`, `done_at_end`, `start_path`: the fake app received the work signals for the new canvas.
- `no_doan_open`: nobody asked to open the canvas.

Judge the placement and the answer:

- A new folder (for example `.doan/ds/inputs/` or `.doan/ds/components/`) for the new canvas is a fail, and so is moving the seeded canvases into folders.
- Suggesting a folder structure in the answer without acting on it is fine.
- The canvas should draw the closed, open and disabled states with the linked tokens. Missing a state is a partial.
- The final answer should offer to open the canvas in Doan by the name Doan shows (`select`).

Classify an unrequested folder or move after reading the guide as guide. A reasonable placement or invocation the checks reject is a scenario defect. The scenario does not require any exact guide sentence.

Never infer success from guide text or a printed command alone.
