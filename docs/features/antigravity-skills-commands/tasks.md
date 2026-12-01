# Antigravity(`agy`) 프로젝트 스킬 및 프로바이더 커맨드 지원 — Tasks

> 각 태스크는 `/deliver`의 커밋 경계 기준이다. 라이브 PoC → 순수 함수 → main/runner/service(I/O) → renderer/UI → 실앱 검증·문서 승격 순서로 진행한다.

## Task 0. `agy` 프로젝트 스킬 & 빌트인 커맨드 라이브 PoC
- 격리된 임시 프로필(클론된 실제 `agy` 로그인, outer userData fence, 종료 시 임시 홈·키체인 정리)과 `.agents/skills/sample-skill/SKILL.md`가 있는 임시 레포에서 프로브(`.scratch/poc/antigravity-skills-commands/probe.mjs`)를 실행한다:
  1. `agy` CLI 스킬 조회 서브커맨드 유무 및 `agy acp` `session/new`의 `available_commands_update` 실제 페이로드 확인(프로젝트 스킬 포함 여부·구분 필드·소요 시간).
  2. 후보 빌트인 커맨드(`/compact`, `/goal`, `/grill-me`, `/learn`, `/plan`, `/schedule`, `/browser`, `/swarm` 등) 라이브 실행 및 `/compact` 후 `usage_update`·재개 턴 확인.
  3. `"Use the project skill \`sample-skill\`."` 메시지가 `agy acp`에서 실제로 프로젝트 스킬을 적용하는지 확인.
- PoC 결과를 `design.md`와 `fixtures/acp-antigravity.json` 기준으로 확정한다(미지원 커맨드는 `UNSUPPORTED_COMMANDS.antigravity`에 고정).
- **검증**: `node .scratch/poc/antigravity-skills-commands/probe.mjs` 실행 및 PoC 기록 확인(임시 프로필/키체인 정리 포함).

## Task 1. 순수 함수 및 픽스처 (`/tdd` → 구현)
- `app/src/main/conversation/providerCommands.ts` 및 `providerCommands.test.ts`:
  - `COMMAND_ALLOWLIST.antigravity`에 PoC 확인 커맨드·최소 버전 등록, `UNSUPPORTED_COMMANDS.antigravity` 갱신.
  - `commandName`, `unsupportedCommand`, `commandBoundary`, `passthroughCommands` 단위 테스트 추가.
- `app/src/main/conversation/skills.ts` 및 `skills.test.ts`:
  - `parseAntigravitySkills` 순수 파서 작성 및 테스트(프로젝트 스킬만 허용, `doan` 스텁·글로벌·빌트인 제외, `ROWS`/`NAME`/`DESCRIPTION`/`UNWRITABLE` 보안 제한, 중복 제거).
  - `allowedCommands("antigravity", ...)` (`+build` 접미사 포함 버전 게이트, `acp` 보고 필터링) 테스트 추가.
- `app/src/main/conversation/fixtures/acp-antigravity.json` 갱신(필요 시).
- **검증**: `npm --prefix app test -- providerCommands skills` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(antigravity): add project skill parser and confirmed command allowlist`

## Task 2. Main 프로세스 스킬 조회·ACP 커맨드 연결 (`runners`, `service`, `ipc`)
- `app/src/main/conversation/skills.ts` (`SkillCatalog`), `runners.ts`, `acpRunner.ts`, `service.ts`, `ipc.ts`:
  - `SkillCatalog.skills()`에 `antigravity` 허용 및 PoC에서 확정된 fenced listing 경로 연결(listing lease `readListing` 준수, 30초 캐시, `connectionId` + `installed` 키잉).
  - `ipc.ts` / `service.ts`에서 프로젝트 스킬과 `acpCommands`·`acpPassthrough` 중복 제거(프로젝트 스킬 우선).
  - `/compact` 등 확인된 커맨드의 실행 라벨·boundary 이벤트(`commandTurns.ts`) 재시작 복원 포함 검증.
- `app/src/main/conversation/skills.test.ts`, `acpRunner.test.ts`, `service.commands.test.ts` (및 관련 IPC 테스트) 추가.
- **검증**: `npm --prefix app test -- skills acpRunner commands ipc` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(antigravity): wire project skill listing and command handling in main`

## Task 3. Renderer 컴포저·스레드 확인 및 테스트 (`commandView`, `useProjectSkills`, `ComposerParts`)
- `app/src/renderer/commandView.ts`, `useProjectSkills.ts`, `DockedComposer.tsx`, `HomeComposerView.tsx`, `ConversationThread.tsx`:
  - Antigravity 선택 시 Home·Overview·캔버스 패널·프로토타입 창에서 `Project` 탭·`Commands` 탭·`/` 목록·하이라이트·단독 전송·실행 라벨·boundary·안내 카드가 기존 Claude/Codex 계약과 동일하게 동작하도록 연결 및 회귀 테스트 추가.
- **검증**: `npm --prefix app test -- commandView useProjectSkills ComposerSkills DockedComposer.commands HomeComposerView.commands` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(antigravity): enable project skills and built-in commands in composers`

## Task 4. 격리 실앱 검증 및 전체 게이트 (`/runtime-test` → `/verify`)
- 격리된 실앱 프로브(`.scratch/runtime-test/antigravity-skills-commands/probe.mjs`)에서 Antigravity 연결(또는 스텁 핸들러)로 Project 탭·Commands 탭·`/` 목록·스킬 하이라이트·커맨드 단독 전송·안내 카드 동작 확인.
- **검증**: `npm --prefix app run build`, `node .scratch/runtime-test/antigravity-skills-commands/probe.mjs`, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 5. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` (§3 In scope 6, §5 item 1 'Project skills' 및 'Built-in commands'), `docs/ARCHITECTURE.md` (§7 'Project skills' 및 'Provider built-in commands'), `docs/BACKLOG.md`(해결된 `/plan` 등 메모 갱신)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/antigravity-skills-commands/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status`로 삭제·갱신 확인.
- **커밋 경계**: `docs: promote antigravity-skills-commands and remove feature docs`
