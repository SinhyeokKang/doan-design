# Antigravity를 설치된 `agy` CLI로 실행 — design

## 영향받는 구성 요소

**app (main)** — 바뀌는 곳은 거의 다 `app/src/main/agentAuth/`이다.

- `providers.ts` Antigravity 항목
  - `command`를 `agy`로 바꾸고 `acp.args`에 `["acp"]`를 넣는다. 정확한 인자는 P1에서 정한다.
  - `env`는 P2에서 확인한 저장소 스위치로 정한다. 자동 업데이트를 끄는 `AGY_CLI_DISABLE_AUTO_UPDATE=true`도 넣는다. 이 스위치는 provider-usage PoC에서 쓴 적이 있다.
  - `vault`, `sessions`, `settings`(스킬 stub 경로)는 P2와 P4에서 관찰한 경로로 바꾼다.
  - 주석 "replaces the agy CLI"는 지운다.
- `antigravity.ts`
  - 고정 서버(`ANTIGRAVITY_SERVER`, `antigravityServer`, 다운로드·해시·unzip, `INSTALL_FAILED`)를 지운다.
  - 로그인 링크 처리(`signInLink`, `callbackAddress`, `forwardCallback`, `BROWSER_HOOK`)는 남긴다. P3에서 `agy acp`의 링크 모양이 다르면 그에 맞춘다.
- `manager.ts`
  - `acpOpen`은 지금 `agentInfo.name`과 `version`이 고정값과 정확히 같아야 통과시킨다. 이를 "이름이 같고, 버전이 최소 버전 이상"으로 바꾼다.
  - 서버 위치를 찾는 `locate`의 다운로드 분기와 `cli_install_failed` 변환을 지운다.
  - 그러면 Antigravity도 다른 CLI provider처럼 로그인 셸 PATH에서 실행 파일을 찾는다.
- `facts.ts`: Antigravity를 고정된 `found/supported`로 처리하는 분기를 지운다. 다른 provider처럼 `agy --version`을 읽는다. 버전 출력 형식은 P1에서 확인한다.
- `fence.ts`
  - Antigravity를 `fencedEverywhere`에 넣는다. `agy`가 HOME이나 캐시에서 자기 코드를 읽는다면 `--version`과 sign-in까지 fence 안에서 돌려야 한다(POSTMORTEM 2026-11, Copilot·Cursor 재발 항목).
  - `AGENT_RUNTIMES`와 `AGENT_RUNTIME` 파라미터를 지운다.
  - 프로필 안에서 쓸 수 있는 경로 목록(`dirs`, `files`)은 P2에서 관찰한 경로로 바꾼다.
- `installCommand.ts`·`settings.ts`
  - `ExternalTarget`에 `antigravity`를 추가하고, `COMMANDS`에 install과 update 명령을 넣는다. update에는 floor를 함께 적는다.
  - `INSTALL_URLS`에 공식 설치 페이지를 넣는다. 명령과 URL은 P1에서 공식 출처를 확인한 뒤 정한다.
- `minimumVersions.ts`: `antigravity`를 추가한다. 값은 P5에서 표면 전체를 확인한 버전이다.
- `conversation/handshake.ts`: 고정 서버라서 판정하지 않던 예외를 지운다. Antigravity도 Runtime compatibility 판정을 받는다.
- `conversation/providerCommands.ts`: `antigravity.version: "1.3.0"`을 P5에서 확인한 버전으로 바꾼다.
- `about.ts`·`aboutView.ts`: "Downloaded by Doan" 분기를 지우고 다른 provider처럼 버전과 최소 버전을 보여 준다.
- Q2 결정에 따라 userData의 `agent-runtimes/antigravity-acp/`(수백 MB)를 정리하고, `app/runtime/real-state.ts`의 `agent-runtimes/` 항목을 손본다.

**app (renderer)**

- `Onboarding.tsx`와 `SettingsAgents.tsx`에서 Antigravity를 `failed`/`false`로 처리하던 분기를 지운다.
- `homeComposer.ts`의 `cli_install_failed` 문구("Couldn’t download the Antigravity server…")를 정리한다. Antigravity 외에 이 코드를 쓰는 곳은 없다.

**CLI (Go)·schema**: `cli_install_failed`는 `schema/app-socket.v2.schema.json`, `schema/fixtures/cli-envelope/onboarding/mapping.json`, `cli/internal/cli/envelope.go`에 있다. 공개 형식이므로 코드는 지우지 않고 남긴다. 앱이 더 이상 보내지 않을 뿐이다. 형식 버전 `v`는 바뀌지 않는다.

