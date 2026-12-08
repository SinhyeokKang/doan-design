# zoom-snapshot — design

## 참고 사례

| 출처 | 내용 | 가져올 점 |
|---|---|---|
| Figma, "Building a professional design tool on the web" (Evan Wallace, 2015) | HTML/SVG는 "usually optimized for scrolling, not zooming, and geometry is often re-tessellated after every scale change"; Figma는 자체 타일 기반 GPU 엔진으로 그린다 | 원인 진단이 같다. 엔진 교체는 Doan 전제(에이전트가 쓴 HTML을 그대로 보여 줌)와 맞지 않는다 |
| tldraw SDK 'Performance' | `debouncedZoom`: 카메라가 움직이는 동안 안정된 줌 값을 쓰고, 멈추면 실제 값으로 바꾼다(도형 500개 초과일 때만, `debouncedZoomThreshold`). LOD로 작게 보이는 도형의 정밀도를 낮추고, 이미지 해상도 변경도 debounce한다 | 제스처 중에는 해상도를 바꾸지 않고 멈춘 뒤 한 번만 바꾼다. 큰 문서에서만 켠다 |
| Unity GraphView `ContentZoomer.keepPixelCacheOnZoom` | "keep the old pixel cache while zooming and only updating it when zooming is finished (based on a timer)" | 타이머로 제스처 끝을 판단한다 |
| Jake Archibald, "Lazy async SVG rasterisation" (2017) | "a really cheap bitmap zoom ... using a canvas, while rendering a cropped-but-sharp version in parallel" | 줌 중에는 비트맵을 늘려 보여 주고 선명한 렌더는 나중에 |
| Penpot 새 렌더링 시스템 | 보이는 부분만 그리고 곧 보일 타일을 캐시한다. 타일용 메모리를 고정하고, 가득 차면 화면에서 먼 surface부터 버린다 | (2단계 LOD) 고정 예산과 먼 것부터 버리기 |
| Rive bitmap cache | 확대·축소하면 새 크기로 다시 그린다. 계속 크기를 바꾸면 자주 다시 그리므로 애니메이션 중에는 끄라고 권한다 | 계속 바뀌는 배율에 다시 그리기는 비싸다는 같은 관찰 |
| Chromium cc `picture_layer_impl.cc` (`kMaxScaleRatioDuringPinch` = 2.0) | 페이지 핀치 줌 동안에는 이상적인 배율을 무시하고 이전 래스터 배율의 배수를 쓴다(비율이 2배를 넘을 때만 다시 래스터) | 제스처 중 2배 중간 커밋의 근거. 이 경로 자체는 페이지 핀치용이고 부모 CSS transform 아래 OOPIF에는 적용되지 않는다(조사한 리비전 기준, 최신 소스 미확인) |

출처: https://www.figma.com/blog/building-a-professional-design-tool-on-the-web/ · https://tldraw.dev/sdk-features/performance · https://docs.unity3d.com/2019.2/Documentation/ScriptReference/Experimental.GraphView.ContentZoomer-keepPixelCacheOnZoom.html · https://jakearchibald.com/2017/lazy-async-svg/ · https://penpot.app/blog/penpots-new-rendering-system/ · https://rive.app/docs/editor/fundamentals/bitmap-cache · https://chromium.googlesource.com/chromium/src/+/c93862b17bf1036e16ff0717a6e41260fd319cb2/cc/layers/picture_layer_impl.cc

## 방식: 컴포지터 애니메이션으로 제스처를 구동 (방식 A)

