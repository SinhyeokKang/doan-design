# 선택 undo/redo — spec

## 사용자

- **사람**: 메인 창 캔버스 페이지의 Select에서 프레임과 요소를 고르는 사람. 선택을 잘못했을 때 ⌘Z로 직전 선택으로 돌아가고 ⇧⌘Z로 다시 앞으로 간다.
- **에이전트**: 바뀌는 것이 없다. undo/redo로 바뀐 선택은 다른 선택 변경과 같이 `doan active`와 app control의 선택 보기에 나타난다.

## 문제

- 지금은 선택을 되돌릴 방법이 없다. Shift-click으로 여러 개를 고르다 잘못 누르면 Shift-click으로 하나씩 빼거나, Esc로 전부 지우고 처음부터 다시 골라야 한다(PRODUCT §5 item 4 'Selection': "There is no marquee, ⌘A or keyboard way to select several").
- ⌘Z는 Edit > Undo로 composer의 칩 필드 기록이나 Chromium의 기록만 되돌린다(ARCHITECTURE §7 App menu 'Undo/Redo'). 보드나 캔버스에 포커스가 있을 때 누른 ⌘Z는 아무 일도 하지 않는다.

## 기준: Figma

사용자 요청은 "Figma UX를 최대한 모방"이다. 확인한 근거는 다음과 같다.

- Figma는 선택 변경을 ⌘Z 기록에 넣는다. 선택을 기록에서 빼 달라는 기능 요청이 2021년부터 열려 있고, 2025–2026년 글에서도 바뀌지 않았다: https://forum.figma.com/t/user-preference-to-include-or-exclude-object-selection-in-undo/5333?page=2 , https://forum.figma.com/report-a-problem-6/when-will-figma-fix-the-undo-behaviour-39468
- Figma AI 에이전트의 동작은 별도 기록이고 ⌘Z는 사람이 직접 한 편집만 되돌린다: https://forum.figma.com/ask-the-community-7/does-figma-ai-agent-support-undo-55401
- undo 단계 한도 100은 커뮤니티 답변의 수치다(공식 문서는 찾지 못했다): https://forum.figma.com/archive-21/how-to-increase-number-of-undo-steps-in-figma-11530
- help.figma.com의 공식 문서는 찾지 못했다. 위 내용은 사용자 보고다.

## 완료 조건

1. 메인 창 캔버스 페이지에서 사람이 Select로 선택을 바꿀 때마다 그 변경이 한 단계로 기록된다. 대상은 클릭, ⌘-click, Shift-click 추가와 제거, ⇧⌘-click, 여러 개 중 하나로 좁히는 클릭, 빈 곳 클릭 해제, Esc step out과 전체 해제, frame label 누르기와 Shift-click, Find ⌘Return, board menu 우클릭 선택이다. 같은 목록으로 끝나는 동작(이미 선택된 단일 노드 재클릭)은 단계를 만들지 않는다.
2. 포커스가 텍스트 필드(composer, 입력 필드, 캔버스 안의 편집 가능한 필드)에 없을 때 ⌘Z(Edit > Undo)는 기록에서 한 단계 전 선택으로, ⇧⌘Z(Edit > Redo)는 한 단계 뒤 선택으로 바꾼다. 텍스트 필드 안의 ⌘Z와 ⇧⌘Z는 지금처럼 그 필드의 입력을 되돌린다.
3. 되돌린 선택은 사람이 직접 고른 선택과 같이 보인다: 윤곽선, 크기 버블, 인스펙터, "N selected" 상태 알림, `doan active`. 뷰는 움직이지 않는다.
4. undo 뒤 사람이 선택을 새로 바꾸면 redo할 단계가 사라진다.
5. 에이전트(app control)가 바꾼 선택, Hand·pick·Capture area로의 전환, reload, 캔버스 ID 변경이 지운 선택은 기록에 들어가지 않는다. 그 뒤 ⌘Z는 사람이 마지막으로 만든 선택의 이전 단계로 간다.
6. 기록은 캔버스마다 따로 두고 앱 실행 동안 메모리에만 둔다. 다른 캔버스나 root로 가면 지운다. 같은 캔버스의 reload(같은 경로, 같은 캔버스 ID)와 이동(같은 캔버스 ID, 다른 경로)에서는 유지한다.
7. 되돌아간 단계의 노드 중 일부가 캔버스에서 사라졌으면 남은 노드만 선택한다. 전부 사라졌으면 그 단계를 건너뛰고 한 단계 더 간다. 갈 단계가 없으면 아무 일도 없다. 토스트는 없다.
8. 기록은 최대 100단계이고, 넘으면 가장 오래된 단계부터 버린다.
9. Hand, pick, Capture area, Space drag, 텍스트 drag, label drag, 선택 drag 중이거나, reload가 선택을 다시 찾는 중이거나, 캔버스 페이지에 메뉴·popover·dialog가 열려 있으면 ⌘Z와 ⇧⌘Z는 선택을 바꾸지 않는다.

## 비목표

- prototype 창과 export viewer의 선택 undo. viewer는 노드를 하나씩만 고르고, prototype 창에는 선택이 없다.
- 캔버스 내용의 undo. Doan은 캔버스를 편집하지 않는다(PRODUCT §3 Out of scope 7).
- undo 기록 목록 UI, 기록 저장(앱 재시작 후 이어 쓰기).
- 선택을 바꾸는 새 키보드 방법(marquee, ⌘A).
- 에이전트용 undo 도구.
