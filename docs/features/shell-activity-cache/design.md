# 설계

## 전제

PR #510(`perf: reduce conversation history and renderer update costs`, develop `db3363e30`)이 `ConversationStore.historyVersion(id)`를 넣었다(`app/src/main/conversation/store.ts:465`). 이 메서드는 먼저 `recover()`를 거치고, 안전한 열기 경로(`openRegular`)로 기록이 크기 제한 안의 정규 파일인지 확인한 뒤 `dev:ino:size:mtimeNs:ctimeNs`를 돌려준다. 없거나 링크이거나 너무 큰 파일이면 throw한다. 이 기능은 같은 키를 쓴다.

## 영향받는 구성 요소

- 앱 main: `app/src/main/shellActivity.ts`(`readShellActivity`), `app/src/main/index.ts`(`shell:activity` 핸들러가 캐시를 넘긴다).
- CLI, 스킬, 형식: 바뀌지 않는다. `shell:activity` IPC의 요청·응답, `sessions.v1`, 대화 기록 JSONL은 그대로다.

## 동작

대화 id마다 `{ version: string; at: number | undefined }`를 메모리에 둔다. `at`은 그 기록의 `activity` 이벤트 중 가장 늦은 유효 시각이고, 활동이 없으면 `undefined`로 캐시한다.

1. 요청마다 지금처럼 `readSessionTail`(shell check 연결)을 먼저 읽는다. 실패하면 지금처럼 모든 root가 `incomplete`다. 캐시는 이 판단에 끼어들지 않는다.
2. `store.list()`로 인덱스를 읽는다. 실패하면 지금처럼 모든 root가 `incomplete`이고, 캐시는 건드리지 않는다.
3. 인덱스에 없는 대화 id는 캐시에서 지운다(`pruneActivityCache`). 요청하지 않은 root의 대화 항목은 남는다. 캐시 크기는 인덱스 크기로 한정되고, 항목은 문자열 하나와 숫자 하나뿐이라 따로 상한을 두지 않는다.
4. 요청한 root의 대화마다 `cachedActivity`를 부른다. root는 매 요청 인덱스의 `metadata.root`에서 읽으므로, Locate로 대화가 다른 root로 옮겨도 캐시의 `at`은 새 root에 들어간다.
   - 버전 읽기(`historyVersion`)가 throw하면 캐시에서 그 대화를 지우고 throw를 전한다.
   - 캐시의 `version`과 같으면 캐시의 `at`을 돌려준다. 기록은 읽지 않는다.
   - 다르면 `readRequired`로 전체를 읽고 검증해 `at`을 구하고 새 `version`과 함께 저장한다. 실패하면 캐시에서 지우고 throw를 전한다.
   - throw는 지금처럼 그 대화의 root를 `incomplete`로 만든다. `incomplete`는 대화마다 판단해 root로 모은다.
5. 버전을 기록보다 **먼저** 읽는다. 순서를 바꾸면 옛 내용의 `at`이 새 버전 아래 남아 다시 읽지 않게 된다. 이 순서에서는 버전을 읽은 뒤 기록을 읽기 전에 파일이 바뀌어도 옛 버전과 새 `at`이 함께 저장될 뿐이고, 다음 요청에서 버전이 달라 다시 읽는다.
6. `historyVersion`, `readRequired`, `appendTurns`는 모두 main에서 동기로 돈다. 그래서 한 요청 안에서 앱 자신의 append가 끼어들 수 없다. 남는 경우는 앱 밖의 쓰기이고, 위 5번의 순서로 다음 요청에 반영된다. `recover()`가 파일을 다시 쓰면 버전이 바뀌어 다시 읽는다.

캐시는 `index.ts`가 앱 실행 동안 하나 만들어 핸들러 closure에 두고, `readShellActivity(userData, store, roots, cache)`로 넘긴다. `ConversationStore`에 두지 않는다. 저장 계층에 화면용 상태를 넣지 않기 위해서다.

**#510의 요약 캐시를 재사용하지 않는 이유**: 요약의 `lastActivityAt`은 종류와 상관없이 마지막 이벤트의 시각이다(`summary.ts`). `shell:activity`는 `activity` 이벤트의 시각만 쓰므로 그 값으로 답할 수 없다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- `latestActivity(events): number | undefined`: `activity` 이벤트 중 가장 늦은 유효 시각. 지금 `record`의 시각 검증(유한, 0 이상, 8.64e15 이하)을 그대로 쓴다.
- `cachedActivity(cache, id, version: () => string, read: () => readonly ConversationEvent[]): number | undefined`: 위 4번. `version()`을 먼저 부르고, 같으면 캐시를, 다르면 `latestActivity(read())`를 저장해 돌려준다. 어느 쪽이 throw해도 캐시에서 지우고 throw를 전한다. 두 함수를 받으므로 테스트가 읽은 횟수를 센다.
- `pruneActivityCache(cache, ids)`: 인덱스에 없는 id를 지운다.

## 형식 변경

없다.

## 규칙 영향

ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.

## 결정 영향

ARCHITECTURE §7 'Shell activity'에 "no polling or store"와 "under the same validation and safe reads"가 있다.

- **검증과 안전한 읽기**: 그대로다. 바뀐 기록은 지금처럼 `readRequired`로 전체를 검증하고, 버전 확인도 `openRegular`를 거친다. 기록을 끝에서부터 일부만 읽는 방식(검증 범위를 줄이는 쪽)은 쓰지 않는다. 캐시가 맞는 동안에는 다시 검증하지 않으므로, 같은 stamp를 만드는 악의적 수정은 놓친다. #510이 받아들인 한계와 같다.
- **"no store"**: 디스크에 남는 저장소가 없다는 뜻으로 읽고, 앱 실행 동안의 메모리 캐시는 허용한다(사용자 확인). 승격할 때 §7 문장을 "메모리 캐시는 기록 버전이 같을 때만 재사용한다"로 고친다.
- BACKLOG의 해당 항목은 결정이 필요한 세 방법 중 "stat-keyed cache"를 고른 것이다. 첫 요청 비용은 범위 밖이므로(사용자 확인), 승격할 때 그 항목을 첫 요청의 비용으로 좁혀 남긴다.

## 과거 함정 (docs/postmortem/)

- `2026-12-04 — Conversation history growth stalled list updates and streamed output` (#510): 캐시는 디스크 버전, 메타데이터, 실행 상태가 같을 때만 재사용하고, 바뀌거나 실패한 쓰기 뒤에는 무효화한다. 무결성과 복구 경계에서는 전체 검증을 유지한다. 작은 픽스처만으로는 쌓인 기록의 비용이 드러나지 않았다. 이 기능도 같은 경계 사례(크기는 같고 mtime을 되돌린 수정, 파일 교체, 손상, 복구)를 테스트한다.
- `shellActivity`, `readShellActivity`에 대한 다른 항목은 없다(`grep -rn -i shellActivity docs/postmortem/`).

## PoC 의존

없다. 버전 키와 그 한계는 #510이 정한 것을 따른다.
