# 작업 순서와 검증

in-app-control-cleanup이 develop에 머지된 뒤 시작한다. 구현 전에 design.md '영향 범위'의 파일·함수 위치를 그 머지 뒤 코드에서 다시 찾는다.

각 커밋은 자기 검증을 통과해야 한다. typecheck는 `*.test.ts`도 검사하므로, 테스트는 그것을 통과시키는 구현과 같은 커밋에 둔다. red는 커밋 전에 로컬에서 확인하고 PR에 적는다.

1. **CLI 기록 제거 커밋 (Go).** `cli/internal/cli/sessions.go`와 `sessions_test.go`를 지우고, `check.go`의 호출과 고아(`checkInput`의 `inspected` 콜백, 주석), `run.go`의 `Session`, `work_rules.go` 주석을 정리한다. `doan check`가 임시 사용자 데이터 폴더에 쓰지 않고 출력·종료 코드가 같다는 테스트를 `check_*_test.go` 패턴으로 더한다(기록 제거 전 로컬에서 red 확인). Go의 sessions 스키마 등록은 3에서 스키마와 함께 지운다.
   - 검증 — `go test ./...`, `go vet ./...` 통과.
2. **거절 지점 커밋 (main).** design.md '거절 지점'의 판정을 순수 함수로 두고 `sendTarget`·`submitOnce`·`queue`·`sendQueuedNow`·`queueBehind`·`takeDraft`·사용량 한도 대기 send·`sendCandidates`·`deliverMessage`에 건다. 테스트: 메서드마다 legacy owner → `session_unavailable`, runner 예약·working 상태 없음. legacy 대화의 `drafts.json` 초안이 열기·재시작에 바이트가 같고 대화 삭제 때 함께 지워진다. index v1·v3의 legacy owner가 계속 읽힌다(fixture `index-v1.json`, `index-v3.json`).
   - 검증 — `npm --prefix app test`, `npm --prefix app run typecheck` 통과.
3. **legacy 실행·형식 제거 커밋 (main·preload·렌더러 resume, 형식).** 한 커밋으로 묶는다. 렌더러가 preload의 `conversationResumeTarget`와 `"resume"` 타입을 쓰므로 따로 나누면 typecheck가 깨진다.
   - main: 외부 prepare, `readSessionTail`과 세션 기록 판정, `codexOccupancy`와 lsof 경로, legacy 환경, `resumeTarget` IPC, `checkSessionFree`, owner 없는 start, `submitOnce`의 send 요청, `reserve`의 키 인자, runner·service·사용량의 실행 쪽 owner 분기(owner 필수), 로그인 셸 probe의 두 필드, shell activity의 `sessions.jsonl` 읽기와 `userData` 인자, 프로토타입 창의 터미널 work 표시 전체.
   - 렌더러: `canvasConversation`·`canvasRun`·`CanvasConversationPanel`의 resume 상태와 선택지, `DockedComposer`·`dockedRules`의 `resume` 모드와 fixed trigger, `resumeRefusalText`.
   - 형식: `schema/sessions.v1.schema.json`, `schema/fixtures/sessions/`, TS·Go 등록, `validateSessionRecord`. `replyAnchor.test.ts`·`seenRecords.test.ts`는 다른 스키마의 canvas id pattern을 읽게 고친다.
   - 테스트: `routePrepare`의 legacy 거절, `newConversationMode`에 resume 없음, IPC start `mode: "resume"` → `bad_request`, `shellActivity`가 앱 대화 기록만 쓰고 디스크의 `sessions.jsonl`(더 새로운 `at`, 깨진 줄, 디렉터리)에 영향받지 않음, 로그인 셸 probe의 `promptSuggestion` 유지, owner 없는 runner fixture를 owner 있는 것으로 갱신(Codex fake dispatcher의 `config/read`·ephemeral `thread/start` 응답 포함).
   - 테스트 파일 처리: 삭제 — `sessions.test.ts`의 legacy 부분, `io.test.ts`의 tail·`codexOccupancy` 부분, `prepare.test.ts`의 외부 prepare 부분, `ProjectOverview.fast.test.tsx`의 legacy Fast send. 재작성 — `ipc`, `canvasRun`, `canvasConversation`, `CanvasConversationPanel(.hooks/.headless)`, `DockedComposer(.interaction)`, `dockedRules`, `dockedPermission`, `App.conversationPanel`, `agentIndicator`, `PrototypeConversation(.view)`, `conversationScope`, `shellActivity`, `validate`(TS·Go), `runners(.fence/.commands/.tasks/.turnEnd)`, `acpRunner`, `claudeRunMode`, `account`, `connection`, `handoff`, `service*`, `usageLimit`, `contextUsageRunners`, `summary`, `notifyService`, `states`, `machine`. 유지(회귀 고정) — `storeIndex`, `storeRecovery`, `storeDelete`, `storeRelocate`, `metadata`, `quickOpen`, `homeRun`.
   - 검증 — `npm --prefix app test`, `npm --prefix app run typecheck`, `go test ./...` 통과. `rg -n 'sessions\.v1|readSessionTail|resumeTarget|codexOccupancy' app/src cli schema`가 0건.
