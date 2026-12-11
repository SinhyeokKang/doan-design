# windows-port — design

## 결정 (사용자 확인)

- **타깃과 배포**:
  - Windows x64 하나를 타깃으로 한다.
  - 1차 배포는 미서명 NSIS 설치 파일이다. 자동 업데이트(NsisUpdater + `latest.yml`)도 1차 범위에 넣는다.
  - 빌드는 이 Mac에서 cross-build로 끝까지 한다(PoC 1 통과). 실기 검증은 사용자의 Windows PC에서 한다.
- **대화와 provider**:
  - Windows에서는 fence 없이 다섯 provider 대화를 모두 허용한다. 에이전트가 userData와 vault를 읽을 수 있다는 점은 한계로 적는다.
  - 실기 확인은 다섯 provider 모두 한다.
  - npm으로 설치한 Claude Code(`claude.cmd`)만 있으면 Doan이 native installer 설치를 안내한다. 이 안내에는 기존 설치 흐름과 같은 Install 버튼이 있다. native `claude.exe`는 npm 설치와 나란히 깔리므로 사용자에게 기존 설치를 지우라고 하지 않는다. Doan은 native `claude.exe`를 우선해서 쓴다.
- **일정**: 2–3일. 일정보다 완성도를 우선한다.
- **범위로 되돌린 것**: Windows 테스트 CI job(gate 아님), pipe 소유자 확인, `doan init` 대화형, 제거 때 PATH와 junction 정리.
- **창 상단과 메뉴**:
  - 창 상단은 앱 header를 유지하고, 창 버튼(최소화·최대화·닫기)을 오른쪽 위에 겹친다(`titleBarOverlay`).
  - 메뉴는 header 왼쪽의 메뉴 버튼과 F10으로 연다. Alt만 누르면 아무 일도 없다.
  - Windows에서는 X(Alt+F4, Ctrl+W)가 Quit Doan과 같다.
- **첨부**: 첨부 버튼은 파일 대화상자를 연다. 폴더는 composer에 끌어다 놓아 첨부한다.
- **`/verify`**: `GOOS=windows go vet ./...`를 넣는다.
- **실기 확인 환경**:
  - 사용자 본인의 Windows 계정에서 한다(이번에만 실제 상태 규칙의 예외). 끝나면 F의 정리 절차로 PATH, junction, 로그인을 지운다.
  - 자동 업데이트는 로컬 generic feed로 확인한다.

- **Windows chrome draft**: `.doan/canvases/00-upcoming/windows-chrome.html`(canvas id `windows-chrome`)이 창, overlay, 메뉴, 표기, 문구, prototype window의 원본이다. 아래 '창과 메뉴'·'키 입력과 표기'·'문구'와 다르면 draft를 따른다. 문구 대상 전체는 frame 09다.
  - 960–약 1169 px에서 업데이트가 있으면 Update 버튼을 32×32 아이콘("Restart to Update")으로 접는다. 접힌 usage + 전체 버튼이 tab capsule 앞에 8 px 미만을 남길 때다. 재시작 중에는 14 px spinner, disabled, "Restarting"이다.
  - prototype window는 최소 폭 360을 두고, 약 498 px 아래에서 Reload와 오른쪽 묶음을 More 메뉴로 옮긴다(`fit.ts`도 같은 폭). 대화 badge는 More 버튼과 메뉴 항목에 둔다.
  - Windows에서만 usage ring이 1238 px에서 +3으로 접히는 것은 기존 규칙대로다.
  - Settings…는 File 메뉴에 둔다. ≡ 버튼은 전체 화면, prototype window, 첫 실행에서도 x16에 둔다(`.traffic-space`의 `aria-hidden`을 뺀다).
  - 창 버튼 overlay 색은 지금 화면의 surface를 따른다(Welcome은 `--surface-panel`).
  - Zoom 메뉴는 min-width 184px, width max-content다. "Close Window Ctrl+W"는 Windows 메인 창에서 Quit과 같다.
  - Project Settings의 "Add file or folder" 버튼은 이름이 그대로이고, Windows에서는 누르면 "File…"과 "Folder…" 메뉴를 연다. 각 항목이 맞는 대화상자를 연다. macOS는 합친 대화상자 그대로다.
  - `env(titlebar-area-*)`에는 fallback을 둔다. 없으면 macOS에서 calc가 무효가 되어 header 여백이 사라진다. 전체 화면 여백 0은 `:root[data-fullscreen]` 규칙으로 둔다.

## 원칙

- **플랫폼 분기는 한 곳에 모은다.**
  - main의 플랫폼 판단은 `app/src/main/platform.ts`(신규)가 맡는다.
  - renderer와 main이 함께 쓰는 순수 함수(단축키 표기, primary modifier, 기기와 파일 관리자 이름)는 공용 순수 모듈에 둔다. 예: `app/src/shared/platformLabels.ts`. 위치는 배치 B가 기존 공용 모듈 관례를 따라 정한다.
  - renderer는 플랫폼 값을 preload로 받는다. renderer는 main 모듈을 import할 수 없다.
  - Go는 build tag 파일(`//go:build windows`, `//go:build !windows`)로 나눈다. 이름만 `_unix`인 파일(`cli/internal/cli/export_unix.go`)은 build constraint가 아니어서 Windows에서도 컴파일되므로 tag를 명시한다. `os.SameFile`, `os.UserConfigDir`처럼 표준 라이브러리가 두 플랫폼을 함께 다루면 분기하지 않는다.
- **macOS 경로는 그대로 둔다.** Windows 분기를 더하는 방식으로만 고친다. fence 생략은 `platform.ts`의 Windows 판단 한 곳에서만 일어난다. darwin에서는 fence가 만들어진다는 것을 테스트로 고정한다.
- **Windows 경로는 순수 함수로 뽑아** macOS에서 단위 테스트로 고정한다(아래 '`/tdd` 대상').

## 영향 범위

### CLI (Go)

