# 설계

조사 근거: develop `cdf84b8b0` 기준 코드 조사. 줄 번호는 in-app-control-cleanup 머지 뒤 달라질 수 있으므로 구현 전에 다시 찾는다.

## 영향 범위

- **앱 main**
  - `conversation/prepare.ts`: `routePrepare`의 외부 분기, `createPrepare` 전체(로그인 셸 probe, 설치 CLI 확인, profile 정규화, 외부 점유 확인), `judgmentCode`의 `legacy`.
  - `conversation/environment.ts`: legacy 실행 환경(`CLAUDE_CONFIG_DIR`·`CODEX_HOME` 명시). `promptSuggestionEnv`는 Doan 경로도 쓰므로 남긴다.
  - `conversation/io.ts`: `readSessionTail`, `codexOccupancy`(legacy 전용). `claudeOccupancy`, `codexSessionExists`는 남긴다.
  - `conversation/sessions.ts`: `sessionRecord`, `parseSessionRecords`, `pickSession`, `sameCanvas`, `SESSION_TAIL_BYTES`. `registryIdentity`·`registryRecordVerdict`·`mergeOccupancy`는 Doan 경로도 쓰므로 남긴다.
  - `conversation/types.ts`: `SessionRecord`, `UnavailableReason`의 `session_unverified`.
  - `conversation/ipc.ts`: `resumeTarget` 메서드와 분기, start의 `mode: "resume"`, `validateSendExtras`의 legacy 분기(legacy send 자체를 거절하므로).
  - `conversation/service.ts`: `StartRequest.mode "resume"`, `Prepared.lastCheckAt`, `checkSessionFree`·`sessionHeld`, owner 없는 start가 legacy owner가 되는 분기, legacy 전용 owner 분기.
  - `conversation/runners.ts`: `!input.owner` 분기(서비스 tier, `config/read` probe, 권한 기본값, organization pin, `claudePermission`). 모든 실행이 Doan 연결이 되므로 owner를 필수로 한다.
  - `claudeRunMode.ts`, `summary.ts`, `notifyService.ts`, `handoff.ts`, `usageLimit.ts`, `agentAuth/usageService.ts`·`usageTypes.ts`·`usageSchedule.ts`·`connection.ts`의 legacy 분기.
  - `onboarding/machine.ts`·`states.ts`: 로그인 셸 probe의 `CLAUDE_CONFIG_DIR`·`CODEX_HOME`(유일한 소비자가 `prepare.ts`).
  - `shellActivity.ts`: `sessions.jsonl` 읽기를 지우고 앱 대화 기록만 쓴다.
  - 프로토타입 창: `index.ts`의 `prototypeResume` 배선, `prototype/conversationScope.ts`의 `resumeTarget`, `preload/prototype.ts`, `preload/index.ts`의 `conversationResumeTarget`.
  - `app/src/formats/validate.ts`: `validateSessionRecord`.
- **유지**: `conversation/store.ts`의 owner 합집합과 `metadata()`, `agentAuth/metadata.ts`의 `validOwner`는 `legacy-external`을 계속 받는다. 바꾸면 legacy 항목 하나 때문에 `index.json` 전체가 `invalid`가 되어 모든 대화가 읽히지 않는다.
- **렌더러**
  - `canvasConversation.ts`(`ResumeTarget`, `resumeHeld`, `newConversationMode`의 resume, `unverifiedResumeText`), `canvasRun.ts`(resume 상태, `askResume`, `recheckResume`), `CanvasConversationPanel.tsx`(`ResumeChoice`, 연결 시각 줄, resume start).
  - `DockedComposer.tsx`·`dockedRules.ts`의 `resume` 모드와 fixed trigger, `resumeRefusalText`. `canvasCapture.ts`의 `CAPTURE_TERMINAL`, `App.tsx`의 `composerFixed`, `styles.css`의 `.cp-resume`·`.is-fixed`.
  - legacy external 대화의 composer는 읽기 전용 안내로 바꾼다(아래 '화면').
  - 사용량 링 숨김(`useRingUsage`, `contextDrawer.ts`의 `usageHidden`)은 읽기 전용 legacy 대화에도 그대로 적용한다.
- **CLI**: `cli/internal/cli/sessions.go`의 기록 함수(`sessionFromEnvironment`의 기록 부분, `priorSessions`, `recordSessions`, `openSessionDirectory`, `openSessionLog`), `check.go`의 호출, `run.go`의 `Session` 필드, `cli/internal/formats/validate.go`의 sessions 등록. `work_rules.go`의 `workSession`은 `doan work`가 쓰므로 남긴다.
- **형식**: `schema/sessions.v1.schema.json`, `schema/fixtures/sessions/`(valid 6, invalid 46) 삭제.
- **문서**: PRODUCT·ARCHITECTURE의 legacy 문장(아래 '문서 갱신'), `docs/design/canvas-conversation.md`·`canvas.md`·`conversation.md`의 resume 항목, BACKLOG.

## 화면

