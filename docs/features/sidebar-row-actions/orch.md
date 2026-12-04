# sidebar-row-actions 오케스트레이션

- 원천: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 해시: `075009984` (origin/develop)
- 통합 브랜치: `feat/sidebar-row-actions` (lead가 생성, PR 대상 develop)

## 결정 기록

- 작업 1(메뉴 draft)은 완료. 사용자가 `.doan/canvases/00-upcoming/sidebar-row-actions.html`을 확정했다(design.md ‘확정한 행 메뉴 디자인’).
- 배치 분할·모델·노력 — conductor 판단. 근거: AGENTS ‘Runtime differences’와 tasks.md의 파일 겹침.
- 열린 제품 결정 없음 — conductor 판단. 근거: spec·design이 메뉴 문구, 정렬 값(`name-desc`), v12 분리, 재시도 조건, 복사 경로 기준을 모두 정했다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·노력과 이유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| A | 작업 2 정렬 계약·v12 | `schema/`(v12 스키마·fixture), `cli/`, `app/src/formats/types.ts`의 Sort 타입, `app/src/main/sortRequests.ts`, `app/src/main/runtime.ts`의 정렬 처리, 소켓 검증기와 그 테스트 | 없음 | Opus medium — 구·신 CLI와 앱 사이의 버전 호환 판단이 틀리면 사용자 CLI가 깨진다 | `go test ./...` · `go vet ./...` · `npm --prefix app test` · `npm --prefix app run typecheck` | 대기 |
| B | 작업 3→4→5 순서대로 | `app/src/renderer/`(canvasOrder·shellSort·새 순수 모듈·ShellSidebar), `app/src/restore/uiState.ts`, `app/src/main/readState.ts`·대화 읽음 경로·IPC·preload, 그 테스트 | 없음(작업 5의 CLI↔메뉴 대조만 A 통합 후) | Opus medium — 읽음 저장의 동시성·부분 실패와 다중 worktree 판단이 필요하다 | `npm --prefix app test` · `typecheck` · `lint`, 작업 5는 `/runtime-test` | 대기 |
| C | 작업 6 문서 승격·캔버스 이동 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/features/sidebar-row-actions/` 삭제, 캔버스 `01-shell/` 이동 | A·B 통합 | conductor 직접(문서 커밋) | `verify.mjs`, 영향 시나리오 `/agent-eval`, `doan ls`·`doan check` | 대기 |

## 겹침과 순서

- A와 B는 병렬. 정렬 값 타입이 두 곳에 있다: 소켓 쪽 `formats/types.ts`는 A, 저장 쪽 `restore/uiState.ts`는 B가 맡는다. `shellSort.ts`는 B 소유로 A의 `SortAsk`만 가져다 쓴다. A는 `shellSort.ts`·renderer를, B는 `formats/types.ts`·`sortRequests.ts`·`runtime.ts`·`schema/`·`cli/`를 고치지 않는다.
- B의 작업 5 검증 중 ‘메뉴 설정 후 CLI 조회, CLI 설정 후 메뉴 체크’는 A 통합 후 conductor가 통합 HEAD에서 `/runtime-test`로 확인한다.
- `docs/features/sidebar-virtualization`(미착수)도 ShellSidebar를 건드리므로 B의 ShellSidebar 변경은 메뉴 항목 연결에 한정한다.
