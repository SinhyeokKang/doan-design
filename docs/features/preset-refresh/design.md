# 프리셋 갱신 (preset-refresh) — Design

## 결정

- 새 프리셋은 만들지 않고 기존 20개 본문만 고친다.
- 프리셋은 범용으로 유지한다. 이 저장소에 맞춘 문구를 넣지 않는다.
- stitch-skills 원문은 복사하지 않고 Doan의 말로 새로 쓴다. 그래서 stitch-skills 라이선스 파일은 `notices/`에 넣지 않고, 출처만 `SOURCES.md`에 남긴다.
- Impeccable `NOTICE.md`는 지금 규칙대로 바이트 그대로 싣는다. Doan과 무관한 절(확장 폰트 OFL, DuckDuckGo autoconsent MPL-2.0)은 `MODIFICATIONS.md`에 Doan에 적용되지 않는다고 한 줄 적는다.
- 평가 회차는 D5(quieter), D10g(document), D1(generate), W16(animate)만 돌린다. 이 회차는 프리셋 선택과 기존 수정이 회귀하지 않는지 보는 안전망이고, 새 문장 자체는 Task 1의 문구 고정 테스트로 지킨다. 나머지 바뀐 프리셋(adapt, typeset, polish, audit, critique, distill, onboard, harden, shape, extract)은 Task 1로만 지킨다. 기준선 회차는 돌리지 않고, 실패가 나오면 develop에서 같은 시나리오를 다시 돌려 비교한다.
- 고정 커밋은 20개 프리셋 모두 `b5394650`으로 옮긴다(본문 20개와 `catalog.json`의 출처 53개를 기계적인 커밋 하나로). 고치지 않는 프리셋은 새 커밋에서도 원문 내용이 같은지 확인한다.
- Impeccable `NOTICE.md`는 두 커밋 사이에 내용이 다르고(blob `0468271` → `03538a2`), `LICENSE`는 같다(blob `bb3f6d2`). 2026-12-02 `gh api`로 확인했다.

## 반영 목록

원문 비교는 `.scratch/preset-refresh/imp/`(두 커밋의 파일과 diff)와 `.scratch/preset-refresh/stitch/`에 있다. 출처: https://github.com/pbakaus/impeccable/compare/d34c87e1a00989ae8dbdd7f6b30b70f23319e860...b5394650b94dbf5e6d03baa8765070bff6aa8d86, https://github.com/google-labs-code/stitch-skills/tree/347cd50212b2a293fadb84f106f5f5b79fabf4d8

| 프리셋 | 반영할 내용 | 원천 |
|---|---|---|
| `animate`, `adapt` | hover는 이웃 요소를 밀거나 클릭 대상을 빼앗지 않는다. 움직이는 것은 hover를 받는 요소 자신이 아니라 그 자식이다(가장자리에서 포인터 밑을 벗어나 깜빡이지 않게). 선택적 미리보기는 포인터가 멈춘 뒤에 보인다. 모션 프리셋의 보드 클릭 규칙(가이드 F)은 그대로 둔다. | impeccable `animate.md`, `adapt.md` |
| `animate` | 축소 모션 확인은 기본 모션과 나란히 비교한다. 시간만 줄인 것은 공간 이동을 줄였다는 증거가 아니다. 한 문장으로만 넣고 엔진·서브에이전트 문구(`motion-capture` 등)는 옮기지 않는다. | impeccable `agents/impeccable-motion-reviewer.md`(생각만) |
| `typeset`, `polish` | 시각적 정렬: 줄바꿈되는 라벨에는 버튼이 아니라 라벨 span에 `text-box: trim-both cap alphabetic`, 대체 폰트에는 `size-adjust`. 가운데 맞춘 대문자가 가운데 맞춘 단어는 아니므로, 실제 라벨로 컨트롤의 모든 크기를 확인한다. 캔버스 CSS(Chromium) 기준이라고 적는다. | impeccable `typeset.md` |
| `audit` (`adapt` 선택) | RTL: `dir="rtl"`을 선언한 페이지에서 물리 속성(`margin-left` 등)은 자동 결함이 아니라 확인할 신호다. `left:50%; translateX(-50%)`는 양방향에서 동작한다. RTL 문자 `lang`에 `dir`이 없으면 기록할 만하다. upstream의 점수 감점 부분은 옮기지 않는다. | impeccable `audit.md` |
| `polish`, `critique`, `audit`, `generate` | 측면 줄무늬 금지를 넓힌다(지금 네 프리셋에 옛 기준 "1px 넘는 색 줄무늬"가 있다): 둥근 박스 한쪽에 붙은 막대(한쪽 테두리, inset 그림자, 가상 요소)는 색과 상태에 관계없이 쓰지 않고, 전체 테두리·옅은 바탕·앞쪽 아이콘으로 대신한다. | impeccable `craft-floor.md` |
| `quieter` | 색 위의 글자는 투명도 대신 더 진한 색을 쓴다. 투명도는 대비를 뒤에 있는 것에 묶는다. | impeccable `quieter.md` |
| `distill` | 색을 1~2개로 줄이는 것은 장식색·브랜드색에 적용하고, 의미색은 남기되 색 외의 단서를 함께 둔다. 기존 eval 수정 문장("do not assume a difference nothing shows")은 유지한다. | impeccable `distill.md` |
| `onboard`, `harden` | 다섯 요소를 갖춘 빈 상태는 첫 사용 때만 필요하다. 사용자가 비운 상태는 가볍게, 결과 없음 상태는 빠져나갈 길 위주로 둔다. | impeccable `onboard.md` |
| `shape` | 제품에 관한 질문 안에서 시각 방향을 제안하지 않는다. 질문에 이름을 붙인 방향은 답이 그대로 확인해 버린다. | impeccable `new-work.md` |
| `document`, `extract` | 디자인 시스템을 기록·추출할 때 속성을 나열하지 말고 의도를 찾는다. 색은 색상환이 아니라 역할로 묶는다. 거의 같은 값(`#333`와 `#2C2C2C`)은 하나로 합친다. 밀도와 색 온도는 루트 배경과 간격 단위에서 읽는다. 기존 eval 수정 문장("labeled with its state and the token variables it uses")과 `.doan/ds` 단위 분할 규칙은 유지한다. | stitch-skills `extract-design-md`, `design-md`(생각만, Doan의 말로) |
| `generate` | 기존 "주장은 주어진 사실에서" 문장에 한 줄만 더한다: 자리 표시는 자리 표시로 보이게 한다. 새 규칙은 만들지 않는다. 기존 eval 수정 문장("product behavior (defaults, timing, what a user can change later)")은 유지한다. | 새로 씀 |

