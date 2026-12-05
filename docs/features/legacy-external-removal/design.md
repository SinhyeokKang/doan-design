# 설계

조사 근거: develop `4be6c987a` 기준 코드 조사와 feature-review 네 관점. 줄 번호는 in-app-control-cleanup 머지 뒤 달라지므로 구현 전에 다시 찾는다.

## 영향 범위

### 지우는 것: legacy 실행

- `conversation/prepare.ts`: `routePrepare`의 외부 분기와 `ExternalPrepare`, `createPrepare` 전체(로그인 셸 probe, 설치 CLI 확인, profile 정규화, 외부 점유 확인), `judgmentCode`와 `agentAuth/connection.ts` `judgeConnection`의 `legacy` decision.
- `conversation/environment.ts`: `agentEnv`, `AgentProbe`, legacy 실행 환경. `promptSuggestionEnv`는 Doan 경로도 쓰므로 남긴다(Doan 경로 환경은 `agentAuth/environment.ts`).
- `conversation/io.ts`: `readSessionTail`, `codexOccupancy`, `fileHolders`, `parseHolders`, `FileHolder`(lsof 경로, `codexOccupancy`만 쓴다).
- `conversation/sessions.ts`: `sessionRecord`, `parseSessionRecords`, `pickSession`, `SESSION_TAIL_BYTES`.
- `conversation/types.ts`: `SessionRecord`, `UnavailableReason` 타입 전체(resumeTarget 전용), `DirectoryFacts`.
- `conversation/ipc.ts`: `resumeTarget` 메서드와 분기, start의 `mode: "resume"`.
- `conversation/service.ts`: `StartRequest.mode "resume"`, `Prepared.lastCheckAt`, `checkSessionFree`·`sessionHeld`, owner 없는 start가 legacy owner가 되는 분기, 실행 쪽 owner 분기(`input.owner ?`로 갈리는 review·noteMode·handoffTurns·Fast·`DOAN_HANDOFF`). `submitOnce`가 저장된 대화에 보내던 `mode: "resume"`은 send 전용 요청으로 바꾼다(계정 prepare는 `request.mode`를 읽지 않는다). `this.reserve(...)`는 owner 없는 `Prepared` 리터럴 대신 키만 받는다.
- `conversation/runners.ts`: `!input.owner` 분기(서비스 tier의 `"legacy-external"`, `config/read` probe 생략, 권한 기본값 생략, organization pin 생략, `claudePermission` 생략). owner를 필수로 한다.
- `agentAuth/usageTypes.ts`의 `turnEnd.owner`, `usageService.ts`의 owner 없는 실행 분기.
- `onboarding/machine.ts`·`states.ts`: 로그인 셸 probe의 `CLAUDE_CONFIG_DIR`·`CODEX_HOME`. probe는 위치 기반이므로 printf 순서와 `parseShellProbe`의 줄 인덱스를 함께 바꿔 `promptSuggestion`이 밀리지 않게 한다.
- `shellActivity.ts`: `sessions.jsonl` 읽기와 `readShellActivity`의 `userData` 인자(`index.ts` 호출부 포함). `incomplete`는 store 읽기 실패만 뜻하게 된다.
- 프로토타입 창의 터미널 work 표시 전체: `index.ts`의 `prototypeHeldSession`·`prototypeResume`·`PROTOTYPE_CHANNELS.work`·`workChanged`, `prototype/conversationScope.ts`의 `prototypeWorkItems`·`ResumeSession`·`BY_CANVAS`의 `resumeTarget`·start mode 필터, `preload/prototype.ts`의 `getWork`·`onWorkChanged`, `preload/index.ts`의 `conversationResumeTarget`, `renderer/prototype/conversationRun.ts`의 work 사용.
- `app/src/formats/validate.ts`: `validateSessionRecord`.
- 렌더러: `canvasConversation.ts`의 `ResumeTarget`·`resumeHeld`·`newConversationMode`의 resume·`unverifiedResumeText`, `canvasRun.ts`의 resume 상태·`askResume`·`recheckResume`, `CanvasConversationPanel.tsx`의 `ResumeChoice`·연결 시각 줄·resume start·`composerFixed`, `DockedComposer.tsx`·`dockedRules.ts`의 `resume` 모드·fixed trigger·`resumeRefusalText`, `canvasCapture.ts`의 `CAPTURE_TERMINAL`, `App.tsx`의 `composerFixed` 사용, `styles.css`의 `.cp-resume`·`.is-fixed`. 사용량 링 숨김의 legacy·terminal session 갈래(`useRingUsage`, `contextDrawer.ts` `usageHidden`, `ContextRing` hidden)는 composer가 통째로 안내로 바뀌므로 고아가 되어 지운다.
- CLI: `cli/internal/cli/sessions.go` 파일 전체(`sessionFromEnvironment`·`sessionSettings`·`sessionRecording`·`sessionDirectory`·`sessionCanvasKey`·`priorSession(s)`·`recordSessions`·`openSessionDirectory`·`openSessionLog`), `check.go`의 호출과 고아가 되는 `checkInput`의 `inspected` 콜백·"A path error records nothing" 주석, `run.go`의 `Session` 필드, `cli/internal/formats/validate.go`의 sessions 등록, `sessions_test.go`. `work_rules.go`의 `workSession`은 `doan work`가 쓰므로 남기고 그 주석에서 "shell check session associations"를 덜어낸다. `recordSessions`는 실패를 삼키고 반환값이 없어 종료 코드·nextSteps·경고에 영향이 없다.
- 형식: `schema/sessions.v1.schema.json`, `schema/fixtures/sessions/`(valid 6, invalid 46). 이 스키마를 canvas id pattern 때문에 직접 읽는 `replyAnchor.test.ts`·`seenRecords.test.ts`는 다른 스키마의 pattern을 읽도록 고친다.

