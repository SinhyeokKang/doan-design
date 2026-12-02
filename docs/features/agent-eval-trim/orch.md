# agent-eval-trim — orch (B·C, task 3–7)

- 근거: [spec.md](./spec.md), [design.md](./design.md), [tasks.md](./tasks.md) 3–7번. A(task 1–2)는 `feat/agent-eval-trim-budget`의 다른 conductor가, D·E(task 8–10)는 lead가 맡는다.
- 시작 hash: `0fab188bd` (origin/develop `3db65f2ef` 위의 plan 커밋)
- 통합 브랜치: `feat/agent-eval-trim` (lead가 만들었다)
- PR: develop 대상. 0.1.36 릴리스가 develop에서 진행 중이라 이 브랜치만 push하고, 병합은 lead가 back-merge 뒤에 한다.

## 결정 기록

- 모델: 워커와 리뷰는 모두 Claude(최신 Sonnet/Opus)다. 사용자가 lead를 통해 Codex 워커 허용을 거뒀다(Codex 사용량은 전체 회차용). Codex는 task 4의 짧은 실제 프로브 한 번에만 쓴다.
- 실행·judge 고정 모델 id: Claude `claude-sonnet-5-5`, Codex `gpt-6.2-sol`(`~/.codex/models_cache.json`의 최신 Sol). 둘 다 effort low. conductor 판단 — design.md 4절 "task 시점의 최신 이름"; 실제 프로브가 받아들이지 않으면 워커가 멈추고 보고한다.
- 병렬과 병합 순서: B1·B2·B3을 동시에 돌리고 B1 → B2 → B3 순서로 통합한다. B4는 B3 통합 뒤에 시작한다. conductor 판단 — 코드 파일은 겹치지 않고, 공유 문서(ARCHITECTURE §14, BACKLOG, USABILITY-EVAL)는 배치마다 다른 절·행만 고친다(design.md '전달 단위'). 통합 때 문서 충돌은 conductor가 푼다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| B1 | task 3–4 | `eval/lib/usage-limit.ts`(새), `eval/lib/{judge,record,agent}.ts`와 테스트, `eval/run.ts`, `app/src/main/conversation/{usageLimit,transport}.ts`(export만), ARCHITECTURE §14 'Agent commands'·'Judge'·'Result', `.agents/skills/agent-eval/SKILL.md` | 없음 | Claude Opus medium — 앱 판정 export, lane 정지 동시성, 실제 프로브까지 판단이 많다 | `node --test 'eval/**/*.test.ts'`, `npm --prefix app test`, `node eval/run.ts --self-test`, `verify.mjs --eval`, 실제 프로브 | 대기 |
| B2 | task 5 | `app/runtime/real-state.ts`와 테스트, ARCHITECTURE §14 'Isolation', BACKLOG Keychain 항목, `docs/postmortem/` | 없음 | Claude Sonnet high — 범위가 좁은 순수 함수와 표 테스트, 판단보다 단계가 많다 | `node --test 'app/runtime/*.test.ts'`, `verify.mjs` | 대기 |
| B3 | task 6 | `eval/scenarios/`(은퇴 8개, H5·D4b·W5 rubric, D1 주석, audit·regression 테스트), `eval/lib/{fixture,workspace,scenario}.test.ts`, ARCHITECTURE §14 id·'Scenarios are fixed', USABILITY-EVAL Scenario 열, BACKLOG 시나리오 수·W10 | 없음 | Claude Sonnet medium — 삭제와 id 치환이 대부분인 기계적 작업 | `--self-test`, `node --test 'eval/**/*.test.ts'`, `verify.mjs --eval`, tasks.md 6번의 `rg` 3개 | 대기 |
| B4 | task 7 | `eval/scenarios/{R11,W5,D11d,D11e,R16,R17,R5,O3b}`, `eval/scenarios/D2c`(새), D2b 삭제, `eval/lib/workspace.test.ts`의 D2b, USABILITY-EVAL 메모·U-016, ARCHITECTURE §14 D2c | B3 통합 | Claude Sonnet high — 루브릭 문구 판단과 fixture 작성, 결과를 가짜 judge로 고정할 수 없다 | `--self-test`(55개), `node --test 'eval/**/*.test.ts'`, `verify.mjs --eval`, `rg '\bD2b\b'` 0건 | 대기 |

리뷰: B1은 Claude Opus medium, B2·B3·B4는 Claude Sonnet medium의 독립 리뷰 워커(`/code-review`, 보고만).

## 겹침

- 코드: 배치끼리 겹치는 파일이 없다. `eval/lib/workspace.test.ts`는 B3(R12, W3b)와 B4(D2b)가 함께 고치므로 B4는 B3 통합 뒤에 돈다.
- 문서: ARCHITECTURE §14는 B1('Agent commands'·'Judge'·'Result'), B2('Isolation'), B3(id·'Scenarios are fixed'), B4(D2c)가 서로 다른 곳을 고친다. A conductor는 §6만 고친다.

## 진행

(통합 hash, 리뷰 회차, 미검증 항목을 여기에 적는다.)
