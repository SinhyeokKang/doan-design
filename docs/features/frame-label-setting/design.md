# frame label 표시 설정 — design

## 영향 받는 구성 요소

- **app (main)**: `preferences.ts`에 `frameLabels?: boolean`을 더한다. 없으면 `true`로 읽는다. `controlTools.ts`의 `doan_change_preferences` 입력에 `frameLabels: z.boolean().optional()`을 더하고 도구 설명도 고친다. `doan_read_settings` preferences는 값을 자동으로 포함한다.
- **app (renderer)**: `SettingsGeneral.tsx`에 새 그룹과 스위치를 둔다. App이 preferences 값을 `CanvasController`에 넘기고, controller는 꺼져 있으면 label layer를 그리지 않는다(`drawLabels`).
- **CLI, skills, formats**: 바뀌지 않는다. preferences.json은 TypeScript만 읽고 쓰며 `preferences.test.ts`가 schema다(ARCHITECTURE §7 'Preferences'). 선택 필드를 더하므로 `v`는 1 그대로다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. **preferences 파싱과 patch** (`preferences.ts`, `preferences.test.ts`)
   - 파일에 `frameLabels`가 없으면 `true`로 읽는다. boolean이면 그 값을 쓴다.
   - boolean이 아닌 값은 파일 전체를 깨뜨리지 않고 없음(`true`)으로 읽는다. `buddyChangedAt`과 같은 이유다: 잃어도 label이 다시 보일 뿐이고, 파일이 깨지면 다른 설정이 모두 초기화된다.
   - patch는 boolean만 받는다. 다른 키와 함께 써도 다른 값을 유지한다.
2. **label 표시 판단** (`frameLabels.ts`, `frameLabels.test.ts`): 지금의 label 표시 조건(unlisted, load 실패 등)에 `enabled` 입력을 더한 순수 판단을 둔다.
3. **control patch 변환** (`controlTools.ts`, `controlTools.test.ts`): `frameLabels`만 있는 호출을 받아 `{ frameLabels }` patch로 바꾼다. 아무 필드도 없으면 지금처럼 `bad_request`다.

## 흐름

- **사람이 스위치를 바꿀 때**: 기존 `preferences:write` patch → main 저장 → renderer 상태 갱신 → `CanvasController.setFrameLabels(enabled)` → 다시 그린다.
- **에이전트가 바꿀 때**: `doan_change_preferences` → 기존 preferences operation → 같은 저장 → 같은 renderer 갱신. 기존 `notifications`나 `updates`를 바꾼 결과가 renderer에 반영되는 경로를 그대로 따른다. 그 경로가 renderer에 변경을 알리지 않으면 tdd 단계에서 알리는 방법을 정한다. ARCHITECTURE에 "There is no generic change event, since Home and Settings share one renderer"가 있으므로, control operation이 renderer에 결과를 돌려주는 기존 경로를 확인한다.
- **꺼질 때**: label drag 중이면 취소하고, 대기 중인 label press(reload 중의 label press 대기)를 버린다. label hover 상태를 지운다.

## 형식 변경

없다. preferences.json에 선택 필드 하나를 더하고 `v`는 그대로다. 이전 빌드는 모르는 키를 어떻게 다루는지 확인한다(`parsePreferencesFile`이 모르는 키를 무시하는지, 다음 쓰기에서 버리는지). 이전 빌드로 돌아가 쓰기를 하면 값이 사라져 다시 켬이 되는 것은 허용한다.

## Conventions 영향

없다.

## 결정 영향

- PRODUCT §5 item 0 'General'의 "Its one group, Buddy"가 바뀐다. 새 그룹을 추가한다.
- PRODUCT §5 item 2 'Frame labels'에 설정으로 끌 수 있다는 문장을 추가한다.
- PRODUCT §3 In scope 10의 app control 설정 범위에 frame label을 추가한다. 도구 설명이 바뀌므로 AGENTS.md 'Workflow'에 따라 관련 `/control-eval` 시나리오를 돌린다.

## PoC 의존

없다. preferences와 Switch는 기존 경로를 쓴다.

## 관련 postmortem

- 2026-11-01 "A ui-state save sent before the startup read could replace every remembered field": replace 방식 저장소에 첫 읽기 전에 쓰지 않는다. preferences는 검증된 patch라 해당하지 않지만, renderer가 시작할 때 기본값 `true`로 label을 그렸다가 읽은 값 `false`로 바뀌며 깜빡일 수 있다. 첫 preferences 읽기가 끝나기 전에는 label을 그리지 않거나, 읽은 값으로 처음부터 그린다.
- 2026-12 "exported viewer frame labels" viewport culling: viewer는 이 변경에서 다루지 않는다.
- 2026-11 frame label drag와 `contextmenu`(viewer `shell.js`): 앱의 label drag를 끌 때도 drag 상태와 뒤따르는 click 삼킴이 남지 않게 한다.

## UI draft

- 경로: `.doan/canvases/00-upcoming/frame-label-setting.html` (`/design-draft`에서 그린다). 기존 `07-settings/doan-settings.html`은 고치지 않는다.
- 그릴 것: Settings > General에 새 그룹(이름 후보 "Canvas")과 스위치 행("Show frame labels"와 한 줄 설명). Buddy 그룹과의 순서, buddy cooldown overlay가 덮는 범위.
- 문구는 clarify preset을 읽은 뒤 정한다.
- 구현 뒤 `07-settings/`로 옮긴다.
