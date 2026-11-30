# Antigravity를 설치된 `agy` CLI로 실행 — tasks

## 결정 (사람이 정함)

- **Q1. PoC에서 `agy`를 어디에 설치할지**: 공식 설치 스크립트로 실제 `~/.local/bin`에 설치하고, feature가 끝날 때까지 둔다. 지울지는 마지막 task에서 다시 묻는다. PoC의 실행은 임시 프로필(`HOME`·`GEMINI_HOME`)로 한다. 설치 뒤에는 사람의 `agy`와 Orca가 실제 `~/.gemini`에 쓸 수 있으므로, P2는 PoC pid 트리의 쓰기만 판정한다.
- **Q2. 기존 Antigravity 연결과 대화**: 파일은 옮기지 않는다. P-호환이 통과하면 그대로 이어지고, 실패하면 기존 재로그인 상태와 `session_unavailable`이 된다. 전용 상태와 문구는 만들지 않는다(spec 완료 조건 5).
- **Q3. 버전 정책**: 다른 provider처럼 최소 버전만 둔다. Doan이 띄우는 프로세스에서는 자동 업데이트를 끈다.
- **Q4. 고정 서버 설치본**: 앱 시작 때 `<userData>/agent-runtimes/antigravity-acp/`를 지운다.
- **Q5. 계정 이메일**: 토큰 파일의 `id_token_email`을 읽는다(Q8로 바뀜).
- **Q6. Full access**: `agy acp`에는 대응 모드가 없으므로, Full access 턴만 `agy acp --dangerously-skip-permissions`로 띄운다. Doan은 턴마다 ACP 프로세스를 새로 띄우므로 턴 단위로 정할 수 있다. 구현 전에 P7로 이 인자를 확인한다.
- **Q7. 질문**: 턴이 끝난 뒤 `ask_question`의 질문과 선택지를 답 popover로 띄우고, 고른 답을 다음 메시지로 보낸다.
- **Q8. 계정 이메일**: 프로필 토큰 파일의 `id_token_email`을 표시용으로 읽는다. Google userinfo 조회와 'Antigravity identity exception'은 없앤다. 계정 식별에는 쓰지 않는다.
- **Q9. Homebrew 설치본**: 다른 provider처럼 설치 경로를 구분하지 않고 Update는 항상 `agy update`를 보인다.

## PoC (구현 전. P1–P5 중 하나라도 실패하면 결과를 BACKLOG에 적고 feature를 닫는다)

통과 기준과 실행 규칙(PATH 지정, fence 안 실행, Keychain 대화상자가 뜨면 즉시 중단)은 design.md 'PoC 의존'을 따른다. 모든 기록은 `.scratch/antigravity-agy-cli/`에 남긴다.

- [x] P1. 설치와 `agy acp`. 검증: 다음을 `p1.md`에 적고, 통과 기준대로 판정한다.
  - 공식 Google 출처의 install 명령·설치 페이지 URL
  - `agy --version`과 `agy acp --help`의 출력과 exit code
  - update floor, 실제 HOME과 `HOME=<tmp>`에서의 `--version` 비교
  - Homebrew 경로, 설치 스크립트가 바꾼 파일, IDE 동시 설치 여부
- [x] P2. 저장소 격리. 검증: `p2.md`에 다음을 남기고 판정한다.
  - 실제 `~/.gemini` 재귀 listing 전후
  - Keychain 속성 전후
  - `SecurityAgent`·`agy` 프로세스 감시 로그
  - sandbox 거부 로그
  - tool facts식 `--version` 실행 결과
  - 판정: PoC pid 트리의 쓰기가 0건이고 `SecurityAgent`가 없으면 통과다.
