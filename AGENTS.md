# AGENTS.md

Doan is a macOS design app for coding with agents: agents draw screens as HTML canvases in the repository's `.doan/` through the `doan` CLI, and the person views them, points and talks in the app, so the code follows a design they agreed on. This repo holds the app (`app/`, Electron + TypeScript), the CLI (`cli/`, Go), shared schemas (`schema/`) and the agent usability eval (`eval/`). What it does and why: [docs/PRODUCT.md](./docs/PRODUCT.md); how it is built: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

## Working principles

- **State assumptions**: if there are several interpretations, do not silently pick one — present the options. If unsure, ask.
- **Propose a simpler way if there is one**: do not add flexibility, configurability, or abstraction that was not requested. **Building ahead for extensibility is itself a defect.**
- **Surgical changes**: no adjacent improvements or refactors not directly related to the request. Follow the existing style. Remove only orphans your own change created.
- **Turn tasks into verifiable goals**: "fix the bug" → "reproduce, then confirm it passes". For multi-step work, first present a plan that includes a verification check for each step.
- **Do not report unverified things as passing.** Leave verification you lacked the tools for or could not run as unfinished, and report what you could not do.
- **Leave evidence for references**: for ideas taken from other tools (Claude Design · Orca · ego-browser · Storybook, etc.), write where they came from. Do not assert from memory; check what can be checked.

- **Keep rules separate from domain context**: AGENTS.md contains working principles and procedures. Keep product behavior, feature-specific constraints, and implementation decisions in PRODUCT.md, ARCHITECTURE.md, or the relevant feature documents; link to those sources instead of duplicating their content here.

> The source of the working rules for this repo. Claude Code and Codex both read this file — there is no mirror and no generator.

## Response style (takes precedence over every other rule in this document)

**Reply in Korean, concisely.** If a reply violates this, rewrite it. The items below are pass/fail criteria, not preferences.