- **unix 전용 호출을 build tag로 나눈다.**
  - 대상:
    - `unix.Access`: `repo/gitinit.go`, `repo/storage.go`, `cli/storage.go`
    - `unix.Open` + `O_NOFOLLOW`/`O_DIRECTORY`/`O_NONBLOCK`: `repo/remotes.go:200`, `repo/storage.go:102`, `repo/storage_write.go:47`, `export/resolve.go:110`
    - `syscall.Flock`: `repo/source_io.go:139`
    - `syscall.O_NOFOLLOW`: `cli/export_unix.go`
  - Windows 대응:
    - 실행·쓰기 가능 검사는 `os.Stat`과 확장자로 한다.
    - `O_NOFOLLOW`는 `Lstat`으로 reparse point를 거부한 뒤 연다. 경쟁 조건은 한계로 둔다.
    - `Flock`은 Windows에서 lock 파일에 `x/sys/windows`의 `LockFileEx`를 건다. 디렉터리 handle의 `LockFileEx`는 모든 변형이 `ERROR_INVALID_PARAMETER`(87)로 실패했다(PoC 2).
- **`ClaimedGit.Owns`**(`repo/gitinit.go:150,163`): dev/ino 비교를 `os.SameFile`로 바꾼다. 두 플랫폼에서 같이 동작하므로 분기하지 않는다. 이렇게 하지 않으면 Windows에서 `git init`(PRODUCT §3 Out of scope 6의 예외)이 항상 실패한다.
- **runtime.json 위치**: `os.UserConfigDir()`/`doan/runtime.json`. macOS에서는 지금과 같은 경로이고, Windows에서는 `%APPDATA%\doan`이 된다. `DOAN_RUNTIME` override는 그대로 둔다.
- **앱 연결**(ARCHITECTURE §4 Connection contract 유지):
  - `windows.CreateFile(…, FILE_FLAG_OVERLAPPED)`로 pipe를 열고 `os.NewFile`로 감싼다. 이렇게 연 handle은 deadline을 지원하므로, 이를 `net.Conn` adapter로 바꿔 2초 deadline을 지킨다.
  - `ERROR_PIPE_BUSY`이면 `WaitNamedPipe`로 기다린다.
  - pipe에는 half-close가 없다. `control.go`의 `CloseWrite`는 `*net.UnixConn`일 때만 하고, pipe는 stdin이 EOF면 연결을 닫는다.
  - `socket.go`의 uid 검사는 Windows에서 pipe 소유자 SID 확인(`GetSecurityInfo`)으로 바꾼다. 확인 대상은 "현재 사용자 소유"이고, ARCHITECTURE §4의 '이 사용자의 socket' 규칙을 Windows에서도 지킨다.
  - Windows errno 판정: `onboarding.go:309`의 `ENOENT`/`ECONNREFUSED` 판정에 pipe 오류(`ERROR_FILE_NOT_FOUND`, `ERROR_PIPE_BUSY`)를 더한다. 이렇게 하지 않으면 stale runtime 판정이 항상 false다.
  - control proxy(`control.go:47-58`): stdin이 EOF여도 응답 복사가 끝날 때까지 연결을 유지한다.
- **`ownBundle`과 앱 실행**:
  - Windows 레이아웃은 `<install>\Doan.exe`와 `<install>\resources\bin\doan.exe`다.
  - CLI는 자기 위치에서 `..\..\Doan.exe`를 찾아 직접 실행한다. `/usr/bin/open` 경로는 macOS 전용으로 둔다.
- **git 탐색**: Windows에서는 PATH의 `git.exe`를 쓴다. Xcode CLT shim 검사는 macOS 전용이다.
- **skill의 onboarding 줄**(`skill.go:47`, `onboarding.go:560` `shellQuote`):
  - Windows에서는 `/` 구분자 경로(`C:/Users/.../doan.exe`)를 쓴다. 이 형식은 Git Bash와 PowerShell이 둘 다 실행한다.
  - 공백이 있으면 두 셸 모두에서 동작하는 따옴표 형식을 순수 함수 하나로 만든다. 그런 형식을 만들 수 없으면 PowerShell `&` 형식을 쓰고 Git Bash는 한계로 적는다.
- **경로 출력**: format으로 나가는 repo 상대 경로는 모두 `filepath.ToSlash`를 거친다. 배치 A가 `filepath.Rel` 사용처를 점검한다.
- **대화형 질문**: Windows에서는 `x/sys/windows`의 `GetConsoleMode`로 terminal을 판정한다(`terminal_windows.go`). 그러면 `doan init`의 대화형 질문이 Windows 콘솔에서도 동작한다.
- **render 출력 폴더 검사**(`render_output.go:93,118`): `ownedBy`와 `Perm()&0022` 검사는 Windows에서 소유자 SID 확인으로 바꾼다. 이렇게 하지 않으면 render 출력 폴더가 항상 거부된다.
- **환경 변수**(`gitinit.go:97`, `onboarding.go:530`): 자식 프로세스 환경 allowlist에 Windows 필수 변수를 더한다(아래 App '자식 환경'과 같은 목록).
- **deep link root**(`work_rules.go:192`): Windows root는 `C:/…` 형식(`/` 구분자)으로 링크에 넣는다. 앱의 `deepLinks.ts`가 같은 형식을 받는다.

### App (Electron + TS)

- **canvas serve**(ARCHITECTURE §3 serving scope):
  - `serve/path.ts`의 `relInside` 등 경로 포함 검사는 Windows에서 `path.win32` 기준으로 비교한다. 드라이브 문자와 대소문자는 구분하지 않는다. 결과 rel은 `/`로 바꾼다.
  - `schema/fixtures/serve-withheld/cases.json`에 Windows 케이스를 더한다: ADS `a.html::$DATA`, 끝의 점·공백(`.git.`), 8.3 이름(`GIT~1`).
  - postmortem 2026-10(구분자 regex)에 따라 macOS의 합법적인 이름 fixture와 짝을 지운다. macOS 규칙은 바꾸지 않는다.
