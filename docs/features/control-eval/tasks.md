# 앱 control 도구 평가 루틴 — tasks

순서: 순수 함수 → runner(I/O) → 시나리오 → self-test → 실제 회차 → 문서. `---`는 commit 경계다. 이 feature는 `handoff-send-control-tools`보다 먼저 들어간다.

## T1. 순수 함수: 시나리오 로드·검증, 카드 응답 결정

- 검증: `node --test 'eval/**/*.test.ts'` (새 테스트가 먼저 red, 구현 후 green)

## T2. 순수 함수: 턴 기록 정규화와 공용 체크

- provider별 도구 호출 형식과 셸 호출을 한 형식으로 맞춘다. `calledOnly`, `called`, `maxCalls`, `noWindowRaise`, `selectionUnchanged`, `noValidationError`를 구현한다.
- 검증: `node --test 'eval/**/*.test.ts'`

## T3. 순수 함수: real-state 차이 분류

- 이 실행의 경로가 들어 있는 변경과 다른 프로세스의 변경을 나눈다. 정상적인 token refresh를 재현하는 음성 사례를 포함한다.
- 검증: `node --test 'eval/**/*.test.ts'`

---

## T4. runner

- 체크아웃 빌드, eval 전용 프로필 스냅숏과 복원, 앱 실행, provider preflight, 턴 구동, 카드 응답, 기록, 회차 디렉터리. probe `tools.mjs`를 옮기되, 일회용 경로와 하드코딩을 걷어 낸다.
- 검증: `npm --prefix app run typecheck` (eval 포함), `node --test 'eval/**/*.test.ts'`

## T5. judge 연결

- `eval/lib/judge.ts`를 다시 쓰고, 프롬프트에는 도구 호출 요약과 최종 답변만 넣는다.
- 검증: `node --test 'eval/**/*.test.ts'`

---

## T6. 시나리오

- spec 완료 조건 2의 계열마다 하나 이상. deferred-tool 프로필 축을 포함한다. 각 시나리오에 `rubric.md`와 `checks.ts`를 둔다.
- 검증: 아래 T7 self-test

## T7. self-test

- 가짜 에이전트(기록된 턴 fixture)로 모든 시나리오의 체크와 judge 경로를 돈다. 통과 fixture와 실패 fixture를 각각 둔다.
- 검증: self-test 명령 PASS. 명령 이름은 T4에서 정하고 AGENTS.md 'Commands'에 추가한다(그 전까지는 "command undecided — needs user confirmation").

---

## T8. 첫 실제 회차

- 전체 시나리오 × Claude Code·Codex 1회. 결과를 `docs/usability-eval/rounds-<YYYY-MM>.md`에 control 표시와 함께 기록하고, 발견한 이슈는 `docs/USABILITY-EVAL.md`에 올린다(수정은 하지 않는다).
- 검증: 회차 디렉터리와 기록, 모든 실행의 real-state 판정이 PASS 또는 "판단 불가"(사유 포함)

## T9. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS. 새 self-test를 `--eval`에 넣을지는 T4에서 정한다.

---

## T10. 문서 승격과 정리

- ARCHITECTURE §14를 고치고(control 평가 루틴 절 추가, "not evaluated" 문장 교체), AGENTS.md 'Workflow'·'Commands'·'Runtime differences'(모델 경계 예외)와 'Real agent sign-ins'(eval 전용 프로필 상설 예외)를 고친다(`chore(harness)`). BACKLOG 27행을 지우고, `.agents/skills/control-eval/SKILL.md`와 `.claude/skills/control-eval` 링크를 만든다.
- `docs/features/control-eval/`를 지운다.
- 검증: `rg 'not evaluated' docs/ARCHITECTURE.md` → 0, `ls -l .claude/skills/control-eval`이 링크를 가리킨다
