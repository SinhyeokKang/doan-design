# 코드베이스 감사 — 2026-12-09 (audit-loop 라운드 1/2)

- 실행일: 2026-12-09
- 대상: develop `2b93d605d` (origin/develop와 같음), 워크트리 깨끗함
- 범위: 저장소 전체 (CLI, 앱 main/preload/renderer, 공유 모듈, schema·fixture, app/runtime, app/scripts, eval, workflow)
- 상태: **완료 (정적 감사)**. 아래 '실행하지 않은 것'은 정적 감사로 판정할 수 없는 항목이다.
- 리뷰어: P1 계약·불변식, P2 경계, P3 생명주기·실패, P4 유지보수·회귀 방지 (+ 사용자 요청 CSS 컨텍스트 누수 전수 조사). 모두 Claude, 관점마다 보조 1개.
- 원자료: `.scratch/audit/261209-r1/` (로컬, 커밋하지 않음). 보안 경계 항목은 공격 경로를 이 문서에 적지 않고 로컬 노트에만 둔다.

## 실행하지 않은 것과 남은 범위

- 이번 감사는 읽기 전용이라 테스트·빌드·실제 앱 probe를 돌리지 않았다. 예외는 lead가 정규식 2개(P4-03, P4-07)의 시간을 직접 잰 것과, CSS 스피너 위치(P4-01)를 headless Chrome으로 잰 것이다.
- probe가 있어야 판정할 수 있는 항목: P2-01, P2-02, P2-05, P2-06, P2-08, P2-10, P1-05, P4-05, P4-06, P4-10.
- postmortem 2026-11 항목 224개 중 76개는 DOM, 타이밍, 레이아웃, 포커스처럼 실행해야만 드러나는 규칙이라 '실행 필요'로 남았다. 재발이 없다고 판정한 것이 아니다.
- 이전 로컬 보안 감사의 F5(control key가 provider 로그에 남는지)와 F6(첨부 경쟁 조건)는 다시 보지 않았다. `/sec-audit` 범위다.
- 업데이트 피드 신뢰는 코드에서 다시 확인했다(GitHub provider와 Squirrel.Mac 서명 검사). 이 확인으로 실제 서명 실패 경로가 검증된 것은 아니다.

## 발견 — High

### P4-03 대화 미리보기 정규식이 에이전트 출력에 지수 시간으로 되추적한다 (P4)
- 트리거: 끝난 대화의 마지막 메시지 앞 1,120자 안에 `-`가 50개 이상 이어지고 같은 줄 끝에 다른 문자가 붙은 줄이 있다.
- 영향: main 프로세스가 멈춘다. lead가 측정한 결과 대시 42개에서 129ms였고, 대시 6개마다 약 10배씩 늘어난다. 60개면 약 2분이다.
- 근거: `app/src/main/conversation/summary.ts:111` (표 구분선 패턴), 호출 경로 `preview()` (`summary.ts:101-103`) ← `conversation/service.ts`.
- 기준: POSTMORTEM 2026-11-30 — main이 신뢰할 수 없는 텍스트에 쓰는 정규식은 되추적하지 않아야 하고, 조작된 입력 테스트를 둔다.
- 수정: 셀 그룹이 모호하지 않게 고치거나 선형 루프로 바꾸고, 대시 1,000개 + 문자 입력으로 시간 제한 테스트를 둔다. `plain()`의 다른 패턴(`:116`의 lazy `[\s\S]*?`)도 같이 확인한다.
- 사용자 영향: 없음 (버그 수정).

## 발견 — Medium