- 제스처 동안 컨트롤러는 보드의 인라인 `style.transform`을 쓰지 않고, 보드에 걸린 Web Animation 하나(`transform`, `fill: forwards`)의 값을 바꿔 뷰를 적용한다. Chromium이 컴포지터 애니메이션 중에는 자식 OOPIF의 compositing scale을 갱신하지 않는다는 가설에 기댄다. 그러면 iframe은 라이브 그대로 이전 배율의 래스터를 늘려 보인다.
- 예비 PoC에서 끝값을 미리 아는 애니메이션 하나는 프레임 누락이 1/4~1/5로 줄었다. 단계마다 새 애니메이션을 걸면(retarget) 현재 방식과 같았다. 입력이 계속 바뀌는 제스처를 애니메이션 하나로 이어 가는 방법이 성립하는지가 PoC 1의 첫 질문이다(아래).
- 커밋: 제스처가 끝나면(또는 2배 중간 커밋, 즉시 커밋) 같은 태스크 안에서 인라인 `style.transform`에 최종 뷰를 쓰고 애니메이션을 cancel한다. 순서가 갈리면 한 프레임 동안 이전 값이 비친다.
- Chromium은 새 surface가 올 때까지 이전 래스터를 늘려 보이므로(예비 측정에서 커밋 뒤 빈 프레임 0), 커밋 뒤 래스터 완료를 기다리는 상태나 판정은 두지 않는다. PoC 1에서 빈 프레임이 나오면 다시 설계한다.
- 애니메이션 값이 곧 보이는 뷰이므로 논리 뷰와 적용 뷰를 나누지 않는다. 캔버스와 주고받는 좌표 변환(`wheelAt` 앵커, `text-point`, 선택 드래그의 `boardPointToApp` 등)은 지금처럼 `this.view`를 쓴다. 단, 애니메이션이 키프레임 사이를 보간하는 동안 보이는 값이 `this.view`와 다르지 않도록, 값을 바꿀 때는 보간 없이 그 값으로 바로 가게 한다(PoC 1에서 확인).

### 성립하지 않으면

PoC 1에서 입력 구동 변형 셋(아래) 모두 채택 기준을 못 넘으면, 이 feature는 1단계를 하지 않고 멈춘다. 측정치를 BACKLOG 'Zoom re-raster'에 더하고, 2단계(LOD) 게이트만 따로 판단한다. 스냅샷 이미지 방식은 쓰지 않는다(spec 비목표).

## 제스처 규칙

- **진입:** 제스처 입력(핀치, ⌘휠, ⌘=/⌘-, Zoom in/out 버튼)이 배율을 바꾸고, `isGestureTarget`이 참이고, 진입 금지 상태가 아닐 때 연다. 배율 한계(`MIN_SCALE` 0.05, `MAX_SCALE` 4)에 막혀 배율이 바뀌지 않는 입력은 제스처를 열지도 연장하지도 않는다.
- **진입 금지:** 텍스트 드래그, 선택 드래그, Picker, Capture area, Option 측정, Space 또는 Hand 드래그, 리로드 hold(`outgoing !== null`, `CanvasState.reloading`), 보드가 그려지지 않는 상태(로딩, 실패, 너비 없음).
- **제스처 중:** 이어지는 제스처 입력(팬이 섞인 핀치 포함)은 애니메이션 값만 바꾼다. 호버와 Option 측정은 멈추고, 진입할 때 호버를 지우고 `hover-leave`를 보낸다(OOPIF `pointerout` 불신).
- **끝:** 마지막 제스처 입력 뒤 `SETTLE_MS` 동안 입력이 없으면 커밋한다. 커밋 뒤 포인터 위치에서 호버와 측정을 다시 계산한다.
- **중간 커밋:** 현재 배율과 제스처 시작(또는 직전 중간 커밋) 배율의 비가 2를 넘거나 1/2 아래로 내려가면 그 자리에서 커밋하고 같은 제스처를 이어 간다.
- **즉시 커밋:** 줌 입력이 아닌 모든 뷰 변경(앱이 옮기는 `applyView("app")`: Following, `settleFit`, 열기 locate, `viewportResized` 포함)과 보드 영역 변경, 보드 위 누름, 캔버스로 가는 키, 진입 금지 상태가 되는 모든 입력, 리로드 시작과 문서 교체, 캔버스 전환·닫힘, 컨트롤러 dispose. 즉시 커밋은 대기 없이 커밋한 뒤 그 입력을 처리한다.
- **뷰 기억과 게시:** `recordView`와 `CanvasViewStore` 게시는 지금처럼 `this.view`를 쓴다. 제스처 중에도 헤더 %가 따라 바뀐다.

