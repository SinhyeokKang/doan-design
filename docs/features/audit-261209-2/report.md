# 코드베이스 감사 — 2026-12-09 (audit-loop 라운드 2/2)

- 실행일: 2026-12-09
- 대상: develop `46168a2bc` (origin/develop와 같음), 워크트리 깨끗함. 라운드 1 수정 PR #585~#591이 머지된 뒤다.
- 범위: 저장소 전체. 라운드 1 PR이 바꾼 111개 파일의 회귀를 먼저 봤다.
- 상태: **완료 (정적 감사)**.
- 리뷰어: P1 계약·불변식, P2 경계, P3 생명주기·실패, P4 유지보수·회귀 방지(CSS 컨텍스트 누수 재조사 포함). 모두 Claude, 관점마다 보조 1개 이하.
- 원자료: `.scratch/audit/261209-r2/` (로컬). 보안 경계 항목은 공격 경로를 이 문서에 적지 않는다.

## 실행하지 않은 것과 남은 범위

- 이번에도 읽기 전용이다. 경계 리뷰어가 저장소와 실제 비밀을 건드리지 않는 로컬 확인 세 가지(`ps eww`, 존재하지 않는 Keychain 항목 조회, 실제 프로필의 키 이름 개수 세기)를 했고, 유지보수 리뷰어가 바뀐 정규식의 시간을 쟀다. 그 밖의 테스트와 probe는 돌리지 않았다.
- probe가 있어야 판정할 수 있는 항목: R2-P2-01(실제 프레임 fixture), R2-P2-03(최소 버전 CLI), R2-P2-04, R2-P4-02(실제 computed ink), R2-P3-02.
- app-socket v4/v6/v7/v10/v11/v13과 eval provider 기록 파서는 라운드 1 이후 바뀌지 않아 다시 추적하지 않았다(라운드 1에서 완료).
- viewer postmortem이 요구한 native-input·Firefox probe는 라운드 1부터 그대로 남아 있다.
- 이전 로컬 보안 감사 F5(provider 세션 저장소에 control key가 남는지)는 ACP·Codex 쪽이 여전히 미확인이다.

## 라운드 1 수정의 회귀 점검

| PR | 판정 |
|---|---|
| #585 control 자격 증명·Keychain | 회귀 없음. 다만 사용성 변화 하나가 문서에 없다(R2-P2-02). 최소 버전에서 확인하지 않았다(R2-P2-03). |
| #586 CLI 계약 | **회귀 1건** (R2-P1-01). 나머지는 맞다. drift pin이 flag를 보지 않는다(R2-P4-04). |
| #587 스피너 CSS | 회귀 없음. 새 가드에 빈틈이 있다(R2-P4-03). 전환한 child 선택자 8개는 마크업과 맞다. |
| #588 main 계약 | 회귀 없음. Codex 카드에 Doan 커넥터 입력이나 비밀이 들어가지 않는다. |
| #589 정규식 | 회귀 없음. 바뀐 패턴 5개를 무작위 문자열 30만 개로 다시 비교해 차이 0건이었다. |
| #590 포커스 | 회귀 없음. `recover`의 리스너 정리와 busy Continue 상태 해제를 확인했다. |
| #591 eval | **덜 고침** (R2-P1-02 = R2-P4-01). 나머지는 맞다. |

## 발견 — Medium

