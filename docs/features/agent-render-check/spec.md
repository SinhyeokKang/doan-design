# 에이전트 렌더 셀프 체크 — spec

## 사용자

- **에이전트**(Claude Code·Codex, 터미널과 앱 대화 모두): 캔버스를 그리거나 고친 뒤, 사람이 앱에서 보는 것과 같은 렌더로 자기 작업을 직접 본다.
- **사람**: 새 화면은 없다. 에이전트가 "다 됐다"고 보고하기 전에 스스로 한 번 보고 고치므로, 겹침·넘침·빈 프레임 같은 결함을 사람이 먼저 찾는 일이 준다.

## 문제 (관찰한 사실)

- 에이전트는 자기가 그린 캔버스를 볼 방법이 없다. `doan check`는 정적 규칙만 본다(PRODUCT §5 'Deferred': Render checks, Ref comparison and render checks for the agent).
- 앱에는 이미 프레임·요소를 그리는 렌더러가 있다(`doan export --webp`, app-socket v10). 하지만 에이전트는 사람이 파일로 내보내 달라고 할 때만 그 명령을 쓴다(PRODUCT §5 item 12). 결과도 2× 무손실 WebP라서 에이전트가 자기 확인용으로 읽기에는 크다.
- 에이전트가 캔버스 파일을 헤드리스 크롬이나 브라우저로 직접 열면, 앱이 주는 조건(opaque origin sandbox, 서빙 범위와 linked source, `doan:width`, 재생 중 `--doan-viewport-height`)이 빠진다. 그래서 결과가 사람이 보는 화면과 다를 수 있다.
- 프로토타입 표시가 된 프레임이 재생 크기(W×H)에서 어떻게 보이는지 확인할 명령이 없다(BACKLOG: "An agent cannot see a frame as it plays").

## 완료 조건

1. 앱이 켜져 있을 때 에이전트가 CLI 한 번으로 프레임 하나나 `data-doan-id` 요소 하나의 렌더 이미지를 받는다. 결과 JSON이 이미지 파일 경로를 알려 준다.
2. 렌더는 Export as WebP…와 같은 렌더러, 같은 fresh load로 그린다. 같은 대상이면 같은 픽셀을 1× 크기로 담는다.
3. 이미지는 Claude Code와 Codex가 각자의 이미지 읽기 도구로 열 수 있는 형식과 크기다. 앱 대화의 모든 권한 모드(Ask first, Accept edits, Plan, Full access)와 터미널에서 다 열린다.
4. 프로토타입 표시가 된 프레임은 표시된 W×H 뷰포트에서, `--doan-viewport-height`가 설정된 첫 상태로 렌더할 수 있다.
5. 앱이 꺼져 있으면 CLI는 앱을 켜지 않고 `app_*` 오류로 실패한다. `nextSteps`가 사람에게 앱을 켜 달라고 하라고 안내한다.
6. 이 명령은 저장소와 `.doan/`에 아무것도 쓰지 않는다.
7. doan 스킬 가이드가 언제 이 명령을 쓰는지 알려 주고, 관련 `/agent-eval` 시나리오가 통과한다.

## 하지 않는 것

- 렌더 체크 자동 판정(겹침, 넘침, 콘솔 오류): PRODUCT 'Deferred'에 남긴다.
- Ref 비교(디자인 시안이나 이전 렌더와 픽셀 비교).
- 프로토타입 상호작용(클릭, 링크 이동, 입력 뒤 상태). 첫 상태만 그린다.
- 캔버스 전체 렌더. 대상은 프레임 하나나 요소 하나다.
- 보드의 현재 상태(사람이 연 모달, 스크롤 등). fresh load만 그린다.
- 앱 없이 쓰는 대체 렌더(헤드리스 크롬, export HTML 열기).
- 사람이 보는 앱 화면에 새 UI 추가.