## 2단계: 축소 LOD (게이트)

- 보드 전체가 영역에 들어오는 배율 이하이면서 0.25 미만일 때, 라이브 iframe 대신 그 화면의 스냅샷을 그린다. 이 배율에서는 보이는 영역이 곧 보드 전체라서 화면 캡처 한 번으로 스냅샷을 만든다. 더 축소하면 그 스냅샷을 줄여 쓴다.
- 스냅샷을 그리는 동안 iframe을 숨겨 렌더링을 멈춘다(이득의 근원). 문서 변경(리로드), DPR·창 크기 변화 때는 다시 캡처하고, 스냅샷은 그 배율의 라이브 렌더링과 픽셀 단위로 같아야 한다(BACKLOG 항목의 조건).
- 게이트: PoC 2에서 survey 픽스처로 팬·대기 때의 GPU 메인 스레드 시간 또는 GPU 프로세스 메모리가 30% 이상 줄어야 진행한다. 못 미치면 측정치를 BACKLOG에 남기고 멈춘다.
- 게이트를 넘으면 라이브로 돌아갈 입력(호버, 클릭, Picker, Capture area, Find, 칩 locate, 재생 중인 애니메이션)과 프레임 단위 호버를 layout 사각형으로 처리할지를 사용자에게 다시 묻고, design에 적은 뒤 구현한다. 오버레이와 툴바가 캡처에 찍히지 않게 하는 방법(Capture area의 `data-capture-snapshot` 경로)과 새 IPC(바이트를 렌더러로 돌려보내는 채널, `senderAllowed.ts`, preload)도 그때 정한다.

## 영향 범위

