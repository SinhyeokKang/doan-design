# 감사 보고서 — 0.1.36 릴리스 범위 (audit-261202)

- 실행일: 2026-12-02
- 대상: develop `d0a36adce`, 작업 트리 깨끗함
- 요청 범위: 0.1.36 릴리스에 들어갈 변경만. `v0.1.35`..`d0a36adce`의 머지 PR 16개(#464–#479), 문서를 뺀 소스 파일 316개. 바뀌지 않은 기존 코드는 이번 변경이 그 코드를 틀리게 만든 경우만 봤다.
- 상태: **완료(정적 감사)**. 런타임 동작은 확인하지 않았다.
- 방식: 관점별 읽기 전용 리뷰어 4명(계약·경계·수명 주기·유지보수)과 리드의 소스 검증. 원본 근거는 `.scratch/audit/261202/`.

## 검토하지 못한 부분과 한계

- 컴포저 하단·팝오버·Jump to latest 여백은 CSS와 상수만 봤다(실앱 확인은 리드의 런타임 점검에서 별도로 진행 중).
- `antigravityConfig.ts` 파일 입출력 내부, `ProjectSettingsPage`의 포커스 규칙은 훑어보기만 했다.
- 펜스 안에서의 실제 Grok 로그인, 실제 provider 턴은 정적 감사로 확인할 수 없다.
- 문서 전수 대조는 `/doc-check`의 몫이라 하지 않았다.

## 발견 사항

### Medium

**A-1. v3 프로젝트에서 저장 방식을 바꾸면 소스 경로 이동 안내가 잘못 뜬다** (계약)
- 조건: config가 v3(이름 있는 소스)인 프로젝트에서 Project Settings의 Doan files를 Include in Git ↔ Keep out of Git으로 바꾼다.
- 경로: `doan config --storage`의 응답에는 저장 방식 전환 안내가 `guidance`로 들어 있다(`cli/internal/cli/config.go:174-179`). 앱은 `if (reply.guidance && reply.sources?.[0]?.name) setGuidance(...)`로 섹션과 상관없이 v2→v3 승격 안내를 띄운다(`app/src/renderer/ProjectSettingsPage.tsx:222`).
- 영향: 아무 경로도 옮기지 않았는데 "소스 경로가 `.doan/sources/<name>/` 아래로 옮겨졌으니 캔버스 링크를 고치라"는 안내가 Dismiss 전까지 남는다.
- 기준: ARCHITECTURE §12 `doan config`는 `guidance`를 승격 안내와 저장 방식 전환 안내 두 가지 뜻으로 쓴다.
- 최소 수정: 승격 안내는 소스 섹션의 쓰기(`section === "source"`)에만 띄운다. v3 프로젝트의 저장 방식 전환 테스트를 더한다.

**A-2. handoff와 `doan send`로 시작되는 대화가 사용할 수 없는 소스의 차단을 우회한다** (수명 주기·경계, 같은 결함)
- 조건: 턴이 도는 동안 프로젝트의 소스 하나를 쓸 수 없게 된다(폴더 이동·삭제, 이 Mac에 링크되지 않은 소스가 pull로 추가됨). 그 턴이 `doan handoff`를 요청하거나, 대화가 없는 캔버스로 `doan send`를 보낸다.
- 경로: 소스 상태 검사는 렌더러 IPC의 `start`에만 있다(`app/src/main/conversation/ipc.ts:181`). `ConversationService.startHandoff`는 `this.start()`를 바로 부르고(`service.ts:1555-1566`), 서비스가 쓰는 확인 콜백은 프로젝트 등록과 캔버스 목록만 본다(`app/src/main/index.ts:1408-1414`). 이어서 준비 단계가 쓸 수 없는 소스를 조용히 빼고 실행한다.
- 영향: overlay로 막힌 프로젝트에서 소스가 빠진 새 대화가 시작된다.
- 기준: PRODUCT §5 'Unavailable sources'("no conversation starts in it from any window"), ARCHITECTURE의 같은 규칙("a late or other-window start is refused too").
- 최소 수정: 새 대화 시작 검사를 서비스가 쓰는 확인 콜백으로 옮겨 `project_not_open`을 던진다. handoff는 기존 처리로 `refused`가 된다. 서비스 수준 테스트를 더한다.
- 결정 필요(이번에 고치지 않음): 이미 있는 대화로 가는 전송(큐, 사용량 한도 대기 메시지, 대화가 있는 캔버스로의 `doan send`)도 막을지는 PRODUCT에 없다.

### Low

**A-3. 메시지 Copy가 화면과 다른 Markdown 판정으로 링크를 바꾼다** (유지보수)
- 화면은 react-markdown + remark-gfm으로 그리지만, Copy는 자체 스캐너(`app/src/renderer/threadCopy.ts:70-139`)를 쓴다. 인용문 안의 펜스나 4칸 이상 들여쓴 펜스 안의 `doan:` 링크를 칩 이름으로 바꾼다. 참조형·꺾쇠 링크는 반대로 바꾸지 않는다.
- 기준: PRODUCT §5의 Copy 규칙("code fences 밖의 doan 링크만 바꾼다").
- 최소 수정: 인용문·목록 들여쓰기 펜스 케이스를 스캐너와 테스트에 더한다(렌더러와 같은 mdast를 쓰는 방식은 더 큰 변경).

**A-4. 은퇴한 Cursor가 주석과 design 문서에 남아 있다** (유지보수)
- `app/src/main/mcpConnectors/presets.ts:6`(Grok Build가 빠짐), `app/src/main/conversation/acp.ts:78,109`, `docs/design/shell.md:58,64,78,182`(64행의 provider 순서가 코드와 다름), `docs/design/conversation.md:418`.
- 영향: 다음 `/design-sync`·`/ux-audit`가 낡은 기준을 읽는다.
- 최소 수정: 현재 provider로 고친다.

**A-5. app-socket v2/v3의 provider 값을 버전 변경 없이 바꿨다** (계약, 결정 필요)
- PR #472가 `"cursor"`를 `"grok"`으로 바꿨다(의도된 변경). v0.1.35 CLI가 새 앱에 붙으면 grok이 든 응답을 스키마 위반으로 거부한다. 앱이 설치하는 `doan`은 번들을 가리켜 보통 함께 갱신되지만, ARCHITECTURE §4에 허용된 단절로 적혀 있지 않다.
- 결정 필요: 허용된 단절로 문서화할지, 버전을 올릴지.

**A-6. (의심) 다른 종류의 가상 소스 경로를 CLI가 Doan 폴더 파일로 볼 수 있다** (경계)
- v3 프로젝트의 `.doan/source/…`나 v2 프로젝트의 `.doan/sources/…`에 실제 파일이 있으면 `Config.IsSourcePath`(`cli/internal/repo/source.go:301`)는 소스 경로로 보지 않는다. 다만 `MetadataPath`(`cli/internal/repo/scope.go:140`)가 `.doan/` 아래의 canvases·ds·assets 밖을 서빙 범위에서 빼므로, 유지보수 리뷰어는 결과가 서버의 404와 같다고 봤다. `export`의 인라인 처리까지 같은지는 실행으로 확인해야 한다.
- 다음 확인: 두 방향의 fixture로 `ls`·`check`·`export`를 돌려 본다.

**A-7. (의심) Grok 임시 로그인 파일이 남을 수 있다** (수명 주기)
- 쓰기와 rename 사이에 Grok이 죽으면 `.<pid>.<n>.tmp` 파일이 프로필에 남을 수 있다. 프로브가 필요하다.

## 분류 (audit-loop)

| id | 사용자에게 보이는 변경 | 처리 |
|---|---|---|
| A-1 | 아니오(문서에 적힌 동작으로 되돌리는 버그 수정) | 수정 |
| A-2 | 아니오(문서에 적힌 동작으로 되돌리는 버그 수정) | 수정. 기존 대화로 가는 전송 문제는 보고서에만 남김 |
| A-3 | 아니오(문서에 적힌 Copy 규칙으로 되돌림) | 수정 |
| A-4 | 아니오(주석·문서 정리) | 수정 |
| A-5 | 결정 필요(ARCHITECTURE 규칙) | 보고서에만 남김(Low, 주 흐름 아님) |
| A-6 | — | 보고서에만 남김(의심, 실행 확인 필요) |
| A-7 | — | 보고서에만 남김(의심, 프로브 필요) |

## 관점별 커버리지

| 영역 | 계약 | 경계 | 수명 주기 | 유지보수 |
|---|---|---|---|---|
| CLI repo/config/sources | 추적 | 추적 | 추적 | 추적 |
| CLI check/canvas | 추적 | 경로 해석 | 해당 없음(상태 없음) | 추적 |
| CLI designskill/presets | 추적 | 해당 없음(정적 데이터) | 해당 없음 | 고아 검사 |
| CLI export | 추적 | 추적 | 해당 없음 | 추적 |
| main conversation/agentAuth/fence | 타입·저장 계약 | 추적 | 추적 | 추적 |
| main serve/watch/shell/config bridge | 추적(watch 제외) | 추적(watch는 diff) | 추적 | 추적 |
| renderer thread/turn-end card/composer | 추적 | IPC 경계 | 추적(composer는 CSS) | 추적 |
| renderer Project Settings/overlay/sidebar | Project Settings | IPC 경계 | 추적 | 추적 |
| schema + fixtures | 추적 | diff | 해당 없음 | 추적 |
| eval W21/O1–O3b | 추적 | 해당 없음(하네스) | 해당 없음 | 추적 |

## 포스트모템 적용 점검

- 2026-12 항목 14건과 이번 범위에 닿는 2026-11 항목(스텁 경로, fence 닫힘, `+build` 버전 비교, ACP 실패 코드, eval fake DTO, 프로젝트 키 상태, withheld 확인), 2026-12-01 '경쟁하는 첫 링크', 2026-12-02 Grok 임시 파일과 monorepo 그룹을 출시된 호출부에 대응시켰다. 모두 반영돼 있다(유지보수·수명 주기·경계 리뷰어).
