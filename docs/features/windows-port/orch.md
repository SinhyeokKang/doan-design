# windows-port — orch

- **계획 원본**: [spec.md](./spec.md), [design.md](./design.md), [tasks.md](./tasks.md)
- **시작 hash**: `859db5a0d` (origin/develop)
- **통합 branch**: `feat/windows-port` (worktree `/Users/sinhyeok/orca/workspaces/doan-design/windows-port`)
- **lead**: Orca terminal `term_4f85f947-f48d-4c2d-89f2-8973fd272f89` (develop checkout)

## 결정 기록

사용자 결정은 design.md '결정 (사용자 확인)'에 있다. 여기서는 그 밖에 conductor가 정한 것만 적는다.

- **P2–P5는 lead 소유다** — lead의 지시. P2 스크립트 작성, 사용자 실행, 결과 반영은 lead가 하고 결과를 메일로 보낸다. 결과가 오기 전에는 P2 의존 항목을 deferred로 남긴다.
- **A4를 둘로 나눈다** — conductor's call. tasks.md 머리말은 A4 전체를 P2 의존으로 묶었지만, design PoC 2가 확인하는 것은 pipe dial·deadline, pipe DACL, `IsAbs(\\.\pipe\…)`뿐이다. 그래서 A4a(pipe dial·adapter, pipe 소유자 SID, control proxy EOF)만 P2를 기다리고, A4b(errno 판정, render 출력 폴더 소유자 확인, 자식 환경, deep link root, `GetConsoleMode`, 앱 실행, git 탐색, `ToSlash`)는 1단계에서 한다. A4b의 Windows errno 목록에 pipe 오류가 들어가므로 A4a와 같은 파일을 건드리면 A4b가 먼저 넣는다.
- **A2의 `LockFileEx`** — conductor's call. 디렉터리 handle lock을 design대로 넣고, 실패하면 lock 파일로 바꾸는 판단은 P2 결과로 확정한다(deferred 확인 항목).
- **B5를 둘로 나눈다** — conductor's call. spawn 옵션 모으기(`windowsHide`, `detached`)는 P2와 무관해 1단계에서 한다. Windows 종료(`taskkill /T`)와 생성 시각 identity는 P2(생성 시각 읽는 방법)를 기다린다.
- **B6은 P2를 기다린다** — tasks.md 머리말 그대로(Node pipe 기본 DACL 확인).
- **D2와 D4 deep link 부분은 P2를 기다린다**, D1·D3·D4의 나머지는 2단계에서 바로 한다.
- **gate 명령** — conductor's call. `GOOS=windows GOARCH=amd64 go build ./cli/cmd/doan`과 `GOOS=windows go vet ./...`는 spec 완료 조건 2로 사용자가 정한 검사이고 G3에서 AGENTS 'Commands'에 등록한다. 그 전에도 배치 gate로 쓴다. Windows 패키징 명령은 E가 정하고 G3에서 등록한다.
- **codex-mode-switch와의 겹침** — lead 지시. `fix/codex-mode-switch`가 develop에 merge되면 `origin/develop`을 `feat/windows-port`에 merge(rebase 없음)한 뒤 B5 spawn 지점과 C fence 연결을 통합한다.
- **사용자 결정 경로** — lead 지시(사용자 요청). 사용자 결정은 이 세션에서 묻지 않고 lead에게 `--type question` 메일로 보낸다. lead가 사용자에게 묻고 답을 돌려준다.
- **origin/develop merge** — `fix/codex-mode-switch`(#603, `bdb234403`)가 merge되어 `22bba23ae`로 `feat/windows-port`에 merge했다. B5 spawn 지점과 C는 이 위에서 통합한다.
- **PoC 2–5 결과 반영** — lead가 보낸 결과를 design.md에 반영했다(보고: main checkout `.scratch/windows-port/win-poc-results-report.md`). 설계가 바뀐 것: 디렉터리 lock은 lock 파일, 사용자 PATH는 레지스트리 값 직접 쓰기(ExpandString 유지), Codex 로그인은 `$BROWSER`를 부르지 않음, Claude native 설치 위치 탐색.
- **pipe DACL은 바꾸지 않는다** — conductor's call. Node 기본 DACL은 다른 사용자에게 읽기만 준다. 쓰기 없이는 요청을 못 보내고 응답은 요청한 연결에만 가므로 token 규칙이 그대로 지켜진다. 한계로 적는다.
- **출력 인코딩** — conductor's call. Doan이 직접 돌리는 Windows 도구의 출력만 Doan이 decode한다(`reg.exe`는 CP949, PowerShell은 UTF-8 지정). provider가 보고하는 명령 출력은 그대로 보여주고, 실기에서 깨지면 BACKLOG에 적는다.
- **D2와 D4 deep link는 PoC 없이 진행한다** — conductor's call. 남은 확인(`titleBarOverlay`, 메뉴 popup, NSIS `doan://` 등록, 대화상자)은 앱이 있어야 볼 수 있다. design대로 만들고 F에서 확인한다.
- **A 리뷰의 결정 항목 4개** — 모두 conductor's call(제품 판단이 아니라 구현 판단이다).
  - CLI가 띄우는 Windows 앱의 환경은 고정 목록 대신 사용자 기본 환경 블록(`CreateEnvironmentBlock`, 현재 process token)을 쓴다. 탐색기에서 띄운 것과 같아지고, macOS LaunchServices 실행과 같은 뜻이다.
  - `doan-render`는 만들 때 owner-only 보호 DACL을 건다. 공유 `TEMP`의 상속 ACL을 끊는 가장 단순한 방법이다.
  - `ERROR_PIPE_BUSY`는 `WaitNamedPipe` 대기 뒤에도 실패할 때만 다룬다. busy는 "앱 없음"이 아니다(A4a에 포함).
  - onboarding 줄은 경로에 공백이 있으면 8.3 short path로 공백을 없앤다. short name이 꺼진 볼륨에서만 `& '…'` 형식으로 물러서고, Git Bash 한계는 그때만 남는다. Windows Claude Code의 Bash 도구가 Git Bash라 한계를 줄인다.
- **B 리뷰의 결정 항목 2개** — conductor's call(구현 판단이고 ARCHITECTURE §3 불변식을 지키는 쪽이다).
  - Windows never-served 8.3 규칙은 모양 기반으로 좁힌다(`icon~2x.png` 같은 정상 파일은 serve한다). Go `repo.Withheld`도 Windows에서 같은 `windows` fixture 목록을 읽어 server와 `doan check`/export가 갈리지 않게 한다(A 몫).
  - Windows 자식 환경 allowlist에 OS 세션 시스템 변수(`SystemDrive`, `windir`, `ProgramFiles*`, `ProgramData`, `CommonProgramFiles*`, `ALLUSERSPROFILE`, `PUBLIC`, `HOMEDRIVE`, `HOMEPATH`, `COMPUTERNAME`, `USERDOMAIN`, `PROCESSOR_ARCHITECTURE`, `NUMBER_OF_PROCESSORS`, `OS`)를 더한다. allowlist가 막으려는 것은 터미널이 더한 키이고, 이 값들은 OS 세션이 준다.
- **A·B 1차 통합을 fix round 전에 한다** — conductor's call. 두 리뷰 모두 🔴 0이다. D와 E가 B의 공용 모듈 위에서 일찍 시작하도록 1차 commit을 먼저 통합하고, fix round와 deferred 항목(A4a, B5b, B6)은 끝나는 대로 위에 얹는다.
- **fail-closed 검사는 C1이 둔다** — conductor's call. 실행 지점(`manager.ts`, `usageRead.ts`, `prepare.ts`, `mcpConnectors/service.ts`)은 C 소유라 darwin에서 fence가 없으면 거부하는 검사를 C1에 넣는다. D4는 `index.ts`가 fence를 주입하는지 확인하는 테스트만 둔다.
- **C 소유 확장** — conductor's call. B가 넘긴 일(`.cmd` spawn을 `launchFor`로, `:` PATH 연결, `O_NOFOLLOW_ANY`, clone cwd)을 위해 `conversation/runners.ts`, `acpRunner.ts`, `usageRead.ts`, `mcpConnectorsView.ts`, `onboarding/operations.ts`(Keychain 문구), `onboarding/clone.ts`(cwd 한 줄)를 C에 준다.
- **통합 HEAD `/verify`의 app-test flake** — `c88bc0099` + orch에서 4개 timing 테스트(`seenFingerprint`, `doanyRender`, `quickOpen`, `clone`)가 부하 45 아래 실패했고, 단독 재실행에서 모두 통과했다(`clone` 3회). 배치 A도 같은 flake를 develop 기준에서 봤다. 마지막 통합 때 부하가 낮을 때 다시 돌린다.
- **통합 HEAD `go test` 일시 red** — A fix round(`5e0b7c732`, `05f814a3d`) 통합 뒤 `TestWithheld`가 B의 fixture(`web/~1` withheld 기대)와 A의 모양 기반 8.3 규칙이 어긋나 실패한다. B fix round가 fixture를 고치면 풀린다(B 브리프에 포함). 그 전에는 이 HEAD에서 새 worker를 띄우지 않는다.
- **플랫폼 guard(G6) 추가** — 사용자 결정(lead 경유). 플랫폼 계층 밖의 플랫폼 전용 코드를 gate에서 막는다. C·D·E가 통합된 뒤에야 허용 목록이 정해지므로, 그 뒤 별도 worker(G6 배치)가 만든다. 기존 G6(문서 삭제)은 G7이 된다.
- **A fix round 2 통합**(`400ab7051`). A 리뷰 round 3 진행.
- **Windows chrome draft 확정**(사용자, lead 경유) — `.doan/canvases/00-upcoming/windows-chrome.html`(canvas id `windows-chrome`, frame 11개, develop `565055d32`, `eb974185b`로 merge). D2(창·overlay·메뉴), D1·D3(표기와 문구), prototype window의 원본이다. D는 이 draft로 `/design-sync`를 한다(04 frame은 확대본이라 비교하지 않는다). 마지막 문서 정리 때 `01-shell/`로 옮긴다.
- **draft와 함께 정한 사용자 결정 8개**:
  1. 960–약 1169 px에서 업데이트가 있으면 Update 버튼을 32×32 아이콘(tooltip·이름 "Restart to Update")으로 접는다. 접힌 usage + 전체 버튼이 tab capsule 앞에 8 px 미만을 남길 때 접는다. 아이콘을 먼저 접힌 usage 폭으로 정하고, usage는 기존 `usageFolds` 규칙으로 접는다. 재시작 중에는 기존 14 px spinner, disabled, tooltip "Restarting"이다. disabled 색은 기존 `--text-disabled`다.
  2. prototype window 최소 폭 360은 그대로 둔다. 오른쪽 묶음이 창 버튼 앞 16 px에서 끝나고 Reload 뒤 12 px 이상을 둘 수 없으면(약 498 px) Reload와 오른쪽 묶음 전체를 More overflow 메뉴로 옮긴다. `fit.ts`도 같은 폭을 쓴다. 대화 badge(working·waiting·unread)는 More 버튼으로 옮기고, 메뉴 항목에도 남긴다.
  3. Windows에서만 usage ring이 1238 px에서 +3으로 접히는 것은 그대로 둔다(기존 규칙).
  4. Settings…는 File 메뉴에 둔다.
  5. ≡ 메뉴 버튼은 전체 화면, prototype window, 첫 실행에서도 x16에 둔다(기존 `.traffic-space`에서 `aria-hidden`을 뺀다).
  6. 창 버튼 overlay 색은 지금 화면의 surface를 따른다(Welcome은 `--surface-panel`). 화면이 바뀔 때 `setTitleBarOverlay`로 바꾼다.
  7. Zoom 메뉴는 min-width 184px, width max-content다("Shift+2"가 잘리지 않는다).
  8. "Close Window Ctrl+W" 표기는 그대로 두고, Windows 메인 창에서는 Quit과 같다.
- **문구 목록은 draft frame 09가 전체다** — design.md '문구' 목록보다 넓다(`CanvasTrashDialog.tsx:23–24`, `canvasRowMessages.ts:15–16`, `ControlBatchDialog.tsx:9,11`, `ProjectSettingsPage.tsx:518`, Trash·Finder·this Mac·your Mac grep의 약 19곳 등). D3는 frame 09를 기준으로 한다.
- **B5b·B6·B fix round 1 통합**(`720dae516`) — 통합 HEAD의 `go test`, `go vet`, `GOOS=windows go vet`, typecheck, lint가 통과한다(`TestWithheld` 해결). B fix round 2(B5b·B6 리뷰 🟡 3) 진행.
- **Antigravity MCP token은 Windows에서 hard link를 먼저 쓴다** — conductor's call. C 리뷰가 사용자 결정으로 올렸지만, macOS symlink처럼 에이전트의 갱신이 사용자 파일에 닿게 하는 것이라 design의 의도를 되살리는 구현 판단이다. hard link가 안 되면 복사로 물러서고, 회전하는 refresh token 위험을 한계로 적는다.
- **C fix round 1** 진행(🟡 6: PATH 쓰기와 broadcast 분리, 빈 읽기로 PATH를 지우지 않기, Antigravity hard link, `$BROWSER` 8.3 경로, "native install" 문구, darwin fence 거부 테스트 보강).
- **로컬 `package:win`에는 update feed를 넣지 않는다** — conductor's call. E 리뷰가 사용자 결정으로 올렸지만 ARCHITECTURE §9가 이미 "release 빌드만 `app-update.yml`을 가진다"로 정해 두었다. release.yml의 Windows job만 feed를 넣는다. F1의 로컬 feed 업데이트 확인은 설치본에 `app-update.yml`을 직접 써서 한다.
- **Windows 설치 실패 문구는 만들지 않는다** — conductor's call. NsisUpdater는 `installFailed`를 내지 않아 그 문구가 보일 수 없다.
- **X는 Quit과 같고 새 확인 창은 없다** — 지금 Quit에는 대화 중 확인이 없다(D 보고). F 체크리스트의 "확인 창이 뜬다" 줄을 고친다.
- **`/control-eval` 대상 없음** — D3가 `controlTools.ts` 설명 4개를 Windows에서만 바꿨다. 그 도구를 쓰는 시나리오는 `eval/control/scenarios/`에 없고, macOS 설명은 바이트까지 같다(D 리뷰가 확인). 돌릴 시나리오가 없다.
- **설치 폴더는 `%LOCALAPPDATA%\Programs\doan-app`이다** — conductor's call. E 리뷰 round 2가 찾았다: electron-builder 26은 oneClick per-user 설치 폴더 이름을 package `name`(`doan-app`)으로 정한다. package 이름을 바꾸거나 기본값을 우회하지 않고 `isInstalledLocation`을 이 폴더에 맞춘다(E fix round 2). design.md의 경로도 고쳤다.
- **C 통합**(`a459d8e1d`), **E 1차·fix round 1 통합**(`2d5435402`). C fix round 2, E fix round 2 진행.
- **중단 시점 상태(사용량 한도)** — A·B·C·E 모두 통합(`runner.ts` 주석 포함). 통합 HEAD `/verify`는 app-test에서 `playSession.pixels` 한 개만 실패(부하 35–53). D follow-up(`a2d07ee4d..9b499b137`, verify PASS)은 아직 통합 전이다: mirror commit `a2d07ee4d`는 빼고, `cli/internal/export/viewer/viewerApp.js` 재생성과 `output_test.go` export digest 재고정이 필요하다(handoff-D). 남은 순서: D 통합 → D 리뷰 → D4 연결 Task(C1·B6·E2) → G6 guard → F → G.
- **D 통합**(`d80bc5183`, mirror commit `a2d07ee4d` 제외). 통합 HEAD 전체 `/verify`(부하 4)는 `agentSetup/windows.test.ts` 하나만 실패한다: fixture가 옛 설치 폴더 `Programs\Doan`을 쓴다. D round 2 worker가 고친다.
- **D 리뷰**(🔴 0, 🟡 6) 수정과 `index.ts` 연결(C1 `outerFence`/`conversationFence`, E2 `windowsUpdater`/`windowsInstallEligibility`; B6은 이미 연결됨)은 새 worker(`ctx_999a281d9f21`, 최신 통합본 기준)가 한다.
- **Windows Project Settings의 추가 버튼**(사용자 결정, lead 경유) — Windows에서도 기존 "Add file or folder" 버튼 이름을 그대로 두고(draft `dd3dc5026`), 그 버튼이 "File…"과 "Folder…" 항목이 있는 작은 메뉴를 열고, 각 항목이 맞는 대화상자를 연다. macOS는 지금의 합친 대화상자 그대로다. draft에 버튼과 열린 메뉴 tile을 그린다(앱의 공용 menu primitive, 문구는 `clarify` preset).
- **draft frame 05 문구를 결정에 맞춤** — "Quit의 대화 중 확인을 거친다"를 "확인 없이 Quit과 같다"로 고쳤다(`doan check` 통과).
- A·B·C·D·E 워커와 리뷰어 worktree를 모두 정리했다(증거는 `.scratch/windows-port-evidence/`).
- **플랫폼 분기 최소화**(사용자 상시 지시, lead 경유) — OS가 강제하는 곳(경로, process, socket, 자격 증명, 대화상자, 창 chrome, 패키징)만 분기하고, 나머지는 두 플랫폼이 한 구현과 한 문구를 쓴다. 남는 분기는 플랫폼 계층의 함수 하나 뒤에 둔다(G6 guard가 강제). 이미 만든 문구와 동작(this PC, File Explorer, Recycle Bin, Keychain·Settings·Terminal 문구, 메뉴, 표기)은 그대로 두고 다시 보지 않는다(사용자 정정). 규칙은 아직 만들지 않은 코드에만 적용한다.
- **draft는 lead가 develop에서 그린다** — 새 상태·tile·frame이 필요하면 lead에게 메일로 요청하고, 받으면 `origin/develop`을 merge한다.
- **D round 2 통합**(`82dce26bc`) — `index.ts` 연결(C1 fence, E2 updater·설치 자격), 리뷰 🟡 수정, `doan-app` fixture. D round 2 리뷰(`ctx_b1b72cac9503`)와 D의 Project Settings 메뉴 Task(`ctx_0e30c69b8f90`) 진행.
- **D 완료**(Project Settings 메뉴 `26dc62cd8`·`564357202`, 리뷰 🔴 0 🟡 0). D가 정한 것: Windows에서 에이전트의 `serve_add`도 같은 File…/Folder… 메뉴를 사람에게 열고, 고르지 않고 닫으면 요청을 취소한다(리뷰가 macOS와 같은 결과 상태임을 확인).
- **G6 platform guard 통합**(`f0bee6322`) — oxlint 1.92에 `no-restricted-syntax`가 없어 `/verify`의 `platform-guard` 단계(`platformGuard.mjs`, oxc parser + Go 파일 검사)로 만들었다. 허용 목록 27개는 script와 handoff에 있고 G2에서 ARCHITECTURE §7에 옮긴다.
- **통합 fix worker**(`ctx_32d9e987fb46`) — G6가 찾은 Windows 결함 2건(`threadItems.ts:160` source 밖 판정, `gitinit.go:211` Windows errno)과 F 체크리스트 초안이 찾은 빠진 연결(About의 "open a new one" 줄)을 고친다.
- **push 실패 기간** — E5가 workflow를 바꾼 뒤 기본 git token으로는 push가 거절되어, `a459d8e1d` 뒤 69개 커밋이 한동안 원격에 없었다. gh credential helper로 push한다.
- **F 체크리스트 초안**: main checkout `.scratch/windows-port/checklist.md`(100개 항목). 설치 파일 경로는 F1 빌드 뒤 채운다.
- **F1 설치 파일과 F2 체크리스트를 lead에 넘겼다** — N 0.1.44(feed 없음), N+1 0.1.45(feed, `latest.yml` sha512 확인), 통합본 `9796c3e1a`. 체크리스트는 main checkout `.scratch/windows-port/checklist.md`(100개). 결과 대기.
- **F3 macOS `/runtime-test` 통과** — 첫 실행, 메뉴·닫기(숨김), fence 안 Claude turn, `/Applications` 밖 setup·update 비활성. real-state pass. 증거 `.scratch/windows-port-evidence/f3/`. 복제한 Claude 로그인이 만료 token을 갱신해 기본 `~/.claude` 로그인이 다음 갱신 때 풀릴 수 있다(실제 항목은 건드리지 않음, lead에 알림).
- **G1–G4 통합**(`53fe368f7`), **Look Up 숨김과 fixture 설명 수정**(fix2). G5(README)는 첫 Windows 릴리스 뒤 `/publish`, G7(feature 문서 삭제·draft 이동)은 F2 결과 뒤.
- 모든 worker와 worktree를 정리했다. 남은 것은 F2 결과 반영, G7, PR이다.
- **F2 1차 결과**(lead 경유, main checkout `.scratch/windows-port/f-report-1.md`) — 32개 항목: 통과 15, 부분 9, 미확인 3, 실패 2, 나머지는 관찰.
  - F-RUN-3(blocker, 프로젝트 등록 실패) → fix worker `ctx_03faf688f33c`. F-PRV-2 Claude 링크 거부·Grok 로그인 뒤 삭제 → `ctx_43dc8b171ba5`. F-DS-6 Home의 caption 색 → `ctx_3e06f91fafd5`(F-RUN-1 Home 깜빡임이 기존 동작인지도 확인).
  - **F-WIN-5 받아들임** — conductor's call. ko-KR Windows에서 Settings… 단축키가 "Ctrl+콤마"로 보이는 것은 Electron이 Windows 메뉴 accelerator 글자를 OS 언어로 그리기 때문이다. BACKLOG 한계로 적는다.
  - **F-SET-1 받아들임** — conductor's call. 사용자 Path를 쓸 때 원래 값 끝의 `;`(빈 항목)가 빠진다. 기존 항목과 ExpandString 종류는 유지된다. 동작에 영향이 없어 한계로 적는다.
  - F-WIN-8 X는 확인 창 없이 바로 끝난다(결정대로).
- **F-PRV-2 Claude 수정**(`aa46e0ddd`, Windows hook의 CRLF). Grok은 Grok Build 2.x 문제로 보여 지원 범위를 lead에 question으로 보냈다(사용자 결정 대기).
- **F-DS-6 수정**(main page reload 때 caption 색을 header surface로 되돌림). 새 실행에서도 생기는지는 재실행에서 확인한다. **F-RUN-1 받아들임** — conductor's call. Home이 Welcome 전에 잠깐 보이는 것은 develop에도 있던 플랫폼 무관 동작(onboarding:start가 auth 읽기를 최대 1.5초 기다림)이고, Windows는 PATH probe 때문에 약 1초로 길어진다. BACKLOG에 적는다.
- **Grok Build 2.x는 별도 PR**(사용자 결정, lead 경유) — develop 기준 `fix/grok-build-2x`가 먼저 지원하고(macOS 포함), 이 브랜치는 그 뒤 `origin/develop`을 merge해서 받는다. 이 브랜치에서는 2.x 지원을 더 만들지 않는다. 이미 들어간 `aa46e0ddd`(2.x 계정 읽기)는 그 PR이 cherry-pick할 수 있다. F-PRV Grok 항목은 그 merge 전까지 보류다.
- **F2 재빌드 r2**(`9f66ae7ba`) — F-RUN-3(경로 schema가 `C:\` 드라이브 경로를 받음, UNC·장치·드라이브 상대 경로는 거부), Claude 로그인(CRLF), F-DS-6, Grok 설치를 stable 스크립트로. 설치 파일은 main checkout `.scratch/windows-port/f1-r2/`. F-RUN-3부터 다시 돌린다.
- **커밋 금지 시간** — 사용자 지시(lead 경유): 2026-12-11 10:00–19:00 KST에는 커밋·cherry-pick·push·PR 갱신을 하지 않는다. 작업은 계속하고 바뀐 것은 worktree에 둔다.
- **Grok Build 2.x 지원 merge**(develop `7afa7184a`, #608 → `a763b741e`). 충돌은 postmortem 2026-12-11 항목 두 개였고 둘 다 남겼다. PC의 Grok은 stable 1.0.106이다. F-PRV Grok 보류를 푼다.
- **r2 blocker: Windows에서 빈 창**(main checkout `.scratch/windows-port/f-report-r2-1.md`) → fix worker `ctx_e33c6603a6c5`. 패키지본에서도 renderer 부팅 실패를 stderr에 남기게 한다.
- **F-UNI-3 제거 뒤 남는 것**: `%APPDATA%\doan`, `%LOCALAPPDATA%\doan`, `%LOCALAPPDATA%\doan-app-updater`, `.codex\rules\doan.rules`, `HKCU\Software\Classes\doan`. BACKLOG에 적는다(제거 정리 범위는 PATH와 junction으로 정했다).
- **r2·r3 "빈 창"은 가려진 창이었다**(main checkout `.scratch/windows-port/f-report-bisect.md`) — 다른 창 뒤에 뜬 Doan 창을 Chromium이 그리지 않았다. 앞으로 가져오면 r1·r3 모두 Welcome을 그린다. 커밋 회귀는 없다. 이 과정에서 넣은 F-DS-6 수정과 boot 로그(`20ff48f79`), opt-in boot trace(`3a777a9c6`)는 가려진 창으로 밝혀져 필요 없고 lint 경고 한도를 넘겨 되돌렸다. 첫 창이 설치 직후 뒤에 뜨는 문제는 Windows 첫 창 focus(실패 시 flashFrame)로 고친다(`81df3e43a`·`90a80c22e` 통합). F 체크리스트는 r3로 F-DS-6부터 이어간다.
- **r3 결과 3**(`.scratch/windows-port/f-report-r3-3.md`): Claude·Grok(1.0.106) 로그인, F-DS-6, 설치 직후 자동 실행 창이 앞에 뜸 통과. Clone이 `destination_exists`로 실패 → worker `ctx_c400335cec48`(10:00–19:00 KST 동안 커밋 없이 worktree에 둔다).
  - **받아들임**(conductor's call, BACKLOG): Grok 첫 로그인에서 Chrome의 local-network 권한 요청 뒤 페이지가 끝나지 않아 Open again이 필요하다(xAI·Chrome 동작). Clone 등 modal의 dim이 창 버튼 overlay에 적용되지 않는다(overlay는 DOM 밖이라 맞추려면 modal마다 `setTitleBarOverlay`를 바꿔야 하고, 분기를 늘리지 않는다).
- **r5 결과**(`.scratch/windows-port/f-report-r5.md`): clone 통과(한글·ASCII 대상, 이미 있는 대상은 UI와 CLI가 미리 거부, 임시 폴더 없음). F-RUN-2 buddy 소개의 창 버튼 영역 색 일치. **F-INST-2 받아들임** — conductor's call. 설치 프로그램이 띄운 Doan은 Windows의 전경 잠금 때문에 앞으로 오지 못하고 작업 표시줄 버튼이 깜빡인다(flashFrame fallback이 설계대로 동작). 한계로 적는다.
- **섹션 3(창) 결과**(`.scratch/windows-port/f-report-s3.md`): F-WIN-1·2·3·4(150%)·6·8·9 통과. F-WIN-7 Ctrl+R은 canvas 화면에서만 켜지는 Reload Canvas라 Home에서 아무 일이 없는 것이 맞다. **받아들임**: View › Hide UI의 "Ctrl+₩"(한국어 UI 글꼴이 `\`를 ₩로 그림)는 F-WIN-5와 같은 부류로 BACKLOG 한 줄에 함께 적는다. Antigravity 사용량 읽기 실패 → worker.
- **섹션 4(키) 통과**(`.scratch/windows-port/f-report-agy-s4.md`): 표기, Ctrl-click, Ctrl+Backspace/Delete, 한국어 IME Enter(한 번만 전송), 한/영·오른쪽 Alt.
- **Antigravity 사용량**: agy 로그에 `.gemini must be an absolute path` 오류. worker round 2가 Doan이 넘기는 상대 `.gemini`를 찾고 진단을 넓힌다(커밋 없이 `wp-agyusage`).
- **r6 clone 확인 통과**(`.scratch/windows-port/f-report-r6.md`): 파일·폴더가 clone 도중 생겨도 거부하고 손대지 않음, 한글·ASCII 대상 clone, 취소. **문구는 그대로 둔다** — conductor's call. 대상에 파일이 있을 때도 "A folder already exists…"라고 하는 것은 기존 문구(두 플랫폼 공통)이고, 바꾸면 macOS 문구가 바뀌는 제품 변경이라 이 기능에서 다루지 않는다. BACKLOG에 적는다.
- **Antigravity 사용량**(사용자 결정, lead 경유): agy 1.5.28은 bucket의 `reset_time`을 빼기도 한다(protobuf omitempty, 있으면 RFC3339 UTC). 없는 bucket은 남은 양만 보이고 reset 시각은 없다. 있는데 읽을 수 없는 값은 여전히 read_failed다. 두 플랫폼 공통. ARCHITECTURE §7 'Agent usage'를 고친다. worker round 4(커밋 없이 `wp-agyusage`).
- **섹션 5(CLI) 결과**(`.scratch/windows-port/f-report-s5.md`): F-CLI-1~6 통과(PowerShell·cmd·Git Bash, pipe, doan open, 앱이 꺼져 있을 때 실행). F-CLI-7은 결함이 아니다 — About 줄은 Path 항목을 새로 넣은 실행에서만 보이고, PC는 이미 항목이 있던 실행에서 봤다. 체크리스트를 제거 → 재설치 → 첫 실행 About으로 고쳤다. **받아들임**: PowerShell 5.1이 CLI 출력의 UTF-8 "·"를 CP949로 읽어 "쨌"로 보이는 것(콘솔 출력 인코딩, 파이프나 캡처 때 생긴다). 콘솔 코드 페이지를 CLI가 바꾸면 부모 셸까지 바뀌어 하지 않는다. BACKLOG에 적는다.
- **섹션 6–11 결과**(r8, lead 요약): 69개 항목 중 통과 54, 실패 8, 미확인 1. 실패 → worker 셋(커밋 없이): deep link가 Windows `C%3A%2F` root를 거부(F-LINK-1/2/4) `ctx_b252d241453a`, provider 설치 PowerShell 창이 안 뜸(F-CLA-2, F-PRV-1) `ctx_d502a506fc2b`, Stop 뒤 명령 자식 프로세스가 남음(F-PRV-6: Codex 재사용 app-server, Grok·Copilot 고아 손자) `ctx_61754b05d87b`. 통과: MCP connectors(F-PRV-10), 업데이트 뒤 Path·junction 유지(F-UNI-1), N→N+1 업데이트.
- **Codex Stop(사용자 결정, lead 경유)**: Windows에서만 Stop 뒤 그 대화의 Codex app-server를 프로세스 트리째 끝내고, 다음 send는 같은 thread를 새 서버로 resume한다. macOS는 그대로다. 재시작 비용과 한계를 ARCHITECTURE §7에 적는다.
- **batch2 리뷰**(`.scratch/windows-port/review-batch2.md`, 🔴 0 🟡 5): psinstall(UNC AppData → 환경 변수로 경로 전달, cmd 5초 상한), link(`doan play`도 등록 root로 비교) 반영. **받아들임**: 앱 socket의 `isOpen(root)`는 root를 글자 그대로 비교해서, 소문자 드라이브로 등록된 root는 socket 명령이 `project_not_open`이 된다(대화상자와 realpath는 대문자 드라이브를 주므로 실제로 생기기 어렵다). 모든 socket 명령을 넓히지 않고 BACKLOG 한계로 적는다.
- **r10 결과**(`.scratch/windows-port/f-report-r10.md`): deep link(F-LINK-1/2/4), 설치 창(다섯 provider), Stop 트리(Grok·Copilot·Antigravity·Claude), Antigravity 사용량, 업데이트 r10→0.1.45 통과. 남은 실패 → worker 셋(커밋 없이): 알림 클릭이 대화를 열지 않음(F-ATT-7) `ctx_b33a4def416e`, Update 버튼 진동과 패널 header가 창 버튼 밑(F-DS-8/9) `ctx_cae534bc4701`, Grok 사용량 "sign-in expired"와 Claude 세션 기록의 `pidDomain`·`procStart`(F-PRV-9) `ctx_2c644f158173`.
- **r13 결과**: F-ATT-7(알림 센터 클릭이 대화를 연다), F-DS-8(진동 없음), F-DS-9(패널 header가 창 버튼과 겹치지 않음) 통과. F-PRV-9 죽은 기록 쪽 통과. 외부에서 claude.exe를 강제 종료하면 그 자식 PING이 남는 것은 Doan 밖의 종료라 받아들인다(기록만).
- **r13b 결과**(`.scratch/windows-port/f-report-r13b.md`): F-PRV-9 "사용 중" 거부 통과(Doan 쪽 send가 거부되고 문구는 composer notice, 터미널 세션이 끝나면 resume), F-PRV-6 Codex 통과(대화 A Stop 뒤 3초 안에 트리 정리, B는 그대로, Stop 직후 send도 새 서버로 이어짐). 새 항목: Windows에서 새 Codex 대화의 첫 turn이 가끔 shell 도구 없이 시작함 → worker. 정리(F-CLN)에 Doan Claude 프로필의 대화형 claude 상태(테마·폴더 신뢰)를 더한다.
- **Codex 첫 turn의 shell 도구 없음**: Codex 0.175 소스와 protocol에 도구 준비 신호가 없다. sleep을 넣지 않고 BACKLOG 한계로 적는다(`wp-codexfirst`).
- **19:00 KST 통합** — 커밋 금지 시간 동안 worktree에 둔 수정 아홉 묶음(clone, Antigravity 사용량, 설치 창, deep link, Stop 트리와 Codex 서버 종료, 알림 클릭, Update 버튼·패널 header, Claude 세션 기록, Codex 첫 turn 한계)을 각 worker가 커밋하고 25개 커밋으로 통합했다(`ffba6fc6d`). 리뷰: `.scratch/windows-port/review-batch2.md`, `review-batch3.md`. ARCHITECTURE 충돌 두 번은 양쪽 문장을 합쳤다. 전체 `/verify` 통과.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| A | A1, A2, A3, A4b, A5 / 나중: A4a | `cli/`, `schema/runtime*`, `schema/fixtures/runtime/` | 없음 / A4a는 P2 | Opus medium (pipe·SID·lock은 보안·동시성 판단이 크다) | `go test ./...`, `go vet ./...`, `GOOS=windows GOARCH=amd64 go build ./cli/cmd/doan`, `GOOS=windows go vet ./...`, `npm --prefix app test`, `/verify` | 1차·A4a 통합(`d68ef4dfc`), fix round 1 진행 |
| B | B1, B2, B3, B4, B5a / 나중: B5b, B6 | `app/src/main/platform.ts`(신규), 공용 표기 모듈(신규), `windowsPath.ts`(신규), preload 플랫폼 값, `serve/`, `schema/fixtures/serve-withheld/`, `conversation/{sessions,io,store,drafts,transport,acp,handoff,process}.ts`, `agentAuth/{environment,facts}.ts`, `launchEnv`, `onboarding/{machine,states}.ts`, `cli.ts`, `configBridge.ts`, `canvasExport.ts`, `source.ts`, `storage.ts`, `canvasTrash.ts`, `watch.ts`, `agentSetup/swap.ts`(경로만), spawn 지점의 옵션 한 줄, `runtime.ts`, `controlTransport.ts`, `index.ts:1522` 한 줄 | 없음 / B5b·B6은 P2 | Opus medium (경로 포함 검사와 process 종료는 틀리면 serve 범위와 대화가 깨진다) | `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`, `go test ./...`(B3), `/verify` | 1차 통합(`c88bc0099`), B5b·B6 진행, fix round 대기 |
| C | C1–C6 | `agentAuth/`(B 몫 제외), `conversation/prepare.ts`, `agentSetup/`(B의 swap 경로 제외), `installCommand.ts`, `mcpConnectors/`, `agentAuthView.ts` | A·B 통합, P2–P5 | Opus medium (자격 증명·fence·PATH 쓰기는 보안 판단) | `npm --prefix app test`, `typecheck`, `lint`, `/verify` | 진행(`ctx_c4c7852f1061`) |
| D | D1, D3, D4(deep link 제외) / 나중: D2, D4 deep link | `index.ts`, `prototypeWindow.ts`, `dockIcon.ts`, `settings.ts`, `renderer/`, `main/canvasScript.ts`, `prototypeScript.ts`, `controlTools.ts`, `deepLinks.ts` | A·B 통합 / D2·deep link는 P2, D4 연결은 C1·E2 export | Opus medium (fail-closed fence 연결과 `index.ts` 연결이 들어간다) | `npm --prefix app test`, `typecheck`, `lint`, `build`, `/verify`, 바뀐 `controlTools.ts` 시나리오의 `/control-eval` | 진행(`ctx_df40db83965a`), D1·연결은 나중 |
| E | P1b, E1–E5 | `app/package.json` build, `app/scripts/`, `app/resources/icon.ico`, `app/src/main/update/`, `.github/workflows/{release,ci}.yml` | A·B 통합 | Opus medium (NSIS 제거 훅이 사용자 PATH와 junction을 지운다) | `npm --prefix app test`, `typecheck`, Windows 패키징 명령, `npm --prefix app run package`, `/verify` | 진행(`ctx_baf338821972`) |
| P2–P5 | Windows PoC 스크립트, 사용자 실행, 결과 반영 | `.scratch/windows-port/win-poc/`(main checkout), design.md 반영 | 없음 | lead 소유 | 사용자 로그 | 결과 반영(`df9e1a3a9`) |
| F | F1, F2, F3 | `.scratch/windows-port/checklist.md`(main checkout) | A–E 통합 | conductor | 체크리스트 결과, macOS `/runtime-test` | 대기 |
| G6 | 플랫폼 guard(oxlint 규칙 또는 `/verify` 검사 script + 테스트, Go unix 식별자 검사) | `app/.oxlintrc.json` 또는 `.agents/skills/verify/scripts/` 검사 script와 테스트 | C·D·E 통합 | Sonnet high (규칙 작성과 허용 목록 정리가 주이고, 판단보다 단계가 많다) | 심은 위반 테스트, 통합 HEAD `/verify` | 대기 |
| G | G1–G4, G7 / G5는 첫 Windows 릴리스 뒤 `/publish` | `docs/`, AGENTS.md, skills, `verify.mjs` | F | conductor | `/verify`, 링크 확인 | 대기 |

리뷰 worker는 배치마다 diff 난이도로 고른다. 보안·process·pipe가 든 diff는 Opus medium, 나머지는 Sonnet high다.

## 겹침과 순서

- 1단계: A와 B를 병렬로 돌린다. 둘은 파일이 겹치지 않는다(A는 `cli/`·`schema/runtime*`, B는 `app/`·`schema/fixtures/serve-withheld/`).
- 2단계: A·B 통합 뒤 D와 E를 바로 돌리고, C는 P2–P5 결과가 오면 돌린다. C·D·E의 파일 소유는 tasks.md 머리말대로다.
  - `index.ts`는 D만 고친다. C1(fence 생략)과 E2(updater)는 함수를 export만 하고 D4가 연결한다. D4의 연결은 C1·E2 통합 뒤 새 Task로 보낸다.
  - `isInstalledLocation`과 공용 표기 모듈은 B만 만든다. `update/eligibility.ts`는 E만, `agentAuthView.ts`는 C만 고친다.
- `agentSetup/swap.ts`: B2는 경로 가정(16행)만, C5는 junction type을 고친다. B 통합 뒤 C가 돌므로 겹치지 않는다.
- 3단계: F(실기) → G(문서).
