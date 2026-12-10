# windows-port — design

## 결정 (사용자 확인)

- 타깃은 Windows x64 하나다.
- Windows에서는 fence 없이 다섯 provider 대화를 모두 허용한다. 에이전트가 userData와 vault를 읽을 수 있다는 점은 한계로 적는다.
- 1차 배포는 미서명 NSIS 설치 파일이다.
- 자동 업데이트를 1차 범위에 넣는다(NsisUpdater + `latest.yml`).
- 빌드는 이 Mac에서 끝까지 한다. 실기 검증만 사용자의 Windows PC에서 `/runtime-test`로 한다.

## 원칙

- **플랫폼 분기는 한 곳에 모은다.** `process.platform` 판단은 `app/src/main/platform.ts`(신규) 하나가 맡고, 나머지 코드는 그 함수만 부른다. Go는 `_windows.go` / `_unix.go` build tag 파일로 나눈다(`export_unix.go`처럼 이름만 `_unix`인 파일은 build constraint가 아니어서 Windows에서도 컴파일된다. tag를 명시한다).
- **macOS 경로는 그대로 둔다.** Windows 분기를 추가하는 방식으로만 고치고, macOS의 기존 동작·테스트·fence 규칙은 건드리지 않는다.
- **Windows 경로는 순수 함수로 뽑는다.** PATH 병합, PATHEXT 해석, 실행 파일 후보, 설치 경로 계산, 단축키 표기, 업데이트 자산 이름은 macOS에서 단위 테스트로 고정한다(`/tdd` 대상).

## 영향 범위

### CLI (Go)

- `cli/internal/repo`, `cli/internal/export`, `cli/internal/cli`의 unix 전용 호출을 build tag 파일로 나눈다.
  - `unix.Access`를 쓰던 실행·쓰기 가능 검사: Windows에서는 `os.Stat`과 확장자로 판단한다.
  - `O_NOFOLLOW` / `Openat` / `O_DIRECTORY`: Windows에서는 `Lstat`으로 reparse point(symlink, junction)를 거부한 뒤 연다. 그 사이에 경로가 바뀌는 경쟁 조건은 한계로 적는다.
  - `Flock`: `golang.org/x/sys/windows`의 `LockFileEx`로 바꾼다. `x/sys`는 이미 의존성에 있어 새 의존성은 없다.
  - `syscall.Stat_t` uid 검사(`socket.go`): Windows에서는 생략한다. pipe 이름과 token으로 대신 지킨다.
- **runtime.json 위치**: Windows에서는 `%APPDATA%\doan\runtime.json`이다. Electron userData와 같은 곳이고, `DOAN_RUNTIME` override는 그대로 둔다.
- **앱 연결**: Windows에서는 named pipe(`\\.\pipe\doan-<random>`)로 붙는다. Go 표준 라이브러리만으로 `os.OpenFile`을 써서 pipe를 연다. 새 의존성은 없다. deadline이 없는 부분은 PoC로 확인한다.
- **`ownBundle`과 앱 실행**: Windows 설치 레이아웃은 `<install>\Doan.exe`와 `<install>\resources\bin\doan.exe`다. CLI는 자기 위치에서 `..\..\Doan.exe`를 찾아 직접 실행한다. `/usr/bin/open` 경로는 macOS 전용으로 남긴다.
- **git 탐색**: Windows에서는 PATH의 `git.exe`를 쓴다. Xcode CLT shim 검사는 macOS 전용이다.
- **복사용 명령 quoting**(`shellQuote`): Windows에서는 PowerShell 규칙을 따른다.

### App (Electron + TS)

