# board-render-perf — design

## 영향 범위

- 앱 렌더러만: `app/src/renderer/CanvasController.ts`(리로드 교체), `app/src/renderer/canvasView.ts`(순수 판단), 필요하면 `app/src/renderer/styles.css`(옛 iframe 배치 클래스).
- CLI·스킬·포맷·app-socket·JSON Schema: 변화 없음.

## A. 리로드 이중 버퍼

지금: `load()`의 비fresh 경로가 `this.frame.replaceWith(next)`로 옛 iframe을 바로 버리고 `setFrameHeight(INITIAL_HEIGHT)`로 150 px에서 다시 잰다. 새 iframe 요소에는 Chromium이 붙잡아 둘 옛 surface가 없어(paint holding은 같은 frame의 navigation에만 적용) 첫 layout까지 비거나 접힌다.

선례: 내보내기 뷰어는 이미 "보이던 프레임을 `inert`로 남기고, 로딩 중에 교체된 것은 바로 버린다"(ARCHITECTURE §3 'Exported canvas and viewer'). 같은 모양을 보드에 쓴다.

바꿀 것:
- 비fresh 리로드에서 옛 iframe을 버리지 않고 `outgoing`으로 남긴다. 옛 높이 그대로, 보드의 같은 자리에 두고 `inert`로 막는다. 배치: `outgoing`에 클래스(예: `.board iframe.outgoing { position:absolute; left:0; top:0; z-index:-1 }`)를 준다. `.board`는 transform이 있어 stacking context이므로 `z-index:-1`은 보드 안에 머물고, in-flow인 새 iframe(`display:block`) 아래에 그려진다. `pointer-events`는 쓰지 않는다: ARCHITECTURE §3 'Selection'이 pick 외에는 그 스타일을 못 쓰게 한다.
- 새 iframe도 교체 전까지 `inert`다. `inert` 요소는 hit test에서 빠지므로 입력은 `section.area`로 가고, 휠은 보드 여백에서처럼 팬·줌한다. 교체 때 새 iframe의 `inert`를 푼다. 숨기지는 않는다(`visibility`·`display`로 숨긴 cross-origin iframe은 렌더 스로틀되어 첫 layout이 늦어진다, 외부 보고서 #6). 확인할 것: Chromium에서 OOPIF의 `inert`가 내부 문서의 포인터·휠을 실제로 막는지(runtime-test 필수 통과 조건).
- `outgoing`이 있는 동안 여백 클릭·우클릭 처리(`clickOnMargin`, `contextOnArea`)는 선택을 지우거나 보드 메뉴를 열지 않는다. 리로드 동안의 누름은 지금도 다음 layout까지 보류된다(ARCHITECTURE §3 'Frame labels').
- 새 iframe은 지금처럼 `INITIAL_HEIGHT`에서 잰다. 100vh 캔버스가 물려받은 높이를 쫓는 문제(POSTMORTEM 2026-10-22)를 피하려면 이 리셋이 필요하다.
- 교체(= `outgoing` 제거, 새 iframe `inert` 해제) 시점: 첫 layout(`first`)이 아니라 높이가 확정된 layout이다. 첫 layout에서 `layoutHeight`가 150을 실제 높이로 키우는데, 그 크기의 surface는 아직 없어 그때 치우면 공백이 다시 생긴다. 판정은 `setFrameHeight` 뒤 `heightSettled(frameHeight, layout)`이고, onLayout의 remeasure 조건도 `!heightSettled(...)`로 바꿔 판단을 하나로 둔다.
- 상한: 높이가 끝내 확정되지 않는 캔버스(계속 커지는 문서 등)를 위해 첫 layout 뒤 상한(`REMEASURE_MS`의 배수, 구현에서 정함)이 지나면 교체한다. 첫 layout 전 실패는 지금의 첫 layout 타임아웃(`FIRST_LAYOUT_TIMEOUT_MS`)이 failed로 만들고 `outgoing`도 치운다. 같은 URL의 프레임이 둘인 동안 main의 `shownDocument`가 null이므로(`seenProof.ts`) 이 창을 짧게 묶는 것이 상한의 이유다.
- 교체하지 않는 경우: fresh 로드(다른 캔버스 열기)와 `dropFrame`은 `outgoing`을 바로 치운다. failed 상태에서의 리로드는 보이던 캔버스가 없으므로 `outgoing`을 만들지 않는다. 리로드가 이어지면 처음 `outgoing`을 유지하고, 중간에 만든 새 iframe은 바로 버린다(남는 iframe 없음).
- 캔버스가 스스로 이동(링크, `location.reload`)하는 경우는 같은 iframe 안의 새 문서라 이 경로를 타지 않는다(지금과 같음).
- 메시지는 `this.frame.contentWindow`에서 온 것만 받고(`acceptCanvasMessage`), `frameLoaded`는 `target !== this.frame`이면 무시하므로 `outgoing`의 메시지와 `load`는 이미 무시된다.
- 라벨·선택 표시는 지금도 비fresh 리로드 동안 옛 layout을 유지한다(`CanvasState.reloading`). 교체 때 새 layout으로 한 번에 옮겨진다.
- 리로드 중 표시는 두지 않는다(사용자 결정). 지금도 없다.

순수 함수(`canvasView.ts`): `heightSettled(frameHeight, layout)`. `/tdd` 대상.

결정 영향: ARCHITECTURE §3 'Canvas view'의 "Every `src` set creates a new iframe"은 지킨다(재사용 없음). 두 문서가 잠깐 함께 있는 것과 교체 시점·상한은 새 규칙이므로 마지막 문서 작업에서 ARCHITECTURE §3에, 사람에게 보이는 동작은 PRODUCT §5 item 2 'Canvas view'에 적는다(사용자 승인).

POSTMORTEM 확인:
- 2026-10-26 "A reloaded canvas stayed 150 px tall when its iframe was off-screen": 화면 밖 iframe은 rAF가 없어 두 번째 layout이 안 온다 → 교체도 `measure` 당김 경로의 layout으로 이루어지고, 상한이 끝을 보장한다.
- 2026-10-22 "The fresh-iframe rule survived its mutation": "옛 핸들은 떼이고 새 노드는 다르다"를 구조로 검증한다. `outgoing`이 붙어 있는 동안에도 `this.frame`이 새 노드이고 메시지는 그 노드에서만 받는다는 것을 따로 고정한다.
- 2026-10 `CanvasState.reloading` 항목: "문서가 바뀌는 중"은 `reloading`으로 판단한다. `outgoing` 존재를 별도 상태로 내보내지 않는다.

한계:
- 배경을 칠하지 않은(투명한) 캔버스는 교체 직전(한 번의 layout, 수십 ms) 옛·새 내용이 겹쳐 보일 수 있다(사용자 결정: 한계로 둔다). runtime-test에서 투명 캔버스로 확인하고, 보이면 BACKLOG에 남긴다.

## C. 시점 점프 1프레임 공백 (조사 완료)

Actual Size→Fit에서 82%, 먼 프레임 locate에서 35%가 1프레임 빈다. Chromium이 OOPIF를 보이는 영역과 여유분만 래스터하고(외부 보고서 #2·#7), 배율·위치가 크게 바뀐 첫 프레임에는 새 영역의 타일이 없다. 프로토타입: 같은 점프를 `.board` transform으로 2·4·8·12프레임에 나눠 그렸더니 공백 프레임이 1개(82%)에서 2~3개(최대 98%)로 늘었다(`.scratch/board-perf/runs/c2`). 애니메이션은 배율이 바뀔 때마다 다시 래스터하게 만들 뿐이다. 앱이 쓸 저렴한 완화책은 없으므로 BACKLOG에 한계로 남긴다.

## 측정 방법

`.scratch/board-perf/probe/`(측정 에이전트 하네스 사본, 이 워크트리 빌드 대상): `scenarios.mjs`(screencast 빈 프레임; `reloadMenu,reloadRewrite,reloadBurst,reloadAsset`), `perf.mjs`(트레이스 비용), `--cpu 4`. 전후를 같은 조건의 쌍으로 비교한다(측정 중 머신 load average가 12~22였다).