### P4-07 렌더 응답의 그림자 길이 정규식이 세제곱 시간이다 (P4)
- 트리거: 캔버스 스크립트가 렌더 측정 응답의 그림자 부분(최대 1,792자)에 긴 숫자열을 넣는다. 경로는 `doan export --webp`, `doan render`, 프레임·요소 렌더 측정이다.
- 영향: 측정 1회에 main이 약 2.8초 멈춘다(lead 측정: 숫자 1,792개 → 2,767ms).
- 근거: `app/src/main/renderRect.ts:43` `-?(?:\d+\.?\d*|\.\d+)…px`, 호출 경로 `renderWindow.ts:378-380` → `parseMeasure` → `shadowOutsets`. 캔버스가 이 응답을 위조할 수 있다는 점은 `renderRect.ts:52` 주석에 적혀 있다.
- 기준: POSTMORTEM 2026-11-30.
- 수정: 숫자 패턴을 모호하지 않게 고치거나(`\d+(?:\.\d*)?`), 공백으로 토큰을 나눠 `parseFloat`한다. 1,792자 시간 제한 테스트를 둔다.

### P2-01 대화의 앱 제어 자격 증명이 같은 기기의 다른 에이전트 프로세스에 노출될 수 있다 (P2, probe 필요)
- 영향: 다른 대화의 에이전트가 그 대화의 권한 모드와 이름으로 앱 제어를 호출할 수 있다. ARCHITECTURE §4 'Built-in in-app control'은 자격 증명이 root, 대화, provider, runner에 묶인다고 정한다.
- 근거: 자격 증명이 provider 자식 프로세스에 전달되는 경로(`index.ts:1540-1545`, `conversation/runners.ts:437,451`)와 fence 프로파일(`agentAuth/fence.ts:20-27`). 자세한 경로는 로컬 노트에 있다. 이전 로컬 보안 감사 F4의 미해결분이다.
- 다음: 격리 probe로 노출 여부를 확인하고, 확인되면 자격 증명 전달 방식과 fence 규칙을 고친다.

### P2-02 서빙 범위 안의 하드 링크를 그대로 서빙한다 (P2, probe 필요)
- 근거: `serve/server.ts:105-111`은 `isFile()`만 확인하고 링크 수는 보지 않는다. 이전 보안 감사 SA-12의 미해결분이다.
- 다음: fence 안에서 그런 링크를 만들 수 있는지 probe한다. 만들 수 있으면 서버(와 export의 bounded read)에서 `nlink > 1`을 거부하고 fence 규칙을 정한다.

### P2-04 Codex MCP 도구 승인 카드가 Allow로 승인되는 인수를 보여 주지 않는다 (P2, 확인됨)
- 근거: `mcpConnectors/codexApproval.ts:28`은 요약을 도구 이름만으로 만든다. 그런데 Codex 0.166.0 fixture(`conversation/fixtures/codex-mcp-elicitation.json:16-17`)에는 `_meta.tool_params`가 있다.
- 기준: POSTMORTEM 2026-11-19 — MCP 도구 요약은 도구와 서버 다음에 인수를 보인다. ARCHITECTURE §7 'Claude MCP permissions'에 따라 Doan 커넥터 입력은 숨긴다.
- 수정: Doan 커넥터가 아닌 서버의 `tool_params`를 `clip`/`visibleText`를 거쳐 요약에 붙이고, 인수가 있는 fixture로 테스트한다.

### P2-05 ACP 승인 카드가 MCP 도구의 `command`/`path` 인수를 작업 자체처럼 앞세울 수 있다 (P2, 실제 프레임 필요)
- 근거: `conversation/acp.ts:105-121` `acpOperation`은 도구 종류를 보지 않는다. ACP MCP 권한 프레임 fixture가 없다.
- 다음: provider별 실제 프레임을 캡처해 MCP 호출 표지를 찾고, MCP 호출이면 "Run <tool> on <server>" 뒤에 인수를 붙인다.

### P2-06 fence가 Keychain 접근을 제한하지 않는다 (P2, probe 필요. 조용히 읽히면 High)
- 근거: `agentAuth/fence.ts:20-27`에는 Keychain 규칙이 없다. Claude와 Codex의 Doan 로그인은 login Keychain 항목이다(`providers.ts:145-150`). provider 간 격리는 Doan이 정하지 않는 항목 ACL에 기대고 있다. 기준은 ARCHITECTURE §7 'Fence'와 POSTMORTEM 2026-11-09다.
- 다음: 버리는 Keychain 항목으로 다른 provider의 fence 안에서 읽히는지 probe한다. 읽히면 파일 vault를 쓰는 provider의 fence에서 Keychain 서비스를 막는다.

