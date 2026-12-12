# project-thumbnail — orchestrate

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 hash: `49fa7fd9d` (develop 기준 `feat/project-thumbnail`)
- 통합 branch: `feat/project-thumbnail` → PR → develop (lead가 merge)
- 병렬 feature: canvas-docs(`feat/canvas-docs`), frame-hierarchy(`feat/frame-hierarchy`). 겹치는 파일: `cli/internal/cli/skill.md`(셋 다), `app/src/main/controlTools.ts`(셋 다), `cli/internal/export/`(canvas-docs). 둘 중 하나가 merge되면 D·E 전에 `origin/develop`을 merge한다(rebase·force push 없음).
- lead mail: `term_270ab13c-ad2b-4436-94cb-2459f636322b`(옮김)
- 결정 경로: 제품·범위·구현 질문은 lead에게 mail(선택지와 추천). 사용자에게는 PRODUCT·ARCHITECTURE가 이미 정한 것 바꾸기, 확정 draft에서 보이게 벗어나기, 실제 계정·sign-in·실제 기기 상태만 묻는다. 문서로 답이 분명하면 묻지 않고 정한 뒤 보고에 적는다 — lead 지시
- 작업자: Claude만(Opus ≤ medium, Sonnet ≤ high). model family 교차 없음.

## 결정 기록

| 질문 | 결정 |
|---|---|
| task 1(draft) | 완료(`b9d1a739b`, design.md). 다시 하지 않는다 — lead 지시 |
| Go 순수 함수 위치 | 작업자가 `cli/internal/` 아래 새 package로 정한다 — conductor 판단, design.md가 위치를 정하지 않음 |
| ConfigBridge 썸네일 플래그와 Project Settings 쓰기 IPC | B가 맡는다(main 쪽). C는 그 IPC를 부른다 — conductor 판단, 파일 소유 분리 |
| 앱 제어 경로 검증(task 5 일부) | D가 맡는다(`controlTools.ts`·`controlAttachments.ts`와 함께) — conductor 판단 |
| 끌기 판정·ImageWell 상태 순수 함수(task 5 일부, design 6·7) | C가 맡는다(renderer) — conductor 판단 |
| DS canvas 이미지 변형·`docs/design/project.md` 측정값(task 14 일부) | C가 `/design-sync`와 함께 한다 — conductor 판단 |
| NOTICE 범위 | 새 Third-party software 절에 CLI가 링크하는 Go 모듈 전부를 적는다(`go version -m`). PR 본문에 기존 누락도 닫는다고 적는다 — lead 결정 |
| `mainEmpty` 비활성 문구 | 경로 없는 "Doan can't find the main checkout, so you can't add a project image." design.md·PRODUCT 승격에 적는다 — lead 결정 |
| 실행 때 빈 타일(R-C 🟡2) | (a) 받아들이고 design.md 한계에 적는다. T가 냉시동·프로젝트 5개로 빈 칸 시간을 재고, 200 ms 넘으면 이 PR에서 (b)(main이 마지막 이미지 유무를 userData에 기억)로 바꾼다. 아니면 PR 본문에 수치 — lead 결정 |
| guide 용량 | guide 전체를 한 번 압축해 약 200 토큰을 비운다(별도 커밋, 같은 뜻·조건 유지, 글자 고정 테스트 함께 수정). 한도는 올리지 않는다. 바뀐 부분을 읽는 `/agent-eval` 시나리오를 돌리고 PR 본문에 적는다. 이 PR을 먼저 merge할 수 있게 빨리 연다 — lead 결정 |
| 앱 대화에서 CLI 경로(U-082) | (a) ARCHITECTURE의 CLI 우선 순서대로 맞다. C16은 두 경로 모두 통과. PRODUCT에 경로 범위는 제어 도구에만 있다고 적는다(CLI는 다른 `doan config` 경로 플래그처럼 주어진 경로를 받는다). Codex 판정 거절은 읽기만으로 조사하고, 코드 원인이면 `fix(eval):`로 고쳐 판정만 다시 돌림, 계정 문제면 손대지 않고 lead에 — lead 결정 |
| task 14의 "디렉터리 삭제 확인" | `test ! -d docs/features/project-thumbnail` — conductor 판단 |

## Batch

