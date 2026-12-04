# 작업 순서와 검증

1. **순수 함수 테스트 커밋.** `initialView`, `prunedViewMemory`, `movedViewMemory`의 테스트를 먼저 쓴다. keepView·프레임 지정·요소 지정·기억 있음·없음의 우선순위, 등록 해제 루트와 사라진 경로의 정리, 읽는 중·문제 루트의 보존, 이동한 경로의 키 이동을 다룬다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다(모듈이 없어 import에서 실패하는 것도 red로 본다).
2. **순수 함수 구현 커밋.**
   - 검증 — `npm --prefix app test` 통과.
3. **`CanvasController` 연결 커밋.** `viewMemory`를 캔버스를 떠나는 자리에서 기록하고, `openCanvas`·`enterWorkspace`가 `initialView`로 초기 view를 고르게 한다. `applyEntries`의 정리와 `moved`의 키 이동, 시작 복원이 빈 키만 채우는 규칙을 연결한다. `CanvasController.test.ts`에 A → B → A 복원, 다른 worktree의 같은 경로 분리, 프레임 지정 우선, Overview를 거친 복원, 이동한 캔버스의 복원, pan·zoom 중 맵 쓰기 0회를 더한다.
   - 검증 — `npm --prefix app test`와 `npm --prefix app run typecheck` 통과.
4. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 A를 확대·이동 → B → A, Back/Forward, Quick Open, Overview 카드, 다른 worktree, `doan open`(프레임 없음·있음), 캔버스 이동 후 복원을 확인한다. 큰 캔버스에서 pan·zoom 중 프레임 시간이 변경 전과 같은지 비교한다.
   - 검증 — `/runtime-test`가 위 항목을 통과하고 `app/runtime/`의 실제 상태 보호 검사(전후 비교)가 통과한다.
5. **문서 승격 커밋.** PRODUCT §5 item 1 'Navigation persistence'(또는 item 2 Canvas view)에 실행 중 캔버스별 위치 기억을, ARCHITECTURE §3 'Canvas view'에 `viewMemory`와 기록 시점·정리 규칙을 영문으로 반영하고 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/canvas-view-memory`.
