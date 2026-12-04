# 작업 순서와 검증

0. **선행 조건.** PR #510이 develop에 머지됐는지 확인하고, 브랜치를 그 뒤의 `origin/develop`에서 만든다.
   - 검증 — `git log origin/develop`에 #510의 머지 커밋이 있고 `ConversationStore.historyVersion`이 있다.
1. **회귀 테스트 커밋.** `app/src/main/shellActivity.test.ts`에 순수 함수(`latestActivity`, `cachedActivity`, `pruneActivityCache`)와 `readShellActivity`의 캐시 동작을 고정한다. 실제 `ConversationStore`로 두 번째 요청의 기록 읽기 횟수가 0인지, 바뀐 기록만 다시 읽는지 센다. 내용 교체, 크기는 같고 mtime을 되돌린 수정, 파일 교체(rename), 손상 뒤 `incomplete`, 복구 뒤 정상, 인덱스에서 지운 대화, 요청에 없는 root의 대화를 다룬다. 각 경우의 답이 캐시 없이 읽은 답과 같은지도 비교한다.
   - 검증 — `npm --prefix app test`에서 새 테스트만 실패한다.
2. **구현 커밋.** 순수 함수를 만들고 `readShellActivity`가 캐시를 받게 한다. `index.ts`가 앱 실행 동안 하나의 캐시를 만들어 `shell:activity` 핸들러에 넘긴다. IPC 요청·응답과 `senderAllowed` 목록은 그대로다.
   - 검증 — `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`. `index.test.ts`의 `shell:activity` 거절 사례가 그대로 통과한다.
3. **격리 앱 확인.** `/runtime-test`로 대화가 있는 프로젝트 세 개를 등록하고 프로젝트 행을 번갈아 누른다. 두 번째 전환부터 고르는 worktree가 첫 전환과 같고, 대화를 하나 진행한 뒤에는 그 프로젝트의 최근 활동이 반영되는지 본다.
   - 검증 — `/runtime-test`에서 실제 상태 보호 검사가 통과한다. 시간 측정은 하지 않는다.
4. **문서 승격 커밋.** ARCHITECTURE §7 'Shell activity'를 현재 규칙으로 고치고(메모리 캐시, 같은 버전일 때만 재사용, 바뀐 기록은 전체 검증), BACKLOG 'Known defects'의 `shell:activity` 항목을 지우거나 첫 요청 비용만 남긴다. 이 디렉터리를 지운다.
   - 검증 — `node .agents/skills/verify/scripts/verify.mjs`.