- **fence**: Windows에서는 fence 설정을 만들지 않는다. `prepare.ts`에서 `FenceSetup`을 넘기지 않으면 모든 실행이 fence 없이 돈다. 이 경로는 지금은 테스트에서만 쓴다. `fencedEverywhere`, 로그인, 사용량 읽기, MCP 명령도 Windows에서는 fence 없이 돈다. Codex는 mechanism이 없는 경로(`codexPermission`, sandboxPolicy)를 타므로, Full access가 아닌 모드는 Codex 자체의 Windows sandbox에 맡긴다.
- **자격 증명**:
  - Claude: Windows Claude Code의 정상 저장소는 `.credentials.json`이다. Windows에서는 profile 안의 이 파일을 정상 저장소로 본다. macOS의 "평문 fallback이면 실패" 규칙은 macOS 전용으로 남긴다.
  - Codex: Windows에서는 `cli_auth_credentials_store="file"`, `mcp_oauth_credentials_store="file"`을 쓴다. keyring이 Windows Credential Manager에 매핑되는지 확인할 수 없었고, profile 디렉터리 안에 두면 격리가 단순해진다.
  - Grok, Antigravity, Copilot: vault를 그대로 쓴다(Electron `safeStorage`는 Windows에서 DPAPI).
  - `HOME`으로 격리하는 provider에는 Windows에서 `USERPROFILE`도 같은 값으로 넣는다. Copilot에는 `COPILOT_HOME`도 넣는다.
- **실행 파일 탐색과 환경**:
  - login shell probe 대신 현재 환경 PATH와 레지스트리 PATH(`HKCU\Environment`, `HKLM\...\Session Manager\Environment`)를 합친다. 레지스트리를 읽는 이유는 앱이 켜진 뒤 설치한 CLI도 찾기 위해서다.
  - 후보는 PATHEXT(`.exe`, `.cmd`, `.bat`, `.ps1` 순)로 고른다.
  - `.cmd` / `.bat` shim(npm으로 설치한 `codex`, `copilot`)은 Node가 `shell: false`로 spawn하지 못한다(CVE-2024-27980 수정 이후 EINVAL). 그래서 shim이 가리키는 `node <script>`나 함께 깔린 `.exe`를 찾아 직접 실행한다. 찾지 못하면 `cmd.exe /d /s /c`로 감싸고 인자를 escape한다. 이 판단은 순수 함수로 뽑는다.
- **process group**:
  - Windows에는 음수 pid kill과 `ps`가 없다. 종료는 `taskkill /PID <pid> /T /F`로 트리째 끝낸다.
  - 소유 그룹의 "다 끝났는지" 판단은 루트 pid 종료와 `taskkill` 결과로 대신한다. 후손 확인을 이만큼 약하게 하는 것은 한계로 적는다.
  - process identity(`ps -o lstart`)는 Windows에서 생략하고 pid만 쓴다.
- **앱 socket**: Windows에서는 `app.sock`·`control.sock` 대신 named pipe 두 개를 쓴다. `runtime.json`·`conversation-runtime.json`의 `socket` 필드에 pipe 경로를 적는다.
- **에이전트 setup**(관리자 권한이 필요 없게):
  - `%LOCALAPPDATA%\doan\bin\doan.cmd`를 둔다. 이 파일은 설치 폴더의 `resources\bin\doan.exe`를 부른다. 업데이트로 설치 폴더가 바뀌어도 이름이 같도록 shim을 쓴다.
  - `%LOCALAPPDATA%\doan\bin`을 사용자 PATH(`HKCU\Environment\Path`)에 추가하고 `WM_SETTINGCHANGE`를 알린다.
  - skill은 symlink 대신 directory junction으로 링크한다. junction은 관리자 권한이 필요 없다.
  - Codex rules와 Claude settings 병합은 macOS와 같다(경로만 `%USERPROFILE%` 기준).
  - "Applications에서 열었을 때만 setup" 조건은 Windows에서 "설치 폴더에서 실행됐을 때"로 바꾼다.
- **provider CLI 설치 안내**: `.command` 파일과 Terminal.app 대신 `.ps1` 파일을 새 PowerShell 창으로 연다. 각 provider의 Windows 공식 설치 명령을 쓴다(`irm … | iex`, 또는 Codex·Copilot은 npm/winget). 명령 문자열은 PoC로 확인한 뒤 고정한다.
- **로그인 브라우저 가로채기**:
  - `$BROWSER` hook은 `#!/bin/sh` 대신 `.cmd`로 만든다.
  - hook 경로에 `:`가 있으면 거부하는 검사(`manager.ts`)는 macOS 전용으로 바꾼다. Windows 경로에는 항상 `:`가 있다.
  - Antigravity의 `open` shim은 Windows에서 agy가 브라우저를 어떻게 여는지 PoC로 확인한 뒤 정한다.
