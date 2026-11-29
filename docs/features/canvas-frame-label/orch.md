# 프레임 이름표 — orch

- 원본: [spec](./spec.md) · [design](./design.md) · [tasks](./tasks.md)
- chain: [chain-261129-1](../chain-261129-1/chain.md) 링크 1
- 시작 hash: `376802e2d` (origin/develop)
- 통합 브랜치: `feat/canvas-frame-label` (lead가 만들었다)
- 컨덕터: Claude Code (Opus 5.5)

## 결정 기록

- 열린 결정 없음: chain '시작 점검'대로 문서에 '확인 필요' 항목이 없다. 일상 판단은 컨덕터가 내린다.
- 컨덕터 판단 — frame 끌기의 받기 판정은 순수 함수로 `frameLabels.ts`에 두고(B1), `canvasChipDrag.ts`의 `CanvasDrag` 확장과 연결은 B2가 맡는다. 근거: design '순수 함수'와 '영향 범위'의 파일 분담, 병렬 배치의 파일 겹침을 피한다.
- 컨덕터 판단 — 새 토큰은 필요 없다. `--size-icon-2xs`(10 px)와 `--type-caption-sm-size`(11 px)가 이미 `tokens.css`에 있다. viewer `shell.css`는 토큰 값을 복사해 쓰므로 B3가 필요한 줄을 복사한다.
- 컨덕터 판단 — B1 리뷰와 B3 리뷰가 함께 지적한 '56 px에서 네 자리 번호와 Play가 말줄임에 잘림'은 spec('말줄임은 이름 쪽에서 하고 번호는 남긴다')을 어긴다. `frameLabels.ts`에 번호·이름 조각 함수를 더하고(`labelText`는 그 합) 이름에만 말줄임을 건다. B1이 끝나 `frameLabels.ts` 소유를 B3로 옮기고, B2는 고치기 라운드에서 같은 함수를 쓴다.
- 컨덕터 판단 — B3 리뷰 🟡2(layout에서 빠진 항목 때문에 index가 밀려 id가 같은 다른 프레임이 골라짐)는 고치지 않는다. 앱의 기존 `pick-frame`과 같은 한계이고, 고치려면 layout 형식을 바꿔야 하는데 design은 형식을 바꾸지 않는다. 승격 때 한계로 적는다.
- 컨덕터 판단 — 이름표 끌기의 시작 문턱은 Chromium 네이티브 문턱(Electron 45에서 2 px, R-B2 재리뷰 실측)을 따른다. spec의 '4 screen px'와 다르지만, 사이드바 캔버스 행 끌기와 같은 네이티브 끌기이고 앱이 HTML5 끌기 시작을 늦출 방법이 없다. 문턱 아래에서 놓으면 누르기다. 승격 때 4 px 대신 네이티브 문턱으로 적는다.
- 컨덕터 판단 — 드문 우연이 겹쳐야 생기는 경우는 고치지 않고 한계로 적는다: 이름표 위에 포인터를 둔 채 클리핑이 바뀌는 경우(hover가 이전 너비), 버튼을 누른 채 프레임이 바뀌는 경우(R-B2 재리뷰 🟡2·🟡3).
- 모델 계열 넘기: chain '상시 권한'이 두 링크에 Codex 워커·리뷰 워커를 허락했다(effort 상한 high). 링크 시작 때 Codex 주간 사용량(`window_minutes: 10080`) 34% 사용(2026-11-29, pro). 실제로 쓴 범위는 아래 '모델 계열 넘기 사용'에 적는다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| B1 | T2 순수 함수 | `app/src/renderer/frameLabels.ts`(새)·`frameLabels.test.ts`(새), 번호·Play 규칙 공유를 위한 `frameDrawer.ts`·`prototypePlay.ts`의 export 정리와 그 테스트 | 없음 | Claude Opus medium — 경우가 많지만 순수 함수이고 표 테스트로 고정된다 | red 확인 → `npm --prefix app test`, typecheck, lint | 대기 |
| B2 | T3 앱 overlay·누르기·끌기·jump highlight 통일 | `CanvasController.ts`·`CanvasController.test.ts`, `styles.css`, `canvasChipDrag.ts`·테스트, `canvasChip.ts`, `App.tsx`의 canvasChipTarget 연결, `DockedComposer*`의 drop 연결, `forcedColors.test.ts` | B1 | Claude Opus high — 입력 경로·reload 대기·hover 덮어쓰기·drag 판정이 겹쳐 회귀 위험이 크다 | `npm --prefix app test`, typecheck, lint | 통합 f8fd75fdf…956c8be13(10개), 고치기 3회·리뷰 3회 |
| B3 | T4 내보낸 viewer | `cli/internal/export/viewer/`(`shell.html`·`shell.css`·`shell.js`·`inspectSelection.js`·`inspectView.js`, 생성 파일 `viewerApp.js`·`inspect.js`·`inspectPanel.js`는 스크립트로만), `app/scripts/viewerInspect.mjs`, `app/src/main/exportViewer.test.ts`, 필요하면 `cli/internal/export/*_test.go` | B1 | Claude Opus high — 배율 없는 층의 자리 계산, epoch 명령, Hand 규칙을 앱과 다른 구조에서 맞춰야 한다 | `node app/scripts/viewerInspect.mjs --check`, `npm --prefix app test`, `go test ./...` | 통합 40ca698e4…d5d7b8ecd(7개), 고치기 2회·리뷰 3회 |
| B4 | T5 `/design-sync`·`/runtime-test` | `docs/design/canvas.md`, 측정으로 생기는 `styles.css`·`shell.css` 수정과 회귀 테스트, `.scratch/` probe | B2·B3 통합 | Claude Opus high — 실제 앱 측정과 격리 probe, 드래프트와의 차이 판단 | 측정 기록, probe 항목별 기대·관측·스크린샷 | 대기 |
| R | 배치마다 독립 `/code-review` | 리포트만 | 각 배치 완료 | Codex gpt-6-astra high(B2·B3), medium(B1·B4) — 다른 계열의 읽기 | 🔴 0 | 대기 |
| C | 통합, `/verify --eval`, T6 승격과 정리 | `orch.md`, PRODUCT·ARCHITECTURE·BACKLOG, `docs/features/canvas-frame-label/` 삭제 | B1–B4 | 컨덕터 | `verify.mjs --eval`, `rg -n "canvas-frame-label" app cli` 비어 있음 | 대기 |

