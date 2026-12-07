# frame label 표시 설정 — tasks

`/deliver bypass`가 이 문서를 계획으로 쓴다. CLI와 guide는 바뀌지 않으므로 `/agent-eval`은 필요 없다. `doan_change_preferences` 설명이 바뀌므로 관련 `/control-eval` 시나리오를 돌린다.

## 0. draft 확인 (구현 전)

- `/design-draft`로 그린 `.doan/canvases/00-upcoming/frame-label-setting.html`을 사용자가 앱에서 확인했다.
- 확인: `doan check .doan/canvases/00-upcoming/frame-label-setting.html`가 오류 0이고, 사용자 확인을 받았다.

## 1. 순수 함수 테스트

- `preferences.test.ts`:
  - 키가 없으면 `true`이고, `false`는 `false`다.
  - boolean이 아닌 값은 `true`로 읽고 다른 값을 지킨다.
  - patch는 boolean만 받고 다른 키를 지킨다.
- `frameLabels.test.ts`: `enabled: false`이면 label이 없다. 그 밖의 조건은 그대로다.
- `controlTools.test.ts`: `frameLabels`만 있는 호출은 patch `{ frameLabels }`이고, 빈 호출은 `bad_request`다.
- 확인: `npm --prefix app test`에서 새 테스트가 red다.

— commit `test: pin the frame label preference`

## 2. 구현

- `preferences.ts`, `controlTools.ts`(입력과 설명), `SettingsGeneral.tsx`(그룹과 Switch), App과 `CanvasController.setFrameLabels`를 고친다. 끌 때 drag 취소와 대기 press 버리기를 넣고, 첫 읽기 전 깜빡임을 막는다.
- `SettingsGeneral.test.tsx`: 스위치가 보이고, 이름이 있고, cooldown overlay 밖에 있다.
- `CanvasController.test.ts`: 끄면 label layer가 비고, drag가 취소되고, 켜면 다시 그린다.
- 확인: `npm --prefix app test` 전부 green, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.

— commit `feat: let people hide canvas frame labels`

## 3. 실앱 확인 (`/runtime-test`)

| 시나리오 | 기대 결과 |
|---|---|
| 첫 실행 (preferences에 키 없음) | 스위치 켬, label 보임 |
| 스위치 끔 → 캔버스로 돌아감 | label 없음. 캔버스 클릭, frame drawer, Quick Open으로 프레임 선택 가능 |
| 끈 채로 재시작 | 스위치 끔 유지, 시작할 때 label이 한 번도 보이지 않음 |
| 켬 | label이 바로 다시 보임 |
| 작업 turn의 working-frame marker | 프레임 링은 보이고 label 그라데이션은 없음 |
| buddy cooldown 중 | 스위치를 누를 수 있고 overlay가 덮지 않음 |
| 에이전트가 `doan_change_preferences {frameLabels:false}` | 스위치와 보드가 사람 변경과 같이 바뀜 |
| VoiceOver로 스위치 | 이름과 상태가 읽힘 |

- 확인: `/runtime-test` 보고서에 각 행의 결과와 스크린샷이 있다.

## 4. control-eval

- `doan_change_preferences` 설명 변경의 영향을 받는 `/control-eval` 시나리오를 돌린다. 관련 시나리오가 없으면 그렇다고 PR에 적는다.
- 확인: `node eval/control/run.ts --scenarios <ids>` 결과를 `docs/usability-eval/`에 기록한다. `--self-test`는 PASS다.

## 5. 문서 승격과 정리

- `docs/PRODUCT.md`에 영문으로 반영한다.
  - §5 item 0 'General': 새 그룹과 스위치.
  - §5 item 2 'Frame labels': 끌 수 있다는 문장과 꺼졌을 때 없는 동작.
  - §3 In scope 10: app control로 바꿀 수 있는 설정에 frame label 추가.
- `docs/ARCHITECTURE.md` §7 'Preferences': `frameLabels` 선택 필드, 없거나 잘못된 값은 `true`.
- `docs/design/`: 측정값(`/design-sync` 범위)을 기록한다.
- draft를 `00-upcoming/`에서 `07-settings/`로 옮기고 `doan ls`와 `doan check`로 확인한다.
- `docs/features/frame-label-setting/`을 지운다.
- 확인:
  - `grep -rn "features/frame-label-setting" docs AGENTS.md`가 0건이다.
  - `doan check`가 옮긴 draft에서 오류 0이다.
  - `node .agents/skills/verify/scripts/verify.mjs`가 통과한다.

— commit 문서별(`docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(feature): remove frame-label-setting`)
