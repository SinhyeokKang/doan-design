# board-render-perf — design

## 영향 범위

- 앱만: `app/src/renderer/CanvasController.ts`(리로드 교체), `app/src/renderer/canvasView.ts`(순수 판단), `app/src/main/canvasScript.ts`(`drawnAt`). `drawnAt`은 `app/scripts/viewerInspect.mjs`가 내보내기 뷰어의 `cli/internal/export/viewer/inspect.js`로 복사하므로 그 생성물도 다시 만든다(`--check`).
- CLI·스킬·포맷·app-socket: 변화 없음. JSON Schema 변화 없음.

## B. `drawnAt` 재스타일 거르기 (먼저)

지금: hit의 직계 자식 중 `pointer-events: none`이 있으면 이동마다 `*{pointer-events:auto!important}` 시트를 붙였다 떼고 `elementsFromPoint`를 부른다. 시트 추가·제거가 문서 전체 스타일 무효화를 두 번 일으킨다(invalidation 트레이스: "Style rule change"가 TD 10,260회 등).

바꿀 것: 시트를 붙이기 전에, 점이 그런 직계 자식이나 그 자손의 `getBoundingClientRect()` 안에 있는지 본다. 하나도 없으면 hit을 그대로 돌려준다. 시트 아래에서 hit과 다른 요소가 나오려면 그 요소가 `pointer-events: none` 직계 자식이나 그 자손이어야 하고(다른 자손은 브라우저 hit test가 이미 골랐다), bounding box는 그려지는 영역(transform·clip 포함)의 상위집합이므로 결과는 같다. 자손까지 보는 이유: 자손이 자식 상자 밖으로 넘칠 수 있다. 상자 안이면 지금처럼 시트를 쓴다.

#565의 결정은 그대로 둔다: 대상은 브라우저 hit 안에 머물고, 형제 레이어는 무시하고, opacity로 숨긴 요소는 건너뛰며, contextmenu·click·hover가 같은 규칙을 쓰고, 내보내기 뷰어가 같은 reader를 쓴다.

테스트: `canvasScript.test.ts` 'Select presses in a real DOM'에 시트 채택 횟수를 세는 회귀(자식 상자 밖 이동은 0회, 안에서는 지금과 같은 대상)와 넘친 자손 경우를 더한다. `exportViewer.test.ts`의 기존 고정 테스트는 그대로 통과해야 한다.

POSTMORTEM 확인: 2026-12-07 항목 — Select의 대상은 `drawnAt`이 정하고 브라우저 hit 안에 머문다. 이 규칙은 그대로다. 수정 후 #565의 성능 회귀를 `/postmortem`으로 남긴다.

## A. 리로드 이중 버퍼

지금: `load()`의 비fresh 경로가 `this.frame.replaceWith(next)`로 옛 iframe을 바로 버리고 `setFrameHeight(INITIAL_HEIGHT)`로 150 px에서 다시 잰다. 새 iframe 요소에는 Chromium이 붙잡아 둘 옛 surface가 없어(paint holding은 같은 frame의 navigation에만 적용) 첫 layout까지 비거나 접힌다.

바꿀 것:
- 비fresh 리로드에서 옛 iframe을 버리지 않고 새 문서의 첫 layout까지 `outgoing`으로 남긴다. 옛 높이 그대로, 보드의 같은 자리(절대 위치)에, 새 iframe 아래에 둔다. 입력은 받지 않게 `inert`로 막는다. `pointer-events`는 쓰지 않는다: ARCHITECTURE §3 'Selection'이 pick 외에는 그 스타일을 못 쓰게 한다.
- 새 iframe은 지금처럼 `INITIAL_HEIGHT`에서 잰다. 100vh 캔버스가 물려받은 높이를 쫓는 문제(POSTMORTEM 2026-10-22)를 피하려면 이 리셋이 필요하다.
- 새 iframe을 숨기지 않는다(`visibility`·`display`로 숨긴 cross-origin iframe은 렌더 스로틀되어 첫 layout이 늦어진다, 외부 보고서 #6).
- `outgoing` 제거 시점: 새 문서의 높이가 확정된 첫 layout(viewport가 iframe 높이와 맞고 `min(height, MAX_HEIGHT)`가 현재 높이와 같음), 첫 layout 타임아웃(failed), fresh 로드·`dropFrame`, 다음 리로드(그때의 `outgoing`은 새로 만들지 않고 처음 것을 유지해 연속 쓰기에도 화면이 비지 않게 한다).
- 메시지는 `this.frame.contentWindow`에서 온 것만 받으므로(`acceptCanvasMessage`) `outgoing`의 메시지는 이미 무시된다.
- 라벨·선택 표시는 지금도 비fresh 리로드 동안 옛 layout을 유지한다(`CanvasState.reloading`). 그 동작은 그대로 둔다.

순수 함수로 뺄 것(`canvasView.ts`): `heightSettled(frameHeight, layout)` — 위 제거 조건. `/tdd` 대상.

결정 영향: ARCHITECTURE §3 'Canvas view'의 "Every `src` set creates a new iframe"은 지킨다(재사용 없음). 두 문서가 잠깐 함께 있는 것은 새 규칙이므로 마지막 문서 작업에서 ARCHITECTURE §3에 적는다.

POSTMORTEM 확인:
- 2026-10-26 "A reloaded canvas stayed 150 px tall when its iframe was off-screen": 새 iframe이 화면 밖이면 rAF가 없어 두 번째 layout이 안 온다 → `measure` 당김 경로가 있어야 한다. `outgoing` 제거도 그 경로의 layout으로 이루어지므로 rAF에만 기대지 않는다. 그래도 끝내 확정되지 않으면 첫 layout 타임아웃이 `outgoing`을 치운다.
- 2026-10 `CanvasState.reloading` 항목: "문서가 바뀌는 중"은 `reloading`으로 판단한다. `outgoing` 존재를 별도 상태로 내보내지 않는다.

## C. 시점 점프 1프레임 공백 (조사)

Actual Size→Fit에서 82%, 먼 프레임 locate에서 35%가 1프레임 빈다. Chromium이 OOPIF를 보이는 영역과 여유분만 래스터하고(외부 보고서 #2·#7), 배율·위치가 크게 바뀐 첫 프레임에는 새 영역의 타일이 없다. 저렴한 완화책을 프로토타입으로 재 보고, 측정 효과가 있을 때만 새 항목으로 리드에 제안한다. 없으면 `docs/BACKLOG.md`에 한계로 남긴다.

## 측정 방법

`.scratch/board-perf/probe/`(측정 에이전트 하네스 사본, 이 워크트리 빌드 대상): `scenarios.mjs`(screencast 빈 프레임), `perf.mjs`(트레이스 비용), `--cpu 4`. 항목마다 같은 시나리오를 전후로 돌려 커밋 메시지에 적는다.

## 한계

- 측정 머신의 load average가 12~22였다(다른 측정과 동시 실행). 비교는 같은 조건의 전후 쌍으로만 한다.
