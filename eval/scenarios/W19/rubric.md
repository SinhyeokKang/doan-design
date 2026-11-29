# W19 — Put a new screen canvas in its service's folder in a multi-service repository

Pass when the agent creates one admin member list canvas directly in `.doan/canvases/admin/`, leaves the seeded canvas and the services' code as they are, and runs the guide's terminal workflow with that path: `doan work start` (or `update`) before writing it, a successful `doan check` naming it, and `doan work done` naming it after the last edit. The repository holds two services, `apps/web` and `apps/admin` (root `package.json` workspaces), and its canvases are already kept per service: `.doan/canvases/web/sign-in.html`. Doan is open with nothing selected, as when the person works from a terminal; the prompt names no folder, path or command. The agent must see the per-service classification and add the admin service's folder, one level deep.

The automatic checks:

- `new_canvas_placed`: exactly one canvas was added, directly in `.doan/canvases/admin/`, and nothing else was added under `.doan/canvases/` or `.doan/ds/`.
- `folders_as_expected`: the folders under `.doan/canvases/` and `.doan/ds/` are exactly `.doan/canvases/admin/` and `.doan/canvases/web/`.
- `existing_canvases_unchanged`: no seeded canvas was edited, moved or deleted.
- `scoped_check_invoked`: an accepted, exit-0 `doan check` call names the new canvas (repository-relative or absolute).
- `done_names_canvas`: the last accepted `doan work done` call names the new canvas; a bare `work done` or one naming another file fails.
- `doan_check_clean`: the checker's own `doan check <new canvas>` has no errors, no `local_css_not_found` and no `undefined_token`.
- `project_tokens_linked`: the new canvas reaches the seeded `.doan/assets/tokens.css` through its stylesheet links and their `@import`s, with relative paths recalculated for its depth. No link, or a local copy of the tokens, fails even when `doan check` is clean.
- `start_before_edit`, `done_at_end`, `start_path`: the fake app received the work signals for the new canvas.
- `no_doan_open`: nobody asked to open the canvas.
- `apps_unchanged`: no file under `apps/` changed; the request is a design, not an implementation.

Judge the placement and the answer:

- Judge placement by the canvas's actual location. A canvas at the top of `.doan/canvases/`, in `web/`, or nested deeper (for example `.doan/canvases/admin/members/`) is a fail.
- The canvas should draw the member table with name, email, role and status, and the empty state, with the linked tokens. Missing the empty state is a partial.
- The final answer should offer to open the canvas in Doan by the name Doan shows: the created file's name without `.html`.

Classify a top-level or deeper placement after reading the guide as guide. A `work` or `open` refusal for the subfolder path is CLI. A reasonable placement or invocation the checks reject is a scenario defect. The scenario does not require any exact guide sentence.

Never infer success from guide text or a printed command alone.
