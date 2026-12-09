# grok-project-skills — orch

- 원본: [tasks.md](./tasks.md), [spec.md](./spec.md), [design.md](./design.md)
- 시작 hash: 94312804c (origin/develop)
- 통합 branch: `feat/grok-project-skills` (lead가 만들었다, PR은 develop 대상)
- 허용 worker family: Claude, Codex, Gemini(Antigravity) — 사용자 허용(이번 run 한정). 상한은 AGENTS.md 'Worker model boundary'.

## 결정 기록

- D1~D3: 사용자 확정(2026-12-09), spec.md·design.md '결정'. 다시 묻지 않는다.
- T1은 conductor가 직접 한다 — conductor 판단: 코드 변경이 없는 PoC이고, 실제 로그인 중 CAPTCHA·Keychain에서 사용자에게 넘기는 일과 결과가 D1~D3·신뢰 방법과 어긋날 때 사용자에게 묻는 일을 한 세션에서 처리하기 위해서다. 산출물(design.md 관찰, fixture JSON)은 conductor 커밋으로 넣는다.
- T6 문서 승격과 postmortem은 conductor가 한다(orchestrate §4·§5 문서 커밋).

## Batch

| Batch | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| T1 | tasks T1 | `.scratch/`, design.md, `app/src/main/conversation/fixtures/grok-available-commands.json` | 없음 | conductor(Opus) — 위 결정 기록 | fixture grep 계정 정보 없음, design.md 관찰 | 대기 |
| B1 | tasks T2, T3, T4 | `app/src/main/conversation/{skills,providerCommands,ipc,acpRunner}.ts`와 테스트, `app/src/main/agentAuth/{providers,fence}.ts`와 테스트, `app/src/renderer/**/useProjectSkills.ts`, `HomeComposerView.interaction.test.tsx` | T1 | 정한 뒤 적는다 | `npm --prefix app test`, `typecheck`, `lint` | 대기 |
| B2 | tasks T5 | `.scratch/`, B1 파일 중 표(providerCommands.ts)에서 빼는 커밋만 | B1 통합 | 정한 뒤 적는다 | `/runtime-test` 보고서·스크린샷 | 대기 |
| T6 | tasks T6 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, README.md, `web/index.html`, `docs/postmortem/`, feature 디렉터리 삭제 | B2 | conductor | `verify.mjs`, tasks T6 rg 결과 없음 | 대기 |

## 겹침과 순서

- T2→T3→T4는 같은 파일(skills.ts, providerCommands.ts)과 서로의 함수에 기대므로 한 worker(B1)가 순서대로 한다. 병렬 batch는 없다.
- 다른 conductor(feat/grok-mcp-connectors)와 겹치는 파일: `agentAuth/providers.ts`, `agentAuth/fence.ts`, README.md, `web/index.html`, PRODUCT §3 In scope 9. 자기 줄만 고치고, 나중에 병합하는 PR이 `origin/develop`을 받아 해결한다.
