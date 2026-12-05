# 설계

## 영향 범위

- 앱: `app/src/main/renderWindow.ts`(`renderCheck`, `inWindow`, lock·마감), `renderRect.ts`(배율 판정에 쓰는 기하), `renderCheckRequests.ts`(요청 버전별 처리와 `kept` 결과).
- CLI: `cli/internal/cli/render_protocol.go`·`render_check.go`(지금 `v != 11`을 고정한 곳), `render_retry.go`, `render_output.go`, `render_tiles.go`, 가이드(`cli/internal/cli/skill.md`)의 render 설명.
- 포맷: app socket v13을 더한다(아래).
- play와 프로토타입은 바뀌지 않는다. `CHECK_SCALE`(1)은 play가 같이 쓰므로 그대로 두고, 2배 경로는 export의 `RENDER_SCALE`(2)을 쓴다.

## 렌더 흐름 (v13의 frame/element)

lock은 작업 전체에서 한 번 잡고, 30초 마감 하나를 두 창이 나눠 쓴다. 지금 `inWindow`는 부를 때마다 lock과 타이머를 따로 잡으므로, lock을 잡는 바깥 함수와 창 하나를 여는 `window(scale, deadline)`로 나눈다. `current`는 지금 열린 창을 가리켜 `close()`가 그 창을 닫는다.

1. 1배 창에서 캔버스를 열고 대상을 잰 뒤, 지금처럼 1배로 캡처해 결과를 메모리에 둔다.
2. 같은 측정값으로 `renderRect(measured, 2, WEBP_SIDE_LIMIT, bounds)`를 계산한다. 그 이미지 영역(`area`)의 너비·높이가 모두 `CHECK_TILE` 이하이면 1배 창을 닫고 2배 창을 연다. 아니면 1배 결과를 낸다.
3. 2배 창에서 대상을 다시 재고, 다시 계산한 2배 영역이 여전히 `CHECK_TILE` 이하이면 2배로 캡처해 `scale` 2로 낸다.
4. 2배 창 열기·측정·캡처 중 하나라도 실패하거나, 남은 마감을 넘기거나, 다시 잰 영역이 타일 하나를 넘으면 1단계의 1배 결과를 `scale` 1로 낸다(사용자 결정).

창을 다시 여는 이유: 오프스크린 배율은 창을 만들 때 정해지고, CDP `Emulation.setDeviceMetricsOverride`만으로는 프로세스 밖 캔버스 iframe에 닿지 않는다(ARCHITECTURE '2× and transparency'). "언제나 2배로 열고 큰 대상은 줄인다"는 방식은 쓰지 않는다. 큰 프레임의 래스터 비용이 4배가 되고 결과가 네이티브 1배 픽셀이 아니게 되기 때문이다(사용자 결정).

2배 창의 캡처는 export와 같은 경로(1,000 CSS px 밴드, 호스트와 캔버스의 두 애니메이션 프레임 뒤 "painted" 대기)를 쓴다. 대상이 한 타일 이하라 2배에서도 밴드는 하나 또는 둘이다.

## 포맷

- v11의 `renderDoneResponse`는 `additionalProperties: false`라서 `scale`을 넣으면 이전 CLI가 거절한다. 그래서 v13을 더한다.
- v13에는 `render-start`, `status`, `read`만 있다. play 요청(`play-open`, `play-act`, `play-render`, `play-close`)은 v11에 남는다. v13 done 응답은 v11과 같고 `scale`(1|2)이 필수다. 그 밖의 응답(pending, chunk, error)은 v11과 같은 모양에 `v` 13이다.
- 앱은 작업을 시작한 요청의 v를 `kept` 결과에 함께 저장하고, `status`·`read`는 그 v로만 받는다. 다른 v의 `status`·`read`는 `bad_request`다.
- 앱은 v11 `render-start`에는 언제나 1배로 답한다(이전 CLI의 동작 유지).
- 새 CLI는 v13으로 묻는다. 응답이 공유 fixture `v1-bad-request.json`과 코드·메시지가 같은 v1 미지원 응답일 때만(`earlierAppRefusal`과 같은 판정) 같은 요청을 v11로 한 번 다시 보내고 `scale` 1로 보고한다. render-start는 아무것도 바꾸지 않으므로, 이 재시도는 sort와 달리 부작용 걱정 없이 이전 앱과 이어지기 위한 것이다. v11도 v1로 거절되면(v10 이하 앱) `app_protocol_mismatch`다. 잘못된 응답이나 시간 초과는 다시 보내지 않는다.
- TS와 Go가 같은 `schema/app-socket.v13.schema.json`과 `schema/fixtures/app-socket-v13/`을 읽는다. fixture에는 v13 요청 셋, done(scale 1·2), pending, chunk, error, 그리고 v13 응답으로 받으면 안 되는 `v1-bad-request.json`(invalid reply)이 들어간다.
- 거절 코드와 CLI 메시지는 v11과 같다. ARCHITECTURE §4의 "busy keeps the app's message" 목록과 대화 토큰이 받는 버전 목록에 v13을 더한다.

## 순수 함수 (`/tdd` 대상)

- `checkScale(measured, bounds)` → 1 | 2: `renderRect(measured, 2, …)`의 `area`가 `CHECK_TILE` 이하인지. 소수 좌표(x=0.3), 그림자·외곽선 outsets, 966.4 같은 소수 크기, 캔버스 밖으로 잘리는 대상을 포함해 판정한다.
- 결과 선택: 1배 결과, 2배 시도 결과(성공·실패·시간 초과·타일 초과)에서 낼 결과와 `scale`을 고르는 함수.
- 앱의 v13 요청 판정과 `kept`의 v 일치 판정.
- CLI: v13 응답 판정, v11 재시도 조건, `scale`이 들어간 텍스트·JSON 출력.

## 회고에서 가져온 함정

- [2026-11-22 'An agent's render copies in the canvas folder blocked its own conversation'](../../postmortem/2026-11.md): 에이전트가 render를 믿고 쓰게 하는 것이 목적이다. 출력이 바뀌면 가이드의 render 설명도 함께 고친다.
- [2026-12-03 'A prototype check loaded its run in an 800×800 host viewport…'](../../postmortem/2026-12.md)와 그 2026-12-05 재발 기록: 프로세스 밖 프레임은 호스트 뷰포트와 프레임 속도에 민감하고, 느린 CI에서 로드가 길어진다. 2배 창도 기존 "painted" 대기를 그대로 쓰고, 2배 PNG를 실제 Electron에서 확인하는 pixels 테스트를 더한다.

## 한계

- 두 로드 사이에 캔버스 파일이 바뀌거나 애니메이션·지연 로드로 대상이 달라지면, 1배로 잰 것과 2배로 그린 것이 다른 순간일 수 있다. 2배로 다시 잰 값이 타일 하나 이하면 2배 결과를 낸다.
- 작은 대상은 캔버스를 두 번 로드하므로, 큰 캔버스에서는 1배 한 번보다 느리다(완료 조건의 시간 기준).

## PoC 의존

없다. 2배 오프스크린 렌더는 export가 이미 쓰고 있다. 다만 2배에서 check의 PNG 타일 경로(`filledImageScript`, `tileScript`, `isPng`의 IHDR 확인)는 처음 쓰므로, task 2의 pixels 테스트가 이를 먼저 확인한다.
