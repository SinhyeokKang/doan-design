# orchestrate: DS 컴포넌트 마커

원문: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)

- 통합 브랜치: `feat/ds-component-references` (lead가 만들고 체크아웃했다)
- 시작 해시: `53858d486`
- 지휘: Claude Sonnet, effort high
- PR 대상: `develop`

## 결정 기록

| # | 결정 | 근거 |
|---|---|---|
| M | 과제 1·2는 Claude Sonnet `high`, 과제 3은 Codex `gpt-6.1-sol` `high`. Codex로 넘어가는 것은 이 배치에만 허용된다. Opus·Astra 워커는 쓰지 않는다. 수정 라운드는 배치와 같은 모델을 쓴다. | 사용자가 승인한 모델 계획 |
| C1 | 구현 eval의 ID는 `H6`가 아니라 `H9`다. 작성 eval은 `W25`를 그대로 쓴다. | 지휘 판단. `H6`는 삭제된 시나리오의 ID이고 이전 라운드 기록에 행이 남아 있다(ARCHITECTURE §14 'Agent evaluation'). tasks의 ID는 가칭이다. |
| D1 | `skillOutputBudget`을 5700에서 5760으로 올린다. 기존 가이드 문장은 압축하지 않고, 마커 안내는 약 350바이트 이내로 늘린다. | 사용자 결정. `TestSkillGuideFitsToolOutputCap` 최댓값이 5670 토큰이라 5700에서는 여유가 약 120바이트였다. |

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 | 상태 |
|---|---|---|---|---|---|---|
| A | 과제 1(수집과 판정), 과제 2(경로 범위) | `cli/internal/canvas/**`, `cli/internal/check/**`, `cli/internal/cli/check*.go`와 `check*_test.go`, `cli/internal/cli/testdata/check-golden/**` | 없음 | Claude Sonnet `high`: 사용자 지정. 판정 순서와 범위 규칙에 경계 사례가 많다. | `go test ./...`, `go vet ./...` | 통합 `53afbf0b1`..`21440fcea`, 리뷰 대기 |
| B | 과제 3의 가이드와 시나리오, 검증 1 | `cli/internal/cli/skill.md`, `cli/internal/cli/skill_test.go`, `eval/**` | 없음 | Codex `gpt-6.1-sol` `high`: 사용자 지정. 가이드 문장과 판정기가 변별력을 좌우한다. | `go test ./...`, `node --test 'eval/**/*.test.ts'`, `node eval/run.ts --self-test` | 통합 `ef00be107`..`eaf4131ad`, self-test 미통과(아래), 리뷰 대기 |
| R | 통합 diff 리뷰(`/code-review`, 보고만) | 없음 | A, B | Claude Sonnet `high`: 지휘와 같은 계열. Go 판정 로직과 판정기를 함께 읽어야 한다. | 보고서 | 대기 |
| 지휘 | 과제 3의 검증 2·3(실제 라운드), 과제 4(승격과 디렉터리 삭제), PR | `docs/**` | A, B, R | — | `verify.mjs --eval`, 실제 라운드 | 대기 |

## 파일 겹침과 순서

- A와 B는 겹치는 파일이 없어 병렬로 돌린다. 둘 다 `cli/internal/cli/`에 있지만 파일이 다르다.
- B의 판정기는 A의 새 check 코드 없이도 self-test를 통과해야 한다. 새 코드가 있어야만 확인되는 항목은 보류 항목으로 handoff에 적는다.
- 검증 2(`H9`가 변경 전 패키지에서 실패)는 통합 전에 시작 해시에서 만든 패키지를 쓰고, B의 시나리오 커밋만 올린 뒤 돌린다. 검증 3은 통합 후 다시 패키징해서 돌린다.

## 체크 항목 대응

| tasks 항목 | 소유 |
|---|---|
| 1 | A |
| 2 | A |
| 3 구현, 검증 1 | B |
| 3 검증 2·3, 라운드 기록 | 지휘 |
| 4 | 지휘 |

## 검증 기록

- 부하 때문에 워커의 전체 `verify`는 생략한다(lead 요청). 통합 후 지휘가 한 번만 돌리고, 시작 전에 lead에게 알린다.
- A: 통합 HEAD `21440fcea`에서 `go test ./...`·`go vet ./...` 통과. 계획에 없던 선택: `/`가 없는 마커 값은 값 전체를 캔버스 부분으로 봐서, 그 ID의 캔버스를 넘긴 경로 범위 check가 형식 오류로 보고한다(지휘 판단: 허용).
- B: Go 테스트·vet·타입 검사와 `node --test 'eval/**/*.test.ts'`(657/657) 통과. 가이드는 328바이트 늘었고 최댓값은 5753/5760 토큰이다.
- B의 `node eval/run.ts --self-test`는 두 번 모두 `self-test PASS (62 scenarios)`를 출력한 뒤 실제 상태 보호 검사의 `agent-auth` 해시 변경으로 exit 1이었다. 통과가 아니다. 설치된 Doan 앱이 실행 중이었고 그 폴더의 파일 mtime이 실행 시간대에 바뀐 것을 확인했다(원인으로 추정, 미확정).
- 변경 전 패키지: `42d497c9b`(제품 소스는 `53858d486`과 같다), CLI sha256 `37f70f1f73db9fd196ad9dc4cd339570c3a9e97feaabde9bfac433d328ee7fb7`, 사본 `.scratch/pkg-pre/doan`.
