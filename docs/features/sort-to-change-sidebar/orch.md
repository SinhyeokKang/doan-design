# sort-to-change-sidebar — orch

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 체인: [chain-261206-1](../chain-261206-1/chain.md) 링크 2(마지막 링크)
- 시작 hash: `64e469263` (develop, 링크 1 병합 뒤)
- 통합 브랜치: `feat/sort-to-change-sidebar` (lead가 만들었다). worker child worktree는 `--base-branch feat/sort-to-change-sidebar`로 만든다.
- PR: develop 대상. 병합은 lead가 한다.
- Orca run: `run_2704f6a5d34b`

## 결정 기록

| # | 결정 | 근거 |
|---|---|---|
| D1 | feature 문서의 인용(파일, 심볼, 테스트 이름, fixture)을 develop `64e469263`에서 다시 확인했다. 모두 있다. `earlierAppRefusal`은 `sort_rules.go`에 있고 `render_protocol.go`가 쓴다. v13 `v1-bad-request.json` fixture가 있다. `doan_get_view` 설명에 "sidebar folders"가 있다 | conductor 확인 |
| D2 | 링크 1에서 넘어온 것: C10은 비어 있다(C11–C15 사용 중). control-eval `scenario.json`에 `received`·`builtinWork` 키가 생겼다. `--scenarios`는 최대 12개다. 실행 뒤 seed root의 대화를 모두 지운다. `controlStart`는 `mode: "newDesign"`만 받는다 | lead 메일(PR #537 본문) |
| D3 | T0(Settings 화면의 사이드바)은 B0 worker가 먼저 확인한다. B1은 design.md의 기본 규칙(Settings·Project Settings에서는 모든 필드 `ui_busy`)으로 진행하고, T0 결과가 다르면 conductor가 B1에 고칠 것을 보낸다 | conductor 판단 — worker를 기다리게 하지 않는다(/orchestrate §0.4) |
| D4 | T6의 앱 쪽 제거(runtime.ts, preload, App.tsx, formats)는 T3·T4와 같은 파일을 고치므로 B1이 이어서 한다. 한 commit 규칙(eval lib 정리와 schema 삭제)도 B1 안에서 지킨다 | conductor 판단 — 파일 겹침 |
| D5 | T7(`/agent-eval`)과 T8(실제 확인, C10 실행)은 통합 뒤 한 worker(B3)가 한다. 둘 다 package와 실제 앱이 필요하고, 동시에 돌리면 GUI 확인이 겹친다 | conductor 판단 |
| D6 | T9(`verify --eval`)와 T10(문서 승격, feature 삭제)은 conductor가 한다 | /orchestrate §4·§5 |
| D8 | T0 결과: Settings 페이지에는 프로젝트 트리가 없고, Project Settings 페이지에는 트리와 Collapse all이 있다. 그래서 Settings만 모든 필드 `ui_busy`이고, Project Settings는 lock이 없으면 모두 받고 lock 중에는 Add Projects lock과 같게 한다(`waitingFor: "project_settings"`). spec 완료 조건 3과 design 'lock 규칙'을 고쳤고 B1에 보냈다 | spec의 "lock 규칙은 사람과 같다"(사용자 결정)를 따른다. chain 시작 점검이 T0 확정을 conductor에게 맡겼다. 근거: B0 `.scratch/runtime-test/sort-to-change-sidebar/shots/02-settings.png`, `04-project-settings.png` |
| D9 | C10은 공유 control seed를 그대로 쓴다. seed의 디자인 시스템 그룹은 비어 있으므로, 프롬프트를 "목록을 정렬해" 대신 "그룹을 이름순으로 정렬되게 바꿔"로 고친다. 경로 `.doan/ds`와 체크는 그대로다 | conductor 판단 — seed는 C1–C15가 함께 쓰고, 바꾸면 모든 시나리오에 새 id가 필요하다(ARCHITECTURE §14 'Scenarios are fixed') |
| D10 | R0의 ⚪1(정렬과 다른 필드를 함께 보내면 실패), ⚪2(같은 정렬 반복은 실패), 🟡5(공통 체크가 allow-list와 겹침)는 그대로 둔다 | spec 완료 조건 8 "1회"·"다른 경로 정렬 0", S2 대체를 이름으로 드러낸다 |
| D11 | T6 grep의 예외: `eval/control/fixtures/scenarios/{C3b/pass-codex,C6/pass-codex,C7/fail-codex}/turn-1.jsonl`은 예전 guide 문장을 담은 실제 provider 기록이다. 기록을 고치면 기록이 아니게 되므로 남긴다 | conductor 판단 — 참조가 아니라 녹화된 출력이다 |
| D12 | 아직 읽는 중인 프로젝트의 `expanded`·`folders`는 `not_ready`, problem만 `not_listed`다. spec 완료 조건 4와 design 거부 표를 고쳤다. R1 ⚪3·⚪4와 스냅숏 크기는 design '한계'에 적었다 | conductor 판단 — design 표의 `not_ready` 행("그 root가 loading")과 postmortem 2026-11(저절로 풀리는 상태와 풀리지 않는 상태를 나눈다). 같은 root의 sort도 `not_ready`다 |
| D7 | 새 제품·범위 결정은 없다. 체인 시작 점검에서 열린 '확인 필요' 항목이 없다고 승인되었다 | chain.md 인계 기록 |

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| B0 | T0, T5 | `.scratch/runtime-test/sort-to-change-sidebar/`, `eval/control/**`(C10, 공통 체크, fixture) | — | Sonnet high (런타임 관찰과 시나리오 작성, 단계가 많고 판단은 적음) | T0 스크린샷·DOM 기록, `node eval/control/run.ts --self-test` PASS, `node --test 'eval/**/*.test.ts'` | 통합됨 `89037758a`·`91f1e2f05`(수정 라운드 1), 통합 HEAD self-test PASS |
| B1 | T1, T2, T3, T4, T6 | `app/src/**`, `cli/**`, `schema/**`, `eval/lib/**`, `eval/run.ts`, `eval/scenarios/S1`·`S2` | — | Opus medium (renderer 게이트·스냅숏 경쟁·IPC 경계, 틀리면 사람의 사이드바 상태가 어긋난다) | 각 task 검증 + T6 grep 0건 | 완료 `8619dc232`..`2330bfe14`(5 commit), gate 통과, R1 리뷰 중 |
| R1 | B1 리뷰 | 없음(보고만) | B1 | Opus medium (diff가 크고 경계 판단이 많음) | `/code-review` 🔴 0 | 1회차 🔴0 🟡2 ⚪6 → 수정 라운드 1을 B1에 보냄 (`ctx_2aeadb74a017`) |
| R0 | B0 리뷰 | 없음(보고만) | B0 | Sonnet high (eval 체크 정합) | `/code-review` 🔴 0 | 1회차 🔴0 🟡5 → 🟡1–4 수정, 나머지 D10 |
| B3 | T7, T8 | `.scratch/`, `docs/usability-eval/rounds-2026-12.md`, `docs/USABILITY-EVAL.md`(U-068) | B0·B1 통합 | Sonnet high (실행·기록, 단계가 많음) | rounds 기록, 흐름별 기대값 일치, real-state PASS | 대기 |
| — | T9, T10 | PRODUCT, ARCHITECTURE, BACKLOG, README, DIRECTORY, feature 디렉터리 삭제 | B3 | conductor | `verify.mjs --eval` PASS, T10 grep | 대기 |

## 파일 겹침과 순서

- 병렬: B0 ∥ B1. B0은 `eval/control/**`만, B1은 `eval/lib`·`eval/run.ts`·S1·S2만 고친다.
- C10 체크는 도구 결과 `{order, own}`과 인자 형태(design.md '도구 형태')를 기준으로 쓴다. B1이 형태를 바꾸면 conductor가 B0에 알린다.
- B3은 통합 뒤에 시작한다.
