# chain-261129-2 — canvas-folders → canvas-sort → board-context-menu

## 규칙

- [chain 스킬](../../../.agents/skills/chain/SKILL.md)과 AGENTS.md 'Workflow'의 Chains를 따른다.

## 순서

세 링크는 직렬이다. 앞 링크가 만든 것을 뒤 링크가 쓰고, 같은 파일을 고친다.

1. **canvas-folders** (GitHub #424) — [spec](../canvas-folders/spec.md) · [design](../canvas-folders/design.md) · [tasks](../canvas-folders/tasks.md)
   - `/feature-review` 반영됨(e6d0ed3f1). 드래프트 `.doan/canvases/canvas-folders.html` 확정(9b9657991, design '드래프트에서 정한 것'). tasks T1은 끝났다.
   - 순서 이유: canvas-sort가 폴더 행(`folderTree`), 순서 함수(`sortedCanvases`), ui-state의 폴더 저장값 위에 정렬을 얹는다. 경로 규칙(하위 폴더 캔버스)을 board-context-menu의 `doan export --webp`도 쓴다.
2. **canvas-sort** (GitHub #433) — [spec](../canvas-sort/spec.md) · [design](../canvas-sort/design.md) · [tasks](../canvas-sort/tasks.md)
   - `/feature-review` 반영됨(20c31f863, CLI 부분 4633338fb). 드래프트 `.doan/canvases/canvas-sort.html` 확정(930ba404d). tasks T1은 끝났다.
   - 순서 이유: canvas-folders의 폴더 행 위에 메뉴와 정렬을 얹는다. 앱 공통 컨텍스트 메뉴 부품과 app-socket v9를 만든다. board-context-menu가 그 부품을 쓰고 그다음 소켓 번호를 쓴다.
3. **board-context-menu** — [spec](../board-context-menu/spec.md) · [design](../board-context-menu/design.md) · [tasks](../board-context-menu/tasks.md)
   - `/feature-review` 반영됨(202d366dc). 드래프트 `.doan/canvases/board-context-menu.html` 확정(8b9a17406). tasks T2(드래프트)는 끝났고 T1(PoC)이 남았다.
   - 순서 이유: canvas-sort의 공통 컨텍스트 메뉴 부품과 v9 다음 app-socket 번호(`render`)를 쓴다.
   - 시작 조건(이 체인 밖): chain-261129-1의 링크 2(canvas-text-edge-pan)가 머지됐다. 둘 다 `app/src/renderer/CanvasController.ts`와 내보낸 viewer를 바꾼다.

## 시작 점검

- 세 링크 모두 리뷰와 드래프트 확정이 끝났다. 문서에 남은 사용자 결정은 없다.
- 링크 1의 시작: chain-261129-1의 링크 2(canvas-text-edge-pan)와 코드 파일이 겹치지 않는다(canvas-folders는 사이드바·CLI 경로 규칙·app-socket 스키마, edge-pan은 `CanvasController.ts`·`edgePan.ts`·viewer). 사용자가 체인 시작을 지시하면 그 머지를 기다리지 않고 시작할 수 있다. 공유 문서(PRODUCT, ARCHITECTURE, BACKLOG, DESIGN) 충돌은 뒤 PR이 `origin/develop`을 받아 푼다.
- 가이드 출력 예산: develop 기준 `doan skill --json`이 21,830 B, 예산(`skillOutputBudget`) 22,000 B다. 세 링크가 모두 가이드에 문장을 더하므로, 각 링크는 더하는 만큼 다른 문장을 줄이고 가이드 계약 테스트를 지킨다. 뒤 링크는 앞 링크 머지 뒤 크기를 다시 잰다.
- `/agent-eval`(사용자 결정): 세 링크 모두 전체 회차는 돌지 않고 일부 시나리오만 돈다. 링크 1과 2는 그 링크의 새 시나리오와, 그 링크가 바꾼 가이드 문장·CLI 출력에 직접 걸리는 기존 시나리오만 돌린다(어느 것을 골랐는지 PR 본문에 적는다). 링크 3은 범위를 더 넓게 잡는다: 자기 새 시나리오, 이 체인의 세 링크가 바꾸거나 줄인 가이드 문장·CLI 출력이 결과를 정할 수 있는 기존 시나리오(링크 1·2가 PR 본문에서 링크 3으로 미룬 캔버스 생성·handoff·send 시나리오와, 링크 1이 줄인 온보딩 1·7단계에 걸리는 시나리오 포함), 이 체인의 변경이 결과에 영향을 줄 가능성이 조금이라도 있는 시나리오는 모두 넣는다. 고른 시나리오와 이유를 PR 본문에 적는다. 이 체인 때문에 생긴 퇴행(가이드 줄이기 포함)은 링크 3에서 고치고(원인 링크를 PR 본문에 적는다), 그 전부터 있던 문제나 이 체인과 무관한 문제는 `docs/USABILITY-EVAL.md`에 이슈로 적어 링크 3 머지 뒤 lead가 사용자에게 알린다(`/deliver` 후보). 나누는 근거는 2026-11-22 전체 회차 결과와 develop 이력이다. 회차 시작 전에 Codex 남은 사용량을 확인하고 모자라면 Claude 쪽을 먼저 돌린다(11-26 회차가 Codex 5시간 한도에 걸렸다).
- 링크 3의 T1 PoC에서 새 의존성(WebP 인코더 등)이 필요해지면 컨덕터가 멈추고 사용자에게 묻는다.
- 실기 확인의 네이티브 마우스·키 구간(우클릭, Ctrl-클릭, 끌기)은 짧게 하고, 막히면 건너뛰지 않고 사용자에게 넘긴다.
- provider 로그인은 필요 없다.
- 시작 승인은 아직 없다. 사용자가 시작을 지시하면 `인계 기록`에 적고 링크 1부터 시작한다. 승인 뒤 컨덕터는 일상적인 판단을 스스로 내리고, 새 제품·범위 결정이나 실제 사용자 상태를 건드리는 결정만 묻는다.

## 상시 권한

- lead는 각 링크의 PR을 리뷰와 gate 통과 뒤 링크 순서대로 develop에 머지하고, 다음 링크의 시작 조건이 차면 사용자에게 다시 묻지 않고 시작한다.
- 컨덕터 runtime은 Claude Code다(lead와 같은 계열).
- 사용자에게 묻지 않고 진행한다(사용자: "체인 자체는 웬만하면 나한테 질문 없이 진행해"). lead와 컨덕터는 feature 문서, PRODUCT, ARCHITECTURE를 따라 스스로 정하고, 판단한 내용은 PR 본문에 적는다. 실제 사용자 상태를 건드리는 단계나, 정해진 제품 규칙을 바꿔야 하는데 기본값이 없는 경우만 묻는다.
- 모델 계열 넘기(사용자 허락, 범위: 세 링크 모두): 컨덕터는 워커와 리뷰 워커에 Codex 모델을 쓸 수 있다(effort 상한 `high`, `/orchestrate` §0). 컨덕터는 링크 시작과 배치를 나눌 때 Codex의 남은 사용량을 확인하고, 각 링크의 `orch.md`에 실제로 쓴 범위를 적는다.

## 진행 규칙

- [chain 스킬 §3](../../../.agents/skills/chain/SKILL.md#3-running-the-links).

## 운영 메모

- 컨덕터는 워커를 기다리는 동안 터미널이 자주 쉰다. lead의 감시는 PR이 열릴 때 깨운다.
- 기계 부하가 높으면 타이밍에 민감한 단위 테스트(`quickOpen.test.ts`, `usageRead.test.ts`, `editLines.test.ts`)가 전체 실행에서만 실패할 수 있다. 따로 다시 돌려 확인한다(chain-261129-1 링크 1의 관찰).
- GitHub 이슈 #424, #433은 상태가 In progress다. 각 링크 PR 본문에 `Closes #424`, `Closes #433`을 넣는다.

## 링크 상태

| 링크 | 세션·worktree | 시작 | PR·머지 | 상태 |
|---|---|---|---|---|
| canvas-folders | Claude `term_93b1a22e` · `canvas-folders-orch`(정리함) | 2026-11-29, `origin/develop` 76e1441a5 | #445 · e292c80ce | 머지됨 |
| canvas-sort | Claude `term_389f2406`(로그인 만료 뒤 다시 연 세션) · `canvas-sort-orch`(정리함) | 2026-11-29, `origin/develop` 81d21dc72 | #447 · 54fb97eeb | 머지됨 |
| board-context-menu | Claude `term_8646e02e` · `board-context-menu-orch` | 2026-11-30, `origin/develop` 49e530671 | — | 진행 중 |

## 인계 기록

- 2026-11-29 lead: chain 파일을 미리 썼다. 사용자가 "체인 문서만 미리 써놓자. Codex 허가"라고 해서, 세 링크 모두 Codex 워커 사용을 허락으로 적었다. 시작은 사용자가 지시할 때다.
- 2026-11-29 lead: 사용자가 `/agent-eval` 범위를 정했다("링크 1, 2는 agent eval 필요한 것만. 3에서 전체 한바퀴"). '시작 점검'에 적었다.
- 2026-11-29 lead: chain-261129-1의 링크 2(canvas-text-edge-pan)가 PR #443으로 머지됐다(3aea09326). 링크 3(board-context-menu)의 이 체인 밖 시작 조건이 찼다. 그 PR은 `CanvasController.ts`의 텍스트 드래그 경로와 캔버스 메시지(`text-area`, `text-edge`, `bounds`, `text-release`의 `press`)를 바꿨으므로, 링크 3 브리프에 그 PR 본문을 가리킨다. board-context-menu T1 PoC는 미리 끝났다(86fc34807).
- 2026-11-29 lead: 사용자가 체인 진행을 지시했다(시작 승인). 시작 점검에 남은 결정은 없다. 사용자가 "체인 자체는 웬만하면 나한테 질문 없이 진행해"라고 해서 `상시 권한`에 적었다. 링크 1(canvas-folders) 컨덕터를 `canvas-folders-orch`에서 `feat/canvas-folders`로 시작했다.
- 2026-11-29 lead: chain-261129-1의 미검증 항목을 확인하다 뷰어 결함 두 개가 나왔다(라벨을 캔버스 위에서 놓으면 다음 클릭이 먹힘, 텍스트 드래그 중 오른쪽 버튼을 누른 채 왼쪽을 놓으면 드래그가 끝나지 않음). 사용자 지시대로 `/deliver` 컨덕터(`fix/viewer-pointer-release`, worktree `viewer-pointer-release`)로 고친다. 그 수정은 `cli/internal/export/viewer/shell.js`와 `CanvasController.ts`를 바꿀 수 있어 링크 3과 파일이 겹친다. 링크 3은 그 PR이 머지된 뒤에 시작하고, 브리프에 그 PR을 가리킨다.
- 2026-11-29 lead: 뷰어 포인터 수정이 PR #444로 머지됐다(3615743b9). 링크 3의 이 대기 조건이 찼다. 그 PR은 `shell.js`(이름표 누르기 끝내기, 드래그 중 `contextmenu` 막기), `inspectSelection.js`, `CanvasController.ts` `layerMove`(버튼 2 이동에서 Hand 드래그 끝내기)를 바꿨으므로 링크 3 브리프에 그 PR 본문을 가리킨다.
- 2026-11-29 lead: 링크 1(canvas-folders)이 PR #445로 머지됐다(e292c80ce). CI shard 1에서 `exportViewer.test.ts`의 'a text range's rects lie on the canvas text they cover'가 한 번 실패했고(rect가 null), 다시 돌려 통과했다. 머지 뒤 가이드 크기는 21,830 B다. 링크 2가 알아야 할 것은 #445 본문 'For the next link'에 있다: 정렬은 `canvasOrder.ts`의 `sortedCanvases` 한 곳, 트리는 `sidebarGroups.ts`의 `folderTree`/`sidebarGroups`, 폴더 열림 상태는 ui-state `shellProjects.<key>.folders`(폴더별 정렬도 같은 규칙으로 그 옆에 둔다). GitHub #424는 develop 머지로 닫히지 않아 열린 채다.
- 2026-11-29 lead: 링크 2(canvas-sort) 컨덕터를 `canvas-sort-orch`에서 `feat/canvas-sort`로 시작했다. 이어 앱 Select 텍스트 드래그 수정이 PR #446으로 머지됐다(ee7bbaff4, `canvasScript.ts`에서 오른쪽 버튼을 누른 채 왼쪽을 놓으면 드래그를 끝냄, `app/runtime/windows.ts`의 `showMain` 단독 호출). 링크 3 브리프에 #444와 함께 가리킨다. 후보로만 남은 것(재현 안 함): Capture area 드래그와 뷰어 `inspectView.js` 핸들 드래그에도 같은 끝 경로가 없다.
- 2026-11-30 lead: 사용자가 링크 3도 `/agent-eval`을 일부만 돌리되 범위는 링크 1·2보다 넓게 잡으라고 했다("링크 3도 agent-eval 부분 진행, 대신 범위를 링크 1, 2보다 더 관대해도 좋아"). '시작 점검'의 `/agent-eval` 규칙을 바꿨다.
- 2026-11-30 lead: 사용자가 링크 3 범위를 "영향 가능성이 조금이라도 있는 시나리오는 돌리라"고 정했다. '시작 점검'의 `/agent-eval` 규칙에 적었다.
- 2026-11-30 lead: 링크 2(canvas-sort)가 PR #447로 머지됐다(54fb97eeb). 가이드 크기 21,821 B. 링크 3이 알아야 할 것은 #447 본문 'For the next link'에 있다: 공통 컨텍스트 메뉴 `app/src/renderer/contextMenu.tsx`(ARCHITECTURE §7 'Shared context menu'), 다음 app-socket 번호는 v10이고 '모르는 버전' 테스트 다섯 개가 `v: 10`을 쓴다, ui-state 쓰기는 `updateShellProjects`. 링크 3으로 미룬 agent-eval 시나리오: W6b, W12, R2, W1(#447)과 #445가 미룬 캔버스 생성·handoff·send 시나리오, 줄인 가이드 문장 목록은 두 PR 본문에 있다.
- 2026-11-30 lead: 링크 3(board-context-menu) 컨덕터를 `board-context-menu-orch`에서 `feat/board-context-menu`로 시작했다. 브리프에 #439, #443, #444, #446, #445, #447과 넓힌 agent-eval 범위를 넣었다.
