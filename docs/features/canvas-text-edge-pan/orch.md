# 텍스트 드래그 가장자리 이동 — orch

- 원본: [spec](./spec.md) · [design](./design.md) · [tasks](./tasks.md)
- chain: [chain-261129-1](../chain-261129-1/chain.md) 링크 2. 시작 점검은 lead가 승인했다.
- 시작 hash: `ca788d26d`(링크 1 canvas-frame-label 머지, PR #439)
- 통합 branch: `feat/canvas-text-edge-pan`(lead가 develop에서 만들었다). 끝은 push + develop 대상 PR이다.
- 컨덕터: Claude Code(Opus), worktree `canvas-text-edge-pan-orch`

## 결정 기록

- 포인터 위치 출처(앱 Select): design이 `pointer:get` 폴링을 권하고 PoC로 확정한다. 컨덕터 판단 — design '포인터 위치'에 근거가 있고, PoC 결과가 다르면 B2 시작 전에 다시 본다.
- 멈출 자리의 프레임 사각형 출처(layout 또는 스크립트): 컨덕터 판단 — design이 "구현에서 정한다"고 했으므로 B2 워커가 정하고 handoff에 이유를 적는다.
- 속도 값: spec이 "T5에서 사용자가 앱에서 만져 보고 확정한다"고 정했다. B2는 임시 상수를 두고, T5에서 사용자에게 묻는다.
- 배치 분할: 모두 직렬이다. T3(앱)과 T4(viewer)가 함께 `app/src/main/canvasScript.ts`(viewer `inspect.js`로 생성됨)와 `app/src/renderer/edgePan.ts`를 건드린다.
- 모델 계열 넘기: chain 상시 권한(두 링크 모두 Codex 워커·리뷰 워커 허용, effort 상한 high). 이 링크에서는 리뷰 워커에만 Codex를 쓴다. 링크 시작 때 Codex 주간 사용량 40%(`~/.codex` 최신 rollout `window_minutes:10080`, 2026-11-29 14:56 기록).

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| B1 | T1 PoC | `.scratch/canvas-text-edge-pan/`, `design.md` 'PoC 결과' | — | Claude Opus high: 실제 앱·OOPIF capture·네이티브 마우스 관찰을 해석해 출처를 고르는 판단 | 항목마다 `.scratch/` 결과, design 'PoC 결과' 커밋 | 대기 |
| B2 | T2 순수 함수, T3 앱 루프 | `app/src/renderer/edgePan.ts`(+test), `CanvasController.ts`(+test), `app/src/main/canvasScript.ts`·`canvasMessage.ts`(Select 종료 명령에 필요하면), 생성물 `cli/internal/export/viewer/inspect*.js` | B1 | Claude Opus high: rAF 루프·단일 invoke·모든 종료 경로가 두 문서에 걸친 동시성 문제 | `npm --prefix app test`, `run typecheck`, `run lint`, `node app/scripts/viewerInspect.mjs --check` | 대기 |
| B3 | T4 viewer | `cli/internal/export/viewer/`(shell.js 이름표 press/click 처리는 유지), `app/scripts/viewerInspect.mjs`, `app/src/main/exportViewer.test.ts` | B2 | Claude Opus high: frame↔shell 좌표 변환과 신뢰 경계, 실제 DOM fixture | `viewerInspect.mjs --check`, `npm --prefix app test`, `go test ./...` | 대기 |
| B4 | T5 실기 확인 | `.scratch/canvas-text-edge-pan/runtime/` | B3 통합 | Claude Opus medium: 정해진 항목을 격리된 앱에서 관찰, 네이티브 마우스 구간 | 항목마다 스크린샷·관측값, 속도 값은 사용자 확인 | 대기 |
| — | T6 승격 | PRODUCT, ARCHITECTURE, BACKLOG, 기능 디렉터리 삭제 | B4 | 컨덕터 | 문서를 읽어 확인 | 대기 |

리뷰: B2·B3 diff마다 독립 리뷰 워커(Codex gpt-6.2-astra high, `/code-review`, 보고만).

## 진행 기록
- B1 시작: dispatch `ctx_4a69770d1156`, worktree `cte-pan-b1`(branch `SinhyeokKang/cte-pan-b1`, `b5de91b24` 기준), Claude Opus high.
- B1 완료(`3aa6ca3fd`, 라운드 1): design과 어긋나는 결과 없음. 앱 Select는 `pointer:get`, Hand는 `layerMove`, viewer는 frame 좌표. Select 드래그는 실제 ⌘Tab 뒤에도 캔버스에서 계속 늘어나므로 끝내는 명령이 필요하다. 네이티브 입력은 `orca computer drag`가 누른 채 멈추기를 못 해서 Swift CGEvent 도구로 했다(T5도 같은 도구). 실제 상태 점검에서 바뀐 파일 3개는 사용자의 실행 중인 Doan.app이 쓴 것이다(probe는 임시 userData만 썼다). PoC 산출물은 문서 확인용이라 별도 리뷰 없이 통합했다.
- B1 정리: 워커 해제, worktree `cte-pan-b1` 삭제(branch `SinhyeokKang/cte-pan-b1`는 `3aa6ca3fd`에 남김). PoC 증거는 컨덕터 `.scratch/canvas-text-edge-pan/`로 복사했다.
- B2 시작: dispatch `ctx_780f9196577e`, worktree `cte-pan-b2`(`6033cf0a9` 기준), Claude Opus high.
- B2 완료(라운드 1, 커밋 4개 → 통합 `efb845aec`..`05716a2b4`): gate 4개 통과. 임시 속도 600 px/s, 멈출 자리 사각형은 스크립트가 보내는 `bounds`, Select 종료는 기존 `text-release` 재사용. 컨덕터 판단: B3가 B2의 `edgePan.ts`를 쓰므로 리뷰 전에 통합하고, 리뷰 수정은 뒤따르는 커밋으로 받는다(B3는 B2 파일을 건드리지 않는다).
- B2 리뷰 시작: dispatch `ctx_1fbcea2af435`, Codex gpt-6.2-astra high, worktree `cte-pan-b2r`. Codex 주간 사용량은 새 기록이 없어 40% 그대로다.
- B3 시작: dispatch `ctx_bc9082dca8d2`, worktree `cte-pan-b3`(`05716a2b4` 기준), Claude Opus high.
- B2 리뷰 라운드 1(`.scratch/review-B2.md`): 🔴1 🟡6 ⚪1. 🟡(영역 밖 놓기의 가려진 글자, 첫 보고 전 blur, 이전 종료 명령이 다음 누르기 취소, 오래된 커서 응답, 멈출 자리 초과, 스크롤된 iframe 좌표계)와 ⚪는 B2 워커에 수정으로 보냈다. 🔴(드래그를 위조한 캔버스에 영역으로 자른 커서 좌표가 감)은 컨덕터 판단으로 재설계하지 않는다: `text-point`는 보드가 실제로 움직인 tick에만 나가므로 새는 것은 보드가 눈에 보이게 움직이는 동안의 자른 좌표뿐이고, ARCHITECTURE §3 'Untrusted messages'의 위조 한계와 같은 종류다. 이를 고정하는 테스트를 더하고 승격 때 그 절에 적는다. viewer도 같은 규칙을 따르도록 B3에 알렸다. 리뷰 워커는 해제하고 worktree를 지웠다(branch 남김).
- B2 수정 라운드 1 완료(커밋 11개 → 통합 `f5bf892c7`..`08783c012`): 🟡6·⚪1 수정, 🔴 잔여 위험 테스트 추가. 새 메시지 `text-area`(앱→캔버스, 보이는 영역), `text-range.press`·`text-release.press`(누르기 id). gate 4개 통과(워커 보고). 근처에서 본 기존 문제: 스크롤된 캔버스에서 범위 하이라이트(client px)가 scroll만큼 어긋난다 — 승격 때 BACKLOG에 있는지 확인한다.
- B2 재리뷰 시작: dispatch `ctx_dc0864614175`, Codex gpt-6.2-astra high, diff `d86852dd1..08783c012`. B3에는 통합된 HEAD로 rebase하고 `stepToFrame`과 최종 메시지 형태를 따르라고 보냈다.
- B2 재리뷰(`.scratch/review-B2-r2.md`): 🔴2 🟡4. 수정으로 보냄: 🔴 새 누르기가 끝난 드래그의 신뢰를 이어받음, 🔴 소수 줌에서 view가 그대로인데 매 tick 좌표 전송, 🟡 스크롤된 iframe 좌표(워커가 실제 휠 경로 테스트로 판정), 🟡 늦은 커서 응답(작은 수정일 때만). 컨덕터 판단으로 한계로 적음: 드래그 중 보이는 영역이 줄고 움직이지 않은 채 놓기, blur 직전 누르기·포커스 복귀 뒤 도착한 id 없는 종료의 순서 경합(드문 순서, 승격 때 ARCHITECTURE에 한 문장씩). viewer 규칙은 B3에 알렸다.
- B2 수정 라운드 2 완료(커밋 8개 → 통합 …`4ce1f5033`): 🔴2·🟡Y1·Y4 수정. 가장자리 끝점은 새 메시지 `text-edge`(iframe 뷰포트 px), `text-area`·`bounds`도 뷰포트 px, `text-point`는 휠 경로의 문서 점으로 남김(ARCHITECTURE §3 'Ordering' 근거). gate 4개 통과(워커 보고). 근처의 기존 문제(고치지 않음, 승격 때 BACKLOG): 스크롤된 캔버스에서 Hand 텍스트 점과 프레임 이름표·현재 프레임이 scroll만큼 어긋난다. Y4 남은 한계: 여러 프레임 늦은 응답은 도착 때 한 번 최대 30 px.
- B2 재리뷰 라운드 2: 같은 리뷰 워커에 follow-up(`ctx_7b805c6b165b`). B3에는 rebase와 좌표 규칙을 보냈다.
- B2 재리뷰 라운드 2(`.scratch/review-B2-r3.md`): 🔴0 🟡1 ⚪2. 🟡(스크롤된 iframe에서 한 Hand 드래그가 가장자리 단계와 이동·레이어 휠 사이에 줄을 건너뜀)은 수정 라운드 3으로 보냄. 컨덕터 판단: 앱이 화면 좌표로 계산한 점(Hand `text-at`·`text-press`·`text-move`·`text-release`, 레이어 휠의 끝점)은 모두 iframe 뷰포트 px, `text-point`는 iframe이 보고한 점에만 쓰는 문서 점. 이로써 기존 Hand scroll 어긋남도 고쳐진다. ⚪ 대기 중 커서 확인 공유는 한계, 이전 드래그의 늦은 `text-edge`는 쉬우면 press id로 막는다.
- B2 수정 라운드 3 완료(→ 통합 `ea3e6c107`): 앱이 화면에서 계산한 점은 모두 iframe 뷰포트 px, 레이어 휠 끝점은 `text-edge`, `text-edge`에 press id. 기존 Hand scroll 어긋남도 고쳐짐. gate 4개 통과(워커 보고). 근처의 기존 문제(승격 때 BACKLOG): 스크롤된 캔버스의 프레임 이름표·현재 프레임, 휠 줌 기준점이 scroll만큼 어긋난다.
- 컨덕터 판단: 리뷰 라운드는 여기서 멈춘다(🔴 0, 마지막 변경은 좌표 규칙 하나와 그 테스트). B2 배치 완료(라운드 3, Claude Opus high, 리뷰 Codex gpt-6.2-astra high ×3). B2·리뷰 워커 해제, worktree `cte-pan-b2`·`cte-pan-b2r2` 삭제(branch는 `1c689abb9`·`08783c012`에 남김). B3에는 최종 HEAD로 rebase하라고 보냈다.
- 승격 때 ARCHITECTURE에 적을 한계: R1 잔여(위조 드래그가 팬 중 자른 커서 좌표를 받음), Y2(드래그 중 영역 축소 뒤 움직임 없는 놓기), Y3(blur 직전 누르기·늦은 id 없는 종료), Y4(여러 프레임 늦은 응답의 한 번 이동, 최대 30 px), 대기 중 커서 확인 공유. 문장은 `.scratch/handoff-B2.md`.
- B3 완료(라운드 1, 커밋 4개 → fast-forward 통합 `7287dd4f5`..`9165913a1`): viewer 메시지 `inspect-pointer`·`inspect-area`·`inspect-edge`·`inspect-release`, `inspect-text`에 `press`·`bounds`. gate 6개 통과(워커 보고). CDP가 보드 마지막 px 열과 보드 밖의 Select 이동을 OOPIF로 전달하지 않아 그 경우는 캔버스 보고를 대신 넣어 테스트했다 — T5에서 실제 Chromium·Safari로 본다. 기존 결함 수정: viewer 휠의 `inspect-extend`가 스크롤된 캔버스에서 어긋나던 것.
- B3 리뷰 시작: dispatch `ctx_f12ad0110065`, Codex gpt-6.2-astra high, worktree `cte-pan-b3r`.
- 통합 HEAD `047cc28dc`(B1·B2·B3)에서 `/verify`(플래그 없음) PASS: 11단계 모두. 로그 `.scratch/verify/2026-11-29T09-33-15-289Z-35403`.
- B3 리뷰 라운드 1(`.scratch/review-B3.md`): 🔴2 🟡4 ⚪4. 수정으로 보냄: 🔴 같은 변을 따라 움직이면 Select 팬이 멎음, 🔴 보드보다 좁은 캔버스에서 범위 끝이 iframe 밖으로 잘려 늘지 않음(앱에도 같은 틈이 있는지 워커가 확인), 🟡 Hand 기본 버튼 해제 뒤 팬 계속, Select 휠 팬의 이전 영역 자르기, 스크롤된 iframe의 확대 오차, Hand 휠이 끝점을 갱신하지 않음, ⚪ blur 테스트가 셸 경로를 거치지 않음. 한계로 둠: 포커스 게이트의 순서 경합, 한 프레임 안의 Select↔Hand 새 드래그.
- B3 수정 라운드 1 완료(커밋 7개 → fast-forward 통합 …`dea87644e`): 🔴2·🟡4·⚪3/4 수정. `inspect-pointer`에 화면 좌표, `inspect-extend`에 zoom·shift. 워커가 앱에도 R2와 같은 틈(`canvasScript.ts` `extendText`가 iframe 뷰포트와 겹치게 자르지 않음)을 코드로 찾았다. B2 워커가 끝났으므로 컨덕터 판단으로 B3 워커에 `canvasScript.ts`(+test) 수정을 맡겼다. 새 한계: Select 화면→페이지 offset은 드래그 첫 보고로 정함, 변 판정에 장치 px 하나의 여유.
- 앱 R2 수정(`8a8a63cc8`·`89ab17b36`, fast-forward 통합): `extendText`가 `text-area`와 iframe 뷰포트가 겹치는 곳으로 자른다. B3 재리뷰를 같은 리뷰 워커에 follow-up으로 보냈다(`9165913a1..89ab17b36`).
- B3 재리뷰 라운드 1(`.scratch/review-B3-r2.md`): 🔴1 🟡3 ⚪1, 모두 수정 라운드 2로 보냄: 🔴 브라우저 페이지 배율에서 Select가 변 안쪽에서 팬 시작, 🟡 Hand 휠 끝점 중복 제거가 누르기 사이에 공유됨, 🟡 영역과 iframe이 겹치지 않을 때 가려진 글자 선택(앱·viewer), 🟡 다른 포인터의 이동이 드래그를 끝냄, ⚪ R1 대체 보고 테스트의 수신 구별.
- B3 수정 라운드 2 완료(커밋 4개 → fast-forward 통합 …`6a3316d2a`): Select 포인터 배치 재설계(보드가 100 ms 멈춰 있으면 캔버스 좌표로 기준점, 움직이는 동안 화면 거리 ÷ 배운 화면/페이지 비율), `inspect-pointer`에 `id`. 실제 페이지 배율은 하네스에서 재현 못 해 T5로. 새 한계 둘(멈춘 뒤 100 ms 넘게 늦은 보고, 처음부터 팬하는 드래그의 비율). 마지막 재리뷰를 보냈다.
- B3 최종 재리뷰(`.scratch/review-B3-r3.md`): 🔴1 🟡1, 둘 다 화면 비율·정지 판정 휴리스틱에서 나옴. 컨덕터 판단: 이벤트 시각(`performance.timeOrigin + timeStamp`)에 맞는 iframe 배치로 정확히 놓는 방식으로 바꾸라고 수정 라운드 3으로 보냄(안 되면 이유를 적고 현재 설계에서 두 건만 수정).
- B3 수정 라운드 3 완료(커밋 2개 → fast-forward 통합 …`65288c612`): 워커가 이벤트 시각 배치를 측정해 쓰지 않았다(실제 CDP 입력 14개 중 2개를 브라우저가 이벤트 시각보다 12–13 ms 뒤의 iframe 위치로 변환해, 시각 배치는 한 단계 어긋난다). 화면 차이 설계를 유지하고 🔴(셸이 보드를 움직인 순간을 이동으로 기록)·🟡(비율의 첫 표본 유지)을 고쳤다. 실제 입력 테스트가 수정 전 5/5 실패.
- 컨덕터 판단: B3 리뷰 라운드는 여기서 멈춘다(🔴 수정이 실제 입력 테스트로 고정됨, 남은 것은 실제 페이지 배율·Safari로 T5에서 본다). B3 배치 완료(라운드 4, Claude Opus high, 리뷰 Codex gpt-6.2-astra high ×3). 워커·리뷰 워커 해제, worktree `cte-pan-b3`·`cte-pan-b3r` 삭제(branch는 `65288c612`·`9165913a1`에 남김).
- 승격 때 ARCHITECTURE에 더할 viewer 한계: 포커스 규칙으로만 늦은 범위를 막음, 한 프레임 안의 다른 도구 드래그, 보드가 멈추고 100 ms 넘게 늦은 보고, 장치 px 하나의 변 여유, 멈춘 보고 두 개를 얻기 전 비율 1. 문장은 `.scratch/handoff-B3.md`.
- 통합 HEAD `dd833a619`(B1·B2·B3 최종)에서 `/verify` PASS, 로그 `.scratch/verify/2026-11-29T11-12-14-445Z-35525`.
- B4 시작: dispatch `ctx_2db147ac0000`, worktree `cte-pan-b4`, Claude Opus high(표의 medium에서 올림: 네이티브 입력 도구와 앱·viewer 세 브라우저 관찰을 해석해야 한다).
- B4 완료(`.scratch/handoff-B4.md`, 증거 `.scratch/canvas-text-edge-pan/runtime/`): 앱 12항목과 viewer(Playwright Chromium, 실제 Safari 26.6.2, 페이지 줌 125·150 % 포함)가 통과했다. 실제 사용자 상태 unchanged. 미확인: 펜, 여러 모니터·DPR 1, 전체 화면 끝, 물리 키보드 ⌘Tab, 실제 Chrome, viewer의 스크롤된 캔버스 문서, ⌥-click iframe 포커스 상태, 첫 보고 전 ⌘Tab의 정확한 경합. 결함 D1(휠로 iframe을 영역 밖으로 다 민 뒤 놓으면 다음 포인터 이동 때에야 끝남)은 이 기능 전 휠 경로의 문제로 보고 컨덕터 판단으로 고치지 않고 BACKLOG 항목에 더한다. 관찰 O1(대화 패널 크기 조절 손잡이가 영역 오른쪽 마지막 4–5 px를 덮음)도 BACKLOG. O3(viewer 속도는 CSS px/초라 페이지 줌만큼 화면에서 빨라짐)은 ARCHITECTURE에 적는다.
- B4 probe 실수: 11:22:34–11:23:25 UTC(20:22:34–20:23:25 KST) 앱 구간 6개의 누르기·끌기(최대 1000 px)가 실제 다른 앱 창(Orca, Chrome, Slack)에 떨어졌다. 사용자에게 알렸다.
- 사용자 결정: 가장자리 이동 속도 400 화면 px/초(AskUserQuestion, 600·900·400 중 선택). 상수와 테스트·생성물 갱신을 B4 워커에 새 task로 보냈다.