- **창과 UI**:
  - `hiddenInset`과 traffic light 대신 `titleBarStyle: "hidden"` + `titleBarOverlay`를 쓴다. 창 버튼은 오른쪽 위, 왼쪽 traffic light 여백은 없앤다.
  - vibrancy는 끄고 불투명 배경을 쓴다. `opaqueFallback`과 같은 경로다.
  - 앱 메뉴는 창 메뉴로 바꾸고 `autoHideMenuBar`를 쓴다(Alt로 보임). accelerator는 이미 `CmdOrCtrl`이다.
  - renderer의 `metaKey` 판단은 플랫폼별 primary modifier로 바꾼다. ⌘⌥⇧ 표기는 Windows에서 `Ctrl+`, `Alt+`, `Shift+`로 쓴다. 표기 함수를 하나로 모은다.
  - "Show in Finder" 문구는 Windows에서 "Show in File Explorer"로 쓴다. Trash 문구는 "Recycle Bin"이다.
  - dock bounce는 `flashFrame`, dock icon은 overlay icon 또는 생략. 알림에는 `app.setAppUserModelId`를 쓰고, 설정 열기는 `ms-settings:notifications`로 한다.
  - 24시간제 판단(`AppleICUForce24HourTime`)은 Windows에서 locale 기본값으로 한다.
- **deep link**: Windows에서는 `second-instance`의 argv와 첫 실행 argv에서 `doan://`을 읽는다. NSIS가 protocol을 등록한다.
- **자동 업데이트**: `MacUpdater` 하위 클래스와 같은 모양의 `NsisUpdater` 경로를 둔다. feed는 같은 GitHub Releases의 `latest.yml`이다. 미서명이므로 `publisherName`은 두지 않는다. 업데이트 자격(eligibility)은 "설치 폴더에서 실행됨"으로 판단한다.
- **node-pty**: Windows prebuild(ConPTY)를 쓰고, darwin `spawn-helper` chmod 처리는 macOS 전용으로 둔다.

### 패키징과 배포

- `app/package.json` `build`에 `win`(nsis, x64, `.ico`)과 `nsis` 블록을 추가한다. per-user 설치(`perMachine: false`), `oneClick: false`, 설치 경로는 `%LOCALAPPDATA%\Programs\Doan`이다. `extraResources`는 `doan.exe`를 `bin/doan.exe`로 넣는다.
- `app/scripts/package.mjs`에 Windows 대상을 추가한다. `GOOS=windows GOARCH=amd64`로 `doan.exe`를 만들고 `electron-builder --win nsis --x64`를 실행한다. 이 Mac에서 cross-build로 돌린다(PoC 1).
- `.github/workflows/release.yml`: macOS runner에서 Windows NSIS도 cross-build해서 자산에 더한다. 자산 이름은 `Doan-windows-x64-setup.exe`(버전 없이, `releases/latest/download/` 링크를 고정하기 위해), `.blockmap`, `latest.yml`이다. `releaseChecks.mjs`는 `latest.yml`의 sha512도 확인한다.
- app 아이콘: `.icon` → `.ico` 변환본을 `app/build/`에 둔다.

## 순수 함수로 뽑을 것 (`/tdd` 대상)