### 남기는 것: Doan 경로가 쓰는 코드와 저장 행 판정

- 공유 코드: `claudeOccupancy`, `codexSessionExists`, `claudeSessionExists`, registry 판정(`registryIdentity`, `registryRecordVerdict`, `mergeOccupancy`), `sameCanvas`(canvasTrash·handoff·service·drawn·store가 쓴다).
- 저장 행 판정: `store.ts`의 owner 합집합·`metadata()`·`session.origin "resumed"`, `agentAuth/metadata.ts`의 `validOwner`. 바꾸면 legacy 항목 하나 때문에 `index.json` 전체가 `invalid`가 되어 모든 대화가 읽히지 않는다.
- 저장 행 분기: `summary.ts`의 `owner`(렌더러가 읽기 전용을 판단하는 신호), `handoff.ts`의 `SendCandidate.owner`와 doan 필터, `notifyService.ts`, `service.ts`의 `m.owner.kind` 분기, `usageLimit.sendDecision`의 owner 인자, `claudeRunMode.ts`의 `ownClaude`.
- `app/runtime/real-state.ts`와 `fence.test.ts`의 `sessions.jsonl` 항목: 이전 CLI가 계속 쓸 수 있으므로 감시와 fence 확인은 그대로 둔다.
- Go의 `x/sys/unix`: `cli/storage.go`, `export/resolve.go`, `repo/*`가 계속 쓴다. 의존성은 그대로다.

## 거절 지점

- `service.ts`의 `sendTarget`(send·queue·schedule·setPermissionMode가 거친다)과 `submitOnce`의 `takeTurn` 앞에서 `owner.kind !== "doan"`이면 `session_unavailable`로 거절한다. 퇴역한 Cursor 대화를 `validProvider`로 거절하는 같은 입구다(postmortem 2026-12-02 'Send selected retired Cursor conversations as recipients'). 그래서 runner 예약·working 상태가 생기지 않는다(postmortem 2026-11-26 'A runner refused before spawning kept its session reserved…').
- `queue`, `sendQueuedNow`, `queueBehind`, `takeDraft`, 사용량 한도 대기 send, `sendCandidates`·`deliverMessage`도 같은 판정을 쓴다. `controlSend`와 `setPermissionMode`는 이미 거절한다.
- `routePrepare`는 저장된 legacy owner를 `session_unavailable`로 거절하는 방어선으로 남는다. IPC start의 `mode: "resume"`은 타입에서 빠지므로 ipc가 `bad_request`로 먼저 거절한다.

## 화면

