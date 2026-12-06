# canvas-find — orch

- 원본: [spec.md](./spec.md), [design.md](./design.md), [tasks.md](./tasks.md)
- 시작 hash: `58d5655a1`(feat/canvas-find). 통합 branch: `feat/canvas-find`(lead가 develop에서 만들었다). PR 대상: develop
- lead handle: `term_9e1bc14e-24c5-4a5e-96b2-1ea9aba9c049`(바뀐 lead). Run: `run_35f579d7bfb8`
- T0 PoC와 T1 초안(`.doan/canvases/00-upcoming/canvas-find.html`)은 끝났다. T2부터 한다.

## 결정 기록

- 제품 결정은 spec·design에 모두 있다. 새로 물을 것은 없었다.
- 배치 나누기(conductor 판단, 근거: 파일 겹침): 엔진(A), 메뉴(M), 막대 UI(B)로 나눈다. A와 M은 파일이 겹치지 않아 병렬이다. B는 A의 controller API와 M의 메뉴 명령을 쓰므로 둘을 통합한 뒤 시작한다.
- M은 `MenuCommand`에 명령만 더하고 `App.tsx`는 건드리지 않는다(conductor 판단, 근거: B와 PR #538이 `App.tsx`를 고친다). 메뉴 명령의 renderer 연결은 B가 한다.
- T6(`/runtime-test`, `/design-sync`)은 B 작업자에게 후속 Task로 준다(conductor 판단, 근거: 구현 맥락이 있는 작업자가 맞추는 편이 수정 왕복이 적다).
- T9 문서 승격, 초안 이동, `.doan/ds/` 캔버스의 trailing label tile은 conductor가 한다(lead 지시).
- A 리뷰(conductor 판단): 새 검색어의 첫 응답이 첫 일치로 뷰를 옮기는 것을 받아들인다(근거: spec 6은 현재 일치가 안전 영역 밖이면 옮긴다고 정하고, 첫 응답에서 현재 일치가 생긴다). NBSP를 공백으로 보고, `textarea`·`select` 내용을 건너뛰는 것도 받아들인다(spec 3의 필드 값 제외).
- clip-path(conductor 판단, 근거: spec 3은 clip-path로 "가려진" 글을 뺀다): design.md의 "clip-path 조상이 있으면 제외"는 둥근 카드(`inset(0 round 12px)`)의 글까지 뺀다. `inset()`은 잘린 상자와 교차해 판정하고, 다른 모양(circle, polygon, path, url)은 글을 빼지 않는다(받아들인 한계). A 2회에서 고쳤다. 받아들인 한계(BACKLOG 후보): 다른 모양, `calc()`·em을 쓴 `inset()`은 글을 자르지 않고, transform된 조상의 inset 상자는 근사다.
- 성능(spec 11): electronDom harness에서 `readme-features.html` 5회 중앙값이 12건 24.9ms, 1,000건 상한 41.5ms, 0건 25.2ms다. 응답 직렬화와 강조 그리기는 들어 있지 않아 T6에서 실제 앱으로 다시 본다.
- PR #538이 develop에 들어가 B 시작 전에 origin/develop을 merge했다(`c26283215`).
- B 리뷰(conductor 판단): 닫힌 막대에서 ⇧⌘G는 마지막 일치로 가고, 아직 찾지 않은 입력에서 Return은 먼저 찾는다. 다시 연 막대가 검색어를 선택하면 기존 규칙대로 canvas text range가 지워진다. 셋 다 spec과 어긋나지 않아 받아들인다.
- T9 문서는 conductor 대신 작업자 D가 한다(conductor 판단, 근거: 문서 범위가 크고 B의 코드 수정과 파일이 겹치지 않는다). feature 디렉터리 삭제와 BACKLOG의 IME 결과는 conductor가 한다.
- 사용자가 한국어 IME를 지금 foreground로 실측하라고 정했다. B(`ctx_46a2835426b7`)가 `orca computer press-key --restore-window`로 한다.
- IME 실측 결과(B4): 조합 중 Esc가 막대를 닫고(tooltip 유무 모두), 조합을 확정한 Return이 한 번 더 Return으로 동작했다. Chromium이 조합을 끝낸 키를 compositionend 뒤 일반 keydown으로 한 번 더 보내기 때문이다(실제 키 이벤트 기록). 조합 중에 찾지 않는 것은 통과했다. 수정은 composer의 `chipField.ts` 방식을 따라 B 2차 수정(`ctx_c32649d6b17f`)에 넣고, 고친 뒤 foreground로 다시 잰다.
- 한국어 IME 실측은 B 수정(🟡3이 IME 타이머) 뒤에 foreground computer-use로 한다. 사용자에게 먼저 알린다.
- 한국어 IME 조합처럼 foreground 입력이 필요한 확인은 사용자에게 넘기거나 BACKLOG에 적는다(lead 지시).

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort(이유) | 검증 | 상태 |
|---|---|---|---|---|---|---|
| A | T2, T3 | 새 순수 함수 모듈과 테스트, `app/src/renderer/viewport.ts`, `app/src/main/canvasScript.ts`, `app/src/renderer/canvasMessage.ts`, `app/src/renderer/CanvasController.ts`(각 테스트 포함) | 없음 | Opus medium(신뢰 경계, seq, 좌표 공간, Unicode offset 매핑) | `npm --prefix app test`, `typecheck` | 1회 통합 `a004365b2`·`1a61004c6`. 2회(clip-path `inset()` 판정) 통합. 작업자와 worktree 정리됨 |
| M | T5 | `app/src/main/index.ts`, `app/src/main/menuState.ts`, 그 테스트, 필요하면 preload 타입 | 없음 | Sonnet medium(기존 메뉴 패턴을 따르는 기계적 작업) | `npm --prefix app test`, `typecheck` | 통합 `c4c30bcf1`(1회, 작업자와 worktree 정리됨). renderer 연결은 B가 `App.tsx` `menuCommand`에서 한다. 실제 메뉴는 T6에서 확인한다 |
| B | T4, 메뉴 명령 renderer 연결 | 막대 컴포넌트, `App.tsx`, `styles.css`, `ds/controls.css`, `canvasTool.ts`, capture 제외, `forcedColors.test.ts` | A, M 통합 | Opus medium(Esc·IME·포커스·Following 등 상호작용 규칙이 많다) | `npm --prefix app test`, `lint`, `typecheck` | 통합 `2eb3968ed`·`854e08a9f`(1회). 통합 HEAD에서 conductor가 test 628 files·20,224건과 typecheck 통과를 확인 |
| B' | T6 | B와 같다(맞춤 수정) | B 통합 | Opus medium(B 작업자 후속) | runtime-test 기대값, design-sync | 통합 `a2947e8e4`·`0858d310e`·`c59465813`. 실제 앱 32항목 통과(native ⌘F·⌘G는 iframe·대화 입력란 포커스 모두 동작, 끝까지 찾기 1–23ms). design-sync가 forced colours 2건을 고쳤다. VoiceOver 미확인, 한국어 IME 실측은 남았다 |
| R | T7 리뷰 | 없음(보고만) | B' 통합 | Opus medium(여러 층에 걸친 diff) | 🔴 0 | 1회: 🔴 0, 🟡 3, ⚪ 6. 🟡 3건과 ⚪3·⚪5는 B 수정 라운드(`ctx_a4a0d8349602`)로 보냈다. ⚪1·⚪2·⚪4는 한계로 BACKLOG에 적었다. B 수정 `2b0e416aa`·`169ef9d42` 통합. R2: 🔴 0, 🟡 1(닫힌 details·`content-visibility: hidden` 안 글을 찾음), ⚪ 5. 🟡1과 ⚪1·2·4·5는 IME 실측 뒤 B 2차 수정으로 보낸다. ⚪3(빈 막대가 iframe 안 링크 뒤 남음)은 한계로 둔다 |
| D | T9 문서 승격, 초안 이동, `.doan/ds/` tile | `docs/`(features 제외), `.doan/` | B' | Opus medium(PRODUCT·ARCHITECTURE 판단 수준의 문장) | `doan check` 0 errors | 통합 `143f8b6d2`…`39289eb7f`(2회: 옮긴 초안의 trailing label 문구). conductor가 diff를 검토했고 `doan check` 오류 0을 확인 |
| — | T8, feature 디렉터리 삭제 | — | 전부 | conductor | `verify.mjs` PASS | 대기 |

## 겹침과 순서

- A ∥ M → 통합 → B → B' → R(수정은 소유 작업자) → T8 → T9 → PR
- `App.tsx`: B와 PR #538(sort-to-change-sidebar)이 겹칠 수 있다. #538이 develop에 들어가면 B 시작 전에 origin/develop을 merge한다.
