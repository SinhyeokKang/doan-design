# orchestrate: inspect-clone-before-setup

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- draft: `.doan/canvases/00-upcoming/inspect-clone-before-setup.html` (사용자 확정, design.md 'Draft 요청')
- 시작 해시: `075009984` (origin/develop)
- 통합 브랜치: `feat/inspect-clone-before-setup` (lead가 생성, PR → develop, merge는 lead)

## 결정 로그

- 사용자에게 물을 열린 결정 없음 — conductor 판단, 근거: spec·design에 분기표, 다이얼로그 포커스, 문구, draft가 모두 확정돼 있다.
- 배치 분할: tasks 1–3은 `projectStep.ts`, `projectAdder.ts`, `onboarding/service.ts`, `Onboarding.tsx`, `AddProjectsPage.tsx`를 함께 고치고 화면이 앱 전용 IPC 결과에 의존한다. 병렬로 나누면 파일이 겹치므로 한 워커가 순서대로 진행한다 — conductor 판단.
- 창이 시작한 클론은 app-socket에 보이지 않는다. CLI의 start·status 목록에서 빠지고, id로 조회하거나 cancel하면 `operation_not_found`, CLI의 다른 프로젝트 작업은 `busy`를 받는다. CLI가 시작한 클론은 이전과 같다 — 사용자 결정(숨김 유지). v2는 succeeded `project_clone`에 `project`를 요구하므로 다운로드만 한 결과를 표현할 수 없다. task 5에서 ARCHITECTURE §7에 적는다.
- 체크아웃 꼭대기 아래 프로젝트의 URL 일치(출시 버그 수정)는 공개 CLI `project inspect --url`에도 적용되고, `project select`도 같은 체크아웃 기준으로 맞춘다 — 사용자 결정. 명령과 응답 형식은 그대로다.
- 다른 conductor 파일 회피: `feat/sidebar-row-actions`(ShellSidebar, uiState, canvasOrder, app-socket schema v12, sort CLI), `fix/ci-flakes`(exportViewer, ConversationThread 테스트). 공개 onboarding v2 소켓·CLI는 바꾸지 않는다(design.md '구현 경계').

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| A 구현 | tasks 1·2·3 | `app/src/main/onboarding/**`, `app/src/main/addPage.ts`, 앱 전용 IPC 타입·preload, `app/src/renderer/{projectStep,Onboarding,AddProjectsPage,addProjectsNav,StorageChoice}*` 및 새 다이얼로그 컴포넌트 | 없음 | Opus `medium` (클론 취소 경계, requestId 재전송, 렌더러 재연결 등 동시성·교차 컴포넌트) | `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`, `go test ./...` | 통합(`4725b4d0e`..`785f479f1`), 수정 1라운드 |
| R 리뷰 | A diff `/code-review` | 보고만 | A | Opus `medium` (상태 분기와 동시성 판단) | 리포트 | 1라운드 완료: 🔴0 🟡2(수정됨) ⚪6 |
| S 화면 맞춤·실제 앱 | task 4 + `/design-sync` + `/runtime-test` | A와 같음 + `docs/design/*.md` | A 통합 | A 워커 후속 Task, Opus `medium` (draft 대조와 실제 앱 판단) | `/runtime-test` 스크린샷, design-sync 측정 | 통합(`2cb652735`..`8ee49eff4`), 수정 2라운드 진행 중 |
| D 문서 | task 5 | PRODUCT, ARCHITECTURE, DESIGN, 캔버스 이동, 기능 디렉터리 삭제 | S | conductor 직접 (docs-freshness 커밋) | `node .agents/skills/verify/scripts/verify.mjs` | 대기 |

## 겹침과 순서

A → R → (수정 라운드) → 통합 → S → 통합 → D → verify → push·PR. 모두 직렬이다.

## 리뷰 기록

- R1(`.scratch/review-A-r1.md`): 🟡1 URL 일치 체크아웃의 `worktreeRoot`가 소켓 status에 새던 문제 → `aad313415`. 🟡2 서사 주석 → `4c008f56b`. ⚪2 이전 설정 화면의 저장 방식이 클론 뒤 설정 화면에 남던 문제 → `9bf1addc0`·`785f479f1`. ⚪4 포커스 테스트 보강 → `4c008f56b`. ⚪1·⚪3은 design.md '한계'에 기록했다. ⚪5(`isMainCheckout`의 상위 체크아웃 인식)는 task 5에서 ARCHITECTURE에 적는다.
- R2(`.scratch/review-A-r2.md`): 🔴0 🟡3 ⚪5. 🟡1 CLI select가 체크아웃 아래 후보를 remote_mismatch로 거절, 🟡2 onboarding.md의 남은 Cloning line 행, 🟡3 출시 버그의 postmortem 필요 → 2라운드로 워커에 보냈다. ⚪1 dotfiles HOME은 design.md '한계'에 기록했다.