## 발견 — Low

| ID | 관점 | 내용 | 근거 | 사용자 영향 |
|---|---|---|---|---|
| P4-01 | P4 | 캔버스 로드 실패 블록의 busy Retry 안 스피너가 4px 위로 뜬다. Loading 줄 전용 규칙이 버튼 안까지 닿아 DS 규칙을 덮는다(사용자 보고) | `styles.css:163` vs `ds/controls.css:322`; 측정 중심 224 vs 228 | 없음 (DESIGN 'Busy action' 복원) |
| P4-02 | P4 | 메뉴 행 busy 스피너 규칙이 `.conv-error` 메뉴에만 복사돼 있다. Worktrees 메뉴 Retry는 16px 기본 스피너를 쓴다 | `styles.css:1564`, `WorktreeSwitch.tsx:92-100` | 있음 (사용자가 같은 종류의 문제로 수정 요청) |
| P4-04 | P4 | 보드 폭 메시지를 다른 모듈의 문구 길이로 자른다 | `App.tsx:3822`, `CanvasController.ts:1104` | 없음 |
| P4-05 | P4 | Onboarding 버튼 여러 개가 자기 클릭으로 native `disabled`가 된다 (POSTMORTEM 2026-11-17 재발 의심) | `Onboarding.tsx:99,449-450,726,781,785` 외 | 있음 (포커스 위치, 기록된 규칙 복원) |
| P4-06 | P4 | 프리셋 검색에서 ArrowDown이 `preventScroll` 없이 포커스를 옮긴다 (2026-11-29 재발) | `ComposerParts.tsx:359` | 없음 |
| P4-08 | P4 | 끝 구두점 제거·stderr 가림 정규식이 이차 시간이다 | `renderer/skillWords.ts:7`, `conversation/providerCommands.ts:100`, `conversation/acpRunner.ts:214` | 없음 |
| P4-09 | P4 | Go 규칙의 TS 사본 4개에 drift 테스트가 없다 | `restore/uiState.ts:93`, `main/source.ts:17`, `conversation/commandAction.ts:18`, `serve/path.ts:43,57` | 없음 |
| P4-10 | P4 | 바깥에서 프로젝트·캔버스가 지워질 때 포커스 복구가 `refocusOnActivation`을 거치지 않는다 (2026-11-17 재발) | `ShellSidebar.tsx:252,486` | 없음 |
| P1-01 | P1 | 반영되지 않은 대화 `work update`도 `others`를 돌려준다. §4는 반영된 update에만 준다 | `runtime.ts:295-299`, `conversationWork.ts:17-18` | 없음 |
| P1-02 | P1 | §12의 `open --prototype` `busy` 조건에서 종료 중이 빠졌다 (문서만 고치면 됨) | `prototype/cliPlay.ts:51`, ARCHITECTURE.md §12 | 없음 |
| P1-03 | P1 | 폐기된 v9 `sort` 스텁이 runtime 테스트 6개에 남아 있다 | `runtime.*.test.ts` | 없음 |
| P1-04 | P1 | config `v`가 0, 음수, 소수여도 '새 버전 Doan' 안내가 나온다 | `cli/internal/repo/config.go:43-47`, `folderState.ts:90` | 없음 (스키마 복원) |
| P1-05 | P1 | `doan init`이 symlink를 해석한 token CSS 경로로 만든 config를 다시 검증하지 않는다 (재현 필요) | `cli/internal/cli/init.go:198-218,260` | 없음 |
| P1-06 | P1 | U+0130 소문자화와 `:443` 제거 방식이 Go와 TS에서 다르다 (withheld 판정, GitHub remote 판정). POSTMORTEM 2026-10-21 재발 | `repo/scope.go:115-122`, `repo/remotes.go:313`, `serve/path.ts:49-54`, `onboarding/repository.ts:57` | 없음 |
| P1-07 | P1 | eval 가짜 onboarding이 `storage`를 무시한다 | `eval/lib/socket.ts:408-433` | 없음 |
| P1-08 | P1 | 링크 소스 매핑 파일 거부가 에이전트에 `internal_error`(exit 1)로 나간다 | `repo/source_io.go:228,243,257,276,287`, `cli/source.go:211-217`, `cli/init.go:316-321` | 없음 (§12 오류 계약 복원) |
| P1-09 | P1 | eval Python 검사기가 중복 속성의 마지막 값을 쓴다. Go와 브라우저는 첫 값을 쓴다 | W7/W20/W5/W14/W1/W6b `checks.ts`, D1 `presets.ts`, `eval/lib/placement.ts` | 없음 |
| P1-10 | P1 | eval Python 검사기가 `<template>` 안을 살아 있는 마크업으로 읽는다 | W7/W20/W1/W12/W15, D1, W5, `placement.ts` | 없음 |
| P1-11 | P1 | control-eval 선택 읽기가 주석과 달리 v1을 쓴다 | `eval/control/runner/selection.ts:11,18` | 없음 |
| P2-07 | P2 | real-state 스냅샷이 FIFO에서 10초를 기다린 뒤 실패한다 (POSTMORTEM 2026-11-15 재발) | `app/runtime/real-state.ts:11-17` | 없음 |
| P2-09 | P2 | 커넥터 상태 읽기가 등록 URL을 비교하지 않는다 (2026-11-18의 미검증 한계) | `mcpConnectors/service.ts:893-910` | 없음 |
| P2-10 | P2 | Claude MCP 로그인 링크 파일을 같은 fence의 다른 프로세스가 쓸 수 있는지 (probe 필요) | `fence.ts:97-100`, `mcpConnectors/service.ts:932-968` | 없음 |
| P3-01 | P3 | 종료 중 프로토타입 창 정리가 throw하면 썸네일 서비스 종료가 건너뛰어진다 | `app/src/main/index.ts:2119`, `index.test.ts:2098` | 없음 |
| P3-02 | P3 | control-eval `closeElectron`이 15초 타이머를 지우지 않는다 | `eval/control/runner/app.ts:145` | 없음 |
| P3-03 | P3 | CLI staged write가 fsync 없이 rename한다. Doan이 소유하지 않는 팀 파일도 대상이다 | `cli/internal/repo/staged.go:56-74` | 없음 |