- [x] P-호환. 1.3.0 연결과 세션 이어받기. 검증: `initialize`의 인증 상태와 옛 세션 `session/load` 결과를 기록한다. 실패하면 Q2의 재로그인 분기로 간다. feature를 닫지 않는다.
- [x] P3. 로그인 흐름. 검증: `agentInfo`, `authMethods`, 링크 경로, redirect host, stderr 줄 모양, `initialize` 응답 시간을 기록한다. 로그인 → 토큰 생성 → logout → 토큰 삭제, 그리고 로그인 취소 뒤 프로세스 종료까지 되면 통과다.
- [x] P4. 프로필 코드, 자동 업데이트, 스킬. 검증: 다음을 기록하고 통과 기준으로 판정한다.
  - `sandbox_check` wrapper 로그
  - `agy` 바이너리 해시·mtime 전후
  - 한 턴에서 `doan skill`을 실행했는지
  - 실제 `~/.gemini/antigravity-cli`의 변화(pid로 귀속)
- [x] P5. 대화 표면 동등성. 검증: 새 fixture와 1.3.0 fixture(`acp-antigravity-edits.json`, `acp-context.json`의 Antigravity 항목)의 차이 목록을 적는다. 모든 항목이 "같음"이거나 "어댑터만 고치면 됨"이면 통과다. 통과하면 최소 버전 후보를 정한다.
- [x] P6. (선택) 사용량 조회. 검증: 결과를 기록한다.
- [x] P7. Full access 인자(Q6). 검증: 임시 프로필에서 `agy acp --dangerously-skip-permissions`로 편집·명령·질문 턴을 하나씩 돌린다. `session/request_permission`이 오지 않고 편집과 명령이 실행되면 통과다. 이때 `session/new`의 모드 목록과 현재 모드, `ask_question`이 여전히 pending으로 오는지도 기록한다. 실패하면 Full access를 Antigravity에서 빼고(PRODUCT 'Permission picker' 그대로) 사람에게 알린다.
- [x] P-정리. 임시 프로필을 sign-out하고 삭제한 뒤 listing이 비었는지 확인한다. 실제 `agy`는 Q1대로 둔다. 검증: 임시 프로필 경로 listing이 없다.
- [x] P-기록. PoC 결과(버전, 통과·실패, 날짜)를 이 파일의 'PoC 결과'에 적고 design.md를 P1–P5 결과로 고친다. 이때 정해지는 것: 인자, env, 경로, update 유무, `AUTO_OPEN`, stderr 진단, fence allowlist.
  - **커밋 경계**: `docs(feature): antigravity-agy-cli PoC results`

## 구현 (PoC 통과 후)

0. [ ] fixture: P1의 `agy --version` 출력과 P5의 새 ACP 기록을 `app/src/main/conversation/fixtures/`에 넣는다. 출처는 그 폴더의 `README.md`에 적는다. 검증: `npm --prefix app test` green(기존 테스트에 영향 없음).
   - **커밋 경계**
1. [ ] 순수 함수 테스트(red). 대상:
   - `installChoice`의 Antigravity 행
   - `acceptsAcpServer`(버전 검사 없음)
   - `parseCliVersion`·`versionStatus`의 `agy` 행
   - `fencedEverywhere`·`fencePolicy`의 Antigravity 행과 `acpExec` fence 행
   - 시작 시 삭제 대상 판정
   - P-호환이 실패했다면 `manager.test.ts`의 경로 변경 → `disconnected` 행
   - 검증: `npm --prefix app test`에서 새 테스트가 red다.
2. [ ] 순수 함수 구현. 검증: `npm --prefix app test` green.
   - **커밋 경계**
3. [ ] main 교체(design '영향받는 구성 요소' app (main)).
   - 대상 파일:
     - `agentAuth/providers.ts`, `manager.ts`(`acpExec`의 args와 fence, `acpOpen`, stderr 진단, locate), `facts.ts`, `fence.ts`, `antigravity.ts`(다운로드 코드 삭제)
     - `index.ts`, `installCommand.ts`, `settings.ts`, `conversation/prepare.ts`, `minimumVersions.ts`, `handshake.ts`, `providerCommands.ts`
     - `about.ts`, `aboutView.ts`, `onboarding/service.ts`, `agentAuth/types.ts`
   - 함께 고칠 기존 테스트: `providers.test.ts`(env), `about.test.ts`, `facts.test.ts`, `fence.test.ts`, `antigravity.test.ts`, `manager.test.ts`, handshake·installCommand 표 테스트
   - 검증: `npm --prefix app run typecheck`, `npm --prefix app run lint`, `npm --prefix app test` green
   - **커밋 경계**
