# canvas-sort — orch

- 출처: [spec](./spec.md) · [design](./design.md) · [tasks](./tasks.md). 체인: [chain-261129-2](../chain-261129-2/chain.md) 링크 2.
- 시작 hash: `81d21dc72` (origin/develop, 링크 1 머지 뒤). 통합 브랜치: `feat/canvas-sort`(lead가 만들었다).
- 컨덕터: Claude Code(Opus 5.5).

## 결정 기록

- 사용자에게 물을 결정은 없다. feature 문서에 남은 사용자 결정이 없고(chain '시작 점검'), 아래는 컨덕터 판단이다.
- 컨덕터 판단 — 배치를 넷으로 나눈다(순수 함수 / 소켓·CLI·main·가이드 / 사이드바 UI / eval). 근거: 앞 둘은 파일이 겹치지 않아 병렬로 돌고, 사이드바 UI는 두 배치의 함수와 IPC를 쓰며 `App.tsx`를 순수 함수 배치와 함께 고치므로 뒤에 돈다. T5(승격)는 컨덕터가 통합 뒤 문서 커밋으로 한다(`/orchestrate` §5).
- 컨덕터 판단 — 구현은 Claude 워커, 리뷰는 Codex 워커가 맡는다. 근거: 링크 3이 Codex를 포함한 `/agent-eval` 전체 회차를 돌아야 하는데 Codex 주간 사용량이 이미 67%다. 구현을 Claude에 두면 Codex 사용을 리뷰와 이 링크의 eval로 줄이고, 리뷰는 다른 계열의 독립 판단이 된다(링크 1과 같은 방식).
- 컨덕터 판단 — main ↔ renderer 정렬 요청의 IPC 채널과 preload 노출은 SB가 정하고, renderer 쪽 처리는 SC가 그 채널 위에 만든다(tasks T2b·T3의 나눔).
- 컨덕터 판단 — 워커는 PRODUCT, ARCHITECTURE, BACKLOG, POSTMORTEM, README를 고치지 않고, 승격할 내용과 postmortem 후보를 handoff에 적는다. 근거: 배치마다 공유 문서를 고치면 cherry-pick 충돌이 나고, T5가 한 번에 승격한다.
- 컨덕터 판단 — Codex 모델은 models_cache의 최신 `gpt-6.2-astra`를 쓴다(스킬 예시의 `gpt-6-astra`보다 새 버전).

## 모델 계열 넘기

- 허락: chain 파일 '상시 권한'(세 링크 모두, effort 상한 `high`).
- 링크 시작 때 Codex 주간 사용량: 67% 사용(window 10080, 리셋 2026-12-05 18:55 KST).
- 실제로 쓴 범위: (진행하며 적는다)

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| SA 순수 함수 | T2 | `app/src/renderer/canvasOrder.ts`·`sidebarGroups.ts`·`shellNavigation.ts`, `app/src/restore/uiState.ts`, `App.tsx`의 `mergeShellProjects`·`ShellTouched`·`selectedRoot` 갱신 두 곳, 그 테스트 | 없음 | Claude Opus medium — 표로 고정되는 순수 함수지만 `ShellProject` 다섯 곳 옮기기가 두 번 재발한 자리 | `npm --prefix app test`, typecheck, lint | 통합 끝(248c1fadf..e5e9666dd), 리뷰 3회 🔴0 |
| SB 소켓·CLI·main | T2b | `schema/app-socket.v9.schema.json`, `schema/fixtures/app-socket-v9/`, `schema/` embed, `cli/internal/cli/`(sort 명령, `run.go`, `envelope.go`, `skill.md`, `skill_test.go`), `app/src/main/`(`runtime.ts`와 정렬 요청 모듈), preload와 IPC 타입, `app/src/formats/`의 v9 검증, 그 테스트 | 없음 | Claude Opus high — Go·스키마·TS 세 곳의 일치, 자격 증명과 판단 순서(신뢰 경계), 가이드 예산 줄이기 | `go test ./...`, `go vet ./...`, `npm --prefix app test`, typecheck, lint | 통합 끝(ff5c60680..cc7f3c916, d3b2a69b8..df6fe4137), 리뷰 2회 🔴0 |
| SC 사이드바 UI | T3, T4 | `ShellSidebar.tsx`, `App.tsx`, `styles.css`, 공통 컨텍스트 메뉴 부품(새 파일), renderer 정렬 요청 처리, 그 테스트, `docs/design/shell.md` | SA, SB 통합 | Claude Opus high — 포커스·키보드·잠금·포인터 메뉴, 다음 링크가 쓰는 공통 부품, design-sync와 실기 확인 | `npm --prefix app test`, typecheck, lint, verify, `/design-sync`, `/runtime-test` | 구현 끝(21fa6d868..82e3d8985), 리뷰 중, 네이티브 우클릭 확인 중 |
| SD eval | T5b | `eval/`(가짜 앱 v9, 새 시나리오, `codex-rule.ts`), `docs/usability-eval/`, `docs/USABILITY-EVAL.md` | SB 통합 | Claude Opus medium — 가짜 앱 v9와 판정 설계, 구현량은 적다 | `node eval/run.ts --self-test --scenarios <새 id>`, `node --test 'eval/**/*.test.ts'`, verify `--eval`, `/agent-eval` | 통합 끝(a0df46cba..f44a477ff), 리뷰 🔴0, 회차 끝 |
| 리뷰 SA·SB·SC·SD | — | 보고만 | 각 배치 | Codex `gpt-6.2-astra` — SB는 high(신뢰 경계), 나머지 medium | `/code-review` | 대기 |
| T5 승격 | T5 | PRODUCT, ARCHITECTURE, BACKLOG, README, `docs/features/canvas-sort/` | 모든 배치 통합 | 컨덕터 | 문서 대상 검사 | 대기 |