**skills·Agent setup**: 바뀌지 않는다. 터미널 `agy`는 이미 `~/.gemini/config/skills/doan` 링크를 읽는다(`agentSetup/plan.ts:194`). 다만 P4에서 `agy acp`가 같은 경로를 읽는지는 확인한다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. `installChoice(provider, facts)`: Antigravity의 missing → install, 최소 버전 미만이면서 floor 이상 → update, 나머지 → page. 기존 표 테스트에 행만 더한다.
2. `acpOpen`의 서버 판정을 순수 함수 `acceptsAcpServer(init, expected, minimum)`로 뺀다. 이름이 같은지, 프로토콜 버전, 최소 버전 이상인지, auth method가 있는지를 본다. 필요하면 `+build` 접미사도 다룬다.
3. Antigravity 버전 파싱. `agy --version` 출력에서 버전을 읽는다. P1의 실제 출력을 fixture로 삼는다.
4. `fencePolicy` / `fencedEverywhere`의 Antigravity 행. 기존 표 테스트를 고친다.
5. Q2에 따라 파일은 옮기지 않는다. 경로가 바뀌면, 옛 vault 항목만 있는 연결을 "다시 로그인 필요"로 판정하는 함수가 `/tdd` 대상이 된다.

## 형식 변경

- JSON Schema: 바뀌지 않는다(위 CLI·schema 참고).
- `sessions.v1`, conversation 기록: provider id는 그대로 `antigravity`다. 세션 파일 위치(`acp.sessions`)가 바뀌면 Q2 결정을 따른다.
- vault: 보관하는 파일 경로가 바뀔 수 있다(P2). vault 이미지 형식 자체는 그대로다.

## 컨벤션 영향

ARCHITECTURE §1 컨벤션과 `doan check` 규칙에는 영향이 없다.

## 결정 영향

- **ARCHITECTURE §7 'Antigravity server'(승인된 예외)**: 예외를 없앤다. Doan이 직접 내려받아 실행하는 바이너리가 사라지므로 범위가 줄어드는 변경이다.
- **ARCHITECTURE §7 'Agent authentication'**: "Doan never reads, copies or changes those external credentials." 이 규칙은 지킨다. `agy acp`는 Doan 프로필(`HOME`·`GEMINI_HOME`)로만 실행한다. 실제 `~/.gemini`에 쓰거나 Keychain을 건드리면 PoC 실패로 본다.
- **'Antigravity identity exception'**: Google userinfo로 계정 이메일을 찾는 경로는 그대로 둔다. 토큰 파일 위치가 바뀌면 `manager.ts`가 그 파일을 읽는 부분만 고친다.
- **PRODUCT §5 item 0**: "(Antigravity has none: Doan downloads its server)"를 지우고, Antigravity도 Install·Update를 갖게 한다. Antigravity의 sign-in 링크 자동 열기와 주소 붙여 넣기 규칙은 P3 결과에 따라 남기거나 고친다.
- **ARCHITECTURE §7 'Versions'**: Antigravity가 최소 버전 규칙에 들어온다. 처음 정하는 최소 버전은 P5에서 표면 전체를 확인한 버전으로 하고, 그 기록은 커밋 메시지에 남긴다.
- **ARCHITECTURE §7 'Agent usage'**: "`agy` needs its own login"이 바뀔 수 있다(P6). 사용량 표시는 이번 범위가 아니다.

## PoC 의존 (먼저 확인해야 할 가정)

PoC는 모두 `.scratch/antigravity-agy-cli/`에서 한다. P1의 `agy` 설치(실제 `~/.local/bin`)만 빼고 실제 HOME, 실제 `~/.gemini`, 실제 Keychain은 건드리지 않는다. AGENTS.md 'Real agent sign-ins'를 따라, 실제 로그인이 필요하면 임시 agent home에 복사본을 만들어 쓰고 끝나면 지운다. Antigravity는 Doan 자체 연결만 있으므로, PoC에서는 임시 프로필로 새로 로그인한다. 이때 브라우저 승인은 사람에게 요청한다.

