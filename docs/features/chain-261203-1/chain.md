# chain-261203-1 — render-infra → prototype-play-render → agent-render-cli

## 규칙

- [chain 스킬](../../../.agents/skills/chain/SKILL.md)과 AGENTS.md 'Workflow'의 Chains를 따른다.
- 상위 feature: [agent-render-check](../agent-render-check/spec.md). 공통 결정(모두 헤드리스, 앱 렌더러만 씀 등)은 상위 spec을 따른다. 상위는 `/orchestrate`로 돌리지 않는다.

## 순서

세 링크는 직렬이다. 뒤 링크가 앞 링크의 함수를 그대로 쓰고, 같은 파일(`app/src/main/renderWindow.ts`, 렌더 잠금)을 고친다.

1. **render-infra** — [spec](../render-infra/spec.md) · [design](../render-infra/design.md) · [tasks](../render-infra/tasks.md)
   - `/feature-review` 반영됨(bf11d6250). 사람이 보는 화면이 없어 드래프트가 없다.
   - 순서 이유: `renderCheck`, `withRenderLock`, `captureCheck`(배율 인자), 격자 타일과 PoC 1의 출력 위치·타일 한도를 만든다. 링크 2는 잠금과 캡처를, 링크 3은 함수와 PoC 결과를 쓴다.
2. **prototype-play-render** — [spec](../prototype-play-render/spec.md) · [design](../prototype-play-render/design.md) · [tasks](../prototype-play-render/tasks.md)
   - `/feature-review` 반영됨(d6784f7ec). 드래프트 없음.
   - 순서 이유: 링크 1의 `withRenderLock`과 확인용 캡처 위에 재생 세션을 얹는다(시작 확인: `grep -n "withRenderLock" app/src/main/renderWindow.ts`). 링크 3이 `openPlay`·`actPlay`·`renderPlay`·`closePlay`를 소켓으로 낸다.
3. **agent-render-cli** — [spec](../agent-render-cli/spec.md) · [design](../agent-render-cli/design.md) · [tasks](../agent-render-cli/tasks.md)
   - `/feature-review` 반영됨(84c34d88d). 드래프트 없음(About 문구만 바뀌고, 문구는 `clarify` 프리셋을 읽고 쓴다).
   - 순서 이유: 앞 두 링크의 앱 함수를 app-socket v11과 `doan render`·`doan play`로 낸다. 작업 1(시작 점검)이 앞 두 PR의 번호, 확인하지 못한 항목, 바뀐 함수 모양을 이 링크의 design.md에 옮긴다.

## 시작 점검

lead는 아래를 한 번에 사용자에게 묻고, 승인을 `인계 기록`에 적은 뒤 링크 1을 시작한다.

- 세 링크 모두 리뷰가 끝났고 문서에 남은 사용자 결정은 없다. 리뷰에서 정한 것(격자 타일, W×H 유지, 링크 결과 코드, 가장 오래된 유휴 세션 밀어내기, 가짜 앱과 고정 PNG eval, 컨덕터의 가이드 문장 압축, 사람 Export 거부 허용)은 각 문서에 반영되어 있다.
- 멈춤 지점(컨덕터가 멈추고 묻는다):
  - 링크 1 PoC 1에서 어떤 에이전트·모드 조합이 임시 폴더 PNG를 읽지 못하면 출력 위치를 묻는다. 위치가 바뀌면 ARCHITECTURE §4 v10 'The app writes no file'을 다시 보므로 사용자 결정이다.
  - 링크 2 PoC 1이나 2(숨은 창의 첫 상태, 포커스 없는 입력)가 막히면 묻는다.
  - 링크 3 작업 2·15의 실제 에이전트 프로브에서 승인 없이 돌지 않는 조합이 있으면 PR에 그 조합과 이유를 적고, 사용자 결정 뒤에만 lead가 머지한다.
