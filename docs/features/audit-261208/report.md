# audit-261208 — 성능 집중 전체 감사 (1라운드)

- 실행일: 2026-12-08
- 대상: develop `27084787c` (깨끗한 작업 트리). 1차 리뷰는 `7527aeaa2` 이후 변경 없음.
- 범위: 전체 코드베이스. 사용자 요청으로 성능을 주 관점으로 두고, 기본 4관점(계약·경계·수명주기·유지보수)은 2차에 나눠 돌렸다.
- 진행: 1차(성능 주 리뷰어 + 보조 1, 4관점은 v0.1.41 이후 변경 위주), 2차(4관점이 1차가 건너뛴 모듈을 커버). 관점당 동시 최대 2개(감사 스킬 규칙).
- 상태: **부분 완료(중간 점검)**. 아래 '검토하지 못한 범위'가 남아 있다.
- 리뷰어 근거: `.scratch/audit/261208/{performance,performance-helper,contracts,contracts-2,boundaries,boundaries-2,lifecycle,lifecycle-2,maintainability,maintainability-2}.md`

## 검토하지 못한 범위와 실행 한계 (먼저)

- 정적 검토가 기본이다. 성능 리뷰어만 격리 앱 측정 1회와 Node 마이크로 벤치를 돌렸다. P-1·P-2·P-3·P-13의 실제 프레임 영향은 함수 비용 × 렌더 빈도로 추정했다.
- 본문을 끝까지 읽지 못한 파일: `conversation/{service,dispatcher,process,sessions,prompt,summary,runners,transport,acp*}.ts`의 submit·sendNow·steer 경로, `agentAuth/{manager,fence,storage,vault}.ts`, `mcpConnectors/{service,files,store}.ts`, `App.tsx`, `ShellSidebar.tsx`, Settings 페이지, onboarding·update 서비스 본문, `workState`·`conversationWork`·uiState 파서·folderStore 마이그레이션, Go CLI `check`·`canvas`·`export`(뷰어 제외)·`repo` 본문, `eval/{judge,record,real-state}`, control-eval `checks`·`judging`, `prototype/**`.
- 실행 확인이 필요한 의심: Codex app-server 하위 프로세스 그룹 정리(이미 문서화된 미검증), automount 경로의 동기 realpath(관찰), L-1, P-12, P-13.

## 발견

### Medium

**B-1 reload hold 동안 옛 iframe의 commit이 새 iframe의 위조 링크를 증명한다** (경계, 1차. 화면에 보임. 결정된 동작 복원)
- 트리거: 악성 canvas B가 reload되는 동안(첫 layout 후 최대 1 s) 살아 있는 옛 iframe이 같은 folder key의 sibling C로 스스로 navigate한다(`app/src/main/canvasFrame.ts:77-85`). main이 `canvas:frames`로 [B, C]를 보낸다(`index.ts:961-964`, `seenProof.ts:19-21`). 새 iframe이 href C로 `layout`을 위조하면 `markShown`(`CanvasController.ts:2704-2724`)이 C를 증명된 것으로 받아 `state.open`을 C로 바꾼다.
- 영향: 헤더, 사이드바, 대화 대상, `selection:set`, `doan active`가 C를 가리키는데 보이는 문서는 B다. swap 뒤에도 C가 유지된다.
- 근거: ARCHITECTURE §3 'Untrusted messages', POSTMORTEM 2026-12-07 'canvas 메시지에서 끌어낸 정체성은 main 쪽 증명이 필요하다'. #570이 다시 열었다.
- 수정: `outgoing !== null`인 동안 linked href는 증명되지 않은 것으로 다루고, swap 뒤 `framesCommitted`에서 다시 판정한다. 회귀 테스트.

**P-1 Overview와 캔버스 패널이 렌더마다 이력 전체를 다시 접는다** (성능. 안 보임)
- `ProjectOverview.tsx:214-226,493,499`와 `CanvasConversationPanel.tsx`의 같은 자리에서 `threadItems`·`threadCommands`·`turnOf`·`stripState`(4회)를 memo 없이 계산한다. 렌더는 delta·1 s 시계·토스트 tick마다 일어난다. 렌더 1회 비용: 이벤트 4,125개 6.7 ms, 13,750개 33 ms, 27,500개 116 ms. `state.ts:81`의 `messages.find`가 이벤트 수보다 빨리 늘게 한다(main fold도 같이 씀).
- 수정: `thread.events` 기준 memo, `messages.find`를 Map 조회로.

**P-2 스트리밍 reveal이 매 프레임 답 전체 Markdown을 다시 파싱한다** (성능. 안 보임)
- `ConversationThread.tsx:493-500`이 `flushSync`로 동기 실행. 파싱 1회 2,000자 2.2 ms, 8,000자 7.7 ms, 20,000자 21.7 ms.
- 수정: 안정된 앞부분 캐시와 꼬리만 재파싱하거나 프레임당 파싱 상한.

**P-3 토스트가 떠 있는 8초 동안 App 전체가 100 ms마다 다시 렌더된다** (성능. 안 보임)
- `toastState.ts:67`이 매 tick 새 상태를 만들지만 `remainingMs`는 그려지지 않는다. 70–90 ms/s.
- 수정: 남은 시간은 ref, 만료는 setTimeout.

