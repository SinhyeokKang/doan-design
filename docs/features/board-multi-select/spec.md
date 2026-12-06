# 보드 다중 선택 — spec

## 사용자

- **사람**: 캔버스 페이지 보드에서 ⇧-클릭으로 frame·element·note를 여러 개 고른다. 고른 것들을 한 번에 에이전트에게 가리키고(Add to message, 선택 드래그), inspector에서 값을 비교한다.
- **에이전트**: `doan active`가 마지막 선택(`selection`)과 함께 고른 순서대로 된 선택 목록(`selections`)을 돌려준다. 목록의 마지막 항목이 `selection`이다. 사람이 "이것들"이라고 하면 목록 전체를 대상으로 삼는다. app control의 `doan_get_view`도 목록을 보여 준다.

## 문제

- 보드 선택은 하나뿐이다(PRODUCT §5 item 4 'Inspector' 뒤의 문장: "One in-memory selection exists app-wide"). 여러 요소를 가리키려면 Picker로 하나씩 chip을 넣거나, 하나씩 선택해 Add to message를 반복해야 한다.
- inspector는 여러 요소의 값을 함께 보여 주지 않는다(PRODUCT §5 item 4 'Inspector' 'Not offered: the values of several elements at once').
- `doan active`는 선택 하나만 돌려준다(`schema/app-socket.v1.schema.json` `selection`).

## 결정 (사용자 확정)

### 고르기

1. 목적: 에이전트에게 여러 개를 가리키는 것. inspector 비교가 함께 들어간다.
2. 제스처: Select 도구에서 ⇧-클릭으로 추가하고, 고른 것을 다시 ⇧-클릭하면 뺀다. 드래그 범위 선택(marquee)은 넣지 않는다. Figma의 ⇧-클릭 정책을 참고한다(design.md '근거').
3. ⇧-클릭이 고르는 대상은 그 지점의 일반 클릭 규칙(frame부터 한 단계씩)을 따른다.
   - 단계의 기준은 클릭 지점을 품은 선택 노드다. 그런 노드가 없으면 마지막 선택이 기준이다. 예를 들어 A와 B를 고른 뒤 A 안을 ⇧-클릭하면 A에서 한 단계 들어간 대상을 고르고, 그 대상이 A를 대체한다(결정 4).
   - ⇧⌘-클릭은 ⌘-클릭처럼 frame 단계를 건너뛴다.
   - frame label을 ⇧-클릭하면 그 top-level frame을 넣거나 뺀다. label 우클릭은 지금처럼 그 frame 하나를 고르고 menu를 연다. label 드래그는 그 frame의 chip 하나만 끌고 선택을 바꾸지 않는다.
4. 서로 조상·자손이 아닌 것끼리만 함께 남는다. frame이 달라도 되고, frame·element·note를 섞어도 된다. 새로 더한 대상의 조상이나 자손이 이미 선택에 있으면 그것을 빼고 새 대상으로 대체한다. 대체는 따로 알리지 않는다(outline으로만 보인다).
5. 상한은 32개다(한 메시지가 가리키는 곳의 상한과 같다). 대체한 뒤 32개를 넘으면 ⇧-클릭은 선택을 바꾸지 않고 토스트로 알린다.
6. 여러 개를 고른 채 선택된 노드를 ⇧ 없이 클릭하면(4px 미만 release) 그 노드 하나로 줄인다. 단계는 들어가지 않는다. 선택 밖을 클릭하면 지금 규칙대로 그 지점을 하나 고른다.
7. 마지막 선택을 ⇧-클릭으로 빼면 직전에 더한 것이 마지막이 된다.
   - find bar의 ⌘Return(PRODUCT §5 item 4 'Find')은 ⇧ 없는 ⌘-클릭과 같다. 여러 개가 선택돼 있어도 선택을 그 하나로 바꾼다. find bar의 Esc는 지금처럼 막대만 닫고 선택을 건드리지 않는다.
8. ⇧를 누르거나 뗄 때 hover를 다시 계산한다. hover는 다음 ⇧-클릭이 넣거나 뺄 대상을 보여 준다.
9. ⇧-press는 canvas text drag나 선택 드래그를 시작하지 않는다(지금의 "no modifier" 규칙). ⇧-클릭도 primary press이므로 canvas text range를 지운다. Hand·Picker·Capture area에서는 ⇧가 지금 동작을 그대로 따른다(Picker의 ⇧-클릭은 point chip이다).

### 표시와 피드백

10. 고른 것마다 선택 outline을 그린다. size bubble은 모든 선택을 감싸는 묶음 박스 아래에 하나만 둔다. 내용은 'N selected', 묶음 박스의 W×H, Add to message, Show inspector이고 Play는 뺀다. 묶음 박스 자체를 선으로 그릴지는 초안에서 정한다. bubble의 위치 규칙(아래 가운데, 박스 바닥이 화면 밖이면 bubble도 화면 밖)은 지금과 같다.
11. 목록이 바뀌면 polite status가 'N selected'를 읽어 준다. bubble group의 접근성 이름에도 개수를 넣는다.
12. reload 뒤 일부를 잃은 경우와 모두 잃은 경우를 다른 토스트로 알린다. 문구는 초안에서 정한다.

