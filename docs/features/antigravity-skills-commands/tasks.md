# Antigravity(`agy`) 프로젝트 스킬 및 프로바이더 커맨드 지원 — Tasks

> 각 태스크는 `/deliver`의 커밋 경계 기준이다. 라이브 PoC → 순수 함수 → main/runner/service(I/O) → renderer/UI → 실앱 검증·문서 승격 순서로 진행한다.

## Task 0. `agy` 프로젝트 스킬 & 빌트인 커맨드 라이브 PoC
- 격리된 임시 프로필(클론된 실제 `agy` 로그인, outer userData fence, 종료 시 임시 홈·키체인 정리)과 `.agents/skills/sample-skill/SKILL.md`가 있는 임시 레포에서 프로브(`.scratch/poc/antigravity-skills-commands/probe.mjs`)를 실행한다:
  1. `agy` CLI 스킬 조회 서브커맨드 유무 및 `agy acp` `session/new`의 `available_commands_update` 실제 페이로드 확인(프로젝트 스킬 포함 여부·출처 구분 필드 유무·`session/new` 응답 전/후 도착 타이밍·소요 시간·빈 세션 파일 생성 여부). 출처 구분 수단이 없으면 `.agents/skills/`를 직접 읽지 않고 중단·재결정한다.
  2. 후보 빌트인 커맨드(`/compact`, `/goal`, `/grill-me`, `/learn`, `/plan`, `/schedule`, `/browser`, `/swarm` 등) 라이브 실행 및 `/compact` 턴의 ACP 전체 프레임 수집(라이브 boundary 신호·`usage_update`·재개 턴 확인).
  3. `"Use the project skill \`sample-skill\`."` 메시지가 `agy acp`에서 실제로 프로젝트 스킬을 적용하는지 확인.
- PoC 결과를 `spec.md`·`design.md`·`fixtures/acp-antigravity.json` 기준으로 확정한다(충돌 확인 커맨드는 `UNSUPPORTED_COMMANDS.antigravity`에 고정).
- **검증**: `node .scratch/poc/antigravity-skills-commands/probe.mjs` 종료 코드 0, 후보 커맨드별 결과 기록, 임시 HOME·키체인 항목 삭제 확인.

## Task 1. 순수 함수 및 픽스처 (`/tdd` → 구현)
- `app/src/main/conversation/providerCommands.ts` 및 `providerCommands.test.ts`:
  - `COMMAND_ALLOWLIST.antigravity`에 PoC 확인 커맨드·최소 버전 등록, `UNSUPPORTED_COMMANDS.antigravity` 갱신(터미널 전용 6종 + 미허용 `CANDIDATES` + 충돌 확인 `agy` 고유 커맨드).
  - `commandName`, `unsupportedCommand`, `commandBoundary`, `passthroughCommands` 단위 테스트 추가.
- `app/src/main/conversation/skills.ts`, `skills.test.ts`, `skills.commands.test.ts`:
  - `parseAntigravitySkills` 순수 파서 작성 및 테스트(프로젝트 스킬만 허용, `doan` 스텁·글로벌·빌트인 제외, `ROWS`/`NAME`/`DESCRIPTION`/`UNWRITABLE` 보안 제한, 빈 스킬 목록, 손상 응답 시 `session_unavailable` throw, 단일 업데이트 내 중복 제거).
  - `allowedCommands("antigravity", installed)` 테스트 추가(Home·새 대화 고정 반환, `+build` 접미사 포함 버전 게이트, 최소 버전 미달 및 `installed === undefined` 시 빈 배열 반환).
- `app/src/main/conversation/commandRecords.ts` 및 `commandRecords.test.ts`:
  - PoC에서 확인된 `/compact` 라이브 경계선 신호 파서(`antigravityCompacted`) 작성 및 테스트.
