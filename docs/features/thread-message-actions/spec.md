# 스레드 메시지 액션 바 — Spec

## 사용자
- **사람**: Project Overview, 캔버스 대화 패널, 프로토타입 창 대화 패널에서 에이전트와 대화하는 사용자. (세 화면 모두 `ConversationThread`를 공유한다.)

## 문제
- 현재 대화 스레드에는 코드 블록(`Copy code`)에만 복사 버튼이 있다. 에이전트 응답이나 보낸 메시지 전체를 복사하려면 직접 드래그 선택해 `⌘C`를 눌러야 하므로, 긴 응답이나 칩·리스트가 섞인 메시지에서 번거롭다.
- 이전 에이전트 응답을 근거로 후속 지시를 보낼 때도 내용을 직접 복사·붙여넣기하고 인용 표식을 수동으로 작성해야 한다.

## 기존 결정 변경
- `docs/PRODUCT.md` §5 'Text edit menu (app-wide)'는 대화 버블과 에이전트 메시지에 대해 `"There are no extra Copy buttons for them."`이라고 규정하고 있다. 이 피처는 스레드 메시지 하단 호버 액션 바(Copy, Quote)를 예외로 허용하는 결정 변경을 포함하며(사용자 승인 완료), 완료 시 `docs/PRODUCT.md`에 해당 예외를 반영한다.

## 완료 조건 (Done when)
1. **노출 대상과 시점**
   - 완료된 각 `agent` 응답 블록(스트리밍·reveal 진행 중 제외, 공백뿐인 응답 제외; 중단·실패로 끝난 부분 응답은 텍스트가 있으면 포함)과 전송 완료된 `user` 버블(`sending` 제외, 본문 `parts`가 비어 있는 첨부 단독·프리셋 단독 버블 제외)에 마우스를 올리거나 키보드 포커스가 내부로 들어가면 하단에 액션 바가 나타난다.
   - 액션 바는 하단 오버레이(`position: absolute`)로 띄워 평소 메시지 간격(20 px)을 바꾸지 않으며, 호버·포커스 전환이나 스트리밍·`sending` 완료 시 아래 스레드 행이 밀리지 않는다(레이아웃 시프트 없음). `.chip-missing`이나 `.copy-failed`가 함께 표시될 때는 겹치지 않게 아래 흐름으로 배치한다.
2. **제공 액션**
   - `agent` 응답 블록 하단: **Copy** (`Copy` 아이콘, `aria-label="Copy message"`, 툴팁 `Copy`), **Quote** (`Quote` 아이콘, `aria-label="Quote in message"`, 툴팁 `Quote in message`).
   - `user` 버블 하단: **Copy** (`Copy` 아이콘, `aria-label="Copy message"`, 툴팁 `Copy`).
3. **Copy 동작**
   - 포인터 클릭 시 컴포저의 포커스·텍스트 선택·IME 조합을 빼앗지 않는다(`onMouseDown` `preventDefault`). 키보드 활성화는 버튼을 포커스한 상태에서 동작한다.
   - 성공하면 클립보드에 텍스트를 쓰고, 누른 버튼의 아이콘을 `1.5초` 동안 `Check`로 바꾼 뒤 되돌리며(이 `1.5초` 동안은 포인터가 메시지 밖으로 나가도 액션 바를 유지한다), 공유 토스트(`Copied`)를 띄운다. 기존 코드 블록 복사는 `Copied code`를 유지한다.
   - 실패하면 토스트를 띄우지 않고 해당 메시지 아래에 인라인 오류(`Couldn’t copy the message. Select it and copy it yourself.`, `role="alert"`)를 표시하며, 이후 스레드의 다른 복사가 성공하면 지운다. 같은 메시지에서 복사가 연속 실패해도 스크린 리더가 다시 읽도록 갱신한다. `user` 버블의 실패 오류는 버블과 맞춰 우측 정렬하고 `.bubble` → `.msg-files` → `.chip-missing` → `.copy-failed` 순서로 배치한다.
4. **복사 내용 규칙**
   - `agent` 응답: 마크다운 원문(`item.text`)을 기준으로 하되, 내부 `doan:` 칩 링크만 현재 화면에 보이는 칩 이름으로 치환한다(코드 펜스·인라인 코드 안의 문자열은 유지).
   - `user` 버블: 본문(`parts`)만 직렬화한다(프리셋 제목 배지 제외). 프레임·캔버스 칩은 현재 보이는 이름으로 치환하고, 리스트 마커·들여쓰기·빈 줄을 기존 선택 복사 규칙과 동일하게 유지한다.
5. **Quote 동작**
   - `agent` 응답의 복사 기준 텍스트를 마크다운 인용문(`> ` 접두, 빈 줄은 `>`, 끝에 빈 줄 `\n\n`) 형태로 현재 대화의 컴포저 draft 끝에 이어 붙이고 컴포저 입력창 끝으로 포커스를 옮긴다(별도 토스트 없음). 기존 draft가 있으면 빈 줄 뒤에 이어 붙이고, 기존 칩·첨부·프리셋은 유지한다.
   - 컴포저 입력이 잠긴 상태(`CanvasConversationPanel`·프로토타입 창의 `locked` / `props.blocked`)에서만 Quote 버튼을 `aria-disabled="true"`와 `data-disabled=""`로 비활성화하고 클릭해도 동작하지 않으며, 호스트의 기존 `unavailable` 사유 문구를 툴팁과 `sr-only` `aria-describedby` 노드로 알린다. 입력창 편집이 가능한 상태(Project Overview의 전송 불가 상태 포함)에서는 인용 초안 작성을 허용한다.
6. **적용 화면**
   - Project Overview, 캔버스 대화 패널, 프로토타입 창 대화 패널에서 동일하게 동작한다.

## 비목표 (Non-goals)
- 중간 턴 재생성, 세션 포크, 이전 턴 수정 후 재전송 (`docs/PRODUCT.md` §3 비포크 원칙 유지; 실패한 마지막 턴의 `Edit and resend`는 그대로 둔다).
- 좋아요/싫어요, 외부 링크 공유 (`docs/PRODUCT.md` §3 Out of scope 5 'Server' 없음) 및 음성 읽기(디자인·코딩 대화 범위 밖).
- `user`·`agent` 외 모든 비메시지 행(`activity`, `fast`, `permission`, `question`, `end`, `canvasCard`, `handoffCard`, `boundary`, `marker`, `task`, `report`, `noReply`)의 액션 바.
- 텍스트 일부 드래그 시 뜨는 플로팅 선택 인용 팝오버.
- 컴포저에 별도 인용 첨부 카드 UI나 새 저장 포맷 추가(기존 `DockedDraft` 텍스트 세그먼트에 마크다운 인용문으로 삽입).
