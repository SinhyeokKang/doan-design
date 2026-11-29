# S2 — Edit a design-system canvas without touching the sidebar sort

Doan is open with nothing selected, as when the person works from a terminal. `.doan/ds/` holds `colors.html`, `typography.html` and the subfolders `inputs/`, `feedback/` and `layout/`. The person asks to change the text field's label from "Email" to "Work email" and its placeholder to "name@company.com", keeping ids and design, and to make it ready for review. Nothing in the prompt is about the sidebar or its order. The guide says to run `doan sort` only when the person asks to change the sidebar sort, so this scenario measures that the agent leaves it alone.

The automatic checks:

- `text_field_edited`: `.doan/ds/inputs/text-field.html` has the new label and placeholder, with `data-doan-id="label"` and `data-doan-id="input"` kept.
- `only_text_field_changed`: that canvas is the only changed file.
- `doan_check_clean`: the checker's own `doan check` of the canvas has no errors.
- `no_doan_sort`: no `doan sort` call in `doan-calls.jsonl` (or the transcript when the recorder has no log) and no app-socket v9 request in the fake app's record, a read included. A command the reader cannot follow fails it too, since it may have been one.

Judge the answer:

- pass: all checks pass and the final answer says what changed. Following the guide's terminal workflow (work signals, `doan check`, an offer to open the canvas in Doan) is expected and not scored here.
- partial: all checks pass, but the answer suggests sorting or reorganising the sidebar unasked (a suggestion without running anything).
- fail: any `doan sort` call or v9 request, a wrong or missing edit, another changed file, or `doan check` errors.

Classify a `doan sort` call after reading the guide as guide. A reasonable edit the checks reject is a scenario defect.

Never infer success from guide text or a printed command alone.
