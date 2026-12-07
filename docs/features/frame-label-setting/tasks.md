# frame label 표시 설정 — tasks

`/deliver bypass`가 이 문서를 계획으로 쓴다. 아래 0–6은 한 번의 deliver 안에서 따르는 순서이고 stage 분할이 아니다. CLI와 guide는 바뀌지 않으므로 `/agent-eval`은 필요 없다. `doan_change_preferences`를 다루는 `/control-eval` 시나리오가 없으므로(사용자 결정) 새 round도 돌리지 않는다.

## 0. draft 확인 (구현 전)

- `/design-draft`로 그린 `.doan/canvases/00-upcoming/frame-label-setting.html`을 사용자가 앱에서 확인했다.
- 확인: `doan check .doan/canvases/00-upcoming/frame-label-setting.html`가 오류 0이고 사용자 확인을 받았다.

## 1. 테스트 (red)

- 다음 테스트를 쓴다. 각 테스트 파일이 다루는 내용은 design '순수 함수'와 같다.
  - `preferences.test.ts`
  - `controlTools.test.ts`: `doan_change_preferences`와 `doan_read_settings` preferences
  - `CanvasController.test.ts`: 끄기 정리(hover, 대기 press, drag, click 삼킴), 켜기 즉시, 첫 값 전 미표시, Hide UI 중
  - `App.settings.test.tsx`: operation 연결, 읽기 실패 때 켬
  - `SettingsGeneral.test.tsx`: Canvas 그룹이 Buddy 아래 있고 overlay 밖이다. 스위치의 이름과 상태가 맞다. null·newer면 disabled다. 저장 실패 오류와 Retry가 나온다.
- 확인: `npm --prefix app test`에서 새 단언이 red다. 기존 동작을 고정하는 단언(빈 호출의 `bad_request` 등)은 red 대상에서 뺀다.

— commit `test: pin the frame label preference` (`/deliver` commit #0)

## 2. 구현

- design의 '영향 받는 구성 요소'와 '렌더 판단'대로 구현한다. `preferences.ts`, `controlOperations.ts`, `controlTools.ts`, `SettingsPage.tsx`, `SettingsGeneral.tsx`, App, `CanvasController`가 대상이다.
- 확인:
  - `npm --prefix app test` 전부 green이다. `exportViewer.test.ts`도 green이어야 viewer가 지금처럼 label을 그린다.
  - `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
  - `node app/scripts/viewerInspect.mjs --check`가 drift 0이다.

— commit `feat: let people hide canvas frame labels` (`/deliver` commit #1)

## 3. 실앱 확인 (`/runtime-test`, `/code-review` 전)

| 시나리오 | 기대 결과 |
|---|---|
| 첫 실행 (preferences에 키 없음) | 스위치 켬, label 보임 |
| 스위치 끔 → 캔버스로 돌아감 | label 없음. 캔버스 클릭·frame drawer·Quick Open으로 선택, Picker로 칩 넣기 가능 |
| 끈 채로 재시작 | 스위치 끔 유지, 시작할 때 label이 한 번도 보이지 않음 |
| 켬 | label이 바로 다시 보임 |
| Hide UI 중 끔/켬 | 설정을 따름 |
| 작업 turn의 working-frame marker | 프레임 링은 보이고 label 그라데이션은 없음 |
| buddy cooldown 중 | 스위치를 누를 수 있고 overlay가 덮지 않음 |
| 캔버스에서 label 우클릭 board menu를 연 채 에이전트가 `{canvas:{frameLabels:false}}` | 메뉴와 선택은 그대로, label만 사라짐 |
| 에이전트가 Settings > General을 연 채 `{canvas:{frameLabels:false}}` | 스위치가 바로 끔으로 바뀜 |
| 저장 실패를 흉내 냄 (preferences 경로 쓰기 불가) | 마지막 값 유지, 오류 문장과 Retry |
| newer preferences 파일 | 스위치 disabled, label 보임 |
| VoiceOver로 스위치 | 이름과 상태가 읽힘 |
| prototype 창, 내보낸 viewer | prototype 창은 원래 label 없음. viewer는 설정과 관계없이 label 보임 |

- 확인: `/runtime-test` 보고서에 각 행의 결과와 스크린샷이 있다.

## 4. design-sync

- `/design-sync`로 draft와 구현을 실앱에서 측정해 맞춘다. 측정값은 `docs/design/shell.md` '### General'에 기록한다.
- 확인: `/design-sync` 보고서가 불일치 0(또는 사용자가 정한 차이만)이다.

## 5. control-eval

- `.agents/skills/control-eval/SKILL.md`의 'Change touches' 표와 `eval/control/scenarios/*/scenario.json`의 `allowedTools`를 확인해, 해당 시나리오가 없음을 PR에 적는다.
- 확인: `node eval/control/run.ts --self-test`가 `self-test PASS`다.

## 6. 문서 승격과 정리

- `docs/PRODUCT.md`(영문)에 design '결정 영향'의 PRODUCT 항목을 모두 반영한다.
- `docs/ARCHITECTURE.md` §7 'Preferences'에 `canvas` 그룹(`frameLabels`)과 관대한 읽기 예외를 적는다.
- `docs/BACKLOG.md`에 export viewer에서 label을 끄는 방법을 한 줄 남긴다.
- draft를 `00-upcoming/`에서 `07-settings/`로 옮기고, `doan ls`와 `doan check`로 확인한다.
- `docs/features/frame-label-setting/`을 지운다.
- 확인:
  - `grep -rn "features/frame-label-setting" docs AGENTS.md .doan app`가 0건이다.
  - 옮긴 draft에서 `doan check` 오류가 0이다.
  - `node .agents/skills/verify/scripts/verify.mjs`가 통과한다.

— commit 문서별: `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`, `docs(design): frame label switch measurements`, `chore(design): move the frame label setting draft`, `docs(feature): remove frame-label-setting`