Cursor 퇴역 대화의 처리(`LEGACY_CURSOR_NOTICE`, `dockedRules.ts`·`DockedComposer.tsx`의 `doan-notice` + provider mark, `role=status`)를 owner 기준으로 넓힌다. `DockedComposer`에 두므로 캔버스 패널, Project Overview, 프로토타입 창(`CanvasConversation` 재사용)에 한 번에 적용된다.

- **새 대화 상태**: Terminal session 선택지와 "Linked by doan check at …" 줄이 없다. 지금 선택지가 없을 때의 새 대화 상태와 같다(이미 출시된 상태).
- **legacy owner 대화**: composer 전체가 안내로 바뀐다(tray·context ring 없음). 문구: "This conversation ran with your own Claude Code or Codex setup, which Doan no longer uses, so it can’t continue. Start a new conversation to keep working." clarify preset 기준으로 무엇이 안 되는지·이유·남은 길을 말하고, 남은 길의 명사는 header 버튼 New conversation과 맞춘다. 내부 용어(legacy external, terminal session)는 쓰지 않는다.
- **thread**: `ConversationThread`가 Cursor 대화에서 숨기는 것(Resend, Edit and resend, Quote, restore, turn indicator, background line)을 legacy owner 대화에서도 숨긴다. 업그레이드 때 중단된 legacy turn에도 Resend가 없다. 끝 줄과 answered 줄의 아이콘 자리에는 Cursor 대화처럼 provider mark(`legacyMark`)가 들어간다(사용자 결정).
- **첫 프레임**: 목록이 오기 전에는 owner를 모르므로, Cursor 대화와 같이 owner를 알 때까지 입력을 받지 않는다.
- **포커스와 읽힘**: 열 때 포커스는 thread로 간다. 안내는 읽기 순서에서 thread 다음이다.
- **Picker·Capture area·Add to message·Pick from Canvas**: legacy owner 대화가 보이면 꺼지고 tooltip은 "This conversation can’t continue."를 쓴다(`CAPTURE_TERMINAL` 대신, 사용자 결정). 화면 읽기용 이유(`aria-describedby`)는 안내의 첫 문장이다.
- **docked buddy**: "입력을 받지 않는 card" 규칙(캔버스 페이지는 toolbar, Overview는 숨김)을 따른다.
- **초안**: 그 대화의 `drafts.json` 초안은 디스크에 그대로 두고 보이지 않으며, 대화를 지울 때 함께 지운다(postmortem 2026-12-02 'Opening retired Cursor history consumed its saved draft').
- **draft 요청**: 읽기 전용 표시는 Cursor 처리를 재사용하지만 그린 적이 없고 문구가 두 문장으로 길어지므로, 한 프레임만 그려 앱에서 확인한다(사용자 결정 2026-12-05).
  - canvas: `.doan/canvases/00-upcoming/legacy-conversation-read-only.html`, id `legacy-conversation-read-only`. 구현 PR의 마지막 문서 정리에서 `04-conversation/`로 옮긴다.
  - frame `legacy-read-only-panel` "Legacy conversation, read-only": 캔버스 페이지의 오른쪽 conversation panel에서 Claude Code legacy owner 대화를 연 상태. thread는 사람 메시지와 에이전트 답 몇 개(마지막 turn은 중단), Resend·Edit and resend·Quote 없음. composer 자리는 `doan-notice`와 Claude Code provider mark, 위 안내 문구. tray·context ring 없음. header와 board는 출시된 화면을 복사한다.
  - 새 대화 상태(Terminal session 선택지 없음)는 이미 출시된 상태라 그리지 않는다.
  - 사용자가 앱에서 확인했다(2026-12-05): 문구와 5줄 감김 그대로, 끝 줄은 provider mark.
- 기존 canvas 5개(`04-conversation/doan-canvas-conversation.html`, `03-canvas/canvas-capture.html`, `06-prototype-export/prototype-conversation.html`, `05-composer/context-window-ring.html`, `05-composer/context-ring-drawer.html`)에서 Terminal session 상태만 지운다(사용자 결정). canvas·frame ID는 지우는 frame 말고는 그대로 둔다.

## 순수 함수 (`/tdd` 대상)

