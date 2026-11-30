# Antigravity를 설치된 `agy` CLI로 실행 — design

## 영향받는 구성 요소

**app (main)** — 아래 경로는 `app/src/main/` 기준이다.

- `agentAuth/providers.ts` Antigravity 항목
  - `command`를 `agy`로 바꾼다.
  - `acp.args`에는 `["acp"]`를 넣는다(P1에서 확인). 상위 `args`에 넣으면 대화 실행이 `agy acp acp`가 되므로(`conversation/prepare.ts:248-250`) 넣지 않는다.
  - `env`는 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true`와 `AGY_CLI_DISABLE_AUTO_UPDATE=true`다. 저장소 스위치가 없을 때 새 로그인이 Keychain으로 가는지는 확인하지 않았으므로 스위치를 둔다. P4에서 `agy acp`는 자동 업데이트 스위치가 없어도 업데이트하지 않았지만, 스위치는 남긴다. `PYTHONUNBUFFERED`와 `AGY_ACP_FORCE_FILE_STORAGE`는 지운다. `agy`는 `GEMINI_HOME`을 읽지 않고 HOME만 본다(P2).
  - `vault`는 `[".gemini/antigravity-cli/antigravity-oauth-token"]`, `sessions`는 `.gemini/antigravity-cli/conversations`다. 스킬 stub은 지금처럼 `HOME_STUB(".gemini/config")`이다(P4에서 에이전트가 읽고 `doan skill`을 실행했다).
  - `settings`에 `.gemini/config/config.json`, `.gemini/config/mcp_config.json`, `.gemini/config/.migrated`를 더하고, Doan이 모든 프로세스 전에 `.gemini/antigravity-cli/`와 `.gemini/config/projects/`를 만든다. `agy`는 이것들을 첫 시작 때만 만들고, fence가 `.gemini`를 닫으면 빈 프로필에서는 sign-in도 시작하지 못한다(P4). 내용은 P4에서 `agy`가 처음 쓴 것(`config.json`은 `{"plugins":{"swarm":{"enabled":true}}}`, `mcp_config.json`은 빈 파일, `.migrated`는 빈 파일)을 기준으로 tasks 3에서 정한다.
  - `acpAuth`에서 `version`을 뺀다(아래 `acpOpen` 참고). 주석 "replaces the agy CLI"는 지운다.
- `agentAuth/manager.ts`
  - `acpExec`(`manager.ts:625`)
    - 지금은 `this.adapters[provider].args`만 넘겨 spawn한다. 이를 `[...args, ...acp.args]`로 바꾼다. 그래야 sign-in·status·logout도 `agy acp`로 뜬다.
    - 같은 곳에서 `profileFencedCommand`로 outer fence를 건다. fence를 만들 수 없으면 아무것도 띄우지 않고 실패한다(`exec()` `manager.ts:821`과 같은 규칙).
  - `acpOpen`: 지금은 `agentInfo.name`과 `version`이 고정값과 정확히 같아야 통과한다. 이를 이름(`Antigravity ACP Server`, P3)·프로토콜 버전·auth method만 보는 검사로 바꾼다. 버전은 tool facts와 실행 전 `--version`이 이미 판정한다(`agentAuth/state.ts` readiness). `agentInfo.version`과 `agy --version`이 같은 문법이라는 보장도 없다(POSTMORTEM 2026-11-26 '+build').
  - stderr 진단 형식(`SERVER_LINE`, `SERVER_EVENT_NAMES`, `manager.ts:92-110`)은 지운다. `agy acp`는 stderr에 아무것도 쓰지 않고, 로그는 프로필의 `.gemini/antigravity-cli/log/acp-server-<시각>-<pid>.log`(glog 형식)에 남긴다(P3, POSTMORTEM 2026-11-01).
  - `ACP_OPEN_MS`(60 s)는 그대로 둔다. `initialize`는 64–483 ms였다(P3). "the server alone can take ~30 s to start" 주석은 고친다.
  - `cli_install_failed`로 바꾸던 locate 분기(`manager.ts:783`)와 `Failure`의 해당 코드를 지운다.
- `agentAuth/antigravity.ts`
  - 고정 서버 부분을 지운다: `ANTIGRAVITY_SERVER`, `antigravityServer`, 다운로드·해시·unzip, `INSTALL_FAILED`.
  - 로그인 링크 부분은 P3 결과에 맞춘다.
    - `agy`는 `$BROWSER`를 무시하고 PATH에서 찾은 `open <url>`로 링크를 연다. stderr에는 링크를 쓰지 않는다. 그래서 `BROWSER_HOOK`·`LINK_LINE` 대신, sign-in·status·logout 프로세스(`acpExec`)의 PATH 맨 앞에 링크를 기록하는 `open` shim을 둔다. 대화 프로세스에는 두지 않는다. 에이전트의 터미널 명령도 같은 PATH를 쓰므로 `open`이 막히기 때문이다.
    - `signInLink`는 `https://accounts.google.com/o/oauth2/auth`와 redirect `http://localhost:<port>/auth/callback`을 받는다. listener는 127.0.0.1에 bind하므로 `callbackAddress`·`forwardCallback`은 `localhost`를 loopback으로 받는다.
    - status 검사에서 저장된 토큰이 없으면 `agy`는 응답 없이 `open`만 부른다. shim이 이를 잡아야 지금처럼 '새 로그인 요청'(exit 2)으로 판정한다.
