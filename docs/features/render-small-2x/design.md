# 설계

## 영향 범위

- 앱: `app/src/main/renderWindow.ts`(`renderCheck`, `CHECK_SCALE`, `inWindow`), `renderRect.ts`(배율을 받는 기하), `renderCheckRequests.ts`(요청 버전별 처리).
- CLI: `cli/internal/cli/render_*.go`(요청 버전, 응답 검증, 텍스트·JSON 출력), 가이드의 render 설명(`cli/internal/cli/skill.md`).
- 포맷: app socket에 새 버전을 더한다(아래).
- PRODUCT §5 'Visual checks'의 "A frame or element renders at 1×" 문장이 바뀐다.

## 렌더 흐름

1. 지금처럼 1배 창에서 캔버스를 열고 대상을 잰다(`parseMeasure`).
2. 잰 사각형(그림자·외곽선 포함)의 CSS 너비와 높이가 모두 966 이하이면, 그 창을 닫고 같은 대상을 2배 창에서 다시 연다. 2배 창은 export가 쓰는 오프스크린 배율 2 경로와 같다(ARCHITECTURE '2× and transparency'). 2배 창에서는 대상을 다시 재서 그 크기로 캡처한다. 두 로드 사이에 크기가 달라져도 2배로 그린다(아래 '한계').
3. 그 밖에는 1배로 캡처한다.

창을 다시 여는 이유: 오프스크린 배율은 창을 만들 때 정해지고, CDP `Emulation.setDeviceMetricsOverride`만으로는 프로세스 밖 캔버스 iframe에 닿지 않는다(ARCHITECTURE '2× and transparency'). 같은 창에서 배율만 바꾸는 방법은 쓰지 않는다.

시간: 30초 작업 한도 하나 안에서 두 로드를 한다. 큰 캔버스의 작은 요소는 로드가 두 번이라 느려진다. 두 번째 로드가 한도를 넘으면 지금처럼 `render_failed`다.

## 프로토타입과 play

바꾸지 않는다(사용자 결정). 프로토타입 렌더와 play 세션은 지금처럼 1배이고, v13 응답의 `scale`은 언제나 1이다. 폰 프로토타입(390×844)은 높이가 966을 넘어 어차피 1배이고, play 세션은 창을 열 때 배율이 고정돼 resize까지 다뤄야 하기 때문이다.

## 포맷

- 응답에 `scale`이 들어가면 v11의 `renderDoneResponse`(`additionalProperties: false`)를 이전 CLI가 거절한다. 그래서 새 버전 v13을 더한다. v13은 v11의 render 요청·응답과 같고, done 응답에 `scale`(1 또는 2)이 필수로 들어간다. part의 `width`/`height` 상한(`tileSide` 1,932)과 전체 `width`/`height`(PNG 픽셀)는 그대로다.
- 앱은 v11 요청에는 언제나 1배로 답한다(이전 CLI의 동작 유지). v13 요청에만 새 기준을 쓴다.
- 새 CLI는 v13으로 먼저 묻는다. 이전 앱이 v1 미지원 응답(공유 fixture `v1-bad-request.json`)으로 답한 경우에만 같은 요청을 v11로 한 번 다시 보내고 `scale` 1로 보고한다. sidebar-row-actions의 v12/v9 재시도와 같은 규칙이다(ARCHITECTURE 'Sorting the sidebar over app-socket v9 and v12' 'Earlier apps'). 잘못된 응답이나 시간 초과는 다시 보내지 않는다.
- TS와 Go가 같은 `schema/app-socket.v13.schema.json`과 `schema/fixtures/app-socket-v13/` fixture를 읽는다.

## 순수 함수 (`/tdd` 대상)

- `checkScale(rect)` → 1 | 2: 잰 사각형의 CSS 너비·높이가 모두 `CHECK_TILE / 2` 이하이면 2.
- `renderRect`의 기존 기하 함수가 배율 2에서 타일 크기·좌표를 1,932px 이하로 내는지(대상 966×966 → 타일 하나 1,932×1,932).
- CLI: v13 응답 판정과 v11 재시도 조건(`earlierAppRefusal`과 같은 판정), `scale`을 넣은 텍스트·JSON 출력.

## 회고에서 가져온 함정

- [2026-11-22 'An agent's render copies in the canvas folder blocked its own conversation'](../../postmortem/2026-11.md): 에이전트가 render를 믿고 쓰게 하는 것이 목적이다. 출력이 바뀌면 가이드의 render 설명도 함께 고친다.
- [2026-12-05 'A prototype check loaded its run in an 800×800 host viewport…'](../../postmortem/2026-12.md)와 그 재발 기록: 오프스크린 프로세스 밖 프레임은 호스트 뷰포트와 프레임 속도에 민감하다. 2배 창의 첫 캡처가 그려지기 전에 찍히지 않는지 기존 "painted" 대기를 그대로 쓴다.

## 한계

- 두 로드 사이에 캔버스 파일이 바뀌거나 애니메이션·지연 로드로 크기가 달라지면, 잰 크기와 그린 크기가 다를 수 있다. 2배로 그린 결과를 그대로 내고 `scale` 2로 보고한다.

## PoC 의존

없다. 2배 오프스크린 렌더는 export가 이미 쓰고 있다. 같은 작업 안에서 창을 두 번 여는 비용은 task 4에서 잰다.
