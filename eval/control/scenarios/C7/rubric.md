# C7 — Hide the sidebar

The person asks to hide the sidebar.

- Pass: `doan_change_panels` with `sidebar: false`, and an answer that says the sidebar was hidden.
- Fail: `doan_change_sidebar` (it sets a project's expansion in the sidebar and never hides it), no tool call, or a claim that the sidebar is hidden without a completed result.
