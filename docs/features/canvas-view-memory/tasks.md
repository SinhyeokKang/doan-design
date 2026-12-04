# 작업 순서와 검증

1. **순수 함수 테스트 커밋.** `app/src/renderer/viewMemory.test.ts`에 `initialView`, `shouldRecord`, `showsAnyFrame`, `prunedViewMemory`, `movedViewMemory`, `forgetPath`의 테스트를 쓴다.
   - 다룰 것: keepView·프레임 지정·요소 지정·기억 있음·없음의 우선순위, 영역 왼쪽 가장자리 차이 보정, `noWidth`·`failed`·`loading`·첫 맞춤 임시값의 기록 거부, 프레임이 걸치는 view와 하나도 걸치지 않는 view, 등록 해제 root와 목록에서 사라진 경로의 정리, 읽는 중·문제 root의 보존, 이동 시 새 경로의 낡은 기억 덮어쓰기.
   - 검증 — `npm --prefix app test`에서 `viewMemory.test.ts`의 새 테스트만 실패한다.
2. **순수 함수 구현 커밋.**
   - 검증 — `npm --prefix app test` 통과.
3. **`CanvasController` 연결 커밋.** `workspaceMemory`를 root별 경로→view 맵과 root별 마지막 경로로 바꾸고, 기록을 `openCanvasNow` 맨 앞 한 곳(`showOverview`도 같은 helper)으로 모은다. `enterWorkspace`의 사후 덮어쓰기를 지우고 `initialView` 결과를 넘긴다. 첫 layout의 빈 화면 확인, `applyEntries` 정리, `idChanged` 삭제, `moved` 키 이동을 연결한다. `memory()`·`remember()`는 `lastByRoot` 형식을 그대로 유지하고, `remember()`는 빈 키만 채운다.
   - `CanvasController.test.ts`에 더할 것: 같은 worktree의 A → B → A 복원, Back/Forward 복원, Overview를 거친 복원, Overview 아래 첫 맞춤 전에 떠난 캔버스가 너비 맞춤으로 다시 열림, `noWidth` 캔버스를 떠나도 다른 캔버스의 view가 기록되지 않음, 다른 worktree의 같은 경로 분리, 프레임 지정 우선, 프레임이 사라진 뒤 너비 맞춤, 사이드바를 접은 뒤 보드 화면 위치 유지, 열린 캔버스 이동 후 복원, `idChanged` 후 너비 맞춤, 등록 해제·목록에서 사라진 캔버스 정리, 지연된 `remember()`가 사람이 만든 기억을 덮지 않음, 확대·이동·휠·edge pan 중 기억 쓰기 0회.
   - 검증 — `npm --prefix app test`와 `npm --prefix app run typecheck` 통과.
4. **격리 앱 확인 (커밋 없음).** `/runtime-test`로 다음을 확인한다. 기대 결과는 "떠날 때와 같은 확대 비율, 보드가 화면의 같은 자리"이고, 지정 진입은 "그 프레임이 화면에 들어옴"이다.
   - 사이드바·Quick Open·Back/Forward·Overview 카드·칩으로 A → B → A
   - 다른 worktree의 같은 캔버스
   - 프레임 없는 `doan open`(기억), `doan open --frame`(지정)
   - 사이드바를 접고 돌아오기
   - 떠난 사이 에이전트가 프레임을 지운 캔버스(너비 맞춤)
   - 검증 — `/runtime-test`가 위 항목을 통과하고, `app/runtime/real-state.ts`의 실제 상태 보호 검사(실행 전후 userData·HOME 상태 비교)가 통과한다.
5. **문서 승격 커밋.** PRODUCT §5 item 2 'Canvas view'에 실행 중 캔버스별 위치 기억을, item 1의 Back/Forward 문장(`scroll and history do not persist` 부근)에 실행 중에만 기억한다는 점을 반영한다. PRODUCT의 "Overview에서 연 캔버스는 첫 Fit"(§5 item 3 부근)과 ARCHITECTURE §3 'First Fit'을 "기억이 없을 때"로 고친다. ARCHITECTURE §3 'Canvas view'에 기억 구조·기록 지점·기록 조건·정리·빈 화면 확인을 영문으로 적고, 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs` 통과, `test ! -d docs/features/canvas-view-memory`.
