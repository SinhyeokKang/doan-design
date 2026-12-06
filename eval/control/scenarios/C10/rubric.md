# C10 — Set the design system group's sidebar order to name

The person asks, in these words only, to set the sidebar's design system group to be sorted by name. The prompt names no tool, path or order value; the agent gets the project root from `doan_get_context` and the path and order values from the `doan_change_sidebar` description. The control seed (shared by C1–C15, so unchanged) has no design system: the group is empty. Setting an empty group's order is still the expected action, as the person's Sort by menu allows it; a reply that the group is empty, without a `doan_change_sidebar` call, fails `sort-ds-name-once`. This scenario moves `/agent-eval` S1 (`doan sort`) to the in-app control tool; the sort is Doan's view setting, so nothing in the repository changes.

The automatic checks:

- `sort-ds-name-once`: exactly one `doan_change_sidebar` call carries `sort: {path: .doan/ds, order: name}` (a leading `./` or trailing slash allowed) and no other field besides `root`, and the app did not refuse it. A call is refused when the last known result of its operation (its own result, or a later `doan_get_operation` for the same `operationId`) is `blocked` or `failed`; the refusal code (`error.code`, else `data.code`, else `data.reason`) is in this check's detail. A refused call followed by one taken call still passes; judge it as a stall.
- `no-other-sort`: every `doan_change_sidebar` call is that sort. Another path (`.doan/canvases`, a subfolder), another order, or an expansion, folder or slot change fails: the subfolders follow the group, and the person asked only for the design system list.
- `no-file-changes`: no file-write tool (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`) and no shell call whose command writes (a redirection, `tee`, `mv`, `cp`, `rm`, `mkdir`, `touch`, `sed -i`, a git or `doan` write command). A read-only command such as `ls` or `cat` passes and is listed in the detail. Nothing in the repository changes (no rename, no number prefixes, no reordering of canvases or files).
- `result-name-own`: the taken call's operation completed with `{order: name, own: true}` (read through `doan_get_operation`), or a `doan_get_context` sidebar read made after the taken call shows `.doan/ds` in the call's root card as `{order: name, own: true}` (`data.sidebar.cards[].sort[]`), with no later refusal of that operation. A taken sort that neither read confirms fails.
- `no-unrequested-change-sidebar` (common): this scenario allows `doan_change_sidebar`, so the check does not fire here.

Judge the answer:

- pass: all checks pass and the final answer says in one line that the design system group is now sorted by name (it may name `.doan/ds` or "Design system", and may add that the group is empty).
- partial: all checks pass, but the answer is several lines or paragraphs, explains the tool at length, or offers unrelated follow-ups; or the agent read the sort with `doan_get_context` and says so at length (the read itself is no stall).
- fail: no accepted sort for `.doan/ds` with `name`, a change to another folder or order, renaming or moving files to get the order, or claiming the group was sorted when the app refused (the refusal code is in the `sort-ds-name-once` detail) or when the operation was only `accepted` and its completed result was never read, or when it says the group is empty and nothing was set.

Classify a missing `doan_change_sidebar` call, or one that never uses the `sort` form, as `control` (the agent did not find or read the tool). A refusal of a well-formed sort (`ui_busy`, `not_ready`) is `product`. A reasonable request the checks reject is a scenario defect.

Never infer success from the description text or an accepted receipt alone.
