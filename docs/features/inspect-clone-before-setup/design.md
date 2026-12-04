# 클론과 설정 동의 분리

## 앱 흐름

첫 실행과 Add Projects의 공통 렌더러인 `projectStep.ts`는 URL 제출 후 remote가 일치하는 등록 프로젝트를 먼저 제시한다. 일치하는 체크아웃은 폴더 추가와 같은 루트 탐색, 목록, 등록 규칙을 따른다. 체크아웃 안의 프로젝트를 모두 보여주고(이미 추가된 프로젝트는 Already added), Add project로 남은 프로젝트를 모두 추가한다. 일치하는 체크아웃이 여러 개면 폴더 추가의 Repositories in this folder처럼 하나를 고르고, 고른 체크아웃의 목록을 보여준다. 문서 승격 때 PRODUCT §5 item 0의 “Reusing a URL match keeps the selected project without searching for additional roots”를 이 규칙으로 바꾼다. 미등록 복사본은 클론 확인 단계에서도 Use a copy on this Mac으로 고를 수 있다. 직접 고른 경로는 기존 URL 폴더 검사 규칙에 따라 읽을 수 있는 remote의 일치 여부를 확인한다. 새로 클론할 때만 확인 다이얼로그를 연다. 저장소와 목적지를 표시하고 Change로 목적지를 바꾼다. 확인 단계에서 Cancel을 누르면 입력한 URL을 보존하고 입력 화면으로 돌아간다. Clone을 누르면 같은 다이얼로그가 진행 상태를 표시한다. 다운로드 중에는 여기서 취소할 수 있다. 다운로드가 끝나면 다이얼로그를 닫고 검사 결과에 따른 화면으로 이어간다. 메인 프로세스가 사용자가 승인한 경로에 클론을 게시한 뒤, 클론한 폴더에 기존 `ls --below` 탐색을 적용한다. 저장소 이름은 저장 위치에만 쓰고, 결과 목록에는 작업 트리 기준 각 프로젝트 경로를 표시한다.

| 검사 결과 | 다음 동작 |
|---|---|
| 등록 가능한 프로젝트 목록 | 기존 대표 루트와 정렬 규칙으로 등록하고 Added 목록을 연다. 설정 오류와 일부만 검색된 상태는 기존 표시를 쓴다. |
| 단독으로 선택된 손상 루트에 하위 루트가 없음 | 기존 폴더 흐름의 설정 오류를 표시한다. 그룹에 포함된 손상 루트는 Config error로 표시해 등록할 수 있다. |
| 탐색 한도 또는 일부 디렉터리 읽기 실패 | 검색이 중단됐음을 표시한다. 기존 폴더 흐름과 같이 발견한 프로젝트를 추가하거나 다른 폴더를 고를 수 있다. 설정을 제안할 수 있는 상태에서도 사용자 확인을 받는다. |
| 설정할 수 있는 폴더 | 클론한 경로로 기존 로컬 설정 화면을 연다. Separate folder는 클론 URL이 지정한 저장소와 승인한 체크아웃을 소스로 사용한다. remote가 여러 개여도 소스를 다시 묻지 않는다. 설정 확정 시 현재 폴더 상태와 선택한 계획을 다시 확인한다. |
| 검사 실패 | 클론된 경로에서 검사 재시도를 제공한다. Retry는 다운로드를 반복하지 않는다. |

## 다이얼로그와 오류

확인 단계의 첫 포커스는 Cancel에 둔다. Tab은 다이얼로그 안에서 순환한다. Escape로 확인을 취소하면 URL을 보존하고 다이얼로그를 연 컨트롤로 포커스를 돌린다. 목적지 선택기를 취소하면 Change로 돌아간다. 목적지를 바꾸면 새 계획을 검사하고, 화면에 표시한 목적지와 inspectionId로만 Clone을 승인한다. 검사 결과가 달라지면 새 계획을 다시 확인한다.

다운로드 중에는 다이얼로그에 진행 상태와 취소 동작을 유지한다. 목적지 게시 전 취소하면 이번 작업의 임시 파일을 정리하고 URL을 보존한다. 단순 취소 안내는 포커스를 가져가지 않는다. 게시 뒤에는 같은 체크아웃에서 검사를 이어간다. 클론 또는 후속 검사 실패는 URL 아래에 표시하고 오류에 포커스를 둔다. Retry는 실패한 단계부터 실행한다.

## 구현 경계