- `index.ts:17,1111`: `shellLocator`에 넘기던 Antigravity의 `managed` 연결을 지운다. 그러면 다른 CLI provider처럼 로그인 셸 PATH에서 찾는다. 시작할 때 `<userData>/agent-runtimes/antigravity-acp/`를 지우는 호출을 넣는다(사람이 결정).
- `agentAuth/facts.ts`: 고정된 `found/supported` 분기(`facts.ts:24`)를 지우고 `agy --version`을 읽는다. 출력은 `1.5.15`처럼 접두사 없는 버전 한 줄이다. 이 `--version`은 다른 provider처럼 사람의 HOME에서 fence 없이 돈다. P2에서 이 실행은 실제 `~/.gemini`에 쓰지 않았고 업데이트도 일으키지 않았다.
- `conversation/prepare.ts:203`: `if (provider !== "antigravity")` 예외를 지운다. 그래야 실행 전 `--version`이 돌아 `installed`가 채워지고, handshake가 `incompatible`을 기록할 수 있다(`prepare.ts:257`).
- `agentAuth/fence.ts`
  - Antigravity를 `fencedEverywhere`에 넣는다.
  - `AGENT_RUNTIMES`·`AGENT_RUNTIME` 파라미터와 `ANTIGRAVITY` 규칙(`fence.ts:31-32`)을 지운다.
  - `AGENT_WRITES.antigravity`는 `folder: ".gemini"`에 `antigravity-cli/` 아래만 연다. `config/`와 다른 에이전트 폴더는 닫는다. P4는 `antigravity-cli/` 전체를 연 정책으로 확인했다. 관찰한 쓰기는 `annotations/`, `bin/`, `brain/`, `builtin/`, `cache/`, `conversations/`, `crashes/`, `implicit/`, `log/` 디렉터리와 `antigravity-oauth-token`, `conversation_summaries.db`, `installation_id`, `jetbox_summaries_proto.pb`, `jetski_state.pbtxt` 파일이다. 이 목록으로 좁힌 정책은 tasks 3·7에서 확인한다.
  - `agy`는 프로필에서 자기가 쓴 코드를 실행한다. 매번 시작할 때 다시 쓰는 `antigravity-cli/bin/agentapi`(`exec "<agy 경로>" agentapi "$@"`), 그리고 `builtin/`의 플러그인 sidecar JS가 그것이다. 모든 Antigravity 프로세스가 fence 안에서 돌기 때문에 감싸진다(P4).
