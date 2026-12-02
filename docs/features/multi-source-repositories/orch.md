# 다중 소스 리포지토리 — 지휘 기록 (orch)

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 해시: `7907ae817`
- 통합 브랜치: `feat/multi-source-repositories` (리드가 `origin/develop`에서 만들었다)
- 모델 경계 교차: 사용자가 이번 세션에 Codex 워커를 Sol까지 허용했다(Astra 금지). 구현은 Claude, 독립 리뷰 일부를 Codex Sol로 섞는다.

## 결정 로그

- 지휘자 판단 — Task 4·5 직렬: 렌더러(`ProjectSettingsPage.tsx`, `sourcePresentation.ts`, `App.tsx`)가 `main/source`, `main/configBridge`, `main/view`, `preload` 타입을 직접 import한다. Task 4가 `ProjectSource`·`FolderEntry.sources`·`ConfigWrite`·`ConfigReply.guidance` 계약을 바꾸므로 Task 5는 Task 4 통합 뒤에 시작한다.
- 지휘자 판단 — design.md '영향 받는 컴포넌트'의 `ProjectSourceNotice` 1개/N개 공지 설명은 같은 문서 '결정(클론 후 소스 미연결)'과 tasks.md Task 5로 대체됐다. problem overlay 규칙을 따른다.
- 지휘자 판단 — `/agent-eval`은 W20·H5만, claude·codex로 돌린다(리드 지시).

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| A | Task 1–3 | `schema/`, `cli/`, `app/src/formats/validate.ts`(+테스트) | 없음 | Claude Opus `medium` — 락·스냅샷 재검증·롤백 경합과 경로 격리가 틀리면 데이터가 깨진다 | `go test ./...`, `go vet ./...`, `npm --prefix app test -- validate`, `npm --prefix app run typecheck` | 대기 |
| B | Task 4 | `app/src/main/**`, `app/src/preload/**` | A 통합 | Claude Opus `medium` — 서빙 보안 범위, 감시, 에이전트 fence | Task 4 테스트 명령, `typecheck` | 대기 |
| C | Task 5 (+ `/design-sync`) | `app/src/renderer/**`, `docs/design/` | B 통합 | Claude Opus `medium` — 다중 상태 UI, 포커스 규칙, 드래프트 대조 | Task 5 테스트 명령, `typecheck`, `lint` | 대기 |
| 리뷰 | 각 배치 diff `/code-review` | 보고만 | 해당 배치 완료 | A·B: Codex `gpt-6.2-sol` `high` (교차 패밀리 판단 리뷰, Astra 불허라 Sol 최고치), C: Claude Opus `medium` | 🔴 0 | 대기 |
| 통합 | Task 6 (`/runtime-test`, `/verify`), Task 7 (`/agent-eval` W20,H5), Task 8 (문서 승격·디렉터리 삭제) | 통합 브랜치 | A·B·C 통합 | Task 6·7은 워커, Task 8은 지휘자 문서 커밋 | 각 Task 검증 | 대기 |

## 파일 겹침과 순서

- A → B → C 직렬. A는 Go·스키마, B는 main/preload, C는 renderer로 파일은 겹치지 않지만 B·C는 타입 계약으로 이어진다.
- `cli/internal/cli/skill.md` 변경은 A가 소유한다. Task 7에서 사용성 수정이 나오면 그 수정은 별도 Task로 보낸다.

## 리뷰·통합 기록


