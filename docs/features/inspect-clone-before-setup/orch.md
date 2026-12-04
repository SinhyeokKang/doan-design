# orchestrate: inspect-clone-before-setup

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- draft: `.doan/canvases/00-upcoming/inspect-clone-before-setup.html` (사용자 확정, design.md 'Draft 요청')
- 시작 해시: `075009984` (origin/develop)
- 통합 브랜치: `feat/inspect-clone-before-setup` (lead가 생성, PR → develop, merge는 lead)

## 결정 로그

- 사용자에게 물을 열린 결정 없음 — conductor 판단, 근거: spec·design에 분기표, 다이얼로그 포커스, 문구, draft가 모두 확정돼 있다.
- 배치 분할: tasks 1–3은 `projectStep.ts`, `projectAdder.ts`, `onboarding/service.ts`, `Onboarding.tsx`, `AddProjectsPage.tsx`를 함께 고치고 화면이 앱 전용 IPC 결과에 의존한다. 병렬로 나누면 파일이 겹치므로 한 워커가 순서대로 진행한다 — conductor 판단.
- 다른 conductor 파일 회피: `feat/sidebar-row-actions`(ShellSidebar, uiState, canvasOrder, app-socket schema v12, sort CLI), `fix/ci-flakes`(exportViewer, ConversationThread 테스트). 공개 onboarding v2 소켓·CLI는 바꾸지 않는다(design.md '구현 경계').

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| A 구현 | tasks 1·2·3 | `app/src/main/onboarding/**`, `app/src/main/addPage.ts`, 앱 전용 IPC 타입·preload, `app/src/renderer/{projectStep,Onboarding,AddProjectsPage,addProjectsNav,StorageChoice}*` 및 새 다이얼로그 컴포넌트 | 없음 | Opus `medium` (클론 취소 경계, requestId 재전송, 렌더러 재연결 등 동시성·교차 컴포넌트) | `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`, `go test ./...` | 대기 |
| R 리뷰 | A diff `/code-review` | 보고만 | A | Opus `medium` (상태 분기와 동시성 판단) | 리포트 | 대기 |
| S 화면 맞춤·실제 앱 | task 4 + `/design-sync` + `/runtime-test` | A와 같음 + `docs/design/*.md` | A 통합 | A 워커 후속 Task, Opus `medium` (draft 대조와 실제 앱 판단) | `/runtime-test` 스크린샷, design-sync 측정 | 대기 |
| D 문서 | task 5 | PRODUCT, ARCHITECTURE, DESIGN, 캔버스 이동, 기능 디렉터리 삭제 | S | conductor 직접 (docs-freshness 커밋) | `node .agents/skills/verify/scripts/verify.mjs` | 대기 |

## 겹침과 순서

A → R → (수정 라운드) → 통합 → S → 통합 → D → verify → push·PR. 모두 직렬이다.