### 동작

13. Add to message(bubble·board menu)와 선택 드래그는 고른 순서대로 chip을 넣는다.
    - chip이 될 수 없는 대상(frame 밖 note, id가 빈 frame 안의 요소)은 건너뛰고, 건너뛴 개수를 토스트로 알린다. 모두 될 수 없으면 지금처럼 사유와 함께 비활성한다.
    - composer에 이미 있는 곳은 한 번만 센다(PRODUCT §5 item 6). chip이 될 수 있는 대상이 남은 자리보다 많으면 사유와 함께 비활성한다.
    - 드래그는 선택된 노드 아무거나에서 시작하고, ghost는 'N items' 묶음 하나다. 놓은 결과는 ⌘Z 한 번으로 되돌린다.
14. board menu: 어느 선택 노드든 그 안을 우클릭하면 선택을 두고 전체 menu를 연다. 선택 밖을 우클릭하면 지금처럼 왼쪽 클릭과 같이 하나를 고르고 연다. Shift+F10은 묶음 박스를 기준으로 연다.
    - Add to message와 Zoom to selection은 모두를 대상으로 한다.
    - Export as WebP…는 여러 개를 내보낸다(결정 23).
    - Play prototype과 Export prototype…은 선택에 prototype으로 표시된 frame이 하나라도 있을 때만 보이고, 사유를 보여 주며 비활성한다.
    - menu의 접근성 이름은 초안에서 정한다.
15. Zoom to selection(⇧2, zoom 메뉴, board menu)은 묶음 박스를 안전 영역에 맞춘다. 400% 상한은 지금과 같다. toolbar Play와 ⇧Space는 Play 표의 'Anything else' 행을 따라 Play drawer를 연다.
16. Measuring: 묶음 박스를 선택 하나처럼 보고 지금 규칙대로 잰다. 선택된 노드와 그 자손에서는 Option이 hover를 숨기고 재지 않는다. 빨간 내부선은 묶음 박스에 하나만 긋는다.
17. Esc: open menu·text range 같은 앞선 단계를 먼저 닫는다. 그다음 Esc는 여러 개면 선택을 모두 지우고, 하나면 지금 규칙을 따른다. inspector나 bubble 버튼에서 Esc로 모두 지우면 focus는 board area로 간다.

### inspector

18. 헤드는 'N selected'이고 element menu 트리거는 없다.
    - 행은 하나라도 값을 지정한 행을 모두(합집합) 보인다. 모두 같으면 그 값이나 token을, 다르거나 일부가 지정하지 않았으면 'Mixed'를 보인다.
    - Mixed 행은 Tab 순서에 남지만 복사하지 않는다. tooltip은 사유와 값마다의 개수를 적고, '지정 안 함 ×N'도 넣는다. 값의 종류가 많으면 '+N more'로 접는다.
    - row tooltip은 단일·다중 모두 row 아래에 열되 row의 오른쪽 끝(값 쪽)에 맞춘다(align end). 지금은 row 아래 왼쪽부터 연다(`InspectorPanel.tsx:292` `side="bottom" align="start"`). 이 과업에서 함께 바꾼다.
19. 여러 개 선택 안에서 목록이 늘거나 줄면(reload로 일부를 잃은 경우 포함) 행과 scroll을 두고, 값이 오면 바꾼다. 하나에서 여러 개로, 또는 여러 개에서 하나로 바뀔 때만 새 선택으로 보고 행을 비운다.

### 에이전트

20. `doan active`: 지금 필드(마지막 선택)를 그대로 두고 선택 목록을 더한다. `selections` 항목에는 `html`·`text`가 없다. 둘은 마지막 선택인 `selection`에만 있다(design.md '형식 변경'). 예전 skill을 쓰는 에이전트는 마지막 하나만 본다. 이것은 한계다.
21. `doan_get_view`는 목록을 보여 준다. `doan_change_selection`은 지금처럼 하나만 고른다. 여러 개일 때 `parent`는 clear다(Esc와 같다). `doan_get_element_tree`는 마지막 선택의 frame을 읽는다.
22. 내보낸 viewer는 이번 범위가 아니다. 지금처럼 하나만 고르고, ⇧-클릭은 일반 클릭이다.

### 여러 개 WebP 내보내기