- `platform.ts`: `primaryModifier`, `shortcutLabel`, `fileManagerName`, `trashName`.
- `windowsPath.ts`: `mergeWindowsPath(env, hkcu, hklm)`, `pathextCandidates`, `resolveCmdShim(cmdText)` → `{ command, args } | null`, `cmdQuote(args)`.
- `agentSetup`: `windowsSetupPlan(localAppData, userProfile)`(shim, PATH 항목, junction 대상), `addToUserPath(current, dir)`.
- `update`: `windowsUpdateAsset(version)`, Windows 업데이트 자격 판단.
- `runtime`: `pipeName(random)`, runtime.json `socket` 검사(POSIX 절대 경로 또는 `\\.\pipe\`).
- Go: `runtimePath`(Windows 분기), `windowsBundle(exePath)`, `psQuote`.

## 형식 변경

- `schema/runtime.v1.schema.json`의 `socket.pattern`을 `^/`에서 `^(/|\\\\\.\\pipe\\)`로 넓힌다. macOS의 모양은 그대로라 `v`는 올리지 않는다. 바꾸는 것은 "the app is macOS-only" 주석이다. 다만 옛 CLI가 새 패턴을 만나는 일은 Windows에서만 생기고, Windows에는 옛 CLI가 없다.
- fixture: `schema/fixtures/`에 pipe 경로를 쓴 runtime fixture를 하나 더한다. TS와 Go가 둘 다 읽는다.
- app-socket 메시지 형식은 바뀌지 않는다.

## Conventions 영향

없다. canvas 규칙, `doan check` 규칙, skill 내용은 바뀌지 않는다. skill 안의 명령 예시가 POSIX 셸을 전제한 부분이 있는지는 PoC 4에서 확인한다.

## 결정 영향

- **fence**(ARCHITECTURE §7 'Fence', PRODUCT의 userData 보호 문장): macOS에서는 그대로이고, Windows에서는 fence가 없다는 한계를 같은 자리에 적는다.
- **배포**(PRODUCT §2, ARCHITECTURE §9): Windows x64 미서명 NSIS와 자동 업데이트를 더한다.
- **Keychain 전제**(ARCHITECTURE §7 'Agent authentication'): Windows에서 Claude와 Codex 자격 증명은 profile 파일에 둔다.
- **git 명령**(PRODUCT §3 Out of scope 6): 바뀌지 않는다. Windows에서도 clone과 `git init` 예외만 있다.

## PoC 의존 (먼저 확인)

1. electron-builder 26.18.0이 이 Mac에서 wine 없이 Windows x64 NSIS 설치 파일을 만드는가. exe 아이콘과 버전 정보도 들어가는가.
2. Go CLI가 `os.OpenFile`로 Node named pipe에 붙어 한 줄 요청과 응답을 주고받는가. Windows PC에서 확인한다.
3. provider CLI의 Windows 설치 명령, `.cmd` shim 해석, `HOME`/`USERPROFILE` 격리, Claude `.credentials.json`, Codex `file` 저장소가 실제로 동작하는가. Windows PC에서 확인한다.
4. agy가 Windows에서 로그인 링크를 여는 방법, 그리고 Claude와 Codex의 `$BROWSER` `.cmd` hook을 따르는지.
5. Codex Windows sandbox가 Full access가 아닌 모드에서 Doan의 turn 권한(`sandboxPolicy`)으로 돈다는 것.

PoC 2–5는 Windows PC가 있어야 한다. 사용자가 Windows에서 돌릴 PoC 스크립트를 `.scratch/windows-port/`에 만들어 넘긴다.

## postmortem에서 가져온 함정

- 2026-10 "parent-segment regex treated both slash and backslash as separators": 경로 거부 규칙에 Windows 의미를 섞으면 macOS의 합법적인 파일 이름을 거부한다. Windows 분기는 실제 플랫폼의 구분자만 쓰고, 경로 거부 fixture는 플랫폼별 합법 이름 fixture와 짝을 지운다.
- 2026-10 "A send right after turn.done was refused as busy until the previous process group was gone": process group 종료 판단을 Windows에서 약하게 바꿀 때, 끝나지 않은 그룹 때문에 send가 막히지 않게 `taskkill` 뒤 루트 종료로 판단한다.
- 2026-10 login: "the generic login path assumed the printed URL is the sign-in link and that the CLI opens nothing itself". Windows 로그인 hook도 provider마다 PoC에서 가짜 브라우저로 먼저 확인한다.
- 2026-11 fence 항목들: macOS fence 규칙은 이번에 건드리지 않는다. Windows 분기가 macOS의 fence 생성을 우회하지 않도록, fence 생략은 `platform.ts`의 Windows 판단 한 곳에서만 일어나게 한다.

## 한계

- Windows에서는 fence가 없다. 에이전트가 userData, vault, `runtime.json`(전체 token)을 읽을 수 있다.
- 미서명이라 SmartScreen 경고가 뜬다. 업데이트 파일도 서명 검증 없이 sha512만 확인한다.
- process 트리 종료는 `taskkill /T` 기준이다. 부모를 벗어난 후손은 놓칠 수 있다.
- `O_NOFOLLOW` 대체(Lstat 후 open)에는 경쟁 조건이 남는다.
- Windows에서는 테스트를 CI로 돌리지 않는다. 실기 확인은 사용자 PC의 `/runtime-test` 체크리스트에 기댄다.
