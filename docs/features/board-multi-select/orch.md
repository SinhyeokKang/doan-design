# 보드 다중 선택 — orch

- 계획: [tasks.md](./tasks.md), 결정: [spec.md](./spec.md)·[design.md](./design.md)
- Orca run: `run_a02bd7729db9`
- 시작 hash: `8f7fadc4b` (develop `42fe0ffa0` canvas-find #541 위)
- 통합 branch: `feat/board-multi-select` (lead가 만들었다). PR은 develop 대상, 병합하지 않는다.
- T1(초안)은 끝났다. `.doan/canvases/00-upcoming/board-multi-select.html`은 사용자가 확정했고, 다시 그리지 않고 `/design-sync`에 쓴다.

## 모델 교차 (사용자 지시)

구현 batch는 Gemini 워커(Antigravity, agent id `antigravity`)가 한다. Neon은 effort medium까지, Hydrogen은 high까지다. conductor(Claude)는 batch 계획·리뷰·통합을 하고, 리뷰와 Gemini가 두 번 실패한 batch에만 Claude 워커를 쓴다. batch마다 구현 모델, 리뷰 지적 수(심각도별), fix 회차, 눈에 띈 점을 아래 'Gemini 기록'에 적고 PR 본문에도 옮긴다.

모델 id(`agy models`): `gemini-4-neon-medium`, `gemini-4-hydrogen-high`. `--effort`도 같은 값으로 넘기고 `launch.effective`를 확인한다.

## 결정 로그

- conductor 판단 — polite status는 지금 코드가 맞다고 본다. 여러 개가 남거나 여러 개에서 하나가 남는 목록 변화에서 'N selected'를 읽고, 모두 지울 때는 읽지 않는다('0 selected'는 의미가 없다). PRODUCT 문장과 초안 캡션을 이 동작에 맞춘다(T13 리뷰 🟡).

- 사용자 승인 — T11 eval 전에 실행 중이던 /Applications/Doan.app을 conductor가 `osascript`로 종료했다(real-state 확인 보호). T11은 Claude Sonnet high가 별도 worktree `bms-eval`에서 돌린다(`ctx_e774e450fce0`). 계정은 개인 계정으로 확인했다.

- conductor 판단 — 통합 HEAD(bbdbb34c6)에서 `go test ./...`가 `cli/internal/export`의 내보낸 page sha256 고정 테스트 두 개로 실패했다. B2·C가 viewer 번들을 다시 생성했지만 Go 테스트를 gate에 넣지 않아 놓쳤다. 번들 변경은 리뷰에서 viewer 동작에 영향이 없다고 확인했으므로, S가 design-sync를 마친 뒤 hash를 갱신한다(번들이 다시 바뀔 수 있어서).

- 사용자 지시 적용 — 2026-12-06 Gemini 5시간 한도(`Individual quota reached`, 약 2시간 뒤 초기화)로 C·D 워커가 함께 멈췄다. 두 dispatch를 `worker-stop`으로 닫았다. D fix 1회차는 Gemini가 남긴 미커밋 테스트 수정부터 Claude Sonnet high가 이어 간다. C는 커밋 세 개까지 끝내고 마지막 gate 중에 멈췄으므로 구현은 Gemini 몫으로 기록하고, gate는 conductor가 돌리며 리뷰는 Sonnet high가 한다. 이후 남은 구현·fix(C fix, `App.tsx` 연결, S)는 Claude 워커가 한다.

- 사용자 지시 — Gemini의 5시간 사용 한도가 차면 남은 구현·fix를 Claude 워커(Opus medium 또는 Sonnet high)로 넘긴다. 워커가 한도 오류로 멈추면 그 batch를 같은 worktree에서 Claude 워커로 이어 가고, 기록 표에 전환 시점을 적는다.

- conductor 판단 — C는 `App.tsx`를 고치지 않고 `InspectorColumn`이 단일·묶음 요청을 모두 받게 둔다. `App.tsx`(inspectCall 타입, `state.selections` 전달)와 preload `inspect` 좁히기는 D 통합 뒤 conductor가 C에게 다시 보낸다. 초안의 `.doan-insp-text.mixed` 한 줄은 C가 `styles.css`에 더한다.

- conductor 판단 — polite status는 spec 결정 11대로 목록이 바뀔 때마다 'N selected'를 읽는다. 개수가 같은 대체(결정 4)도 읽는다. 초안 `toasts`의 주석 "whenever the count changes"는 T13에서 결정에 맞춘다(B2 리뷰 🟡3).
- conductor 판단 — B2 fix 1회차에서 `canvasScript.ts`를 B2 소유에 더했다. 선택 노드·자손 위 Option 측정 숨김은 노드 관계를 아는 canvas script에서만 판정할 수 있다. B1은 통합이 끝났다.

- conductor 판단 — B2가 물어 와 `chipField.ts`·`ComposerParts.tsx`·`DockedComposer.tsx`(여러 chip 한 번의 ⌘Z, multi-drop)와 `frameLabels.ts`(선택된 label 모두 강조)를 B2 소유에 더했다. 다른 batch가 이 파일을 쓰지 않는다.

- 사용자 확정 — `doan active` v14 응답이 64 KiB를 넘으면 가장 먼저 고른 항목부터 빼고 마지막 항목은 남기며, 뺀 개수를 `omitted`로 싣는다(A 리뷰 🟠1). design.md '형식 변경'에 반영했다.
- conductor 판단 — 묶음 inspector 읽기는 PoC 조건과 같게 한 session 안에서 동시에 보낸다(A 리뷰 🟡1, PoC 780 ms 동시 vs 991 ms 순차).

- conductor 판단 — PoC 결과로 design.md를 바꾸지 않는다. 32개 묶음 읽기는 300 ms를 넘어 'Reading styles'가 뜨지만, 초안 `inspector-mixed`에 이미 그 상태가 있다. 증거는 conductor `.scratch/board-multi-select/`에 복사했다.

- conductor 판단 — T0 PoC도 Gemini(Hydrogen high)에게 준다. 앱을 띄워 재는 단계라 판단보다 단계가 많다. 사용자가 Gemini의 작업을 보고 싶어 한다.
- conductor 판단 — T0과 A를 함께 시작한다. A의 schema·CLI·eval은 PoC와 무관하다. PoC 3(묶음 inspector 읽기)이 어긋나면 A에 fix를 보낸다.
- conductor 판단 — batch 사이 계약: preload `setSelection(selections: Selection[])`(빈 배열이 clear)와 묶음 inspector 요청 `selectors: string[]`(1–32)은 A가 만들고, B2·C가 쓴다. 상한 32는 한 곳에서 export해 쓴다(ARCHITECTURE 'Caps').
- conductor 판단 — wave 3에서 `App.tsx`는 D만 고친다. C가 `App.tsx`를 고쳐야 하면 deferred로 남긴다(같은 파일 병렬 금지).
- conductor 판단 — 리뷰는 batch마다 Claude 워커가 `/code-review`로 한다(Opus medium, C·D는 Sonnet high). T10은 이 리뷰들과 S 뒤 통합 리뷰로 채운다.
- conductor 판단 — T11(agent-eval·control-eval 부분 회차), T12(`/verify --eval`), T13(문서 승격·초안 이동·feature 디렉터리 삭제)은 conductor가 한다. 측정·게이트·문서라서 batch 코드가 아니다.

## Batch 표

| batch | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| P0 | T0 | `.scratch/runtime-test/board-multi-select-poc/`만(시험 코드는 커밋하지 않는다) | — | Hydrogen high: 실제 앱 측정, 단계가 많다 | 측정 JSON, design.md 'PoC 의존' 1–3 판정 | 완료 — 세 항목 통과, worktree 제거 |
| A | T2, T3 #12, T5 | `schema/**`, `cli/**`(skill.md 포함), `eval/lib/**`, `app/src/formats/**`, `app/src/main/{runtime,inspector,senderAllowed,controlTools,controlOperations}.ts`, `app/src/main/index.ts`의 `selection:set`·`inspect:get` 부분, `app/src/main/conversation/prompt.ts`, `app/src/preload/index.ts` | — | Neon medium: 프로토콜 버전·credential·CLI 하위 호환이 걸린 cross-component | `go test ./...`, `go vet ./...`, `npm --prefix app test`, `node --test 'eval/**/*.test.ts'`, `node eval/run.ts --self-test` | 통합 완료 (fix 1회) |
| B1 | T3 #1·2·10, T4 | `app/src/main/canvasScript.ts`(+test), `app/src/renderer/canvasMessage.ts`(+test), `app/src/renderer/selection.ts`(+test) | P0 | Neon medium: canvas script 이벤트·seq 경쟁, postmortem 함정이 많다 | `npm --prefix app test`, typecheck, lint | 통합 완료 (fix 1회) |
| B2 | T3 #3·4·5·8·9·11, T6, T7 | `CanvasController.ts`, `App.tsx`, `bubbleItems.ts`, `BubbleAdd.tsx`, `boardMenu.ts`, `BoardContextMenu.tsx`(export 제외), `measure.ts`, `zoomControl.ts`, `prototypePlay.ts`, `canvasChip.ts`, `canvasChipDrag.ts`, `selectionDrag.ts`와 그 테스트 | A, B1 | Neon medium: renderer 전반, 상태 경쟁과 undo | `npm --prefix app test`, typecheck, lint | 통합 완료 (fix 1회) |
| C | T3 #6·7, T8 | `InspectorPanel.tsx`, `inspectorRows.ts`, `inspectorReads.ts`와 그 테스트 (`App.tsx` 금지) | A, B2 | Hydrogen high: 합치기 규칙이 명확하고 단계가 많다 | `npm --prefix app test`, typecheck | 리뷰 🔴0 🟠1 🟡4 ⚪5 (Sonnet) → fix 1회(Claude Sonnet high, `App.tsx` 연결 포함) → 통합 완료 |
| D | T3 #13, T8b | `boardExport.ts`, `BoardContextMenu.tsx` export 부분, `boardMenu.ts` webp 항목, `app/src/main/canvasExport.ts`와 main의 저장 IPC, `App.tsx` | B2 | Hydrogen high: 규칙이 정해진 파일 쓰기·토스트 | `npm --prefix app test`, typecheck | 통합 완료 (fix 1회, Claude Sonnet) |
| S | T9 | 고친 코드(design-sync 범위), `docs/design/canvas.md` | A–D 통합 | Gemini 한도로 Claude Opus medium: 실제 앱 확인과 실측 맞추기 | spec 완료 조건 1–18 표·스크린샷, 단일 선택 회귀 없음 | 완료 — 1–18 PASS(13 폴더 sheet·8 OS drop은 seam으로만 확인, 미검증), 구현 수정 없음, export hash 갱신 → 통합 |

리뷰: A·B1·B2·S → Claude Opus medium, C·D → Claude Sonnet high. 🔴/🟠 0까지 owner에게 fix를 보낸다.

## 파일 겹침과 순서

- wave 1(병렬): P0, A
- wave 2: B1 (P0 결과 뒤, A와 파일이 겹치지 않는다)
- wave 3: B2 (A·B1 통합 뒤, `App.tsx`·`CanvasController.ts`·`boardMenu.ts`)
- wave 4(병렬): C, D (B2 통합 뒤, `App.tsx`는 D만)
- wave 5: S → T10 통합 리뷰 → T11 → T12 → T13

모든 tasks.md 항목이 한 행에 있다: T0→P0, T1 완료, T2→A, T3 #1·2·10→B1, #3·4·5·8·9·11→B2, #6·7→C, #12→A, #13→D, T4→B1, T5→A, T6·T7→B2, T8→C, T8b→D, T9→S, T10→리뷰, T11·T12·T13→conductor.

## Gemini 기록

| batch | 구현 모델 | 리뷰 지적(🔴/🟠/🟡/⚪) | fix 회차 | 눈에 띈 점 |
|---|---|---|---|---|
| P0 | Hydrogen high | 리뷰 없음(측정만) | 0 | 36-frame 격리 앱에서 Playwright `_electron` probe를 직접 짜서 `app/runtime/`의 real-state 가드까지 썼다. 시험 코드를 patch로 남기고 되돌렸다. ⇧-클릭 trusted·텍스트 확장 없음, 32개 다시 그리기 ≤1.1 ms(reload reanchor 8.9 ms), 32개 묶음 읽기 991 ms 순차·780 ms 동시(2 s 안, 300 ms 'Reading styles' 기준은 넘는다). design.md 줄 번호가 canvas-find 뒤 `:1604`→`:1902`로 옮겨진 것도 짚었다. |
| B1 | Neon medium | 🔴0 🟠1 🟡1 ⚪5 (Opus) | 1 | TDD 순서를 지키고 소비자를 건드리지 않으려 호환 export를 스스로 남겼다. 🟠는 일부 노드만 사라진 layout을 renderer에 알리지 않은 프로토콜 구멍, 🟡는 handoff가 'Verified'라 적은 동작 4개에 테스트가 없던 것(과장). 범위 밖의 단일 클릭 Hand 가드 변경(⚪3)도 있었다. fix 1회에 모두 고쳤다. |
| A | Neon medium | 🔴0 🟠1 🟡1 ⚪6 (Opus) | 1 | Go·TS·schema·eval을 넘나드는 45개 파일을 한 번에 냈고 여섯 gate를 모두 통과시켰다. schema는 '마지막 항목만 html'을 길이별로 나열해 1,968줄이 됐다(리뷰는 2020-12에 다른 방법이 없어 수용). 🟠는 64 KiB 테스트가 ASCII 입력으로만 상한을 재 design.md의 추정을 그대로 따른 것, 🟡는 PoC가 동시 처리로 잰 묶음 읽기를 순차로 구현한 것. fix에서 late-cleanup 가드를 빼면 테스트가 red가 되는지도 직접 확인했다. |
| C | Hydrogen high (gate 중 한도) | 🔴0 🟠1 🟡4 ⚪5 (Sonnet) | 0 (fix는 Claude) | `App.tsx`·`styles.css`·viewer 번들처럼 소유 밖 파일이 필요할 때마다 먼저 물었다. 마지막 gate에서 renderWindow 픽셀 테스트가 창 포커스 때문에 흔들리자 코드 문제가 아니라고 보고 그 파일만 다시 돌리던 중에 한도에 걸려 handoff를 쓰지 못했다. 순수 로직은 초안과 모두 맞았다. 🟠는 의도한 `App.tsx` 보류, 🟡는 이중 타입 캐스트, 연결 뒤 죽는 갈래, 헤드 N과 tooltip N 불일치, 같은 인스턴스 펼침 테스트 부재. |
| S | Claude Opus medium (Gemini 한도) | T10 통합 리뷰(Opus): 🔴0 🟠0 🟡3 ⚪5 | 0 | 격리 앱에서 34-frame fixture를 만들어 1–18과 추가 5행을 모두 확인했다. NSOpenPanel과 OS drag-drop은 seam으로 대신하고 미검증이라 분명히 적었다. |
| D | Hydrogen high → fix는 Claude Sonnet high | 🔴0 🟠0 🟡5 ⚪6 (Sonnet) | 1 (Claude) | 첫 구현에서 새 IPC 채널 대신 기존 `board:exportWebp`를 overload해 `senderAllowed.ts`를 건드리지 않았고, 초안 문구를 정확히 맞췄다. 리뷰는 막을 것이 없었고 🟡는 폴더 밖 쓰기를 이름 규칙에만 기대는 점, 쓰이지 않는 함수 갈래와 그걸 고정한 테스트, 선택적 `chooseFolder`였다. fix 1회차 도중 한도로 멈춰, 미커밋 테스트 수정을 Claude가 이어 받아 마쳤다. |
| B2 | Neon medium | 🔴0 🟠1 🟡3 ⚪4, 누락 1 (Opus) | 1 | 소유 밖 파일 4개가 필요하다고 먼저 물어 왔다. 범위에 비해 diff가 작았고(940줄), 리뷰가 항목별 표로 본 결과 결정 16의 '선택 노드 안에서는 재지 않음'만 빠졌다. `measureTarget`·`contextKeeps`처럼 만들고 테스트만 하고 부르지 않는 함수가 있었고, handoff의 'Open questions: None'은 틀렸다. fix 1회에 모두 고쳤다. |

## 리뷰에서 B2로 넘길 것

- B1 ⚪1: `refused` 메시지가 호환 필드 `target: null`을 싣는다. B2는 `refused` 판정을 `target === null`(anchorLost) 판정보다 먼저 둔다.
- B1 ⚪4: `SelectionList`·`selectionList`·`lastSelection` 중 B2가 쓰지 않는 표현은 지운다.
- A ⚪4: main은 목록의 단일 root만 강제하고 단일 canvas는 강제하지 않는다. 다른 canvas로 가면 목록을 지우는 규칙을 renderer가 지키는지 B2 리뷰에서 확인한다.
- A deferred: preload `setSelection`·`inspect`의 호환 overload를 B2(·C)가 소비자를 옮긴 뒤 좁힌다. renderer 쪽 `doan_get_view`·`doan_change_selection`(`parent` clear)·`doan_get_element_tree`(마지막 선택의 frame) 처리와 canvas 전환·Hand·Picker의 `setSelection([])`는 B2 몫이다.
- B1 ⚪5: renderer가 ⇧를 app 상태에서 다시 보낸다면 pointer 이벤트에서도 `shiftKey`를 갱신한다(postmortem 2026-11-26).

- D ⚪6: ARCHITECTURE §3 'Writing'("the app writes only the file chosen in its own save panel")과 §7 'Board exports'를 폴더 쓰기, `board:exportWebp`의 `targets` overload, `board:exportRunning`의 `progress`에 맞춰 T13에서 고친다.

- S: 13의 macOS 폴더 sheet와 8의 실제 OS drag-drop은 미검증이다. 둘 다 foreground 조작이 필요해 사용자에게 넘긴다(memory 'Blocked checks go to the user').

- T10: 통합 리뷰 🔴0 🟠0 🟡3 ⚪5. 🟡1(일부 유실 `select`를 사람 클릭으로 읽음)·🟡2(쓰이지 않는 과도기 호환 표면)와 ⚪1·2·3·5는 Claude Sonnet high refactor(`ctx_824d9a56478f`, worktree `bms-r10`), 🟡3(`docs/design/canvas.md` 세 줄)은 T13에서 conductor가 고친다.

- T11: agent-eval R8e·R13b는 두 에이전트 모두 직전과 같은 partial(나빠지지 않음). control-eval C3b·C3c는 pass/pass로 같다. C4는 claude가 직전 pass에서 fail이 됐지만, `doan_get_view`의 `selection: null, selections: []`만 보고 바르게 선택을 요청했는데 check가 `frame`/`element` null이나 `no_selection` 결과만 알아보는 scenario 결함이다(새 scenario id가 필요하다, 이 feature 범위 밖). codex C4는 직전과 같은 fail(U-077 재발). C3는 C3c가 대체해 돌리지 않았다. 다중 선택을 다루는 scenario는 없다.

- T13: 문서 승격 리뷰(Sonnet) 🔴0 🟠0 🟡5 ⚪6 → fix 1회(Claude Opus medium) → 통합(문서 커밋 12개, 마지막 db733774e).

## 통합 기록

| batch | 통합 hash | 비고 |
|---|---|---|
| A | df4c7da85, 0b1570a3d, 007a1e44e | cherry-pick 충돌 없음. A+B1 HEAD(bba34876c)에서 go test·vet, typecheck, lint, vitest 628 files·20,645 tests, eval 테스트, eval self-test PASS(55)를 conductor가 확인했다. worker terminal 해제, worktree `bms-a`는 C가 끝날 때까지 남긴다. |
| B1 | 8683f3c97, 95f8351b0, f0bcaa054 | cherry-pick 충돌 없음. worktree `bms-b1`과 branch는 B2 통합 뒤 지웠다. |
| T11 기록 | 2개(rounds-2026-12.md, USABILITY-EVAL.md) | Claude Sonnet high, 측정 sha 01d232b0f, runner exit 0, real-state 8 pass. |
| T10 refactor | 7개, 마지막 01d232b0f | Claude Sonnet high. 🟡1 fix(일부 유실 `select`에 `answer: "kept"`), 과도기 호환 표면 제거. 통합 HEAD 01d232b0f에서 conductor가 go test·vet, typecheck, lint, viewer 확인, vitest 629 files·20,720 tests, eval 테스트, self-test PASS를 확인했다. |
| S | b6ab631ef, da3bc9504, 327e7366e, a4420f70d | ghost 테스트, export hash 10개 갱신(viewer 동작 영향 없음 확인), `docs/design/canvas.md`·`docs/DESIGN.md`. 증거는 conductor `.scratch/board-multi-select/S/`. |
| D | 948615bc5, 02d07e674, 0130ad73e | cherry-pick 충돌 없음, typecheck 통과. fix 1회차는 Gemini 한도로 Claude Sonnet high가 했다(vitest 20,700 tests, lint 통과 보고). |
| C | 02f4c46f6, 2c238ccd8, a98f8381a | cherry-pick 충돌 없음. C worktree에서 conductor가 typecheck, lint, `viewerInspect --check`, vitest 628 files·20,689 tests를 확인했다. fix 1회차 38800a0df(`App.tsx` 연결, 과도기 타입 제거, preload `inspect` 묶음만)를 더했다. |
| B2 | d4ecdc791, f2970fc9b, ffef3ed83, ef1bda757, 8495958ba | cherry-pick 충돌 없음. typecheck, `viewerInspect --check`, lint, vitest 628 files·20,676 tests를 conductor가 확인했다. worktree `bms-b2`는 S가 끝날 때까지 남긴다. |