4. **읽기 전용 표시 커밋 (렌더러).** 기준 draft: `.doan/canvases/00-upcoming/legacy-conversation-read-only.html`(사용자 확인). `LEGACY_CURSOR_NOTICE` 처리를 owner 기준으로 넓혀 legacy owner 대화에 안내 문구(spec.md '사용자 결정')를 보이고, thread의 보내기 계열 동작을 숨기고, 첫 프레임 입력 잠금·포커스·읽기 순서, Picker·Capture area·Add to message·Pick from Canvas 꺼짐과 tooltip("This conversation can’t continue."), thread 끝 줄의 provider mark, docked buddy 규칙을 적용한다. `CAPTURE_TERMINAL`, `.cp-resume`·`.is-fixed`, 사용량 링 숨김의 legacy·terminal session 갈래를 지운다. 테스트: 캔버스 패널·Project Overview·프로토타입 창 세 화면에서 안내·tray 없음·thread 동작 없음, `captureAvailability`·`pickerAvailability`, buddy 위치.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n 'CAPTURE_TERMINAL|cp-resume|Terminal session' app/src`가 0건.
5. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 격리 사용자 데이터에 legacy owner 대화(캔버스 대화, Overview 대화, index v1 파일 한 벌)와 history, 그 대화의 대기 메시지가 든 `drafts.json`, 중단된 마지막 turn을 넣고 앱을 띄운다. `doan check`는 `go build -o <tmp>/doan ./cli/cmd/doan`로 빌드한 것을 쓴다(설치된 CLI는 이전 버전이라 기록한다).
   - 목록·Quick Open에 보이고, 캔버스 패널·Overview·프로토타입 창에서 열면 기록과 안내가 보이며 보낼 수 없고 Resend가 없다. 복사·삭제가 된다. 재시작해도 초안이 보존되고 보이지 않는다.
   - 새 대화 상태에 Terminal session 선택지가 없다.
   - 격리 `DOAN_RUNTIME`에서 빌드한 `doan check`를 돌려도 `sessions.jsonl`이 생기지 않는다.
   - 키보드로 header의 New conversation에 닿는다.
   - 검증 — 위 항목 통과와 `app/runtime/real-state.ts`의 전후 비교 통과. 결과를 PR에 적는다.
6. **`/agent-eval` 판단.** CLI 가이드·출력·메시지에 세션 기록 언급이 없으므로(feature-review에서 확인) 영향 시나리오가 없어 돌리지 않는다. 구현 중 `doan check`의 출력·메시지·가이드가 바뀌었다면 `node eval/run.ts --self-test`가 `self-test PASS`를 낸 뒤 바뀐 출력을 읽는 시나리오를 `--agents claude,codex`로 돌린다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs --eval` 통과, PR에 판단 근거가 있다.
7. **canvas 커밋.** design.md '화면'의 기존 canvas 5개에서 Terminal session 상태만 지운다.
   - 검증 — `doan ls --json`과 `doan check --json`에서 다섯 canvas에 error가 없고, 남은 canvas·frame ID가 그대로다.
8. **문서 승격 커밋.** design.md '문서 갱신'대로 PRODUCT·ARCHITECTURE를 영문 현재 규칙으로 고치고(문서마다 커밋, 날짜·결정자 없이), `docs/design/*.md`의 resume 항목을 지우고, BACKLOG를 정리한다. 하네스의 `sessions.v1` 언급은 lead가 develop에서 `chore(harness)`로 고치도록 PR에 적는다. 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/legacy-external-removal`.