- T1(드래프트)은 끝났다(71ccb1797).
- tasks 체크 항목 대응: T2→B1, T3→B2, T4→B3, T5(`/design-sync`·`/runtime-test`)→B4, T5의 `verify --eval`·T6→C. 주인 없는 항목 없음.

## 파일 겹침과 순서

- B1 → (B2 ∥ B3) → B4 → C.
- B2와 B3는 겹치는 파일이 없다(앱 renderer와 viewer 디렉터리). `frameLabels.ts`는 B1이 끝낸 뒤 둘 다 읽기만 한다. B3가 `frameLabels.ts`에 고칠 것이 생기면 직접 고치지 않고 handoff의 '미룬 항목'으로 적는다.
- B4는 B2·B3 통합 뒤 시작한다. `styles.css`·`shell.css`를 고칠 수 있어 B2·B3와 겹치기 때문이다.

## 모델 계열 넘기 사용

- R-B1: Codex `gpt-6.2-astra` medium. R-B3·R-B2: Codex `gpt-6.2-astra` high. 모두 리포트만(`models_cache.json`에서 gpt-6.2-astra가 최신 Astra라 골랐다).

## 진행 기록

- B1(Opus medium, dispatch ctx_35a975cb1d33): 41개 표 테스트, gate 통과. 계획과 다른 점 — `labelPlayable`을 `topFrames`에 합침(재생 판정이 전체 프레임 목록을 본다), `labelPlacement`는 상수 사용, `frameDrop`은 같은 캔버스 composer 밖을 이유 줄 없이 거절(`refused: null`)하고 B2가 `CanvasDrag.judge`를 넓힌다. `canvasMessage.clip`을 export했다.
- B1을 통합하고 B2(ctx_4409cd9f7880)·B3(ctx_987ef6de2daa)를 병렬로 시작했다. B1 리뷰(R-B1)는 동시에 돈다. 리뷰에서 `frameLabels.ts` 수정이 나오면 B1 워커에 보내고, B2·B3에 바뀐 점을 알린다.
- B1 후속(0.05배 배치 테스트) e1114c606 통합. B1 워커 해제, `cfl-b1` worktree 삭제(브랜치 `SinhyeokKang/cfl-b1` 6a0f7974f 유지).
- B3 완료(23f25a3da·d348ff80b). R-B3: 🔴2(이름표 끌기 뒤 선택 해제·Esc 되돌림, reload 중 누르기 유실) 🟡3. 고치기 라운드 1을 B3에 보냈다(🔴1·🔴2·🟡1 보이는 rect로 hover·🟡3 번호 보존).
- B2 완료(87a418362·864c864e2, 앱 테스트 17573 통과). R-B2 진행 중. 리뷰 brief에 B3에서 나온 같은 종류의 결함 확인을 넣었다.
- B2 고치기 라운드 1(59baff075·c7725c53c)과 🟡5 번호 보존(B3의 `labelParts` cherry-pick 17b5439e0, 22c59bc56·2ce158ad6). R-B2 재리뷰: 🔴5(이름표→iframe 직행 hover 잔류, reload 예약이 다른 캔버스·미측정 layout·실패 reload·중복 id에 적용) 🟡3. 🔴5를 고치기 라운드 2로 보냈다.
- B3 고치기 라운드 1(e77853c7d·ce98d46b8·7f155ac75). R-B3 재리뷰: 🔴3(이름표 밖 release 뒤 Esc·클릭 소비, reload 대기가 다른 응답에 지워짐, 무효 누르기 부활) 🟡1 🟢1. 고치기 라운드 2 진행 중.
- B3 재리뷰 2회차 🔴0(🟢1: 같은 pointerup 처리 중의 별도 동기 click은 한계). B3 통합.
- B2 재리뷰 2회차 🔴1(iframe에서 같은 이름표로 돌아오면 hover 안 돌아옴) 🟢3. 🔴1과 🟢1(보류한 Select를 Picker·Capture 진입 때 버림)을 고치기 3회차로 고쳤다. 왕복 hover는 재리뷰 대신 회귀 테스트와 B4 실기 확인으로 검증한다. 한계로 적을 것: 같은 URL 문서가 한 번 더 바뀔 때 보류한 누르기가 넘어감, 커서 확인 대기 중 오래된 hover 응답.
- B2 통합(B3의 `labelParts` cherry-pick 17b5439e0은 이미 통합돼 건너뜀). B1·B2·B3 워커 해제, `cfl-b2`·`cfl-b3` worktree 삭제(브랜치 유지: cfl-b2 2f231adb9, cfl-b3 3c0671d1a). handoff와 리뷰는 `.scratch/handoffs/`에 복사.