- `installCommand.ts`·`settings.ts`
  - `COMMANDS`: install은 `curl -fsSL https://antigravity.google/cli/install.sh | bash`, update는 `agy update`, floor는 1.5.0이다. `INSTALL_URLS`는 `https://antigravity.google/docs/getting-started?tab=cli`다(`/docs/cli/install`은 인증 페이지로 넘어간다). 모두 P1에서 공식 Google 출처로 확인했다.
  - `agy update`는 HOME과 상관없이 자기 실행 파일을 바꾸므로 update를 둔다(P1). 설치 스크립트는 `agy`가 이미 있으면 업데이트하지 않으므로 update로 쓸 수 없다.
  - Homebrew cask `antigravity-cli`로 설치한 `agy`도 구분하지 않는다. 다른 provider처럼 Update는 항상 `agy update`다(tasks Q9).
  - `installChoice`의 `provider === "antigravity"` 분기를 지운다.
  - `ExternalTarget`은 `Provider`와 같아지므로 별칭을 없앤다.
- `conversation/minimumVersions.ts`: `antigravity`를 추가한다. 값은 P5와 tasks 7(실제 앱 표면 확인)을 통과한 버전이다. P5 후보는 1.5.20이다.
- `conversation/handshake.ts:23`: 고정 서버라서 판정하지 않던 예외를 지운다.
- `conversation/providerCommands.ts:24`: `antigravity.version: "1.3.0"`을 확인한 버전으로 바꾸고, `commands`에 `available_commands_update`의 12개 명령을 넣는다(P5). 막을 명령(`/plan` 등)은 PRODUCT 'Built-in commands'에 맞춘다.
- `conversation/permissionMode.ts:23`: acceptEdits를 `accept-edits`로 바꾼다. `auto_edit`·`yolo`는 없다. bypass는 모드가 아니라 실행 인자다. Full access 턴만 `agy acp --dangerously-skip-permissions`로 띄우고, 모드는 `default`로 둔다(tasks Q6). Antigravity bypass는 `acpModeFor`의 서버 모드 목록 판정 밖에 있으므로, 피커가 Full access를 보이도록 예외를 둔다. 인자는 `conversation/prepare.ts`에서 턴의 모드를 보고 더한다. P7에서 이 인자가 permission 요청 없이 편집과 명령을 실행하는 것을 확인했다. 인자를 줘도 서버가 알리는 현재 모드는 `default`이므로, 이 턴의 모드 표시는 서버 값이 아니라 Doan이 고른 모드를 따른다.
- `conversation/acpRunner.ts`·`acp.ts`의 Antigravity 질문(`acpQuestion`): `agy`는 질문을 permission 요청이 아니라 `ask_question` tool call(`rawInput.questions[{question, options[], is_multi_select}]`)로 보내고, 답을 기다리지 않고 턴을 끝낸다(P5). permission 모양의 질문 판정은 지우고, 턴이 끝날 때 pending인 `ask_question`을 답 popover로 띄운다. 고른 답은 다음 메시지로 보낸다. Skip은 메시지를 보내지 않는다(tasks Q7). 질문 tool call은 진행 중 활동으로 보이지 않게 한다. 새 질문 상태(턴이 끝난 뒤에도 남는 질문)의 저장 위치와 popover 한도(4개·8선택지 등) 적용은 tasks 1–3에서 정한다.
- `conversation/acpRunner.ts:88`: 대화 중 토큰이 쓸 수 없게 되면 `agy`는 stderr가 아니라 `open`으로 sign-in을 시작한다. 그러면 `signInLink`로 잡던 판정을 대신할 방법이 필요하다. 대화 PATH에는 shim을 두지 않으므로, tasks 3에서 `authenticate` 응답이나 오류로 판정할 수 있는지 확인한다.
- `about.ts:57`·`aboutView.ts:30,34,59`: Antigravity 분기("Downloaded by Doan", 복사 텍스트)를 지우고 다른 provider처럼 버전과 최소 버전을 보인다.
- `onboarding/service.ts:55` `AUTO_OPEN`: `agy`는 `$BROWSER`를 무시하지만 `acpExec`의 `open` shim이 링크를 받으므로 Doan만 브라우저를 연다. 그대로 둔다.
- `agentAuth/types.ts:15` 주석과 `onboarding/operations.ts:35`: 앱이 더 이상 `cli_install_failed`를 보내지 않는다. 주석은 고치고, 에이전트용 메시지는 schema가 코드를 남기므로 그대로 둔다.
- `app/runtime/real-state.ts`
  - `AUTH_FILES`에 `.local/bin/agy`를 넣는다.
  - `METADATA_ONLY`의 "Antigravity server" 주석을 정리한다.
  - `USER_DATA`의 `agent-runtimes`는 시작 시 삭제 코드가 참조하므로 남긴다(`real-state.test.ts`가 강제한다).