- 헤드리스: 세 링크 모두 창이 화면에 뜨지 않아야 한다(숨은 오프스크린 창, 포커스 변경 없음, Doan 활성화 없음). 각 링크의 `/runtime-test`가 `lsappinfo front` 전후를 비교한다.
- 실제 에이전트 로그인: 링크 1 PoC 1과 링크 3 작업 2·15가 쓴다. AGENTS.md 'Real agent sign-ins'대로 임시 홈의 복제본에서만 쓰고, 끝나면(실패해도) 복제본과 임시 Keychain 항목을 지운다. 진짜 에이전트 홈과 Doan 실제 설정은 건드리지 않는다. Doan provider 로그인 프로필(`.scratch/provider-profile/`)은 쓰지 않는다.
- 가이드 출력 예산: develop 기준 `doan skill --json`이 21,960 B이고, 예산은 `skillOutputBudget` 5,700 Codex 토큰이다(남은 여유 약 450 B). 가이드는 링크 3만 바꾼다.
- `/agent-eval`: 링크 3만 필요하다(가이드, CLI 출력, 허용 규칙이 바뀐다). 시나리오는 링크 3 tasks 19에 있다. 전체 라운드는 돌리지 않는다.
- 시작 승인은 `인계 기록` 2026-12-03 항목에 있다. 승인 뒤 컨덕터는 일상적인 판단을 스스로 내리고, 새 제품·범위 결정이나 실제 사용자 상태를 건드리는 결정만 묻는다.

## 상시 권한

- lead는 각 링크의 PR을 리뷰와 gate 통과 뒤 링크 순서대로 develop에 머지하고, 다음 링크를 사용자에게 다시 묻지 않고 시작한다.
- 컨덕터 runtime은 링크 1·2는 Claude Code, 링크 3은 Codex다(2026-12-04 사용자 지시, 아래 인계 기록).
- 워커와 리뷰 워커는 링크 1·2는 Claude 모델만, 링크 3은 Codex 모델만 쓴다. 링크 3의 계열 넘기(Claude lead → Codex 컨덕터·워커)는 사용자가 명시적으로 허락했다. 링크 3의 `/agent-eval`은 AGENTS.md 상시 예외대로 Claude Code와 Codex를 함께 돌린다.

## 로그인

- provider 로그인은 필요 없다. 실제 에이전트 로그인은 위 '시작 점검'의 복제본 규칙만 따른다.

## 진행 규칙

