# 에이전트 렌더 셀프 체크 — tasks (상위 feature)

상위 feature는 `/deliver`·`/orchestrate`로 돌리지 않는다. 아래 작업은 리드가 대화 안에서 하거나 하위 feature로 넘긴다.

- [ ] 1. 하위 1 `/feature render-infra` → `/feature-review`. 이 디렉터리의 spec '공통 결정'과 design '하위 1의 범위'를 따른다. 화면이 없어 초안은 없다. 검증: `docs/features/render-infra/{spec,design,tasks}.md`가 커밋되어 있고, '하위 1의 범위'의 모든 항목이 그 spec이나 design에 있다.
- [ ] 2. 하위 2 `/feature prototype-play-render` → `/feature-review`. 검증: 문서 커밋, '하위 2의 범위'의 모든 항목이 들어 있다.
- [ ] 3. 하위 3 `/feature agent-render-cli` → `/feature-review`. 검증: 문서 커밋, '하위 3의 범위'의 모든 항목이 들어 있다.
- [ ] 4. 세 하위를 한 `/chain`으로 잇는다(1 → 2 → 3, 직렬). 검증: 체인 파일이 커밋되어 있다.
- [ ] 5. 하위 1 구현. 검증: PR이 develop에 병합되었다.
- [ ] 6. 하위 2 구현. 검증: PR이 develop에 병합되었다.
- [ ] 7. 하위 3 구현. 검증: PR이 develop에 병합되었고, 그 PR이 `/agent-eval` 결과를 담는다.
- [ ] 8. 상위 feature를 지운다. 세 하위 feature가 승격을 마친 뒤 PRODUCT와 ARCHITECTURE에 이 spec의 완료 조건이 모두 들어 있는지 확인한다. 검증: `grep -c "Ref comparison and render checks for the agent" docs/PRODUCT.md`가 0이거나 셀프 체크 부분이 빠진 문장만 남았고, `test ! -d docs/features/agent-render-check`.
  - 커밋 경계: `docs(agent-render-check): remove the parent feature`.