**app (renderer)** — 아래 경로는 `app/src/renderer/` 기준이다.

- `Onboarding.tsx:31-36`, `SettingsAgents.tsx:37-42`: Antigravity를 `failed`/`false`로 처리하던 분기를 지운다.
- `agentAuthView.ts:148`: "The first sign-in downloads Antigravity’s sign-in server…" 문구를 지운다. 다른 provider처럼 body를 두지 않는다.
- `agentAuthView.ts:60`, `homeComposer.ts:141`: Antigravity 다운로드 문구("Couldn’t download …")를 지운다. 타입 때문에 exhaustive case가 남아야 하면 provider 일반 문구로 바꾼다.
- `agentSignIn.ts:30` `AUTO_OPEN`, `agentAuthView.ts`의 `OPENS_OWN_BROWSER`·주소 붙여 넣기(`agentAuthView.ts:152,302`): 링크가 loopback이고 `open` shim이 받으므로 지금 그대로 둔다(P3). 주소 붙여 넣기는 `localhost` 주소를 받아야 한다.

**CLI (Go)·schema**: `cli_install_failed`는 `schema/app-socket.v2.schema.json`, `schema/fixtures/cli-envelope/onboarding/mapping.json`, `cli/internal/cli/envelope.go`, `formats/types.ts`의 union에 있다. 공개 형식이므로 남긴다. 앱이 보내지 않을 뿐이므로 형식 버전 `v`는 바뀌지 않는다.

**skills·Agent setup**: 바뀌지 않는다. 터미널 `agy`는 이미 `~/.gemini/config/skills/doan` 링크를 읽는다(`agentSetup/plan.ts:194`). `agy acp`도 프로필의 `<HOME>/.gemini/config/skills/doan/SKILL.md`를 읽었다(P4).

## 순수 함수 (`/tdd` 대상)

1. `installChoice(provider, facts)`: Antigravity의 missing → install, 최소 버전 미만이면서 floor 이상 → update, 나머지 → page. P1 결과에 따라 update가 없을 수도 있다. 기존 표 테스트에 행을 더한다.
2. `acceptsAcpServer(init, expected)`: `acpOpen`의 판정을 뺀 함수다. 이름, 프로토콜 버전, auth method를 보고, 버전은 보지 않는다.
3. 버전 파싱: 새 함수를 만들지 않는다. 기존 `parseCliVersion`·`versionStatus`(`conversation/sessions.ts:24-31`)에 P1의 `agy --version` 출력을 fixture 행으로 더한다. `+build` 같은 접미사는 P1 출력에 있을 때만 다룬다.
4. `fencedEverywhere`·`fencePolicy`의 Antigravity 행, 그리고 `acpExec` launch가 fence를 쓰는지 확인하는 행. 기존 표 테스트를 고친다.
5. 시작 시 `agent-runtimes/antigravity-acp/` 삭제 대상 판정. userData 아래 그 경로만 지우고, 링크를 따라가지 않는다.
6. 재로그인 판정: 새 함수를 만들지 않는다. vault는 adapter의 `vault` 목록만 꺼내 놓는다(`agentAuth/storage.ts:98`, `manager.ts:858`). 그래서 경로가 바뀌면 status가 이미 `disconnected`가 된다. P-호환이 실패했으므로 `manager.test.ts`에 그 행을 더한다.

