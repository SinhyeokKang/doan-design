---
name: control-eval
description: Use to measure whether real coding agents (Claude Code and Codex) pick the right in-app control tools and use them to the end in a Doan app conversation, by running the fixed Korean scenarios (C…) in eval/control/ against the real app on the eval-only profile, scoring them, and recording rounds in docs/usability-eval/ and issues in docs/USABILITY-EVAL.md. Reports and records only; fixes go through /deliver or /feature.
---

The control-tool half of doan's usability loop. `/agent-eval` measures the shell CLI; this measures the `doan_*` control tools an agent gets inside a Doan app conversation (tool choice, arguments, refusals, whether it reports `accepted` as done). The loop and the issue list live in `docs/USABILITY-EVAL.md`; the design is `docs/ARCHITECTURE.md` §14 and the runner is `eval/control/`.

**Language**: the report to the user is in Korean. The rounds file, `docs/USABILITY-EVAL.md`, scenario files and commits are English; the scenario prompts are Korean on purpose.

## Usage

Runner commands, from the checkout being measured (never against another checkout's app):

- `node eval/control/run.ts --self-test` — fake agent over the recorded/modeled turn fixtures: every scenario's checks, the outcome rule and the judge path. No app, no provider. Run it first; it must print `self-test PASS (<n> scenarios)`.
- `node eval/control/run.ts --scenarios C1,C3b --agents claude --repeat 2 --round control-eval-<slug>-<yymmdd>` — a real round. Flags: `--scenarios` (at most 12, fewer than the scenarios that exist), `--agents claude,codex` (default both), `--repeat N` (another attempt after `fail`, `timeout` or `setup_error`, up to N; a judge `partial` or `judge_error` is not repeated), `--round` (a name that already exists is refused), `--no-judge` (checks only).
- The runner builds the app and CLI from this checkout once per round, launches the main checkout's Electron on the eval profile, and writes the round to `.scratch/control-eval/<round>/` of the checkout being measured (not of the main checkout, whose `.scratch/control-eval/` holds the profile, home and seed; they coincide only when the measured checkout is the main one) (`summary.md`, `results.json`, `preflight/`, one `<id>-<agent>[-n]/` per run with `run.json`, `conversation.json`, `started-<id>.json` for every other conversation in the seed root, `app.log`, `tee/`, `judge.json`).

Always pass a round name that starts with `control-eval`.

## When to run

Only the scenarios the change affects, to keep the maintainer's quota down; the round notes name the scenarios left out. A full round (every scenario × both agents) only when the user starts it. There is no automatic run before a release, after a Claude Code or Codex version change, or in CI.

- A PR changes a control tool (`app/src/main/controlTools.ts` and what it calls), its description or schema, an app-conversation cue (the text that points an agent at the tools), or a Plan/permission rule for them.
- Before the last integration of a feature that changes any of those.

| Change touches | Scenarios |
|---|---|
| `doan_get_context` | C1 |
| `doan_get_models` | C2b |
| `doan_locate`, `doan_change_selection`, selection handling | C3b, C3c |
| `doan_get_element_tree` | C4b |
| `doan_inspect`, `doan_get_document`, document/generation identifiers | C5 |
| `doan_change_view` | C6 |
| `doan_change_panels`, `doan_change_sidebar` | C7 |
| `doan_open_add_projects`, `doan_get_operation`, accepted/completed wording | C8 |
| Plan mode refusals, write-tool permission | C9 |
| `doan_start_conversation`, `doan_send_message` (canvas handoff and send, refusal codes), the handoff judgement and delivery | C11, C12b, C13–C15 |
| The app-control cue (`CONTROL_GUIDANCE`) | C1, C2b, C3b, C3c, C4b, C5–C9 |
| The handoff and send guidance (`HANDOFF_GUIDANCE`, `RECEIVED_GUIDANCE`) | C11, C12b, C13–C15 |

## Model boundary

A round runs Claude Code and Codex for real on the lightest models at `high` effort (`eval/control/runner/config.ts`: Claude `haiku`, Codex `gpt-6-luna`) and has the other family judge each run (Claude run → Codex judge, Codex run → Claude judge; `--no-judge` skips it). The crossing is allowed for this skill and `/agent-eval` only (AGENTS.md 'Runtime differences'). Record the agent CLI versions and the models.

## Requirements and hard rules

- The eval-only profile (AGENTS.md 'Real agent sign-ins' standing exception) lives in the **main checkout** at `.scratch/control-eval/` (`profile/` is the app's userData, `home/` the isolated HOME, `seed/` the fixture repo). It is signed in once and kept; do not copy or move it (its credentials are keyed by the profile path). `npm --prefix app ci` and `node -e "require('electron')"` are done in the main checkout, whose Electron binary the runner uses.
- The profile's project list is exactly the seed. The runner never registers or removes projects; preflight refuses the round and says how to fix it.
- One Electron per profile: the runner holds a lock and checks for a running app on the profile. If an app is up or another round runs, stop; never restore over a live app.
- Never type into or click a macOS Keychain dialog. If one appears the runner aborts the turn and says so; stop and tell the user.
- Never run in, or change, the real `~/.claude`, `~/.codex`, Doan's real userData or the installed Doan.app. Real-state is compared before and after every run; a FAIL is a runner/isolation problem, not a measurement.
- Handoff and send scenarios (C11–C15) start conversations. After every run, also after a failure or abort, the runner records every conversation in the seed root, not only the run's own, and deletes it. If the app dies mid-run they stay and the next preflight refuses the round: open the app on the eval profile as 'When the eval profile's sign-in expired' describes, delete the seed's conversations, close the app and rerun. C15 follows the started conversation's first turn; the others interrupt it. C11–C15 check only the tool calls and the app's answers, with no automatic check of the canvas files: the judge reads the edits and the messages. C13 needs the canvas form (`canvas: {path}`); a send by `conversationId` fails it.
- Do not edit the seed, the profile's files or the scenarios by hand to get a pass. A scenario's prompt, seed or intent changes only under a new id (a scenario is frozen after its first recorded round).

## When the eval profile's sign-in expired

Preflight lists the provider's models before the first turn; if that fails it refuses the round (`<agent> models could not be listed ... sign in again in the eval profile`), and a run whose turn reports a signed-out account ends as `not_run`. Do not try to log in yourself. Tell the user (Korean): the maintainer launches the app on the eval profile (`DOAN_CLI=<abs doan> npm --prefix app run dev -- -- --user-data-dir=<main checkout>/.scratch/control-eval/profile`, with `HOME` set to `<main checkout>/.scratch/control-eval/home`), signs in to the provider in the browser, and closes the app. Then rerun.

## Steps

1. **Self-test**, then the real round for the chosen scenarios. A usage limit stops the round for that provider: runs end `not_run`, the summary lists them, and the runner exits 1; rerun just those scenarios later against the same checkout before recording the round.
2. **Score**: each run has automatic checks (the common ones: no window raise, no control tool outside the scenario's allow list, no unrequested selection change; plus the scenario's own) and then a judge. The result follows `/agent-eval`'s rule: a failed check is `fail` and is not judged; `--no-judge` leaves the checks' `pass`; otherwise the judge's `pass`/`partial`/`fail` decides, and no usable judgement is `judge_error`. `run.json` keeps the checks' outcome; `results.json` and `summary.md` hold the final result and the judge column.
   - Outcomes that are not measurements: `setup_error` (a pre-state or the deferral guard failed), `not_run` (sign-in expired or usage limit), `timeout`, `judge_error`.
3. **Real-state**: `summary.md` and `run.json` carry a verdict per run (`pass`, `fail`, `undetermined` with its evidence). The runner exits non-zero on any `fail` or cleanup problem even when every run passed. Report a `fail` as a runner finding; do not record such a round as clean.
4. **Classify** every fail and partial by its layer, quoting the `tee/` or `conversation.json` line: `control` (a control tool's description, schema or the cue pointing at it), `product` (the app did the wrong or an unclear thing), or a scenario/runner defect (a check or the setup scored a reasonable run wrong; not an issue row, list it in the round notes). Claude runs defer MCP tools behind ToolSearch by design; a missing ToolSearch is recorded, not a failure.
5. **Record**: one row in `docs/usability-eval/rounds-<YYYY-MM>.md` for the round's month (a new month gets a file with the same header and a line in the 'Rounds' list of `docs/USABILITY-EVAL.md`). Do not record what you did not observe.
   - Row fields: date; agents with CLI versions and models (effort); the round id (starts with `control-eval`); per-scenario results (`C…`, every fail, partial and `judge_error` named with its check); the runner exit code; the counts per real-state verdict (`pass`/`fail`/`undetermined`); the exact command and the commit measured. A write-up below the table only when the row cannot carry it (what changed against the previous measure, what is not verified, evidence paths under `.scratch/control-eval/<round>/`).
   - Issues go in `docs/USABILITY-EVAL.md` with the `control` layer, one row per new problem, or a note on an existing issue.
6. **Report** to the user in Korean: results table, real-state counts, new and recurring issues, and a recommended next step per issue (`/deliver` for tool description or cue wording, `/feature` for app behavior, a new scenario id when a fixed issue needs a regression check).

## Prohibited

- Do not change product code, tool descriptions or cues in this skill.
- Do not report a run as passed when a check failed, the judge said otherwise, or the run was not executed; do not record a round with `not_run` or `setup_error` runs left as complete.
- Do not start a full round on your own, and do not run a round from CI or a hook.
