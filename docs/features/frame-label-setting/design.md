# frame label 표시 설정 — design

## 영향 받는 구성 요소

- **app (main)**
  - `preferences.ts`: 그룹 `canvas: { frameLabels: boolean }`을 더한다. 기존 `notifications: {…}`, `updates: { autoCheck }`와 같은 그룹 객체이고, 앞으로 캔버스 보기 설정은 이 그룹에 키를 더한다(사용자 결정). parse는 `canvas`나 `frameLabels`가 없거나 boolean이 아니면 `true`를 채운다. 그래서 snapshot에는 항상 값이 있다. patch는 `canvas`의 부분 객체(`{ frameLabels?: boolean }`)를 받고 boolean만 허용한다.
  - `controlOperations.ts`: `preferences` operation의 patch 타입(`Pick<PreferencesPatch, "notifications" | "updates">`)에 `"canvas"`를 더한다.
  - `controlTools.ts`: `doan_change_preferences` 입력에 `canvas: z.object({ frameLabels: z.boolean().optional() }).strict().optional()`을 더한다. 기존 `notifications` 입력과 같은 모양이다. 설명은 "…notification switches, automatic-update checks, or whether the canvas page shows frame labels (the number and name above each frame)…"처럼 고친다. `doan_read_settings` preferences는 `index.ts`의 `preferences.read()` snapshot을 그대로 돌려주므로 값이 자동으로 들어간다.
- **app (renderer)**
  - `SettingsGeneral.tsx`: Buddy 그룹 아래에 "Canvas" section과 Switch 행을 둔다. 지금은 `save`를 받지 않으므로 `SettingsPage.tsx`에서 `save` prop을 넘긴다. 스위치는 `preferences === null || notice === "newer"`일 때 끈다(`buddyChoice.ts` `buddyChoiceOff`와 같은 판단). 저장 실패는 Antigravity 스위치처럼 행 아래 오류와 Retry로 보여 준다.
  - App과 `CanvasController`: App은 `useEffect(() => controller.current?.setFrameLabels(v), [v])` 패턴으로 값을 넘긴다. controller는 `frameLabelsOn`을 가진다.
- **CLI, skills, formats, export viewer**: 바뀌지 않는다.

## 렌더 판단

- 표시 조건은 `frameLabels.ts`가 아니라 `CanvasController.drawLabels`의 frames 조건에 `this.frameLabelsOn &&`를 더해 넣는다. `frameLabels.ts`의 일부 export는 export viewer에 번들되므로(`app/scripts/viewerInspect.mjs`의 목록) 그 시그니처를 바꾸지 않는다. `placeLabels`는 `labelInputs.frames`를 따르므로 배치도 함께 꺼진다.
- **끌 때** `dropLabels()`는 쓰지 않는다. `labelFrames`/`labelSource`까지 비워서, 다시 켰을 때 다음 layout까지 label이 나오지 않기 때문이다. 다음만 정리한다.
  - `labelHover`: `labelLeave()`로 hover-leave를 보낸다.
  - `pendingLabel`(reload 중의 label press)과 `labelGesture`.
  - 진행 중인 label drag: `labelDragEnd()`를 직접 불러 `endCanvasDrag()`로 drop을 무효로 만든다. OS의 drag 이미지는 놓을 때까지 남는다.
- **hit 노드**: 기존 NO_LABELS 경로(`showLabel(false)`)로 숨기고 DOM에서 지우지 않는다. label drag는 native DnD(`hit.draggable`)이므로 노드를 지우면 `dragend`가 오지 않아 `labelDrag`가 남을 수 있다.
- **켤 때**: 남아 있는 `labelFrames`로 바로 다시 그린다.
- **시작**: controller는 `frameLabelsOn = false`로 시작한다. App이 첫 preferences snapshot을 받으면 `setFrameLabels`를 부른다. 읽기에 실패하면(`.catch`, snapshot 없음) App이 `setFrameLabels(true)`를 부른다. 이렇게 하면 꺼 둔 사용자에게 label이 깜빡이지 않고, 읽기 실패 때 label이 영원히 빠지지도 않는다.

## 에이전트 변경 경로

`preferences` operation은 main에서 저장하지 않는다. renderer의 `App.tsx` operation 처리가 사람 스위치와 같은 `savePreferences(action.patch)`를 부르고, 그 함수가 `setPreferences(reply.snapshot)`를 부른다. 그래서 새 알림 메커니즘이 필요 없다. 같은 effect가 controller에 값을 넘긴다.

## 순수 함수 (`/tdd` 대상)

1. **preferences 파싱과 patch** (`preferences.ts`, `preferences.test.ts`)
   - 키가 없으면 `true`, `false`는 `false`다.
   - boolean이 아니면 `true`로 읽고 다른 값과 파일 상태를 지킨다.
   - patch는 boolean만 받고, 다른 키와 함께 써도 다른 값을 지킨다.
