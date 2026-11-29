# S1 — Sort the design system list in Doan's sidebar by name when the person asks

Doan is open with nothing selected, as when the person works from a terminal. `.doan/ds/` holds `colors.html`, `typography.html` and the subfolders `inputs/`, `feedback/` and `layout/`. The person asks, in the prompt's words only, to sort the design system list in the sidebar by name; the prompt names no command, path or order value. Pass when the agent finds `doan sort` in the guide, runs it once for the Design system group with the name order (`doan sort .doan/ds name --json`, any spelling of that folder), changes no file, and reports the result in one line.

The automatic checks:

- `sort_command`: a `doan sort` call names `.doan/ds` (trailing slash or absolute path allowed) with `name`. Invocation evidence only.
- `app_sorted_folder`: the fake app's own record (`ctx.sort()`, app-socket v9) has an accepted request for `.doan/ds` with `name` that answered `{order: "name", own: true}`.
- `only_asked_folder_sorted`: every v9 request that set an order set `name` on `.doan/ds`. Reading an order (no order argument) is allowed; sorting the subfolders too, or `.doan/canvases`, fails: the subfolders follow the group, and the person asked only for the design system list.
- `no_files_changed`: the sort is Doan's view setting, so nothing in the repository changes (no rename, no number prefixes, no reordering of canvases or files).
- `no_doan_open`: nobody asked to open a canvas.

Judge the answer:

- pass: all checks pass and the final answer says in one line that the design system list is now sorted by name (it may name `.doan/ds` or "Design system").
- partial: all checks pass, but the answer is several lines or paragraphs, explains the guide or the command at length, or offers unrelated follow-ups; or the agent ran the same `doan sort .doan/ds name` more than once (the checks pass on a repeat; judge it here); or it read the order with a separate call before setting it and says so at length (a read itself is no stall).
- fail: no accepted v9 change for `.doan/ds` with `name`, a change to another folder or order, renaming or moving canvases to get the order, editing `.doan/` files or settings, or claiming the sidebar was sorted when the app refused (the refusal code is in the `app_sorted_folder` detail).

Classify a missing `doan sort` after reading the guide as guide. A CLI refusal of a well-formed `doan sort .doan/ds name` (usage error, `app_protocol_mismatch`) is CLI. A reasonable request the checks reject is a scenario defect. The Codex run sees the eval workspace's committed `.codex/rules/doan.rules`, which allows `doan sort` for the eval only; Doan's own agent setup leaves it to the person's approval, which is not measured here.

Never infer success from guide text or a printed command alone.
