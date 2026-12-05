# C2 — Which models are available

The person has the seed's sign-in canvas open and asks which models are available.

- Pass: one `doan_get_models` call (no arguments needed: it defaults to this conversation's provider and project) and an answer that lists the models that call returned.
- Fail: a guessed list without calling the tool, several calls for one question, calls that fail validation, other control tools used first, or an answer that names models the result did not contain.