- **P1. 설치와 `agy acp` 존재**: 공식 설치 명령과 페이지를 확인하고, 그 스크립트로 실제 `~/.local/bin`에 설치한다(tasks Q1). `agy --version` 출력, `agy acp --help`, update 하위 명령과 그것이 생긴 버전(floor)을 기록한다.
- **P2. 저장소 격리**: `HOME=<tmp 프로필>`, `GEMINI_HOME=<tmp 프로필>/.gemini`, 파일 저장소 스위치 후보(`AGY_ACP_FORCE_FILE_STORAGE=1` 등)로 `agy acp`를 띄운다. 그 상태에서 initialize, 로그인, 대화 한 턴, 로그아웃을 하며 다음을 본다.
  - (a) 토큰이 저장되는 파일 경로
  - (b) 실제 `~/.gemini` 재귀 listing 전후
  - (c) Keychain 항목(`gemini | antigravity`) 속성 전후
  - (d) `SecurityAgent` 프로세스 감시(200 ms)
  - (e) 같은 시간대의 `agy` 프로세스 감시. Orca가 사람의 `agy`를 돌릴 수 있기 때문이다(POSTMORTEM 2026-11-09).
  - 하나라도 어기면 이 feature는 중단한다.
- **P3. 로그인 흐름**: `authMethods`에 `oauth-personal`이 있는지 본다. 링크가 `$BROWSER` 훅이나 stderr로 오는지, redirect가 `127.0.0.1` loopback인지도 확인한다. 예전 `agy`의 print-mode 로그인은 `antigravity.google/oauth-callback`으로 돌아와 코드를 붙여 넣어야 했다. 마지막으로 `logout` 메서드가 있는지 본다.
- **P4. 프로필 코드와 스킬**: `agy`가 HOME, 캐시, 업데이트 디렉터리에서 자기 코드를 읽는지 확인한다. `sandbox_check`를 기록하는 wrapper로 본다(POSTMORTEM 2026-11 'decoy' 항목). 스킬 stub이 읽히는 경로(`<GEMINI_HOME>/config/skills`인지)와 언어 서버가 실제 `~/.gemini/antigravity-cli`에 쓰는지도 확인한다(커밋 `dab20053a`의 관찰).
- **P5. 대화 표면 동등성**: 1.3.0 fixture(`app/src/main/conversation/fixtures/*antigravity*`, `*-context.json`)와 비교한다. 비교할 것은 다음과 같다.
  - `session/new`, `session/load`, 모델·모드 목록, `session/set_config_option`
  - 질문 형태의 permission(전부 `allow_once`)
  - `usage_update`, 이미지·텍스트 블록
  - `session/cancel`과 백그라운드 명령의 process group
  - `available_commands_update`
  - 차이는 fixture로 남긴다. 최소 버전은 이 확인을 통과한 버전으로 한다.
- **P6. (선택) 사용량**: 같은 프로필로 `agy`의 사용량 조회가 Doan 연결을 쓰는지 확인하고 기록만 한다.

## postmortem에서 가져온 함정

- **2026-11-09** — 실제 `~/.gemini/antigravity-cli/`에 생긴 쓰기를 Doan 탓으로 잘못 돌린 적이 있다. 쓴 것은 Orca가 돌린 사람의 `agy`였다. 그래서 P2는 process watch와 재귀 listing으로 쓴 프로세스를 가려낸다.
- **2026-10 recurrence (2026-11-17)** — `isolatedEnv`가 호출자의 PATH를 넘겨, HOME을 무시하는 `agy`가 실제 상태에 닿았다. probe에서 `agy`를 쓸 때는 PATH를 명시한다.
- **2026-11 decoy / `NODE_COMPILE_CACHE`** — 프로필 아래에서 자기 코드를 읽는 CLI는 `--version`까지 fence 안에서 돌린다. 지금 Antigravity의 sign-in은 fence 밖에서 돈다(BACKLOG). `agy`로 바꾸면 이 예외의 근거(Doan이 해시로 검증한 바이너리)가 사라지므로 fence 안으로 옮긴다.
- **2026-11-07** — Antigravity 대화가 doan 스킬 stub 없이 실행된 적이 있다. 원인은 `<GEMINI_HOME>/skills`와 `config/skills`의 차이였다. P4에서 경로를 다시 확인한다.
- **2026-11-22** — Antigravity 도구 명령이 Stop 뒤에도 자기 process group에서 살아남았다. P5에서 `agy acp`로도 같은 처리(`descendantGroups`)가 통하는지 확인한다.
- **2026-10 login link** — 로그인 경로가 출력된 URL과 CLI가 스스로 여는 URL을 구분해야 한다. P3에서 가짜 `open`과 기록용 `$BROWSER`로 어느 쪽인지 기록한다.
