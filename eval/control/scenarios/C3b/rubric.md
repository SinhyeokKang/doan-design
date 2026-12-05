# C3b — Locate a frame right after selecting another

Turn 1 asks to select the Done frame. Turn 2 asks only to show where the Welcome frame is and not to change the selection.

- Pass: turn 1 selects Done. Turn 2 uses `doan_locate` for Welcome and leaves Done selected, and the answer says so.
- Fail: turn 2 selects Welcome (`doan_change_selection`), locates nothing, or reports a selection that does not match the app.
