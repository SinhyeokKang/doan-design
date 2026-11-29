# chain-261129-1 — canvas-frame-label → canvas-text-edge-pan

## 규칙

- [chain 스킬](../../../.agents/skills/chain/SKILL.md)과 AGENTS.md 'Workflow'의 Chains를 따른다.

## 순서

두 링크는 직렬이다. 둘 다 `app/src/renderer/CanvasController.ts`(팬·줌 갱신과 입력 경로)와 내보낸 viewer(`cli/internal/export/viewer/`, `app/scripts/viewerInspect.mjs`의 `viewerApp.js` 항목)를 바꾸기 때문이다.

1. **canvas-frame-label** — [spec](../canvas-frame-label/spec.md) · [design](../canvas-frame-label/design.md) · [tasks](../canvas-frame-label/tasks.md)
   - `/feature-review` 반영됨(6e179f893). 드래프트 `.doan/canvases/canvas-frame-label.html` 확정(71ccb1797, design '드래프트에서 정한 것'). tasks T1은 끝났다.
   - 순서 이유: chain-261128-1 인계 기록에서 사용자에게 알린 순서다. 이름표 층이 팬·줌을 따라가는 경로를 먼저 넣으면, 링크 2가 가장자리 이동으로 보드를 움직일 때 이름표가 따라가는지 실기 확인에서 함께 본다.
2. **canvas-text-edge-pan** — [spec](../canvas-text-edge-pan/spec.md) · [design](../canvas-text-edge-pan/design.md) · [tasks](../canvas-text-edge-pan/tasks.md)
   - `/feature-review` 반영됨(72f9b235c). 그릴 모습이 없어 드래프트는 건너뛴다(design '드래프트').
   - 순서 이유: 링크 1이 바꾼 `CanvasController.ts`의 팬 경로(`panBy`·`applyView`)와 viewer 위에 이동 루프를 얹는다. PoC(T1)를 먼저 한다.

## 시작 점검

- 두 링크 모두 리뷰가 끝났고 링크 1의 드래프트는 확정됐다. 문서에 '확인 필요'로 남은 항목은 없다.
- 링크 2의 PoC(T1)와 `/runtime-test`(T5)에는 네이티브 마우스(computer-use) 구간이 있다. 창을 앞으로 가져오는 짧은 구간이며, 막히면 사용자에게 넘긴다(구간을 건너뛰지 않는다). viewer는 실제 Safari와 Chromium으로 확인한다(design 'postmortem에서 가져온 주의점').
- 두 링크 모두 provider 로그인이 필요 없다. `/agent-eval`은 두 링크 모두 필요 없다(각 tasks 머리말).
- 사용자는 `/release 0.1.33` 호출에서 "공증 단계가 시작되고 백 머지가 끝나면 두 feat을 체인 문서로 묶고 시작"하라고 했다. 이것을 시작 승인으로 기록한다(`인계 기록`).
- 승인 뒤 컨덕터는 일상적인 판단을 스스로 내리고, 새 제품·범위 결정이나 실제 사용자 상태를 건드리는 결정만 묻는다.

## 상시 권한

- lead는 각 링크의 PR을 리뷰와 gate 통과 뒤 링크 순서대로 develop에 머지하고 다음 링크를 시작한다. 링크 1이 머지되면 링크 2를 사용자에게 다시 묻지 않고 시작한다.
- 컨덕터 runtime은 Claude Code다(lead와 같은 계열).
- 모델 계열 넘기(사용자 허락, 범위: 두 링크 모두): 두 컨덕터는 워커와 리뷰 워커에 Codex 모델을 쓸 수 있다(effort 상한 `high`, `/orchestrate` §0). 컨덕터는 링크 시작과 배치를 나눌 때 Codex의 남은 사용량을 확인하고, 각 링크의 `orch.md`에 실제로 쓴 범위를 적는다.

## 진행 규칙

- [chain 스킬 §3](../../../.agents/skills/chain/SKILL.md#3-running-the-links).

## 운영 메모

- 컨덕터는 워커를 기다리는 동안 터미널이 자주 쉰다. lead의 감시는 PR이 열릴 때 깨운다.
- `/agent-eval`: 해당 없음(위 '시작 점검').
- 링크 1은 viewer markup을 바꾸므로 `/verify --eval`로 X1·X2 check를 확인한다(링크 1 tasks 머리말).

## 링크 상태

| 링크 | 세션·worktree | 시작 | PR·머지 | 상태 |
|---|---|---|---|---|
| canvas-frame-label | 컨덕터 Claude · `canvas-frame-label-orch`(`feat/canvas-frame-label`, 지움) | 2026-11-29, 376802e2d | PR #439, ca788d26d | 머지 |
| canvas-text-edge-pan | 컨덕터 Claude · `canvas-text-edge-pan-orch`(`feat/canvas-text-edge-pan`) | 2026-11-29, ca788d26d | — | 진행 |

## 인계 기록

- 2026-11-29 lead: chain 파일을 썼다. 사용자가 `/release 0.1.33` 호출에서 "공증단계 시작되고 백 머지 끝나면 두 feat 체인문서로 묶고 시작", "체인 링크 두개 모두 Codex 워커 허가"라고 했다. 이를 시작 승인과 두 링크의 Codex 사용 허락으로 기록한다.
- 2026-11-29 lead: 사용자가 "바로 체인 시작해"라고 해서 공증 단계를 기다리지 않고 링크 1(canvas-frame-label) 컨덕터를 시작했다(376802e2d 기준).
- 2026-11-29 lead: canvas-frame-label이 PR #439로 머지됐다(ca788d26d). 미검증 항목은 PR 본문 'Not verified'와 BACKLOG에 있다. 컨덕터가 이름표 끌기 문턱을 spec의 4 px 대신 Electron 네이티브 끌기 문턱 2 px로 정해 PRODUCT에 적었다. 링크 2가 알아야 할 것(이름표가 `applyView`의 팬 경로를 따름, viewer `shell.js`의 누르기·클릭 처리)은 PR 본문 'Decisions made during the link'에 있고 브리프에 가리켰다. 링크 2(canvas-text-edge-pan) 컨덕터를 시작했다.
