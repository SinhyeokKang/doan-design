# grok-project-skills — orch

- 원본: [tasks.md](./tasks.md), [spec.md](./spec.md), [design.md](./design.md)
- 시작 hash: 94312804c (origin/develop)
- 통합 branch: `feat/grok-project-skills` (lead가 만들었다, PR은 develop 대상)
- 허용 worker family: Claude, Codex, Gemini(Antigravity) — 사용자 허용(이번 run 한정). 상한은 AGENTS.md 'Worker model boundary'.

## 결정 기록

- D1~D3: 사용자 확정(2026-12-09), spec.md·design.md '결정'. 다시 묻지 않는다.
- T1은 conductor가 직접 한다 — conductor 판단: 코드 변경이 없는 PoC이고, 실제 로그인 중 CAPTCHA·Keychain에서 사용자에게 넘기는 일과 결과가 D1~D3·신뢰 방법과 어긋날 때 사용자에게 묻는 일을 한 세션에서 처리하기 위해서다. 산출물(design.md 관찰, fixture JSON)은 conductor 커밋으로 넣는다.
- T6 문서 승격과 postmortem은 conductor가 한다(orchestrate §4·§5 문서 커밋).
- T1 결과가 D1~D3와 어긋나지 않는다. 신뢰 방법은 design이 우선으로 둔 (a) `--trust`가 동작해서 그대로 골랐다 — conductor 판단, 사용자 질문 없음.
- T2 테스트 문구를 T1 관찰에 맞게 고쳤다(`local:compact`는 빠지고, 미완은 `response_ready` 뒤 업데이트가 없을 때). `/context`는 T1에서 출력이 없어 표 후보에서 뺐다 — conductor 판단, spec 완료 조건 4(동작한 커맨드만)를 따른다.
- 목록 세션이 남기는 `.grok/sessions` 폴더는 `session/close`로 지워지지 않아 한계로 적었다(design이 허용한 선택지) — conductor 판단.

## Batch

| Batch | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| T1 | tasks T1 | `.scratch/`, design.md, `app/src/main/conversation/fixtures/grok-available-commands.json` | 없음 | conductor(Opus) — 위 결정 기록 | fixture grep 계정 정보 없음, design.md 관찰 | 완료 6a851f5f4 |
| B1 | tasks T2, T3, T4 | `app/src/main/conversation/{skills,providerCommands,ipc,acpRunner}.ts`와 테스트, `app/src/main/agentAuth/{providers,fence}.ts`와 테스트, `app/src/renderer/**/useProjectSkills.ts`, `HomeComposerView.interaction.test.tsx` | T1 | Claude Opus medium — listing lease, 늦게 온 답 버리기, 캐시 분리처럼 동시성 판단이 많고 틀리면 목록이 섞인다 | `npm --prefix app test`, `typecheck`, `lint` | 통합 완료 4e61aa5ab..a955d54c2 (구현 3, 수정 라운드 1 7건, 라운드 2 1건). 리뷰 R1: Codex Astra medium — 작성자와 다른 family로 독립 판독, 동시성 diff라 강한 모델. 🔴 0으로 끝났다 |
| B2 | tasks T5 | `.scratch/`, B1 파일 중 표(providerCommands.ts)에서 빼는 커밋만 | B1 통합 | Claude Opus medium — 실제 앱, ego 로그인, 중단·인계 판단이 많다 | `/runtime-test` 보고서·스크린샷 | 진행 중 (dispatch ctx_bf09f74cb605, worktree gps-b2) |
| T6 | tasks T6 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, README.md, `web/index.html`, `docs/postmortem/`, feature 디렉터리 삭제 | B2 | conductor | `verify.mjs`, tasks T6 rg 결과 없음 | 대기 |

## 겹침과 순서

- T2→T3→T4는 같은 파일(skills.ts, providerCommands.ts)과 서로의 함수에 기대므로 한 worker(B1)가 순서대로 한다. 병렬 batch는 없다.
- 다른 conductor(feat/grok-mcp-connectors)와 겹치는 파일: `agentAuth/providers.ts`, `agentAuth/fence.ts`, README.md, `web/index.html`, PRODUCT §3 In scope 9. 자기 줄만 고치고, 나중에 병합하는 PR이 `origin/develop`을 받아 해결한다.

## 통합 기록

- origin/develop 병합(cc1b29b6c, lead 요청): PR #596·#597. 충돌은 `providers.ts`·`providers.test.ts`의 Grok 줄뿐이고, develop의 `vault`(`mcp_credentials.json`)와 이쪽 `acp.args`(`--trust`)를 둘 다 살렸다.
- `/verify` PASS at cc1b29b6c (verify-tests, runtime-support, buddy-golden, docked-buddy-golden, viewer-inspect, go-test, go-vet, typecheck, lint, app-test, build). 앞선 실패 한 번은 `npm ci`가 Electron 바이너리를 지운 탓이었다.
- `/agent-eval`·`/control-eval`: 대상 아님. guide·CLI 출력·`doan check`·skill stub·control tool을 바꾸지 않았다.
