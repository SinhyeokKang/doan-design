# zoom-snapshot — design

## 참고 사례

| 출처 | 내용 | 가져올 점 |
|---|---|---|
| Figma, "Building a professional design tool on the web" (Evan Wallace, 2015) | HTML/SVG는 "usually optimized for scrolling, not zooming, and geometry is often re-tessellated after every scale change"; Figma는 자체 타일 기반 GPU 엔진으로 그린다 | 원인 진단이 같다. 엔진 교체는 Doan 전제(에이전트가 쓴 HTML을 그대로 보여 줌)와 맞지 않는다 |
| tldraw SDK 'Performance' | `debouncedZoom`: 카메라가 움직이는 동안 안정된 줌 값을 쓰고, 멈추면 실제 값으로 바꾼다(도형 500개 초과일 때만, `debouncedZoomThreshold`). LOD로 작게 보이는 도형의 정밀도를 낮추고, 이미지 해상도 변경도 debounce한다 | 제스처 중에는 해상도를 바꾸지 않고 멈춘 뒤 한 번만 바꾼다. 큰 문서에서만 켠다 |
| Unity GraphView `ContentZoomer.keepPixelCacheOnZoom` | "keep the old pixel cache while zooming and only updating it when zooming is finished (based on a timer)" | 타이머로 제스처 끝을 판단하고 그때 갱신한다 |
| Jake Archibald, "Lazy async SVG rasterisation" (2017) | "a really cheap bitmap zoom ... using a canvas, while rendering a cropped-but-sharp version in parallel" | 줌 중에는 비트맵을 늘려 보여 주고, 선명한 렌더는 따로 만든다 |
| Penpot 새 렌더링 시스템 | 보이는 부분만 그리고 곧 보일 타일을 캐시한다. 타일용 메모리를 고정해 두고, 가득 차면 화면에서 먼 surface부터 버린다 | (2단계 LOD) 고정 예산과 먼 것부터 버리기 |
| Rive bitmap cache | 확대·축소하면 새 크기로 다시 그린다. 계속 크기를 바꾸면 자주 다시 그리므로 애니메이션 중에는 끄라고 권한다 | 계속 바뀌는 배율에 다시 그리기는 비싸다는 같은 관찰 |
| Chromium cc `picture_layer_impl.cc` (`kMaxScaleRatioDuringPinch` = 2.0) | 페이지 핀치 줌 동안에는 이상적인 배율을 무시하고 이전 래스터 배율의 배수를 쓴다(비율이 2배를 넘을 때만 다시 래스터) | 브라우저 자신도 핀치 중에는 매 단계 다시 래스터하지 않는다. 다만 이 경로는 페이지 핀치용이고, 부모 CSS transform 아래 OOPIF에는 적용되지 않는다(조사한 리비전 기준, 최신 소스 미확인) |

출처: https://www.figma.com/blog/building-a-professional-design-tool-on-the-web/ · https://tldraw.dev/sdk-features/performance · https://docs.unity3d.com/2019.2/Documentation/ScriptReference/Experimental.GraphView.ContentZoomer-keepPixelCacheOnZoom.html · https://jakearchibald.com/2017/lazy-async-svg/ · https://penpot.app/blog/penpots-new-rendering-system/ · https://rive.app/docs/editor/fundamentals/bitmap-cache · https://chromium.googlesource.com/chromium/src/+/c93862b17bf1036e16ff0717a6e41260fd319cb2/cc/layers/picture_layer_impl.cc

공통된 방식: **제스처 중에는 이미 래스터된 결과를 변형해 보여 주고, 멈춘 뒤 한 번만 다시 그린다.** 확대 중에는 잠깐 흐리고, 끝나면 선명해진다.

## 동작