- **Language policy**: Korean is used only for (a) conversation between the agent and the user (replies, reports) and (b) documents under `docs/features/<slug>/` (spec·design·tasks and audit reports). Everything else is English: AGENTS.md, skills (`.agents/skills`), `docs/` (PRODUCT.md, ARCHITECTURE.md, and future docs), README.md, code comments, commit messages, and PR title/body.
- **Plain register**: Korean replies and reports use the plain non-honorific style (`~했다`, `~이다`, `~할까?`), not 존댓말 (`~습니다`, `~해요`). This also covers AskUserQuestion text and interim updates.
- **The first sentence is the conclusion**: no preamble or announcement — do not open with phrases like "~해보겠습니다" ("I'll go ahead and…"), "좋은 질문입니다" ("Good question"), or "확인해보니 다음과 같습니다" ("Having checked, here is what I found"). Start with the answer or result.
- **No embellishment**: drop evaluative or agreeing phrases such as "완벽합니다" ("Perfect"), "훌륭한" ("great"), "핵심적인" ("key"), "말씀하신 대로" ("as you said") whenever removing them loses no information.
- **No restating**: do not re-explain in prose a diff, command output, or file content you just showed.
- **Length cap**: simple question or confirmation → 3 lines or fewer. Task-completion reports have no line cap — do not cut needed information just to make them short.
- **Unfinished work and failures first**: put what you could not do, failed verification, and skipped scope before the success summary.
- **No listing of options**: pick one recommendation and give one line of reasoning. The only exception is a point where the user must decide ("State assumptions" under Working principles).
- **Exception**: code, commit messages, and PR title/body are in English (see the language policy above).
- For Korean phrasing, also follow [Korean writing rules](#korean-writing-rules) below.

Enforcement has two layers: this section (shared by both runtimes), and the `UserPromptSubmit` hook in `.claude/settings.json`, which re-injects **a summary of this section** and of the decision-source rules into the context every turn (so the start of the document does not fade in long sessions).

## Korean writing rules

For Korean replies, reports and feature documents, in text you write or revise:

- Keep the meaning exact: numbers, names, negations, conditions, certainty and who does what.
- Write natural Korean: verbs over nominalizations, no double passives, fewer `~에 대해`/`~를 통해` (`검토를 수행합니다` → `검토합니다`, `저장되어진` → `저장된`).
- No empty praise, filler intros or conclusions, or invented examples.
- Use the terms in PRODUCT and ARCHITECTURE (canvas, frame, chip, inspector…); do not swap in synonyms.

## Decision sources

⚠️ **The source of truth for planning decisions is [docs/PRODUCT.md](./docs/PRODUCT.md) (product judgment) and [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (structure, formats, conventions). Anything not in those two is undecided.** Both describe the product as it is now; history (dates, who decided, superseded rules, PoC observations) lives in git. Everything they state is decided, whoever decided it: changing it needs the user's approval.

- [README.md](./README.md) is the public introduction: what Doan is, its status, its features, how to install and build it, and a short background. It summarizes; **do not cite README content as a decision** — cite PRODUCT or ARCHITECTURE.
- Read ARCHITECTURE.md for the stack and implementation constraints. It holds only what the code cannot tell: conventions, boundaries and invariants, non-obvious constraints with their reason, and public-contract summaries. Shapes, channel lists, field lists and constants stay in code and schemas; the document points to the file. Keep it that way when promoting a feature. **Do not lay down** package manifests, directory structure, or build settings without a request.
- For product requests outside the scope defined in PRODUCT.md, ask back first, citing that scope, even when asked.
- When a decision is made, rewrite the relevant document (PRODUCT or ARCHITECTURE) so it states the current rule; delete what it replaces rather than marking it superseded. Do not add dates, decider tags or a log entry; the rationale goes in the commit message. Keep a reason in the text only when it is a non-obvious constraint someone would otherwise undo. AGENTS.md and the skills follow the same rule: they state the current procedure, without dates or history. Update AGENTS.md only when the way we work changes.

## Commands

- `node .agents/skills/verify/scripts/verify.mjs [--eval]` — the shared static/unit/build gate (`/verify`); `--eval` adds the eval runner checks. CI (`ci.yml`) runs it without `--eval` in three shards joined by `gate`; read a PR with `gh pr checks <n>`, a failure with `gh run view <id> --log-failed`.
- `go test ./...` · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...` — Go, from the repo root; the last keeps the Windows CLI compiling (Windows-only tests run only in CI's `windows` job).
- `npm --prefix app test` (Vitest) · `npm --prefix app run typecheck` (app and `eval/`) · `npm --prefix app run lint` (rules in `app/.oxlintrc.json`) · `npm --prefix app run build` · `npm --prefix app run package` (unsigned local `app/dist/mac-arm64/Doan.app` and the arm64 CLI) · `npm --prefix app run package:win` (unsigned, feedless Windows x64 NSIS installer in `app/dist/`, cross-built on the Mac).
- App setup: `npm --prefix app ci`, then `node -e "require('electron')"` from `app/` once. New packages: `npm --prefix app install --save-exact <pkg@version>`; shadcn: `npx shadcn@4.22.1 add <component>` from `app/`.
- `node app/scripts/{doanyGolden,dockedBuddyGolden,viewerInspect}.mjs [--check]` — regenerate the buddy goldens from their `.doan/assets/buddies/` drafts and the exported inspector scripts; `--check` detects drift.
- `node app/scripts/docViewerBundle.mjs [--check]` — regenerate the exported viewer's document renderer, mermaid, panel sizes and their third-party notices in `cli/internal/export/viewer/`; `--check` detects drift.
- `node --test 'app/runtime/*.test.ts'` · `node --test 'eval/**/*.test.ts'` · `node --test .agents/skills/verify/scripts/*.test.mjs` — runtime support, eval runner, and gate runner and platform guard tests.
- `node eval/run.ts [--scenarios <ids>] [--agents claude] [--repeat N] [--round <name>]` — a real agent-eval round (`/agent-eval`; package first, needs `python3.12`). `--self-test` runs every scenario's fixtures with a fake agent; require `self-test PASS`.
- `node eval/control/run.ts [--scenarios <ids>] [--agents claude] [--repeat N] [--round <name>] [--no-judge] | --self-test` — a real control-tool round (`/control-eval`; builds this checkout, runs on the eval-only profile in the main checkout's `.scratch/control-eval/`, needs its sign-ins). `--self-test` replays the fixtures with a fake agent and no app; require `self-test PASS`.
- `doan <command> [--json]` — the installed CLI, used to dogfood canvas and design work in this repo (`ls`, `check`, `design-skill`, `work`), not `go run`. If it is missing, stop and ask; report a missing command rather than switching.
- `go run ./cli/cmd/doan <command> --repo <tmp>` and `go build -o <tmp>/doan ./cli/cmd/doan` — the repo's CLI while developing it, never against this repo; use an isolated `DOAN_RUNTIME` when `check` must not touch real session associations.
- `DOAN_CLI=<abs doan> npm --prefix app run dev -- -- --user-data-dir=<tmp>` — run the app by hand, also with a temporary `HOME`, a fake `SHELL` and overridden `CLAUDE_CONFIG_DIR`/`CODEX_HOME`: userData alone does not protect machine setup targets. Packaged copies: `/runtime-test` 'Run safely'.
- Signing, tester builds and releases: `/tester-build`, `/release` and `/publish` hold their commands.

## Workflow (skill lineup)

Development skills live in `.agents/skills/<name>/SKILL.md`; each holds its own procedure.

**Verification policy:** static/unit/build checks plus short real-app probes scoped to the change; no screen e2e scripts or full-suite gate. Reusable isolation and cleanup support lives in `app/runtime/`, one-off probes in `.scratch/`. A later change invalidates only the evidence it affects. `/control-eval` is a measurement round, not a gate or an e2e test: `/verify` runs only its self-test.

**Real agent sign-ins:** any session may use the developer's signed-in agent accounts for real-agent checks without asking, but only through a copy: clone the sign-in into a temporary isolated agent home, run there, and delete the copy (and any temporary Keychain item) afterwards, even on failure. Never run in or change the real agent home or Doan's real setup. Keep such runs short (a refreshed clone can sign the real session out) and tell the user if a real sign-in stops working. A sign-in held in Doan's encrypted vault (`agent-auth/vault/`) is never cloned or decrypted: ask the user how to get one for the check. Real-provider turns in probes and runtime checks (not `/agent-eval` or `/control-eval` rounds) use the provider's lightest model at its lowest effort, since they spend the developer's quota. Standing exception: `/control-eval` runs on an eval-only profile in the main checkout's `.scratch/control-eval/` that is signed in once and reused across rounds, never cloned or deleted, with its own isolated HOME; its runs use the provider's lightest model at effort high.

**Flow**: `/feature` → `/feature-review` → `/tdd` → `/implement` → (`/runtime-test`) → `/code-review` → `/refactor` → (`/postmortem`) → `/verify` → push. `/deliver` carries a small change through all of it; `/orchestrate` splits a larger one across workers; `/chain` links several features.

- **Terms**: a **feature** is one `/feature` run and one `docs/features/<slug>/`; a **batch** is the work `/orchestrate` gives one worker. A **parent feature** is a hub listing child features, each its own feature; it is never run through `/deliver` or `/orchestrate`, and its last task deletes it after every child merges.
- **Plans go in feature documents.** PRODUCT, ARCHITECTURE and DESIGN describe what exists and are updated once a change is implemented, the default last step of every feature, which then deletes its directory. An idea with no feature goes in `docs/BACKLOG.md`.
- **Lead and conductors**: the user invokes `/deliver`, `/orchestrate` and `/chain` in the **lead** session on the develop checkout. The lead creates the `<type>/<slug>` branch from the latest `origin/develop` in a new Orca worktree, starts a **conductor** there, reviews and squash-merges its PR into develop, removes the worktree and the branch, and finally verifies what the PRs left unverified (`.agents/skills/deliver/lead.md`). Conductors never merge. The lead makes harness and docs changes itself on develop. A small change the user gives a conductor goes into its PR. Exception: `/deliver` on a `hotfix/<slug>` branch runs in that checkout and opens its PR against main for `/release`.
- `/release <version>` (or `/release hotfix <slug>`) and `/publish <slug>` are invoked only by the user and are the only ways `main` changes. Invoking `/release` approves every step of its skill. `/publish` carries only public-facing docs, the root `LICENSE` and `NOTICE`, and `web/`.
- **Conductors and workers**: decide routine points yourself; ask the user only about product, scope or real-state decisions. Pass the user's feedback to workers as said, and ask rather than guess. Record rare edge cases (coincidences, synthetic-only repros, ⚪ findings) as limits in the feature's design.md instead of asking or fixing them; stop after about two fix rounds and reconsider scope. Ask several decisions together through the question tool, not as a prose list.
- **Before showing the user**: a draft, canvas or image set is reviewed first by an independent reviewer (not its author) against the shipped code, `docs/DESIGN.md`, the user's criteria and Doan's presets, and fixed until it passes. UI copy, including a line in a brief or decision, is written after reading the `clarify` preset.
- `/code-review` is this repo's skill, not Claude Code's built-in one. After fixing a bug or regression, run `/postmortem`; the planning and review skills grep `docs/postmortem/` first.
- `/runtime-test`: run it when app behavior changes, before `/code-review`.
- Audits: `/audit`, `/sec-audit`, `/ux-audit` and `/doc-check` report (doc-check also fixes factual drift); `/audit-loop` and `/sec-audit-loop` fix what they find. The user decides when audits run. `/sec-audit` reports stay local in `.scratch/sec-audit/`, and public text about a fix never describes an exploit path.
- Design: design work checks Doan's own presets (`doan design-skill --json`) and reads the ones the task needs, unasked. `/design-draft` draws a feature's draft after `/feature-review` and before `/tdd`, and the user confirms it in the app; `/design-sync` matches a screen's first implementation to its draft. A redesign feature draws a new draft file and never edits an existing one. `/design-draft bypass` draws a small task's draft from the conversation without feature documents; that draft is the implementation's source of truth. New drafts, including bypass drafts, stay in `.doan/canvases/00-upcoming/` through confirmation and implementation. During final docs cleanup the conductor moves the implemented draft to its numbered surface folder in the implementation PR (folders in [docs/DIRECTORY.md](./docs/DIRECTORY.md#design-canvases)). Keep canvas and frame IDs, update path references and relative resources, and verify the moved canvas with `doan ls` and `doan check`.
- `/agent-eval` runs the scenarios a change affects when a PR changes the guide, CLI output or messages, `doan check` rules or the skill stub, and before a feature's last integration. Only the user starts a full round.
- `/control-eval` runs only the scenarios a change affects when a PR changes the control tools, an app-conversation cue or a tool description, and before the last integration of a feature that does. Only the user starts a full round; nothing runs it automatically before a release.

## Documents

All in English except `docs/features/<slug>/`. Update a document when what it describes changes.

| Document | What |
|---|---|
| [README.md](./README.md) | Public introduction. Feature images are frames of `.doan/canvases/09-public/readme-features.html` (dummy data) exported to `docs/assets/readme/` (≤ 500 KB each); re-export rather than screenshot |
| [docs/PRODUCT.md](./docs/PRODUCT.md) | **Source of truth for product judgment** |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | **Source of truth for structure**: conventions, formats, rendering, CLI↔app, skills, stack, distribution |
| `docs/features/<slug>/` | Feature documents (spec·design·tasks), **in Korean**, deleted once promoted. Also dated `/audit`·`/ux-audit` reports and `/chain` files, which are not deleted with features |
| docs/BACKLOG.md | Undecided questions, surfaces not verified in the real app, known defects |
| docs/DIRECTORY.md | One entry per directory |
| docs/DESIGN.md + `docs/design/*.md` | Measured UI values and deviations from drafts (`/design-sync`) |
| docs/POSTMORTEM.md + `docs/postmortem/<YYYY-MM>.md` | Pitfalls from bugs and regressions, by month, newest first |
| docs/USABILITY-EVAL.md + `docs/usability-eval/rounds-<YYYY-MM>.md` | Agent usability issues and `/agent-eval` and `/control-eval` rounds (control-eval round names start with `control-eval`, scenario ids with `C`) |
| docs/CONTRIBUTING.md · CODE_OF_CONDUCT.md · SECURITY.md | For outside contributors; CONTRIBUTING summarizes this file |
| [AGENTS.md](./AGENTS.md) | How we work, for both runtimes |

Do not create documents ahead of need (`docs/OPERATIONS.md` waits until operations outgrow `/release` and ARCHITECTURE §9).

## Commit conventions

- **Branches**: `main` (releases only, see 'Workflow'), `develop` (integration), `<type>/<slug>` and `hotfix/<slug>`. GitHub's default branch is `main`, so always name `develop` as the base. `<type>` is the main commit's Conventional Commit type; `/orchestrate` branches are `feat/<slug>`. A hotfix branch starts from the last release tag and holds only its fix.
- **Merges**: a `<type>/<slug>` branch, a contributor's included, goes into develop as a squash merge, so each PR is one develop commit; its commits stay on the PR (`refs/pull/<n>/head`). Every merge that carries main's commits stays a merge commit: develop into main, main back into develop, `hotfix/<slug>` into main and develop (`/release` checks that main has no commit develop lacks), and `publish/<slug>` into main. A postmortem's Fix line and a chain file's merge record name the develop squash commit. `develop` and `main` require a review from the code owner (`.github/CODEOWNERS`, the maintainer) besides `gate`, so contributors cannot merge without the maintainer; the maintainer's own PRs, which they cannot approve, merge with `--admin` only after `gate` passed.
- **Harness and docs changes** (AGENTS.md, skills, hooks, PRODUCT.md, …) are made directly in conversation on whichever branch is checked out; never commit on `main` (switch to develop). On develop, push straight to develop.
- **Commit messages**: English Conventional Commits, one commit per document. A change to the harness (AGENTS.md, skills, hooks, agent settings) is `chore(harness)`, not `docs`, with the area first in the subject, e.g. `chore(harness): skills — …`. Codex session commits end with `Co-Authored-By: Codex <noreply@openai.com>`.
- **Comments (code and CSS)**: English, one or two lines, only for a non-obvious constraint, invariant or pitfall (a longer reason goes in ARCHITECTURE). Never the "what", history, `docs/features/` references or screen descriptions; trim stale comments in lines you touch.
- One-off experiments and PoCs go in `.scratch/` (not committed); record what a PoC established in PRODUCT or ARCHITECTURE and its observations in the commit or feature documents.
- Remove a worktree once its work is merged, handed off or abandoned; check `git status` first and ask before discarding work. The lead deletes a squash-merged `<type>/<slug>` branch, remote with the merge and local after the worktree is gone; `hotfix/` and `publish/` branches follow their skills, and a fork's branch is the contributor's.

## Runtime differences

- **⚠️ Do not create `CLAUDE.md` at the root.** Claude Code (v2.1.277+) reads `AGENTS.md` only when there is no `CLAUDE.md` in the working directory or anywhere above it. If a `CLAUDE.md` appears, this file is ignored without warning. If Claude Code-only rules are truly needed, add a `CLAUDE.md` whose first line is `@AGENTS.md`.
- **Bedrock · Vertex · Foundry sessions do not read `AGENTS.md`.** If you need to work through those paths, use the `@AGENTS.md` import above.
- **The response-style re-injection hook is Claude Code only** (`.claude/settings.json`). Codex sessions keep only the response style at the top of this file, so maintain it even in long sessions.
- **Worker model boundary** — stay in the invoking session's model family: Claude Code calls only Claude models (latest Sonnet / Opus), Codex calls only Codex models (latest Sol / Astra), and Antigravity calls only Gemini 4 models (latest Hydrogen / Neon). Effort: the stronger models (Opus, Astra, Neon) go up to `medium`, the lighter ones (Sonnet, Sol, Hydrogen) up to `high`; never use `xhigh` or `max`. Exception: the lead may give a single `/deliver bypass` conductor `high` on a stronger model. The lead or conductor chooses model and effort for the task's difficulty. Crossing model families is allowed only with the user's explicit instruction. `/agent-eval` and `/control-eval` run Claude Code only, judged by Claude; Codex runs (`--agents codex`) only when the user asks for them.
- **Skill locations differ** — Claude Code looks in `.claude/`, Codex in `.agents/skills/`. The skills used to develop this repo have their source in `.agents/skills/<name>/SKILL.md`, and `.claude/skills/<name>` is a symlink pointing to that directory. When you create a new skill, create the link too. These are different from the doan skill that the product installs into the user's agent (ARCHITECTURE §6 'Skills': `SKILL.md` stub + `doan skill`).

## References

- `~/.claude/projects/<checkout path slug>/memory/` — Claude Code-only personal memory (Codex does not read it). **The path differs per machine, so do not hard-code it in docs.**