| Batch | 항목 | 파일 소유 | 선행 | model·effort (이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| A | task 2·3 (Go 순수 함수, `doan config --thumbnail`) | `cli/internal/<새 package>/`, `cli/internal/cli/config*.go`·테스트, `go.mod`·`go.sum`, `NOTICE` | 없음 | Opus medium (이미지 디코딩·EXIF·원자적 쓰기·Windows rename, 틀리면 데이터 손상) | `go test ./...` · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...` | 통합(`2976afcf6`..`6bbf27977`), fix 1회 |
| B | task 5(root·main 파일 판정) · 6 + ConfigBridge 플래그·쓰기 IPC | `app/src/main/**`(`controlTools.ts`·`controlAttachments.ts`·`exportViewer*` 제외), `app/src/preload/**`, 공유 타입 | 없음 | Opus medium (감시 re-arm·symlink·IPC 경계, postmortem 다수) | `npm --prefix app test` · `npm --prefix app run typecheck` · `npm --prefix app run lint` | 대기 |
| C | task 8·9·10 + 끌기 판정·ImageWell 상태 함수, DS canvas 이미지 변형, `docs/design/project.md` | `app/src/renderer/**`(`controlDispatch` 부분 제외), `App.tsx`, `contextMenu.tsx`, `styles.css`, `.doan/ds/06-shell/project-thumbnail.html`, `docs/design/project.md` | B 통합 | Opus medium (상태가 많은 UI, 접근성·포커스·끌기) | `npm --prefix app test` · typecheck · lint · `/design-sync` 보고서 | 대기 |
| D | task 7 + 앱 제어 경로 검증 | `app/src/main/controlTools.ts`, `controlAttachments.ts`, `projectSettingsRules.ts`, `ProjectSettingsPage.tsx`의 controlDispatch | C 통합, develop merge 확인 | Opus medium (경로 범위·withheld·TOCTOU, 보안 경계) | `npm --prefix app test` · typecheck | 대기 |
| E | task 4 · 11 (guide 한 줄, export crumb) | `cli/internal/cli/skill.md`·`skill_test.go`, `cli/internal/export/**`, `cli/internal/cli/export.go`, `app/src/main/exportViewer.test.ts` | A 통합, develop merge 확인 | Sonnet high (digest 고정·placeholder, 판단보다 단계) | `go test ./...` · `npm --prefix app test` | 대기 |
| R-* | batch마다 독립 `/code-review` | 보고만 | 해당 batch | Opus medium (경계·보안 판단) | 🔴 0 | — |
| T | task 12 `/runtime-test` | `.scratch/` probe | 전부 통합 | Opus medium (여러 worktree·감시 상태 확인) | probe exit 0, 스크린샷 | 대기 |
| V | task 13 eval 시나리오·round | `eval/**`, `docs/usability-eval/`, `docs/USABILITY-EVAL.md` | D·E 통합 | Opus medium (새 시나리오 설계) | 두 self-test PASS, round 기록 | 대기 |
| Z | task 14 문서 승격·draft 이동 | PRODUCT·ARCHITECTURE·DESIGN·BACKLOG, `.doan/canvases/` 이동 | 전부 | conductor | `doan ls`·`doan check`, `verify.mjs --eval` | 대기 |

## 겹침과 순서

- 1차 병렬: A ∥ B (Go와 app main, 겹침 없음).
- 2차: C (B의 IPC·폴더 목록 모양에 기댄다).
- 3차 병렬: D ∥ E (겹치는 batch는 마지막. `ProjectSettingsPage.tsx`는 C 뒤라 D와 겹치지 않는다).
- 그 뒤 T, V, Z.

## 실행

- Run `run_c23c8111a0d0`
- A: dispatch `ctx_d6568ad9d69c`, worktree `pt-a`, Opus medium (launch 확인)
- B: dispatch `ctx_a25ff19f7eb2`, worktree `pt-b`, Opus medium (launch 확인)
- A 완료: `b74677cae`·`72732924b`·`5b50a5071`·`c5dded02a`. 계획과 다른 점: 임시 파일은 1분 넘은 것만 지움, EXIF 회전은 자르기 뒤, 새 오류 코드 `thumbnail_write_failed`·`image_*`(exit 1). 문서 승격 때 DIRECTORY.md·ARCHITECTURE 의존성 줄.
- R-A: dispatch `ctx_ef1ec884c524`, Opus medium
- R-A: 🔴0 🟡3 ⚪7(`.scratch/review-A.md`). 결정(conductor, ARCHITECTURE §12·design.md 근거): `image_*`·`thumbnail_unavailable` exit 2, `thumbnail_write_failed` exit 1. root 이유 셋 유지·바로잡기. FIFO 거절, Windows 공유 위반 재시도, testdata 라이선스 표기. ⚪2·⚪4는 design.md 한계에 적음. fix round 1: dispatch `ctx_a34fd0c58516`
- A 통합: `2976afcf6`..`6bbf27977`(9 commits). 통합 HEAD에서 `go test ./...`·`go vet ./...`·Windows vet PASS. B에 바뀐 root 규칙과 CLI 계약을 알림
- A 정리: 작업자 release, `pt-a` worktree·branch 삭제. handoff는 `.scratch/handoff-A.md`
- B 완료: `7680c48d1`·`9ff497e76`. 계획과 다른 점: 썸네일 root마다 감시 하나(메인 등록 여부와 무관), `watch.ts`가 썸네일 이름을 무시, 쓰기는 `config:write` 위 `writeProjectImage`. 남은 것: `mainEmpty` 문구(lead에 질문), 부모 폴더까지 없는 하위 root는 다음 다시 읽기 때 감지. R-B: dispatch `ctx_bc00dffcb295`
- R-B: 🔴0 🟡2 ⚪6(`.scratch/review-B.md`). 🟡 둘 고침(fix round 1), 하위 root 부모 없음·Windows 핸들은 design.md 한계에 적음, 끌어놓은 UNC 경로는 받는다(design.md '끌어놓기')
- B 통합: `4515d2dc6`·`39772b346`·`99f2f5eb8`(fix 1회). 작업자 release, `pt-b` worktree·branch 삭제. handoff는 `.scratch/handoff-B.md`
- C 시작: dispatch `ctx_5dabebaa61f8`, worktree `pt-c`, Opus medium, base `99f2f5eb8`
- B 통합 HEAD(`99f2f5eb8`) gate: typecheck·lint PASS, `npm --prefix app test` 22028/22029 — 실패 둘(`ConversationThread.lists.dom` app close timeout, `quickOpen` 성능 측정)은 부하 flake로 따로 돌려 74/74 PASS. B가 건드리지 않은 파일
- C 완료: `e5f3e039c`..`2d75e79ad`(8 commits, design-sync 216행, 남은 10행은 표본 데이터 차이로 기록). D로 넘길 것: controlDispatch가 ImageWell 작업 중(`imageWork`)에도 거절해야 함. R-C: dispatch `ctx_8f9162e8cd93`
- E 시작: dispatch `ctx_a6c8d7624c7f`, worktree `pt-e`, Sonnet high. 형제 feature는 아직 PR 없음(develop merge 불필요)
- R-C: 🔴0 🟡2 ⚪5(`.scratch/review-C.md`). 🟡1·⚪1 고침(fix round 1), `unavailable` 문구 재사용은 받아들이고 design.md에 적음, 🟡2(실행 때 빈 타일)는 lead에 질문(추천: 받아들이고 runtime-test에서 잰다). ⚪3(실제 Finder 끌기 MIME)은 T 항목
- C 통합: `146ee374d`..`2287031ba`(9 commits, fix 1회, 전체 app test 22100 PASS — 작업자 보고). 작업자 release, `pt-c` 삭제, design-sync 증거는 `.scratch/design-sync/`
- D 시작: dispatch `ctx_b9d6a8dee89a`, worktree `pt-d`, Opus medium. 형제 feature 아직 PR 없음
- E 질문: guide 한도가 이미 꽉 참 → doan config 항목 주변의 같은 뜻 군더더기만 줄여 자리 마련(한도 유지), export 주석이 출력에 들어가 digest가 바뀜 → 주석만 다르다는 확인(옛 주석→옛 digest)으로 새 digest 받아들임 — conductor 판단
- E 완료: export `86ecf440b`, guide `53cf5184f`(guide 한도 35 토큰 초과로 빨강). guide 커밋은 lead 결정까지 통합하지 않음(lead에 질문: 추천 guide 전체 압축 한 번). R-E(export만) 시작
- G 시작(guide 압축): dispatch `ctx_4044eba97a89`, worktree `pt-e`, Opus medium(eval 시나리오가 인용하는 문장을 지켜야 하는 판단). E 작업자 release
- develop merge: PR #617(hold-Z zoom) → `26e54c73d`(충돌 없음). E export 커밋은 #617의 viewer·digest와 겹치므로 G가 rebase하며 맞춘다
- R-E: 🔴0 🟡1 ⚪3. 🟡1(메인의 `.doan`이 링크면 export가 바깥 PNG를 넣음) 고침 — G의 후속 작업. digest 변경은 받아들임
- merge 뒤 HEAD: `viewerInspect --check`·`go test ./cli/...`·typecheck PASS
- G 완료: `ddf7e83d2` guide 압축(최악 5760→5553, 썸네일 줄 포함 5591, 여유 169). `TestSkillGuideOpenCommand` 고정 5개 제거(CLI nextSteps가 같은 문장을 낸다는 근거). eval 후보 O1·O2·O4·R8e·R13b·W6b·W12·W13·W25. 후속: rebase + export 🟡1(dispatch `ctx_cb97f85ced1b`). R-G: dispatch `ctx_6055014bf793`
- 사용량 한도로 멈춘 지점(다음 세션이 여기서 잇는다):
  - D 완료(미통합): `pt-d`의 `9cbdebb23`·`07df338d9`·`7bbbb6632`, 전체 app test 22205 PASS(작업자 보고). `controlOperations.ts`를 최소로 고침(소유 밖), begin과 CLI 읽기 사이 틈은 deferred. 독립 리뷰 아직 안 함.
  - E/G(미통합): `pt-e`를 `feat/project-thumbnail` 위로 rebase함. export·guide 줄·guide 압축·`f661c7bbe` fix(export, `.doan` 링크 거절). 전체 Go gate·viewerInspect·exportViewer 566 PASS(작업자 보고).
  - R-G: 🔴0 🟡2(`.scratch/review-G.md`): `inspection_stale` 회복 문장과 `(changed args: request_conflict)` 제거를 되돌려야 함 → G에 fix 보내기. 권장 eval: O1·O2·O4·O5·O6·R8e·R13b·W6b·W7·W8·W9·W12·W13·W25.
  - 남은 것: G fix → D 리뷰 → D·E/G cherry-pick 통합 → `/verify --eval` → T(runtime-test, 빈 칸 200 ms 측정 포함) → V(agent-eval·control-eval) → Z(문서 승격·draft 이동) → push·PR·lead mail.
- 재개: G fix round(review-G 🟡2) dispatch `ctx_cb1d8bdf08ff`, R-D dispatch `ctx_aef508922682`
- E/G 통합: `7856dd852`(압축)·`fccad57a3`(fix)·`681132ee2`(썸네일 줄)·`63e3b531d`(export)·`00b994b00`(fix). guide 최악 5650/5760. 통합 HEAD에서 Go test·vet·Windows vet·viewerInspect PASS. eval 시나리오: O1·O2·O4·O5·O6·R8e·R13b·W6b·W7·W8·W9·W12·W13·W25
- `pt-e` 정리(작업자 release, worktree·branch 삭제). V1(agent-eval) 시작: worktree `pt-v1`, Opus medium
- R-D: 🔴0 🟡0 ⚪4(`.scratch/review-D.md`). ⚪3·⚪4 고침(fix round 1), ⚪1 TOCTOU·⚪2는 design.md 한계(TOCTOU는 문서 승격 때 BACKLOG), `controlOperations.ts` admit 훅 받아들임 — conductor 판단
- D 통합: `aba350f5b`·`1f7f439ac`·`a43f6fa82`·`10678870e`(fix 1회). `pt-d` 정리. 모든 코드 batch 통합 끝. 통합 HEAD에서 `/verify --eval` 실행 중
- `/verify --eval` 1차: platform-guard 실패(`controlImagePath.ts`가 posix를 직접 씀) → D2 fix(Sonnet medium, `pt-d2`). 나머지 단계는 platform-guard 앞까지 PASS
- T(runtime-test, `pt-t`)·V2(control-eval, `pt-v2`) 시작, Opus medium
- 통합 HEAD(`c1b0ad881`) 검증: verify는 app-test까지 PASS(실패 1건 `playSession.pixels` 부하 flake, 따로 32/32), 그 뒤 단계 따로: 두 self-test PASS(55·20 시나리오), build PASS, eval 테스트 822 중 8 실패 — `--thumbnail` 플래그 표 2건(V1이 고침), `socket-pipe.json` 1건(develop에도 있음, lead에 알림), 나머지 5건은 real-state 10 s·120 s 시간 초과로 동시 작업자 부하(재확인 필요)
- socket-pipe: 이 PR에서 별도 `fix(eval):` 커밋으로 고친다 — lead 결정. V1에 맡김
- V2 완료: C16·C17 추가, round `control-eval-project-image-261212{,b,c}` 기록, U-082. lead에 질문: 앱 대화 에이전트가 `doan config --thumbnail`을 쓰는 것(추천: ARCHITECTURE CLI 우선 규칙대로 받아들임), Codex 판정 모델 거절로 Claude run 판정 불가
- V2 후속: C16 두 경로 통과, U-082 닫음(`be53c0569`·`2a4b41bfb`·`fea0a596d`). 판정 거절은 계정 문제(개인 ChatGPT 구독 2026-12-10 종료, free plan에서 `gpt-6.2-sol` 거절) — 바꾼 것 없음, lead에 알림(사용자 판단)
- Z(문서 승격) 시작: worktree `pt-z`, Opus medium. 판단(정해진 문서 규칙대로 결론을 정확히 옮기기)이 필요해 Opus
- T 완료: probe exit 0, 51 확인 PASS, real-state PASS(`.scratch/handoff-T.md`). 냉시동 15회 중 1회가 200 ms 초과(첫 냉시동, 다섯 프로젝트 284–484 ms) → lead 기준대로 (b)로 바꿈. Config error worktree가 이미지 대신 첫 글자(spec 5 결함). 둘 다 H(dispatch `ctx_de915927ff2d`, `pt-h`, Opus medium). develop에도 있는 `.app-shell` 누적은 lead에 알림. 미확인: 실제 Finder 끌기, 네이티브 파일 선택 창, Missing·Not set up, Windows
- Z 통합: `f7a35d70a`..`4d31f2aa1`(8 commits, draft `02-projects/`로 이동, `doan check` errors 0). V2 통합(6 commits, self-test PASS 22). `pt-z`·`pt-v2` 정리, 증거는 `.scratch/evidence/`. `pt-t`는 H가 probe를 쓰므로 남김
- V1 통합: `f78e11234`·`cfc114c98`(socket-pipe fix)·`64a1425a4`(round, rounds 표 충돌은 두 round 모두 남기도록 해결). Claude만 `--no-judge` round: W26·W27 포함 13 PASS, O1·O2·O6 실패는 압축이 건드리지 않은 줄(U-076·U-054·U-074 기존). Codex 레인·판정 미측정(구독 종료). `pt-v1` 정리
- H 완료: `0a124ac57`·`98cbe3e6d`. userData `project-images.json`로 마지막 이미지 상태 기억, problem 행은 디스크 Git 정보로 root 풀이. 냉시동 12회: 이미지 없음 0 ms, 이미지 있음 최대 56 ms, 깜박임 없음. problem 행 세 개가 이미지 표시. R-H 시작
- V1 통합 뒤 eval: self-test PASS(57), eval 테스트 첫 실행 826/827(1건 실패), 다시 돌리니 실패 없음 — 부하 flake(V1도 한 번 봄)
- R-H: 🔴0 🟡3 ⚪6. 결정: 디스크 우선(기억은 Missing 행만, hash 필드 뺌), 첫 listing 뒤 recheck + 테스트 원형 복구, ARCHITECTURE에 `project-images.json` — conductor 판단(리뷰 추천대로)
- lead: (b)·Config error 수정 진행. `.app-shell` 누적은 이 PR 밖(사용자에게 별도), probe 디렉터리(`pt-t`)는 lead가 말할 때까지 남김. eval은 Claude만, Claude가 판정 — lead가 develop에서 runner 기본값을 바꾼 뒤 알림, 그때 develop merge 후 C16/C17·V1의 Claude run을 다시 판정
- H fix round 1: `9b8e67b6d`(fix)·`924bec019`(ARCHITECTURE), feat 위로 rebase. 냉시동 12회: 이미지 없음 0 ms, 이미지 있음 최대 102 ms, 깜박임 0. watcher 테스트 원형 0/25(recheck 없이도 0/20이라 red 증명 못함). typecheck가 V2의 `C16/checks.ts` TS2322로 실패 → H에 fix
- H 통합: `6a19b5ce2`..`28845df0d`(5 commits). `pt-h` 정리. 통합 HEAD `28845df0d`에서 `/verify --eval` 전체 PASS(app test 22264/22264)
