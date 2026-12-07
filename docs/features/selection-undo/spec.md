# 선택 undo/redo — spec

## 사용자

- **사람**: 메인 창 캔버스 페이지에서 프레임과 요소를 고르는 사람. 선택을 잘못했을 때 ⌘Z로 직전 선택으로 돌아가고 ⇧⌘Z로 다시 앞으로 간다.
- **에이전트**: 바뀌는 것이 없다. undo/redo로 바뀐 선택은 다른 선택 변경과 같이 `doan active`와 app control의 선택 보기에 나타난다.

## 문제

- 지금은 선택을 되돌릴 방법이 없다. Shift-click으로 여러 개를 고르다 잘못 누르면 Shift-click으로 하나씩 빼거나, Esc로 전부 지우고 처음부터 다시 골라야 한다(PRODUCT §5 item 4 'Selection': "There is no marquee, ⌘A or keyboard way to select several").
- ⌘Z는 Edit > Undo로 composer의 칩 필드 기록이나 Chromium의 기록만 되돌린다(ARCHITECTURE §7 App menu 'Undo/Redo'). 보드나 캔버스에 포커스가 있을 때 누른 ⌘Z는 아무 일도 하지 않는다.

## 기준: Figma

사용자 요청은 "Figma UX를 최대한 모방"이다. help.figma.com에서 공식 문서는 찾지 못했고, 근거는 Figma 포럼 글이다.

- 선택 변경이 ⌘Z 기록에 들어간다(사용자 보고). 선택을 기록에서 빼 달라는 요청이 2021년부터 열려 있고 2025–2026년 글에서도 바뀌지 않았다: https://forum.figma.com/t/user-preference-to-include-or-exclude-object-selection-in-undo/5333?page=2 , https://forum.figma.com/report-a-problem-6/when-will-figma-fix-the-undo-behaviour-39468
- Figma AI 에이전트의 동작은 별도 기록이고 ⌘Z는 사람이 직접 한 편집만 되돌린다(Figma Community Support 직원 답변, 2026-06-30): https://forum.figma.com/ask-the-community-7/does-figma-ai-agent-support-undo-55401
- undo 100단계 한도는 커뮤니티 답변의 수치다. 리뷰 때 이 글은 403이라 다시 확인하지 못했다: https://forum.figma.com/archive-21/how-to-increase-number-of-undo-steps-in-figma-11530

## 완료 조건

1. **기록 대상.** 메인 창 캔버스 페이지에서 사람이 선택을 바꿀 때마다 그 변경이 한 단계로 기록된다. 해당 동작은 다음과 같다.
   - Select에서의 클릭, ⌘-click, Shift-click 추가와 제거, ⇧⌘-click, 여러 개 중 하나로 좁히는 클릭, 빈 곳 클릭 해제
   - 캔버스 area·인스펙터·크기 버블에서 누른 Esc: step out과 여러 개 전체 해제
   - frame label 누르기와 Shift-click, frame label과 보드의 우클릭·Ctrl-click 선택(board menu)
   - frame drawer 행 선택, 인스펙터 element menu 선택, Find ⌘Return
   - 새 선택이 기록의 현재 단계와 같으면(이미 선택된 단일 노드를 다시 클릭한 경우 등) 단계를 만들지 않는다.