- **논리 뷰와 적용 뷰를 나눈다.** 논리 뷰(`view`)는 지금처럼 모든 입력이 바꾸고, 헤더 %, 오버레이(마크, 프레임 라벨, Find, 텍스트 범위), 뷰 기억이 읽는다. 적용 뷰(`applied`)는 iframe을 품은 보드에 실제로 걸린 transform이다. 평소에는 둘이 같다.
- **제스처 진입:** 배율이 바뀌는 뷰 변경(휠·핀치 줌, Zoom In/Out, 메뉴 단계, 키 단축)이 들어오고 그 캔버스가 제스처 대상(Q3)이면 제스처 모드로 들어간다. 보드의 transform은 진입 직전 값으로 고정하고, 제스처 동안의 뷰 변경은 대체 표시층(아래 방식 A 또는 B)에만 적용한다. 진입할 때 호버를 지우고 `hover-leave`를 보낸다(OOPIF의 pointerout은 믿을 수 없다, POSTMORTEM).
- **제스처 중 팬:** 핀치에 섞인 팬도 대체 표시층에만 적용한다.
- **제스처 끝(커밋):** 마지막 배율 변경 뒤 `SETTLE_MS`(PoC에서 정함, tldraw·Unity처럼 타이머) 동안 배율 변경이 없으면 보드에 논리 뷰를 한 번 적용한다. 새 배율의 래스터가 화면에 나올 때까지 대체 표시층을 유지하고, 그 뒤에 걷는다(완료 조건 3). '래스터가 나왔다'의 판정 방법은 PoC 1에서 정한다.
- **즉시 커밋:** 보드 위 포인터 누름, 캔버스로 가는 키, 선택·Picker·Capture area·텍스트 드래그 시작, Find 이동, 프레임 점프·Fit·Zoom to selection·칩 locate(이들은 한 번에 끝나는 이동이라 제스처를 열지 않는다), 라이브 리로드 시작과 문서 교체, 캔버스 전환·닫힘, 창 크기와 DPR 변화, 보드가 더 이상 그려지지 않는 상태(로딩, 실패, 너비 없음). 즉시 커밋은 대기 없이 커밋한다.
- **캔버스로 가는 좌표:** 캔버스는 적용 뷰에 놓여 있다. 휠 이벤트의 iframe 뷰포트 좌표를 화면 좌표로 바꾸는 계산(`wheelAt`의 앵커), `text-point`·`text-edge`·`hover-at` 등 보드 좌표를 실어 보내는 메시지는 적용 뷰로 변환한다. 오버레이는 논리 뷰로 그린다. 둘을 섞으면 휠 줌의 고정점이 어긋난다(POSTMORTEM 2026-12-02 `wheelAt` 앵커).

### 대체 표시층: 두 방식 (PoC 1이 고른다)

