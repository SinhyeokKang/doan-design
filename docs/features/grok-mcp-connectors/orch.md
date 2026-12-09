# Grok Build MCP 커넥터 — orch

- 원본: [spec.md](./spec.md), [design.md](./design.md), [tasks.md](./tasks.md)
- 시작 해시: `39f35df54` (origin/develop)
- 통합 브랜치: `feat/grok-mcp-connectors` (lead가 만들었다. PR base는 develop)
- 모델 교차: 없음 (Claude 계열만)

## 결정 기록

- D1~D5: design.md '결정'. 사용자가 2026-12-09에 확정했다. 다시 묻지 않는다.
- T6 문서 승격은 conductor가 직접 한다 — conductor 판단, orchestrate §5가 승격을 conductor 몫으로 둔다.
- T2와 T3는 한 worker(B)가 두 Task로 나눠 한다. T2를 먼저 통합해 `MCP_PROVIDERS`에 grok이 들어간 뒤 T3(B)와 T4(C)를 병렬로 돌린다 — conductor 판단, `presets.ts`를 둘이 같이 고치지 않게 한다.
- T1 결과가 D1~D4나 D3 fence 가정과 다르면 문서를 고치기 전에 사용자에게 묻는다.
- T1: Grok이 프로필 HOME의 `.claude.json` mcpServers도 읽고, 지금 fence가 이 파일 쓰기를 막지 않는다. 사용자 결정(2026-12-09): 이번 기능에서 Grok fence가 `$HOME/.claude.json` 쓰기를 닫는다(B2).
- T1: D4는 조건대로 없앤다(턴이 바깥에서 지운 키를 다시 쓰지 않았다). D2는 'remove가 토큰도 지운다' 분기다 — 둘 다 결정 문장 안의 분기라 묻지 않았다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| A | T1 PoC | `.scratch/` probe, `app/src/main/mcpConnectors/fixtures/grok-*`, design.md 관찰 기록 | 없음 | Opus medium (실제 계정·fence·보안 판단) | fixture 6개, grep 비어 있음, design.md 관찰 | 진행(`193f9188b`, 문서 후속 중) |
| B1 | T2 순수 함수·형식 | `mcpConnectors/{presets,status,plans,profileConfig,authLink,files,store}.ts`, `fixtures/fakeCli.ts`, 해당 테스트 | A | Opus medium (형식 버전·reconcile 판단) | `npm --prefix app test`, typecheck | 대기 |
| B2 | T3 main 배선 | `mcpConnectors/service.ts`, `agentAuth/{providers,fence,manager}.ts`, `controlTools.ts`, `conversation/prepare*.ts`, 해당 테스트 | B1 | Opus medium (fence·vault·동시성) | test, typecheck, lint | 대기 |
| C | T4 renderer | `app/src/renderer/{mcpConnectorsView,SettingsMcpConnectors,SettingsPage,agentAuthView}*` 와 renderer 테스트 | B1 | Sonnet high (문구·분기, 단계가 많다) | test, typecheck, lint | 대기 |
| R | 독립 `/code-review` (B1·B2·C 통합 diff) | 보고만 | B2, C | Opus medium (보안·동시성 diff) | 🔴 0 | 대기 |
| D | T5 `/runtime-test` + `/control-eval` 해당 시나리오 | `.scratch/`, `docs/usability-eval/` 기록 | R 통과 뒤 통합 | Opus medium (실제 계정·실제 앱 상태) | 보고서·스크린샷, `~/.grok` 해시 전후 동일 | 대기 |
| — | T6 문서 승격·정리 | PRODUCT, ARCHITECTURE, docs/design/shell.md, BACKLOG, feature 디렉터리 삭제 | D | conductor | `verify.mjs`, rg 비어 있음 | 대기 |

## 파일 겹침과 순서

A → B1 → (B2 ∥ C) → R → 수정 라운드 → D → T6. B2와 C는 main/renderer로 파일이 갈린다. `presets.ts`는 B1만 고친다.

## 검증 기록

(통합할 때 채운다)
