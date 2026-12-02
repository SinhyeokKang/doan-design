# 프리셋 갱신 (preset-refresh) — Spec

## 사용자

- **에이전트**: `doan design-skill <id>`로 프리셋을 읽고 그대로 따르는 코딩 에이전트. 갱신된 디자인 판단 기준을 받는다.
- **사람**: 프리셋을 고르면 에이전트가 더 나은 기준으로 작업한다. 화면과 동작은 바뀌지 않는다.

## 문제 (관찰한 사실)

- Doan의 20개 프리셋은 pbakaus/impeccable 커밋 `d34c87e`(2026-10-29 검토)를 바탕으로 한다(`cli/internal/designskill/SOURCES.md`). 2026-12-02 기준 upstream main은 `b5394650`이고, 그 사이 디자인 판단을 바꾸는 변경이 있다(hover 규칙, 시각적 정렬, RTL 점검, 측면 줄무늬 금지 범위, 색 위 글자의 대비, 의미색, 빈 상태의 무게, 질문 안의 시각 방향 제안).
- 지금 Doan 프리셋 일부는 upstream이 고친 방향과 반대로 말한다. 예: `quieter`는 색 위 글자에 투명도를 허용하고, `polish`·`critique`는 "1px 넘는 색 측면 줄무늬"만 금지한다.
- google-labs-code/stitch-skills(Apache-2.0)의 `extract-design-md`에는 디자인 시스템을 추출하는 방법(속성 나열이 아닌 의도, 색을 역할로 묶기, 거의 같은 값 합치기)이 있다. Doan의 `document`·`extract`에는 이 방법이 명시돼 있지 않다.

## 완료 조건

1. 프리셋 본문이 design.md '반영 목록'의 항목을 모두 담는다. 각 항목은 해당 프리셋 본문에서 찾을 수 있는 문장으로 들어간다.
2. `SOURCES.md`와 `notices/MODIFICATIONS.md`가 새 upstream 커밋 `b5394650`을 가리키고, `SOURCES.md`는 upstream의 새 파일 다섯 개(`foundations.md`, `critique-rubric.md`, `new-work-world.md`, `new-work-comp.md`, `agents/impeccable-motion-reviewer.md`)를 반영 여부와 이유와 함께 적는다.
3. stitch-skills에서 가져온 생각은 Doan의 말로 새로 쓰고, `SOURCES.md`에 출처(저장소, 커밋 `347cd502`, 파일)를 적는다.
4. Impeccable `NOTICE.md`는 새 upstream 파일을 바이트 그대로 싣고, `MODIFICATIONS.md`가 Doan에 적용되지 않는 절을 밝힌다.
5. 기존 프리셋 테스트(엔진 금지, MCP 금지, eval 수정 문장 유지, 모션 프리셋의 보드 클릭 규칙 등)와 `skillOutputBudget`이 그대로 통과한다.
6. 바뀐 프리셋에 닿는 시나리오만 골라 `/agent-eval` 회차를 돌리고, 회귀 없이 통과한다(D5, D10g, D1, W16).

## 비목표

- 새 프리셋 추가, 프리셋 이름이나 목록 변경.
- upstream의 엔진·CLI·도구 관련 변경(foundations, 모션 리뷰 에이전트, shot, measure, live, 리포트 저장 등).
- stitch-skills의 Stitch 서비스·MCP에 묶인 스킬.
- 앱 UI와 CLI 동작 변경.