2. **기록하지 않는 변경.** 에이전트(app control)가 바꾼 선택, Hand 전환과 pick 시작이 지운 선택, reload가 잃은 노드는 기록하지 않는다. Capture area는 지금처럼 선택을 유지한다.
3. **⌘Z와 ⇧⌘Z.** 메인 창이 앞에 있고 캔버스 페이지에서 포커스가 텍스트 필드에 없으면, ⌘Z(Edit > Undo)는 한 단계 전 선택으로, ⇧⌘Z(Edit > Redo)는 한 단계 뒤 선택으로 바꾼다. 텍스트 필드는 composer와 입력 필드, 캔버스 안의 편집 가능한 필드를 말한다. 텍스트 필드 안에서는 그 필드의 입력을 되돌린다(캔버스 안 필드는 task 1 PoC로 지금 동작을 확인한다). prototype 창이 앞에 있을 때 ⌘Z는 메인 창의 선택을 바꾸지 않는다.
4. **첫 ⌘Z.** 기록하지 않는 변경으로 지금 선택이 기록의 현재 단계와 달라졌으면, 첫 ⌘Z는 기록의 현재 단계, 즉 사람이 마지막으로 만든 선택으로 돌아간다. 예: 사람이 A, B를 고른 뒤 에이전트가 C를 골랐으면 ⌘Z는 B로, 한 번 더 누르면 A로 간다.
5. **연타와 반복.** ⌘Z와 ⇧⌘Z는 누른 만큼 단계를 옮긴다. 앞 단계를 적용하는 중에 온 입력도 순서대로 하나씩 적용하고, 키 반복도 한 번마다 한 단계다.
6. **보이는 결과.** 되돌린 선택은 사람이 직접 고른 선택과 같이 보인다. 윤곽선, 크기 버블, 인스펙터, `doan active`가 바뀌고, 멈춰 있는 포인터의 hover도 다시 계산한다. 뷰는 움직이지 않고 캔버스 텍스트 범위는 그대로다. 화면 밖 선택은 ⇧2(Zoom to selection)로 찾는다.
7. **상태 알림.** undo와 redo는 결과를 항상 polite status로 알린다. 하나 이상이면 "N selected"("1 selected" 포함), 비었으면 "Nothing selected"다. 클릭의 알림 규칙은 바뀌지 않는다.
8. **포커스.** ⌘Z는 포커스를 옮기지 않는다. 포커스가 있던 요소가 사라지면 기존 규칙을 따른다. 인스펙터에서는 Esc 규칙대로 head trigger나 보드 area로 가고, 크기 버블에서는 버블 규칙대로 간다.
9. **Following.** ⌘Z와 ⇧⌘Z로 바뀐 선택은 사람의 선택 변경이므로 작업 turn의 Following을 멈춘다(PRODUCT §5 item 2 'Following').
10. **redo 버림.** undo 뒤 사람이 선택을 새로 바꾸면 redo할 단계가 사라진다.
11. **사라진 노드.** 되돌아간 단계의 노드 중 일부가 캔버스에서 사라졌으면 남은 노드만 선택한다. 다음 경우에는 그 단계를 건너뛰고 같은 방향으로 한 단계 더 간다: 전부 사라졌을 때, 남은 노드만 고른 결과가 지금 선택과 같을 때. 갈 단계가 없으면 선택을 바꾸지 않는다. 토스트는 없다. 해제로 기록된 단계(빈 선택)는 건너뛰지 않고 해제로 간다.
12. **기록 수명.** 기록은 캔버스마다 따로 두고 앱 실행 동안 메모리에만 둔다. 캔버스 키는 캔버스 ID이고, ID가 없으면 경로다. 다음 경우에는 기록을 지운다: 다른 캔버스로 갈 때, 다른 root로 갈 때(worktree 전환 포함), 같은 경로에서 캔버스 ID가 바뀔 때, 캔버스를 불러오지 못할 때. 다음 경우에는 유지한다: 같은 캔버스의 reload, 같은 ID의 이동, Overview·Home·Settings에 갔다가 같은 캔버스로 돌아올 때.
13. **한도.** 기록은 최대 100단계이고, 넘으면 가장 오래된 단계부터 버린다.
14. **무시하는 상황.** 다음 상황에서 ⌘Z와 ⇧⌘Z는 선택을 바꾸지 않는다.
    - 도구: Hand, pick, Capture area
    - 드래그 중: Space drag, 텍스트 drag, label drag, 선택 drag
    - reload가 선택을 다시 찾는 중
    - 캔버스 페이지에 메뉴·popover·dialog·modal이 열려 있을 때, 잠긴 페이지, problem overlay
15. **메뉴.** Edit 메뉴의 이름은 "Undo"와 "Redo"이고 항상 켜져 있다. 되돌릴 것이 없으면 아무 일도 하지 않는다.

## 비목표

- prototype 창과 export viewer의 선택 undo. viewer는 노드를 하나씩만 고르고, prototype 창에는 선택이 없다.
- 캔버스 내용의 undo. Doan은 캔버스를 편집하지 않는다(PRODUCT §3 Out of scope 7).
- undo 기록 목록 UI, 기록 저장(앱 재시작 후 이어 쓰기), 메뉴 이름이나 활성 상태를 바꾸는 것.
- undo가 뷰를 선택으로 옮기는 것.
- 에이전트용 undo 도구.
