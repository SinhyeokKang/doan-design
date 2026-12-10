# windows-port — spec

## 사용자

- **사람**: Windows x64 PC에서 Doan을 설치해 macOS와 같은 흐름을 쓴다. 첫 실행, 프로젝트 추가, canvas 보기·가리키기, 앱 내 에이전트 대화, 파일 첨부, 내보내기, prototype window, 알림, 자동 업데이트가 여기에 들어간다.
- **에이전트**: Windows 터미널에서 다섯 provider(Claude Code, Codex, Grok Build, Antigravity, GitHub Copilot)의 에이전트가 `doan` 명령과 doan skill을 macOS와 같은 방식으로 쓴다. 터미널은 PowerShell, cmd, Git Bash를 모두 포함한다. 앱이 켜져 있으면 CLI가 앱 socket으로 앱과 이야기한다.

## 문제

- Doan은 macOS arm64 dmg로만 배포한다(PRODUCT §2). 그런데 PRODUCT §2는 주 사용자를 "external users in general"로 잡고 있다. Windows 사용자는 설치할 방법이 없다.
- 관찰된 사실:
  - Go CLI는 Windows용으로 컴파일되지 않는다. `GOOS=windows go build ./cli/cmd/doan`은 `cli/internal/repo`의 `unix.Access`, `syscall.Stat_t`, `Flock` 등에서 실패한다.
  - 앱은 Seatbelt fence, Keychain, login shell PATH, POSIX process group, unix socket, POSIX 경로 비교(canvas serve 포함), macOS 창·메뉴·dock, MacUpdater에 기대고 있다. main/preload/scripts 약 75개 파일, renderer 약 40개 파일이 해당한다.

## 완료 조건

1. 이 Mac에서 Windows 패키징 명령(이름은 배치 E가 정하고 G에서 AGENTS 'Commands'에 올린다)이 미서명 NSIS 설치 파일, `.blockmap`, `latest.yml`을 만든다. 설치 파일에는 `doan.exe`가 들어 있고 darwin `doan`은 들어 있지 않다.
2. `GOOS=windows GOARCH=amd64 go build ./cli/cmd/doan`과 `GOOS=windows go vet ./...`가 통과하고, `/verify`가 이 검사를 포함한다. macOS의 `go test ./...`와 `/verify`도 그대로 통과한다.
3. Windows PC에서 `.scratch/windows-port/checklist.md`의 모든 항목이 통과한다. 항목마다 동작, 기대 결과, 실패 판정이 적혀 있다. 다섯 provider 모두 설치, 로그인, 한 turn까지 확인한다. 체크리스트는 tasks.md F2에 있다. 일정은 2–3일이고, 일정보다 완성도를 우선한다.
4. macOS 동작은 바뀌지 않는다. 기존 테스트와 `/verify`가 통과하고, darwin에서는 fence가 만들어진다는 테스트가 있으며, 바뀐 macOS 경로는 `/runtime-test`로 확인한다.
5. 정식 릴리스(`/release`)가 macOS 자산과 함께 Windows 자산(`Doan-windows-x64-setup.exe`, `.blockmap`, `latest.yml`)을 올린다. 이것은 첫 Windows 릴리스 때 확인하고, 그전까지는 미검증으로 둔다.

## 비목표

- **Windows용 격리(fence)**: Windows에서는 fence 없이 모든 provider를 돌린다. 그래서 에이전트가 userData를 읽을 수 있다. 여기에는 vault(다른 provider의 로그인, DPAPI는 같은 사용자 프로세스면 풀 수 있다), `runtime.json`의 전체 token, Copilot의 GitHub token이 포함된다. 이 한계는 PRODUCT와 ARCHITECTURE에 적고, Windows 격리는 이후 feature로 미룬다.
- **코드 서명**: Authenticode 서명과 Azure Trusted Signing은 하지 않는다. 미서명이라 SmartScreen 경고가 뜬다. 업데이트 파일도 서명 검증 없이 sha512만 확인한다. 두 한계를 PRODUCT에 적고, SmartScreen 경고를 넘기는 방법을 README에 적는다.
- **Windows CI gate**: 기존 테스트 전체를 Windows에서 돌리는 일은 범위 밖이다. 테스트 파일 약 100개가 chmod, symlink, `/tmp`, sh에 기대고 있다. 대신 두 가지를 둔다. 하나는 `/verify`의 Windows 컴파일 검사(`GOOS=windows go vet`)다. 다른 하나는 gate가 아닌 `windows-latest` CI job이다. 이 job은 Windows 전용 Go 테스트(pipe dial, lock, `SameFile`, 소유자 확인)와 Windows 경로 함수 테스트만 돌린다.
- **Windows arm64, Linux, 32-bit**는 하지 않는다.
- **Windows UI**: macOS 레이아웃을 그대로 쓴다. 바꾸는 것은 아래뿐이다.
  - 창 버튼을 header 오른쪽 위에 겹치고, 그만큼 header 여백을 준다.
  - header 왼쪽에 메뉴 버튼을 두고 F10으로도 연다.
  - X를 누르면 앱이 끝난다.
  - 단축키를 Ctrl/Alt/Shift로 표기하고, Ctrl+Backspace는 단어 삭제로 쓴다.
  - macOS 이름(Mac, Finder, Trash, Keychain, System Settings, Terminal, Return)을 Windows 이름으로 바꾼다.
  - 첨부 버튼은 파일만 고르고, 폴더는 끌어다 놓아서 첨부한다.
  - 알림 설정은 Windows 설정을 연다. dock bounce 대신 작업 표시줄을 깜빡인다.

  tray, Windows 전용 레이아웃, jump list는 하지 않는다.
- **Windows용 tester build 워크플로**(`/tester-build`)는 macOS 그대로 둔다. Windows 테스트용 설치 파일은 이 Mac에서 직접 만든다.
