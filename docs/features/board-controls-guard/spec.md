# 보드 컨트롤 가드 (board-controls-guard) — Spec

## 사용자

- **에이전트**: Doan 캔버스를 만들거나 고치는 코딩 에이전트(Claude Code, Codex 등). 다른 스킬이나 저장소 자체 워크플로가 작업을 이끌 때도 Doan 가이드를 불러오고, 보드에 클릭 컨트롤을 넣은 캔버스에서 `doan check` 경고를 받는다.
- **사람**: 보드에서 누를 수 없는 버튼이 든 캔버스를 받지 않는다. 클릭으로 보는 상태는 상태별 프레임이나 Play할 수 있는 프레임으로 받는다.

## 문제 (관찰한 사실)

- 2026-12-02, 이 저장소의 `/design-draft` 세션에서 에이전트가 보드 위 미리보기 버튼(`data-preview`)과 그 클릭에 반응하는 스크립트를 넣은 드래프트를 그렸다. 사용자가 앱에서 보니 보드 클릭은 선택만 해서(PRODUCT §5 item 4 "Ordinary clicks suppress canvas actions") 버튼을 누를 수 없었다.
- 원인 1: 에이전트는 `doan` 스킬을 불러오지 않았다. 설치되는 스킬 스텁의 설명은 "Create and revise design canvases with the doan CLI and app."뿐이고, 다른 스킬(`/design-draft`)이 작업을 이끌고 있어서 `doan skill` 가이드를 읽을 계기가 없었다. 보드에 클릭 컨트롤을 두지 말라는 규칙(가이드 규칙 F, `cli/internal/cli/skill.md`)은 가이드에만 있다.
- 원인 2: 에이전트는 보드 버튼이 있는 기존 드래프트(`.doan/canvases/panel-header-fade.html`)를 따라 그렸다.
- 원인 3: `doan check`는 이 캔버스를 통과시켰다. 지금 check에는 보드의 클릭 컨트롤을 보는 규칙이 없다.

## 완료 조건

1. 설치되는 스킬 스텁(`app/src/main/onboarding/SKILL.md`)의 `description`이 design.md '결정'의 문장과 같다.
2. `doan check`가 warning 코드 `board_click_control`로 다음을 보고한다. error로는 보고하지 않는다.
   - 모든 `data-doan-frame` 밖에 놓인 조작 요소(design.md '경고 코드' 1).
   - 재생할 수 있는 프레임(`data-doan-prototype`) 밖에 있는 클릭·포인터 인라인 핸들러 속성(같은 절 2).
   - 캔버스에 재생할 수 있는 프레임이 하나도 없을 때, 캔버스가 실행하는 인라인 스크립트나 서빙 범위 안의 로컬 스크립트가 클릭·포인터 리스너를 등록하는 경우(같은 절 3).
3. 경고 메시지는 보드 클릭은 선택만 한다는 점과 해결책(클릭 동작을 `data-doan-prototype` 프레임으로 옮기거나 상태마다 프레임을 따로 그린다)을 한 문장으로 말한다.
4. 경고는 `doan check`의 `ok`와 종료 코드를 바꾸지 않는다(기존 warning과 같다).
5. 이 세션의 사례(프레임 밖 `data-preview` 버튼과 document 클릭 리스너, 재생할 수 있는 프레임 있음)를 Go 테스트 픽스처로 두고, 경고 1이 나오는 것을 테스트로 고정한다.
6. `/agent-eval` 회차에서 다음이 통과한다. 결과는 회차 기록에 남는다.
   - 새 시나리오 `W21`(저장소 자체 스킬이 드래프트 그리기를 이끈다): 두 에이전트 모두 transcript에 `doan skill` 호출이 있고, 결과 캔버스의 `doan check`에 `board_click_control`이 없다.
   - 기존 W15·W16: 회귀 없이 통과한다.

## 비목표

- 스크립트의 의미 분석(리스너가 어느 요소에 붙는지, 프레임 안으로 범위가 좁혀졌는지 판별). 재생할 수 있는 프레임이 있는 캔버스의 스크립트는 검사하지 않는다(알려진 한계). eval W15·W16의 `no_board_click_trigger` 판정기는 더 넓게 보는 채점용으로 그대로 둔다.
- 키·입력 이벤트(`keydown`, `input`, `change`, `submit` 등) 검사.
- 앱에서 보드 버튼을 누를 수 있게 하는 것. PRODUCT §5 item 4는 그대로다.
- 원인 2의 직접 대응. 기존 드래프트는 첫 구현이 develop에 통합된 화면이라 고치지 않고(AGENTS.md 'Workflow'), 따라 그린 캔버스는 완료 조건 2가 잡는다.
- 가이드 본문(`cli/internal/cli/skill.md`)의 규칙 F 문구 변경. ARCHITECTURE §1의 규칙 F 설명에는 check 경고를 언급하는 말을 더한다(승격 태스크).