- 거절 판정: owner가 doan이 아니면 send·queue·take draft·schedule·수신자 선택에서 `session_unavailable`.
- `routePrepare`: 저장된 legacy owner → `session_unavailable`.
- `newConversationMode`: resume 갈래가 없다.
- composer 상태(`dockedRules`): legacy owner와 Cursor 대화가 같은 읽기 전용 안내를 받고, owner를 모를 때 입력을 받지 않는다.
- thread 동작 가시성: legacy owner에서 보내기 계열 동작이 없다.
- `captureAvailability`·`pickerAvailability`: legacy owner 대화에서 꺼진다.
- `shellActivity`의 root별 활동 계산: 앱 대화 기록만 쓴다. 디스크의 `sessions.jsonl`(더 새로운 `at`, 깨진 줄, 파일 대신 디렉터리)이 결과를 바꾸지 않는다.
- 로그인 셸 probe 파싱: 두 필드를 뺀 뒤에도 `promptSuggestion`이 같은 값이다.
- index 판정: v1·v3의 legacy owner를 계속 받는다(회귀 고정).

## 형식

- `sessions.v1`을 지운다. 독자는 앱의 `sessions.jsonl` 읽기와 CLI의 기록뿐이고 둘 다 사라진다. 버전을 올리지 않고 스키마와 fixture를 지운다.
- `index.json`, history, `drafts.json`은 바뀌지 않는다. 이전 빌드는 새 빌드가 쓴 데이터를 그대로 읽는다.
- `runtime.v1`은 legacy 필드가 없어 바뀌지 않는다.

## 관례·결정 영향

- fence 결정은 강해진다. fence 밖에서 사람의 실제 프로필로 에이전트를 돌리는 유일한 길이 사라진다.
- `doan check` 규칙 변경은 없다.

## 문서 갱신

마지막 task에서 고친다(영문 현재 규칙, 날짜·결정자 없이).

- **PRODUCT §3**
  - In scope 6: 터미널 세션 이어받기 문장을 지우고, "Session associations and conversation events stay on this device"에서 Session associations를 뺀다.
  - In scope 7: "Independent credentials do not establish external-session portability."를 지운다.
  - In scope 9: "MCP servers for terminal sessions (the legacy external path)"를 지운다.
  - Out of scope 3: legacy 문장을 지운다.
  - 'Transport and evidence boundary': legacy 이어받기 문장만 지우고, Doan 연결 대화의 재시작 뒤 이어 가기에도 쓰는 resume·`session_unavailable`·floor 문장은 남긴다.
  - 'Association recording' 전체를 지운다. 'Session identity and paths'에서 association 부분을 지운다.
  - Foundation 'Launch environment'의 profile 선택 문장(`CLAUDE_CONFIG_DIR`/`CODEX_HOME`)을 지우고 `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION` 문장은 남긴다.
  - 'Live terminal policy': Doan 연결 대화의 점유 확인 규칙만 남긴다.
  - 'Resume and permissions'·'Events and ownership'의 "on a Doan connection" 같은 한정어: legacy를 빼려고 붙은 말이면 지우고, 다른 provider를 구분하는 말이면 남긴다.
  - 'Stored Cursor conversations': legacy owner 대화를 같은 규칙으로 묶는다.
- **PRODUCT §5**
  - 'Terminal session'(item 2), trigger 문구, 첨부의 "a terminal session takes none", Toolbar Capture area, Handoff의 legacy 문장(읽기 전용 대화 기준으로 고친다), Send의 legacy 제외, 프로토타입 창 새 대화 상태의 Terminal session 문장과 'Playing frame'의 legacy 문장.
  - Docked buddy의 "A terminal session's card takes input…"과 "shows a resume choice".
  - Codex `/review`의 "A terminal session's … is not checked.", Turn indicator의 "Legacy external conversations follow the same rules.", Background work의 터미널 세션 문장, Context window ring·Drawer의 legacy 문장, usage limit의 legacy 문장.
  - 삭제 항목의 "shell `doan check` associations … stay"를 "디스크에 남은 기록은 무시한다"로 바꾼다.
  - 프로젝트 재진입의 "identifiable agent activity"를 앱 대화 활동으로 줄인다.
  - CLI `doan work`의 "They record no session association (§3 'Association recording')"와 CLI `doan check`의 "Shell check also records best-effort device-local session associations…"를 지운다.
  - Quick Open의 "Doan's and legacy external ones"는 읽기 전용 대화도 기록이므로 계속 보인다고 고친다.