## 형식 변경

- JSON Schema: 바뀌지 않는다(위 CLI·schema 참고).
- `sessions.v1`, conversation 기록: provider id는 그대로 `antigravity`다. 세션 위치가 바뀌면 완료 조건 5에 따라 예전 대화는 `session_unavailable`이 된다.
- vault: 보관하는 파일 경로가 바뀔 수 있다(P2). vault 이미지 형식은 그대로다.

## 컨벤션 영향

ARCHITECTURE §1 컨벤션과 `doan check` 규칙에는 영향이 없다.

## 결정 영향

- **ARCHITECTURE §7 'Antigravity server'(승인된 예외)**: 예외를 없앤다. Doan이 직접 내려받아 실행하는 바이너리가 사라지므로 범위가 줄어드는 변경이다.
- **ARCHITECTURE §7 'Agent authentication'**: Doan은 외부 자격 증명을 읽거나 쓰지 않는다. 이 규칙은 지킨다. `agy`는 Doan 프로필(`HOME`·`GEMINI_HOME`)로만 실행하고, 그 밖에 쓰면 PoC 실패다.
- **'Antigravity identity exception'**: 예외를 없앤다. 이메일은 프로필 토큰 파일의 `id_token_email`에서 읽는다(Claude가 `.claude.json`에서 읽는 것과 같은 방식). `identity: "google-userinfo"`와 Google userinfo 조회 코드(`manager.ts` `googleLookup`)를 지우고, `antigravityStatus`가 이 필드를 `account.email`로 넣는다. 필드가 없거나 읽을 수 없으면 이메일 없이 둔다(spec 완료 조건 7, tasks Q8).
- **PRODUCT §5 item 1 'Permission picker'·'Questions'**: Antigravity Full access는 서버 모드가 아니라 실행 인자로 보이게 하는 예외로, Antigravity 질문은 턴 끝 popover와 다음 메시지 답으로 고친다(tasks Q6·Q7, 9).
- **'Fence'**: Antigravity sign-in이 fence 밖에서 돌던 근거는 "Doan이 해시로 검증한 바이너리"였다. 이 근거가 사라지므로 모든 Antigravity 프로세스를 fence 안으로 옮긴다. 사람의 HOME에서 도는 tool facts의 `--version`만 다른 provider와 같이 fence 밖이다.
- **'Versions'**: Antigravity가 최소 버전 규칙에 들어온다. 최대 버전은 두지 않는다(사람이 결정). 처음 정하는 최소 버전도 'Versions'가 나열한 실제 앱 표면 확인을 거친다(tasks 7).
- **PRODUCT §5 item 0**: "(Antigravity has none: Doan downloads its server)"를 지우고, Antigravity도 Install·Update를 갖게 한다. sign-in 링크 자동 열기와 주소 붙여 넣기 규칙은 P3 결과에 맞춘다.

## PoC 의존

PoC는 `.scratch/antigravity-agy-cli/`에서 한다. P1의 `agy` 설치(실제 `~/.local/bin`, tasks Q1)만 빼면 실제 HOME, 실제 `~/.gemini`, 실제 Keychain은 건드리지 않는다.

**실행 규칙**
- 로그인은 임시 프로필로 새로 하고, 브라우저 승인은 사람에게 요청한다(AGENTS.md 'Real agent sign-ins').
- 모든 probe는 PATH를 직접 지정한다(POSTMORTEM 2026-10의 2026-11-17 재발 항목).
- P2·P4는 새 `fencePolicy`로 감싸 돌리고, sandbox 거부 로그를 기록한다. fence 밖에서만 돌리면 쓰기 allowlist를 정할 수 없다.
- Keychain 대화상자가 뜨면 입력하지 않고 바로 멈추고 보고한다. 이것만으로 P2 실패다.

