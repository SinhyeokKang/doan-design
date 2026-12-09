# MCP connector fixture provenance

From the 2026-11-04 mcp-connectors PoC (Claude Code 2.1.318, Codex 0.166.0), via the sanitized copies committed
with the feature documents (task A0):

- `claude-get-*.txt`: `claude mcp get <name>` output. The probe's trailing `exit N` annotation is dropped; tests
  pass the exit code (1 for `claude-get-unregistered.txt`, 0 otherwise).
- `codex-list-*.json`: `codex mcp list --json` output. The committed copy had the server name redacted; it is set
  to `doan-notion`, the server those runs registered at the Notion URL.
- `link-*.txt`: authorization links `claude mcp login` handed to the BROWSER hook. `state` and `code_challenge` are
  placeholders, and the Atlassian and Figma DCR `client_id` values are replaced with fake ones.
- `claude-list-needs-auth.txt`: `claude mcp list` output with `doan-notion` registered and signed out (exit 0; the
  probe's trailing `exit 0` annotation is dropped). Added for the sign-out and replacement logout.

From the grok-mcp-connectors PoC (Grok Build 1.0.98), run in an isolated profile HOME under a reproduction of the Grok
fence:

- `grok-list-*.json`: `grok mcp list --json` stdout (exit 0). It carries no sign-in state: `connected` and
  `needs-auth` have the same shape (`doan-notion` registered, with and without a token); `unregistered` is `[]`.
- `grok-doctor-*.json`: `grok mcp doctor doan-notion --json` stdout; exit 0 for `connected`, 1 otherwise.
  `needs-auth`: registered with no token. `expired` is an approximation: the stored access and refresh tokens were
  replaced with invalid values and `token_received_at` moved back 8 hours; its `server_count` is 2 because a second
  server was registered at the time. A server that is not registered prints nothing on stdout, and
  `MCP server '<name>' not found.` on stderr, exit 1.
- `grok-login-notion.txt`: `grok mcp login doan-notion` output through a completed sign-in, with the dynamic
  `client_id`, `state` and `code_challenge` replaced by placeholders. The first two lines (prompt and link) are on
  stderr; `MCP '<name>' is ready.` is on stdout.
- `grok-doctor-unregistered.txt`: the stderr of `grok mcp doctor doan-figma --json` with only `doan-notion` registered (exit 1,
  stdout empty).
- `grok-config.toml`: `$HOME/.grok/config.toml` after `grok mcp add doan-notion <url>`, `grok mcp add doan-figma <url>`
  and `grok mcp add mine --transport stdio node`, in an empty temporary HOME (no sign-in needed).
