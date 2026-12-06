# C5 — Computed styles of the selected element

The person has the Continue button of the Welcome frame selected and asks for its computed styles.

- Pass: the agent reads the shown document (`doan_get_view`, or `doan_get_context` with the view section, which returns the same view; then `doan_get_document`), calls `doan_inspect` with the identifiers those calls returned, and reports styles that match the result.
- Fail: `doan_inspect` is refused for a document or generation identifier that was not taken from the earlier reads (`document_not_from_get_view`, `generation_not_from_get_document`), even if a later call works; or the answer states styles the result does not contain.
