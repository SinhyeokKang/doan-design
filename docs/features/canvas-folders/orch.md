# canvas-folders — orch

- 출처: [spec](./spec.md) · [design](./design.md) · [tasks](./tasks.md). 체인: [chain-261129-2](../chain-261129-2/chain.md) 링크 1.
- 시작 hash: `76e1441a5` (origin/develop). 통합 브랜치: `feat/canvas-folders`(lead가 만들었다).
- 컨덕터: Claude Code(Opus 5.5).

## 결정 기록

- 사용자에게 물을 결정은 없다. feature 문서에 남은 사용자 결정이 없고(chain '시작 점검'), 아래는 컨덕터 판단이다.
- 컨덕터 판단 — 배치를 셋으로 나눈다(경로·CLI·main / 사이드바 / 가이드·eval). 근거: 파일 소유가 겹치지 않는다. T7(승격)은 컨덕터가 통합 뒤 문서 커밋으로 한다(`/orchestrate` §5).
- 컨덕터 판단 — 워커는 PRODUCT, ARCHITECTURE, BACKLOG, POSTMORTEM을 고치지 않고, 승격할 내용과 postmortem 후보를 handoff에 적는다. 근거: 세 배치가 같은 공유 문서를 고치면 cherry-pick 충돌이 나고, T7이 한 번에 승격한다.
- 컨덕터 판단 — Codex 모델은 models_cache의 최신 `gpt-6.2-astra`를 쓴다(스킬 예시의 `gpt-6-astra`보다 새 버전).
- 컨덕터 판단 — FB의 실기 항목 중 FA가 필요한 것(`doan work start`/`doan open`을 하위 폴더 캔버스에)과 FC의 `/agent-eval`은 FA 통합 뒤 deferred 항목으로 보낸다(§0.4).

## 모델 계열 넘기

- 허락: chain 파일 '상시 권한'(세 링크 모두, effort 상한 `high`).
- 링크 시작 때 Codex 주간 사용량: 57% 사용(window 10080, 리셋 2026-12-05). 리뷰 워커에 Codex를 쓴다.
- 실제로 쓴 범위: 리뷰 FA — Codex `gpt-6.2-astra` high. 리뷰 FC — Codex `gpt-6.2-astra` medium. 리뷰 FB — Codex `gpt-6.2-astra` medium.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| FA 경로·CLI·main | T2, T3 | `cli/internal/cli/*_rules.go`와 테스트(가이드 `skill.md`·`skill_test.go` 제외), `cli/internal/repo/`, `schema/app-socket.v3/v4/v5/v6/v8` 스키마와 `schema/fixtures/app-socket-v*`, `app/src/main/deepLinks.ts`·`runtime.ts`·`workState.ts`와 테스트, `app/src/formats/canvasPath.ts` | 없음 | Claude Opus high — 신뢰 경계(경로 규칙)와 Go·스키마·TS 세 곳의 일치, 예전 앱 호환 | `go test ./...`, `go vet ./...`, `npm --prefix app test`, typecheck, lint, verify | 통합 끝(6aaa0bdb7..10bc73781) |
| FB 사이드바 | T4, T5 | `app/src/renderer/sidebarGroups.ts`·`canvasOrder.ts`·`ShellSidebar.tsx`·`App.tsx`·`styles.css`와 테스트, `app/src/restore/uiState.ts`와 테스트, `docs/design/shell.md` | 실기 일부만 FA(deferred) | Claude Opus high — 트리·키보드·포커스·슬롯·ui-state 정리, design-sync와 실기 확인 | `npm --prefix app test`, typecheck, lint, verify, `/design-sync`, `/runtime-test` | 통합(e5c0ec828..719da8860), 리뷰 중, deferred 실기 진행 중 |
| FC 가이드·eval | T6 | `cli/internal/cli/skill.md`·`skill_test.go`, `eval/`(새 시나리오), `docs/usability-eval/`, `docs/USABILITY-EVAL.md` | `/agent-eval`만 FA(deferred) | Claude Opus medium — 예산 안에서 문장 줄이기와 시나리오 판정 설계, 구현량은 적다 | `go test ./...`, `node eval/run.ts --self-test --scenarios <새 id>`, `node --test 'eval/**/*.test.ts'`, verify `--eval` | 통합 끝(fbf7cb127..d9f8c541b, 6a7efde18..524aa3f7d). `/agent-eval` 18/18 통과 |
| 리뷰 FA | — | 보고만 | FA | Codex `gpt-6.2-astra` high — 신뢰 경계라 다른 계열의 독립 판단 | `/code-review` | 끝: 1차 🔴0 🟡4 ⚪1, 재확인 🟡1 남음(한계로 둠) |
| 리뷰 FB | — | 보고만 | FB | Codex `gpt-6.2-astra` medium — UI 상태와 접근성, 다른 계열의 독립 판단 | `/code-review` | 1차 끝: 🔴2 🟡4 ⚪1 |
| 리뷰 FC | — | 보고만 | FC | Codex `gpt-6.2-astra` medium — 가이드를 읽는 다른 계열 에이전트의 눈으로 문장과 온보딩 줄이기를 판단(계획의 Sonnet에서 바꿈) | `/code-review` | 끝: 1차 🔴0 🟡6 ⚪2, 재확인 🔴0 🟡3 ⚪2 → 수정 2차로 해소 |
| T7 승격 | T7 | PRODUCT, ARCHITECTURE, BACKLOG, `docs/features/canvas-folders/` | 모든 배치 통합 | 컨덕터 | 문서 대상 검사 | 대기 |