### R2-P2-01 Grok Build와 Antigravity의 MCP 승인 카드가 도구 인수를 보여 주지 않는다 (P2)
- 트리거: 물어보는 모드의 Grok Build/Antigravity 대화가 승인이 필요한 MCP 도구(Doan 자체 제어 서버 포함)를 부른다.
- 영향: 카드에는 도구 제목만 보이고, Allow는 보이지 않는 인수로 호출을 승인한다. 라운드 1에서 Codex에 대해 고친 것(P2-04)과 같은 종류다.
- 근거: `conversation/acp.ts:88-123`의 `acpOperation`은 최상위 `command`/`path` 계열만 읽는다. 이 두 provider는 인수를 `rawInput.tool_input`, `rawInput.Arguments` 아래에 넣는다(#585 probe 관찰). ACP MCP 프레임 fixture가 없다.
- 기준: ARCHITECTURE §7 'Summaries'(MCP 도구는 도구와 서버, 그다음 인수 JSON), POSTMORTEM 2026-11-19와 그 재발 줄.
- 수정: 실제 프레임을 fixture로 커밋하고, 중첩 인수가 있으면 "Run <tool> on <server>" 뒤에 붙인다. Copilot 프레임은 여전히 미확보다.

## 발견 — Low

| ID | 관점 | 내용 | 근거 | 사용자 영향 |
|---|---|---|---|---|
| R2-P1-01 | P1 | **#586 회귀**: `doan init --source-folder`에서 publish 실패와 매핑 롤백 실패가 겹치면 롤백 실패가 보고되지 않는다 | `cli/internal/cli/source.go:227-231` (`errors.As`가 join 안의 `*Error`를 꺼냄) | 없음 |
| R2-P1-02 / R2-P4-01 | P1, P4 | **#591 덜 고침**: eval `H2b/inspect.ts`, `R2/inspect.ts`는 중복 속성의 마지막 값을 쓰고 `<template>` 안을 읽는다. `R9c/checks.ts`는 정규식으로 `<template>` 안의 id까지 모은다. 2026-11 재발 줄이 "each checker now…"로 잘못 적었다 | 각 파일 `:16`, R9c | 없음 |
| R2-P2-03 | P2 | #585의 `${NAME}` 확장(Claude)과 Keychain 차단(agy)을 최소 허용 버전(2.1.284, 1.5.20)이 아닌 최신 버전에서만 확인했다. 실패하면 제어 도구가 조용히 빠진다 | `minimumVersions.ts:3`, ARCHITECTURE §7 'Versions' | 없음 |
| R2-P2-04 | P2 | 키가 Claude CLI 환경 변수에 있어서, 에이전트가 환경을 출력하면 같은 Claude 프로필의 기록에 남을 수 있다. 노출 범위는 이전(argv)보다 좁다 | `conversation/runners.ts:433-440` | 없음 |
| R2-P2-05 | P2 | 딥 링크 주석 "A link comes only from a person"이 §7 'Security boundary'와 어긋난다 (동작은 문서대로) | `App.tsx:2166` | 없음 |
| R2-P3-01 | P3 | 사용량 링의 리셋 타이머가 2^31−1ms 상한 뒤 다시 걸리지 않아, 30일 창의 리셋 뒤 최대 약 5일 동안 지난 사용량을 보인다 | `AgentUsageButton.tsx:151-155` | 없음 (버그 수정) |
| R2-P3-02 | P3 | 프로젝트를 제거해도 Home의 마지막 요청 썸네일 Blob URL과 첨부 id가 창을 닫을 때까지 남는다 | `forgetHomeStarts` | 없음 |
| R2-P3-03 | P3 | 프리셋 읽기가 겹치면 먼저 시작한 읽기의 실패가 나중 읽기의 성공을 덮는다 (POSTMORTEM 2026-10-25) | `dockedSupport.ts:45-51`, `HomeComposerView.tsx:313-319` | 없음 |
| R2-P4-02 | P4 | **CSS 컨텍스트 누수(같은 종류)**: 전송 중 native `disabled`인 composer 트레이 picker(모델·effort·권한·worktree)와 칩 Remove가 DS disabled ink 대신 화면 ink를 유지한다. POSTMORTEM 2026-11-26 재발 | `styles.css:831`, `:845` vs `ds/controls.css:104` | 없음 (DESIGN 'States' 복원) |
| R2-P4-03 | P4 | #587 가드가 부모가 `*`·`button`·속성·`:not()`인 경우, nesting `&`, `:is()` subject를 통과시킨다 (지금 위반은 없음) | `ds/controls.test.ts:351-368` | 없음 |
| R2-P4-04 | P4 | Go↔TS drift pin이 정규식 `.source`만 비교해 flag 추가를 못 잡는다 | `uiState.test.ts:692` 외 3곳 | 없음 |
| R2-P4-05 | P4 | 캔버스 패널이 Overview의 composer 모델·effort·권한 결정을 줄 단위로 복사했고, Claude `default` 규칙은 Overview에서만 테스트된다 | `CanvasConversationPanel.tsx:278-330`, `ProjectOverview.tsx:172-224` | 없음 |
| R2-P4-06 | P4 | MCP 승인 문장을 세 곳에서 만들고, Codex 경로만 `doan-`로 시작하는 다른 서버 이름에서 접두어를 뗀다 (§7은 이름을 그대로 둔다고 정함) | `transport.ts:333,344`, `codexApproval.ts:22,31`, `presets.ts:33` | 없음 |
| R2-P4-07 | P4 | 슬래시 명령 단어 자르기(`TRAILING`, `HANGUL`)가 main과 renderer에 쌍둥이로 있고 drift 테스트가 없다 | `providerCommands.ts:97-101`, `skillWords.ts:6-8` | 없음 |
| — | P4 | postmortem의 오래된 메모 3개: SettingsAgents DEFAULT, "six callers", "only staged.go and export.go" | `docs/postmortem/2026-11.md` | 없음 |

### 사용자 결정이 필요한 것 (수정하지 않음)

- **R2-P2-02**: 라운드 1의 #585가 Grok Build·Antigravity fence에서 Keychain을 닫으면서 git HTTPS 자격 증명 helper도 막았다. 이 두 provider의 에이전트는 HTTPS로 인증이 필요한 git 작업을 못 하고, SSH는 된다. ARCHITECTURE §7 'Child environment'("never gh or other tokens")의 의도와는 맞지만 결과가 문서에 없다. 이 동작을 받아들이고 문서에 적을지, 다른 방법을 찾을지 정해야 한다.
- **`.queue-status` 행 높이** (라운드 1 #587에서 넘어옴): 실제로 20px이고 캡션 줄 16px보다 크다. 확정된 draft도 같은 아이콘 여백이라 고치지 않았다.

## CSS 컨텍스트 누수 재조사 (사용자 요청)

- 스피너·Lucide svg·kbd·busy 버튼: 새 누수가 없다. 라운드 1의 잠재 항목 중 onboarding 유리 배경 규칙과 `.recovery`는 고쳐졌다.
- disabled ink: 이번에 범위를 넓혀 `doan-button`/`doan-icon-button`에 `color`를 주는 `styles.css` 규칙 21개를 모두 마크업과 대조했다. 2곳이 DS disabled ink를 이긴다(R2-P4-02).
- viewer `shell.css`: 테스트로 앱 DS에 고정돼 있어 문제가 없다.

## 커버리지

| 모듈 | P1 | P2 | P3 | P4 |
|---|---|---|---|---|
| 라운드 1 변경 파일 111개 | 완료 | 완료 | 완료 | 완료 |
| CLI | 완료 (config 쓰기·init 롤백 재추적) | 완료 | 완료 (staged write, init 롤백, control proxy) | 완료 |
| schema + fixtures | 완료 | 해당 없음: 데이터 | 해당 없음: 데이터 | 완료 |
| app main (conversation, agentAuth, mcpConnectors, onboarding, serve, update 등) | 완료 | 완료 (fence, runner 환경, 승인 카드, 업데이트, 딥 링크) | 완료 (대화 service 내부 줄 단위) | 완료 |
| preload | 완료 | 완료 | 완료 | 완료 |
| renderer | 완료 | 완료 | 완료 (컴포넌트 약 30개 + hook 5개) | 완료 (CSS 재조사, host 중복) |
| app/runtime, app/scripts | 완료 | 완료 | 완료 | 완료 |
| eval | 완료 (HTMLParser 14곳) | 해당 없음: 개발 도구 | 완료 | 완료 |
| `.github/workflows` | 해당 없음 | 완료 | 해당 없음 | 완료 |

## postmortem 적용 점검

- 라운드 1이 추가한 항목과 재발 줄: 모든 검색을 이 HEAD에서 다시 돌렸다. 재발은 없다. 다만 2026-11 재발 줄 하나가 실제보다 넓게 적혀 있다(R2-P4-01).
- 2026-11의 '실행 필요' 76개 중 9개를 정적으로 다시 판정했다. 재발 1(R2-P4-02, 2026-11-26), covered 8.
- 2026-11-19(MCP 승인 인수): ACP 쪽 재발(R2-P2-01).
- 2026-10-25(오래된 실패가 새 결과를 덮음): renderer 재발(R2-P3-03).
- 2026-11-17(root 키 정리): renderer 쪽 부분 공백(R2-P3-02).
