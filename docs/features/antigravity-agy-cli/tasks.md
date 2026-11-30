# Antigravity를 설치된 `agy` CLI로 실행 — tasks

## 결정 (사람이 정함)

- **Q1. PoC에서 `agy`를 어디에 설치할지**: 공식 설치 스크립트로 실제 `~/.local/bin`에 설치하고, feature가 끝날 때까지 둔다. 지울지는 마지막 task에서 다시 묻는다. PoC의 실행은 임시 프로필(`HOME`·`GEMINI_HOME`)로 한다. 설치 뒤에는 사람의 `agy`와 Orca가 실제 `~/.gemini`에 쓸 수 있으므로, P2는 PoC pid 트리의 쓰기만 판정한다.
- **Q2. 기존 Antigravity 연결과 대화**: 파일은 옮기지 않는다. P-호환이 통과하면 그대로 이어지고, 실패하면 기존 재로그인 상태와 `session_unavailable`이 된다. 전용 상태와 문구는 만들지 않는다(spec 완료 조건 5).
- **Q3. 버전 정책**: 다른 provider처럼 최소 버전만 둔다. Doan이 띄우는 프로세스에서는 자동 업데이트를 끈다.
- **Q4. 고정 서버 설치본**: 앱 시작 때 `<userData>/agent-runtimes/antigravity-acp/`를 지운다.
- **Q5. 계정 이메일**: 토큰 파일에 조회용 필드가 없으면 이메일 없이 Connected로 둔다.

## PoC (구현 전. P1–P5 중 하나라도 실패하면 결과를 BACKLOG에 적고 feature를 닫는다)

통과 기준과 실행 규칙(PATH 지정, fence 안 실행, Keychain 대화상자가 뜨면 즉시 중단)은 design.md 'PoC 의존'을 따른다. 모든 기록은 `.scratch/antigravity-agy-cli/`에 남긴다.

- [ ] P1. 설치와 `agy acp`. 검증: 다음을 `p1.md`에 적고, 통과 기준대로 판정한다.
  - 공식 Google 출처의 install 명령·설치 페이지 URL
  - `agy --version`과 `agy acp --help`의 출력과 exit code
  - update floor, 실제 HOME과 `HOME=<tmp>`에서의 `--version` 비교
  - Homebrew 경로, 설치 스크립트가 바꾼 파일, IDE 동시 설치 여부
- [ ] P2. 저장소 격리. 검증: `p2.md`에 다음을 남기고 판정한다.
  - 실제 `~/.gemini` 재귀 listing 전후
  - Keychain 속성 전후
  - `SecurityAgent`·`agy` 프로세스 감시 로그
  - sandbox 거부 로그
  - tool facts식 `--version` 실행 결과
  - 판정: PoC pid 트리의 쓰기가 0건이고 `SecurityAgent`가 없으면 통과다.
- [ ] P-호환. 1.3.0 연결과 세션 이어받기. 검증: `initialize`의 인증 상태와 옛 세션 `session/load` 결과를 기록한다. 실패하면 Q2의 재로그인 분기로 간다. feature를 닫지 않는다.
- [ ] P3. 로그인 흐름. 검증: `agentInfo`, `authMethods`, 링크 경로, redirect host, stderr 줄 모양, `initialize` 응답 시간을 기록한다. 로그인 → 토큰 생성 → logout → 토큰 삭제, 그리고 로그인 취소 뒤 프로세스 종료까지 되면 통과다.
- [ ] P4. 프로필 코드, 자동 업데이트, 스킬. 검증: 다음을 기록하고 통과 기준으로 판정한다.
  - `sandbox_check` wrapper 로그
  - `agy` 바이너리 해시·mtime 전후
  - 한 턴에서 `doan skill`을 실행했는지
  - 실제 `~/.gemini/antigravity-cli`의 변화(pid로 귀속)
- [ ] P5. 대화 표면 동등성. 검증: 새 fixture와 1.3.0 fixture(`acp-antigravity-edits.json`, `acp-context.json`의 Antigravity 항목)의 차이 목록을 적는다. 모든 항목이 "같음"이거나 "어댑터만 고치면 됨"이면 통과다. 통과하면 최소 버전 후보를 정한다.
- [ ] P6. (선택) 사용량 조회. 검증: 결과를 기록한다.
- [ ] P-정리. 임시 프로필을 sign-out하고 삭제한 뒤 listing이 비었는지 확인한다. 실제 `agy`는 Q1대로 둔다. 검증: 임시 프로필 경로 listing이 없다.
- [ ] P-기록. PoC 결과(버전, 통과·실패, 날짜)를 이 파일의 'PoC 결과'에 적고 design.md를 P1–P5 결과로 고친다. 이때 정해지는 것: 인자, env, 경로, update 유무, `AUTO_OPEN`, stderr 진단, fence allowlist.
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
   - ARCHITECTURE §7: 'Antigravity server' 예외 삭제. 'Install and Update commands', 'Versions', 'Runtime compatibility', 'Profiles', 'Fence'(Not fenced 목록, `AGENT_WRITES`), 'Browser links', 'Known limits', 'Agent usage'(P6), 'Context window usage'를 고친다.
   - BACKLOG
     - 32(usage)와 75(unfenced sign-in)를 고치거나 지운다.
     - 9, 49, 231, 232의 "server 1.3.0" 문구를 손본다.
     - P-호환이 실패했다면 옛 대화의 막다른 안내를 알려진 한계로 적는다.
   - 그 뒤 `docs/features/antigravity-agy-cli/`를 지운다.
   - 검증: `rg -n "Doan downloads its server|agy-acp-server|dl.google.com/agy-extensions|ANTIGRAVITY_SERVER|AGENT_RUNTIME\b|Downloaded by Doan|sign-in server|Couldn’t download" docs app/src`가 비어 있다.
   - **커밋 경계**: 문서마다 커밋을 나눈다.
10. [ ] 실제 `~/.local/bin/agy`를 지울지 사람에게 묻는다(Q1). 검증: 사람의 답대로 처리했다.

## PoC 결과

(P-기록에서 채운다)
