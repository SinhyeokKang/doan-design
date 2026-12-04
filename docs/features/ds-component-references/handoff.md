# 핸드오프: ds-component-references의 남은 검증

구현·통합·승격은 끝났고, **tasks 3의 검증 3(실제 에이전트 라운드)이 54회 중 7회만 측정된 상태**로 남았다. Codex 사용 한도 때문이다. 이 문서를 이어받는 conductor가 남은 실행, 기록, 이 디렉터리 삭제, PR 마무리를 한다.

원문: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md) · [orch.md](./orch.md)(결정·배치·검증 기록)

## 이어받는 위치

- **이 worktree에서 이어받는다**: `/Users/sinhyeokkang/orca/workspaces/doan-design/ds-component-references`, 브랜치 `feat/ds-component-references`(이미 체크아웃돼 있다. 만들거나 전환하지 않는다). 패키지(`app/dist`)와 라운드 증거(`.scratch/`)가 여기에만 있다. lead에게 이 worktree를 지우지 말라고 알려 두었는지 확인한다.
- PR: 이 브랜치의 PR(`gh pr view`). base는 `develop`이다.
- **lead는 병합을 보류 중이다**(사용자 요청). 검증과 마무리가 끝나면 이어받은 conductor가 lead에게 병합해도 된다고 알린다.
- lead 메일: `orca orchestration send --to term_9eb7ad84-b24e-49c2-9283-7591a80140d2 --subject "<topic>" --body "[conductor ds-component-references] ..." --json`
- 모델 계획(사용자 승인): conductor는 Claude Sonnet `high`. 수정이 필요하면 Go 배치는 Claude Sonnet `high` 워커, 가이드·eval 배치는 Codex `gpt-6.1-sol` `high` 워커를 쓴다(Codex로 넘어가는 것은 이 배치에만 허용). Opus·Astra 워커는 쓰지 않는다.
- 이전 Orca run `run_88db1f8cc85c`의 워커는 모두 해제했고 하위 worktree도 지웠다. 브랜치 `SinhyeokKang/dsref-go`(`f271021e0`)와 `SinhyeokKang/dsref-eval`(`00f40b03e`)은 남겨 두었다.

## 실행 전 확인

1. **시각**: Codex 안내는 2026-12-04 "try again at 8:53 PM"(KST)이다. 그 전에는 돌리지 않는다. Claude 실행도 Codex가 채점하므로 따로 먼저 돌릴 수 없다.
2. **설치된 Doan 종료**: `pgrep -f '^/Applications/Doan.app/Contents/MacOS/Doan'`가 비어야 한다. 켜져 있으면 사용자에게 직접 종료를 부탁한다. 직접 끄거나 보호 검사를 느슨하게 하지 않는다. 라운드가 끝나면 다시 켜도 된다고 알린다.
3. **패키지 확인**: `shasum -a 256 app/dist/mac-arm64/Doan.app/Contents/Resources/bin/doan`가 `e7f459b3972d9607c51f09815e7ca2acf2e5a131437f06ee38ecffa78cfe3787`(`455e7bbdc`에서 패키징)이어야 한다. 라운드를 모두 채우기 전에는 이 worktree에서 `npm --prefix app run package`를 돌리지 않는다. `455e7bbdc` 이후 커밋은 `docs/`만 바꾼다. 패키지가 없어졌으면 다시 패키징하고 새 해시를 기록에 적는다.
4. `python3.12`, `claude`, `codex`가 `PATH`에 있고 로그인돼 있어야 한다.

## 남은 실행

runner가 출력한 채우기 명령이다. 라운드 이름은 새것이어야 한다.

```
node eval/run.ts --scenarios H9,W25,W1,W14,W17,S2,D11e,D13,H3b --agents codex --repeat 3 --round dsref-final-20261204-rerun-codex
node eval/run.ts --scenarios W25,W1,W14,W17,S2,D11e,D13,H3b --agents claude --repeat 3 --round dsref-final-20261204-rerun-claude
```

- 총 51회와 교차 채점이다. 오래 걸리므로 백그라운드로 돌린다. 한도에 다시 걸리면 runner가 새 채우기 명령을 출력한다.
- 이미 측정한 것(`dsref-final-20261204`): `H9` Claude pass ×3·Codex pass ×2, `W25` Claude pass ×2.

## 통과 기준

- `H9`·`W25`: 두 에이전트 모두 3/3
- 나머지: 직전 기록 라운드보다 나빠지지 않음. 직전 기록은 다음과 같다.

| 시나리오 | Claude | Codex | 기록 라운드(2026-12-03) |
|---|---|---|---|
| `W1`, `W14`, `W17`, `S2`, `D13` | pass | pass | `agent-eval-trim-full` |
| `D11e` | pass | pass | Claude `agent-eval-round-fixes-*`, Codex `agent-eval-trim-full` |
| `H3b` | pass | pass | `agent-eval-round-fixes-*` |

- `usage_limit`·`not_run`: 0
- 마커 대조 조건(orch D2)은 이미 충족했다(`dsref-h9-control-pre`). 다시 돌리지 않는다.
- 기준에 못 미치면 `/agent-eval` 절차대로 층을 분류해 사용자에게 묻는다. `H9`·`W25`는 이제 라운드가 기록됐으므로 과제·시드·의도를 바꾸려면 새 ID가 필요하다(ARCHITECTURE §14).

## 마무리

1. `docs/usability-eval/rounds-2026-12.md`: 채우기 라운드를 반영한다. 결과 표의 `dsref-final-20261204` 행(지금은 Incomplete)과 'DS component markers (2026-12-04)' 설명의 'Final round, incomplete' 항목을 `/agent-eval` 기록 절차대로 갱신한다. fail·partial은 분류하고, 새 문제는 `docs/USABILITY-EVAL.md`에 행을 더한다.
2. **이 디렉터리(`docs/features/ds-component-references/`)를 삭제한다.** tasks 4의 마지막 항목이다. PRODUCT·ARCHITECTURE 승격은 `c0c92af17`·`455e7bbdc`로 끝났고, `docs/USABILITY-EVAL.md`에는 시나리오 목록이 없어 추가할 것이 없다. 확인: `test ! -d docs/features/ds-component-references`.
3. 코드를 바꿨거나 `origin/develop`을 병합했으면 `node .agents/skills/verify/scripts/verify.mjs --eval`을 다시 돌린다(설치된 Doan 종료, 부하가 크면 lead에게 순서를 먼저 묻는다). 문서만 바꿨으면 참조 확인으로 충분하다.
4. 커밋하고 push한 뒤 PR 본문의 미검증 항목을 갱신하고, lead에게 병합해도 된다고 알린다. 병합은 lead가 한다.

## 지금까지의 검증

- `verify.mjs --eval` at `455e7bbdc`: 13개 단계 PASS(self-test PASS, 실제 상태 변화 없음, 설치된 Doan 종료 상태).
- self-test가 그 전에 세 번 실패한 것은 설치된 Doan이 켜져 있어서였다(자기 `agent-auth` 파일을 다시 썼다).
- 알려진 한계(고치지 않음)는 orch C3와 PR 본문에 있다. 리뷰 보고서는 `.scratch/orch/review.md`다.
- PR을 연 시점에 `origin/develop`은 `66319f55f`까지 앞서 있었고 병합 충돌은 없었다. 그 변경은 아직 병합하지 않았다.
