# 선택 undo/redo — tasks

`/deliver bypass`가 이 문서를 계획으로 쓴다. CLI, guide, skill stub, app control 도구를 바꾸지 않으므로 `/agent-eval`과 `/control-eval`은 필요 없다.

## 1. PoC: ⌘Z 도착과 포커스 판단

- `.scratch/`에서 앱을 격리 실행한다(`app/runtime/` 격리, AGENTS 'Commands'의 dev 실행 규칙). design 'PoC 의존'의 (a)–(d) 네 포커스 상태에서 ⌘Z/⇧⌘Z를 보내고 로그를 남긴다.
- 통과 조건:
  - (a)–(d)마다 main의 Undo/Redo click 로그가 키 한 번에 한 번 찍힌다.
  - (a)와 (b)에서 포커스 판단이 "편집 필드 아님", (c)와 (d)에서 "편집 필드"로 나온다.
  - (c)와 (d)에서 입력 → ⌘Z를 하면 값이 입력 전으로 돌아간다.
- 실패 처리: 하나라도 통과하지 못하면 멈추고 사용자에게 묻는다. 예를 들어 accelerator가 도착하지 않으면 캔버스 script가 ⌘Z를 넘기는 경로가 필요하고, 이는 형식 결정이다.
- 결과는 design.md 'PoC 의존'에 적는다.

— commit `docs(feature): selection-undo PoC result`

## 2. 순수 함수 테스트: 선택 기록 (`selectionHistory.test.ts`)

- 다룰 경우:
  - `recordPerson`: 같은 목록이면 바꾸지 않는다. undo 뒤 기록하면 redo를 버린다. 101번째 단계에서 가장 오래된 단계를 버린다. 빈 목록 단계를 기록한다.
  - `undoStep`: 기록이 없으면 `null`이다. 지금 선택이 `entries[index]`와 다르면 `entries[index]`로 간다(spec 4). `entries[0]`이 빈 목록이면 해제로 간다.
  - `redoStep`: 끝에서 `null`이다.
  - `sameAnchors`: 순서가 다르면 다르다고 본다.
  - `historyReply`: `apply`, 전부 사라진 경우의 `skip`, 결과가 지금과 같은 경우의 `skip`, `kept`·`refused`·다른 seq의 `ignore`.
- 확인: `npm --prefix app test`에서 새 테스트가 red다(구현 전).

## 3. 순수 함수 테스트: 허용 상태와 메뉴 경로

- `findRules.test.ts`의 `selectionHistoryAllowed`: Hand, pick, capture, 각 drag, reanchor 대기, modal, problem overlay, 열린 overlay, 잠긴 페이지마다 false이고, Select에 아무것도 없으면 true다.
- `editMenu.test.ts`의 `editHistoryRoute`: chip → `chip`, 편집 필드(top 또는 캔버스 frame) → `native`, 메인 창이면서 편집 필드가 아님 → `selection`, prototype 창이면서 편집 필드가 아님 → `native`.
- 확인: `npm --prefix app test`에서 새 테스트가 red다.

## 4. Controller 테스트: 타이밍과 기록 경로 (`CanvasController.test.ts`)

- 기록하는 경우: 클릭, Shift-click, Esc step(`select-parent`), 여러 개 Esc 해제(`escapeNow`), 빈 곳 클릭 해제, frame drawer·label pick(`pickFrameCommand`), Find ⌘Return·element menu(`selectElement`).
- 기록하지 않는 경우: `controlSelection`, reanchor 응답, `kept`, `refused`, Hand와 pick의 해제.
- 타이밍:
  - history 응답 전에 온 두 번째 ⌘Z는 첫 응답이 적용된 뒤 한 단계 더 간다.
  - history 응답 전에 사람이 클릭하면 늦게 온 history 응답을 버리고 큐도 비운다.
  - 같은 URL의 새 문서 토큰이 오면 대기 중인 명령을 버리고 기록은 유지한다.
  - 전부 사라진 응답은 토스트 없이 건너뛰고, 더 갈 곳이 없으면 이전 선택으로 복원한다.
  - 빈 단계는 `clear`로 가고 기록되지 않는다.
  - 일부만 찾은 응답을 적용해도 단계의 anchor는 그대로다.
- 수명: `findHostKey`가 바뀌면 기록을 지운다. 같은 ID의 이동과 reload에서는 유지한다.
- 확인: `npm --prefix app test`에서 새 테스트가 red다.

— commit `test: pin selection undo/redo history and routing` (2–4)

## 5. 구현

