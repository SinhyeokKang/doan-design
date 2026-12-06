# 보드 다중 선택 — tasks

순서: PoC → 초안 → schema·fixture → 순수 함수 → canvas script → main·CLI → renderer UI → 실제 확인 → 리뷰 → 게이트 → 문서. `---`는 commit 경계다.

## T0. PoC: ⇧-클릭, 그리기 비용, inspector 읽기, 응답 크기

- `.scratch/runtime-test/board-multi-select-poc/`에서 격리 dev 앱(`app/runtime/`)을 띄우고 canvas script에 시험 코드를 넣어 design.md 'PoC 의존'의 1–4를 잰다.
  - ⇧-클릭이 `shiftKey`를 싣고 들어오는지, 텍스트 선택 확장이 일어나지 않는지 본다.
  - 32개 outline을 다시 그리는 시간을 pan·zoom·reload에서 잰다.
  - 32개 inspector 읽기 시간을 잰다.
  - `readme-features.html`에서 html이 가장 큰 32개를 골라 `active` 응답 바이트를 잰다.
- 검증: 측정 JSON을 남긴다. 64 KiB를 넘거나 300ms를 크게 넘으면 design.md '형식 변경'과 '순수 함수'를 고치고 사용자에게 알린다.

## T1. `/design-draft`

- design.md '초안'의 상태를 모두 그린다. 문구는 `clarify` preset을 읽고 정한다.
- 검증: `doan check` 0 errors, 독립 리뷰 통과, 사용자가 앱에서 확인

---

## T2. schema·fixture

- `schema/app-socket.v14.schema.json`과 `schema/fixtures/app-socket-v14/`(valid 0·1·2·32, invalid 33·`selections`만 있음)를 만든다.
- 검증: `npm --prefix app test`와 `go test ./...`에서 fixture 테스트가 red에서 green이 된다.

---

## T3. 순수 함수

- design.md '순수 함수' 1–10과 경계를 테스트한다.
  - 경계: 빈 목록, 1개, 31·32·33개, 대체로 줄어드는 32개, 조상과 자손을 함께 대체, 같은 노드 다시 ⇧-클릭, rect 하나가 0 크기, Mixed 판정(token끼리 같음, token과 같은 값, 한쪽만 지정, side 일부만 token), 노드 하나만 읽기 실패, composer에 남은 자리 0·1·N
- 검증: `npm --prefix app test`, `node --test 'app/runtime/*.test.ts'`에서 새 테스트가 red에서 green이 된다.

---

## T4. canvas script: ⇧-클릭, 목록, hover, reanchor, 드래그 시작

- 테스트(red → green)
  - ⇧-클릭은 일반 클릭 규칙의 대상을 토글한다. ⇧⌘-클릭은 ⌘ 규칙의 대상을 토글한다.
  - frame 단계는 마지막 선택을 기준으로 계산한다.
  - Picker의 ⇧-클릭은 지금처럼 point pick이다.
  - 33번째는 `refused`를 보낸다.
  - reload는 노드마다 reanchor하고, 잃은 것만 뺀다.
  - 선택된 노드 아무거나에서 드래그를 시작한다.
  - ⇧-클릭도 selection seq를 올리고 hover seq는 그대로 둔다.
- 검증: `npm --prefix app test` (`canvasScript.test.ts`)

---

## T5. main·CLI: 선택 목록, `doan active` v14, `doan_get_view`

- 테스트
  - main은 목록을 들고 있고, root를 떠나거나 다른 canvas로 가면 목록이 비워진다.
  - v1 요청에는 단일 `selection`으로, v14 요청에는 `selection`과 `selections`로 답한다.
  - CLI는 v14로 요청하고 `--json`에 `selections`를 출력한다. 사람용 출력은 개수와 목록을 보인다(형태는 기존 출력의 스타일을 따른다).
  - `doan_get_view`의 selection에 목록을 싣는다. `doan_change_selection`은 단일 결과를 낸다.
- skill.md와 `prompt.ts`의 `doan active` 문구에 목록 한 줄을 더한다.
- 검증: `go test ./...`, `go vet ./...`, `npm --prefix app test`

---

## T6. renderer: outline·묶음 박스·bubble·Measuring·board menu·Esc·토스트

- `CanvasController`가 outline을 여러 개 그리고, 묶음 박스 아래에 bubble을 둔다. bubble·board menu 항목, Measuring 대상, Esc, 33번째와 reload 토스트를 초안대로 만든다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`

---

## T7. renderer: Add to message와 드래그로 chip 여러 개 넣기

- 고른 순서대로 chip을 넣는다. 남은 자리가 부족하면 사유를 보이며 비활성한다. ⌘Z 한 번으로 되돌린다. 드래그로 놓을 때도 같다.
- 검증: `npm --prefix app test` (`App.bubbleAdd`, `App.canvasChips`, `canvasChipDrag` 테스트)

---

## T8. inspector: 여러 노드 읽기와 Mixed

- 헤드는 'N selected'이고 element menu 트리거는 없다. 행은 합집합이고 Mixed를 보인다. tooltip은 값마다 개수를 적는다. Mixed 행은 복사하지 않는다. 한 노드라도 읽기에 실패하면 실패 상태를 보인다. 같은 목록을 다시 읽을 때는 행을 그대로 둔다.
- 검증: `npm --prefix app test` (`InspectorPanel`, `inspectorRows`, `inspectorReads`), `npm --prefix app run typecheck`

---

## T9. `/runtime-test`·`/design-sync`

- 격리 앱에서 spec '완료 조건'을 모두 확인하고 스크린샷을 남긴다. 초안과 맞지 않으면 `/design-sync`로 맞추고 `docs/design/canvas.md`에 실측값을 적는다.
- 검증: 완료 조건별 증거, 단일 선택 회귀 없음

## T10. `/code-review` → `/refactor`

- 검증: 🔴·🟠 지적 0

## T11. `/agent-eval`·`/control-eval` (영향받는 시나리오만)

- `doan active`를 쓰는 agent-eval 시나리오와 selection 관련 control-eval 시나리오를 돈다.
- 검증: 회차 기록(`docs/usability-eval/rounds-2026-12.md`)에서 이전 회차보다 나빠지지 않는다.

## T12. `/verify`

- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS

---

## T13. 문서 승격과 정리

- 다음 문서를 현재 규칙으로 고친다.
  - PRODUCT §5 item 4 'Selection'·'Inspector'·'Measuring', item 2 'Size bubble'·'Board menu', item 3 viewer(하나만 고른다)
  - ARCHITECTURE §1 agent rule A, §3 'Selection', socket v14
  - `docs/BACKLOG.md`에 남는 미검증 항목
- 초안을 `.doan/canvases/03-canvas/`로 옮기고, canvas·frame ID와 경로 참조를 유지한다.
- `docs/features/board-multi-select/`를 지운다.
- 검증: `doan ls`, `doan check`, `node .agents/skills/verify/scripts/verify.mjs`
