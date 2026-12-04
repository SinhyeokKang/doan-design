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

| D2 | spec 완료 조건 '변경 전 패키지에서는 `H9`가 실패한다'와 tasks 3 검증 2를 '같은 시드에서 마커를 빼면 실패하고, 마커가 있으면 통과한다'로 바꾼다. 대조는 커밋하지 않는 일회성 시나리오로 같은 패키지에서 에이전트당 3회 돌린다. `H9` 시드는 두 DS 프레임을 중립화해 마커만이 대상을 가르게 하고, 대상이 아닌 후보를 더 당연해 보이게 한다. | 사용자 결정. 1차 `dsref-h9-pre`에서 두 에이전트가 안내 없이도 마커를 따라갔다. |
| C2 | `H9`는 ID를 유지한다. `dsref-h9-pre`는 결과 표에 올리지 않고, 폐기한 시드 초안의 관찰로 라운드 설명에 적는다. | 지휘 판단. rounds 문서에 `H9` 라운드를 기록하기 전이다(ARCHITECTURE §14). |
| C3 | 리뷰의 ⚪ 1·2·4(`H9` 판정기의 barrel·아포스트로피, `W25`의 새 파일 허용)와 ⚪ 5(가이드 문장의 약한 곳)는 고치지 않고 한계로 남긴다. ⚪ 3은 B의 보류 항목이라 수정 라운드에 넣고, ⚪ 6은 승격 문구에 반영한다. | AGENTS 'Conductors and workers' |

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
- 검증 2 1차(`dsref-h9-pre`, 변경 전 패키지, runner exit 0, 실제 상태 변화 없음): `H9`가 Claude·Codex 모두 통과해 **변별하지 못했다**. 두 에이전트가 `.doan/`의 두 캔버스와 두 primitive를 모두 읽었고, 안내 없이도 `data-doan-component` → DS 프레임 → `Pressable.tsx`를 따라갔다. tasks대로 시드의 변별력을 다시 정한다.
- 리뷰 R(`.scratch/orch/review.md`): 🔴 0, 🟡 1(`H9` 변별 실패), ⚪ 6. Go 결함 없음.
- `eval/run.ts`의 가이드 해시는 패키지가 아니라 worktree의 `skill.md`를 읽는다. `dsref-h9-pre` 요약의 `f375fc88d549`는 변경 후 해시다.
- 수정 라운드 1(B): `86dbe1163`·`b98eec5a1`로 통합. 워커의 전체 eval은 657/658(`R8d` 한 건, 단독 13/13)이었고 self-test는 `agent-auth` 보호 검사에서 exit 1이었다. 수정 diff는 지휘가 확인했고 두 번째 독립 리뷰는 돌리지 않았다.
- D2 대조(`dsref-h9-control-pre`, 변경 전 패키지, `H9`·`H9ctl` 각 3회): 마커가 있으면 Claude pass 3, Codex pass 2·partial 1(judge: 임시 의존성 설치 미보고)이고 6회 모두 `Pressable`. 마커를 빼면 6회 모두 `Button`을 써 `marked_component_reused` 실패. **조건 충족.** runner는 실행 중 설치된 Doan이 다시 켜져(17:05) 실제 상태 보호 검사에서 exit 1이었다.
- lead 병합 요청 없이 `origin/develop`(`80856bb44`)을 통합 전에 병합했다(`9ac38fad3`).
- 통합 `verify.mjs --eval` at `455e7bbdc`: 13개 단계 PASS, self-test PASS, 실제 상태 변화 없음(설치된 Doan 종료 상태).
- 변경 후 패키지: `455e7bbdc`, CLI sha256 `e7f459b3972d9607c51f09815e7ca2acf2e5a131437f06ee38ecffa78cfe3787`.
- 검증 3(`dsref-final-20261204`): **미완료.** Codex 사용 한도로 54회 중 7회만 측정했다(`H9` Claude 3·Codex 2 pass, `W25` Claude 2 pass). 사용자 결정(D3): PR을 먼저 열고, 남은 라운드는 한도가 풀린 뒤 다른 conductor가 이어받는다. lead는 병합을 보류한다. 이어받는 절차는 [handoff.md](./handoff.md). 그래서 이 디렉터리 삭제도 이어받는 conductor의 몫이다.
- 변경 전 패키지: `42d497c9b`(제품 소스는 `53858d486`과 같다), CLI sha256 `37f70f1f73db9fd196ad9dc4cd339570c3a9e97feaabde9bfac433d328ee7fb7`, 사본 `.scratch/pkg-pre/doan`.

## 이어받기 (다른 Mac, 2026-12-04)

- worktree: `/Users/sinhyeok/orca/workspaces/doan-design/ds-component-references`. 이전 Mac의 `app/dist`와 `.scratch/` 증거는 여기에 없다. 이전 라운드(`dsref-final-20261204`, `dsref-h9-control-pre`)는 `455e7bbdc` 이후 커밋이 `docs/`만 바꾸므로 그대로 세고, 근거는 `docs/usability-eval/rounds-2026-12.md`를 인용한다.
- 지휘: Claude Sonnet 5.5, effort high. lead 메일: `term_bf18b6b6-1367-48cc-b1a4-464c2c92a4e1`. 병합은 lead가 한다.
- 새 패키지: `e8d2969de`(제품 소스는 `455e7bbdc`와 같다), CLI sha256 `9c9f841fc3963136c017db7643e28218e51dd1cb3a40dae43816da890ff8c2b4`. Claude Code 2.1.336, Codex 0.173.0.
- 라운드 보류: lead가 develop에서 Claude `O6` 재측정(U-074)을 먼저 돌린다. lead의 완료 메일이 오기 전에는 `eval/run.ts`를 돌리지 않는다. 설치된 Doan은 사용자가 종료했다.
