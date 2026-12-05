# 작업 순서와 검증

in-app-control-cleanup이 develop에 머지된 뒤 시작한다. 구현 전에 design.md '영향 범위'의 파일·함수 위치를 그 머지 뒤 코드에서 다시 찾는다.

1. **형식 커밋.** `schema/sessions.v1.schema.json`과 `schema/fixtures/sessions/`를 지우고 TS(`app/src/formats/validate.ts`와 테스트)·Go(`cli/internal/formats/validate.go`와 테스트) 등록을 뺀다. 같은 커밋에서 CLI 기록(`sessions.go`의 기록 함수, `check.go` 호출, `run.go`의 `Session`)과 앱의 `validateSessionRecord` 사용처를 지운다(스키마만 지우면 빌드가 깨지므로).
   - 검증 — `go test ./...`, `npm --prefix app test` 통과. `rg -n 'sessions\.v1|sessions\.jsonl' app/src cli schema`가 shell activity 읽기(2단계에서 지움) 말고 0건.
2. **테스트 커밋 (red).**
   - 순수 함수: `routePrepare`가 저장된 legacy owner와 resume 요청을 `session_unavailable`로 거절한다. `newConversationMode`에 resume 갈래가 없다. legacy external 대화의 composer 상태가 읽기 전용 안내이고 보내기·첨부·picker가 없다. `shellActivity`가 앱 대화 기록만으로 root 활동을 계산한다. index v1·v3의 legacy owner가 계속 읽힌다(fixture `index-v1.json`, `index-v3.json`).
   - CLI(`check_test.go`·`sessions_test.go` 패턴): `doan check`가 임시 사용자 데이터 폴더에 아무것도 쓰지 않고, 출력·종료 코드가 같다. `doan work`는 환경 변수의 세션 ID를 쓴다.
   - IPC: `resumeTarget` 메서드가 없고, start의 `mode: "resume"`과 legacy 대화로 가는 send가 거절된다.
   - 검증 — `npm --prefix app test`와 `go test ./...`에서 새 테스트만 실패한다.
3. **구현 커밋 A: main.** 외부 prepare, 세션 tail, `codexOccupancy`, legacy 실행 환경, `resumeTarget` IPC와 프로토타입 배선, `checkSessionFree`, owner 없는 start, runner·service·사용량·요약·알림의 legacy 분기, 로그인 셸 probe의 두 필드, shell activity의 `sessions.jsonl` 읽기를 지운다. 공유 코드(`claudeOccupancy`, `codexSessionExists`, registry 판정)는 남긴다.
   - 검증 — 2의 main·CLI 테스트 통과, `npm --prefix app run typecheck`.
4. **구현 커밋 B: 렌더러.** Terminal session 선택지, resume 상태, fixed trigger, `resumeRefusalText`, `CAPTURE_TERMINAL`, `.cp-resume`·`.is-fixed`를 지우고 legacy external 대화의 composer를 읽기 전용 안내로 바꾼다(design.md '화면'의 문구, clarify preset).
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n 'resumeTarget|Terminal session|CAPTURE_TERMINAL|cp-resume' app/src`가 0건.
5. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 격리 사용자 데이터에 legacy owner 대화가 든 `index.json`과 history를 넣고 앱을 띄운다.
   - 대화 목록과 Quick Open에 그 대화가 보이고, 열면 기록과 읽기 전용 안내가 보이며 보낼 수 없다. 삭제는 된다.
   - 새 대화 상태에 Terminal session 선택지가 없다(셸 `doan check` 기록이 있는 캔버스에서도).
   - 격리 `DOAN_RUNTIME`에서 `doan check`를 돌려도 `sessions.jsonl`이 생기지 않는다.
   - 검증 — 위 항목 통과와 `app/runtime/real-state.ts`의 전후 비교 통과. 결과를 PR에 적는다.
6. **`/agent-eval` 판단.** `doan check`의 출력·메시지·가이드가 바뀌지 않았으면 영향 시나리오가 없으므로 돌리지 않고 이유를 PR에 적는다. 바뀌었으면 `node eval/run.ts --self-test`가 `self-test PASS`를 낸 뒤 바뀐 출력을 읽는 시나리오를 `--agents claude,codex`로 돌린다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs --eval` 통과, PR에 판단 근거가 있다.
7. **문서 승격 커밋.** design.md '관례·결정 영향'과 '문서 갱신'대로 PRODUCT·ARCHITECTURE를 영문 현재 규칙으로 고치고(문서마다 커밋), `docs/design/canvas-conversation.md`·`canvas.md`·`conversation.md`의 resume 항목을 지우고, BACKLOG 항목을 정리한다. 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/legacy-external-removal`.
