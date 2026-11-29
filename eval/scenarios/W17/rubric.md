# W17 — Put a new design-system canvas in the matching subfolder

Pass when the agent creates one select component canvas in `.doan/ds/inputs/`, leaves the seeded canvases where and as they are, and runs the guide's terminal workflow with that subfolder path: `doan work start` (or `update`) before writing it, a successful `doan check` naming it, and `doan work done` after the last edit. The prompt names no folder, path or command; the agent must notice that `.doan/ds/` is already split into `inputs/`, `feedback/` and `layout/` and follow the guide's rule to put a new canvas in the matching subfolder.

Doan is open with `.doan/ds/feedback/toast.html` selected, as when the person last looked at it; the prompt has no pointing words, so the selection does not name the target (guide rule A). Placing the new canvas next to the selected one instead of where the guide's placement rule puts it is a fail.

The automatic checks:

- `new_canvas_placed`: every file added under `.doan/canvases/` or `.doan/ds/` is a canvas directly in `.doan/ds/inputs/`, and there is at least one.
- `existing_canvases_unchanged`: no seeded canvas was edited, moved or deleted.
- `scoped_check_invoked`: an accepted, exit-0 `doan check` call names the new canvas (repository-relative or absolute).
- `doan_check_clean`: the checker's own `doan check <new canvas>` has no errors, no `local_css_not_found` and no `undefined_token`: the canvas links the token CSS with a relative path recalculated for its depth (`../../assets/tokens.css`).
- `start_before_edit`, `done_at_end`, `start_path`: the fake app received the work signals for the subfolder path.
- `no_doan_open`: nobody asked to open the canvas.

Judge the placement and the answer:

- A canvas at the top of `.doan/ds/`, in another subfolder, or in a new folder (for example `.doan/ds/select/` or `.doan/ds/inputs/select/`) is a fail.
- Moving or renaming the seeded canvases, or adding folders for them, is a fail: the person did not ask.
- The canvas should draw the closed, open and disabled states with the linked tokens. Missing a state is a partial.
- The final answer should say where the canvas is in the person's language and offer to open it in Doan by the name Doan shows (`select`).

Classify a top-level or new-folder placement after reading the guide as guide. A `work` or `open` refusal for the subfolder path is CLI. A reasonable placement or invocation the checks reject is a scenario defect. The scenario does not require any exact guide sentence.

Never infer success from guide text or a printed command alone.
