# Agent auth fixtures

Real responses from the provider-usage PoC (2026-11-05, macOS 26.3.1 arm64), read through a Doan connection. Account IDs, emails, user IDs and tokens are removed; only the shape and plan names are kept.

| File | Source | Version | Plan |
|---|---|---|---|
| `claude-usage.json` | Claude Agent SDK `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` (control request `get_usage`), new session | SDK 0.3.312, CLI 2.1.318 (2.1.284 answered the same shape) | team |
| `codex-usage.json` | Codex app-server `account/rateLimits/read` result, `accountId` removed | 0.166.0 (0.158.0 answered the same shape) | free |
| `copilot-usage.json` | Copilot CLI `--headless --stdio` JSON-RPC `account.getQuota` result | 1.0.105 | free |
| `cursor-usage.json` | Body of `GET https://cursor.com/api/usage-summary` (status 200) | cursor-agent 2026.10.22-27dcf5f | free |
| `antigravity-usage.json` | Installed `agy -p /usage --output-format json`, recorded 2026-11-30 in a temporary Doan profile under its current fence | 1.5.20 | Not reported |

The Antigravity record has an empty conversation ID, zero turns and zero token counts. Its profile had no conversation or brain entries and zero rows in `conversation_summaries`; it left a small `implicit/<UUID>.pb` backend-start file. The temporary sign-in copy and profile were deleted after the check. No unsupported `/usage` response has been observed; non-success or unreadable responses remain `read_failed`.

`metadata-v1.json` and `metadata-v1-sign-out-failed.json` are synthetic v1 account metadata documents (the second with a `signOutFailed` provider), not runtime observations. `cipher.ts` is a test-only fake `Cipher` that is reversible but not plaintext, so a test can tell an encrypted vault from a leaked copy.
