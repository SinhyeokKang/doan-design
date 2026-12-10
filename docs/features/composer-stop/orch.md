# 컴포저 Stop으로 턴 중단 통일 — orch

- 출처: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 해시: `bdb234403` (origin/develop)
- 통합 브랜치: `feat/composer-stop` (워크트리 `/Users/sinhyeok/orca/workspaces/doan-design/composer-stop`)
- 리드: Orca 터미널 `term_4f85f947-f48d-4c2d-89f2-8973fd272f89`. 사용자 결정은 리드를 거쳐 묻는다.

## 결정 기록

- 배치 나누기 — 컨덕터 판단: tasks 1·2·3은 같은 파일(`composerRules.ts`, `DockedComposer.tsx`, 호스트, CSS)을 잇달아 고치므로 한 워커가 순서대로 맡는다. 병렬로 나눌 만한 겹치지 않는 묶음이 없다.
- 문서 승격(tasks 4) — 컨덕터 판단: orchestrate §4·§5가 PRODUCT·ARCHITECTURE 승격, 드래프트 이동, feature 문서 삭제를 컨덕터 몫으로 둔다. BACKLOG 항목도 같은 정리 커밋 묶음에 넣는다.
- A 리뷰(🔴0 🟡2 ⚪4) 처리 — 컨덕터 판단:
  - 🟡1(limited에서 Stopping 슬롯이 비활성 Queue가 될 때 포커스 유실): 고친다. 2026-10-24 포커스 함정의 변형이다.
  - 🟡2(limited일 때 대기 메시지 툴팁이 틀린 약속을 한다): limited이면 대기 메시지 문구를 붙이지 않고 이름 그대로 둔다. spec 5가 문구를 "그 프로세스가 못 받는 대기 메시지"로 한정하므로 확정 문구의 적용 범위를 지키는 일이고, 새 문구가 필요 없다.
  - 한계 4의 main 테스트: 더한다. tasks §2가 요구하고 main 코드는 바뀌지 않는다. main은 테스트 파일과 주석만 허용한다.
  - ⚪1(대화를 바꾼 사이 다른 창의 멈춤이 실패하면 Stopping이 남는 경쟁): 고치지 않고 design.md '한계'에 남긴다. 두 창 동시 누름 + 대화 전환 + 멈춤 실패가 겹쳐야 하는 드문 경우다.
  - ⚪2(활성화 재시도 테스트): 더한다.
  - ⚪3(main 주석의 "the line's Stop"): 주석만 고친다.
  - ⚪4(spec의 "프리셋은 세지 않는다" 구절): 구현이 기존 규칙과 같다. PRODUCT 승격 때 그 구절을 옮기지 않는다.
- /runtime-test의 Claude 로그인 — 사용자 결정(리드 경유): 격리 probe 앱에서 개인 계정으로 새로 로그인하고 사용자가 브라우저에서 승인했다. 확인 뒤 로그아웃하고 지웠다.
- 멈추는 동안 줄 항목이 한 번 줄어드는 것 — 사용자 결정(리드 경유): 받아들인다. 높이 규칙을 "문장이 바뀌어도 줄 높이는 그대로"로 좁히고, 작업 표시가 먼저(약 50 ms) 사라지고 줄은 프로세스 그룹이 끝날 때(약 0.5초) 사라진다는 것을 docs/design/conversation.md에 현재 동작으로 적는다. 드래프트도 이 결정에 맞춰 고친다.
- 멈추기 실패 상태 — 컨덕터 판단: main이 SIGTERM 500 ms 뒤 SIGKILL을 보내 실제 앱에서 만들 수 없다. 단위 테스트로만 확인한 것으로 기록한다.
- design-sync 독립 리뷰(🔴0 🟡4 ⚪4) — 컨덕터 판단: 재지 않은 드래프트 상태를 가짜 CLI로 재고 근거가 없는 문서 문장을 고친다(라운드 2).
- 단축키 레이블 — 컨덕터 판단: 이 기능은 새 단축키 레이블을 만들지 않는다(spec 비목표). windows-port가 맡은 OS별 문자열은 건드리지 않는다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| A | tasks 1(슬롯 규칙), 2(쓰레드 → 컴포저) | `app/src/renderer/` 중 composerRules·taskView·turnStatus·ComposerParts·DockedComposer·ConversationThread·AnswerPopover·CanvasConversationPanel·ProjectOverview와 그 테스트, 관련 CSS | 없음 | Claude Opus medium (포커스·Stopping 상태·여러 창 경합 판단이 많다) | tasks의 vitest 대상, `npm --prefix app run lint`, `npm --prefix app run typecheck` | 완료 `a2a8a0ab4`·`7b0b8b684`, 수정 라운드 1 진행 |
| A-리뷰 | A diff `/code-review` | 읽기만 | A | Claude Opus medium (상태 경합 검토) | 리포트 | 완료 (🔴0 🟡2 ⚪4) |
| B | tasks 3(`/runtime-test`, `/design-sync`) | A와 같은 워크트리·파일(디자인 수치 보정), `docs/design/conversation.md` | A 리뷰 🔴 0 | Claude Opus medium (실제 앱 측정과 보정 판단), A 워커의 후속 Task | 스크린샷·probe 보고, design-sync 보고 | 수정 라운드 뒤 같은 Task로 진행 |
| D | tasks 4(문서 승격, BACKLOG, 드래프트 이동, feature 삭제) | `docs/`, `.doan/canvases/` | B | 컨덕터 | grep 확인, `doan ls`, `doan check`, `/verify` | 대기 |

## 겹침과 순서

- A → A-리뷰 → (수정 라운드) → B → 통합 → D → `/verify` → PR. 모두 직렬이다.
- windows-port의 batch D가 `DockedComposer.tsx`, `CanvasConversationPanel.tsx`의 문구·단축키 레이블을 고친다. 나중에 머지되는 쪽이 `origin/develop`을 머지해 푼다(rebase 없음).
- tasks 체크 항목은 모두 A, B, D 중 하나에 속한다.