**P-4 스트리밍 delta마다 알림 이름을 위해 대화 인덱스 전체를 동기로 읽는다** (성능. 안 보임)
- `notifyService.ts:59`의 `conversationStore.list()`. 알림이 실제로 나가는 이벤트 타입은 4개뿐.
- 수정: 알림이 나갈 이벤트에서만 읽거나 이름 캐시.

**P-5 `doan_search_conversations`가 결과 한도 검사 전에 전 이력을 펼친다** (성능. 안 보임)
- 측정: 714+319 ms, RSS 519 MiB 후 `result_limit`. 수정: 한도에 닿으면 즉시 중단하는 스트리밍 탐색.

**P-6 줌 단계마다 OOPIF가 다시 래스터된다** (성능. **사용자 결정 필요**: 줌 중 스냅샷 표시는 화면이 바뀐다) → BACKLOG.

**M-1 내보낸 뷰어의 disabled pointerup 대체 규칙에 테스트가 없다** (유지보수, 1차. 안 보임)
- `cli/internal/export/viewer/inspectSelection.js:240-243,292-302`가 앱 규칙(`canvasScript.ts:1600-1603,1637-1650,2171-2172`)을 따로 구현. `exportViewer.test.ts:1811-1820`은 정지 ⌘-click만 본다. POSTMORTEM 2026-12-07 Prevention을 뷰어에서 못 지킴.
- 수정: 실제 Playwright 입력 테스트 4건(4 px 초과 드래그, 놓을 때 ⌥, 다른 대상에서 놓음, disabled fieldset legend click 1회).

### Low

