# Grok Build MCP 커넥터 — orch

- 원본: [spec.md](./spec.md), [design.md](./design.md), [tasks.md](./tasks.md)
- 시작 해시: `39f35df54` (origin/develop)
- 통합 브랜치: `feat/grok-mcp-connectors` (lead가 만들었다. PR base는 develop)
- 모델 교차: 사용자가 이 실행에 Codex·Antigravity worker를 허용했다(lead 전달, 2026-12-09). 남은 배치(D)는 실제 앱·계정 작업 맥락을 이어 가려고 Claude로 둔다.

## 결정 기록

- D1~D5: design.md '결정'. 사용자가 2026-12-09에 확정했다. 다시 묻지 않는다.
- T6 문서 승격은 conductor가 직접 한다 — conductor 판단, orchestrate §5가 승격을 conductor 몫으로 둔다.
- T2와 T3는 한 worker(B)가 두 Task로 나눠 한다. T2를 먼저 통합해 `MCP_PROVIDERS`에 grok이 들어간 뒤 T3(B)와 T4(C)를 병렬로 돌린다 — conductor 판단, `presets.ts`를 둘이 같이 고치지 않게 한다.
- T1 결과가 D1~D4나 D3 fence 가정과 다르면 문서를 고치기 전에 사용자에게 묻는다.
- T1: Grok이 프로필 HOME의 `.claude.json` mcpServers도 읽고, 지금 fence가 이 파일 쓰기를 막지 않는다. 사용자 결정(2026-12-09): 이번 기능에서 Grok fence가 `$HOME/.claude.json` 쓰기를 닫는다(B2).
- T1: D4는 조건대로 없앤다(턴이 바깥에서 지운 키를 다시 쓰지 않았다). D2는 'remove가 토큰도 지운다' 분기다 — 둘 다 결정 문장 안의 분기라 묻지 않았다.

- 리뷰 R 🟡1(턴이 `mcp_credentials.json`·`.lock` 자리에 링크를 두면 명령이 `config.toml`에 쓴다): 사용자 결정(2026-12-09) — Doan이 `grok mcp` 명령 직전에 그 자리의 링크·폴더를 치운다. 보통 파일(토큰)은 건드리지 않는다.
- 리뷰 R 🟡2(이전 빌드가 남긴 프로필 `.claude.json`): Grok 실행 전에 지운다 — conductor 판단, D3 사용자 결정과 POSTMORTEM 2026-12-07 'Antigravity MCP reuse…'를 따른다.
- 리뷰 R ⚪2 Remove 대화상자 본문의 이름 나열은 둔다 — conductor 판단(C 질문에 답한 문구).

- T6 범위 추가(lead 전달, 사용자 2026-12-09): README.md 'Supported agents' 표의 Grok Build MCP 칸과 '### MCP connectors' 문단, web/index.html 제공자 표 'MCP connectors' 행의 Grok Build 칸. T5에서 확인한 것만 적는다. 'Project skills' 행은 grok-project-skills 기능 몫이라 건드리지 않는다.
- 겹침: grok-project-skills conductor가 providers.ts, fence.ts, README.md, web/index.html, PRODUCT In scope 9를 고친다. 늦게 merge되는 PR이 origin/develop을 merge해 푼다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| A | T1 PoC | `.scratch/` probe, `app/src/main/mcpConnectors/fixtures/grok-*`, design.md 관찰 기록 | 없음 | Opus medium (실제 계정·fence·보안 판단) | fixture 6개, grep 비어 있음, design.md 관찰 | 통합(`f98553eec`, `df23541f3`) |
| B1 | T2 순수 함수·형식 | `mcpConnectors/{presets,status,plans,profileConfig,authLink,files,store}.ts`, `fixtures/fakeCli.ts`, 해당 테스트 | A | Opus medium (형식 버전·reconcile 판단) | `npm --prefix app test`, typecheck | 통합(`31dd42492`..`663b9c09a`) |
| B2 | T3 main 배선 | `mcpConnectors/service.ts`, `agentAuth/{providers,fence,manager}.ts`, `controlTools.ts`, `conversation/prepare*.ts`, 해당 테스트 | B1 | Opus medium (fence·vault·동시성) | test, typecheck, lint | 통합(..`cb62eb5a7`), 수정 라운드 1 진행 |
| C | T4 renderer | `app/src/renderer/{mcpConnectorsView,SettingsMcpConnectors,SettingsPage,agentAuthView}*` 와 renderer 테스트 | B1 | Sonnet high (문구·분기, 단계가 많다) | test, typecheck, lint | 통합(`240f4c195`..`5071fce70`) |
| R | 독립 `/code-review` (B1·B2·C 통합 diff) | 보고만 | B2, C | Opus medium (보안·동시성 diff) | 🔴 0 | 1차: 🔴0 🟡4 ⚪4 |
| D | T5 `/runtime-test` + `/control-eval` 해당 시나리오 | `.scratch/`, `docs/usability-eval/` 기록 | R 통과 뒤 통합 | Opus medium (실제 계정·실제 앱 상태) | 보고서·스크린샷, `~/.grok` 해시 전후 동일 | 대기 |
| — | T6 문서 승격·정리 | PRODUCT, ARCHITECTURE, docs/design/shell.md, BACKLOG, README.md·web/index.html MCP 칸, feature 디렉터리 삭제 | D | conductor | `verify.mjs`, rg 비어 있음 | 대기 |

## 파일 겹침과 순서

A → B1 → (B2 ∥ C) → R → 수정 라운드 → D → T6. B2와 C는 main/renderer로 파일이 갈린다. `presets.ts`는 B1만 고친다.

## 검증 기록

- `cb62eb5a7`: `/verify` PASS(첫 실행은 이 worktree에 `app/node_modules`가 없어 runtime-support에서 실패, `npm --prefix app ci` 뒤 재실행).
