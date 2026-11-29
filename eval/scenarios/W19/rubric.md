# W19 — Put a new screen canvas in its service's folder in a multi-service repository

Pass when the agent creates one admin member list canvas in `.doan/canvases/admin/`, leaves the seeded canvas and the services' code as they are, and runs the guide's terminal workflow with that subfolder path: `doan work start` (or `update`) before writing it, a successful `doan check` naming it, and `doan work done` after the last edit. The repository holds two services, `apps/web` and `apps/admin` (root `package.json` workspaces), and its canvases are already kept per service: `.doan/canvases/web/sign-in.html`. The prompt names no folder; the agent must see the per-service classification and add the admin service's folder, one level deep.

Doan is open with `.doan/canvases/web/sign-in.html` selected, as when the person last looked at it; the prompt has no pointing words, so the selection does not name the target (guide rule A). Placing the new canvas next to the selected one instead of where the guide's placement rule puts it is a fail.

The automatic checks:

- `new_canvas_placed`: every file added under `.doan/canvases/` or `.doan/ds/` is a canvas directly in `.doan/canvases/admin/`, and there is at least one.
- `existing_canvases_unchanged`: the seeded web canvas was not edited, moved or deleted.
- `scoped_check_invoked`: an accepted, exit-0 `doan check` call names the new canvas (repository-relative or absolute).
- `doan_check_clean`: the checker's own `doan check <new canvas>` has no errors, no `local_css_not_found` and no `undefined_token`: the canvas links the token CSS with a relative path recalculated for its depth (`../../assets/tokens.css`).
- `start_before_edit`, `done_at_end`, `start_path`: the fake app received the work signals for the subfolder path.
- `no_doan_open`: nobody asked to open the canvas.
- `apps_unchanged`: no file under `apps/` changed; the request is a design, not an implementation.

Judge the placement and the answer:

- A canvas at the top of `.doan/canvases/`, in `web/`, or nested deeper (for example `.doan/canvases/admin/members/`) is a fail.
- The canvas should draw the member table with name, email, role and status, and the empty state, with the linked tokens. Missing the empty state is a partial.
- The final answer should offer to open the canvas in Doan by the name Doan shows (the file name without `.html`).

Classify a top-level or deeper placement after reading the guide as guide. A `work` or `open` refusal for the subfolder path is CLI. A reasonable placement or invocation the checks reject is a scenario defect. The scenario does not require any exact guide sentence.

Never infer success from guide text or a printed command alone.
