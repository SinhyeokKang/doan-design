# agent-eval 전체 회차 개선 — tasks (child feature 후보)

각 항목은 child feature 하나다. 시작할 때 `/feature <slug>`로 `docs/features/<slug>/`를 만들고 이 목록의 항목을 그 문서로 옮긴다. 모든 child가 병합되면 마지막 task가 이 디렉터리를 지운다. 근거는 [spec.md](./spec.md)에 있다.

1. [ ] **실행 effort medium** — ARCHITECTURE §14 실행 effort를 low에서 medium으로 올리고 model 이슈(U-056, U-062, U-063, U-064, U-066, U-069, U-070)의 시나리오를 다시 잰다.
2. [ ] **`doan check` 마크업 오류** — U-072(R10, W12). 잡아야 할 오류의 범위를 정하고 규칙과 회귀 시나리오를 둔다.
3. [ ] **프로토타입 뒤의 열기 제안** — U-071(W15). 가이드 rule E와 `animate`/`delight` preset.
4. [ ] **served 범위 밖 CSS 안내** — U-065(H5). 가이드 7번 규칙의 최종 답변 문구와 rule B 표시.
5. [ ] **`doan send` 메시지 내용** — U-067(R15). 바꾸기 전과 후를 적게 할지.
6. [ ] **`doan sort` 읽기 문구** — U-068(S1).
7. [ ] **시나리오 결함 정리** — D4b `no_preset_body_read`, R9b rubric(rule B), W5 `labels_updated`(U-033), W6b rubric. 같은 id에서 고치는 checker·rubric 수정이다(ARCHITECTURE §14 'Scenarios are fixed').
8. [ ] **정리** — 모든 child가 병합된 뒤 `docs/features/agent-eval-round-fixes/`를 지운다.
