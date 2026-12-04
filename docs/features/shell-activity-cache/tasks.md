# 작업 순서와 검증

0. **선행 조건(확인됨).** PR #510이 develop에 머지됐고(`db3363e30`), `ConversationStore.historyVersion`이 있다(`store.ts:465`). 브랜치는 그 뒤의 `origin/develop`에서 만든다.
1. **회귀 테스트 커밋.** `app/src/main/shellActivity.test.ts`에 고정한다. "캐시 없이 읽은 답과 같다"는 공유 helper 하나로 비교한다(같은 상태에서 새 캐시로 읽은 답). 기록 읽기 횟수는 실제 `ConversationStore`의 `readRequired`에 spy를 걸어 센다.
   - 순수 함수: `latestActivity`(활동 없음, 잘못된 시각, 여러 활동), `cachedActivity`(같은 버전, 다른 버전, 버전 throw, 읽기 throw, 활동 없음의 캐시), `pruneActivityCache`.
   - 첫 요청: 기록마다 한 번씩 읽는다.
   - 두 번째 요청: 기록이 바뀌지 않았으면 읽기 0회다.
   - 실행 중 append: 그 대화만 다시 읽고 `at`이 갱신된다.
   - 내용 교체, 크기는 같고 mtime을 되돌린 수정, rename으로 파일 교체: 그 대화만 다시 읽고 답이 같다.
   - 심볼릭 링크로 교체, 크기 초과: 그 root가 `incomplete`이고 캐시를 쓰지 않는다.
   - 손상 뒤 `incomplete`, 복구 뒤 다음 요청에서 정상.
   - 복구 journal이 남은 상태: 복구가 파일을 바꾸면 다시 읽고, 복구가 실패하면 `incomplete`다.
   - 인덱스에서 지운 대화: 캐시에서 빠진다.
   - Locate로 다른 root로 옮긴 대화: 새 root의 답에 들어간다.
   - 요청하지 않은 root의 대화: 읽지 않는다. 나중에 그 root를 요청하면 처음 읽는다.
   - 빈 roots, 대화가 없는 root.
   - `readSessionTail` 실패와 캐시가 찬 상태가 겹칠 때: 모든 root가 `incomplete`다.

   새 함수가 아직 없어서 테스트는 import나 typecheck 단계에서 실패한다. 그 실패를 red로 본다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
2. **구현 커밋.** 순수 함수를 만들고 `readShellActivity`가 캐시를 받게 한다. `index.ts`가 앱 실행 동안 하나의 캐시를 만들어 `shell:activity` 핸들러에 넘긴다. IPC 요청·응답과 `senderAllowed` 목록은 그대로다. `index.test.ts`에 같은 핸들러를 두 번 부르면 두 번째에 기록을 읽지 않는 사례를 넣는다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs`. `index.test.ts`의 `shell:activity` 거절 사례가 그대로 통과한다.
3. **격리 앱 확인.** `/runtime-test`로 대화가 있는 프로젝트 세 개를 등록하고, 각 프로젝트에 worktree가 둘 이상이게 한다. 프로젝트 행을 번갈아 누르고, 대화를 하나 진행한 뒤 다시 누른다.
   - 검증 — 두 번째 전환부터 고르는 worktree가 첫 전환과 같고, 대화를 진행한 뒤에는 그 worktree가 골라진다. 관찰 방법(화면의 선택 행, `ui-state`)은 command undecided, runtime-test에서 정한다. 시간은 재지 않는다. 실제 상태 보호 검사가 통과한다.
4. **문서 승격 커밋.** ARCHITECTURE §7 'Shell activity'의 "no polling or store" 문장을 현재 규칙으로 고친다(메모리 캐시, 같은 버전일 때만 재사용, 바뀐 기록은 전체 검증). BACKLOG 'Known defects'의 `shell:activity` 항목을 첫 요청의 비용으로 좁힌다. 이 디렉터리를 지운다.
   - 검증 — `grep -n "no polling or store" docs/ARCHITECTURE.md`가 고친 문장만 찾고, `node .agents/skills/verify/scripts/verify.mjs`가 통과하며, `test ! -d docs/features/shell-activity-cache`.