- A 1차 리뷰(Codex `gpt-6.2-sol` `high`): 🔴 3 / 🟡 5 → 모두 수정(`ac1af3c18..be28f7f3f`), 12커밋 통합(`9d0305eea`), Go 게이트 통과.
- A 재리뷰: 기존 8건 중 수정 4·일부 4, 새 🔴 1 / 🟡 4 / 🟢 1. 지휘자 판단 — 🔴1·🟡3·🟡4·🟢1만 2차 수정(마지막 라운드). 🟡1·🟡2(같은 매핑의 X→Y→X 경합, 신규 init 준비 중 경합)는 드문 우연이라 승격 때 ARCHITECTURE에 한계로 기록한다.
- 배치 B 시작(`9d0305eea` 기준, `msr-b`).
- A 2차 수정 3커밋 통합(`1e28514d0`), Go 게이트 통과. A 워커·리뷰어 해제, `msr-a` 워크트리 제거(브랜치 `SinhyeokKang/msr-a` `220aa9f48` 유지).
- 배치 B 4커밋 통합(`e10163fbd`). 지휘자 판단 — B 리뷰와 배치 C를 병렬로 시작했다(B 수정은 main, C는 renderer라 파일이 겹치지 않는다).
- B 리뷰(Codex `gpt-6.2-sol` `high`): 🔴 1 / 🟡 5 / 🟢 2. 지휘자 판단 — 🔴1·🟡1·🟡5·🟢1·🟢2 수정. 🟡2(선택 후 체크아웃 재연결), 🟡3(누락된 두 소스의 공용 부모 이동), 🟡4(여러 심볼릭 링크를 거친 include)는 드문 우연이라 승격 때 한계로 기록한다.
- `origin/develop`(#475·#476) 병합, Go·typecheck 통과. B 수정 3커밋 통합(`3672df1e9`). B 워커·리뷰어 해제, `msr-b` 제거(브랜치 `SinhyeokKang/msr-b` `355a44662` 유지).
- 배치 C 6커밋 통합(`81004f833`), 통합 HEAD typecheck·app 테스트 19,932건 통과. 지휘자 판단 — C 리뷰는 계획의 Opus 대신 Codex `gpt-6.2-sol` `high`로 했다(C 워커가 이미 Opus 서브에이전트 리뷰를 했으므로 교차 패밀리로).
- C 리뷰: 🔴 2 / 🟡 4 / 🟢 2. 지휘자 판단 — 🟡2(심볼릭 링크 선택의 확인창 표시 경로 차이)만 한계로 남기고 나머지는 수정. 드래프트는 결정대로 갱신(`ProblemOverlay.tsx` implements, sm 버튼, `owner/repo`, Cursor 문장 삭제). 리뷰의 'Home 선택기 표시' 결정 항목은 새 표시를 추가하지 않으므로 결정이 필요 없다(보내기 차단 유지).
- Task 7 `/agent-eval` W20·H5를 C 수정과 병렬로 시작했다(Claude Sonnet `medium`, `msr-eval`). CLI·skill.md는 A에서 확정돼 C 수정과 무관하다.
- Task 7 1회차(`261202-multi-source`): W20·H5 × claude·codex 4/4 통과, runner exit 1(실제 `sessions.jsonl` 변경: 실행 중인 Doan.app과 C 워커의 `doan check`). skill.md의 v2 `../source/` 예시 삭제는 영향 없음(W20 두 에이전트 모두 `../source/styles/tokens.css`를 올바르게 씀). 사용자 결정 — C 수정이 끝나고 다른 `doan check`가 없을 때 지휘자가 Doan.app을 종료하고 재실행한다.
- C 수정 5커밋 통합. 통합 HEAD verify: 1차 app-test `acpRunner.test.ts` "cleans the profile … hang" 2건 실패(단독 3회 통과), 부하 없는 2차 PASS. 지휘자 판단 — 부하성 간헐 실패로 기록한다(B의 `acpRunner.ts` 변경은 인자 한 줄).
- 사용자 지시로 지휘자가 Doan.app을 종료했고 Task 7을 `261202-multi-source-2`로 재실행한다.
- Task 7 2회차(`-2`): 4/4 통과, exit 1(`~/.gemini/antigravity-cli`, keychain provider-items). 사용자 결정으로 Antigravity.app 종료 후 3회차(`-3`): Codex 사용 한도(23:57 재설정)로 codex 실행과 Codex 판정이 실패해 측정 불가, `antigravity-cli`는 앱이 없는데도 21:31에 다시 바뀌었다(실제 HOME에서 `session/list`를 부르는 ACP 서버가 주기적으로 뜬다; 호출자 추적 중). 한도 재설정 뒤 재실행한다.
- Task 6 실앱 검증을 C 워커에 맡겼다(통합 브랜치를 병합한 뒤 진행).
- Task 6 실앱 검증(C 워커, 통합 병합 HEAD `29500f818`): 22/22 통과, 결함 없음, real-state 가드 매 실행 통과, verify PASS. 미검증: 프로토타입 창 대화 패널 실앱(단위 테스트와 main start 거절만), 다크 모드·좁은 창·네이티브 폴더 시트·실제 clone.
- Task 8 문서 승격을 C 워커에 맡겼다(디렉터리 삭제는 Task 7 기록 뒤 지휘자).