반영하지 않는 것(`SOURCES.md`에 이유와 함께 적는다): `foundations.md`(프로젝트 위생 로드맵, CLI가 실행), `critique-rubric.md`(기존 `critique.md` 내용의 이동), `new-work-world.md`·`new-work-comp.md`(시드 월드 엔진; 선화 표현 한 줄은 `generate` 후보로만 검토), `agents/impeccable-motion-reviewer.md`(서브에이전트; 생각 하나만 `animate`로), 그 밖의 엔진 변경.

## 영향받는 구성 요소

- **CLI (Go)**: `cli/internal/designskill/presets/*.md`(본문 20개, 커밋 갱신 포함), `catalog.json`(출처 53개의 커밋, 설명은 뜻이 바뀌는 경우만), `SOURCES.md`, `notices/MODIFICATIONS.md`, `notices/NOTICE.md`.
- **예산**: `document`는 `--json` 출력이 21,650/22,000 B다(`design_skill_test.go`). 새 내용을 넣는 만큼 `document`의 기존 문장을 줄여 22,000 B 아래로, 여유 300 B 이상을 목표로 한다. 다음으로 큰 `critique`(16.1k), `generate`(15.0k), `animate`(13.3k)는 여유가 있다.
- **stitch-skills**: `catalog.json`에는 넣지 않는다(검증기가 출처마다 본문 속 40자 커밋을 요구한다). `SOURCES.md`에 라이선스(Apache-2.0, 저장소 LICENSE 기준)와 출처만 적는다.
- **테스트**: `cli/internal/designskill/designskill_test.go`(새 반영 문장을 고정하는 테스트를 기존 `TestPresetsKeepAgentEvalFixes`와 같은 방식으로 추가), `cli/internal/cli/skill_test.go`의 `skillOutputBudget`(프리셋 출력도 예산 안).
- **앱, 포맷**: 바뀌지 않는다.

## 순수 함수로 떼어 낼 부분

- 없음. 프리셋은 데이터(문서)이고, 바뀌는 코드가 없다. `/tdd` 대상은 "반영 문장이 본문에 있다"는 문구 고정 테스트와 기존 검증기(엔진·MCP 금지, 예산)다.

## 포맷 변경

- 없음. `catalog.json`의 구조와 id·순서는 그대로다.

## 컨벤션 영향

- 없음. 가이드(`skill.md`)와 `doan check`는 바뀌지 않는다. 모션 프리셋의 보드 클릭 규칙(가이드 F)은 유지한다.

## 결정 영향

- 출처 표기: Apache-2.0 고지 구조(LICENSE·NOTICE 바이트 그대로, MODIFICATIONS.md)를 유지한다(ARCHITECTURE §9 'Notices'의 프리셋 고지 항목).

## 포스트모템에서 가져온 함정

- 2026-10-29 "Codex cut the middle out of the doan guide and kept its end marker, so presets were never read": 출력이 길어지면 Codex가 가운데를 잘라낸다. 프리셋을 늘릴 때 `skillOutputBudget`을 지키고, 넘으면 기존 문장을 줄인다.
- 2026-11-17, 2026-11-16 eval 리더 항목들: 프리셋 읽기를 판정하는 eval 리더는 이번에 바꾸지 않는다.

## PoC 의존

- 없음.
