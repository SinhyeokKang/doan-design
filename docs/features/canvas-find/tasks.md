# 캔버스 페이지 문구 찾기(⌘F) — tasks

순서: PoC → 초안 → 순수 함수 → canvas script·메시지 → renderer → 메뉴 → 실제 확인 → 리뷰 → 게이트 → 문서. `---`는 commit 경계다.

## T0. PoC: 판정, 좌표, 성능, 키

- `.scratch/runtime-test/canvas-find-poc/`에서 격리 dev 앱의 canvas iframe에 스크립트를 넣는다. 기대값 표는 다음과 같다.
  - 숨김(`display:none`, `visibility:hidden`, opacity 0, sr-only, `clip-path`, `content-visibility`)은 각 0건이다.
  - `<b>Pay</b> now`는 1건이다.
  - 옆으로 스크롤된 문서의 viewport 밖 글은 0건이다.
  - canvas 내부 transform scale, RTL·세로쓰기, nested iframe에서 나온 결과는 기록만 한다.
  - `readme-features.html`에서 한 번 찾는 데 200ms 이하다.
  - ⌘F accelerator: iframe에 포커스가 있을 때와 대화 입력란에 포커스가 있을 때 무엇이 일어나는지 기록한다.
- 검증: 기대값 표와 실측 JSON이 일치한다. 다르면 design.md를 고친다.

## T1. `/design-draft`

- `.doan/canvases/00-upcoming/canvas-find.html`에 그린다.
  - 막대 형태: 보드 영역 우상단에 떠 있는 막대(A)만 그린다. 다른 형태는 A가 거절될 때만 그린다.
  - spec 9의 모든 상태와 강조(여러 일치·현재 일치, 밝은 배경·어두운 배경·노란 배경)
  - 이전·다음 불가 이유, 좁은 보드, Hide UI, forced colours
- 문구는 `clarify` preset을 읽고 정한다. 구현 뒤에는 `03-canvas/`로 옮긴다.
- 검증: `doan check` 0 errors, 독립 리뷰 통과, 사용자 확인(막대 A 확인 포함)

---

## T2. 순수 함수

- design.md '순수 함수'의 모든 항목과 경계를 넣는다: 빈 검색어, 공백뿐인 검색어, 1,000자, 이모지·ZWJ, 결합 문자, 한글 NFD, 999·1,000·1,001(내부 상한), 99·100("99+" 표시), 1건 회전, 0건에서 Return, 일부만 보이는 일치, 막대에 가려진 일치.
- 검증: `npm --prefix app test` (새 테스트 red → green)

---

## T3. canvas script `find`, `canvasMessage.ts` 파싱, `CanvasController` 요청·seq·뷰 이동·선택

- 테스트(red → green)
  - 다른 문서 token의 응답과 오래된 find seq는 버린다.
  - 같은 href에서 token이 바뀌면 seq를 reset한다.
  - find는 selection seq를 올리지 않는다.
  - 상한을 넘는 응답은 잘라 낸다.
  - 위조된 결과로 ⌘Return 선택을 하면 그 결과의 anchor만 선택된다.
  - 찾기 이동은 `personActive`다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`

## T4. renderer 막대, 강조 overlay, 다시 찾기, 검색어 기억

- 공유 입력란에 trailing label 옵션(`.doan-input[data-ui-trailing]`)을 더하고 막대의 개수에 쓴다.

- 테스트(red → green)
  - IME 조합 중 Return·⇧Return·⌘Return·Esc는 무시한다.
  - 막대의 Esc는 막대만 닫고, 선택과 inspector 값은 그대로다.
  - 보드의 Esc는 선택을 한 단계 되돌리고, 막대는 남는다.
  - 입력란에서 V·H·Space는 도구를 바꾸지 않는다.
  - 캔버스 전환, 페이지 이탈, pick·capture 시작에서 막대가 닫힌다.
  - page lock과 modal에서는 막대가 반응하지 않는다.
  - 다시 찾은 뒤 순번을 조정하고 뷰는 옮기지 않는다.
  - status 문구(frame 이름 포함)가 맞다.
  - Hand와 frame 밖 일치에서 ⌘Return이 아무것도 하지 않는다.
  - 막대가 닫힌 채 ⌘G를 누르면 마지막 검색어로 다시 연다.
  - Capture 이미지에 강조가 없다.
  - Following이 막대 입력 중 뷰를 가져가지 않는다.
  - forced colours 규칙(`forcedColors.test.ts`)
- 검증: `npm --prefix app test`(DOM 테스트), `npm --prefix app run lint`

## T5. 메뉴(Find…, Find Next, Find Previous)와 켜짐 조건

- `menuState` 테스트: 캔버스 페이지가 아닐 때, Overview, prototype 창 포커스, modal, locked, first run에서 꺼지는지 확인한다.
- 검증: `npm --prefix app test`

---

## T6. 실제 확인과 `/design-sync`

- 시작 전에 T1의 막대 형태 결정을 확인한다.
- `/runtime-test`(격리 dev 앱): 항목마다 기대값을 결과에 한 줄씩 적는다.
  - 큰 canvas에서 ⌘F, 입력, 이동, 선택, Esc
  - 숨김·clip 텍스트가 빠지는지
  - 캔버스 전환, 검색 중 reload, 스스로 DOM을 바꾸는 canvas
  - 25%·400% 줌, 옆으로 스크롤된 canvas
  - Hand, pick·capture
  - 대화 입력란 포커스에서 ⌘F·⌘G
  - 좁은 창에서 겹침
  - forced colours 에뮬레이션
  - VoiceOver 개수 낭독
  - 1,000개 이상 일치
- 한국어 IME 조합은 foreground 입력이 필요하면 사용자에게 넘기고, 결과나 미확인 상태를 BACKLOG에 적는다.
- `/design-sync`로 초안과 맞춘다.
- 검증: 기대값 일치, 스크린샷, real-state PASS

## T7. `/code-review` → `/refactor`

- 검증: 🔴 0

## T8. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs` PASS

---

## T9. 문서 승격과 정리

- spec '바뀌는 결정'의 PRODUCT·ARCHITECTURE와 DESIGN·`docs/design/`을 고친다(영어). DESIGN 'Accent places'의 step 9 fill 줄에 찾기 강조(일치와 현재 일치)를 더한다. 입력란 trailing label 옵션의 `.doan/ds/` 캔버스와 DESIGN 'Shared variants' 줄을 더한다. `docs/design/canvas.md` 'No overlap'에 예외를 적는다: 찾기 막대는 top column의 notice와 겹칠 수 있고 그 위에 그려진다. 미확인 항목은 BACKLOG에 적는다.
- 초안을 `03-canvas/`로 옮기고 `doan ls`·`doan check`로 확인한다.
- `docs/features/canvas-find/`를 지운다.
- 검증: `doan check` 0 errors, `rg -n 'features/canvas-find|00-upcoming/canvas-find' docs .doan` → 0