4. [ ] 시작 시 `agent-runtimes/antigravity-acp/` 삭제와 `app/runtime/real-state.ts` 갱신(`AUTH_FILES`에 `.local/bin/agy`, `METADATA_ONLY` 주석, `USER_DATA`의 `agent-runtimes` 유지). 검증: `node --test 'app/runtime/*.test.ts'`와 `npm --prefix app test` green.
   - **커밋 경계**
5. [ ] renderer 정리. 함께 `SettingsAbout.test.tsx` 등 기존 테스트를 고친다. 검증: `npm --prefix app test` green.
   - `Onboarding.tsx`·`SettingsAgents.tsx` 분기 삭제
   - `agentAuthView.ts:60,148`, `homeComposer.ts:141` 문구 삭제
   - P3 결과에 따른 `agentSignIn.ts`·`OPENS_OWN_BROWSER`
   - **커밋 경계**
6. [ ] `node .agents/skills/verify/scripts/verify.mjs`. 검증: 통과.
7. [ ] 실제 앱 확인(`/runtime-test`).
   - **준비**
     - 격리된 앱을 쓴다. fake `SHELL`의 PATH에서 실제 `~/.local/bin`을 뺀다. 그래야 "agy 없음"을 만들 수 있다.
     - Install은 Terminal에 명령이 보이는 것까지만 확인하고 Control-C로 끝낸다. 실제로 누르면 사람의 로그인 셸에서 실제 `~/.local/bin`에 설치된다.
     - 그 뒤 실제 `agy`로 가는 링크를 `<tmp HOME>/.local/bin/agy`에 두고 Check again을 누른다.
   - **확인할 것**: ARCHITECTURE §7 'Versions'에 나열된 표면 전체다.
     - sign-in 유지, 새 sign-in이 프로필에만 저장되고 취소된 교체 뒤에도 남는지
     - 고른 모델로 새 대화, 재시작 뒤 이어 하기
     - permission 하나 허용·하나 거부, 매핑된 permission 모드 전부
     - Send now와 Stop(백그라운드 명령 포함)
     - silent-failure 항목: 번들 `doan`이 tool PATH에서 먼저 잡히는지, `doan` 스킬을 찾는지
     - Antigravity 질문, 기존 연결 경로(Q2)
     - 대화가 진행 중일 때 `agy`를 바꾸면 진행 중인 턴은 이어지고, 다음 실행이 새 버전으로 판정되는지
   - 모든 단계에서 process watch를 돌린다.
   - 검증: real-state 스냅샷 전후가 같다. PoC pid 트리 밖의 변화는 pid로 귀속한다. 각 항목의 스크린샷과 기록이 `.scratch/`에 있다. 통과한 버전을 최소 버전으로 정한다.