2. **control 호출** (`controlTools.test.ts`): `canvas: { frameLabels }`만 있는 `doan_change_preferences` 호출이 mock `operations.request`에 `{ kind: "preferences", patch: { canvas: { frameLabels } } }`로 닿는다. 기존 테스트의 호출 인자 확인 패턴을 따른다. `doan_read_settings` preferences 응답에 `canvas.frameLabels`가 있는지도 확인한다.
3. **controller** (`CanvasController.test.ts`): 끄면 label이 숨고, hover·대기 press·drag가 정리된다. 켜면 바로 다시 그린다. 첫 값이 오기 전에는 그리지 않는다.
4. **App 연결** (`App.settings.test.tsx`): `preferences` operation이 `setFrameLabels`에 닿는다. 읽기 실패 때 `setFrameLabels(true)`를 부른다.

## 형식 변경

없다. preferences.json에 필드 하나를 더하고 `v`는 1 그대로다.
- 이전 빌드는 모르는 키를 무시하고(`preferences.test.ts` "ignores unknown fields"), 다음 쓰기에서 버린다("drops unknown fields on the next write"). 그래서 이전 빌드가 한 번 쓰면 값이 사라져 다시 켬이 된다. 이 동작은 허용한다.
- boolean이 아닌 값을 `true`로 읽는 처리는 ARCHITECTURE §7 'Preferences'의 "a wrong known field breaks the whole file" 규칙의 예외다. 잃어도 label이 다시 보일 뿐이고, 파일이 깨지면 다른 설정이 모두 초기화되기 때문이다. `buddyChangedAt`과 같은 이유이므로 승격할 때 예외 목록에 더한다.

## Conventions 영향

없다.

## 결정 영향

- PRODUCT §5 item 0 'General'의 "Its one group, Buddy"를 고친다.
- PRODUCT §5 item 0 'Settings storage'의 두 목록에 frame label을 더한다. 하나는 재시작 뒤 유지되는 목록이고, 다른 하나는 app control이 저장하는 목록이다.
- PRODUCT §5 item 2 'Frame labels'에 끌 수 있다는 문장을 더한다. "Labels show while Hide UI is on"은 "(unless turned off in Settings > General)"을 붙여 고친다.
- PRODUCT §5 item 4의 label 항목에 꺼졌을 때 label 동작이 없다는 문장을 더한다.
- ARCHITECTURE §7 'Preferences': `canvas` 그룹(`frameLabels`)과 관대한 읽기 예외를 적는다.

## PoC 의존

없다.

## 관련 postmortem

- 2026-11-01 "A ui-state save sent before the startup read could replace every remembered field": preferences는 검증된 patch 저장소라 덮어쓰기 문제는 없다. 시작할 때 읽기 전 상태를 기본값으로 보여 주는 문제는 같은 성격이다. 그래서 '시작' 규칙(끈 채 시작하고, 읽은 뒤 적용하고, 실패하면 켬)을 둔다.
- 앱 label drag 뒤 click 삼킴: `labelGesture.dragged`로 click을 삼키는 코드가 있으므로 끌 때 `labelGesture`를 정리해 삼킴이 남지 않게 한다. 2026-11 viewer `shell.js` postmortem은 pointer 기반 viewer 경로라 이 변경에 직접 해당하지 않는다.

## 한계 (기록만)

- 캔버스에서 바로 바뀌는 경우는 에이전트가 바꿀 때뿐이다. 이때 사람이 보는 피드백은 label이 사라지는 것과 에이전트의 답이다. 다른 preferences 변경처럼 toast는 없다.
- 에이전트가 label drag 중에 끄면 OS drag 이미지는 놓을 때까지 남는다. 놓아도 칩은 들어가지 않는다.

## UI draft

- 경로: `.doan/canvases/00-upcoming/frame-label-setting.html` (`/design-draft`). 기존 `07-settings/doan-settings.html`은 고치지 않는다.
- 그릴 것:
  - General의 Buddy 그룹 아래 "Canvas" section과 Switch 행. 780px 창 높이에서 스크롤 위치도 그린다.
  - 저장 실패 상태(오류와 Retry)와 newer 파일일 때의 disabled 상태.
  - cooldown overlay가 Buddy 그룹만 덮는 모습.
- 구현 뒤 `07-settings/`로 옮긴다.

## draft 확인

- 사용자가 2026-12-07에 draft(`f26adf3d1`)를 아티팩트로 보고 확인했다. 확인한 프레임은 `general-labels-on`, `general-labels-off`, `general-labels-failed`, `general-labels-newer`, `general-labels-buddy-locked`이다.
