# handoff·send를 앱 control 도구로 통일 — tasks

순서: PoC → 순수 함수 → 앱 진입점(I/O) → 턴 프롬프트 → eval → 제거 → 문서. `---`는 commit 경계다.

## T0. PoC: eval fake control MCP 등록

- `.scratch/`에서 stdio MCP 서버 하나(도구 1개)를 띄우고, eval 격리 workspace와 같은 조건으로 Claude Code(`--mcp-config`)와 Codex(config)에 등록한다. 에이전트가 도구를 호출하고 그 기록이 남는지 확인한다. 가장 가벼운 모델과 최저 effort를 쓴다.
- 검증: 두 provider 모두 호출 기록 1건 이상. 결과는 design.md '평가'에 적는다. 등록이 안 되면 멈추고 평가 방식을 사용자에게 다시 묻는다.

---

## T1. 순수 함수: control 인자 → 요청 종류

- `canvas.path`/`conversationId`/`mode` 조합에서 handoff·send(canvas)·send(explicit)·project start·`bad_request`를 고른다.
- 검증: `npm --prefix app test` (새 단위 테스트가 먼저 red, 구현 후 green)

## T2. 순수 함수: 거부 코드 → 도구 결과, 빈 메시지 판정

- socket 응답의 `nextSteps`와 같은 뜻을 담는다. 빈 메시지 판정은 `/\S/u`와 같게 한다(U+FEFF만 있는 메시지는 거부).
- 검증: `npm --prefix app test`

---

## T3. service 진입점 합치기

- `doan_start_conversation`(canvas)과 `doan_send_message`(canvas)가 `takeRequest` 판정 경로를 타게 한다. 판정, settle deadline, Missed, 카드, 화면 이동·토스트, Queue, chain 규칙이 같아야 한다. explicit `conversationId` send와 project start는 지금 동작을 유지한다.
- 회귀 테스트: 막힌 project로 control handoff(postmortem 2026-12), 첫 줄 제목(postmortem 2026-11), chain_one·chain_limit·chain_return, Plan, same_canvas, 새 canvas가 턴이 끝난 뒤 목록에 오르는 경우.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`

## T4. 도구 schema와 설명

- `controlTools.ts`에서 두 도구의 인자와 설명을 바꾼다. 설명에는 `canvas.path`의 출처, 결과를 기다리지 말 것, 거부 코드의 뜻을 적는다.
- 검증: `npm --prefix app test` (controlTools 테스트), `npm --prefix app run lint`

---

## T5. 턴 프롬프트

- `HANDOFF_GUIDANCE`와 chain 안내(step 1–4, step 5)를 도구 호출 안내로 바꾼다. 셸 인용 규칙은 뺀다.
- 검증: `npm --prefix app test` (prompt snapshot 테스트)

---

## T6. eval: fake control MCP로 이전

- `eval/lib/socket.ts`의 v5·v8 fake를 T0의 fake MCP 서버로 바꾸고, `scenario.ts`의 `DOAN_HANDOFF` 주입을 MCP 등록으로 바꾼다. R8d, R9b, R10, R11, R13–R17의 checks가 도구 호출 기록을 읽게 한다. 시나리오의 과제·seed·의도가 바뀌면 새 id를 받는다(ARCHITECTURE §14 'Scenarios are fixed').
- 검증: `node --test 'eval/**/*.test.ts'`, `node eval/run.ts --self-test` → `self-test PASS`

## T7. 실제 에이전트 평가

- 바뀐 handoff 시나리오만 `/agent-eval`로 돌린다(Claude Code·Codex).
- 검증: `node eval/run.ts --scenarios <바뀐 id> --agents claude,codex`, 결과를 `docs/usability-eval/`에 기록한다.

---

## T8. CLI·socket 제거

- `doan handoff`/`doan send`, `messageCommand`, `run.go`의 `DOAN_HANDOFF`, app-socket v5·v8 스키마·fixture·TS/Go 등록, `answerLine` v5·v8 분기, `openRunner`의 키 발급을 제거한다.
- 검증: `go test ./...`, `go vet ./...`, `npm --prefix app test`, `rg 'DOAN_HANDOFF|app-socket\.v5|app-socket\.v8|doan handoff|doan send' app/src cli schema eval` → 0

---

## T9. 실제 앱 확인

- `/runtime-test`: Claude Code와 Codex의 실제 앱 대화(가장 가벼운 모델)에서 새 canvas handoff, 기존 canvas handoff, send를 각각 한 번씩 확인한다. Default 모드 승인 카드 수를 변경 전후로 비교한다.
- 검증: probe 결과와 real-state PASS

## T10. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS

---

## T11. 문서 승격과 정리

- PRODUCT §3 Out of scope 4, §5 item 2 'Handoff'(명령 이름 → 도구 이름, 터미널 에이전트 문장)를 고친다. ARCHITECTURE §4 경계와 "Known exception" 삭제, 'Handoff over app-socket v5'·'Sending over app-socket v8' 절 삭제, §7 'Handoff' 진입점, §14 'Handoff scenarios'를 고친다. BACKLOG 26·27행과 handoff 관련 'Not verified' 줄을 고친다. 모두 영어로, 현재 규칙으로 쓴다.
- `docs/features/handoff-send-control-tools/`를 지운다.
- 검증: `rg 'doan handoff|doan send|app-socket v5|app-socket v8' docs` → 결과가 postmortem·rounds 기록뿐