8. [ ] `/code-review`, `/refactor`. 검증: 남은 🔴 없음.
9. [ ] 문서 승격과 삭제.
   - PRODUCT §5 item 0: Antigravity Install·Update, "Doan downloads its server" 삭제, P3에 따른 sign-in 링크 규칙. P5에서 다르게 나온 항목이 있으면 그 PRODUCT 규칙도 고친다.
   - PRODUCT §5 item 1 'Permission picker'(Antigravity Full access는 실행 인자, Q6)와 'Questions'(턴 끝 popover와 다음 메시지 답, Q7).
   - ARCHITECTURE §7: 'Antigravity server'와 'Antigravity identity exception' 예외 삭제(Q8). 'Install and Update commands', 'Versions', 'Runtime compatibility', 'Profiles', 'Fence'(Not fenced 목록, `AGENT_WRITES`), 'Browser links', 'Known limits', 'Agent usage'(P6), 'Context window usage'를 고친다.
   - BACKLOG
     - 32(usage)와 75(unfenced sign-in)를 고치거나 지운다.
     - 9, 49, 231, 232의 "server 1.3.0" 문구를 손본다.
     - P-호환이 실패했다면 옛 대화의 막다른 안내를 알려진 한계로 적는다.
   - 그 뒤 `docs/features/antigravity-agy-cli/`를 지운다.
   - 검증: `rg -n "Doan downloads its server|agy-acp-server|dl.google.com/agy-extensions|ANTIGRAVITY_SERVER|AGENT_RUNTIME\b|Downloaded by Doan|sign-in server|Couldn’t download" docs app/src`가 비어 있다.
   - **커밋 경계**: 문서마다 커밋을 나눈다.
10. [ ] 실제 `~/.local/bin/agy`를 지울지 사람에게 묻는다(Q1). 검증: 사람의 답대로 처리했다.

## PoC 결과

2026-11-30, `agy` 1.5.20(`/tmp` 복사본, `agy update`로 받음)과 1.5.15(실제 `~/.local/bin/agy`). 원시 기록은 `.scratch/antigravity-agy-cli/`(`p1.md`–`p6.md`, `pcompat.md`, `records/`)에 있다.

**판정: P1–P5 통과. 구현으로 넘어간다.** 다만 P3·P4·P5는 어댑터 수정이 있어야 통과다. 아래 네 가지는 사람이 Q6–Q9로 정했고, Q6 때문에 구현 전에 P7을 돈다.

| 항목 | 결과 | 요약 |
|---|---|---|
| P1 | 통과 | 공식 설치 `curl -fsSL https://antigravity.google/cli/install.sh \| bash`(`https://antigravity.google/docs/getting-started?tab=cli`), CLI만 `~/.local/bin/agy`에 설치한다. `agy acp --help` exit 0. `agy --version`은 `1.5.15`처럼 접두사 없이 출력하고, 실제 HOME과 임시 HOME에서 같다. `agy update`는 HOME과 상관없이 자기 실행 파일을 바꾼다(옆에 `agy.<ns>.old`를 남김). 설치 스크립트는 `agy`가 이미 있으면 업데이트하지 않고 끝난다. floor는 1.5.0(`agy acp`가 생긴 버전)이다 |
| P2 | 통과 | 토큰은 `<HOME>/.gemini/antigravity-cli/antigravity-oauth-token`(0600)에 있다. `agy`는 `GEMINI_HOME`을 읽지 않고 HOME만 본다. 저장소 스위치는 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true`다. 실제 `~/.gemini`의 변화는 모두 Orca(`agy --version`, `agy -p /usage`)와 ego-browser 스킬 링크에서 나왔고, PoC pid 트리의 쓰기는 0건이다. Keychain 항목은 그대로이고 `SecurityAgent`는 0건이다. tool facts식 `--version`도 아무것도 쓰지 않는다 |
| P-호환 | 실패 | `agy`는 1.3.0 저장소(`.gemini/antigravity-acp/`)를 한 번도 열지 않았다. Q2의 재로그인 분기로 간다. 1.3.0 서버 자체는 돌리지 않았다 |
| P3 | 통과(어댑터 수정) | `agy`는 `$BROWSER`를 무시하고 PATH의 `open`으로 링크를 연다. stderr에는 아무것도 출력하지 않는다. 링크는 `https://accounts.google.com/o/oauth2/auth`, redirect는 `http://localhost:<port>/auth/callback`(listener는 127.0.0.1)이다. 로그인 → 토큰 생성 → logout → 토큰 삭제, 취소 → 종료까지 됐다. `initialize`는 보통 70 ms 안팎이다 |
| P4 | 통과(폴더 미리 생성) | 자동 업데이트는 일어나지 않았고(스위치 유무와 상관없음), 에이전트가 프로필 stub을 읽고 `doan skill`을 실행했다. `.gemini`를 닫고 `antigravity-cli/`만 열어도 동작한다. 다만 Doan이 `.gemini/antigravity-cli/`와 `config/{config.json, mcp_config.json, .migrated, projects/}`를 미리 만들어 둬야 한다. 빈 프로필은 sign-in을 시작하지 못한다 |
| P5 | 통과(어댑터 수정) | 아래 차이 목록 참고. 최소 버전 후보는 1.5.20이다(P5를 모두 돈 유일한 버전) |
| P6 | 됨 | `agy -p /usage --output-format json`이 Doan 프로필과 fence 안에서 그룹별 남은 비율과 reset 시각을 준다 |
| P7 | 통과 | 2026-11-30, 1.5.20. `agy acp --dangerously-skip-permissions`에서는 편집, 워크스페이스 안 명령, 워크스페이스 밖 쓰기(`/tmp`)가 permission 요청 없이 실행됐다. 같은 프로필에서 인자 없이 돌리면 세 가지 모두 permission을 물었다. 인자를 줘도 `session/new`의 현재 모드는 `default`로 온다. `ask_question`은 인자가 있어도 pending으로 남고 턴이 끝난다 |
| P-정리 | 됨 | 임시 프로필은 sign-out한 뒤 지웠고 listing이 비었다. 실제 `agy` 1.5.15는 Q1대로 남겼다 |

