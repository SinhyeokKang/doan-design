# windows-port — spec

## 사용자

- **사람**: Windows x64 PC에서 Doan을 설치해 macOS와 같은 흐름을 쓴다. 첫 실행, 프로젝트 추가, canvas 보기·가리키기, 앱 내 에이전트 대화(다섯 provider), 내보내기, 자동 업데이트가 여기에 들어간다.
- **에이전트**: Windows 터미널의 에이전트(Claude Code, Codex 등)가 `doan` 명령과 doan skill을 macOS와 같은 방식으로 쓴다. 앱이 켜져 있으면 CLI가 앱 socket으로 앱과 이야기한다.

## 문제

- Doan은 macOS arm64 dmg로만 배포한다(PRODUCT §2). Windows 사용자는 설치할 방법이 없다.
- 다른 사람이 이 저장소를 fork 없이 복제해 Windows로 포팅한 뒤 따로 올렸다. 공식 Windows 빌드가 없으니 Windows 사용자는 그 사본을 쓸 수밖에 없다.
- 관찰된 사실:
  - Go CLI는 Windows용으로 컴파일되지 않는다. `GOOS=windows go build ./cli/cmd/doan`은 `cli/internal/repo`에서 `unix.Access`, `syscall.Stat_t`, `Flock` 등 30개 오류로 실패한다.
  - 앱은 Seatbelt fence, Keychain, login shell PATH, POSIX process group, unix socket, macOS 창·메뉴·dock, MacUpdater에 기대고 있다. main/preload/scripts 약 75개 파일, renderer 약 40개 파일이 해당한다.

## 완료 조건

1. 이 Mac에서 `npm --prefix app run package:win`(가칭)이 Windows x64용 미서명 NSIS 설치 파일과 `latest.yml`을 만든다. 설치 파일에는 `doan.exe`가 들어 있다.
2. `GOOS=windows GOARCH=amd64 go build ./cli/cmd/doan`과 `GOOS=windows go vet ./...`가 통과한다. macOS의 `go test ./...`, `/verify`도 그대로 통과한다.
3. Windows PC에서 아래 항목을 `/runtime-test` 체크리스트로 확인한다.
   - 설치하고 첫 실행이 열린다.
   - 프로젝트를 추가하면 canvas가 보인다.
   - 창 버튼과 메뉴 단축키(Ctrl 기준)가 동작한다.
   - `doan://` 링크가 앱을 연다.
   - 터미널에서 `doan ls`, `doan check`, `doan open`, `doan work`가 앱과 연결된다.
   - 에이전트 setup으로 `doan`이 PATH에 들어가고, skill이 에이전트 홈에 들어간다.
   - 다섯 provider에 로그인하고 한 turn씩 대화한다(설치된 provider만).
   - 권한 모드를 바꾼 뒤에도 send가 된다.
   - 더 높은 버전을 내면 자동 업데이트가 받아서 설치한다.
4. macOS 동작은 바뀌지 않는다. 기존 테스트와 `/verify`가 통과하고, 바뀐 macOS 경로는 `/runtime-test`로 확인한다.
5. 정식 릴리스(`/release`)가 macOS 자산과 함께 Windows 자산(`Doan-windows-x64-setup.exe`, `.blockmap`, `latest.yml`)을 올린다.

## 비목표

- **Windows용 격리(fence)**: Windows에서는 fence 없이 모든 provider를 돌린다. 이 때문에 에이전트가 userData를 읽을 수 있다. 다른 provider의 로그인이 든 vault도 여기에 포함된다(DPAPI는 같은 사용자 프로세스면 풀 수 있다). 이 한계는 PRODUCT와 ARCHITECTURE에 적는다. Windows 격리는 이후 feature로 미룬다.
- **코드 서명**: Authenticode 서명과 Azure Trusted Signing은 하지 않는다. 미서명이라 SmartScreen 경고가 뜨고, 그 경고를 넘기는 방법을 README에 적는다.
- **Windows CI gate**: `/verify`와 CI는 macOS에서만 돈다. 테스트 파일 약 100개가 chmod, symlink, `/tmp`, sh에 기대고 있어 Windows runner로 옮기는 일은 범위 밖이다.
- **Windows arm64, Linux, 32-bit**는 하지 않는다.
- **Windows 전용 UI 재설계**는 하지 않는다. macOS 레이아웃을 그대로 쓰고, 창 버튼 자리와 단축키 표기만 Windows에 맞춘다.
- **Windows용 tester build 워크플로**(`/tester-build`)는 macOS 그대로 둔다. Windows 테스트용 설치 파일은 이 Mac에서 직접 만든다.