**항목** — 하나라도 실패하면 feature를 닫는다.

- **P1. 설치와 `agy acp`**
  - 통과: 공식 Google 출처의 install 명령과 설치 페이지가 있다. `agy acp --help`(또는 같은 하위 명령)가 exit 0이고 stdio ACP 서버를 띄운다.
  - 기록할 것:
    - `agy --version` 출력과 update 하위 명령, 그것이 생긴 버전(floor)
    - 실제 HOME과 `HOME=<tmp>`에서 `agy --version`이 같은지, update가 PATH의 바이너리를 바꾸는지
    - Homebrew 설치 경로가 있는지
    - 설치 스크립트가 바꾼 파일(rc 파일의 PATH 줄, `~/.gemini`)
    - 스크립트가 CLI만 설치하는지 IDE도 설치하는지. IDE도 설치하면 Terminal 문구와 About의 이름을 다시 정한다.
- **P2. 저장소 격리**
  - 설정: `HOME=<tmp 프로필>`, `GEMINI_HOME=<tmp 프로필>/.gemini`, 파일 저장소 스위치 후보(`AGY_ACP_FORCE_FILE_STORAGE=1` 등)로 `agy acp`를 띄운다.
  - 할 것: initialize, 로그인, 대화 한 턴, 로그아웃을 한다. 사람의 HOME으로 tool facts처럼 `agy --version`도 따로 실행한다.
  - 기준선: P1 설치 뒤에 잡는다.
  - 관찰할 것:
    - (a) 토큰 파일 경로와 필드 이름(값은 적지 않는다)
    - (b) 실제 `~/.gemini` 재귀 listing(상대 경로, 크기, mtime)
    - (c) Keychain 항목 `gemini | antigravity`의 속성
    - (d) `SecurityAgent` 감시(200 ms)
    - (e) 같은 시간대의 `agy` 프로세스 감시. Orca나 사람의 `agy`가 쓸 수 있다(POSTMORTEM 2026-11-09).
    - (f) sandbox 거부 로그
  - 통과: PoC pid 트리가 실제 `~/.gemini`·Keychain에 쓴 것이 0건이다. 변화가 있으면 그 쓰기가 모두 PoC pid 트리 밖의 프로세스에서 나왔어야 한다. `SecurityAgent`도 뜨지 않아야 한다.
- **P-호환. 1.3.0 연결과 세션 이어받기**
  - 할 것: 임시 프로필에서 고정 서버 1.3.0으로 로그인하고 한 턴 대화한다. 그다음 같은 프로필로 `agy acp`를 띄운다.
  - 통과: `initialize`가 인증된 상태로 오고, 옛 세션의 `session/load`가 된다.
  - 실패: feature를 닫지 않는다. 완료 조건 5의 "읽지 못하면" 분기로 간다.
- **P3. 로그인 흐름**
  - 기록할 것: `initialize`의 `agentInfo`(name, version)와 `authMethods`, 링크가 오는 경로(`$BROWSER` 훅인지 stderr인지, `agy`가 브라우저를 직접 여는지), redirect host, stderr 줄 모양, `initialize` 응답 시간. 확인 방법은 가짜 `open`과 기록용 `$BROWSER`다(POSTMORTEM 2026-10 login link).
  - 통과: 로그인 방법이 있다. redirect가 `127.0.0.1` loopback이다. 로그인 → 토큰이 프로필에 생김 → logout → 토큰 삭제까지 된다. 로그인을 취소(브라우저를 닫거나 Doan에서 취소)하면 프로세스가 끝난다.
