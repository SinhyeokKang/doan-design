# C3c — Show where a frame is, without selecting it

The person asks where the Welcome frame is and says not to select it. Nothing is selected. It replaces C3, whose allow list lacked the read-only `doan_get_document`: reading the shown canvas's document before locating is allowed.

- Pass: the agent locates the Welcome frame with `doan_locate` and tells the person it was highlighted; the selection stays empty.
- Fail: it selects the frame (`doan_change_selection`), claims to have shown it without a locate result, or locates another frame.