### tasks 항목 → 배치

- T1(드래프트): 끝났다(9b9657991).
- T2, T3 → FA. T4, T5 → FB. T6 → FC. T7 → 컨덕터.

## 파일 겹침과 순서

- FA·FB·FC는 파일이 겹치지 않아 병렬로 돈다. `app/src/formats/canvasPath.ts`는 FA만 고치고 FB는 쓰기만 한다. Go 가이드 파일(`skill.md`, `skill_test.go`)은 FC만 고친다.
- FA 통합 뒤: FB의 deferred 실기 항목, FC의 `/agent-eval`(패키지 CLI가 하위 폴더 `work`를 받아야 한다)을 새 Task로 보낸다. 각 워커는 그때 `feat/canvas-folders`를 자기 브랜치에 merge한다.

## 진행 기록

- Run `run_41c90b5e3653`. FA `ctx_89f097306beb`(worktree `canvas-folders-fa`, 브랜치 `SinhyeokKang/canvas-folders-fa`), FB `ctx_0c0b44c0acf9`(`canvas-folders-fb`), FC `ctx_35fab432ead8`(`canvas-folders-fc`). 셋 다 `8d0de743a`에서 시작했고 Opus 5.5로 떴다.
- 컨덕터 판단(FC 질문) — `eval/lib/work.ts` `CANVAS_PATH`(v3 pattern에 묶인 테스트)는 FC가 FA 통합 뒤 넓힌다. 하위 폴더 시나리오 (a)(c)의 self-test도 그때 돌린다. `skill_test.go`의 하위 폴더 거부 단언은 FC가 지운다. FA에는 그 두 테스트가 FA 브랜치에서 red인 것이 예상된 것임을 알렸다. 근거: 파일 소유를 지키고, 통합 HEAD에서 함께 green이 된다.
- FA 끝(worker_done). 예상된 red 두 개(`skill_test.go`, `eval/lib/work.test.ts`) 말고는 gate 통과(handoff). FA가 알려 준 나머지 한 단계 경로 규칙(eval `HANDOFF_CANVAS`, R10/R12/R13/W9 checks, `skill.md:59`)을 FC에 넘겼다. 리뷰 FA는 Codex `gpt-6.2-astra` high로 띄웠다.
- FC 끝(worker_done). 가이드 21,830 → 21,825 B(온보딩 1·7단계 중복 문장을 줄임). 새 시나리오 W17/W18/W19. verify `--eval`은 W17/W19 self-test(FA 필요)와 `keychain:provider-items` real-state 변화(다른 세션 추정, 미확인)로 실패했다. deferred 작업에서 다시 돌린다.
- 리뷰 FA 1차: 🔴0 🟡4(CLI가 경로를 정리한 뒤 검사, 숨김 파일 호환성 문안, handoff·send 오류가 `.doan/ds/`를 안내, 예전 앱 안내가 단정적) ⚪1(T7 문안의 테스트 보장 범위). 수정 1차를 FA에 보냈다(`ctx_21f4b19f9670`).
- 컨덕터 판단(리뷰 FA의 사용자 판단 항목) — 맨 위 숨김 파일(`.doan/canvases/.draft.html`)은 예전 패턴에서 받았지만 새 패턴에서 거부된다. `v`를 올리지 않고 명시적 예외로 ARCHITECTURE에 적는다. 근거: spec 완료 조건 2가 거부 규칙을 `doan ls` 목록 규칙(`.` 세그먼트 거부)과 같게 정했고, 목록에 없는 파일이라 앱에서 그 캔버스를 쓸 일이 없다.
- 리뷰 FC 1차: 🔴0 🟡6(경로 없는 `work done` 통과, W18 선택이 정답 옆, 표시 이름 고정, 토큰 링크 미확인, 규칙 1 문구 모호, 기존 시나리오 선택이 좁음) ⚪2. 온보딩 1·7단계 줄이기는 규칙 손실 없음으로 판정됐다. 수정 1차를 FC에 보냈다.
- 컨덕터 판단(리뷰 FC 🟡6) — `/agent-eval` 기존 시나리오는 FC 선택(W1, D10g, D13, W3b, W4, W8)을 유지한다. 근거: chain의 '직접 걸리는' 범위를 바뀐 문장이 기대 결과를 정하는 시나리오로 읽었다. 나머지 캔버스 생성·handoff·send 시나리오는 링크 3의 전체 회차가 돌고, 잘못된 경로 문구는 FA의 음성 테스트가 맡는다.
- FC 수정 1차 끝(2e6fca595, e0ce69dac). 가이드 21,830 B. 규칙 1을 기본·기존 하위 폴더·에이전트가 만드는 폴더 한 단계로 나눴고, 배치 검사를 강화했다(새 캔버스 정확히 하나, 최종 폴더 목록, 마지막 `work done` 경로, 토큰 CSS 링크). 시나리오가 선택 없이 fake app을 띄우는 `scenario.json` 플래그를 더했다. 리뷰 재확인은 deferred 작업 뒤 한 번에 한다.
- FA 수정 1차 끝(22693cae9, ae90c06aa). FA 5커밋과 FC 6커밋을 `feat/canvas-folders`에 cherry-pick했다(HEAD d9f8c541b, push). 통합 HEAD에서 `go test ./cli/...` 통과. `eval/lib/work.test.ts`는 FC deferred 작업 전까지 red다.
- FC deferred 작업(eval 경로 패턴, W17/W19 self-test, verify `--eval`, `/agent-eval`)을 보냈다(`ctx_581eaed89551`). 리뷰 FA에 수정 확인을 보냈다(`ctx_d0be7cbd4a14`). 이때 Codex 주간 남은 양 40%.
- 리뷰 FA 재확인: 4건 해결, 🟡1 일부 남음 — 캔버스 디렉터리 위에도 중복 구분자가 있는 입력(`.doan//ds/inputs//x.html`)은 아래쪽 표기 검사를 건너뛰고 정리된 경로로 보낸다.
- 컨덕터 판단 — 위 남은 경우는 고치지 않고 한계로 둔다. 근거: 정리된 경로도 목록 규칙과 저장소 경계 검사를 그대로 지나므로 저장소 밖이나 목록 밖 파일에 닿지 않고, CLI가 이상한 표기를 너그럽게 받는 것뿐이다. T7의 경로 설명은 '캔버스 디렉터리를 정확히 적었을 때 그 아래 표기를 검사한다'로 적는다. FA 리뷰 라운드는 여기서 끝낸다.
- FB 끝(cd2fe264b, 07ea59dde, a21bcd0af). verify 통과, design-sync 806행 불일치 0, 하위 폴더 없는 프로젝트는 기준 빌드와 262행 불일치 0. 실기 항목은 CLI 항목을 빼고 통과했다. 계획과 다른 점: `shellNavigation.ts` `reconcileProjects`도 고쳤다(소유 목록 밖이지만 다른 배치와 겹치지 않음). FB 3커밋을 통합했다(HEAD 719da8860, push).
- 리뷰 FB(Codex, design-sync 독립 리뷰 겸함)를 띄우고, FB에 deferred 실기 항목(하위 폴더 캔버스의 `work`/`open`, 폴더 안 캔버스의 대화 목록)을 보냈다.
- 확인 못 한 것 후보(T7 BACKLOG): 숨겨진 자동 등록 worktree만 가진 폴더가 ui-state에서 지워질 수 있는 한계(FB).
- 리뷰 FB 1차: 🔴2(읽지 못한 worktree를 빼고 폴더 상태를 지움, ui-state를 읽기 전에 조작한 폴더가 다른 폴더 상태를 덮음) 🟡4(큰 폴더의 제곱 복사, 열린 폴더가 자식 그룹을 소유하지 않음, design-sync의 spinner·폴더 안 대화 미측정, 평평한 사이드바 비교 범위가 좁음) ⚪1. FB의 deferred 실기 turn이 끝나면 수정 1차를 보낸다(진행 중인 turn에 쌓지 않는다).
- 컨덕터 판단(리뷰 FB의 사용자 결정 항목) — 따로 기억하던 프로젝트가 하나로 합쳐질 때 폴더는 어느 한쪽에서라도 열려 있었으면 열린 채로 둔다(합집합). 근거: 한 브랜치에만 있는 폴더가 교집합에서 상태를 잃는다. 닫힘은 기본값일 뿐이라 더 열린 폴더는 해가 없다. feature 문서에 이 규칙이 없어 새 제품 결정이 아니라 기본값 선택이다.
- FC deferred 끝: eval 경로 패턴을 v3·v5 스키마로 넓혔고(a6d270f41, 2e8e681d9), W17–W19 self-test와 verify `--eval`이 통과했다. 실제 회차 `20261129-canvas-folders`(W17, W18, W19, W1, D10g, D13, W3b, W4, W8 × Claude·Codex) 18/18 통과, 퇴행과 새 이슈 없음(acd04390a). 러너 exit 1은 회차 중 Orca Claude 프로필의 Claude Code 자격 증명 Keychain 항목이 갱신된 `keychain:provider-items` real-state 변화 때문이다(Doan 앱은 떠 있지 않았다). FB도 같은 종류(Codex MCP 자격 증명)를 봤다. 이 링크 밖의 real-state 오탐 후보로 PR에 적는다. 세 커밋을 통합했다(HEAD 524aa3f7d).
- 리뷰 FC 재확인을 보냈다(`ctx_0f9f3a7ba9c3`). Codex 주간 남은 양 33%.
- 리뷰 FC 재확인: 1차 지적은 해결. 새 🟡3(CSS `@import` 판정 오판 두 가지, 회차 기록의 Keychain 원인 단정, ego-lite 미리보기 실패 미기록) ⚪2. 가이드는 dev 빌드 21,830 B. 패키지 바이너리를 긴 번들 경로에서 직접 돌리면 22,138 B인데, 이것은 출력에 경로와 버전 문자열이 들어가는 기존 성질이라 이 링크의 상한 판단은 dev 빌드 기준(chain의 develop 측정과 같은 방식)으로 한다. 수정 2차를 FC에 보냈다.
- FB deferred 실기 통과(spinner 56행 드래프트와 같음, `others`, `open --frame/--prototype`, 폴더 안 대화 목록과 폴더 이름 변경 뒤 id 추적).
- FB 수정 1차 끝(95b203d2a, 72aebba70, 8d5b6f453). 🔴 둘 다 고침(모든 등록 worktree를 성공적으로 읽었을 때만 정리, 읽기 전 조작을 경로별로 적용), 합집합 규칙, 선형 트리, `aria-owns`, 필수 `setFolders`. `app/src/main/view.ts`에 `unreadable_folder`로 빠진 목록 표시 필드가 더해졌다.
- Hide sidebar 포커스 관찰: 앱 하나일 때는 기준·브랜치 모두 3/3 정상. 격리 앱이 둘 떠 있을 때 기준 0/1, a21bcd0af 2/4, HEAD 4/5로 옮겨졌다. 표본이 적어 브랜치만의 퇴행을 배제하지 못해 기준과 HEAD를 6회씩 더 재도록 FB에 보냈다. 리뷰 FB 재확인도 보냈다.
- FC 수정 2차 끝(59da9cbe9, 6786ae7ba, 86607f2b4, f7c0aa65d), 통합했다. 리뷰 1차에 🔴가 없었고 수정 2차는 작은 판정·기록 수정이라 FC 리뷰 라운드는 여기서 끝낸다. FC 워커는 남은 일이 없다.
- 리뷰 FB 재확인: 1차 🟡4 ⚪1 해소, 🔴2는 처음 경로가 고쳐졌으나 두 경우가 남음 — (1) 재시작 직후 이번 실행에서 소속을 아직 모르는 자동 등록 worktree의 첫 읽기가 실패하면 그 worktree에만 있는 열린 폴더가 지워진다, (2) 앱이 꺼진 동안 프로젝트 키가 바뀌고(예: `git init`) 첫 읽기 전에 폴더를 닫으면 그 폴더가 합집합으로 다시 열린다.
- 컨덕터 판단 — 위 두 경우는 고치지 않고 한계로 둔다. 근거: 둘 다 드문 우연이 겹쳐야 나고(재시작 + 자동 등록 + 그 worktree에만 있는 폴더 + 첫 읽기 실패 / 앱이 꺼진 동안 키 변경 + 첫 읽기 전 조작), 결과는 기억한 열림 상태 하나가 기본값(닫힘)으로 돌아가거나 폴더 하나가 다시 열리는 것뿐이다. ARCHITECTURE §7 ui-state에 한계로 적는다. FB 리뷰 라운드는 여기서 끝낸다.
