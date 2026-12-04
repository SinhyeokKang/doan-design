---
name: deliver
description: Use to carry one small change through tdd→implement→code-review→refactor→(postmortem)→push in sequence. Proceeds automatically when gates pass, and stops and reports at failures and user-decision points.
---

Conducts one small, surgical change in the order **`/tdd` → commit → `/implement` → commit → `/code-review` → `/refactor` → (`/postmortem`) → docs freshness → push**. Sub-skills do the body of each step; `/deliver` only handles order, gates, and stopping. There is no deploy step.

**Load each sub-skill when its step starts** (Claude Code: the Skill tool; Codex: read `.agents/skills/<name>/SKILL.md`) and follow its body, even when you ran it earlier in the session. The gates below are only the exit checks: they leave out each sub-skill's own rules, such as `/tdd` stopping on an unexpected green, `/implement`'s self-check and POSTMORTEM grep, and `/refactor` seeing a bug finding's regression test go red before fixing it. Fixing review findings without `/refactor` skips those rules.

> A sub-skill's report ("Next: /refactor" etc.) is not the end of the turn. Inside `/deliver`, run the next step in the same turn. The only things that stop it are the conditions under 'Stop' below.

## Usage

- `/deliver <change description>` / `/deliver` — targets the change just agreed on.
- `/deliver bypass <change description>` — a large change whose design is already done in `docs/features/<slug>/`. Skips only the scope guard below; all other gates still run. Uses `tasks.md` as the plan source, and if the document splits the work into stages, runs only one stage at a time. Do not turn on `bypass` yourself if the user did not use it.

## Lead (develop checkout)

When `/deliver`, `/orchestrate` or `/chain` is invoked in the develop checkout, this session is the **lead** (AGENTS.md 'Workflow' Lead and conductors): it starts a conductor for the work and merges the result, and runs none of the steps below. Harness and docs changes it still makes itself on develop (AGENTS.md 'Commit conventions'). A lead holds several conductors at once; that is the point of the split.

**If this session is the lead, read [lead.md](lead.md) now and follow it** before anything else: how lead and conductor message each other, and the Lead steps 1–6 (start the conductor, watch, review the PR, resolve contention, merge and clean up, verify what the conductors left unverified).

The steps below are for the conductor and for `/orchestrate` workers.

## 0. Intake

- **Scope guard**: spans multiple components (app, CLI, formats), out of scope (PRODUCT §3), changes ARCHITECTURE §1 'Conventions' or a structural decision, or a new feature that needs `docs/features/` — if any applies, stop and recommend starting with `/feature`. Out-of-scope items and decision changes do not pass even with `bypass` (they are user decisions).
- **Branch** (AGENTS.md 'Commit conventions'): the conductor works on the `<type>/<slug>` branch the lead created and checked out for it, `<type>` being the Conventional Commit type of the change's main commit (`feat`, `fix`, `docs`, `chore`, `refactor`); a docs-only change is `docs/<slug>`. Do not create or switch branches. A small extra change the user gives the conductor later goes on the same branch, through the same steps, and into the same PR. Write the branch name in the report. Exception: on a `hotfix/<slug>` branch that `/release hotfix` created, keep it, change only the fix, and open the PR against main in step 11; `/release` merges it. When running as an `/orchestrate` worker, use the branch the brief specifies.
- **Worktree ownership**: if `git status --porcelain` shows tracked changes (`M`, `D`, `A`, `R`) this session did not make, stop. It means another session is working in the same checkout. Untracked (`??`) is only reported. Base this on `git worktree list` output, not on someone saying "it's being done in another worktree".
- **Clean worktree**: if you have uncommitted changes of your own, commit them separately first. If that diff overlaps the current target, do not commit; stop (the tests-first order is already broken).
- **Command check**: see whether the AGENTS.md 'Commands' section has test and type-check commands for this area. If not, stop here and ask. Docs-only changes skip this check.

## Steps and gates