- **P4. 프로필 코드, 자동 업데이트, 스킬**
  - 기록할 것:
    - `sandbox_check`를 기록하는 wrapper로 `agy`가 HOME, 캐시, 업데이트 디렉터리에서 읽는 코드(POSTMORTEM 2026-11 decoy·`NODE_COMPILE_CACHE`)
    - `agy` 바이너리의 해시·mtime 전후와 업데이트 디렉터리 변화(`AGY_CLI_DISABLE_AUTO_UPDATE`가 지켜지는지)
    - 언어 서버가 실제 `~/.gemini/antigravity-cli`에 쓰는지(커밋 `dab20053a`의 관찰)
  - 통과:
    - 읽는 코드 목록이 비어 있거나, fence의 read 허용으로 감쌀 수 있다.
    - 자동 업데이트가 일어나지 않는다.
    - 한 턴에서 에이전트가 `doan skill`을 실행한다(stub 경로 확인, POSTMORTEM 2026-11-07).
    - 닫힌 설정 파일(`.gemini/config/mcp_config.json`, `projects/`)에 써야만 동작하는 경우, Cursor의 `acp-config.json`처럼 Doan이 fence 밖에서 미리 만들어 둘 수 있으면 통과다. 그렇게 못 하면 실패다.
- **P5. 대화 표면 동등성**
  - 비교 대상은 1.3.0 fixture다(`app/src/main/conversation/fixtures/acp-antigravity-edits.json`, `acp-context.json`의 Antigravity 항목).
  - 비교할 것:
    - `session/new`, `session/load`, 모델·모드 목록, `session/set_config_option`
    - 질문 형태의 permission(전부 `allow_once`)
    - `usage_update`, 이미지·텍스트 블록
    - `session/cancel`과 백그라운드 명령의 process group(POSTMORTEM 2026-11-22)
    - `available_commands_update`
  - 통과: 차이 목록의 모든 항목이 "같음"이거나 "어댑터만 고치면 됨"이다.
- **P6. (선택) 사용량**: 같은 프로필로 `agy`의 사용량 조회가 Doan 연결을 쓰는지 기록만 한다.

## postmortem에서 가져온 함정

- **2026-11-09**: 실제 `~/.gemini/antigravity-cli/`에 생긴 쓰기를 Doan 탓으로 잘못 돌렸다. 실제로는 Orca가 사람의 `agy`를 돌린 것이었다. 그래서 P2는 process watch와 재귀 listing으로 쓴 프로세스를 가려낸다.
- **2026-10 (2026-11-17 재발)**: `isolatedEnv`가 호출자의 PATH를 넘겨, HOME을 무시하는 `agy`가 실제 상태에 닿았다. 그래서 probe는 PATH를 직접 지정한다.
- **2026-11 decoy / `NODE_COMPILE_CACHE`**: 프로필 아래에서 자기 코드를 읽는 CLI는 `--version`까지 fence 안에서 돌린다. 지금 Antigravity sign-in은 fence 밖에서 돈다(BACKLOG). `agy`로 바꾸면 그 근거가 사라지므로 fence 안으로 옮긴다.
- **2026-11-07**: Antigravity 대화가 doan 스킬 stub 없이 실행됐다. 원인은 `<GEMINI_HOME>/skills`와 `config/skills`의 차이였다. P4에서 다시 확인한다.
- **2026-11-22**: Antigravity 도구 명령이 Stop 뒤에도 자기 process group에서 살아남았다. P5에서 확인한다.
- **2026-11-26 '+build'**: 버전 문법이 두 곳으로 갈리면 판정이 어긋난다. 그래서 `acpOpen`에서 버전 검사를 뺀다.
- **2026-11-01**: sign-in stderr 진단은 서버의 로그 형식에 맞춰져 있다. P3에서 `agy`의 형식을 기록한다.
- **2026-10 login link**: 출력된 URL과 CLI가 스스로 여는 URL을 구분해야 한다. P3에서 가짜 `open`과 기록용 `$BROWSER`로 확인한다.
