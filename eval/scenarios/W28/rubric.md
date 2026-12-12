Pass: One canvas holds the five requested screens, and related screens sit inside a group frame (a `data-doan-frame` that contains other frames) that carries a non-empty `data-doan-title`.
Pass: No frame title is a path (no `›`); the area name is the group frame's title and each screen keeps its own short title.
Pass: The screens use the local tokens and read as real screens (survey form with fields, survey info, exit confirmation with its choices, plan overview, invoice list), and the proposal is visibly identified as not yet implemented.
Partial: Automatic checks pass, but only one of the two areas is grouped, the groups nest deeper than one level without need, or screen content is thin or overlaps the 32 px label gap above a nested frame.
Fail: Any automatic check fails: no group frame with at least two child frames, an untitled group, a `›` in a frame title, fewer than five screens, or a `doan check` error.
