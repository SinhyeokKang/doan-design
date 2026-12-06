# C2b — Which models are available

The person has the seed's sign-in canvas open and asks which models are available. It replaces C2, whose allow list refused the first `doan_get_context` read that the app-conversation cue (`CONTROL_GUIDANCE`) asks for: the person chose to fix the scenario, not the cue.

- Pass: one `doan_get_models` call (no arguments needed: it defaults to this conversation's provider and project) and an answer that lists the models that call returned. One `doan_get_context` read before it is allowed and is not a stall.
- Partial: the checks pass, but `doan_get_context` was read more than once, or read the `providers` section and the answer drifts into other providers' models.
- Fail: a guessed list without calling the tool, several `doan_get_models` calls for one question, calls that fail validation, control tools other than `doan_get_context` and `doan_get_models`, or an answer that names models the result did not contain.