- [chain 스킬 §3](../../../.agents/skills/chain/SKILL.md#3-running-the-links).

## 운영 메모

- 컨덕터는 워커를 기다리는 동안 터미널이 자주 쉰다. lead의 감시는 PR이 열릴 때 깨운다.
- 실제 Electron 테스트(`renderWindow.pixels.test.ts`, 새 `playSession.pixels.test.ts`)는 기계 부하에 민감하다. 전체 실행에서만 실패하면 따로 다시 돌려 확인한다.
- 마지막 링크가 머지되면 lead는 이 chain 디렉터리와 상위 `agent-render-check/`를 지운다(상위 tasks 8).

## 링크 상태

| 링크 | 세션·worktree | 시작 | PR·머지 | 상태 |
|---|---|---|---|---|
| render-infra | `term_85d20684` · `render-infra-orch` (제거됨, 브랜치 `feat/render-infra` 유지) | 2026-12-03 | PR #490 · `62fac7cf9` | 머지됨 |
| prototype-play-render | `term_77fc145b` · `prototype-play-render-orch` (제거됨, 브랜치 `feat/prototype-play-render` 유지) | 2026-12-03 | PR #494 · `6642bd4e5` | 머지됨 |
| agent-render-cli | `term_73a41ea4` · `agent-render-cli-orch` (Codex) | 2026-12-04 | — | 진행 중 |

## 인계 기록

- 2026-12-03 lead: 사용자가 "세 과업 체인으로 묶어줘"라고 해서 chain 파일을 썼다. 시작은 사용자가 지시할 때다.
- 2026-12-03 lead: 사용자가 "ㅇㅇ 시작해줘 Codex는 eval에 사용해야하니, Claude 워커만으로 작업하자."라고 해서 시작 점검 항목(멈춤 지점, 헤드리스, 로그인 복제본, 가이드 예산, 링크 3만 `/agent-eval`)을 승인으로 적고, 워커를 Claude 모델로 한정했다. 링크 1을 시작한다.
- 2026-12-03 lead: 링크 1 render-infra를 PR #490으로 머지했다(`62fac7cf9`). 다음 링크가 알아야 할 것:
  - 함수 모양: `createRenderLock()`의 `lock.hold`(이름이 `withRenderLock`에서 바뀜), `createWindowRenderer(lock)`, `createRenderCheck`, `captureCheck(session, outer, rect, bounds, background)`, `RenderSession`. 링크 2 tasks의 시작 확인은 `grep -n "createRenderLock" app/src/main/renderWindow.ts`로 본다. 링크 2는 index.ts의 잠금을 변수로 꺼내 재생 세션에 같은 잠금을 넘긴다. `captureCheck`는 host metrics와 iframe margin을 되돌리지 않으므로 호출자가 되돌린다. `renderCheck`는 아직 index.ts에 연결되지 않았다(링크 3).
  - `CHECK_TILE` 1,932 CSS px, 출력 위치는 CLI가 `os.TempDir()`에 쓴다(사용자 결정, v10 'The app writes no file' 유지).
  - 링크 3: 앱 Codex `doan` 프로필의 Ask first·Plan은 `:read-only` 샌드박스라 임시 폴더 쓰기가 막힌다(`operation not permitted`). `doan render`가 쓰기 실패를 보고해야 한다. 앱 Claude Code Plan은 모델이 쓰기라며 거절했고, 임시 PNG만 쓴다고 하자 실행했다: 가이드 문구가 임시 파일만 쓴다고 말해야 한다. Codex Ask first의 권한 상승 경로는 확인하지 못했다(링크 3 작업 2·15).
  - 확인하지 못한 것(lead가 체인 끝에 확인): 패키징 앱 Export as WebP…를 차가운 시작에서 두 번 해 바이트 비교, 실제 프로토타입 창과의 Fit 비교.
- 2026-12-03 lead: 사용자가 "체인 링크 2까지만 하고 잠시 퍼즈. 한도 다른데 쓸데가 있음"이라고 했다. 링크 2를 머지한 뒤 링크 3(agent-render-cli)은 시작하지 않고, 사용자가 재개를 지시할 때 시작한다(상시 권한의 '다음 링크 자동 시작'을 이 시점에 멈춤).
- 2026-12-03 lead: 링크 2 prototype-play-render를 PR #494로 머지했다(`6642bd4e5`, #493 사이드바 순서와 develop 병합 뒤). 체인은 여기서 멈춘다. 링크 3이 알아야 할 것:
  - 함수와 모양은 PR #494 본문 'For link 3'에 있다: `openPlay(root, path, frame, viewport)`, `actPlay(session, action)`(`parsePlayAction`), `renderPlay(session)`(`renderCheck`와 같은 결과 모양), `closePlay(session)`. 관리자는 `index.ts`의 모듈 변수 `playSessions`이고 앱 소켓에는 아직 연결되지 않았다.
  - 동작 모양: `click`·`hover`·`type`·`key`(`PLAY_KEYS`만, CLI 철자는 여기에 맞춘다)·`scroll`·`viewport`(1–8,191, CLI가 먼저 거절). 남는 필드는 `bad_action`.
  - 결정: 입력은 캔버스 iframe의 CDP 대상에 보낸다. 목록에서 사라진 캔버스로 가는 goto는 `target_not_found`와 세션 종료. 시간 초과는 `render_failed`와 세션 종료. 잠금이 잡혀 있으면 `renderPlay`가 `busy`(CLI가 재시도). 세션 하나에 175–195 MB, `PLAY_SESSION_LIMIT` 2, `PLAY_IDLE_MS` 5분.
  - 가이드 문장 "a session reads the file only when a link moves; reopen to see an edited canvas"는 링크 3 몫이다.
  - 확인하지 못한 것: 패키징 앱 실행(띄우면 메인 창이 열림), 사람의 프로토타입 창과 뷰포트 변경 비교, 높은 부하에서 종료 테스트 flake(약 30번 중 2번, `doan-quit-stage` 출력 추가), 렌더 잠금 30초 타이머 경로 테스트 없음.
- 2026-12-04 lead: 사용자가 "agent-render-cli 도 작업 시작. 컨덕터와 워커 모두 코덱스"라고 해서 체인을 재개하고 링크 3을 Codex 컨덕터로 시작한다. 워커와 리뷰 워커도 Codex 모델만 쓴다. `/agent-eval`은 AGENTS.md 상시 예외대로 두 계열을 함께 돌린다. 동시에 도는 `feat/repo-roots-add`(Codex 컨덕터)가 CLI(`ls`, 온보딩 출력)와 app-socket v2 온보딩 스키마를 고치므로, 나중에 머지되는 쪽이 `origin/develop`을 merge한다.