23. 여러 개를 고른 채 board menu의 Export as WebP…를 누르면 macOS 폴더 선택 sheet가 한 번 뜬다.
    - 고른 것마다 지금의 기본 이름(`<canvas file stem>-<frame id, else data-doan-id, else tag>.webp`)으로 파일을 하나씩 쓴다. 이름이 겹치면 `-2`, `-3`을 붙인다.
    - 단일 export의 규칙(2배, 투명, 처음 열 때의 canvas, `.doan/` 안 폴더 거절, 같은 이름은 통째로 교체)을 그대로 쓴다.
    - 차례로 하나씩 쓴다. 토스트는 진행('Exporting 2 of 5')을 보인 뒤 결과('Exported 4 of 5.'와 Show in Finder)를 보인다.
    - 일부가 실패해도 나머지는 쓰고, 실패한 대상의 이름과 사유를 결과에 적는다. 버튼은 더하지 않는다.
    - 메뉴 항목 이름과 문구는 초안에서 정한다. `doan export --webp`(CLI)는 바꾸지 않는다.

## 완료 조건

1. Select 도구에서 frame A를 클릭한 뒤 다른 top-level frame B를 ⇧-클릭하면 A와 B가 모두 선택되고 outline이 두 개 그려진다. size bubble은 두 frame을 감싸는 박스 아래 하나만 보이고 "2 selected"와 그 박스의 W×H를 보여 준다.
2. 선택된 B를 다시 ⇧-클릭하면 A만 남고, bubble은 단일 선택의 형태(Play·W×H·Add to message·Show inspector)로 돌아간다.
3. A와 B가 선택된 채 A 안을 ⇧-클릭하면 A가 빠지고, A에서 한 단계 들어간 대상이 들어간다. frame A가 선택된 채 A 안의 버튼을 ⇧⌘-클릭하면 A가 빠지고 버튼이 들어간다.
4. A의 label을 ⇧-클릭하면 A가 선택에서 빠진다.
5. A와 B가 선택된 채 A를 ⇧ 없이 클릭하면 A 하나만 남는다.
6. 32개가 선택된 상태에서 새 대상을 ⇧-클릭하면 선택이 바뀌지 않고 토스트가 뜬다.
7. 여러 개가 선택된 상태에서 bubble이나 board menu의 Add to message를 누르면 고른 순서대로 chip이 들어간다. note가 섞여 있으면 note를 건너뛰고, 건너뛴 개수를 토스트로 알린다. composer에 남은 자리보다 많으면 Add to message는 사유와 함께 비활성된다.
8. 여러 개 중 하나를 4px 넘게 끌어 대화 패널 composer에 놓으면 chip이 모두 들어가고, ⌘Z 한 번으로 되돌린다. ⇧를 누른 채 누르면 드래그가 시작되지 않는다.
9. inspector는 "N selected"를 보이고, 값이 같은 행은 값을, 다른 행은 "Mixed"를 보인다. Mixed 행은 복사되지 않는다. 여러 개 안에서 ⇧-클릭으로 하나를 더해도 행이 비지 않는다.
10. 멀리 떨어진 frame A와 B를 고른 채 그 사이의 frame C 위에서 Option을 누르면 묶음 박스부터 C까지의 거리가 그려진다. A 안의 요소 위에서는 그려지지 않는다.
11. ⇧2를 누르면 A와 B를 감싸는 박스가 보드에 맞춰진다. toolbar Play는 Play drawer를 연다.
12. Esc 한 번에 여러 개 선택이 모두 지워진다. text range가 있으면 첫 Esc는 range만 지운다.
13. 여러 개 선택에서 board menu의 Export as WebP…는 폴더를 고르게 하고, 고른 것마다 파일을 하나씩 쓴다. 하나가 실패해도 나머지는 쓰이고, 결과 토스트에 실패한 이름과 사유가 나온다. Play prototype·Export prototype…은 prototype frame이 섞였을 때만 사유와 함께 비활성으로 보인다.
14. `doan active --json`이 `selections`를 고른 순서대로 돌려주고, `selection`은 마지막 항목과 같으며 `html`·`text`를 가진다. 32개를 고른 상태에서도 응답이 64 KiB를 넘지 않는다.
15. app 대화 안의 에이전트(conversation token)도 같은 결과를 받는다. 새 CLI가 예전 app에 붙으면 단일 `selection`만 돌려준다.
16. reload 뒤 찾지 못한 대상만 선택에서 빠지고, 남은 대상은 유지되며 토스트가 뜬다.
17. 하나만 고르는 동작(클릭·⌘-클릭·Esc·bubble·inspector·Measuring·label)은 지금과 같다.
18. inspector row tooltip은 row 아래, 오른쪽 끝에 맞춰 열린다(단일 선택 포함).

## 비목표

- 드래그 범위 선택(marquee), ⌘A로 모두 선택, 키보드로 다중 선택하기
- 내보낸 viewer의 다중 선택
- app control에서 다중 선택을 바꾸는 것(`doan_change_selection`의 더하기·빼기)
- 여러 개를 prototype으로 내보내기, 여러 개 Play, `doan export --webp`의 여러 대상
- inspector에서 여러 값을 고치는 것(inspector는 계속 읽기 전용이다)
- Picker의 다중 pick(Picker에서 ⇧-클릭은 지금처럼 point chip이다)