- `app/src/main/conversation/fixtures/acp-antigravity.json` 갱신(필요 시).
- **검증**: `npm --prefix app test -- providerCommands skills commandRecords` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(antigravity): add project skill parser, command allowlist and compact signal`

## Task 2. Main 프로세스 스킬 조회·ACP 커맨드·라이브 경계선 연결 (`runners`, `service`, `ipc`)
- `app/src/main/conversation/skills.ts` (`SkillCatalog`), `runners.ts`, `acpRunner.ts`, `service.ts`, `ipc.ts`:
  - `SkillCatalog.skills()`에 `antigravity` 허용 및 PoC에서 확정된 저장 프로필 fenced listing 경로 연결(`readListing` lease 준수, 30초 캐시, 실패 시 이전 캐시 유지·타임스탬프 미기록·재시도, `(root, provider, connectionId, installed)` 키잉).
  - `ipc.ts`에서 `antigravity`는 `SkillCatalog` 고정 allowlist 커맨드와 `service.acpCommands`를 중복 합산하지 않고 `service.acpPassthrough`만 합산한다(프로젝트 스킬 우선).
  - `service.ts`에서 라이브 `/compact` 신호 감지 시 `this.boundary(id, "compacted")` 호출 및 `commandTurns.ts` 기반 재시작 복원 검증.
- `app/src/main/conversation/skills.test.ts`, `runners.commands.test.ts`, `acpRunner.test.ts`, `service.commands.test.ts`, `commandTurns.test.ts` (및 관련 IPC 테스트) 추가:
  - 엣지 케이스: 조회 실패 시 이전 캐시 유지·재시도, 로그아웃/연결 해제 시 빈 목록·lease 해제, 연결/계정 교체 시 `SkillCatalog`와 `this.acpLists` 격리, Cursor·Copilot 비회귀(`SkillCatalog.skills`가 `prepare`/`list`를 호출하지 않고 `{ skills: [] }` 반환).
- **검증**: `npm --prefix app test -- skills runners.commands acpRunner commands commandTurns commandRecords ipc` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(antigravity): wire project skill listing, command handling and live boundary in main`

## Task 3. Renderer 컴포저·스레드 연결 및 테스트 (`useProjectSkills`, `commandView`, `ComposerParts`, `ConversationThread`)
- `app/src/renderer/useProjectSkills.ts`:
  - `antigravity`가 `conversationId === null`(Home·Project Overview·새 대화)에서도 `listConversationSkills`를 호출해 `Project` 탭·`Commands` 탭을 표시하고, 기존 대화(`conversationId !== null`)에서는 `conversationId`를 전달해 `acpPassthrough`를 받도록 분리한다.
  - 새 대화(`null`) → 기존 대화(`conversationId`) 전환 시 같은 `(root, provider, generation)`의 프로젝트 스킬·고정 커맨드가 깜빡이며 사라지지 않도록 유지 전략을 적용한다.
- `app/src/renderer/commandView.ts`, `ComposerParts.tsx`, `DockedComposer.tsx`, `HomeComposerView.tsx`, `ConversationThread.tsx`:
  - Antigravity 선택 시 4개 표면에서 `Project` 탭·`Commands` 탭·`/` 목록·하이라이트·단독 전송·실행 라벨·라이브/재시작 boundary·안내 카드가 기존 규약대로 동작하는지 확인하고 회귀 테스트(`useProjectSkills.test.ts`, `useProjectSkills.commands.test.ts`, `ComposerSkills`, `DockedComposer.commands`, `HomeComposerView.commands`, `ConversationThread` 등)를 추가한다.
- **검증**: `npm --prefix app test -- commandView useProjectSkills ComposerSkills ComposerParts DockedComposer.commands HomeComposerView.commands ConversationThread commandUi conversationStore.commands` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(antigravity): enable project skills and built-in commands in composers`

## Task 4. 격리 실앱 검증 및 전체 게이트 (`/runtime-test` → `/verify`)
- `app/runtime/` 격리(`HOME`, `SHELL`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `userData` 격리 및 종료 시 정리)와 스텁 핸들러를 사용하는 실앱 프로브(`.scratch/runtime-test/antigravity-skills-commands/probe.mjs`)에서 Antigravity의 Home·새 대화·기존 대화 `Project` 탭·`Commands` 탭·`/` 목록·스킬 하이라이트·커맨드 단독 전송·라이브/재시작 boundary·안내 카드 동작을 확인한다.
- **검증**: `npm --prefix app run build`, `node .scratch/runtime-test/antigravity-skills-commands/probe.mjs` (종료 코드 0 및 격리 디렉터리 정리 확인), `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 5. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` (§3 In scope 6, §5 item 1 'Project skills' 및 'Built-in commands' — Antigravity allowlist 커맨드의 Home·새 대화 노출 결정 포함), `docs/ARCHITECTURE.md` (§7 'Project skills' 및 'Provider built-in commands'), `docs/BACKLOG.md`(해결된 `/plan` 등 메모 갱신)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/antigravity-skills-commands/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status`로 삭제·갱신 확인.
- **커밋 경계**: `docs: promote antigravity-skills-commands and remove feature docs`
