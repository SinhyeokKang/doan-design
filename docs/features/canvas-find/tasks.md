# 캔버스 페이지 문구 찾기(⌘F) — tasks

순서: PoC → 초안 → 순수 함수 → canvas script → renderer → 메뉴 → 실제 확인 → 리뷰 → 게이트 → 문서. `---`는 commit 경계다.

## T0. PoC: 보이는 텍스트 판정과 rect

- `.scratch/`에서 dev 앱의 canvas iframe에 스크립트를 넣는다. 다음 세 가지가 실제 canvas에서 기대대로 나오는지 본다: `checkVisibility`, `Range.getClientRects()`, overflow clip 자르기. 대상은 가장 큰 canvas 하나와 숨김·clip이 섞인 canvas 하나다. 큰 canvas에서는 한 번 찾는 데 걸리는 시간을 잰다.
- 검증: 결과 JSON과 시간을 `.scratch/runtime-test/canvas-find-poc/`에 남긴다. 기대와 다르면 design.md를 고친다.

## T1. `/design-draft`

- `.doan/canvases/00-upcoming/canvas-find.html`에 다음을 그린다.
  - 막대 위치 대안(위쪽 막대 / 우상단 상자)
  - 입력 중, "N of M", "No results", "1,000+"
  - 강조(여러 일치와 현재 일치), 좁은 창
  - Select 버튼과 ⌘Return 힌트
  - forced colours
- 구현 뒤에는 `03-canvas/`로 옮긴다(docs/DIRECTORY.md).
- 검증: `doan check` 0 errors, 독립 리뷰 통과, 사용자 확인

---

## T2. 순수 함수

- design.md '순수 함수'의 항목 모두
- 검증: `npm --prefix app test` (새 테스트 red → green)

---

## T3. canvas script `find`와 응답, `CanvasController` 요청·`seq`·뷰 이동

- 위조된 `find` 결과로는 강조와 뷰 이동만 일어나는지 테스트한다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`

## T4. renderer 막대, 강조 overlay, 선택 연결, IME, 다시 그린 뒤 다시 찾기

- 검증: `npm --prefix app test`(DOM 테스트), `npm --prefix app run lint`

## T5. 메뉴(Find…, Find Next, Find Previous)와 켜짐 조건

- 검증: `npm --prefix app test`(메뉴 테스트)

---

## T6. 실제 확인과 `/design-sync`

- `/runtime-test`: 격리한 dev 앱에서 다음을 확인한다.
  - 큰 canvas에서 ⌘F, 입력, 이동, 선택, Esc
  - 숨김·clip 텍스트가 빠지는지
  - 한국어 IME 조합
  - reload 뒤 다시 찾기
  - 사이드바·입력란 포커스에서 ⌘F
- 한국어 IME는 foreground 입력이 필요하면 사용자에게 넘긴다.
- `/design-sync`로 초안과 맞춘다.
- 검증: 스크린샷, 측정값 일치, real-state PASS

## T7. `/code-review` → `/refactor`

- 검증: 🔴 0

## T8. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs` PASS

---

## T9. 문서 승격과 정리

- PRODUCT §5 item 4와 메뉴, ARCHITECTURE §3, DESIGN·`docs/design/`을 고친다(영어).
- 초안을 `03-canvas/`로 옮기고 `doan ls`·`doan check`로 확인한다.
- `docs/features/canvas-find/`를 지운다.
- 검증: `doan check` 0 errors, `rg -n 'features/canvas-find|00-upcoming/canvas-find' docs .doan` → 0
