# Antigravity를 설치된 `agy` CLI로 실행 — tasks

## 결정

- **Q1. PoC에서 `agy`를 어디에 설치할지**: 공식 설치 스크립트로 실제 `~/.local/bin`에 설치한다(사람이 결정). PoC의 실행은 여전히 임시 프로필(`HOME`·`GEMINI_HOME`)로 한다. 설치 뒤에는 사람의 `agy`와 Orca가 실제 `~/.gemini`에 쓸 수 있으므로, P2의 전후 비교는 process watch로 쓴 프로세스를 가려낸다.
- **Q2. 기존 Antigravity 연결과 대화 처리**: `agy acp`가 지금과 같은 토큰·세션 경로(`.gemini/antigravity-acp/acp_token.json`, `.gemini/antigravity-acp/conversations`)를 쓰면 연결과 대화를 그대로 둔다. 경로가 다르면 파일을 옮기지 않는다. 연결은 다시 로그인해야 하는 상태로 보이고, 예전 대화의 이어 하기는 `session_unavailable`이 된다. 문서화되지 않은 형식을 옮기는 코드는 만들지 않는다.

## PoC (구현 전에 끝낸다. P2·P3·P4 중 하나라도 실패하면 결과를 BACKLOG에 적고 이 feature를 닫는다)

- [ ] P1. 설치와 `agy acp` 존재(design 'PoC 의존' P1). 검증: `.scratch/antigravity-agy-cli/p1.md`에 공식 install·update 명령과 출처 URL, `agy --version` 출력, `agy acp --help` 출력, update floor를 적는다.
- [ ] P2. 저장소 격리(P2). 검증: 실제 `~/.gemini` 재귀 listing과 Keychain 속성의 전후가 같고, `SecurityAgent` 감시 로그가 비어 있다. 변화가 있으면 process watch로 쓴 프로세스를 가려낸다.
- [ ] P3. 로그인 흐름(P3). 검증: `initialize`의 `authMethods`와 링크 모양(redirect host, 링크가 온 경로), `logout` 응답을 기록하고, 로그인과 로그아웃이 끝까지 된다.
- [ ] P4. 프로필 코드와 스킬(P4). 검증: `sandbox_check` wrapper 로그로 프로필 아래에서 읽은 코드 목록을 적는다. 한 턴에서 `doan skill`을 찾는지와 실제 `~/.gemini/antigravity-cli`의 변화를 기록한다.
- [ ] P5. 대화 표면 동등성(P5). 검증: 1.3.0 fixture와 같은 항목을 기록한 새 fixture를 만들고 차이 목록을 적는다. 최소 버전 후보를 정한다.
- [ ] P6. (선택) 사용량 조회 기록. 검증: 결과를 문서에 적는다.
- [ ] P-기록. PoC 결과(버전, 통과·실패, 날짜)를 이 파일의 'PoC 결과'에 적고 design.md를 고친다.
  - **커밋 경계**: `docs(feature): antigravity-agy-cli PoC results`

## 구현 (PoC 통과 후)

1. [ ] 순수 함수 테스트(red): `installChoice`의 Antigravity 행, `acceptsAcpServer`, Antigravity 버전 파싱, `fencedEverywhere`·`fencePolicy`의 Antigravity 행, 경로가 바뀐 경우 옛 vault 항목만 있는 연결의 재로그인 판정(Q2). 검증: `npm --prefix app test`에서 새 테스트가 red다.
2. [ ] 순수 함수 구현. 검증: `npm --prefix app test` green.
   - **커밋 경계**
3. [ ] main 쪽 교체
   - `providers.ts`(command, args, env, vault, sessions, stub 경로), `manager.ts`(`acpOpen`, locate), `facts.ts`, `fence.ts`, `installCommand.ts`·`settings.ts`, `minimumVersions.ts`, `handshake.ts`, `providerCommands.ts`, `about.ts`·`aboutView.ts`
   - `antigravity.ts`의 다운로드 코드 삭제
   - 검증: `npm --prefix app run typecheck`, `npm --prefix app run lint`, `npm --prefix app test` green
   - **커밋 경계**
4. [ ] Q2 처리(경로가 바뀐 경우에만 재로그인 상태)와 `agent-runtimes/antigravity-acp/` 정리, `app/runtime/real-state.ts` 갱신. 검증: `node --test 'app/runtime/*.test.ts'`와 `npm --prefix app test` green.
   - **커밋 경계**
5. [ ] renderer: `Onboarding.tsx`·`SettingsAgents.tsx`의 Antigravity 분기 삭제, `homeComposer.ts` 문구 정리. 검증: `npm --prefix app test` green.
   - **커밋 경계**
6. [ ] 실제 앱 확인(`/runtime-test`)
   - 격리된 앱에서 Antigravity 행의 Install(`agy` 없음) → Sign in → 새 대화 → 재시작 후 이어 하기 → permission 하나 허용·하나 거부 → Stop
   - Q2 경로도 확인한다.
   - 실제 `~/.gemini`·Keychain 전후 비교와 process watch를 같이 한다.
   - 검증: `.scratch/`의 스크린샷과 전후 비교 기록
7. [ ] `/agent-eval`: 실제 Antigravity 대화의 skill stub 경로가 바뀌면 실행한다(AGENTS.md: 스킬 stub 변경). 검증: `node eval/run.ts`의 결과 기록.
8. [ ] 전체 게이트. 검증: `node .agents/skills/verify/scripts/verify.mjs` 통과.
9. [ ] 문서 승격과 삭제
   - PRODUCT §5 item 0: Antigravity Install·Update, "Doan downloads its server" 삭제
   - ARCHITECTURE §7: 'Antigravity server' 예외 삭제, 'Install and Update commands', 'Versions', 'Fence', 'Agent usage'(P6 결과), 'Runtime compatibility'
   - BACKLOG: "Antigravity sign-in stays unfenced" 등 관련 항목
   - 그 뒤 `docs/features/antigravity-agy-cli/`를 지운다.
   - 검증: `rg -n "Doan downloads its server|agy-acp-server|Downloaded by Doan" docs app/src`가 비어 있다.
   - **커밋 경계**: 문서마다 커밋을 나눈다.

## PoC 결과

(P-기록에서 채운다)
