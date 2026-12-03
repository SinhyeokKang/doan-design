# 에이전트 렌더 셀프 체크 — design (상위 feature)

세부 설계는 하위 feature 문서에 있다. 여기에는 나누는 경계와 하위끼리 지킬 약속만 적는다.

## 하위 1 `render-infra`의 범위

- 기존 렌더러(`app/src/main/renderWindow.ts`) 옆에 확인용 함수 `renderCheck`를 둔다: 1× 배율, PNG, 캔버스 페이지 배경색 채우기, 큰 대상의 격자 타일 나누기(타일 한도는 PoC에서 잰 Claude·Codex의 축소 기준).
- 프로토타입 첫 상태 렌더: 렌더 창 iframe을 W×H로 두고 프로토타입 주입 스크립트로 재생 첫 상태를 만든다. W×H는 호출자가 항상 준다. 하위 3의 CLI가 파일의 표시를 기본값으로 넘기고, 다른 크기도 줄 수 있다(반응형 확인).
- PoC를 맨 앞에 둔다: 에이전트가 임시 폴더의 PNG를 읽을 수 있는지, 1× 렌더, 렌더 창의 프로토타입 첫 상태. 첫 PoC가 막혀서 앱이 파일을 써야 한다면, ARCHITECTURE §4 v10 'The app writes no file'을 다시 정해야 하므로 사용자에게 묻는다.
- 소켓과 CLI는 바꾸지 않는다. 앱 안 함수와 단위 테스트, `/runtime-test` 프로브로만 검증한다.

## 하위 2 `prototype-play-render`의 범위

- 앱 안에 숨은 재생 세션을 둔다. 세션은 프레임 하나에서 시작하고, 요소 클릭과 `data-doan-goto` 링크 이동을 받고, 단계마다 하위 1의 렌더로 현재 상태를 찍는다. 뷰포트 크기는 세션 중에 바꿀 수 있다.
- 사람이 보는 프로토타입 창은 건드리지 않는다.
- 소켓과 CLI는 바꾸지 않는다. 하위 1과 같은 방식으로 검증한다.

## 하위 3 `agent-render-cli`의 범위

- CLI 명령: `doan render`와 재생 세션 명령.
- app-socket 새 버전(스키마, fixture, 앱 디스패치, CLI 클라이언트). 하위 1과 2의 앱 함수를 부른다.
- 출력 파일 쓰기와 정리, `busy` 재시도, 앱이 꺼졌을 때와 이전 앱일 때의 오류.
- agent setup `CLAUDE_ALLOW_RULES`, `codexRuleText()`, 앱 대화 프로필 허용 규칙.
- `cli/internal/cli/skill.md` 가이드와 `/agent-eval` 시나리오.
- PRODUCT 승격: §5 CLI 항목, 'Deferred'에서 셀프 체크 부분 제거, BACKLOG의 프로토타입 재생 확인 항목 정리.

## 하위끼리의 약속

- **앱 함수가 경계다**: 하위 1과 2는 main 프로세스 안의 함수(렌더 옵션, 세션 열기·조작·렌더·닫기)를 내놓는다. 하위 3은 그 함수를 소켓에 연결만 한다. 하위 1·2에서 함수 모양을 정할 때 소켓 요청 하나에 대응하도록 만든다(한 번 호출에 한 동작, 결과는 바이트와 크기, 실패는 기존 렌더 거부 코드).
- **렌더 직렬화**: 렌더는 앱 전체에서 한 번에 하나다(`busy`). 하위 2의 세션 렌더도 같은 잠금을 쓴다.
- **문서 승격**: 하위 1과 2는 ARCHITECTURE만 고친다(사람이나 에이전트가 쓸 수 있는 동작이 아직 없으므로). PRODUCT는 하위 3이 끝날 때 고친다.
- **순서**: 1 → 2 → 3, 직렬. 2는 1의 렌더 함수를 쓰고, 3은 둘 다 쓴다.

## postmortem에서 찾은 함정

- `grep -rniE "webp|render window|renderTarget|offscreen|deviceScale|captureScreenshot" docs/postmortem/`: 렌더러를 직접 다룬 항목은 없다.
- 2026-11-17 "The prototype window's conversation panel showed 12-hour times": 새 창은 다른 창의 creation argument와 preload를 물려받지 않는다. 하위 1·2에서 렌더 창에 프로토타입 주입 스크립트를 넣을 때 프로토타입 창에만 있던 전제를 테스트로 고정한다.
- ARCHITECTURE §3 'Prototype window' 'Rendering in place'(POSTMORTEM 2026-11-01 인용): 프로토타입 iframe 크기는 표시(또는 호출자가 준 크기)에서만 정하고, 프레임 안에서 잰 값으로 정하지 않는다.