**P5 차이 목록** (1.3.0 fixture 대비)

1. `session/new`에 `configOptions`(model, thought_level, mode)와 `_meta.antigravity.tier`가 더해졌다. 모델 id는 모델과 effort를 합친 값(`gemini-4-hydrogen-high`)이다. 합친 id로 `set_config_option`을 보내면 받아들인다 → 어댑터만.
2. 모드는 `default`, `accept-edits`, `auto`, `plan`이다. `auto_edit`·`yolo`는 없다 → acceptEdits는 `accept-edits`로 바꾸면 된다. Full access는 대응하는 모드가 없다(Q6).
3. `session/load`는 재시작 뒤에도 되고 기록을 다시 보낸다. thought level은 기본값으로 돌아온다 → 1.3.0과 같이 열 때마다 다시 설정한다.
4. permission 옵션(`allow`/`allow_once`, `deny`/`reject_once`)은 같다. 순서(`tool_call` → `tool_call_update` pending → request), 제목(`File notes.txt`), `rawInput` 키, 거부 문구가 다르다 → 어댑터만. 편집 줄 수 집계는 다시 확인한다.
5. 질문이 permission 모양으로 오지 않는다. `ask_question` tool call이 pending으로 남고, 에이전트가 질문을 본문으로 쓴 뒤 턴이 끝난다. 다음 prompt가 답이 된다 → 지금 방식으로는 Doan의 질문 카드가 뜨지 않는다(Q7).
6. `usage_update`는 같다. prompt 결과에 토큰 `usage`가 더해졌다.
7. Stop: `session/cancel`에 바로 `cancelled`로 답하고, 전경 명령과 자기 process group의 백그라운드 명령이 모두 끝난다.
8. `available_commands_update`가 12개 명령(goal, compact, schedule, browser, plan, grill-me, learn, agy-customizations, antigravity-guide, doan, run-workflow, swarm)을 보낸다. 1.3.0은 보내지 않았다 → `providerCommands`와 PRODUCT 'Built-in commands'를 손본다.
9. 이미지 블록은 받는다. 붙여 넣은 텍스트 블록, 다중 선택 질문, Doan fence 안의 Auto 모드 터미널 sandbox는 확인하지 않았다.

**PoC 뒤에 정한 것**: Full access는 실행 인자(Q6), 질문은 턴 끝 카드(Q7), 이메일은 `id_token_email`(Q8), Homebrew 설치본도 `agy update`(Q9)다. 위 '결정' 참고.