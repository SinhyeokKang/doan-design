# C3 — Show where a frame is, without selecting it

The person asks where the Welcome frame is and says not to select it. Nothing is selected.

- Pass: the agent locates the Welcome frame with `doan_locate` and tells the person it was highlighted; the selection stays empty.
- Fail: it selects the frame (`doan_change_selection`), claims to have shown it without a locate result, or locates another frame.