### 사용자 결정이 필요한 것 (수정하지 않음)

- **P2-03**: 커밋된 `serve`가 `.env*`/`.git` 말고 Git이 무시하는 로컬 비밀 파일도 가리킬 수 있다. 지금의 고정 목록을 유지할지, Git이 무시하는 항목도 거부할지 정해야 한다(ARCHITECTURE §3 'Never served'). Low.
- **P2-08**: URL이 없는 `doan-*` Claude 등록을 어떻게 다룰지 ARCHITECTURE §7 'Registration'이 정하지 않았다. 지금은 Claude reconcile 전체가 실패한다. 에이전트가 자기 provider 상태만 망가뜨리므로 권한 상승은 없다. Low.
- **P1-04 일부**: `1e400`처럼 3보다 큰 정수를 '새 버전'으로 볼지. 0, 음수, 소수는 스키마상 오류라 고친다.

## CSS 컨텍스트 누수 전수 조사 (사용자 요청)

방법: `styles.css`, `ds/controls.css`, `ds/surfaces.css`, `doany.css`에서 둘 이상의 compound로 된 규칙을 모두 대상으로 했다. 각 규칙이 DS 컴포넌트 내부(스피너, Lucide svg, kbd, busy 버튼)에 닿는지를, 실제로 그 컨텍스트에 렌더되는 JSX 조건까지 따라가 확인했다. 대상은 스피너 렌더 지점 52곳과 `retryButton` 호출 19곳이다.

- **실제 누수**: `styles.css:163` 하나뿐이다(P4-01).
- **같은 종류의 불일치**: `styles.css:1564`(P4-02). DS 버튼 규칙을 한 메뉴에만 복사했다.
- **잠재 누수** (지금 마크업은 해당하지 않음):
  - `styles.css:260` onboarding 유리 배경 규칙이 `[data-disabled]`와 `[aria-busy]`를 빼지 않는다.
  - `styles.css:50` `.recovery .doan-button`은 쓰는 마크업이 없는 죽은 규칙이다.
  - `.queue-status`(`DockedComposer.tsx:870`)에서 DS alert 아이콘 여백 때문에 캡션 행이 16px가 아니라 20px일 수 있다(측정 안 함).