- **앱(렌더러)**: `app/src/renderer/CanvasController.ts`(`applyView`, `wheelAt`, 즉시 커밋 지점들, 호버·측정 재계산), `app/src/renderer/zoomControl.ts`(Zoom in/out 단계가 제스처 입력인지 표시), `app/src/renderer/canvasTool.ts`(⌘=/⌘- 경로), 새 `app/src/renderer/zoomGesture.ts`.
- **앱(main)**: 1단계는 없음(타일 예산 스위치는 PR #584). 2단계를 하면 캡처 바이트 IPC.
- **CLI / 스킬 / 형식**: 없음. `.doan/config.json`, CLI 응답, `runtime.json`, 앱 소켓 메시지, 캔버스 메시지 변경 없음. JSON Schema 변경 없음.
- **내보낸 뷰어, 프로토타입 창**: 변경 없음(비목표). `exportViewer.test.ts`가 짝으로 묶은 'Parts'(줌 값, 단계)는 바꾸지 않는다.
- **테스트**: `CanvasController.test.ts`의 `style.transform` 단언(29곳)은 jsdom에서 `isGestureTarget`이 거짓이라 그대로 남는다.

## 순수 함수로 뗄 부분 (/tdd 대상)

- `zoomGesture.ts`(새 파일):
  - `step(state, event) → { state, effects }`. 상태는 `idle | gesture`, 이벤트는 제스처 입력(배율 변경 여부 포함), 타이머 만료, 즉시 커밋 사유, 진입 금지 상태 변화. effects는 애니메이션 값 갱신, 커밋(인라인 쓰기와 cancel), 타이머 설정·해제, 호버 정지와 `hover-leave`, 커밋 뒤 호버·측정 재계산.
  - `isGestureTarget(board, dpr)`: 보드 CSS 너비 × 높이 × DPR²가 기준 이상인지. 기준값은 PoC 1에서 정한다.
  - `opensGesture(input)` / `commitReason(input)`: 어떤 입력이 제스처를 열거나 즉시 커밋하는지.
  - `midCommit(startScale, scale)`: 비가 2를 넘거나 1/2 아래인지.
- (2단계) `lodState(view, layout, area, dpr)`: 스냅샷 사용 여부와 다시 캡처할 조건.

## 형식 변경

없음. 버전 `v` 변경 없음.

## 규칙 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 변경 없음.
- ARCHITECTURE §3 'Canvas view'에 새 규칙: 큰 캔버스의 줌 제스처는 컴포지터 애니메이션으로 구동하고 끝에 한 번 커밋한다. 제스처를 여는 입력, 진입 금지, 즉시 커밋 규칙, 2배 중간 커밋, 커밋은 인라인 쓰기와 cancel을 한 태스크에서 한다. 'Zoom and pan are a transform outside the iframe' 문장은 그대로 참이다.

## 결정 영향

- ARCHITECTURE §3 'Canvas rendering'의 sandbox iframe과 서빙 범위는 그대로다.
- PRODUCT §5 item 2 'Canvas view'에 줌 중의 보임(spec '줌 중의 보임')을, item 4의 호버 재계산 사유에 제스처 커밋을 더한다.
- 2단계 LOD를 하면 BACKLOG 문장대로 ARCHITECTURE §3에 'iframe 대신 스냅샷을 그리는 경우'를 더한다.

## PoC 의존

- **PoC 1 (1단계 전, 필수).** 선행 조건: PR #584가 develop에 머지된 빌드, load average 4 미만, 변형마다 3회. 픽스처는 main checkout의 `.scratch/runtime-test/zoom-tiles/fixture`(`fixtures.sh`로 만든다, 저장소에 넣지 않는다), 프로브는 같은 폴더의 `probe/poc1.mjs`를 넓혀 쓴다.
  - 측정 변형:
    - `style`: 기준선. 현재 방식.
    - 입력 구동 A1 `scrub`: 긴 duration의 애니메이션 하나를 걸고, 입력마다 `setKeyframes`로 [현재 → 새 값] 갱신 + `currentTime`을 끝으로 둔다.
    - 입력 구동 A2 `paused`: paused 애니메이션 하나의 keyframes만 갱신한다.
    - 입력 구동 A3 `effect`: `KeyframeEffect`를 바꾸지 않고 `updateTiming`·`currentTime`만 쓴다(성립하는 경우).
    - `will-change`: 제스처 동안 `.board`에 `will-change: transform`만 걸고 인라인 쓰기는 그대로 둔다.
    - 입력은 실제 핀치처럼 팬이 섞인 (x, y, s) 경로로, 매 단계 값을 미리 모르게 보낸다.
  - 측정 항목: 캔버스 프레임 누락, 표시 간격 p95, 래스터(GPU / OOPIF 워커), `actionMs`, `tile memory` 경고 수, 제스처 중과 커밋 뒤 빈 프레임, 커밋 뒤 2초의 화면과 같은 배율로 연 캔버스의 픽셀 차이, 휠 앵커(포인터 아래 보드 점이 1 CSS px 넘게 움직이지 않는지), 제스처 중 누름이 보이는 위치의 요소에 맞는지(히트 테스트가 애니메이션 값을 따르는지).
  - 채택 기준: 프레임 누락 중앙값이 `style`의 50% 이하, 래스터 합이 `style`의 50% 이하, 빈 프레임 3회 모두 0, 휠 앵커와 히트 테스트가 맞는 변형 중 가장 단순한 것을 고른다(우선순위 `will-change` > A1 > A2 > A3). 하나도 없으면 1단계를 멈춘다.
  - 함께 정할 값:
    - `SETTLE_MS`(100/150/250 ms 후보): 프로브에서 핀치를 잠깐 멈췄다 이어 갈 때 커밋이 끼는지, 사람이 체감으로 고른다. 사용자 확인 필요.
    - `isGestureTarget` 기준값: 이 저장소에서 가장 큰 캔버스는 `style`로도 기준을 넘는 문제가 없는지 확인하고, survey는 기준을 넘도록 둘 사이에서 정한다.
  - 예비 결과(2026-12-09, `.scratch/runtime-test/zoom-tiles/runs/poc1a`; survey 픽스처, 0.2→0.364, 60단계, 끝값을 아는 애니메이션; 타일 예산은 `--switches`로 4096; 같은 시간 다른 verify가 돌아 load average 17–24라서 참고용):

    | 방식 | 캔버스 프레임 누락 | 표시 간격 p95 | 래스터(GPU / OOPIF 워커) | 빈 프레임 |
    |---|---|---|---|---|
    | style(현재 컨트롤러 방식) | 144–211 | 99–151 ms | 925–1172 / 1701–1944 ms | 0 |
    | anim(끝값을 아는 애니메이션 하나) | 33–48 | 78–121 ms | 263–346 / 481–597 ms | 0 |
    | retarget(단계마다 짧은 애니메이션) | 148–179 | 108–129 ms | 963–1240 / 1743–2139 ms | 0 |
- **PoC 1 결과 (2026-12-09, 1단계 중단)**: `.scratch/runtime-test/zoom-tiles/runs/poc1b`, `poc1c`. develop `c5c4d9306`(#584 포함) 빌드, survey 픽스처, 0.2에서 팬이 섞인 핀치 60단계, load average 2.1–3.6.

  | 변형 | 회 | 캔버스 프레임 누락 | p95 | 래스터 GPU / OOPIF 워커 | OOPIF 래스터 작업 수 | `actionMs` |
  |---|---|---|---|---|---|---|
  | `style`(현재) | 6 | 129–167 | 87–133 ms | 895–1128 / 1580–1918 ms | 700–718 | 3049–3682 |
  | `will-change` | 3 | 130 | 82–93 ms | 911–928 / 1585–1603 ms | 718–724 | 2980–2995 |
  | A1 `scrub` | 3 | 128–135 | 86–96 ms | 945–951 / 1592–1662 ms | 718 | 3057–3111 |
  | A2 `paused` | 3 | 125–131 | 83–87 ms | 918–946 / 1568–1647 ms | 698–738 | 2929–3027 |
  | A3 `running`(상수 키프레임 갱신) | 3 | 123–128 | 85–88 ms | 893–943 / 1553–1601 ms | 700–718 | 2927–2982 |
  | A4 `fixedscale`(보드는 translate, iframe은 고정 키프레임 scale(0.5→2)을 `currentTime`으로만) | 3 | 122–133 | 84–88 ms | 910–936 / 1589–1595 ms | 718 | 2998–3073 |
  | A4 `fixedscaleRun`(같은 방식, 아주 느리게 재생 중) | 3 | 123–136 | 86–91 ms | 951–973 / 1614–1651 ms | 738 | 3053–3188 |

  - 모든 변형에서 빈 프레임 0, `tile memory` 경고 0, iframe 위치 오차 0 px였다.
  - 입력 구동 변형은 모두 OOPIF 래스터 작업 수가 `style`과 같다. 즉 단계마다 다시 래스터한다.
  - 래스터를 줄인 경우는 예비 결과의 `anim`(끝값을 미리 알고 스크립트가 손대지 않는 애니메이션 하나, 래스터 작업 194–214)뿐이다. main 스레드에서 애니메이션 값을 바꾸면(`setKeyframes`든 `currentTime`이든) 자식 compositing scale이 다시 계산되는 것으로 보인다(소스 미확인).
  - 채택 기준(누락·래스터 50% 이하)을 넘는 변형이 없다. 결정(spec 비목표)대로 1단계는 하지 않고 측정치를 BACKLOG 'Zoom re-raster'에 더한다.
  - 남는 가능성: 한 번에 끝나는 이동(Fit, 100%, 프레임 점프, Zoom to selection)은 끝값을 알므로 스스로 흘러가는 애니메이션으로 옮길 수 있다. 이번 범위 밖이다.
- **PoC 2 (2단계 게이트):** 보드 전체가 들어오는 축소 상태에서 iframe을 숨기고 이미지로 대체했을 때, 팬과 대기의 GPU 메인 스레드 시간과 GPU 프로세스 메모리 변화(memory-infra). 기준은 둘 중 하나 30% 이상 감소.
- **PoC 2 결과 (2026-12-09)**: `.scratch/runtime-test/zoom-tiles/runs/poc2a`, `probe/poc2.mjs`. 측정 조건은 다음과 같다.
  - develop `c5c4d9306` 빌드, survey 픽스처, 배율 0.05(`MIN_SCALE`), 3회, load average 1.9–3.1
  - 창 1440×823, 보드 영역 793×703
  - `live`는 라이브 iframe 그대로, `snap`은 영역을 `capturePage`로 한 번 찍은 `<img>`가 팬을 따라가고 iframe은 `visibility: hidden`
  - 대기 3초, 휠 팬 90단계를 trace로 재고 GPU 프로세스는 `footprint`로 쟀다

  | 모드 | 대기 GPU 메인 | 팬 GPU 메인 | 팬 표시 간격 p95 | GPU 프로세스 footprint | 캔버스 렌더러 footprint |
  |---|---|---|---|---|---|
  | live | 165 / 284 / 170 ms | 899 / 990 / 970 ms | 34–35 ms | 654 / 1040 / 1090 MiB | 142–159 MiB |
  | snap | 209 / 247 / 312 ms | 422 / 500 / 482 ms | 38 ms | 641 / 609 / 609 MiB | 139–152 MiB |

  - 팬 중 GPU 메인 시간이 46–53% 줄어 게이트(30%)를 넘는다. GPU 프로세스 메모리는 2·3회차에서 41–44% 줄었다. 첫 회차는 라이브도 654 MiB라 차이가 없었다.
  - 대기 중 GPU 메인은 줄지 않았다(버디 애니메이션 등 다른 그리기가 대부분이다). 팬 표시 간격도 같다(창이 가려진 상태의 30 fps 기준). 이득은 사람이 보는 매끄러움이 아니라 GPU 시간과 메모리다.
  - 적용 범위가 좁다. 이 창 크기에서는 survey 보드(15100×17308)가 `MIN_SCALE` 0.05에서도 영역에 다 들어오지 않는다(865 > 703 px). '보드 전체가 들어올 때' 규칙이면 세로로 긴 큰 캔버스에서는 LOD가 켜지지 않는다. 들어오지 않는 경우까지 다루려면 보이는 영역 밖을 다시 찍는 타일 방식이 필요하다.
  - 라이브로 돌아가는 비용(숨긴 iframe을 다시 보일 때의 래스터와 지연)은 재지 않았다.

## POSTMORTEM에서 가져온 함정

- 2026-12-02 `wheelAt` 앵커: ⌘휠 줌의 고정점은 캔버스가 보낸 iframe 뷰포트 좌표로 잡는다. 애니메이션이 보간 중이면 보이는 위치와 `this.view`가 갈라져 같은 버그가 다시 생긴다. PoC 1에서 앵커를 재고, 회귀 테스트를 제스처 중 경우로 넓힌다.
- 2026-10-23 OOPIF `pointerout` 불신: 제스처 진입 때 호버를 직접 지운다.
- 2026-11-11 네 모서리 같은 반지름 clip: 보드의 조상 사슬은 바꾸지 않는다.
- 2026-12 `panSettles`: rAF로 움직이는 동작의 테스트는 페이지 안에서 애니메이션 프레임을 기다린 뒤 단언한다. 고정 sleep으로 기다리지 않는다.
- 2026-12-09 타일 메모리: 줌과 렌더 프로브는 가장 큰 실제 캔버스 크기 이상에서 돌리고, 앱 stderr의 `tile memory limits exceeded`를 센다.

## UI 초안

새 UI 요소가 없다. 줌하는 동안의 보임만 바뀌므로 초안 캔버스는 그리지 않는다.