1. **`/tdd`** — gate: red confirmed (or a one-line reason it is a skip target). If unexpectedly green, stop.
2. **Commit #0 `test:`** — tests and fixtures only. Committing in a red state is normal. Skip only when `/tdd` created no files.
3. **`/implement`** — gate: all tests green + type check passes + 🔴/🟡 resolved. Collect the flags (format, docs, postmortem candidate).
4. **Commit #1** — implementation only, typed by the change (`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`); the branch's `<type>` is this commit's type.
5. **`/code-review`** — run the AGENTS-required `/runtime-test` first when app behavior changed; it must pass before review. Review itself has no gate. Pass findings to 6. If there is even one 🔴, 6 cannot be skipped. If 6 changes app code, repeat the affected runtime verification before accepting the revised review.
6. **`/refactor`** — skip if there are 0 findings or only ⚪. Stop if a stop condition hits (expected value, format, CLI contract, conventions change). Do not move on with 🔴 remaining.
7. **Commit #2 `refactor:`** — only if 6 changed code.
8. **`/postmortem`** [gated] — only if commit #1 is `fix:` or there is a postmortem candidate. If it changed something, commit with `docs(postmortem):`.
9. **Docs freshness** — skim the diff to be pushed once and see whether it disagrees with `docs/PRODUCT.md` or `docs/ARCHITECTURE.md`. If a decision was newly made or reversed, rewrite the relevant section to the current rule (rationale in the commit message). If a feature started with `/feature` is finished, promote the conclusions to PRODUCT (product judgments) and ARCHITECTURE (structure, formats, conventions) and delete `docs/features/<slug>/`. When the draft’s implementation is complete (including bypass), move that draft from `00-upcoming/` to its numbered surface as part of this PR and verify its IDs, references and resources per AGENTS.md. If the way of working changed, update AGENTS.md. PRODUCT, ARCHITECTURE, and AGENTS.md are written in English. Split commits per document (`docs(PRODUCT): ...`).
10. **Final gate** — use [/verify](../verify/SKILL.md) at the HEAD to be pushed. Select `--eval` when applicable; verify changed app behavior with a short `/runtime-test` probe and reuse unaffected evidence. Pure docs changes use targeted reference checks. The separate AGENTS `/agent-eval` requirement still applies.
11. **push** — `git push -u origin <branch>` (`<type>/<slug>`, or `hotfix/<slug>`), then `gh pr create --base develop` (the GitHub default branch is main, so name develop explicitly); on a `hotfix/<slug>` branch, `gh pr create --base main`. PR title and body are in English. Claude sessions append the attribution line the session provides to the end of the body. Do not merge; the lead reviews and merges. Stay available for its findings and for its request to merge `origin/develop` in (Lead step 4), and push fixes to the same PR.

**Commit rules**: English Conventional Commits. Stage paths one at a time (no `git add -A` or whole directories). If `.env`, `*.pem`, or credential files are staged, stop. Claude session commits end with the `Co-Authored-By` line the session provides; Codex session commits end with `Co-Authored-By: Codex <noreply@openai.com>`.

## Stop (stop immediately and report)

The stop report is delivered to the user in Korean.

```
🛑 Stopped: <step> gate failed
Reason: <one line>
Worktree: mine only / ⚠️ someone else's tracked changes <paths> — gate results are not evidence
Push: not done / done (<hash>)
Current state: commits <hashes> / uncommitted <if any>
Remaining steps: <list>
Resume: <what the user needs to decide or fix for it to continue>
```

After stopping, do not work around or force through. Ask for user decisions one at a time with the runtime's question tool (AskUserQuestion in Claude Code), with one recommendation and an 'Other (type your own)' option.

## Final report

Delivered to the user in Korean. Put incomplete and unverified items at the top. Then: pass/skip (reason)/stop per step, commit hashes, whether bypass was used and the plan source, push target (`<type>/<slug>` + PR URL), and the commands run with their results.

## Prohibited

- Do not bypass or force through gates. Do not report verification you could not run as passed.
- Do not bypass the worktree ownership gate.
- Do not override sub-skills' prohibitions.
- No `--force` push or `--no-verify` (if the user explicitly asks, show what will be lost and reconfirm).
- A conductor does not merge PRs; only the lead does (Lead step 5).