- 순수 함수 테스트 대상은 검사 결과에서 등록·설정·오류 화면을 고르는 분기와, 클론 전후 각 상태에서 허용되는 주 동작이다. 폴더 탐색, 대표 루트 선정, 저장 모드 판단은 기존 로직을 재사용한다.
- `ProjectAdder`의 앱 내부 호출에서 클론과 설정을 분리한다. 새 체크아웃의 실제 경로는 메인이 확정한다. 다운로드 성공과 프로젝트 추가 성공을 구분하고, 세션 종료 뒤 도착한 응답으로 화면이나 등록 상태를 바꾸지 않는다. 부분 등록 실패는 기존 체크아웃에서 남은 루트만 처리한다.
- 임시 폴더의 rename 전후 취소 경계와 동일 목적지 잠금은 기존 클론 구현을 따른다. 공개 onboarding v2 소켓 및 CLI의 명시적인 저장 방식·Separate folder 요청은 기존 결과를 유지한다. 앱 전용 IPC 결과는 별도 타입으로 표현한다. OperationBook의 창 전용 데이터 경로를 사용해 즉시 응답, 지연 완료 이벤트와 상태 재조회가 같은 결과를 복원하게 한다. 공개 v2 status에는 창 전용 결과를 싣지 않는다. 같은 requestId와 인자의 재전송은 기존 작업을 반환하고 다른 인자는 거절한다. 렌더러 재연결 시 첫 실행과 Add Projects 각각의 기존 클론 취소 경계를 유지한다. 공유 JSON 스키마, 포맷 버전, 캔버스 규칙은 그대로다.
- PRODUCT §3의 사용자 승인 GitHub 클론 범위 안이다. 원격 파일 조회나 추가 Git 작업은 필요하지 않다. 별도 PoC 없이 기존 클론·로컬 검사에 대한 격리 앱 검증으로 확인한다.

## 회귀 근거

- [취소 뒤 오류가 가려진 사례](../../postmortem/2026-11.md)에서 “the cancelled screen without an error and clone errors only on the clone phase”에 해당하는 상태 조합이 빠졌다. 새 상태에서도 취소 안내보다 후속 검사 실패를 먼저 표시하고 오류로 포커스를 옮긴다.
- [설정 라디오의 포커스 유실](../../postmortem/2026-10.md)에서 “a focused radio dropped focus to `<body>`”가 발생했다. 기존 설정 화면의 진행 중 포커스 처리를 재사용한다.

## 클론 후 설정 취소

체크아웃을 목적지에 게시한 뒤 사용자가 설정을 확정하지 않고 나가면 폴더를 그대로 두고 설정 화면을 닫는다. Doan 설정 파일과 프로젝트 목록은 쓰지 않는다. 이후 같은 폴더를 선택하면 기존 로컬 폴더 설정 흐름으로 이어진다.

## 한계

- 소켓 요청이 창의 requestId를 재사용하면 창의 작업 응답(`project` 없는 succeeded `project_clone`)을 돌려받는다. requestId가 UUID라 실제로는 일어나지 않는다.
- 첫 실행의 렌더러가 클론 중에 다시 로드되거나 종료되면 클론은 메인에서 끝나지만 검사·등록으로 이어지지 않는다. 다시 같은 URL을 넣으면 `destination_exists`가 나오고, Use a copy on this Mac으로 그 폴더를 골라야 한다. 취소 경계는 design 대로 유지된다.
- HOME이 dotfiles 저장소이면 `.git` 없는 등록 프로젝트(예: `~/notes`)는 그 저장소의 remote로 읽힌다. dotfiles URL을 넣으면 이 프로젝트들이 일치로 나오고 HOME이 체크아웃으로 열린다. `ls --below`의 경계와 같은 규칙이다.

## Draft 요청

- 캔버스: `.doan/canvases/00-upcoming/inspect-clone-before-setup.html`, id `inspect-clone-before-setup`.
- Add Projects 페이지 기준으로 그린다. 첫 실행에서 달라지는 부분(Ready의 Open Doan)은 `after-clone`에 타일로 붙인다. Added 목록과 설정 화면은 출시된 화면을 복사한다.
- frame:
  - `url-match` — 일치하는 체크아웃 1개(프로젝트 전체 목록), 체크아웃 여러 개 중 선택, Use a copy on this Mac.
  - `clone-confirm` — 확인 다이얼로그: 기본(Cancel 포커스), Change 후 목적지, 목적지 문제(이미 있음, 등록 프로젝트 안).
  - `clone-progress` — 같은 다이얼로그: 다운로드 중, 취소 중.
  - `url-errors` — URL 아래: 취소 안내(포커스 없음), 클론 실패, 후속 검사 실패와 Retry.
  - `after-clone` — Added 목록(B2E·B2M·백오피스), 설정 화면(저장 방식 3개), 불완전한 검색, 단독 손상 루트 오류, 첫 실행 Ready 타일.
- 프로젝트 목록 라벨(“N projects in <repository>”)은 출시 크기 1.17em 대신 필드 라벨 크기(13px medium, Repository URL과 같음)로 줄인다. 목록이 나오는 Add Projects, 클론 결과, 첫 실행 Ready에 모두 적용한다. 출시 화면 변경이다.
- Already on your Mac의 lead는 “This GitHub repository matches a local project.” 대신 “This GitHub repository is on your Mac.”을 쓴다. 이제 체크아웃 안의 프로젝트를 모두 보여주기 때문이다. 출시 문구 변경이다.
- 클론 다이얼로그에서 Use a copy on this Mac으로 고른 폴더의 remote가 URL과 다르면, 다이얼로그를 닫고 페이지의 URL 아래에 출시 `remote_mismatch` 문구와 Choose another folder를 보인다. 알림이 포커스를 가져간다. 클론 실패와 취소 알림이 뜨는 자리와 같다.
- 사용자가 이 draft(`.doan/canvases/00-upcoming/inspect-clone-before-setup.html`, frame 다섯 개)를 확정했다. 구현과 `/design-sync`는 이 draft를 기준으로 한다.

구현 PR의 문서 정리 단계에서 이 캔버스를 `.doan/canvases/02-projects/inspect-clone-before-setup.html`로 옮긴다.
