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
- 한국어 IME 조합처럼 foreground 입력이 필요한 확인은 사용자에게 넘기거나 BACKLOG에 적는다(lead 지시).

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort(이유) | 검증 | 상태 |
|---|---|---|---|---|---|---|
| A | T2, T3 | 새 순수 함수 모듈과 테스트, `app/src/renderer/viewport.ts`, `app/src/main/canvasScript.ts`, `app/src/renderer/canvasMessage.ts`, `app/src/renderer/CanvasController.ts`(각 테스트 포함) | 없음 | Opus medium(신뢰 경계, seq, 좌표 공간, Unicode offset 매핑) | `npm --prefix app test`, `typecheck` | 진행(`ctx_6011683138ce`, canvas-find-a) |
| M | T5 | `app/src/main/index.ts`, `app/src/main/menuState.ts`, 그 테스트, 필요하면 preload 타입 | 없음 | Sonnet medium(기존 메뉴 패턴을 따르는 기계적 작업) | `npm --prefix app test`, `typecheck` | 통합 `c4c30bcf1`(1회, 작업자와 worktree 정리됨). renderer 연결은 B가 `App.tsx` `menuCommand`에서 한다. 실제 메뉴는 T6에서 확인한다 |
| B | T4, 메뉴 명령 renderer 연결 | 막대 컴포넌트, `App.tsx`, `styles.css`, `ds/controls.css`, `canvasTool.ts`, capture 제외, `forcedColors.test.ts` | A, M 통합 | Opus medium(Esc·IME·포커스·Following 등 상호작용 규칙이 많다) | `npm --prefix app test`, `lint`, `typecheck` | 대기 |
| B' | T6 | B와 같다(맞춤 수정) | B 통합 | Opus medium(B 작업자 후속) | runtime-test 기대값, design-sync | 대기 |
| R | T7 리뷰 | 없음(보고만) | B' 통합 | Opus medium(여러 층에 걸친 diff) | 🔴 0 | 대기 |
| — | T8, T9 | 문서, `.doan/` | R | conductor | `verify.mjs` PASS, `doan check` | 대기 |

## 겹침과 순서

- A ∥ M → 통합 → B → B' → R(수정은 소유 작업자) → T8 → T9 → PR
- `App.tsx`: B와 PR #538(sort-to-change-sidebar)이 겹칠 수 있다. #538이 develop에 들어가면 B 시작 전에 origin/develop을 merge한다.
