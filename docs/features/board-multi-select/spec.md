# 보드 다중 선택 — spec

## 사용자

- **사람**: 캔버스 페이지 보드에서 ⇧-클릭으로 frame·element·note를 여러 개 고른다. 고른 것들을 한 번에 에이전트에게 가리키고(Add to message, 선택 드래그), inspector에서 값을 비교한다.
- **에이전트**: `doan active`가 마지막 선택 하나 대신 선택 목록도 돌려준다. 사람이 "이것들"이라고 하면 목록 전체를 대상으로 삼는다. app control의 `doan_get_view`도 목록을 보여 준다.

## 문제

- 보드 선택은 하나뿐이다(PRODUCT §5 item 4 'Selection': "One in-memory selection exists app-wide"). 여러 요소를 가리키려면 Picker로 하나씩 chip을 넣거나 하나씩 선택해 Add to message를 반복해야 한다.
- inspector는 여러 요소의 값을 함께 보여 주지 않는다(PRODUCT §5 item 4 'Inspector' 'Not offered: the values of several elements at once').
- `doan active`는 선택 하나만 돌려준다(`schema/app-socket.v1.schema.json` `selection`).

## 결정 (사용자 확정)

1. 목적: 에이전트에게 여러 개를 가리키는 것. inspector 비교가 함께 들어간다.
2. 제스처: Select 도구에서 ⇧-클릭으로 추가하고, 고른 것을 다시 ⇧-클릭하면 뺀다. 드래그 범위 선택(marquee)은 넣지 않는다. Figma의 ⇧-클릭 정책을 참고한다(design.md '근거').
3. ⇧-클릭이 고르는 대상은 그 지점의 일반 클릭 규칙(frame부터 한 단계씩)을 따른다. ⇧⌘-클릭은 ⌘-클릭처럼 frame 단계를 건너뛴다. frame이 달라도, frame·element·note를 섞어서 고를 수 있다.
4. 새로 더한 대상의 조상이나 자손이 이미 선택에 있으면 그것을 빼고 새 대상으로 대체한다.
5. 상한은 32개다(한 메시지가 가리키는 곳의 상한과 같다). 33번째 ⇧-클릭은 선택을 바꾸지 않고 토스트로 알린다.
6. 표시: 고른 것마다 선택 outline을 그린다. size bubble은 모든 선택을 감싸는 묶음 박스 아래에 하나만 둔다. 내용은 'N selected'와 묶음 박스의 W×H, Add to message(전부 chip), Show inspector다. Play는 뺀다.
7. Measuring: 묶음 박스를 선택 하나처럼 보고 지금 규칙대로 잰다. 묶음 박스 안에 있는 hover 대상은 재지 않는다.
8. inspector: 헤드는 'N selected'다. element menu 트리거는 없다. 행은 하나라도 값을 지정한 행을 모두(합집합) 보인다. 모두 같으면 그 값이나 token을, 다르거나 일부가 지정하지 않았으면 'Mixed'를 보인다. Mixed 행의 tooltip은 값마다 개수를 적고, 복사는 하지 않는다.
9. Esc: 여러 개일 때 한 번에 선택을 모두 지운다. 하나일 때는 지금 규칙을 따른다.
10. 선택 드래그: 고른 것 중 하나를 끌면 모두 chip으로 끌려 들어간다. board menu에서 Add to message와 Zoom to selection은 모두를 대상으로 한다. Play prototype·Export as WebP…·Export prototype…은 사유를 보여 주며 비활성한다.
11. `doan active`: 지금 필드(마지막으로 더한 선택)를 그대로 두고 선택 목록을 더한다. `doan_get_view`도 목록을 보여 준다. `doan_change_selection`은 지금처럼 하나만 고른다.
12. 내보낸 viewer는 이번 범위가 아니다. 지금처럼 하나만 고른다.

## 완료 조건

- Select 도구에서 frame A를 클릭한 뒤 다른 top-level frame B를 ⇧-클릭하면 A와 B가 모두 선택되고 outline이 두 개 그려진다. size bubble은 두 frame을 감싸는 박스 아래 하나만 보이고 "2 selected"와 그 박스의 W×H를 보여 준다.
- 선택된 B를 다시 ⇧-클릭하면 A만 남고 bubble은 단일 선택의 형태(Play·W×H·Add to message·Show inspector)로 돌아간다.
- frame A가 선택된 채 A 안의 버튼을 ⇧⌘-클릭하면 A가 빠지고 버튼이 들어간다.
- 32개가 선택된 상태에서 ⇧-클릭하면 선택이 바뀌지 않고 토스트가 뜬다.
- 여러 개가 선택된 상태에서 bubble이나 board menu의 Add to message를 누르면 고른 순서대로 chip이 모두 들어간다. composer에 남은 자리보다 많으면 Add to message는 사유와 함께 비활성된다.
- 여러 개 중 하나를 4px 넘게 끌어 대화 패널 composer에 놓으면 chip이 모두 들어가고 ⌘Z 한 번으로 되돌린다.
- inspector는 "N selected"를 보이고, 값이 같은 행은 값을, 다른 행은 "Mixed"를 보인다. Mixed 행은 복사되지 않는다.
- Option을 누르면 묶음 박스부터 hover 대상까지의 거리가 그려진다.
- Esc 한 번에 여러 개 선택이 모두 지워진다.
- `doan active --json`이 선택 목록을 돌려주고, 기존 필드는 마지막으로 더한 선택과 같다. 예전 skill 문구를 따르는 에이전트도 그대로 동작한다.
- reload 뒤 찾지 못한 대상만 선택에서 빠지고, 남은 대상은 유지된다.
- 하나만 고르는 동작(클릭·⌘-클릭·Esc·bubble·inspector·Measuring)은 지금과 같다.

## 비목표

- 드래그 범위 선택(marquee), ⌘A로 모두 선택, 키보드로 다중 선택하기
- 내보낸 viewer의 다중 선택
- app control에서 다중 선택을 바꾸는 것(`doan_change_selection`의 더하기·빼기)
- 여러 개를 한 번에 WebP나 prototype으로 내보내기, 여러 개 Play
- inspector에서 여러 값을 고치는 것(inspector는 계속 읽기 전용이다)
- Picker의 다중 pick(Picker에서 ⇧-클릭은 지금처럼 point chip이다)