- **A. 컴포지터 애니메이션.** 보드 transform을 main 스레드 스타일로 바꾸지 않고 Web Animations(transform, `fill: forwards`)로 구동한다. Chromium이 컴포지터 애니메이션 중에는 자식의 compositing scale을 갱신하지 않는다면, iframe은 라이브 그대로 이전 배율 래스터를 늘려 보인다. 축소할 때 새로 드러나는 영역도 라이브로 그린다. 외부 조사 보고서에서 미검증으로 남긴 가설이다.
- **B. 스냅샷 이미지.** 제스처 진입 때 보드 영역의 화면 픽셀을 main이 `webContents.capturePage(rect)`로 읽어(Capture area와 같은 경로, 렌더러는 사각형만 보낸다) 보드 위 `<img>`나 `<canvas>`로 보여 주고, iframe은 고정 transform 아래에서 `opacity: 0`으로 숨긴다. `visibility: hidden`이나 `display: none`은 cross-origin iframe의 렌더링을 멈춰 커밋을 늦추므로 쓰지 않는다(조사 보고서 #6). 축소할 때 캡처 밖은 보드 바탕색이 보이고, 캡처 지연만큼 제스처 첫 단계가 늦거나 그 사이 한두 단계를 라이브로 그린다. `capturePage`는 transform이 걸린 경우 흐려질 수 있다(electron#44227). 숨긴 창에서는 빈 이미지가 나온다.

A가 PoC에서 성립하면 A를 쓴다. 캡처, IPC, 이미지 전송이 없고, 축소 중 빈 테두리도 없다.

## 2단계: 축소 LOD (측정 게이트)

- 보드 전체가 영역에 들어오는 배율 이하이면서 0.25 미만일 때, 라이브 iframe 대신 그 화면의 스냅샷을 그린다. 이 배율에서는 보이는 영역이 곧 보드 전체라서 화면 캡처 한 번으로 스냅샷을 만들 수 있다. 그보다 더 축소하면 그 스냅샷을 줄여 쓴다.
- 스냅샷을 그리는 동안 iframe은 숨겨 렌더링을 멈춘다(이득의 근원). 호버, 클릭, Picker, Capture area, Find, 칩 locate, 재생 중인 애니메이션처럼 라이브 문서가 필요한 입력은 라이브로 돌아간다. 문서 변경(리로드), DPR·창 크기 변화 때는 다시 캡처한다. 스냅샷은 그 배율의 라이브 렌더링과 픽셀 단위로 같아야 한다(BACKLOG 항목의 조건).
- 프레임 단위 호버와 클릭은 앱이 가진 프레임 사각형(layout)으로 처리할 수 있지만, 요소 단위는 라이브가 필요하다. 이 경계를 포함한 동작 규칙은 PoC 2 결과를 보고 1단계 뒤에 사용자에게 다시 묻는다.
- 게이트: PoC 2에서 축소 상태 팬·대기의 GPU 메인 스레드 시간과 GPU 프로세스 메모리가 의미 있게 줄지 않으면 2단계는 하지 않고 측정치를 BACKLOG에 남긴다.

## 영향 범위

- **앱(렌더러)**: `app/src/renderer/CanvasController.ts`(`applyView`, `wheelAt`, 즉시 커밋 지점들), `app/src/renderer/styles.css`(대체 표시층). 방식 B면 main에 캡처 IPC 하나(`app/src/main/index.ts`, Capture area의 `captureRequest` 검증 재사용, 렌더러는 사각형만 보낸다).
- **CLI / 스킬 / 형식**: 없음. `.doan/config.json`, CLI 응답, `runtime.json`, 앱 소켓 메시지 변경 없음. JSON Schema 변경 없음.
- **내보낸 뷰어**: 변경 없음(비목표). `exportViewer.test.ts`가 짝으로 묶은 'Parts'(줌 값, 단계)는 바꾸지 않는다.

## 순수 함수로 뗄 부분 (/tdd 대상)

- `zoomGesture.ts`(새 파일):
  - 상태 전이 `step(state, event) → { state, effects }`. 상태는 `idle | gesture | committing`, 이벤트는 배율 변경, 팬, 타이머 만료, 즉시 커밋 사유, 래스터 완료다. effects는 보드 transform 적용, 대체층 표시·갱신·제거, 타이머 설정, `hover-leave`다.
  - `isGestureTarget(layout, dpr)`: 제스처 모드를 쓸 캔버스인지 판정한다(Q3 기준).
  - `commitReason(event)`: 어떤 입력이 즉시 커밋인지 판정한다.
- `viewport.ts`에 추가:
  - `relativeTransform(applied, logical)`: 대체층(A의 애니메이션 키프레임 또는 B의 이미지)에 걸 transform. 적용 뷰에 고정된 내용을 논리 뷰 위치에 보이게 한다.
  - 캔버스 좌표 변환이 적용 뷰를 쓰도록 바꾼 `boardToScreen` 호출 경로. 휠 앵커 테스트는 기존 POSTMORTEM 2026-12-02 회귀 테스트를 확장한다.
- (2단계) `lodState(view, layout, area, dpr)`: 스냅샷 사용 여부, 다시 캡처할 조건, 라이브로 돌아갈 입력.

## 형식 변경

없음. 버전 `v` 변경 없음.

## 규칙 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 변경 없음.
- ARCHITECTURE §3 'Canvas view'에 새 규칙이 들어간다: 논리 뷰와 적용 뷰, 제스처와 커밋, 즉시 커밋 사유, 캔버스 좌표는 적용 뷰 기준. 'Zoom and pan are a transform outside the iframe' 문장은 그대로 참이다.

## 결정 영향

- ARCHITECTURE §3 'Canvas rendering'의 sandbox iframe과 서빙 범위는 그대로다. 방식 B의 캡처는 앱 창의 화면 픽셀을 main이 읽는 것이라 캔버스 내용에 새 접근 경로를 만들지 않는다(Capture area와 같은 경로).
- 2단계 LOD는 BACKLOG 문장대로 ARCHITECTURE §3에 'iframe 대신 스냅샷을 그리는 경우'를 더한다.
- PRODUCT §5 item 2 'Canvas view'에 줌 중의 보임(잠깐 흐림, 축소 중 테두리)을 적는다. 이것은 BACKLOG 'Zoom re-raster'의 미결정 사항이라 Q1에서 사용자에게 묻는다.

## PoC 의존

- **PoC 1 (1단계 전, 필수):** survey 픽스처와 `.scratch/runtime-test/zoom-tiles/probe`로 측정한다.
  - A: Web Animations로 transform을 구동하는 동안 `tile memory` 경고, 캔버스 프레임 누락, p95, 래스터 시간이 줄어드는지.
  - B: `capturePage` 지연(보드 영역, DPR 2), 이미지 품질(electron#44227), 커밋 때 빈 프레임 여부.
  - 공통: 커밋 뒤 '새 배율 래스터가 화면에 나왔다'를 판정하는 방법(캔버스 안 rAF 두 번, `PipelineReporter`, 캡처 비교 중 무엇이 쓸 만한지)과 `SETTLE_MS` 후보(100/150/250 ms)의 체감.
- **PoC 1 예비 결과**(2026-12-09, `.scratch/runtime-test/zoom-tiles/runs/poc1a`; survey 픽스처, 0.2→0.364, 60단계; 타일 예산은 `--switches`로 4096; 같은 시간 다른 verify가 돌아 load average 17–24라서 참고용):

  | 방식 | 캔버스 프레임 누락 | 표시 간격 p95 | 래스터(GPU / OOPIF 워커) | 빈 프레임 |
  |---|---|---|---|---|
  | style(현재 컨트롤러 방식) | 144–211 | 99–151 ms | 925–1172 / 1701–1944 ms | 0 |
  | anim(Web Animation 하나) | 33–48 | 78–121 ms | 263–346 / 481–597 ms | 0 |
  | retarget(단계마다 짧은 애니메이션) | 148–179 | 108–129 ms | 963–1240 / 1743–2139 ms | 0 |

  - 방식 A는 애니메이션 하나로 이어 갈 때만 이득이 있다. 단계마다 새 애니메이션을 걸면 현재 방식과 같다. 입력이 계속 들어오는 제스처를 애니메이션 하나로 표현하는 방법(예: 애니메이션 하나의 `currentTime`이나 keyframes 갱신)이 성립하는지 확인해야 한다.
  - 방식 B의 `capturePage`(보드 영역 1586×1406 device px): 캡처 13–63 ms(첫 회 63), `toBitmap` 27–36 ms, PNG 28–35 ms, JPEG 7–11 ms.
  - #584 머지 뒤 조용한 상태에서 다시 잰다.
- **PoC 2 (2단계 게이트):** 보드 전체가 들어오는 축소 상태에서 iframe을 숨기고 이미지로 대체했을 때, 팬·대기의 GPU 메인 시간과 GPU 프로세스 메모리 변화.

## POSTMORTEM에서 가져온 함정

- 2026-12-02 `wheelAt` 앵커: ⌘휠 줌의 고정점은 캔버스가 보낸 iframe 뷰포트 좌표로 잡는다. 적용 뷰와 논리 뷰가 갈라지면 같은 버그가 다시 생긴다. 변환은 적용 뷰로 하고, 회귀 테스트를 제스처 중 경우로 넓힌다.
- 2026-10-23 OOPIF `pointerout` 불신: 제스처 진입 때 호버를 직접 지운다.
- 2026-11-11 네 모서리 같은 반지름 clip: 대체층을 보드 위에 둘 때도 iframe 조상 사슬의 clip 규칙은 그대로 지킨다(`exportViewer.test.ts`). 새 레이어는 iframe의 조상이 아니라 형제로 둔다.
- 2026-12 `panSettles`: rAF로 움직이는 동작의 테스트는 페이지 안에서 애니메이션 프레임을 기다린 뒤 단언한다. 고정 sleep으로 기다리지 않는다.
- 2026-12-09 타일 메모리: 줌과 렌더 프로브는 가장 큰 실제 캔버스 크기 이상에서 돌리고, 앱 stderr의 `tile memory limits exceeded`를 센다.
- `/runtime-test` 메모: 숨긴 창의 `capturePage`는 빈 이미지다(방식 B는 창이 보일 때만 캡처하고, 실패하면 제스처를 열지 않고 지금처럼 라이브로 줌한다).

## 열린 결정

- **Q1. 줌 중의 보임:** 제스처 동안 확대하면 잠깐 흐리고(이전 배율 래스터를 늘림), 방식 B라면 축소할 때 캡처 밖이 보드 바탕색으로 비고 내용이 멈춘다. 이 대가를 받아들일지는 BACKLOG 'Zoom re-raster'의 미결정 사항이다.
- **Q3. 적용 대상:** 모든 캔버스인지, tldraw처럼 큰 캔버스에만(보드 면적이나 요소 수 기준, 값은 PoC에서 정함) 켤지.
- **SETTLE_MS:** 제스처 끝 판정 대기 시간. PoC 1에서 체감과 함께 정한다.

## UI 초안

새 UI 요소가 없다. 줌하는 동안의 보임만 바뀌므로 초안 캔버스는 그리지 않는다. 보임의 결정은 Q1과 PoC 1 측정 화면으로 확인한다.