- `selectionHistory.ts`, `findRules.ts` `selectionHistoryAllowed`, `editMenu.ts` `editHistoryRoute`를 만든다.
- `index.ts` `editHistory`: `focusedFrame`으로 포커스를 판단하고, `MenuCommand`에 `undoSelection`/`redoSelection`을 더한다(preload 목록 포함).
- `CanvasController`에 기록, 큐, `historySeq`, 응답 판정, status 알림을 넣는다. `App.tsx`가 menu-command를 연결한다.
- 확인: `npm --prefix app test` 전부 green, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.

— commit `feat: undo and redo the canvas selection` (`/deliver` commit #1)

## 6. 실앱 확인 (`/runtime-test`, `/code-review` 전)

| 시나리오 | 기대 결과 |
|---|---|
| 첫 선택 후 ⌘Z | 선택이 없다. 알림 "Nothing selected" |
| Shift-click 3개 → ⌘Z 두 번 → ⇧⌘Z | 2개 → 1개 → 2개. 알림 "2 selected" / "1 selected" / "2 selected" |
| undo 뒤 새 클릭 → ⇧⌘Z | 아무 일도 없다 |
| 여러 개 + Esc 전체 해제 → ⌘Z | 여러 개가 돌아온다 |
| 빈 곳 클릭 해제 → ⌘Z | 직전 선택이 돌아온다 |
| A, B 선택 → app control로 C 선택 → ⌘Z → ⌘Z | B → A |
| B 선택 → Hand → V → ⌘Z | B |
| ⌘Z를 누른 채 둠 | 단계마다 한 번씩 이동하고 처음에서 멈춘다 |
| 파일에서 단계의 노드 하나를 지우고 reload → ⌘Z | 남은 노드만 선택된다. 토스트 없음 |
| 단계의 노드를 모두 지우고 reload → ⌘Z | 그 단계를 건너뛴다. 토스트 없음 |
| 같은 경로에서 canvas ID 변경 → ⌘Z | 아무 일도 없다(기록이 지워졌다) |
| 같은 ID로 파일 이동 → ⌘Z | 직전 선택으로 간다 |
| 다른 캔버스 → 원래 캔버스 → ⌘Z | 아무 일도 없다 |
| Overview → 같은 캔버스 → ⌘Z | 나가기 전 선택이 돌아온다 |
| composer에 입력 → ⌘Z | 입력만 되돌린다. 선택은 그대로 |
| 캔버스 input(Option-click)에 입력 → ⌘Z | 그 입력만 되돌린다 |
| 인스펙터 행에 포커스 → ⌘Z | 선택이 바뀌고 포커스는 그대로다. 행이 사라지면 head trigger나 보드 area로 간다 |
| zoom menu·board menu·dialog를 연 채 ⌘Z, pick·Hand·Capture area·Space drag·텍스트 drag 중 ⌘Z | 선택이 바뀌지 않는다 |
| 화면 밖 단계로 ⌘Z | 뷰는 그대로이고 윤곽선·버블·인스펙터·`doan active`가 바뀐다 |
| prototype 창이 앞에 있을 때 ⌘Z, export viewer의 ⌘Z | 메인 창 선택은 그대로다 |
| 작업 turn의 Following 중 ⌘Z | Following이 멈춘다 |

- 확인: `/runtime-test` 보고서에 각 행의 결과와 스크린샷이 있다.

## 7. 문서 승격과 정리

- `docs/PRODUCT.md` §5 item 4 'Selection'에 undo/redo 규칙을 영어로 추가한다.
  - "There is no marquee, ⌘A or keyboard way to select several."에 undo/redo 예외를 넣는다.
  - Figma 근거는 기존 "Figma's documented selection"과 구분해 "as reported in Figma's forum"으로 링크한다.
- `docs/ARCHITECTURE.md` §3 'Selection'에 기록 수명(`findHostKey`), seq 기반 사람 변경 판단, history 응답 처리를 적는다. §7 App menu 'Undo/Redo'에 경로 순서와 `focusedFrame` 판단을 적는다.
- `docs/features/selection-undo/`를 지운다.
- 확인:
  - §7 App menu의 Undo/Redo 줄이 칩 필드 → 편집 필드 → 메인 창 선택 기록 → 그 밖의 순서를 말한다.
  - `grep -rn "features/selection-undo" docs AGENTS.md`가 0건이다.
  - `node .agents/skills/verify/scripts/verify.mjs`가 통과한다(`viewerInspect --check` 포함).

— commit `docs(PRODUCT): selection undo and redo`, `docs(ARCHITECTURE): selection history and Undo routing`, `docs(feature): remove selection-undo` (문서별)