- **POSIX 절대경로 가정 정리**: `/`로 시작해야 절대경로로 보거나 `posix.*`로 경로를 다루는 곳을 플랫폼 경로 함수로 바꾼다. 이 경로들은 Windows에서 모두 실패한다.
  - 대화 저장소: `conversation/sessions.ts:70` `absolutePath`. `io.ts:9`, `store.ts`, `drafts.ts`가 쓴다. 고치지 않으면 대화 전체가 `session_unavailable`이 된다.
  - profile 경로: `agentAuth/environment.ts:14`. 고치지 않으면 모든 provider가 `invalid_profile_dir`이 된다.
  - 내보내기: `canvasExport.ts:333-344` `posix.resolve`.
  - 에이전트가 보고한 경로: `conversation/transport.ts:177,283`, `acp.ts:278`, `handoff.ts:132-149`. 고치지 않으면 `insideDesign`이 항상 false다.
  - 나머지: `source.ts:24`, `storage.ts:48`, `canvasTrash.ts:73`, `watch.ts:165,371`, `agentSetup/swap.ts:16`, `serve/server.ts:94`.
  - 배치 B가 `startsWith("/")`, `posix.`, `split("/")`, `` `${…}/` `` 경로 조립을 grep해 목록을 확정한다. 남은 줄은 macOS 전용이거나 URL·rel 경로여야 한다.
- **자식 환경**(`agentAuth/environment.ts:10,27`, `prepare.ts:222`):
  - allowlist에 Windows 필수 변수를 더한다: `SystemRoot`, `ComSpec`, `PATHEXT`, `TEMP`/`TMP`, `APPDATA`, `LOCALAPPDATA`, `USERPROFILE`, `USERNAME`.
  - Windows의 PATH 키는 `Path`이고 대소문자를 구분하지 않는다. 환경 객체에서 PATH를 읽고 쓰는 것은 키 정규화 함수 하나로 한다. 그래야 `PATH`와 `Path`가 둘 다 생기지 않는다.