- **새 대화 상태**: Terminal session 선택지와 "Linked by doan check at …" 줄이 없다. 지금 선택지가 없을 때의 새 대화 상태와 같다.
- **legacy external 대화**: 기록과 thread는 지금처럼 보인다. composer 자리에는 기존 composer 안내 형식(버튼 없음, 문구만)으로 다음을 보인다.
  - 초안 문구: "This conversation continued a terminal session, which Doan no longer runs. Start a new conversation to keep working on this canvas."
  - clarify preset 기준: 무엇이 안 되는지(이어 보낼 수 없다), 이유(터미널 세션 대화는 더 이상 실행하지 않는다), 남은 길(새 대화). 내부 용어 "legacy external"은 쓰지 않는다.
  - 새 draft canvas는 그리지 않는다. 기존 composer 안내 표시를 재사용하므로 문구만 바뀐다.
- **Capture area·프로토타입 창**: 터미널 세션 때문에 막히던 경우가 사라진다. legacy 대화가 열려 있으면 composer가 읽기 전용이므로 Capture area는 지금 legacy 대화일 때처럼 막힌다.

## 순수 함수 (`/tdd` 대상)

- `routePrepare(stored, request)`: 저장된 legacy owner와 resume 요청을 거절한다(기존 거절 코드 `session_unavailable`). 나머지는 account prepare로 간다.
- `newConversationMode`: resume 갈래가 없다.
- legacy external 대화의 composer 상태: 읽기 전용 안내, 보내기·첨부·picker 없음.
- `shellActivity`의 root별 활동 계산: 앱 대화 기록만 쓴다.
- index 판정: v1·v3의 legacy owner를 계속 받는다(회귀 고정).
- CLI: `doan check`가 기록하지 않는다(사용자 데이터 폴더에 쓰기 없음), 출력은 같다.

## 형식

- `sessions.v1`을 지운다. 이 스키마의 독자는 앱의 `sessions.jsonl` 읽기와 CLI의 기록뿐이고, 둘 다 사라진다. 버전을 올리지 않고 스키마와 fixture를 지운다.
- `index.json`, history, `drafts.json`은 바뀌지 않는다. 이전 빌드는 새 빌드가 쓴 데이터를 그대로 읽는다. 이전 빌드로 내려가면 legacy 대화를 다시 이어 갈 수 있을 뿐이다.
- `runtime.v1`은 legacy 필드가 없어 바뀌지 않는다.

## 관례·결정 영향

- PRODUCT §3: In scope 6(터미널 세션 이어받기), In scope 9의 legacy external 언급, Out of scope 3의 legacy 문장, 'Transport and evidence boundary'·'Association recording'·'Session identity and paths'·'Live terminal policy'의 legacy 부분을 지운다. 'Live terminal policy'는 Doan 연결 대화의 점유 확인 규칙만 남긴다.
- PRODUCT §5: 'Terminal session', trigger 문구, 첨부, Capture area, Send의 legacy 제외, 프로토타입 'Playing frame', Context window ring, usage limit, Quick Open의 legacy 문장. Quick Open은 legacy 대화를 계속 보인다(읽기 전용 대화도 기록이므로).
- ARCHITECTURE: §4 'Shell check session associations' 삭제, §3 프로토타입 IPC의 resume, §4의 legacy fence 예외, §7 'Shell activity'(앱 대화 기록만), 'Agent conversation runtime and IPC'의 외부 경로·'External occupancy'·`checkSessionFree`, index 형식 서술(legacy owner는 읽기 전용으로 받는다), 'Fence'의 legacy 예외, §8 `x/sys/unix`(세션 기록 용도가 사라지면 다른 용도 확인), §11 `sessions.v1`.
- fence 결정은 강해진다. fence 밖에서 사람의 실제 프로필로 에이전트를 돌리는 유일한 길이 사라진다.
- `doan check` 규칙 변경은 없다.

## 문서 갱신

마지막 task에서 PRODUCT·ARCHITECTURE를 고치고, 다음 BACKLOG 항목을 지운다: legacy external 제거 항목(이 feature), `CLAUDE_CONFIG_DIR` 정규화, terminal마다 다른 profile, 터미널 에이전트 대화를 앱 목록에 보이기(legacy 전제일 때), 이어받은 Claude 세션의 소스 접근, Known defects의 "Continuing a terminal session drops attachment chips". 일부만 legacy인 항목(Docked buddy의 resume choice, Turn indicator, external-session atomic exclusion, terminal-session Permission trigger, Finder ⌘V)은 legacy 부분만 지운다.

## 회고에서 가져온 함정

- 2026-11 'One Claude registry record Doan could not accept hid every terminal session continue in its profile', 'A Claude CLI killed before its own cleanup left a registry record…': Claude 점유 확인 코드는 Doan 경로도 쓴다. legacy 전용(`codexOccupancy`)만 지우고 공유 코드는 남긴다.
- 2026-10 'A session association was mistaken for stored Codex session presence': 세션 존재 확인(`codexSessionExists`)은 Doan 경로가 쓰는지 확인한 뒤 남긴다.
- 2026-11 'Evaluation unit checks inherited the real session-recording runtime': 기록이 사라지면 eval의 `DOAN_RUNTIME` 격리는 기록 때문에는 필요 없어진다. 다른 용도(runtime 파일)가 있으므로 격리는 그대로 둔다.

## PoC 의존

없다. 지우는 일이고, 남는 경로(Doan 연결)는 이미 기본 경로다.

## 한계

- 이전 빌드로 내려가면 legacy 대화를 다시 이어 갈 수 있고, `doan check`가 다시 기록한다. 데이터 손상은 없다.
- 터미널 에이전트가 `doan check`만 하고 앱 대화를 쓰지 않은 worktree는 프로젝트 재진입 때 선택 신호가 없다.