- **P-7** 1 s 시계가 App 전체를 매초 다시 렌더(1회 7–9 ms), 표시는 분 단위. 수정: 시계를 쓰는 컴포넌트로 상태를 내린다.
- **P-8** `doan_wait_conversation`이 poll마다 이력 전체를 다시 읽는다. 수정: seq 이후만 읽기.
- **P-9** `doan ls`/`check`가 캔버스당 약 3.9 ms 선형(725개면 2.84 s), 쓰지 않는 원본 바이트(`Data`)를 들고 있다. 수정: 필요한 필드만 보관.
- **P-10** JS 애니메이션 캔버스에서 `layout`을 중복 확인 없이 보낸다(실측 45.7회/s, CPU 약 1.4%, 프레임 8개). 수정: 직전과 같으면 보내지 않음.
- **P-11** `drawMarks`가 pan 스텝마다 같은 className·textContent를 다시 쓴다. 수정: 바뀔 때만 쓰기.
- **P-12** (의심) pan·zoom 스텝마다 ui-state 전체를 IPC로 보내고 main이 JSON을 5번 처리. 수정: 디바운스.
- **P-13** (의심) 긴 대화를 열 때 모든 답을 한꺼번에 파싱(답 300개면 0.7 s 이상 추정). 수정: 보이는 범위만.
- **P-14** 모든 제공 파일이 `Cache-Control: no-store`라 2 MB 폰트를 reload마다 다시 받는다(`serve/server.ts` ~116). 수정: `.html` 외에는 ETag 재검증(`no-cache`).
- **P-15** 제공 파일이 2,000개를 넘으면 시작할 때마다 썸네일을 전부 다시 찍는다(한도 초과 시 무작위 signature). 수정: 결정적 signature.
- **P-16** 줌 뒤 translate가 device pixel에 맞지 않는다(흐림 미측정). 보고서에만 둔다.
- **P-17** 유휴 상태에서도 docked buddy가 60 fps, compositing 60 fps(GPU main 370–425 ms/3 s). **사용자 결정 필요**(PRODUCT의 숨쉬기) → BACKLOG.
- **L-1** (의심, 사용자 결정 필요) 약 250–400 ms 간격의 연속 쓰기 동안 reload hold가 상한 없이 가장 오래된 화면을 붙잡고 입력을 막는다(`CanvasController.ts:1120-1131,1160-1163,2583,2612`, `watch.ts:8,47-80`). ARCHITECTURE §3가 재시작을 정했고 POSTMORTEM 2026-12-08은 cap을 말한다. 먼저 300 ms 쓰기 루프로 재현 측정 → 보고서에만.
- **L2-1** 종료가 시작된 뒤에도 프로토타입 창을 새로 만들 수 있다(`index.ts:398-405,2112`, `prototypeWindow.ts:142-242,359-361`). 종료가 그 창이 닫힐 때까지 멈춘다. render·thumbnail 창은 막는다. 수정: `destroyForQuit`이 영구 닫힘 플래그를 세우고 `create`·`activate`가 따른다.
- **C-1** guide convention 4의 "64 px above top-level frames"가 ARCHITECTURE convention에 없다(#560). 수정: ARCHITECTURE에 규칙과 이유를 적는다(문서).
- **C2-1** `doan render`/`play`가 busy·project_not_open 외 거부에서도 앱 고정 문구를 그대로 낸다(`render_protocol.go:29-60,139`, `render_check.go:145`). ARCHITECTURE §4 'CLI reader' 위반, 지난 감사 CG1-1의 남은 부분. 수정: 코드별 CLI 문구 + 메시지 단언 테스트.
- **C2-2** render/play 신호 정리(`render_output.go:157-166`)가 §12 예외 목록에 없다. 수정: 문서.
- **C2-3** ARCHITECTURE 332행 "`v` 3–9 have their own handlers"가 코드와 다르다(실제 v3·4·6·7·10·11·13·14). 수정: 문서.
- **M-2** 클릭/드래그 경계 4 px가 뷰어에 리터럴로 복제(`inspectSelection.js:270,295,404` vs `TEXT_DRAG_PX`). 수정: `viewerInspect.mjs`로 공유.
- **M-3** `controlTools.ts:89,290,292`가 `PROVIDERS`·`MCP_PROVIDERS`를 리터럴로 복제. 수정: `z.enum(PROVIDERS)`.
- **M2-1** 다시 보내도 같은 거절이 나는 전송 오류 코드(`cli_missing`, `cli_install_failed`, `no_session`, `runtime_unsupported`)에 "Try again."을 띄운다(`dockedRules.ts:154-166`, `conversation/ipc.ts:299`). 수정: `known` 대조 테스트와 재시도 없는 문구(작은 문구 수정).
- **M2-2** 첨부 상한 10이 `attachments.ts:8`과 `messageText.ts:10`에 따로 있다. 수정: 하나로.
- **M2-3** renderer `sameCanvas`(`canvasConversationRows.ts:26-29`)가 main `sessions.ts:68-70`의 사본. 수정: 공유 모듈.
- **M2-4** eval Codex exec 헤더 해석이 `transcript.ts`와 `judge.ts` 두 벌이고 갈라졌다. 수정: `execHeaderEnd` 공유 + inline 형식 테스트.
- **M2-5** `eval/run.ts`가 SIGHUP을 처리하지 않는다(터미널을 닫으면 에이전트·임시 홈이 남음). 수정: SIGHUP 추가.

### 결함으로 올리지 않은 관찰
- automount 경로에서 제어 도구의 동기 realpath가 main을 멈출 수 있다(`handoff.ts:131-142`, `controlAttachments.ts:36-42`). 같은 uid라 새 권한은 없다.
- Antigravity runner의 링크 파일 쓰기 권한, 은퇴 트리의 제자리 삭제 2곳, `.claude.json`의 `doan-*` 서버: 문서화된 한계이거나 영향 없음.
- `runtime.ts:259-260`의 v11/v13 동기 throw 응답 코드 차이(CLI 결과는 같음), `App.tsx:1158`의 `selectedAt` 누락(실행 확인 필요).

## 분류(audit-loop)

| 처리 | 항목 |
|---|---|
| 사용자 결정 필요 → BACKLOG | P-6, P-17 |
| 보고서에만 | P-16, L-1(재현 측정 먼저), 관찰 항목 |
| 리드가 develop에서 바로(문서) | C-1, C2-2, C2-3 |
| 수정 배치 | 보드: B-1, P-10, P-11, P-12, M-1, M-2 · 렌더러 렌더 비용: P-1(렌더러), P-2, P-3, P-7, P-13 · 대화 main: P-1(`state.ts`), P-4, P-5, P-8, M2-1 · main 기타: P-14, P-15, L2-1, M-3, M2-2, M2-3 · CLI: P-9, C2-1 · eval: M2-4, M2-5 |

## 커버리지 요약

| 모듈 | 성능 | 계약 | 경계 | 수명주기 | 유지보수 |
|---|---|---|---|---|---|
| canvas script·board·viewer | 완료 | 완료(최근 변경) | 완료 | 완료 | 완료 |
| renderer (App, thread, Overview, sidebar, Settings) | 완료(시계·토스트·thread·Overview) | 부분 | 부분 | 부분 | 부분 |
| main conversation·runner·ACP | 완료(store·notify·control 경로) | 부분 | 완료 | 완료(quit·stop·usage) | 부분 |
| agentAuth·mcpConnectors | 얕음 | 부분 | 완료 | 완료 | 부분 |
| serve·watch·thumbnails·render windows | 완료 | 부분 | 완료 | 완료 | 부분 |
| prototype·play·onboarding·update | 얕음 | 부분 | 완료 | 완료 | 얕음 |
| Go CLI | 완료(ls/check/export) | 완료(envelope·schema·socket) | 완료 | 완료 | 부분 |
| eval | 해당 없음 | 부분 | 완료 | 완료 | 부분 |

## postmortem 대조
- 성능 관련 규칙 14개: 지켜짐. 2026-12-04 'history growth'가 놓친 곳 3개(P-1, P-4, P-8).
- 계약·경계·수명주기: 2026-10~12 해당 규칙 지켜짐. 재발 2026-12-07 forged layout href(B-1). 지난 감사 CG1-1·CG1-2 부분 수정(C2-1, C2-2).
- 유지보수: Prevention 400개 중 검색 370개 실행. 부분 재발 M2-1~M2-5, M-1, M-3.