- **deep link**(`deepLinks.ts:22`): Windows root(`C:/…`, `/` 구분자)를 받는다. macOS 규칙(`/`로 시작, `\` 거부)은 그대로 둔다. 형식은 Go `work_rules.go`와 맞춘다.
- **프로젝트 이름 표시**: `split("/")`로 이름을 뽑는 renderer 코드는 플랫폼 basename 함수로 바꾼다. 대상은 `App.tsx:3693`, `projectStep.ts:112`, `Onboarding.tsx:249,345`, `homeCards.ts:99`, `projectRow.ts:2`, `agentIndicator.ts:103`, `threadItems.ts:93-155`다.
- **macOS fence는 fail-closed로**: 지금 fence는 선택값이라(`manager.ts:769`, `usageRead.ts:215`의 `options.fence ? … : 무fence`), `index.ts:1231,1268,1291`의 주입이 빠지면 macOS에서 fence 없이 돈다. darwin에서 fence가 없으면 실행을 거부하는 검사를 실행 지점에 둔다. 이 연결을 확인하는 테스트는 D4에 둔다. Windows 판단만 fence를 생략할 수 있다.
- **fence**: Windows에서는 `FenceSetup`을 만들지 않는다.
  - 대화, 로그인, 사용량 읽기, MCP 명령, 버전 확인이 모두 fence 없이 돈다: `prepare.ts`, `manager.ts`, `usageRead.ts`, `mcpConnectors/service.ts`, `index.ts` 연결부.
  - Codex는 mechanism이 없는 경로(`codexPermission`, sandboxPolicy)를 탄다. 그래서 Full access가 아닌 모드는 Codex 자체의 Windows sandbox에 맡긴다(PoC 5).
- **CLI 위치와 판정**:
  - `cli.ts:20`은 Windows에서 `resources\bin\doan.exe`를 쓴다.
  - `prepare.ts:146`의 `basename(cli) !== "doan"` 검사는 Windows에서 `doan.exe`를 받는다.
- **PATH 구분자**: `:`로 PATH를 잇거나 나누는 곳은 `path.delimiter`로 바꾼다. 대상은 `prepare.ts:222`, `manager.ts:296`·`:591`, `agentSetup/plan.ts:43`, `onboarding/states.ts:25`, `agentSetup/runner.ts:49`다. `manager.ts`의 hook 경로 거부 검사는 `:` 대신 `path.delimiter`가 들어 있는지를 본다.
- **자격 증명**:
  - Claude: Windows Claude Code의 정상 저장소는 `.credentials.json`이다. Windows에서는 profile 안의 이 파일을 정상 저장소로 본다. macOS의 "평문 fallback이면 실패" 규칙은 macOS 전용으로 둔다.
  - Codex: Windows에서는 `cli_auth_credentials_store="file"`, `mcp_oauth_credentials_store="file"`을 쓴다. keyring이 Windows에서 어디에 저장되는지 확인하지 못했고, profile 안에 두는 편이 단순하다.
  - Grok, Antigravity, Copilot: vault를 그대로 쓴다. `safeStorage`는 Windows에서 DPAPI다.
  - Keychain 허용 안내 문구(`agentAuthView.ts:60`, `mcpConnectorsView.ts:82`, `onboarding/operations.ts:32`)는 Windows에서 "Try again" 계열로 바꾼다.
  - `HOME`으로 격리하는 provider에는 Windows에서 `USERPROFILE`도 같은 값으로 넣는다. Copilot에는 `COPILOT_HOME`을 넣는다.
- **Antigravity MCP 재사용**: Windows에서는 token 파일을 symlink 대신 turn 시작 때 복사한다. 파일 symlink는 관리자 권한이나 개발자 모드가 필요하다. 이 기능은 이미 turn 시작마다 동기화하므로 복사로 동작이 바뀌지 않는다. 판단은 배치 C가 코드에서 확인한다.
- **실행 파일 탐색과 환경**:
  - login shell probe 대신 현재 환경 PATH와 레지스트리 PATH(`HKCU\Environment`, `HKLM\...\Session Manager\Environment`)를 합친다. `REG_EXPAND_SZ`는 확장한다. 앱이 켜진 뒤 설치한 CLI도 찾기 위해서다.
  - 후보는 PATHEXT(`.exe`, `.cmd`, `.bat`) 순으로 고른다.
  - `.cmd`/`.bat` shim(npm으로 설치한 `codex`, `copilot`)은 Node가 `shell: false`로 spawn하지 못한다(CVE-2024-27980 수정 이후 EINVAL). 그래서 shim이 가리키는 `node <script>`나 함께 깔린 `.exe`를 찾아 직접 실행한다. 찾지 못하면 `cmd.exe /d /s /c`로 감싸고 인자를 escape한다.
  - `launchctl getenv`, launchd 변수 allowlist는 macOS 전용으로 둔다.
- **spawn 옵션**:
  - `platform.ts`의 spawn 옵션 하나로 모은다. Windows에서는 `windowsHide: true`, `detached: false`다. 이렇게 하지 않으면 spawn마다 콘솔 창이 뜬다.
  - 대상: `runners.ts:152,484`, `acpRunner.ts:47`, `manager.ts:943`, `usageRead.ts:217`, `clone.ts:76`, `process.ts`.
- **process group**:
  - Windows 종료는 정상 종료를 먼저 요청한다(stdin 닫기나 SDK interrupt). 시한이 지나면 `taskkill /PID <pid> /T /F`로 끝낸다. macOS의 SIGTERM 후 저장 동작(`process.ts:5`)을 Windows에서도 지키기 위해서다.
  - 소유 그룹이 끝났는지는 루트 pid 종료와 `taskkill` 결과로 판단한다.
  - process identity(`io.ts:44`)는 Windows에서 프로세스 생성 시각으로 한다. pid만 쓰면 재사용된 pid의 트리를 끝낼 수 있다. 생성 시각은 PowerShell `Get-CimInstance Win32_Process`(`-NoProfile`, progress 끔)로 읽는다. 한 번에 0.9–2.1초가 걸려서 spawn마다 읽지 않는다. 트리를 끝내기 전에 소유를 증명해야 할 때만 pid를 모아 한 번에 읽는다(PoC 2, `wmic`은 없다).
  - postmortem 2026-10(send right after turn.done refused as busy)에 따라, 끝나지 않은 후손 때문에 send가 막히지 않게 한다.
- **앱 socket**:
  - Windows에서는 named pipe 두 개(`\\.\pipe\doan-<32 hex>`, control용 하나 더)를 쓴다.
  - `index.ts:1522`의 `dirname(runtime.socket)` 계산과 `controlTransport.ts`의 `chmod`/`unlinkSync`는 Windows에서 pipe 이름 기준으로 분기한다.
  - `runtime.json`과 `conversation-runtime.json`의 `socket` 필드에 pipe 이름을 적는다.
- **에이전트 setup**(관리자 권한 없이):
  - 설치 폴더의 `resources\bin`을 사용자 PATH(`HKCU\Environment\Path`)에 바로 넣고 `WM_SETTINGCHANGE`를 알린다.
    - NSIS per-user 설치는 업데이트해도 같은 경로에 덮어쓰므로 shim이 필요 없다.
    - `doan.exe`는 cmd, PowerShell, Git Bash가 모두 찾는다.
    - PATH는 expand하지 않은 원래 값을 읽고 `REG_EXPAND_SZ`를 유지한다. `setx`는 1024자에서 잘리므로 쓰지 않는다.
    - `[Environment]::SetEnvironmentVariable(…, 'User')`는 `REG_EXPAND_SZ`를 `REG_SZ`로 바꾸므로 쓰지 않는다. 레지스트리 값을 직접 쓰고 종류(ExpandString)를 유지한다. `reg.exe` 출력은 CP949로 decode하고, PowerShell 자식은 출력 인코딩을 UTF-8로 지정한다. `WM_SETTINGCHANGE`는 PowerShell `Add-Type`의 `SendMessageTimeout`으로 알린다. Explorer에서 띄운 프로세스가 새 항목을 봤다(PoC 2).
  - **제거 때 정리**: NSIS 제거 단계(`customUnInstall`)에서 사용자 PATH 항목과 Doan이 만든 skill junction을 지운다. NSIS 제거 훅은 업데이트 때도 돌기 때문에, 업데이트(`${isUpdated}`)일 때는 건너뛴다. 지울 대상은 Doan이 만든 것으로 판정된 항목뿐이다. 판정은 setup 계획의 함수와 같은 규칙을 쓴다.
  - skill은 directory junction으로 링크한다. junction은 관리자 권한이 필요 없다. `agentSetup/swap.ts:26,40`의 `symlinkSync`는 Windows에서 type `'junction'`을 넘긴다. 넘기지 않으면 권한이 필요한 디렉터리 symlink가 된다. junction은 관리자 권한 없이 한글·공백 경로에서도 만들어진다. type 없는 `symlinkSync`는 EPERM이다. junction의 `lstat().isSymbolicLink()`는 true, `isDirectory()`는 false, `readlinkSync`는 대상을 그대로(끝 `\` 없이) 돌려준다. `renameSync`는 링크를 유지하고 `unlinkSync`는 링크만 지운다(PoC 2).
  - Codex rules와 Claude settings 병합은 macOS와 같다. 경로만 `%USERPROFILE%` 기준이다.
  - "Applications에서 열었을 때만 setup" 조건은 Windows에서 "설치 폴더(`%LOCALAPPDATA%\Programs\doan-app`)에서 실행됨"으로 바꾼다. 이 판단은 업데이트 자격과 같은 함수를 쓴다.
  - setup 실패 문구(`agentSetup/notice.ts`)는 Windows용 사유 두 개를 새로 둔다:
    - 설치 위치에서 실행되지 않음: "Install Doan with the setup file, then open it from the Start menu."
    - 사용자 PATH 쓰기 실패: PowerShell 한 줄 명령을 `command`로 준다.
  - 경로는 `~`로 줄이지 않고 전체 경로로 보여준다.
  - Doan이 PATH 항목을 추가한 실행에서만 About에 한 줄을 둔다: "To use `doan` in a terminal that was already open, open a new one." README에도 같은 내용을 적는다.
- **Claude Code 설치 형태**: Agent SDK의 `pathToClaudeCodeExecutable`(`runners.ts:467`)에는 실행 파일 하나만 넘길 수 있어서, `.cmd` shim은 쓰지 못한다. Windows에서는 native `claude.exe`를 찾는다(PATH와 native installer 기본 위치). npm `claude.cmd`만 있으면 상태를 "native 설치 필요"로 보이고, 기존 설치 흐름의 Install 버튼으로 native installer를 연다. 문구는 기존 설치를 지우라고 하지 않는다. native 설치가 npm 설치와 나란히 깔리기 때문이다.
- **provider CLI 설치 안내**:
  - `.command` + Terminal.app 대신 `.ps1`을 `powershell.exe -NoProfile -ExecutionPolicy Bypass -NoExit -File <ps1>`로 새 창에서 연다.
  - 문구는 "PowerShell", "Enter", "Ctrl+C"로 바꾼다(`installCommand.ts:51`, `agentAuthView.ts:125,128`). 실패 상태는 "Couldn’t open PowerShell…"이다.
  - 설치 명령(PoC 3): Claude `irm https://claude.ai/install.ps1 | iex`, Codex `irm https://chatgpt.com/codex/install.ps1 | iex`, Antigravity `irm https://antigravity.google/cli/install.ps1 | iex`, Grok `irm https://x.ai/cli/install.ps1 | iex`(stable channel, macOS의 `install.sh`와 같은 줄. PoC PC는 unified 스크립트를 써서 Grok Build 2.0.15가 깔렸다), Copilot `winget install GitHub.Copilot`.
  - 다섯 provider의 공식 설치는 모두 `.exe`다. Claude native 설치(`%USERPROFILE%\.local\bin\claude.exe`)는 사용자 PATH에 들어가지 않으므로 탐색은 native 설치 위치도 본다. 나머지 위치: Codex `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`, agy `%LOCALAPPDATA%\agy\bin`, grok `%USERPROFILE%\.grok\bin`, copilot `WinGet\Packages\GitHub.Copilot_…`. `.cmd` shim 경로는 npm 설치용으로 남기지만 실기 증거는 없다.
- **로그인 브라우저 가로채기**: `$BROWSER` hook은 `.cmd`로 만든다. hook과 경로의 한글·공백은 `%LOCALAPPDATA%` 같은 변수 참조로 피한다. Claude는 `$BROWSER` hook을 부른다(`.cmd`, `.exe` 둘 다). 넘기는 URL은 출력된 것과 다르지만 온전하다. Codex는 Windows에서 `$BROWSER`를 부르지 않고 `rundll32`로 기본 브라우저를 연다. 그래서 Codex 로그인 링크는 hook으로 받을 수 없다(PoC 4). Antigravity, Grok, Copilot의 로그인 링크는 F에서 확인한다.
- **창과 메뉴**:
  - `titleBarStyle: "hidden"` + `titleBarOverlay`로 overlay 높이를 header(`--size-chrome`)에 맞춘다. 테마가 바뀌면 `setTitleBarOverlay`로 색을 바꾼다.
  - header, prototype window header, 첫 실행 `.ob-chrome`에는 오른쪽 여백을 둔다. 여백은 `calc(100vw - env(titlebar-area-x) - env(titlebar-area-width))`다. `env(titlebar-area-width)`는 창 버튼을 뺀 영역의 폭이다. 전체 화면에서는 여백이 없다.
  - 왼쪽 traffic light 여백 자리에 메뉴 버튼(≡)을 두고, 누르거나 F10을 누르면 같은 메뉴 template을 `Menu.popup`으로 연다.
  - 메뉴는 Windows 관례로 다시 묶는다. File … Exit, Help › About / Check for Updates…로 두고, services/hide/speech/windowMenu role은 뺀다.
  - vibrancy는 끄고 불투명 배경을 쓴다(`opaqueFallback`과 같은 경로).
  - 창 닫기(X, Alt+F4, Ctrl+W)는 Quit과 같다. 돌고 있는 대화가 있으면 Quit의 확인을 그대로 거친다.
- **키 입력과 표기**:
  - primary modifier는 플랫폼별로 둔다(macOS ⌘, Windows Ctrl).
  - Ctrl-click을 secondary press로 보는 규칙(`CanvasController.ts:2287`, `main/canvasScript.ts:2281`)은 macOS에서만 쓴다. `main/canvasScript.ts`와 `prototypeScript.ts`의 `metaKey`도 primary modifier로 바꾼다.
  - Windows에서는 Ctrl+Backspace/Delete를 단어 삭제로 쓴다(`chipField.ts:431-433`). emacs 키(Ctrl+H/D 등)는 macOS에서만 쓴다.
  - 표기는 `shortcutLabel` 하나로 모은다. 대상:
    - `zoomControl.ts:22-24,42-43`
    - `FindBar.tsx:176-177`(`aria-keyshortcuts`도 `Control`)
    - `DockedComposer.tsx:914`
    - `CanvasTools.tsx:57`
    - `CanvasHeader.tsx:58`
    - `ShellSidebar.tsx:1006`(⌥L → Alt+L)
    - `App.tsx:3749`
    - `frameDrawer.ts:6`
    - 배치 D가 `⌘`, `⌥`, `⇧`, `metaKey`를 grep해 나머지도 찾는다.
- **문구** (`clarify` preset을 읽고 쓴다):
  - "this Mac"/"your Mac" → `deviceName`("this PC"). 25곳이다(`Onboarding.tsx`, `homeComposer.ts:137`, `dockedRules.ts:187`, `storageRules.ts:8` 등).
  - Show in Finder → Show in File Explorer: `App.tsx:1944,2004`, `PrototypeWindow.tsx:396`, `homeCards.ts:48`, `ShellSidebar.tsx:897`.
  - Trash → Recycle Bin: `canvasRowMessages.ts:11`, `CanvasTrashDialog.tsx:13,49`, `ShellSidebar.tsx:264`, `ControlBatchDialog.tsx:24`.
  - System Settings → Settings › System › Notifications("Open Notification Settings", `ms-settings:notifications`): `SettingsNotifications.tsx:14-16,83,86`.
  - Applications 폴더: `update/view.ts:47`.
  - 에이전트용 도구 설명 `controlTools.ts:636`도 바꾼다. 바꾸면 `/control-eval` 대상이다.
- **기타 OS 연결**:
  - dock bounce는 `flashFrame`으로 바꾼다. dock icon은 Windows에서 생략한다.
  - 알림: `app.setAppUserModelId("design.doan.app")`. NSIS 바로가기의 `build.appId`와 같은 상수를 쓴다. 값이 다르면 toast가 조용히 실패하고, 5초 무응답이라 "sent"로 보인다.
  - 알림 클릭(F-ATT-7): Windows는 toast가 Action Center로 넘어갈 때(`timedOut`)도 `close`를 보낸다. 그때 참조를 놓으면 Notification이 수거되고, Electron이 toast의 `Activated` 처리기를 떼어 Action Center 클릭이 `click`을 내지 못한다. 그래서 대화당 알림 하나를 `close` 뒤에도 붙잡는다(`notifyService.ts`). 클릭은 Windows 포커스 경로(`focusOnLaunch`: focus, 1초 뒤 못 받으면 `flashFrame`)로 창을 올린다.
  - 한계: 객체가 없는 toast(이전 실행이 띄운 것 등)는 `Notification.handleActivation`만 받는다. 기본 toast는 본문 클릭 인자가 비어 있어 대화를 알 수 없으므로 창만 앞으로 온다. Doan이 꺼진 뒤 누른 toast는 Electron의 COM activator가 앱을 띄우는 경로이고, 대화 열기는 범위 밖이다(Windows에서 미확인). 버튼(`actions`)이 없는 알림이라 `action`은 오지 않는다.
  - 24시간제 판단은 Windows에서 locale 기본값을 쓴다. `NSApplicationDidHide` 같은 macOS 이벤트는 Windows에서 등록하지 않는다.
- **첨부와 추가 대화상자**: Windows에서 첨부 버튼은 `openFile` + `multiSelections` 대화상자를 연다. 폴더는 끌어다 놓아 첨부한다. `index.ts:2033` "Add File or Folder"도 같다. `openFile`과 `openDirectory`를 함께 주면 Windows에서는 폴더 선택기만 뜬다(Electron dialog 문서, P2에서 확인). New Folder 버튼 끄기 옵션은 macOS 전용이다.
- **deep link**: Windows에서는 첫 실행 argv와 `second-instance` argv에서 `doan://`을 읽는다. NSIS가 protocol을 등록하는지 PoC 2에서 확인하고, 등록하지 않으면 런타임에 `setAsDefaultProtocolClient`를 부른다.
- **자동 업데이트**:
  - `NsisUpdater`를 쓰고 이벤트는 NsisUpdater 자체 이벤트(`update-downloaded`)를 듣는다. Windows에는 `nativeUpdater` staging 이벤트가 없다.
  - `StableAwareMacUpdater`의 prerelease 판단은 복사하지 않고 공용 함수로 뽑아 함께 쓴다.
  - 설치는 `quitAndInstall(true, true)`로 조용히 하고 다시 연다. X가 Quit이므로 "quit할 때 설치"도 성립한다.
  - 미서명이라 `publisherName`은 두지 않는다. 자격 판단은 "설치 폴더에서 실행됨"이다.
  - NSIS는 설치 전에 `$INSTDIR` 아래 프로세스를 모두 끝낸다(`app-builder-lib/templates/nsis/include/allowOnlyOneInstallerInstance.nsh:66,94`). 그래서 설치는 실패하지 않는다. 대신 터미널에서 돌던 `doan.exe`와 control proxy가 강제로 끝난다. 이것은 한계로 적고, 실기에서 확인한다.
- **node-pty**: Windows prebuild(ConPTY)를 쓴다. darwin `spawn-helper` chmod 처리는 macOS 전용이다. win32-x64 prebuild에는 `conpty`와 `winpty`가 함께 들어 있다. win32-arm64, darwin prebuild, `third_party/conpty`의 arm64 사본은 P1b 필터로 뺀다.

### 패키징과 배포

- `app/package.json` `build`:
  - `win`(nsis, x64, `app/resources/icon.ico`)과 `nsis` 블록을 추가한다. `app/build/`는 gitignore 대상이라 `.ico`는 `app/resources/`에 둔다.
  - `oneClick: true`, `perMachine: false`로 둔다. per-user 설치 경로는 `%LOCALAPPDATA%\Programs\doan-app`이다. electron-builder는 oneClick per-user 설치 폴더 이름을 package `name`으로 정한다. `oneClick: false`는 설치 모드 선택 페이지를 보여준다.
  - 플랫폼별 `extraResources`: darwin `doan`은 `mac.extraResources`로 옮기고, `doan.exe`는 `win.extraResources`에 넣는다.
  - `npmRebuild: false`(PoC 1). node-gyp는 win32 cross-compile을 못 한다. node-pty는 npm tarball의 win32-x64 prebuild를 그대로 쓴다.
- `app/scripts/package.mjs`에 Windows 대상을 추가한다. `GOOS=windows GOARCH=amd64`로 `doan.exe`를 만들고 `electron-builder --win nsis --x64`를 돌린다. 명령 이름은 배치 E가 정한다.
- `.github/workflows/release.yml`: macOS runner에서 Windows NSIS도 cross-build해 자산에 더한다.
  - 자산: `Doan-windows-x64-setup.exe`(`releases/latest/download/` 링크를 고정하려고 버전을 넣지 않는다), `.blockmap`, `latest.yml`.
  - `releaseChecks.mjs`는 `latest.yml`의 sha512를 확인한다.

## `/tdd` 대상 (순수 함수)

- **공용 표기 모듈**: `primaryModifier`, `shortcutLabel`, `deviceName`, `fileManagerName`, `trashName`, `isSecondaryPress(event, platform)`, 단어 삭제 키 판정.
- **`platform.ts`와 `windowsPath.ts`**:
  - `mergeWindowsPath(env, hkcu, hklm)`(`REG_EXPAND_SZ` 포함)
  - `pathextCandidates`
  - `resolveCmdShim(cmdText)`
  - `cmdQuote(args)`
  - `spawnOptions(platform)`
  - `windowsPathInside(root, target)`(드라이브 문자·대소문자 무시)
  - `isInstalledLocation(exePath, localAppData)`
- 공백·한글(`C:\Users\홍길동\…`) fixture는 모든 Windows 경로 함수에 넣는다.
- **agentSetup**: `windowsSetupPlan(installDir, userProfile)`, `addToUserPath(rawValue, dir)`(중복, 대소문자, 끝의 `\`, 빈 값).
- **update**: `windowsUpdateAsset(version)`, 공용 prerelease 판단.
- **runtime**: `pipeName(random)`.
- **serve**: Windows 경로 포함 검사(fixture 공유).
- **Go**: `runtimePath`, `windowsBundle(exePath)`, onboarding 줄 quoting, pipe dial의 busy·deadline 처리 중 순수한 부분.

## 형식 변경

- `schema/runtime.v1.schema.json`의 `socket.pattern`을 `^(/|\\\\\.\\pipe\\doan-[0-9a-f]{32}$)`로 바꾼다. JSON 안에서는 역슬래시를 한 번 더 escape한다. 주석 "the app is macOS-only"도 고친다. macOS의 모양은 그대로라 `v`는 올리지 않는다.
- fixture를 더한다. TS(`app/src/formats/validate.test.ts`)와 Go(`cli/internal/formats/validate_test.go`)가 valid/invalid 폴더를 glob하므로 두 언어가 자동으로 읽는다.
  - valid: `runtime/valid/socket-pipe.json`
  - invalid: `runtime/invalid/socket-pipe-remote.json`(`\\srv\pipe\…`), `socket-drive.json`(`C:\…`), `socket-pipe-other.json`(`doan-` 접두 없음)
- `schema/fixtures/serve-withheld/cases.json`에 Windows 케이스를 더한다(위 'canvas serve').
- app-socket 메시지 형식은 바뀌지 않는다.

## Conventions 영향

없다. canvas 규칙, `doan check` 규칙, skill 본문은 바뀌지 않는다. CLI 메시지와 도구 설명이 macOS에서 바뀌지 않으면 `/agent-eval`은 대상이 아니다. `controlTools.ts`의 설명을 바꾸면 해당 `/control-eval` 시나리오를 돌린다.

## 결정 영향

- **fence**(ARCHITECTURE §7 'Fence', PRODUCT의 userData 보호 문장): macOS에서는 그대로다. Windows에서는 fence가 없다는 한계를 같은 자리에 적는다.
- **GitHub token 예외**(ARCHITECTURE §7): Windows에서는 다른 provider의 에이전트가 Copilot의 GitHub token을 읽을 수 있다. 한계에 이름으로 적는다.
- **canvas serve 범위**(ARCHITECTURE §3): 규칙은 같고, Windows 경로 비교만 더한다.
- **배포**(PRODUCT §2, ARCHITECTURE §9): Windows x64 미서명 NSIS와 자동 업데이트를 더한다.
- **Keychain 전제**(ARCHITECTURE §7 'Agent authentication', PRODUCT 47행): Windows에서 Claude와 Codex 자격 증명은 profile 파일에 둔다.
- **git 명령**(PRODUCT §3 Out of scope 6): 규칙은 같다. Windows에서 `git init`이 동작하도록 `os.SameFile`을 쓴다.

## PoC

1. **(이 Mac, 통과)** electron-builder 26.18.0은 wine 없이 Windows x64 NSIS, 아이콘·버전 리소스, `latest.yml`, `.blockmap`을 만든다. 조건은 `npmRebuild: false`다. 남은 것: darwin·arm64 prebuild가 함께 들어가는 문제(필터)와 ASAR integrity fuse가 exe 리소스에 들어가는지. 증거는 `.scratch/windows-port/p1/`에 있다.
2. **(Windows PC)** 다음을 확인한다. A4, B5, B6, C5, D2, D4의 deep link 부분은 이 결과가 나와야 확정한다.
   - Go overlapped pipe dial이 Node named pipe에 붙어 한 줄 요청·응답을 하는지, deadline이 동작하는지.
   - 디렉터리 handle `LockFileEx`.
   - junction을 `classifyTarget`이 판정하는 방식.
   - NSIS의 `doan://` 등록.
   - `titleBarOverlay`와 메뉴 popup이 header에서 동작하는지.
   - 미서명 설치와 SmartScreen, Defender의 `doan.exe` 오탐.
   - 레지스트리 PATH 읽기·쓰기와 한글 경로 왕복, `REG_EXPAND_SZ` 유지, 새 터미널에 반영되는지.
   - 프로세스 생성 시각을 native 모듈 없이 읽는 방법.
   - `openFile`+`openDirectory` 대화상자 동작.
   - Node named pipe 서버의 기본 보안(DACL)과 Go의 `filepath.IsAbs(`\\.\pipe\…`)` 판정.
3. **(Windows PC)** Claude, Codex, Antigravity를 확인한다(Grok, Copilot은 가능하면): Windows 설치 명령, `.cmd` shim 해석, `HOME`/`USERPROFILE` 격리, Claude `.credentials.json`, Codex `file` 저장소.
4. **(Windows PC)** 로그인 링크를 여는 방법을 provider별로 가짜 브라우저(`.cmd` hook)로 먼저 확인한다(postmortem 2026-10 login).
5. **(Windows PC)** Codex Windows sandbox가 Full access가 아닌 모드에서 Doan의 turn 권한(`sandboxPolicy`)으로 도는지.

PoC 2–5 스크립트와 안내는 `.scratch/windows-port/win-poc/`에 있다. 결과 보고는 main checkout의 `.scratch/windows-port/win-poc-results-report.md`에 있다(Windows 11 Home, ko-KR CP949, 관리자 아님, 개발자 모드 꺼짐).

### PoC 2–5 결과 (위 본문에 반영하지 않은 것)

- **pipe**: Go overlapped `CreateFile` → `os.NewFile` → `net.Conn`으로 한 줄 JSON 왕복이 되고, `SetDeadline`이 `os.ErrDeadlineExceeded`를 낸다. pipe가 없으면 `ERROR_FILE_NOT_FOUND`이고 `errors.Is(os.ErrNotExist)`가 true다. Node 서버는 동시에 연 32개 중 4개만 바로 받았다. client는 `ERROR_PIPE_BUSY`이면 `WaitNamedPipe`로 다시 시도해야 하고, 그 시한이 지나면 `ERROR_SEM_TIMEOUT`(121)이다. `filepath.IsAbs(\\.\pipe\…)`는 true다. `GetSecurityInfo`의 소유자는 현재 사용자 SID와 같다.
- **Node pipe 기본 DACL**: `D:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;<user>)(A;;FR;;;WD)(A;;FR;;;AN)`. 다른 사용자는 읽기만 할 수 있다. 쓰기 없이는 요청을 보낼 수 없고, 서버는 요청을 보낸 연결에만 응답한다. 이것은 한계로 적고 DACL은 바꾸지 않는다(orch.md 결정 기록).
- **Codex sandbox**(PoC 5): MXC 테스트에서 작업 폴더 안 쓰기는 되고 밖은 막힌다. `codex sandbox windows`는 하위 명령이 아니다.
- **출력 인코딩**: Windows 도구의 stderr는 CP949로 온다. Doan이 직접 돌리는 Windows 도구(`reg.exe`, PowerShell, `taskkill`, git 오류 등)의 출력은 Doan이 decode한다. provider가 보고하는 명령 출력은 provider가 보낸 그대로 보여준다(orch.md 결정 기록).
- **남은 확인(F)**: `titleBarOverlay`와 메뉴 popup, NSIS `doan://` 등록, `openFile`+`openDirectory` 대화상자, SmartScreen·Defender, Antigravity·Grok·Copilot 로그인 링크, Windows sandbox 안의 실제 Codex turn.

## postmortem에서 가져온 함정

- **2026-10 "parent-segment regex treated both slash and backslash as separators"**: Windows 경로 규칙을 macOS 규칙에 섞지 않는다. 플랫폼별 합법 이름 fixture와 짝을 짓는다.
- **2026-10 "A send right after turn.done was refused as busy until the previous process group was gone"**: Windows 종료 판단 때문에 send가 막히지 않게 한다.
- **2026-10 login "assumed the printed URL is the sign-in link"**: Windows hook도 가짜 브라우저로 먼저 확인한다.
- **2026-11 fence 항목들**: macOS fence 규칙은 건드리지 않는다. fence 생략은 한 곳에서만 일어나고, darwin에서 fence가 만들어진다는 테스트를 둔다.

## 한계

- Windows에서는 fence가 없다. 에이전트가 userData, vault, `runtime.json`(전체 token), Copilot의 GitHub token을 읽을 수 있다.
- 미서명이라 SmartScreen 경고가 뜬다. 업데이트 파일은 sha512만 확인한다.
- process 트리 종료는 `taskkill /T` 기준이라 부모를 벗어난 후손을 놓칠 수 있다. ACP의 turn 중 Stop만 `session/cancel` 전에 트리를 읽어(CIM 1회, 약 1초) 셸이 먼저 끝나 고아가 된 후손도 생성 시각으로 확인해 끝낸다. 읽은 뒤 생긴 process와 읽을 때 이미 고아였던 process는 놓친다. 생성 시각은 양쪽 모두 local 시각을 UTC로 바꿔 비교하므로, DST가 끝나는 모호한 한 시간에는 어긋나 아무것도 끝내지 않을 수 있다.
- Windows Codex는 interrupt된 turn의 셸과 명령(`pwsh.exe`, `PING.EXE`)을 재사용되는 `app-server` 아래에 남긴다(F-PRV-6). Doan은 이들을 서버의 다른 자식과 구분하지 못하므로, Windows에서는 Stop이 `turn/interrupt` 전에 트리를 읽고, 응답 뒤 그 대화의 서버를 트리째 끝낸다(사용자 결정). Stop 직후의 send는 옛 서버가 끝나기를 기다린다. 다음 send는 새 서버에서 같은 thread를 `thread/resume`으로 이어 가므로, Stop 뒤 첫 send마다 서버 시작 비용이 든다.
- `O_NOFOLLOW` 대체(Lstat 후 open)에는 경쟁 조건이 남는다.
- pipe 이름은 다른 사용자도 나열할 수 있다. CLI는 소유자 SID를 확인하고, token도 그대로 요구한다.
- 이미 열린 터미널은 새 PATH를 모른다(About 안내와 README).
- 업데이트 설치는 터미널에서 돌던 `doan.exe`와 control proxy를 강제로 끝낸다.
- 260자를 넘는 경로는 체크리스트 한 항목으로만 확인한다.
- 기존 테스트 전체는 Windows에서 돌지 않는다. Windows CI job은 Windows 전용 테스트만 돌린다.
