# antigravity-agy-cli — orch

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md) 구현 0–10 (PoC는 끝남)
- 시작 hash: `7ff5d4683` (origin/develop)
- 통합 브랜치: `feat/antigravity-agy-cli`

## 결정 기록

- D1. 모델 교차 허용(이번 run 한정, 사용자 지시): worker는 Claude Code와 Codex 모두 쓸 수 있다. Opus와 Astra의 effort는 medium까지다(high 없음). 토큰 예산이 짧다는 이유로 사용자가 허락했다.
- D2. 배치 분할 — conductor 판단(근거: 파일 겹침). auth·setup·renderer(A)와 conversation(B)을 병렬로 돌린다. `minimumVersions.ts`는 두 배치가 모두 필요하므로 둘 다 같은 한 줄(`antigravity: "1.5.20"`을 객체 끝에 추가)만 쓰게 해 cherry-pick 충돌을 피한다.
- D3. Q7 질문 popover는 기존 질문 popover를 재사용하므로 `/design-draft`는 돌리지 않는다 — conductor 판단(근거: design.md가 새 화면을 요구하지 않음).
- D5. `.gemini/antigravity-cli/` 쓰기 범위(R-A 🟡1) — 사용자 결정: tasks 7 실앱 확인에서 `builtin/`·`skills/`에 표식을 심고 `agy`가 시작할 때 다시 쓰는지 본다. 다시 쓰지 않는 경로는 닫는다. 폴더 노드 자체는 R-A 🔴1 수정으로 이미 닫았다.
- D6. 프로필에 남는 옛 `.gemini/antigravity-acp/`(R-A D2)는 지우지 않고 BACKLOG의 알려진 한계에 적는다 — conductor 판단(근거: Q2가 파일을 옮기지 않는다고만 정했고, 옛 토큰은 vault absorb와 scrub으로 평문으로 남지 않는다).
- D7. D5 실앱 결과(`agy acp`는 시작할 때 `builtin/`·`bin/`을 다시 쓰지 않고, 심은 `skills/`·`builtin/skills` 내용을 에이전트가 읽음) — 사용자 결정: P4에서 관찰한 하위 경로(annotations/ bin/ brain/ builtin/ cache/ conversations/ crashes/ implicit/ log/와 상태 파일)만 연다. 최상위 `skills/` 등은 닫힌다. `builtin/`·`bin/`에 지시를 심을 수 있는 위험은 BACKLOG 알려진 한계로 적는다.
- D8. 턴 시작 때 토큰을 쓸 수 없으면 agy가 대화 프로세스에서 시스템 `open`으로 브라우저 sign-in을 연다(RT item 12) — 사용자 결정: 대화 PATH에도 선별 `open` shim을 둔다. Google OAuth 링크(accounts.google.com, localhost redirect)는 열지 않고 기록한 뒤 턴을 `not_logged_in`(재로그인 필요)으로 끝낸다. 다른 URL은 시스템 `open`으로 넘긴다.
- D9. Codex 사용량 한도(2026-12-05까지)로 A worker가 D7 도중 멈췄다. D7은 Claude Opus medium worker A2(`agy-a2`, `ctx_ab6db85a21e6`)로 옮겼다 — conductor 판단(근거: D1이 두 계열을 모두 허용).
- D4. 사용량 조회(P6)는 문서만 고친다. `usageRead.ts` 구현은 tasks 구현 목록에 없다 — conductor 판단.

## 배치

| 배치 | tasks 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| A auth | 0(`agy --version` fixture), 1·2(installChoice, acceptsAcpServer, fence 행, 시작 시 삭제 판정, manager `disconnected` 행), 3(conversation 파일 제외), 4, 5 | `app/src/main/agentAuth/**`, `index.ts`, `installCommand.ts`, `settings.ts`, `about.ts`, `aboutView.ts`, `onboarding/**`, `app/runtime/real-state*`, renderer `Onboarding.tsx`·`SettingsAgents.tsx`·`agentAuthView.ts`·`agentSignIn.ts`·`homeComposer.ts`(다운로드 문구만)과 그 테스트, `minimumVersions.ts`(D2 한 줄) | 없음 | Codex gpt-6.2-astra medium — fence·자격 증명·sign-in 경계라 판단이 필요하다(D1 상한) | typecheck, lint, `npm --prefix app test`, `node --test 'app/runtime/*.test.ts'` | 통합(`0a7cbc49e`..`de4958e25`), R-A round 2 🔴0 🟡0(🟡1은 D5로 RT) |
| B conv | 0(ACP fixture), 1(`parseCliVersion`·`versionStatus` 행), 3의 conversation 파일, Q6 Full access 인자, Q7 질문 popover, `acpRunner.ts:88` sign-in 판정 | `app/src/main/conversation/**`(fixtures 포함, `minimumVersions.ts`는 D2 한 줄), 질문 popover renderer 파일(`homeComposer.ts` 다운로드 문구 제외) | 없음 | Opus medium — 턴이 끝난 뒤 남는 질문 상태를 main·renderer에 걸쳐 새로 설계해야 한다(D1 상한) | typecheck, lint, `npm --prefix app test` | 통합(`..67edcd8f6`), round 2 통합(`..HEAD`), D8 수정 대기 |
| A2 fence | D7 쓰기 범위 좁히기 | `agentAuth/fence.ts`와 그 테스트 | A·B 통합 | Opus medium — 보안 경계(D9) | typecheck, lint, agentAuth 테스트, runtime 테스트 | 진행 중 `ctx_ab6db85a21e6` |
| R-A | A 리뷰 `/code-review` | 읽기만 | A | Opus medium — 다른 계열로 fence 판단을 교차 확인 | 보고서 | 끝: 🔴1 🟡2 🟢7 → 수정 round 1 |
| R-B | B 리뷰 `/code-review` | 읽기만 | B | Codex gpt-6.2-astra medium — 다른 계열로 교차 확인 | 보고서 | round 1 🔴2 🟡6 → round 2 남은 🔴2 🟡2 |
| V | 6 verify | — | A·B 통합 | conductor | verify.mjs | `67edcd8f6`에서 PASS (B round 2 뒤 다시) |
| RT | 7 `/runtime-test` | `.scratch/` | V | Opus medium — 실제 sign-in·격리·판정이 섞인 확인 | 스크린샷·real-state 전후 | 1–9 통과(1.5.20), item 12·D5 → D7·D8 수정. 교체 취소 sign-in은 UI로 도달 못 함(미검증), 명령 7개 미검증 |
| 8 | `/code-review`·`/refactor` | — | — | R-A·R-B와 수정 round로 처리 | 🔴 0 | 대기 |
| D | 9 문서 승격과 삭제 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/BACKLOG.md`, `docs/features/antigravity-agy-cli/` | RT | Sonnet medium — 정해진 내용을 옮기는 기계적 작업 | tasks 9의 `rg` 빈 결과 | 대기 |
| 10 | `agy` 삭제 여부 질문 | — | D | conductor가 사용자에게 묻는다 | 답대로 처리 | 대기 |

## 겹침과 순서

- A ∥ B. 겹치는 파일은 `minimumVersions.ts` 한 줄뿐이다(D2).
- `prepare.ts`(design의 tasks 3 목록에 있음)는 B가 가진다. Full access 인자와 `--version` 예외 삭제가 같은 파일이기 때문이다.
- `agentAuth/types.ts`의 `Failure`에서 `cli_install_failed`를 빼는 변경(A)이 conversation 쪽 타입에 닿으면 B가 아니라 A가 그 줄을 고친다.
