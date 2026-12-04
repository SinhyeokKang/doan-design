# command-activity-labels 오케스트레이션

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 해시: `c73c2f4c2` (origin/develop)
- 통합 브랜치: `feat/command-activity-labels` (리드가 생성)
- 시안: `.doan/canvases/00-upcoming/command-activity-labels.html`, 사용자 확정(design.md)

## 결정 기록

- Task 1 입력 확인 방법 — 사용자 결정(리드 전달): 기존 로그인을 복사하지 않고 `.scratch/` 아래 임시 HOME에서 Grok Build·Antigravity에 새로 로그인한다. OAuth는 ego-browser로 승인하고, 끝나면 로그아웃하고 임시 HOME을 지운다.
- Task 1은 컨덕터가 직접 수행 — 컨덕터 판단: 실제 계정 상태를 다루는 단계라 리드 지시를 받은 세션이 맡는다. 원문·계정 정보를 제거한 구조 요약만 워커에 넘기고 fixture 작성은 배치 A가 한다.
- 모르는 activity 동작 값 — 사용자 결정: 읽을 때 무시하고 기존 문구로 그린다. 쓸 때 검사는 엄격하게 둔다. 승격 때 ARCHITECTURE의 '기록 읽기는 전체가 실패한다' 문단에 예외로 적는다.
- Claude·Codex 병렬 호출 순서 역전 — 사용자 결정: design.md 한계로 기록하고 이번 범위에서 고치지 않는다.
- Antigravity는 `rawInput.CommandLine`, Grok은 `rawInput.command`로 판별 — 컨덕터 판단: design.md "확인 가능한 단계부터 테스트·빌드 문구를 쓴다".
- 배치를 하나로 둠 — 컨덕터 판단: 2·3번이 모두 `transport.ts`·`acp.ts`·`threadItems.ts`·`turnStatus.ts`를 고쳐 파일이 겹친다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| T1 (컨덕터) | tasks 1 | `.scratch/` 캡처만 | — | — | 프로바이더별 진행·완료 문구 기대값, 미검증 기록 | 완료 |
| A | tasks 2, 3 | `app/src/main/conversation/**`, `app/src/main/agentAuth/` 제외, `app/src/renderer/threadItems*.ts`, `app/src/renderer/turnStatus*.ts`, 관련 테스트·fixture | Grok·Antigravity 입력은 T1 이후 지연 항목 | Opus `medium` — main·renderer·저장 형식에 걸치고 진행 상태 연결 회귀(11월 회고)가 있다 | `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` | 통합 완료(`acf02048b`..`05cabf648`, 커밋 6개), 수정 1라운드 포함 |
| R | 배치 A 리뷰 | 보고만 | A | Opus `medium` — 원문 유출·상태 연결 판단 필요 | `/code-review` | 1차 🔴0 🟡0 ⚪4, 결정 2건 · 2차(Grok·Antigravity) 🔴0 🟡0 ⚪2 |
| T4 | tasks 4 | 워커 `.scratch/` | A 통합 | 배치 A 워커(Opus `medium`) — 가짜 프로바이더 구성에 구현 맥락이 필요하다 | 격리 앱 확인 | 진행 중 |
| T5 (컨덕터) | tasks 5 | PRODUCT, ARCHITECTURE, 시안 이동, 기능 문서 삭제 | T4 | — | `verify.mjs` | 대기 |

## 파일 겹침과 순서

- 배치가 하나라 병렬 충돌은 없다. 다른 컨덕터 파일(ShellSidebar, uiState, canvasOrder, app-socket 스키마, sort CLI, onboarding, ProjectAdder)은 건드리지 않는다.
- 순서: A 시작과 T1 동시 → T1 결과를 A에 새 Task로 전달 → R → 수정 라운드 → 통합 → T4 → T5 → push·PR.

## Task 1 결과

- Grok Build·Antigravity 모두 임시 HOME에서 새로 로그인해 `npm test`·`npm run build`·`npm run lint`(종료 코드 1)·`ls`를 각각 한 호출로 실행했다. 끝난 뒤 두 CLI에서 로그아웃(`grok models` → not authenticated, Antigravity 토큰 파일 삭제와 재인증 요구 확인)하고 임시 HOME을 삭제했다. Keychain 대화상자는 나타나지 않았다.
- 두 프로바이더 모두 첫 `tool_call`부터 명령이 온다. Grok은 `rawInput.command`(첫 `tool_call`에는 `kind`가 없고 곧바로 온 갱신에 `kind: execute`), Antigravity는 `rawInput.CommandLine`. 두 프로바이더의 `title`에 원문 명령이 들어 있어 라벨로 쓰면 안 된다.
- 종료 코드 1도 `status: completed`로 끝난다.
- 기대 문구: `npm test` → 진행 중 `Running tests`, 끝난 단계 `Ran tests`. `npm run build` → `Running a build`, `Ran a build`. `npm run lint`·`ls` → 기존 일반 문구.
- 미검증: 프로바이더가 보낸 실패·취소 상태, 두 프로바이더의 병렬 명령 호출, 복합 명령.
- 정리한 fixture 후보와 메모는 컨덕터 `.scratch/t1-out/`에 있고 배치 A의 지연 항목으로 넘긴다.

## 통합 검증

- `05cabf648`에서 `node .agents/skills/verify/scripts/verify.mjs` PASS(verify-tests, runtime-support, goldens, viewer-inspect, go-test, go-vet, typecheck, lint, app-test, build).