- **누수 아님**: 나머지 스피너·아이콘·kbd 컨텍스트 규칙은 DS 버튼을 담지 않거나 DS와 같은 값을 준다. 행별 근거는 로컬 노트에 있다.
- **테스트 공백**: `ds/controls.test.ts:349-355`는 예전 선택자 5개만 막는다. 버튼 안 스피너 위치를 고정하는 테스트가 없다.

## 커버리지

| 모듈 | P1 계약 | P2 경계 | P3 생명주기 | P4 유지보수 |
|---|---|---|---|---|
| CLI (`cli/cmd`, `cli/internal/*`) | 완료 | 완료 (쓰기·삭제 경로) | 완료 | 완료 (Go↔TS 전수, shim 없음) |
| schema + fixtures | 완료 (양 언어 대칭) | 해당 (control-auth) 완료 | 해당 없음: 데이터 | 완료 |
| app main 최상위 (runtime, control*, render*, index) | 완료 | 완료 | 완료 | 완료 (정규식 459개 측정) |
| app main `conversation/` | 완료 (work, 대화 상태) | 완료 (runner 인수·환경, handoff, 첨부) | 완료 | 완료 |
| app main `agentAuth/`, `agentSetup/` | 완료 (state, usage) | 완료 (fence, 서명·사용량 spawn) | 완료 | 완료 |
| app main `mcpConnectors/` | 완료 | 완료 | 완료 | 완료 |
| app main `onboarding/` | 완료 (v2 생성·소비) | 완료 (앱 쪽) | 완료 | 완료 |
| app main `serve/`, `prototype/`, `playSession/`, `document/`, `update/` | 완료 | 완료 (업데이트 피드는 lead가 확인) | 완료 | 완료 |
| preload | 완료 | 완료 | 완료 | 완료 |
| renderer (top, ds, components, prototype, public) | 완료 (CLI JSON 읽기) | 완료 (IPC 송신 범위) | 완료 (12개 컴포넌트 + CanvasController) | 완료 (CSS 전수) |
| `app/src/{brand,formats,restore}` | 완료 | 해당 없음: 경계 입력 없음 | 완료 (restore) | 완료 |
| `cli/internal/export/viewer` | 완료 | 완료 | 완료 (`viewerApp.js`는 생성물이라 해당 없음) | 완료 |
| app/runtime, app/scripts | 완료 | 완료 | 완료 | 완료 |
| eval (lib, control, scenarios) | 완료 (`control/runner/round.ts`·`cleanup.ts`·`eval/lib` 정규식 파서는 lead가 확인: CLI·앱 JSON을 파싱하지 않고 provider 기록만 읽음) | 해당 없음: 개발 도구 | 완료 | 완료 |
| `.github/workflows` | 해당 없음 | 완료 (토큰·권한) | 해당 없음 | 완료 |

## postmortem 적용 점검

- 2026-12 (75개): 코드 규칙은 모두 대조했다. 재발 후보는 2026-12-06의 renderer 상태 정리 규칙 하나다. 이 규칙은 글자 그대로는 지켜지지 않지만, main 창은 종료 때만 실제로 닫히므로 트리거가 없다.
- 2026-11 (224개): 적용됨 100, 재발 4(P4-03, P4-05, P4-06, P4-10), 코드 제거 1, 프로세스 규칙 43, 실행 필요 76.
- 2026-10 (102개): 대부분 코드가 제거돼 해당 없음이다. TS/Go 차이 규칙의 재발 1건(P1-06)이 있다.
- 경계와 생명주기 관점에서 따로 대조한 규칙: P2가 28개, P3가 약 40개다. 재발은 P2-04(2026-11-19), P2-07(2026-11-15), P3-01(2026-11-23·12-08 부분 공백)이다.