### tasks 항목 → 배치

- T1(드래프트): 끝났다(930ba404d).
- T2 → SA. T2b → SB. T3, T4 → SC. T5b → SD. T5 → 컨덕터.

## 파일 겹침과 순서

- SA와 SB는 파일이 겹치지 않아 병렬로 돈다.
- SC는 SA·SB 통합 뒤 `feat/canvas-sort`에서 시작한다(`App.tsx`를 SA와 함께 고치고, SB의 IPC 채널을 쓴다).
- SD는 SB 통합 뒤 시작하고 SC와 병렬로 돈다(`eval/`만 고친다). `/agent-eval`은 패키지 CLI만 쓰므로 SC를 기다리지 않는다.

## 진행 기록

- Run `run_c955614f4180`. SA `ctx_9bd5012f41c7`(worktree `canvas-sort-sa`, 브랜치 `SinhyeokKang/canvas-sort-sa`, Opus medium), SB `ctx_06cbe816e336`(`canvas-sort-sb`, Opus high). 둘 다 `16ec6b17b`에서 시작했고 Opus 5.5로 떴다.
- Claude 로그인이 만료돼 SA·SB가 작업 중에 멈췄다(dispatch는 failed로 닫힘). 사용자가 다시 로그인했고 두 세션이 같은 대화(`5b8ed734`, `c773db64`)로 다시 열렸다. 같은 터미널에 이어서 하라는 대체 Task를 보냈다: SA `ctx_cf12da56abe9`(term_ffb34881, 그때 테스트 커밋 d4c619852와 `canvasOrder.ts` 작업 중), SB `ctx_ec04dc4d7890`(term_7f2d1700, v9 스키마·fixtures 미커밋). lead의 터미널은 이제 term_f7a98759다.
- 컨덕터 실수: 실패한 옛 dispatch(`ctx_9bd5012f41c7`, `ctx_06cbe816e336`)에 `worker-release`를 돌렸더니 `release_unknown`으로 끝나면서 같은 worktree에서 이어 돌던 두 세션까지 닫혔다(대체 Task도 lost). 작업 파일은 디스크에 미커밋으로 남았다. 각 worktree에 터미널을 만들어 같은 대화를 `claude --resume`(Orca의 원래 실행 인자와 같은 model·effort)으로 다시 열고, 대체 Task를 다시 붙였다: SA `ctx_c4cfdce69b42`(term_bf992b25), SB `ctx_b3f11ce6d7e0`(term_2959436d). 두 세션 모두 끊길 때 돌던 테스트 실행을 다시 하도록 알렸다. 앞으로 실패한 dispatch는 그 worktree에 다른 세션이 도는 동안 release하지 않고, 배치가 끝난 뒤 정리한다.
- 끊김의 영향 점검(리뷰 브리프에 넣는다): 두 배치 모두 끊긴 시점의 작업(SA의 red 테스트 기대값 수정, SB의 fixture 일괄 생성과 기존 테스트 파일 수정)이 온전한지 리뷰에서 확인한다. SB가 `agentSetup/plan.test.ts`를 고쳤으므로 `doan sort`가 허용 규칙에 들어가지 않았는지도 본다. SA 세션 상태줄이 `Opus(H)`로 보인다(원래 medium으로 띄움); 결과에는 영향이 없어 그대로 둔다.
- lead 알림: PR #446이 develop에 머지됐다(ee7bbaff4). 이 링크는 그 파일(`canvasScript.ts`, `app/runtime/windows.ts`)을 고치지 않으므로, 마지막 verify 전에 `origin/develop`만 받는다.
- SA 끝(worker_done). 3커밋, `npm --prefix app test` 564 파일/18,037 테스트 통과(부하 중 한 번 DOM 9개가 흔들렸다가 따로·재실행 통과), typecheck·lint 통과. 계획과 다른 점: red 테스트 기대값 둘을 design.md에 맞게 고침, `App.tsx`의 정리 effect도 고침. SC에 넘길 것: 메뉴 저장 경로에서 `shellTouched.current.sort` 채우기, `sidebarGroups`에 `sort` 넘기기. 리뷰 SA를 Codex `gpt-6.2-astra` medium으로 띄웠다(`ctx_f207e2b63b2a`, SA worktree에서 보고만). 이때 Codex 주간 67%.
- 리뷰 SA 1차: 🔴1(프로젝트가 나뉜 뒤 정리 effect가 다른 프로젝트의 빈 worktree 목록을 읽어 아직 유효한 정렬 저장값을 지움, `App.tsx`의 `groupRoots` 선택) 🟡1(대소문자 무시 테스트가 구현과 무관하게 고정되지 않음) ⚪1(필드 주석이 설계보다 강한 불변식을 말함). 사용자 결정 없음. 수정 1차를 SA에 보냈다(`ctx_ead8b2a713f1`). 같은 선택이 링크 1의 열린 폴더 정리에도 쓰이면 함께 고치라고 했다.
- SA 수정 1차 끝(a65b2732d, dedd492ea, 9e33d5a25). 정리 effect가 `groupRoots` 대신 카드 키로 그 프로젝트의 worktree를 찾는다. 나뉜 프로젝트 테스트가 열린 폴더 정리에서도 red였으므로 링크 1의 열린 폴더 정리 결함도 함께 고쳤다(postmortem 후보). 테스트 564 파일/18,039, typecheck·lint 통과. 리뷰 SA에 재확인을 보냈다(`ctx_dac7add92b32`).
- 리뷰 SA 재확인: 1차 3건 해결, 나뉜 프로젝트에서 열린 폴더도 지켜짐을 확인. 새 🔴1: 수정 1차 뒤 정리 effect가 카드 키 아래 행만 믿으므로, 시작할 때 이전 프로젝트의 등록된 worktree B가 첫 목록 읽기에 실패하면(`lastCommon` 없음, 카드 키가 경로) A만 보고 `sort`·`folders`를 지운다(예전 조회는 지켰다). ⚪1(테스트 주석). 수정 2차를 보냈다(`ctx_84764f6241b4`).
- 컨덕터 판단 — SA 리뷰는 수정 2차로 끝낸다. 근거: 이 🔴은 수정 1차가 새로 만든 퇴행이라 고치지만, 그 밖의 드문 겹침은 한계로 handoff에 적게 했다(메모리 'Edge cases as limits').
- SA 수정 2차 끝(d42801d35, 9e03cf41b). 이전 저장 root와 목록의 `git.worktrees`에서 아는 멤버 중 하나라도 목록 읽기가 성공하지 않았으면 정리를 건너뛴다. 시작 시 실패 테스트가 `sort`·`folders` 모두 red였다가 green. 테스트 564 파일/18,040, typecheck·lint 통과. 한계로 둔 것(handoff): 두 출처 모두 모르는 실패 멤버는 정리를 막지 못함, 사라진 폴더는 모든 멤버가 읽힐 때까지 남음. 리뷰 SA에 마지막 재확인을 보냈다(`ctx_522e3d37d0f9`, 퇴행만 본다).
- 리뷰 SA 마지막 재확인: 🔴0 🟡0 ⚪0. SA 8커밋을 `feat/canvas-sort`에 cherry-pick했다(248c1fadf..e5e9666dd).
- SB 끝(worker_done). 3커밋, verify 통과(TS 565 파일/18,396, Go ok). 가이드 21,830 → 21,825 B: `doan sort` 한 줄을 더하고, 계약 테스트에 묶인 두 문장(규칙 E 링크, 규칙 11)을 고쳐 쓰며 테스트 문자열도 바꿨다. IPC `doan-sort:request`/`doan-sort:answer`(형태는 `app/src/main/sortRequests.ts`). 계획과 다른 점: 판단 일부를 `sortRequests.ts`로 나눔(순서는 같다), `.html`로 끝나는 폴더는 CLI로 정렬할 수 없음(한계), 'v 9를 모르는 버전'으로 쓰던 테스트 다섯 개를 v 10으로 바꿈. 리뷰 SB를 Codex `gpt-6.2-astra` high로 띄웠다(`ctx_f713dfc8d1d4`).
- 컨덕터 판단 — SB를 리뷰가 끝나기 전에 통합했다(ff5c60680..cc7f3c916). 근거: SC·SD가 SB의 IPC와 v9를 쓰는데 SB 리뷰(Codex high)를 기다리면 가장 긴 배치인 SC가 그만큼 늦는다. 리뷰 수정은 SB가 뒤 커밋으로 내고 통합 브랜치에 더 얹으며, 계약(IPC 형태)이 바뀌면 SC에 알린다. PR은 lead 리뷰를 거치므로 리뷰 안 된 코드가 develop에 바로 가지 않는다.
- `origin/develop`(#446 포함)을 `feat/canvas-sort`에 merge했다(cfb9c634d). SC의 실기 확인이 `showMain`을 쓰기 때문이다.
- SC `ctx_6df16d3c29dc`(worktree `canvas-sort-sc`, Opus high), SD `ctx_75167fd96ce7`(`canvas-sort-sd`, Opus medium)를 cfb9c634d에서 띄웠다. SD의 실제 `/agent-eval` 회차는 SB 리뷰 수정이 들어온 뒤 후속 Task로 보낸다(가이드가 바뀔 수 있다).
- 리뷰 SB 1차: 🔴0 🟡5(만료 뒤 답을 타이머가 남아 있으면 받음, CLI 경로 정리가 거부할 표기를 지나보냄, `.html`로 끝나는 폴더를 CLI로 정렬 못 함, 규칙 E 테스트가 '링크를 요청할 때'를 고정하지 않음, `doan sort` 줄이 `doan open`의 실패를 끌어옴) ⚪2. 결정 1건.
- 컨덕터 판단(리뷰 SB 결정) — `.html`로 끝나는 폴더는 CLI로 정렬할 수 없는 한계로 두고 ARCHITECTURE에 적는다. 근거: 그런 이름의 폴더는 드물고, 사이드바 메뉴로는 정렬할 수 있으며, tasks T2b가 캔버스 파일 경로를 공유 스키마에서 거부하라고 정했다. 나머지 🟡4·⚪2를 SB 수정 1차로 보냈다(`ctx_6631faa49e35`).
- SB 수정 1차 끝(9c478bd05, 960a27131). verify 통과(TS 565 파일/18,397). 가이드 21,824 B. `folder_not_found`(exit 2)는 `doan sort` 줄에 넣으면 예산을 19 B 넘어 `nextSteps`에 맡겼다. 리뷰 SB에 재확인을 보냈다(`ctx_0dcc66fdffa4`).
- 리뷰 SB 재확인: 1차 6건 해결. 새 🟡1: `doan sort` 줄에서 '순서를 빼면 읽는다'가 테스트에 묶이지 않았고 `folder_not_found`가 줄과 테스트에서 빠졌다(리뷰어가 예산 안 문구 제시, 21,821 B). 수정 2차(마지막)를 보냈다(`ctx_113a035d975f`).
- SB 수정 2차 끝(873d31365). 리뷰어 문구를 그대로 쓰고 문장마다 테스트에 묶었다(지우면 실패함을 손으로 확인). 가이드 21,821 B(번들 안내 포함 21,987 B). 리뷰어가 낸 문구라 재확인은 생략했다. SB 수정 커밋 셋을 통합했다(d3b2a69b8..df6fe4137). `go test ./cli/...` 통과.
- SD 끝(worker_done). 가짜 앱 v9(스키마→token→root→폴더 순서, 앱과 같은 상속), `ctx.sort()`, 새 시나리오 S1(요청 시 `doan sort .doan/ds name --json`)·S2(정렬 이야기 없는 편집에서 실행 안 함), `EVAL_ALSO_ALLOWED`에만 `sort`. self-test S1,S2 PASS, eval 단위 603 통과, typecheck·lint·verify `--eval` 통과. 회차 후보: S1, S2, W3b, W4, H5, W6b, W12, R2, O1(가이드에서 바뀐 문장마다 그 문장이 기대 결과를 정하는 시나리오).
- Codex 주간 사용량 75%(링크 시작 67%). 컨덕터 판단 — 리뷰 SD는 Claude Opus medium으로 띄웠다(`ctx_23800a1df65a`). 근거: 남은 Codex를 이 링크의 `/agent-eval`과 링크 3의 전체 회차에 남긴다. eval 러너는 신뢰 경계가 아니라 같은 계열 리뷰로 충분하다.
- 리뷰 SD: 🔴0 🟡1(가짜 앱의 폴더 표시 판정이 `doan ls` 대신 `readdir`로 다시 구현됨, postmortem 2026-10의 v4와 같은 패턴) ⚪3. 리뷰어의 범위 밖 가이드 지적은 SB 수정 1·2차로 이미 고쳐졌다.
- 컨덕터 판단 — `/agent-eval` 시나리오는 S1, S2, W3b, W4, H5, O1로 한다. 근거: 가이드에서 뜻이 바뀐 문장(`doan sort` 줄, 규칙 E, sort와 open 실패의 관계, 규칙 7과 config 줄, 온보딩 1·5·8단계)이 기대 결과를 정하는 시나리오다. 문구만 줄인 규칙 9–12·A와 `doan active` 머리는 링크 3의 전체 회차가 돌므로, SD 제안의 W6b·W12·R2·W1은 빼서 Codex를 아낀다.
- SD에 수정 1차와 실제 회차를 한 Task로 보냈다(`ctx_dd65a0bbfb4a`): 수정 → `feat/canvas-sort` merge(SB 최종 가이드) → package → `/agent-eval`.
- lead 알림(사용자 결정, 2026-11-30): 링크 3은 전체 회차 대신 넓은 부분 회차를 돈다(자기 시나리오 + 이 체인에서 바뀌거나 줄인 가이드·CLI 문장이 결과를 정할 수 있는 기존 시나리오). 이 링크의 범위는 그대로다. PR 본문에 링크 3에 남긴 시나리오(W6b, W12, R2, W1)와 줄인 가이드 문장 목록을 적는다.
- SD 수정 1차와 회차 끝(4a5fe57c9, e2ee321fc, merge e2c225f88, f10c05bfd). 회차 `canvas-sort-261130`(S1, S2, W3b, W4, H5, O1 × claude, codex): 자동 체크는 12회 모두 통과. codex 6개 모두 pass. claude S1·W4는 판정자만 partial(답이 한 줄이 아니라 여러 문단, 알려진 U-025), claude S2는 판정자만 fail — 에이전트가 가이드 규칙 B대로 '코드에 아직 없는 문구' 표시를 더했는데 S2 rubric이 이를 막았다(시나리오 결함). runner exit 1은 알려진 `keychain:provider-items` real-state 차이뿐. Codex 주간 75% → 77%.
- 컨덕터 판단 — S2 rubric을 그 자리에서 고치고(규칙 B 표시는 허용) claude S2만 다시 돌린다. S1·W4의 길이 partial은 U-025로 두고 고치지 않는다. SD에 보냈다(`ctx_91802ad2e93d`).
- SD S2 rubric을 고쳤다(0fe8a3865: 규칙 B 표시 허용, 다른 디자인 변경은 여전히 실패, 에이전트의 자체 Git 커밋은 채점하지 않음). claude S2 재실행(`canvas-sort-261130-s2-claude`) pass, real-state 변화 없음(de98c8a66). SD 8커밋을 통합했다(a0df46cba..f44a477ff, merge 커밋 제외).
- SC 끝(worker_done). 8커밋, verify 통과(568 파일/18,461), 대기 DOM 테스트 20/20 두 번, 같은 계열 리뷰 🟡2 고침. 공통 메뉴 `app/src/renderer/contextMenu.tsx`. design-sync는 체크 아이콘 크기 하나를 고쳤고(16→12), 쉬는 상태 측정값은 전과 같다. 실기 R1–R7은 통과. 막힌 것: 네이티브 우클릭·Ctrl-클릭 — `orca computer`가 `--restore-window`(사용자 화면 사용)를 요구했다. SC의 질문이 컨덕터가 사용자에게 묻는 동안 닫혀 SC가 미검증으로 끝냈다.
- 사용자 결정(2026-11-30): 네이티브 클릭 확인은 워커가 `--restore-window`로 진행한다. SC에 후속 Task로 보냈다(`ctx_0790942d4020`).
- 리뷰 SC를 Codex `gpt-6.2-astra` medium으로 띄웠다(`ctx_b7b79b7b5385`). 잠금 중 프로젝트 행 우클릭이 열리는 것(spec 8 '메뉴 버튼처럼 열리지 않는다'와 맞는지)을 확인 항목에 넣었다. `app/src/main/index.ts:681`의 낡은 주석은 SC 수정 차례에 넘긴다.
- SC 네이티브 확인 통과: 격리된 앱에서 `orca computer --restore-window`로 프로젝트·캔버스·그룹 머리·폴더 행에 실제 우클릭과 Ctrl-클릭 8건 모두 통과(그 행의 메뉴가 포인터 자리에, Esc 뒤 그 행의 메뉴 버튼에 포커스, 캔버스 행 안 열림). 단계마다 앞 창을 확인했고 real-state 변화 없음.
- 리뷰 SC 1차: 🔴1(CLI 응답과 저장이 다른 시점의 정렬을 읽어, 렌더 사이 없이 연속 요청하면 `own`·`order`가 틀림) 🟡4(공통 메뉴가 사이드바 포커스 클래스를 붙임, 잠금이 연 메뉴를 호출자 상태에서 닫지 않음, 버튼 없이 연 메뉴에 이름이 없음, 잠금 중 프로젝트 행 우클릭) ⚪2.
- 컨덕터 판단(리뷰 SC 🟡1) — 잠금 중 프로젝트 행 우클릭이 열리는 것은 그대로 둔다. 근거: spec 8은 우클릭이 '그 행의 메뉴 버튼이 여는 것과 같은 메뉴'라고 정했고, 프로젝트 메뉴 버튼은 잠금 중에도 쓸 수 있다(PRODUCT §5 item 1이 Show in Finder와 Remove from Doan을 허용). '메뉴 버튼처럼 열리지 않는다'를 버튼과 같게 동작하라는 뜻으로 읽었다. 정해진 규칙을 바꾸지 않으므로 사용자에게 묻지 않는다. 나머지는 SC 수정 1차로 보냈다(`ctx_b73be66cc7b7`, `app/src/main/index.ts` 주석 한 줄 포함).
- SC 수정 1차 끝(5aa17a7c9, d2ef1e6cd, 4ed7f484e, a66872b30). `doan sort` 답을 저장과 같은 `setShellProjects` 갱신 안에서 계산한다. 공통 메뉴는 불투명 표면 클래스(`context-menu`)만 붙이고 사이드바가 `shell-side-menu`를 더한다. 잠금이 연 메뉴를 닫으면 `setOpen(false)`를 부른다. 버튼 없는 메뉴는 호출자가 label을 준다. verify 통과(568 파일/18,465), 대기 DOM 테스트 20/20. 리뷰 SC에 재확인을 보냈다(`ctx_d93e4cd93f66`).
- 리뷰 SC 재확인: 1차 🟡2–4·⚪1–2 해결. 새 🔴2 — 수정 1차가 `setShellProjects` updater 안에서 답을 보내서, (1) 우선순위가 다른 부모·자식 갱신이 다시 계산되면 이미 보낸 답의 `own`이 틀리고, (2) 만료를 받을 때만 봐서 늦어진 updater가 main이 포기한 쓰기를 적용한다(실제 React로 재현).
- 컨덕터 판단 — SC 수정 2차(마지막)를 보냈다(`ctx_619eb241b5fb`): updater에서 부수 효과를 빼고, 최신 정렬을 담은 ref 하나에서 받는 순간 동시에 계산·만료 판단·답을 한다. 그보다 드문 겹침은 한계로 적게 했다.
- SC 수정 2차 끝(b75dff9d6, 452eb1b4d, fde76c20f). 모든 `shellProjects` 쓰기가 `updateShellProjects`(최신 값을 담은 ref에 먼저 적용하고 React에 결과를 넘김)를 거치고, `doan sort`는 한 순간에 만료 판단·결정·쓰기·답을 한다. 실제 React(createRoot+StrictMode) 회귀 테스트 red→green, 앱 동시 요청 3회 일치, verify 통과(569 파일/18,467). 한계: 마지막 렌더 뒤 목록에 추가된 root는 답이 없어 main이 busy로 끝냄. 리뷰 SC에 마지막 재확인을 보냈다(`ctx_a508f394f2d1`).
