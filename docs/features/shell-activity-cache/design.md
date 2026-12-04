# 설계

## 전제

PR #510(`perf: reduce conversation history and renderer update costs`)이 develop에 들어온 뒤 구현한다. 그 PR이 `ConversationStore.historyVersion(id)`를 추가한다. 이 메서드는 안전한 열기 경로(`openRegular`)로 기록이 크기 제한 안의 정규 파일인지 확인하고, `dev:ino:size:mtimeNs:ctimeNs`를 돌려준다. 없거나 안전하지 않거나 너무 큰 파일이면 throw한다. 이 기능은 같은 키를 쓴다.

## 영향받는 구성 요소

- 앱 main: `app/src/main/shellActivity.ts`(`readShellActivity`), `app/src/main/index.ts`(`shell:activity` 핸들러가 캐시를 넘긴다).
- CLI, 스킬, 형식: 바뀌지 않는다. `shell:activity` IPC의 요청·응답, `sessions.v1`, 대화 기록 JSONL은 그대로다.

## 동작

대화마다 `{ version, at?: number }`를 메모리에 둔다. `at`은 그 기록의 `activity` 이벤트 중 가장 늦은 시각이다.

1. 요청마다 지금처럼 `store.list()`로 인덱스를 읽고, 요청한 root의 대화만 본다.
2. 대화마다 `store.historyVersion(id)`를 부른다.
   - throw하면 그 root를 `incomplete`로 하고 캐시에서 그 대화를 지운다.
   - 캐시의 `version`과 같으면 캐시의 `at`을 쓴다. 기록은 읽지 않는다.
   - 다르면 지금처럼 `store.readRequired(id)`로 전체를 읽고 검증한다. 성공하면 새 `version`과 `at`을 저장하고, 실패하면 `incomplete`로 하고 캐시에서 지운다.
3. 인덱스에 없는 대화 id는 캐시에서 지운다.
4. `readSessionTail`(shell check 연결)은 바꾸지 않는다.

버전을 읽은 뒤 기록을 읽기 전에 파일이 바뀌면, 캐시에는 옛 버전과 새 내용의 `at`이 함께 저장될 수 있다. 다음 요청에서 버전이 달라 다시 읽으므로 한 번 늦게 반영될 뿐이다. #510의 요약 캐시도 같은 순서다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- `latestActivity(events)`: `activity` 이벤트 중 가장 늦은 유효 시각. 지금 `record`의 시각 검증(유한, 0 이상, 8.64e15 이하)을 그대로 쓴다.
- `cachedActivity(cache, id, version, read)`: 버전이 같으면 캐시를, 다르면 `read()` 결과를 쓰고 캐시를 갱신한다. `read`가 throw하면 캐시에서 지우고 throw를 전한다. 기록 읽기를 함수로 받아서 읽은 횟수를 테스트에서 셀 수 있다.
- `pruneActivityCache(cache, ids)`: 인덱스에 없는 id를 지운다.

## 형식 변경

없다.

## 규칙 영향

ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.

## 결정 영향

ARCHITECTURE §7 'Shell activity'에 "no polling or store"와 "under the same validation and safe reads"가 있다.

- **검증과 안전한 읽기**: 그대로다. 바뀐 기록은 지금과 같이 `readRequired`로 전체를 검증하고, 버전 확인도 `openRegular`를 거친다. 기록을 끝에서부터 일부만 읽는 방식(검증 범위를 줄이는 쪽)은 쓰지 않는다.
- **"no store"**: 디스크에 남는 저장소가 없다는 뜻으로 읽고, 앱 실행 동안의 메모리 캐시는 허용한다(사용자 확인). 승격할 때 §7 문장을 "메모리 캐시는 기록 버전이 같을 때만 재사용한다"로 고친다.
- BACKLOG의 해당 항목은 결정이 필요한 세 방법 중 "stat-keyed cache"를 고른 것이다. 구현이 끝나면 그 항목을 지운다. 첫 요청의 비용은 남으니, 그 부분만 BACKLOG에 남길지 승격 때 정한다.

## 과거 함정 (docs/postmortem/)

- `2026-12-04 — Conversation history growth stalled list updates and streamed output` (#510): 캐시는 디스크 버전, 메타데이터, 실행 상태가 같을 때만 재사용하고, 바뀌거나 실패한 쓰기 뒤에는 무효화한다. 무결성과 복구 경계에서는 전체 검증을 유지한다. 작은 픽스처만으로는 쌓인 기록의 비용이 드러나지 않았다. 이 기능도 같은 경계 사례(크기는 같고 mtime을 되돌린 수정, 파일 교체, 손상, 복구)를 테스트한다.
- `shellActivity`, `readShellActivity`에 대한 다른 항목은 없다(`grep -rn -i shellActivity docs/postmortem/`).

## PoC 의존

없다. 버전 키와 그 한계(같은 stamp를 만드는 악의적 수정)는 #510이 정한 것을 따른다.
