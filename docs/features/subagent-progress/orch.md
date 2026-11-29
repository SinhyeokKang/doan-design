# subagent-progress — orch

- 원본: [spec](spec.md) · [design](design.md) · [tasks](tasks.md)
- chain: [chain-261128-1](../chain-261128-1/chain.md) 링크 2(병렬 그룹)
- 시작 hash: `7ffe758fa`(canvas-message PR #430 머지 뒤 develop)
- 통합 브랜치: `feat/subagent-progress`(lead가 만들었다). 끝은 push + develop 대상 PR이고, 머지는 lead가 한다.
- Orca run: `run_56f7415aa1a2`.
- 컨덕터: Claude Code(Opus). lead 터미널 `term_5c6f3df9-e154-40fd-8bed-93db4aac80a1`.

## 모델 계열 넘기

- 근거: chain 파일 '상시 권한'(링크 2의 모든 작업에 Codex 허락).
- 시작 때 Codex 주간 사용량: 16% 사용(`~/.codex` 최신 rollout `window_minutes: 10080`, 2026-11-28 10:45).
- 실제로 쓴 범위: 리뷰 워커 R-A·R-B·R-C(Codex `gpt-6.2-astra`, `models_cache.json`의 최신 Astra). 구현 배치는 Claude다. 바뀌면 여기에 적는다.

## 결정 기록

- 컨덕터 판단 — PoC 원본 기록(`.scratch/subagent-progress/`)이 어느 체크아웃에도 없다(지운 worktree에 있었던 것으로 보인다). T1의 fixture 커밋도 되지 않았다. 그래서 배치 P가 설치된 Claude Code 2.1.332와 Codex 0.172.0으로 fixture를 다시 잡는다. 최소 버전(2.1.284, 0.158.0) 바이너리도 없으므로, 2.1.284의 순서(빈 레벨 신호가 마지막 알림보다 먼저 옴)는 design 'PoC 결과'를 근거로 손으로 만든 표 테스트로 덮고 fixture README에 그렇게 적는다.
- 컨덕터 판단 — 진행 push의 main↔renderer 계약(이벤트 타입, push 타입, preload listener, 프로토타입 창 라우팅)을 배치 A가 먼저 정한다. B(main 배선)와 C(renderer)가 같은 파일을 두고 기다리지 않게 하기 위해서다.
- 컨덕터 판단 — 보고 턴이 열리지 않을 때 입력을 닫는 상한 값은 B가 PoC 관찰값(알림→`init` 최대 123 ms)을 보고 정하고 handoff에 근거를 적는다(design '입력을 열어 두는 범위').
- 컨덕터 판단 — CLI 출력, 가이드, `doan check`, 스킬 stub을 바꾸지 않으므로 `/agent-eval` 조건에 걸리지 않는다(AGENTS.md 'Workflow').
- 사용자에게 물을 열린 질문은 없다: 드래프트 결정과 T1·T1b 뒤 사용자 결정이 design.md에 있다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| P | T1 잔여: fixture 다시 잡기 | `app/src/main/conversation/fixtures/claude-tasks.json`, `codex-subagent.json`, `fixtures/README.md`. probe는 `.scratch/subagent-progress/` | 없음 | Claude Opus medium — 실제 로그인 사본을 다루고 경우를 맞춰야 하지만 코드 판단은 적다 | fixture가 design 'PoC 결과'의 순서·필드와 맞음, 임시 홈·사본·Keychain 항목 삭제 확인 | 통합 `e815562c5`(배치 `c052d47db`), worktree 지움 |
| A | T3 main 쪽 순수 함수와 계약 | `conversation/types.ts`, `store.ts`, `seenEvents.ts`, 새 `conversation/tasks.ts`(Claude·Codex 리듀서), `transport.ts`(Agent `callId`), `preload/index.ts`, `preload/prototype.ts`, `main/prototype/conversationScope.ts`와 각 테스트 | 없음 | Claude Opus high — 리듀서 경계 사례가 많고 B·C가 이 계약 위에 선다 | red→green, `npm --prefix app test`, `typecheck` | 통합 `27dc2f531`..`76a025f7c`(배치 `e1f6196dc`..`2f995705c`). A-2 통합 `3f626679a`·`d681827a4`, 수정 `a651d9617`·`9fa428c0c`·`f201f36d6`·`dbc368167`. 완료 |
| B | T4 main 배선(보고 턴, 열어 둔 입력, `task.done` 쓰기, 진행 push, Codex) | `conversation/runners.ts`, `service.ts`, `dispatcher.ts`, `main/index.ts`와 각 테스트 | A, P | Claude Opus high — 프로세스 수명과 큐·steer가 얽힌 동시성 | `npm --prefix app test`(기존 백그라운드 테스트 포함), `typecheck`, `lint` | 진행(`ctx_aa8c908fcc00`, `sp-B`) |
| C | T3 renderer 쪽 + T5 UI | `renderer/threadItems.ts`, `turnStatus.ts`, `conversationStore.ts`, `ConversationThread.tsx`, `styles.css`(작업 행·작업 인디케이터 구역), renderer 테스트 | A | Claude Opus high — 큰 컴포넌트, memo·rerender 가정, 접근성 | `npm --prefix app test`, `typecheck`, `lint` | 통합 `c7d3be41b`·`89507a327`·`d5a25b4ec`(배치 `578c52228`..`04fdfb637`). R-C 진행 |
| D | T6 `/design-sync` | C의 renderer 파일, `docs/design/conversation.md`, `.scratch/design-sync/` | B, C 통합 | Claude Opus high(C 워커의 후속 Task) — 드래프트 측정과 수정 | measure 값이 드래프트와 맞음, 기록 | 대기 |
| E | T6 `/runtime-test`(실제 Claude Code, Codex) | 코드 수정 없음, `.scratch/` | D 통합 | Claude Opus medium — 보고만, 시나리오 진행 | tasks T6의 장면 스크린샷 | 대기 |
| R-A·R-B·R-C | 각 배치 `/code-review` | 보고만 | 해당 배치 | Codex Astra: A·C medium, B high(동시성) — 다른 계열의 독립 리뷰 | 🔴 0 | R-A 진행(`ctx_9932e6ee31ef`, `sp-RA`, `gpt-6.2-astra` medium) |
| T7 | `/verify` | — | 전체 통합 | 컨덕터 | verify 통과 | 대기 |
| T8 | 승격과 정리 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/BACKLOG.md`, feature 디렉터리 삭제 | T7 | 컨덕터(문서 커밋) | tasks T8의 grep | 대기 |
| T9 | 후행 기능 시작 | — | 머지 뒤 | lead 몫 | — | 해당 없음 |

## 겹침과 순서

- 1단계 병렬: P, A(파일이 겹치지 않는다).
- 2단계 병렬: A·P 통합 뒤 B와 C. B는 main, C는 renderer만 바꾼다. 계약 파일(`types.ts`, preload, `conversationScope.ts`)은 A 뒤에 바꿔야 하면 B가 맡고 C는 그 결과를 받는다.
- 3단계: D(B·C 통합 뒤), 그다음 E. E와 D의 GUI probe는 다른 링크 2 컨덕터와 Orca 메일로 시간을 맞춘다.
- 다른 링크 2와의 겹침: `app/src/renderer/styles.css`(구역이 다름). 나중에 머지되는 쪽이 `origin/develop`을 받는다.
- 실기 probe 알림 대상(lead 메일): board-motion-guide `term_dab6eb10-eda9-4698-a45c-0911b415a773`, canvas-thumbnail-frame `term_4e90d3c8-44a4-4f0e-ab47-2aa43e8aeb2e`, preset-drawer-layout `term_3095893f-b706-450e-bb37-a9bdfb08165c`. probe 시작 전에 알린다. 격리된 Playwright 실행은 겹쳐도 되지만 OS 포커스나 네이티브 입력을 쓰는 것은 겹치면 안 된다. board-motion-guide의 `/agent-eval`도 실제 에이전트를 띄운다.

## 리뷰·검증 기록

- P: 컨덕터가 fixture를 직접 봤다. 경로·id·내용이 합성 값이고(`/repo`, `session-1`, `<prompt>`), 이메일·홈 경로·토큰이 없다. 정리 증거(임시 홈, Keychain 항목, 프로세스)는 handoff에 있고, 사본을 컨덕터 `.scratch/subagent-progress-orch/evidence/`에 두었다. 코드가 아니어서 리뷰 워커는 쓰지 않았다.
- P의 새 사실(설치된 2.1.332, SDK 0.3.312): 보고 턴의 `result`에 `origin: {kind: "task-notification", runId}`가 붙고, 사람 턴의 `result`에는 없다. SDK 타입에 있는 필드다. 알림→`init`은 13-81 ms였고, `prompt_suggestion`은 오지 않을 때도 있다. `local_agent`의 `task_started`에는 서브에이전트 프롬프트(`prompt`)가 있다(저장하지 않는다). B 브리프에 넘긴다.
- A: 워커 자체 `/code-review` 🔴 0 / 🟡 1(기록에 띄운 턴이 없었음, `2f995705c`로 고침). 교차 계열 리뷰 R-A는 A-2 뒤에 띄운다.
- A의 열린 점에 대한 컨덕터 판단:
  - MCP 도구는 '지금 도구'에 도구 이름만 보인다(`doan-<slug>` 서버 이름을 감춤). ARCHITECTURE 'MCP connectors'의 이름 규칙과 맞아 그대로 둔다.
  - Codex 턴이 끝날 때 열린 Codex 행: Doan이 멈췄으면 `stopped`, 아니면 기록 없이 지운다(끝남을 지어내지 않는다는 spec 규칙).
  - 2.1.284가 Agent 도구를 `Task`로 불렀는지는 확인하지 못했다. 지금 transport도 `Agent`만 읽으므로 새 위험은 아니다. 한계로 PR 본문에 적는다.
  - 같은 `task_id`가 더 새로운 `run_id`로 다시 시작되는 경우는 다시 보이지 않는다(끝남은 한 번). 관찰한 적 없는 경우라 한계로 둔다.
- 계약 보강(A-2): 보고 턴을 사람 메시지 없는 턴으로 기록하고, renderer가 "<작업> finished" 표식을 그리려면 어느 작업이 그 턴을 열었는지 알아야 한다. 그래서 `turn.started`에 `report?: { taskIds }`를 더한다. 이전 빌드는 모르는 키를 무시한다.
- R-A(Codex `gpt-6.2-astra` medium) 1회차: 🔴 2 · 🟡 2 · 🟢 2, 사용자 결정 없음(보고서 사본 `.scratch/subagent-progress-orch/evidence/review-A.md`). 늦은 레벨 신호가 `topLevelAlive`를 뒤집음, 새 `run_id`의 patch 뒤 이전 실행의 끝남이 기록됨, ambient가 다시 보임, 백그라운드로 옮긴 Bash가 다시 숨음. 모두 `tasks.ts` 안의 문제이고 API가 그대로라 B·C를 멈추지 않는다. A에 수정 1회차를 보냈다(`ctx_a1563f50bc6d`).
- A 수정 1회차: 네 항목을 회귀 테스트(red)부터 고쳤다. 통합 `a651d9617`·`9fa428c0c`. 덧붙여 `stopOpenTasks`는 자기 `task_started`가 온 행만 `stopped`로 기록한다(2.1.284에서 자식 명령이 잠깐 행이 되는 틈에 Stop해도 자식이 기록되지 않게). 레벨 신호만 보이고 `task_started` 전에 Stop하면 그 작업은 기록 없이 지워진다. 아주 짧은 틈이라 받아들인다. R-A 재확인 진행(`ctx_546318ee7fe1`).
- R-A 2회차: 앞선 넷은 고쳐졌다. 새 🟡 1: 레벨 신호만 보이고 `task_started` 전에 Stop하면 최상위 작업도 기록되지 않는다. 컨덕터 판단: 2.1.332 이상은 레벨 항목의 `run_id`와 `parent_task_id`로 최상위인지 알 수 있으므로 `stopped`로 기록한다. 2.1.284는 그 틈을 한계로 PR 본문에 적는다(사용자 결정이 필요 없는 드문 경우). 🟢 1(`owned_by_subagent`가 레벨 항목에 오는 경우)은 SDK와 PoC에 근거가 없어 그대로 둔다. A 수정 2회차 진행(`ctx_fb3511515093`).
- A 수정 2회차: 통합 `f201f36d6`·`dbc368167`. 2.1.332 이상에서 레벨 항목만 보인 최상위 작업도 Stop하면 `stopped`로 기록한다. 컨덕터가 diff를 직접 봤다(작은 변경이라 R-A 3회차는 생략). A 완료, 🔴 0. A·R-A 워커 터미널을 해제했고, worktree `sp-A`·`sp-RA`는 B·C가 끝날 때까지 남긴다.
- PR 본문에 적을 한계: 2.1.284에서 레벨 신호만 보이고 `task_started` 전에 Stop한 작업은 기록되지 않는다. 같은 `task_id`가 새 `run_id`로 다시 시작되면 다시 보이지 않는다. 2.1.284의 Agent 도구 이름(`Task` 여부)은 확인하지 못했다.
- C: 워커 자체 `/code-review` 🔴 0 / 🟡 1(고침). 전체 테스트 17257 통과(부하 때 관계없는 시간 테스트가 가끔 흔들림, 단독 재실행 통과). 컨덕터 판단:
  - 트리 연결선 색: spec 문장은 `--border-standard`지만 사용자가 확정한 드래프트 값은 `--border-prominent`다. 완료 조건 8(확정한 드래프트와 같음)에 따라 드래프트 값을 쓴다. 승격 때 spec 문장 대신 드래프트 값을 적는다.
  - 권한·질문을 기다리는 동안 턴 인디케이터가 숨으므로 작업 인디케이터도 숨는다(드래프트에 없는 경우). 받아들인다.
  - 새 문구: 대기 단계의 스크린 리더 텍스트 "<Provider> is waiting on subagents"(수를 읽지 않음), 설명이 빈 서브에이전트의 이름 "Subagent". `clarify` 프리셋을 거쳤다. 받아들인다.
  - C가 B에 요구: 보고 턴 뒤 백그라운드 줄이 다시 나오려면 `summary.background.turnId`가 마지막에 끝난 턴으로 옮겨가야 한다. B에 메일로 보냈다(`msg_16249150a036`).
- R-C(Codex `gpt-6.2-astra` medium) 진행(`ctx_55faa18536ca`, `sp-RC`).
- R-C 1회차: 🔴 1 · 🟡 7 · 🟢 1, 사용자 결정 없음(사본 `evidence/review-C.md`). 나눈 곳:
  - C 수정 1회차(`ctx_b2ad5049bfab`): 🔴1 프로토타입 창이 다른 캔버스를 재생하다 돌아오면 끝난 작업과 작업 목록이 갱신되지 않음, 🟡1 짝 없는 끝난 행이 메인의 단계를 가림, 🟡3 다시 그릴 때 알림 우선순위가 뒤집힘, 🟡4 같은 문장의 두 번째 끝남을 알리지 않음, 🟡5 표식 없는 보고 턴이 실패하면 지난 사람 메시지에 Edit and resend가 붙음, 🟡6 역순 끝남에서 펼침 버튼 포커스가 사라짐, 🟡7 Overview 끝난 행 글자가 드래프트와 다름(드래프트를 따른다), 🟢 쓰지 않는 export.
  - A-3(`ctx_378d75061d55`): 🟡2 "Agent만 기다림"은 renderer가 알 수 없다(Bash와 Agent가 함께 돌 수 있고, Codex는 스폰과 `wait` 사이가 약 1.5초). 실행 중인 호출을 아는 main이 stage `{ kind: "subagents" }`로 보낸다. C는 이것이 들어온 뒤 후속 Task로 표시를 바꾼다.
  - B(메일 `msg_501875d5330c`): `read` 응답은 언제나 현재 rev의 `tasks`를 싣는다(빈 목록 포함). 🔴1에서 읽기와 push를 rev로 가리기 위해서다.
- C 수정 1회차: 통합 `4de9b4a23`·`ef6886731`. 🔴1·🟡1·🟡3–7·🟢1 고침, 🟡2는 A-3 뒤로 미룸. 전체 테스트 17265 통과(C 보고). R-C 재확인은 🟡2 후속까지 묶어 한 번에 한다.
- A-3: 통합 `1cba6f15f`·`7a4a5c163`·`5526a3f36`. main이 stage `{ kind: "subagents" }`를 보낸다(Claude: 도는 호출이 모두 Agent일 때, Codex: 메인 `wait`만 돌 때). renderer `turnStatus.ts` 한 줄은 컨덕터가 허락해 A가 고쳤다(C가 같은 파일을 고치는 중이라 C가 뒤에 merge한다). 검토는 R-C 재확인에 묶는다. C-3(🟡2 후속) 진행(`ctx_0da03abc150d`).
- C-3: 통합 `911d38fa3`·`dd2bb2cf2`. 대기 문구는 main의 `subagents` stage에서만 나온다. C의 `main/onboarding/clone.test.ts` 실패 보고는 부하 때문이었다(load 41–55, 통합 HEAD에서 단독 재실행 25/25 통과, 이 브랜치는 onboarding을 바꾸지 않음). R-C 재확인(C 수정 1회차, A-3, C-3) 진행(`ctx_ea0386278e13`).
- B: 통합 `59d3d1c1d`·`bd3e602c8`·`e51149351`·`111309209`(merge 커밋 제외). 합친 HEAD typecheck 통과. 보고 턴 대기 상한 `REPORT_WAIT_MS = 1000`(관찰 최대 123 ms의 약 8배, 바쁜 main 루프를 견디게). R-B(Codex `gpt-6.2-astra` high) 진행(`ctx_85b569510af4`, `sp-RB`).
- B가 남긴 차이: 작업이 도는 중의 send가 첨부를 싣거나 모델·effort·모드·Fast가 열린 프로세스와 다르면, 지금처럼 프로세스를 끝내고(작업은 기록 없이 사라짐) 새로 연다. Claude 프로세스는 이 설정과 첨부 울타리를 시작할 때만 정하기 때문이다. spec '다음 send'(작업을 살려 둔 채 보냄)와 어긋나 사용자에게 묻는다.
- B의 그 밖의 한계(받아들임, PR 본문에 적음): 상한 대기(최대 1초) 중의 send는 프로세스를 끝낸다. 보고 턴에서는 `doan handoff`/`doan send`가 거절된다. 다시 쓴 Claude 프로세스는 시작 때의 MCP 커넥터 집합을 유지한다.
- R-C 2회차: 앞선 9건 중 7건 고쳐짐. 🔴1 프로토타입 재진입(범위 밖 대화를 다시 읽어 오류 상태에 머묾), 🟡 재진입 스냅샷의 경과 시간, 줄이 사라질 때 끝남 알림 누락 → C 수정 2회차(`ctx_d731efa8301d`). 🟡 Codex의 동시 작업(webSearch 등)이 보이지 않아 `subagents`로 판정, 🟢 `waits` 정리 → A-4(`ctx_5e21bd28109b`).
- A-4: 통합 `d2222c387`·`a949ea45d`(Codex 메인 스레드의 모든 진행 항목으로 `wait` 독점을 판정, 끝난 `waits` 정리). C 수정 2회차: 통합 `4924e87a5`·`49f10477b`(재생 세대마다 재생 중 캔버스의 대화만 다시 읽음, 소리 없는 단계에서도 끝남 알림, 끝난 시간은 기록 시각으로). R-C 3회차 진행(`ctx_ef0ba73b1c84`).
- `origin/develop` merge(`8ebaa02d9`, #431·#432): 충돌 없음, typecheck 통과.
- R-B 1회차(Codex `gpt-6.2-astra` high): 🔴 7 · 🟡 5 · 🟢 2(사본 `evidence/review-B.md`). 자기 세션 점유로 재사용 send 거절, 큐가 나갈 때 남은 작업을 SIGTERM, 느린 사용량 읽기가 다음 턴의 입력을 닫음, 준비 중 send 때문에 보고 턴이 사라짐, 재사용 거절 뒤 입력·배경 줄을 복구하지 못함, 에이전트 메시지 턴에도 보고 턴 허용, 끝난 Codex 턴의 프레임으로 행이 생김 등. B 수정 1회차 진행(`ctx_61fd27ba7522`).
- **사용자 결정**: 작업이 도는 중의 send가 열린 프로세스에 들어갈 수 없으면(첨부, 모델·effort·권한 모드·Fast가 다름) 큐에 넣는다. 백그라운드 작업과 보고 턴이 끝난 뒤 새 프로세스로 나간다. 작업은 계속 돈다. 급하면 줄의 Stop으로 작업을 멈추면 큐가 바로 나간다. 컨덕터 판단(같은 규칙): MCP 커넥터 세대가 바뀐 경우와, 보고 턴 대기 상한(1초) 중의 send도 큐에 넣는다. 그래서 R-B 🟡4(다시 쓴 프로세스가 MCP 변경을 반영하지 않음)와 상한 대기 중 send의 한계가 없어진다.
- D(`/design-sync`)를 C 워커에 보냈다(`ctx_a06f5b5c1d97`). 다른 링크 2 컨덕터에 probe 시작을 알렸다.
- R-C 3회차: A-4와 C 수정 2회차의 넷은 고쳐졌다. 남은 🔴 1: 프로토타입 재진입 때 첫 읽기가 아직 `loading`·`retrying`이면 이번 세대의 읽기를 보내지 않고, 늦게 온 이전 세대 응답이 끝나기 전 스냅샷을 남긴다. C가 D를 하는 중이라 D가 끝나면 C 수정 3회차로 보낸다.
- D(`/design-sync`): 통합 `86d992e53`·`e2e0ad183`(문서만). 격리된 실제 앱에서 89행을 쟀다(캔버스 패널 280/347/400/619, Overview, 프로토타입 창). Overview 백그라운드 줄 아이콘 여백 하나를 편차로 남겼다(이미 출시된 Overview 규칙을 따름). 드래프트의 hover는 보드에서 닿을 수 없다. 코드 수정은 없었다. 독립 Claude 리뷰 2회, 🔴 0. 확인하지 못한 것: 실제 에이전트, Codex 행, Overview의 턴 중 모습, 포커스·reduced motion·다크 모드. 앞의 둘은 E에서 본다. C 수정 3회차(R-C 🔴1) 진행.
- C 수정 3회차: 통합 `458357995`·`604fc96e0`. 첫 읽기나 재시도가 나가 있는 동안 요청된 재진입 읽기를 그 응답 뒤에 한 번 보낸다. 컨덕터가 diff를 직접 봤다(작고, 실제 `PrototypeConversationRun`·`ConversationStore`로 회귀 테스트가 있음). R-C 4회차는 생략한다. C 완료.
- B 수정 1회차: 통합 `e312d3b1f`·`d2a572403`. R-B의 🔴 7·🟡 5를 고쳤다. 사용자 결정의 큐 규칙: 열린 프로세스에 넣을 수 없는 send는 `service.send`가 `deferred`로 거절하고 `ipc`가 큐 메시지로 바꿔 `{ scheduled: { itemId, at } }`로 답한다(renderer는 보통 queued 행으로 보임, 사용량 한도의 `scheduledAt`과는 별개). 프로세스가 끝나면 큐가 새 프로세스로 바로 나간다. B는 `prepare.ts`(자기 프로세스의 세션 점유 구분)와 `ipc.ts`도 고쳤다. 한계(PR 본문): 보고 턴 중 `doan handoff`/`doan send` 거절, 리듀서가 숨기는 최상위 작업(모르는 종류)은 보고 턴을 위해 프로세스를 붙잡지 않음. R-B 재확인 진행.
- E(`/runtime-test`, Opus medium) 시작(`ctx_97b7f8dbcb43`, `sp-E`). R-B 재확인과 병렬이다. 리뷰 수정이 나오면 그 수정이 닿는 장면만 다시 본다. 다른 링크 2 컨덕터에 알렸다.
- T8(승격 문서) 워커 시작(`ctx_32601648d9e8`, `sp-T8`, Opus high). 컨덕터가 결과를 검토하고, feature 디렉터리 삭제는 마지막에 컨덕터가 한다.
- 사용량 한도로 멈춤(2026-11-29): T8(`ctx_32601648d9e8`)과 E(`ctx_97b7f8dbcb43`)는 편집이나 실행 없이 실패로 끝났다(정리할 임시 파일 없음). E가 남긴 열린 점: 앱 안 로그인 없이 격리된 userData에 Claude/Codex 연결을 넣는 방법(`sp-E/.scratch/handoff-E.md`).
- R-B 2회차: 🔴 8(앞선 3건 일부 남음 + 새 5건) · 🟡 2 · 🟢 2(사본 `evidence/review-B-2.md`). 새 프로세스 대기, 메시지 순서, 배경 줄 Stop, 보고 턴 수락, 권한 모드 보존. 보통 큐 응답은 캔버스와 Overview에서 사용량 한도 표시 없이 그려진다.
- 남은 일: B 수정 2회차(R-B 2회차) → R-B 재확인 → E `/runtime-test` → T8 승격 → `/verify` → 승격 검토와 feature 디렉터리 삭제 → push와 PR.
- 한도가 풀린 뒤 T8과 E는 사용자 지시로 이어서 끝났다. 컨덕터가 띄운 T8 재시도(`ctx_1f4acb26ccce`)는 중복이라 바꾼 것 없이 멈췄다.
- 사용자 결정(실기 로그인): 보관 프로필 재사용을 골랐지만, E가 격리된 userData에 연결(metadata.json과 임시 keychain의 refresh token 없는 자격 사본)을 직접 넣는 방법을 찾아 실제 사용자 상태 없이 돌렸다. 보관 프로필은 쓰지 않았다.
- B 수정 2회차: 통합 `0ffeb84c4`·`d8f98c420`. 컨덕터 판단: 새 프로세스가 필요한 큐 행의 Send now는 백그라운드 작업을 멈추고(열린 행은 `stopped`, 보고 턴 없음) 새 프로세스로 보낸다. 한계(PR 본문): 재사용 send의 첫 기록 실패 때 원래 완료 턴의 줄을 잃음, 보고 턴이 크래시하면 큐가 초안으로 돌아감, Restart to Update가 한 대화를 2로 셈, 보고 턴 안의 `doan handoff`/`doan send` 거절. R-B 3회차 진행(`ctx_02d86f1b3c85`, 🔴는 일반 사용의 퇴행이나 메시지·모드·기록 손실만).
- T8: 통합 `1ec27e659`(PRODUCT)·`1f138f64e`(ARCHITECTURE)·`3ff456def`(BACKLOG). 컨덕터 검토는 B 마무리 뒤.
- `origin/develop` merge 2회차(`db8fb8f00`, #434).
- E(`/runtime-test`, B 수정 2회차 전 HEAD `b36179c65`): 장면 1–8 통과(병렬 진행, 실패, 백그라운드 줄과 보고 턴, 같은 설정 send, 바뀐 effort send의 큐, 줄의 Stop, 재시작, 대기 문구, Codex, Overview). 확인하지 못한 것: composer로 보낸 큐 행 모습, 프로토타입 창. 결함과 판단:
  1. 재시작 뒤 Claude 명령 행과 Doan이 멈춘 행의 시간이 없음 → 완료 조건 4와 어긋나 B-3로 고친다(main이 잰 시간을 기록, Codex는 spec대로 기록 안 함).
  2. 대기 문구가 작업 집합보다 약 0.5초 늦음 → 300 ms 안정 규칙의 결과, 받아들임.
  3. 다른 보고 턴 중에 끝난 작업이 연 보고 턴에 표식이 없음 → 한계(PR 본문).
  4. Codex 끝난 행이 끝난 순서로 놓임(Agent 단계에 짝이 없는 기록) → 한계(PR 본문).
  5. 큐가 기다리는 동안 대화가 working으로 보임 → 큐가 있는 대화의 기존 규칙, 받아들임.
  - E가 띄운 임시 keychain의 대화상자 하나가 화면에 남았다(사용자가 Cancel을 눌러야 함).
- B-3: 통합 `301d718c0`·`47370a66a`. Claude `task.done`의 시간은 제공자 값, 없으면 main이 잰 시작→끝 시간. Codex는 기록하지 않는다.
- 컨덕터 문서 보완: `ab9194a32`(PRODUCT: 큐 순서, Send now, 기록 시간), `c9a84f7c0`(ARCHITECTURE: 보고 턴 우선, 새 프로세스 행, 숨은 작업도 수명에 포함, 기록 시간), `a57f11209`(BACKLOG: 표식 없는 보고 턴, Codex 행 순서, 기록 실패·크래시 한계; 숨은 작업 항목은 고쳐져 뺐다).
- E-2(영향받은 장면 3·4·5·6과 프로토타입 창 다시 확인) 진행.
- R-B 3회차: 🔴 4(queue_limit로 거절된 send가 앞 행의 권한 모드를 바꿈, Queue로 넣은 첨부 행의 Send now가 보고 턴에 steer, 첫 행을 지우면 뒤 행이 멈춤, 보류된 에이전트 행 순서 역전). B 수정 3회차 진행. 한계로 둔 것: prepare가 겹치는 경합 2건(다른 창의 send가 열어 둘 프로세스에 endAfterTurn을 부름, 오래된 보류 행이 있을 때 첫 send의 순서), 에이전트가 띄운 작업의 보고 턴 프레임을 버림, 새 프로세스를 기다리는 표시는 메모리에만 있음(재시작하면 큐는 기존 규칙대로 초안).
- B 수정 3회차: 통합 `68e4658f4`·`e95978c43`·`7442448c1`·`47d5ada34`. R-B 3회차 🔴 4를 고쳤고, B가 덧붙여 `queueAfterEnd`가 열린 프로세스를 끝내던 경로(백그라운드 작업을 SIGTERM)도 고쳤다. R-B 4회차(이 커밋들만) 진행. 통합 HEAD에서 `/verify` 진행.
- `/verify`(HEAD `96f8a1d56`): PASS — verify-tests, runtime-support, buddy-golden, docked-buddy-golden, viewer-inspect, go-test, go-vet, typecheck, lint, app-test, build. `--eval`은 eval runner를 바꾸지 않아 쓰지 않았다.
- R-B 4회차: 3회차 🔴 4와 첫 prepare 경합은 해소. 새 🔴 1: 보고 대기 상한 중에 들어온 행의 처리가 경로마다 다름. 컨덕터 판단: 상한만으로는 새 프로세스가 필요하지 않다. 프로세스에 맞는 행은 표시 없이 큐에서 기다리고, 보고 턴이 열리면 그 턴 중의 send와 같다(뒤에 나감, Send now는 steer). 맞지 않는 행만 새 프로세스 표시를 단다. PRODUCT·ARCHITECTURE를 그에 맞게 고쳤다. B-4 진행.
- E-2(B 수정 2회차·B-3 뒤 HEAD): 장면 3·4·5·6과 프로토타입 창 통과(보고 턴 표식, composer로 보낸 바뀐 effort 행이 큐 행으로 보이고 보고 턴 뒤 새 프로세스로 나감, 줄의 Stop 뒤 Stopped·보고 턴 없음, 재시작 뒤 시간 유지, 프로토타입 창이 패널과 같음). 결함 하나: 백그라운드 작업만 도는 동안 새 프로세스 행에 Send now가 없다(Send now는 도는 턴이 있을 때만 보이는 기존 규칙). 그때는 줄의 Stop이 같은 일을 하므로 코드를 바꾸지 않고 PRODUCT 문장을 동작에 맞췄다(Send now로 작업을 멈추는 것은 보고 턴 중일 때).
