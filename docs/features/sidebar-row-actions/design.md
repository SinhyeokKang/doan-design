# 기존 행 메뉴와 상태 연결

## 프로젝트 읽음 처리

클릭 시점의 대상 프로젝트 행과 선택된 worktree 루트를 고정한다. 렌더링된 행이나 가장 높은 우선순위의 점을 순회하면 접힌 폴더와 가려진 읽지 않은 상태를 놓친다. 루트의 캔버스 읽음 상태와 대화 목록에서 대상을 고르는 부분을 순수 함수로 검증한다. 메뉴를 연 뒤 worktree가 바뀌면 예전 메뉴로 새 worktree를 처리하지 않는다.

메인 프로세스에서 등록된 루트의 목록으로 캔버스 고유 ID·내용 지문과 대화별 종료 순번을 확보한다. 명시적인 일괄 읽음 요청을 처리할 때 루트와 대상을 다시 확인한다. 기존 페이지 방문 경로의 문서 표시 증명은 그대로 요구한다. 캔버스는 확인한 버전만, 대화는 확인한 종료 순번까지만 읽음 처리한다. canvasSeen·readState와 conversation의 markSeen 경로를 재사용한다. 명시적인 일괄 처리는 기존 ‘페이지에 표시하면 읽음’ 규칙에 추가되는 경로다. 보드를 연 것처럼 탐색 기록이나 방문 상태를 만들지 않는다. 쓰기 성공을 반영하고, 일부가 실패하면 실패 항목은 읽지 않은 채 오류와 재시도를 제공한다. 재시도가 이후에 생긴 새 변경까지 지우지 않는지 검증한다. 누락·중복 ID, 새 버전의 저장 파일, 로딩·문제 상태에는 기존 읽음 저장 규칙을 적용한다.

[11월 회고](../../postmortem/2026-11.md)의 “after a read-marker write failed, the folded panel lost its unread badge” 사례를 일괄 처리에 적용한다. 다른 창의 저장과 겹쳐도 확인한 종료 순번까지만 반영한다.

## 그룹·폴더 정렬

canvasOrder.ts의 sortedCanvases에서 이름 비교 방향만 바꾼다. 이름이 같으면 기존 경로 순서를 적용해 같은 이름의 폴더가 캔버스보다 먼저 온다. 수정일 값은 이름 정렬에 쓰지 않는다. effectiveOrder·chooseOrder와 uiState의 정렬 복원을 확장한다. 예전 name·edited 값은 기존 의미로 읽는다.

메뉴는 Last edited, Name (A–Z), Name (Z–A)로 구분한다. CLI의 새 값은 `name-desc`이며 조회와 설정에 같은 값을 쓴다. 현행 app-socket v9의 order는 name·edited로 닫혀 있다. 새 값까지 반환하는 정렬 요청·응답은 다음 버전(v12)으로 분리하고, TS와 Go가 같은 schema와 요청·응답 fixture를 읽는다. 새 앱은 v9의 기존 두 값 설정도 처리한다. v9 조회 결과가 name·edited면 v9로 응답한다. 내림차순이면 실제 값을 담은 v12 응답을 보내 구 CLI의 기존 버전 검사에서 `app_protocol_mismatch`와 업데이트 안내가 나오게 한다. v9 bad_request는 구 CLI가 고정 내부 오류로 바꾸므로 이 용도로 쓰지 않는다.

새 CLI는 v12 요청에 대해 기존 v1 미지원 응답(v1-bad-request.json)을 받은 경우에만 조회 또는 name·edited 설정을 v9로 한 번 재시도한다. name-desc 설정은 이 경우 버전 불일치로 안내한다. 잘못된 응답·시간 초과나 처리 여부가 불분명한 요청은 재전송하지 않는다.

PRODUCT §3의 기존 사이드바·대화 범위에 해당한다. 읽음 처리와 경로 복사는 앱 내부 동작이고, 저장소 파일·캔버스 규약·doan check에는 변경이 없다. 별도 PoC 없이 기존 저장·메뉴·소켓 경로를 검증한다. 메뉴 문구에는 clarify 프리셋을 적용했다.

## 캔버스 경로 복사

ShellSidebar의 캔버스 행 메뉴에서 Add to message 다음에 Copy path를 둔다. 실행 시 해당 행이 아직 목록에 있는지 확인하고 등록 폴더의 Git worktree 내 상대 위치와 행의 경로를 결합한다. Git 밖에서는 행 경로만 사용한다. Separate folder에서는 캔버스 파일을 담은 저장소가 기준이다. 공백·한글·&·%도 원래 파일명 그대로 둔다. 클립보드 쓰기 완료 후에만 포커스를 가져가지 않는 `Path copied` 토스트를 표시한다. 실패하면 이유를 알리고 다시 실행할 수 있게 한다. 키보드 실행·Esc·메뉴 버튼으로의 포커스 복귀·페이지 잠금은 기존 메뉴 규칙을 따른다.

실제 클립보드를 검증할 때는 사용자의 원래 내용을 보존한다. [10월 회고](../../postmortem/2026-10.md)의 “capture every exposed payload before permitting a clipboard test”를 따른다.

## 확정한 행 메뉴 디자인

구현과 `/design-sync`는 [확정 캔버스](../../../.doan/canvases/00-upcoming/sidebar-row-actions.html)의 `project-menu`, `folder-sort`, `canvas-copy` 프레임을 기준으로 한다.

프로젝트 메뉴는 Overview 다음에 Mark all as read를 두고 완료를 나타내는 이중 체크 아이콘을 사용한다. 대상이 없거나 목록을 읽거나 저장하는 중에도 자리를 유지한다. 실행할 수 없는 이유는 키보드와 스크린 리더로 확인할 수 있게 한다. 저장 성공은 읽음 표시 변화로 알리고 실패 시 재시도를 제공한다. 그룹·폴더 정렬 메뉴의 각 항목 왼쪽에는 순서대로 16px CalendarArrowDown, ArrowDownAZ, ArrowDownZA 아이콘을 둔다. 오른쪽 체크는 현재 적용된 항목에만 표시한다. 캔버스의 Copy path에는 기존 Copy 아이콘을 쓴다. 메뉴가 닫히면 실행한 행의 버튼으로, 그 행이 사라졌으면 기존 사이드바 대체 포커스로 돌아간다.

구현 PR의 문서 정리 단계에서 이 캔버스를 `.doan/canvases/01-shell/sidebar-row-actions.html`로 옮긴다.