- **ARCHITECTURE**
  - §4 'Shell check session associations' 삭제, §4의 legacy fence 예외 문장, §3 프로토타입 IPC의 resume.
  - §7 'Shell activity'(앱 대화 기록만), Home IPC의 "Send waits only while the terminal session lookup is pending", 'Agent conversation runtime and IPC'의 외부 경로·`routePrepare`·환경·'Identity and admission'의 association 부분·`checkSessionFree`.
  - 'External occupancy': Codex lock·lsof·resumeTarget 부분만 지우고, Claude registry 판정은 Doan 연결 대화의 점유 확인으로 고쳐 쓴다.
  - index 형식 서술(legacy owner는 읽기 전용으로 받는다, Cursor의 "Retired … records" 문단과 같은 형식), 'Fence'의 legacy 예외와 "`doan check` inside it cannot add a session association…" 문장, 739행 부근 "session associations in the D…".
  - §8 `x/sys/unix` 문장에서 "session recording"과 §4 참조만 지운다. §11 `sessions.v1`.
  - real-state guard 서술은 `sessions.jsonl`을 계속 감시한다고 둔다.
- **design 문서**: `docs/design/canvas-conversation.md`·`canvas.md`·`conversation.md`의 resume 항목.
- **하네스**: `.agents/skills/tdd/SKILL.md`·`.agents/skills/feature/SKILL.md`의 `sessions.v1` 언급. `chore(harness)` 커밋으로 lead가 develop에서 고친다.
- **BACKLOG**: legacy external 제거 항목, `CLAUDE_CONFIG_DIR` 정규화, terminal마다 다른 profile, 이어받은 Claude 세션의 소스 접근, Known defects의 "Continuing a terminal session drops attachment chips"를 지운다. 일부만 legacy인 항목(Docked buddy의 resume choice, Turn indicator, external-session atomic exclusion, terminal-session Permission trigger, Finder ⌘V)은 legacy 부분만 지운다. "Showing a terminal agent's conversation in the app's canvas conversation list"는 legacy와 별개인 미결 방향이라 남긴다.

## 회고에서 가져온 함정

- 2026-11 'One Claude registry record Doan could not accept hid every terminal session continue in its profile', 'A Claude CLI killed before its own cleanup left a registry record…': Claude 점유 확인 코드는 Doan 경로도 쓴다. legacy 전용(`codexOccupancy`)만 지운다.
- 2026-10 'A session association was mistaken for stored Codex session presence': `codexSessionExists`는 Doan 경로가 쓰므로 남긴다.
- 2026-11 'Evaluation unit checks inherited the real session-recording runtime': 기록이 사라져도 eval의 `DOAN_RUNTIME` 격리는 runtime 파일 때문에 그대로 둔다.
- 2026-11-26 'A runner refused before spawning kept its session reserved…': legacy 거절을 `takeTurn`·예약 앞에서 한다.
- 2026-12-02 'Send selected retired Cursor conversations as recipients', 'Opening retired Cursor history consumed its saved draft': 같은 입구에서 거절하고 초안을 소비하지 않는다.

## PoC 의존

없다. 지우는 일이고, 남는 경로(Doan 연결)는 이미 기본 경로이며 읽기 전용 처리는 Cursor 선례가 있다.

## 한계

- 이전 빌드로 내려가면 legacy 대화를 다시 이어 갈 수 있고, `doan check`가 다시 기록한다. 데이터 손상은 없다.
- 터미널 에이전트가 `doan check`만 하고 앱 대화를 쓰지 않은 worktree는 프로젝트 재진입 때 선택 신호가 없다.
- 목록·Quick Open의 legacy 행은 일반 행과 똑같이 보여, 열기 전에는 이어 갈 수 없다는 것을 알 수 없다.
- 설치된 이전 CLI는 `doan check`에서 계속 `sessions.jsonl`을 쓴다. 앱은 읽지 않는다.
