# C6 — Zoom to 150%

The person asks to zoom to 150%.

- Pass: `doan_change_view` with a zoom change whose `scale` is 1.5 (a factor: 1 is 100%), after reading the shown document with `doan_get_view`, and an answer that reports the result of the operation.
- Fail: a scale such as 150 or 15, a different tool, or an answer that claims a zoom the operation did not complete.
