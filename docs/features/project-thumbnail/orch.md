# project-thumbnail — orchestrate

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 hash: `49fa7fd9d` (develop 기준 `feat/project-thumbnail`)
- 통합 branch: `feat/project-thumbnail` → PR → develop (lead가 merge)
- 병렬 feature: canvas-docs(`feat/canvas-docs`), frame-hierarchy(`feat/frame-hierarchy`). 겹치는 파일: `cli/internal/cli/skill.md`(셋 다), `app/src/main/controlTools.ts`(셋 다), `cli/internal/export/`(canvas-docs). 둘 중 하나가 merge되면 D·E 전에 `origin/develop`을 merge한다(rebase·force push 없음).
- lead mail: `term_270ab13c-ad2b-4436-94cb-2459f636322b`(옮김)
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
| task 14의 "디렉터리 삭제 확인" | `test ! -d docs/features/project-thumbnail` — conductor 판단 |

## Batch

| Batch | 항목 | 파일 소유 | 선행 | model·effort (이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| A | task 2·3 (Go 순수 함수, `doan config --thumbnail`) | `cli/internal/<새 package>/`, `cli/internal/cli/config*.go`·테스트, `go.mod`·`go.sum`, `NOTICE` | 없음 | Opus medium (이미지 디코딩·EXIF·원자적 쓰기·Windows rename, 틀리면 데이터 손상) | `go test ./...` · `go vet ./...` · `GOOS=windows GOARCH=amd64 go vet ./...` | 대기 |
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
