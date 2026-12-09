# Grok Build 프로젝트 신뢰, 프로젝트 스킬, 내장 커맨드 — tasks

검증 명령은 AGENTS.md 'Commands'에 있는 것만 쓴다. `--` 줄은 커밋 경계다.

## T1. PoC (실제 Grok, 격리 HOME, 코드 변경 없음)

- 로그인: `.scratch/` 아래 임시 HOME에서 `HOME=<tmp> BROWSER=/usr/bin/true grok login --oauth`를 하고 ego로 승인한다. Doan vault는 복제하지 않는다. Keychain이나 SecurityAgent 창이 뜨면 입력하지 말고 멈춰서 보고한다.
- 실제 턴: 가장 가벼운 모델에 effort low로 돌린다.
- 정리: 실패해도 반드시 한다. `grok logout`, 임시 HOME 삭제, ego 공간 `finish`.
- 시작점: lead probe 스크립트(`cmds.mjs`, `cmds2.mjs`, `turnq.mjs`)를 `/private/tmp/claude-501/s/455059274708/scratchpad/grok-probe/skills/`에서 이 worktree의 `.scratch/`로 먼저 복사한다. scratchpad는 지워질 수 있다.

확인할 것:
1. 신뢰 방법: `grok agent --trust stdio`(또는 플래그 위치를 바꿔서), `GROK_FOLDER_TRUST=0`, `trusted_folders.toml`을 각각 시험한다. 셋 각각에서 `session/new`와 `session/load`가 AGENTS.md와 프로젝트 스킬을 불러오는지, linked source(`--add-dir` 또는 `additionalDirectories`)도 신뢰되는지, `profileFencedCommand`의 sandbox-exec 정책 안에서도 같은지 본다.
2. scope 값: 저장소 root 아래 하위 폴더를 cwd로 쓸 때 상위 폴더 스킬의 `_meta.scope` 값, 이름이 겹칠 때의 `name`과 `qualifiedName`, 심볼릭 링크로 된 스킬의 `path`.
3. 목록 완성 판정: `available_commands_update`가 몇 번 오는지와 `_x.ai/session/setup` 단계 순서. 프로젝트 스킬이 없는 저장소, 시작하지 못하는 프로젝트 MCP 서버(존재하지 않는 명령)가 있는 저장소에서도 확인한다. 목록이 완성되기까지 걸린 시간을 재고, 시간 제한 값을 정한다.
4. 목록 세션의 부작용: 목록만 연 세션 뒤에 `.grok/sessions`가 늘어나는지, `session/close`로 지워지는지.
5. 내장 커맨드: `/compact`, `/context`, `/session-info`를 `session/prompt` 텍스트로 보냈을 때의 동작과 출력.
6. 스킬 사용: 프롬프트 앞에 "Use the project skill `<name>`." 줄을 두었을 때 턴이 그 스킬을 쓰는지. `.agents/skills`의 스킬 하나, `.claude/commands/*.md` 커맨드 하나로 본다.
7. 신뢰가 여는 것:
   - 신뢰가 있을 때 `x.ai/folder_trust/request`가 오는지
   - 프로젝트 `[permission]`이 적용되는지
   - 프로젝트 `[env]`가 tool shell의 `DOAN_*`와 PATH를 바꾸는지
   - default 모드의 Grok이 저장소 `.grok/config.toml`을 쓰기 전에 묻는지

검증: 관찰을 design.md에 기록하고 가설이 틀린 곳을 고친다. D1~D3이나 신뢰 방법이 문서와 다르면 고치기 전에 사용자에게 묻는다. `available_commands_update` 원본 업데이트들을 `app/src/main/conversation/fixtures/grok-available-commands.json`으로 저장한다. 임시 HOME 경로는 지우고, `grep -rniE "@|eyJ|token" app/src/main/conversation/fixtures/grok-*`가 계정 정보를 찾지 않는지 확인한다.

--

## T2. 순수 함수

- `parseGrokSkills`: 프로젝트 scope(local과 repo), 저장소 root 안의 실제 경로만, `doan`과 이름 충돌 제외, 상한.
- `grokListState`: 완성, 빈 목록, 미완. 규칙은 design.md '프로젝트 스킬 목록' 판정(`response_ready` 뒤 첫 업데이트).
- `providerCommands.ts`: Grok 행(T1에서 동작한 `compact`, `session-info`, 버전 1.0.98). passthrough에서 프로젝트 스킬 이름을 뺀다. 같은 이름이면 스킬이 이긴다.

검증: `npm --prefix app test` 통과. T1 fixture로 다음을 확인한다.
- 사용자·번들·워크플로 항목이 빠진다.
- root 밖 경로와 심볼릭 링크가 빠진다.
- Grok이 `local:compact`(`bareName: compact`)로 보고한 스킬은 빠진다. 이름이 표의 커맨드와 같은 프로젝트 스킬(합성 항목)은 커맨드를 이긴다.
- `response_ready` 앞의 업데이트만 받으면 미완이다(fixture `untrusted-unfenced-first-run`의 앞부분).
- 표에 올린 커맨드는 카드가 아니다(`notAllowed`).
- 낮거나 모르는 Grok 버전에서는 커맨드가 없다.

`npm --prefix app run typecheck` 통과.

--

## T3. main 배선

- `agentAuth/providers.ts`: Grok `acp.args`를 `["--trust", "agent", "stdio"]`로 바꾼다(T1에서 고른 (a)). 로그인·상태 명령에는 붙이지 않는다. `fence.ts`의 `AGENT_WRITES.grok`에 `trusted_folders.toml`이 없는 채로 남는지(신뢰가 저장되지 않는지) 테스트로 고정한다.
- `conversation/skills.ts`: Grok 목록 읽기. listing lease 아래에서 `openAcp`의 collector로 `session/new`를 열고, 판정 뒤 세션과 프로세스를 닫는다. 미완과 오류는 시간을 저장하지 않는다.
- `conversation/ipc.ts`: Grok일 때 `extra`는 `[]`, `passthrough`만 붙인다.

검증: `npm --prefix app test` 통과. 대상은 `skills.test.ts`, `skills.commands.test.ts`, `agentAuth/providers.test.ts`, `fence.test.ts`이고, 새 케이스는 다음과 같다.
- 읽기 결과: 성공, 시간 초과, 프로세스 종료, 빈 목록, 미완(시간 저장 없음)
- 연결 상태: 로그인 안 됨, 만료, 최소 버전 미만, 모르는 버전
- 읽기 중 프로젝트나 provider 전환(늦게 온 답은 버린다)
- linked source의 스킬
- Home 결과와 대화 결과가 캐시에서 섞이지 않음
- 커맨드가 두 번 나오지 않음

`npm --prefix app run lint` 통과.

--

## T4. renderer

- `useProjectSkills.ts`: Grok을 `prelisted`에 넣는다.
- `HomeComposerView.interaction.test.tsx`의 "switching to Grok Build removes skills…"를 바뀐 규칙에 맞춰 뒤집는다.

검증: `npm --prefix app test`의 renderer 테스트 통과. 대상은 다음과 같다.
- Home에서 Grok Build를 고르면 Project 탭이 보인다.
- 목록이 비면 탭이 없다.
- 읽는 중에는 지난 목록을 유지한다.
- Commands 탭에 표의 Grok 커맨드가 보인다.

--

## T5. 실제 앱 확인 (`/runtime-test`)

격리 userData와 임시 HOME에서 개발 앱을 띄우고, Grok Build는 ego로 새로 로그인한다(vault는 복제하지 않는다). worktree에서 돌린다면 main checkout의 Electron을 쓴다. 테스트 저장소에는 AGENTS.md 규칙, `.agents/skills/<x>`, `.claude/commands/<y>.md`를 둔다. 확인할 것:
- Grok Build 대화 턴이 AGENTS.md 규칙을 따르는지
- Home과 대화의 Project 탭에 `<x>`와 `<y>`가 보이는지
- 골라 보낸 턴이 그 스킬을 쓰는지
- 표 후보 커맨드마다 Doan 대화에서 동작하는지: `/compact`는 "Context compacted" 경계와 "Compacting…" 표시, `/context`와 `/session-info`는 응답 출력

동작하지 않은 커맨드는 표에서 빼는 커밋을 같은 PR에 넣는다. 실제 턴은 가장 가벼운 모델에 effort low로 돌리고, 정리는 실패해도 한다.

검증: `/runtime-test` 보고서와 스크린샷이 남는다. 표에는 T5에서 동작한 커맨드만 남는다. 확인하지 못한 항목은 BACKLOG로 넘긴다.

--

## T6. 문서 승격과 정리

- PRODUCT: spec.md 'PRODUCT 변경' 전부(Cards, In scope 6·9, 'Resume and permissions', Permission picker, 'Project skills', 'Built-in commands').
- ARCHITECTURE: 'Project skills'의 Grok 분기, 'Provider built-in commands', 'Fence'(신뢰가 여는 것), 'Agent authentication'(신뢰 방법).
- 공개 문서: README.md의 'Supported agents' 표에 프로젝트 스킬 열이 있으면 Grok Build를 ✓로 하고, 없으면 본문의 프로젝트 스킬 설명에 Grok Build를 넣는다. `web/index.html` 랜딩의 provider 표 'Project skills' 행의 Grok Build 칸을 ✓로 바꾼다. 둘 다 T5에서 확인된 범위만 쓴다.
- `/postmortem`: Grok 대화가 AGENTS.md를 읽지 않던 결함을 기록한다(2026-11 `HOME_STUB` 건과 같은 종류). Fix 줄의 develop squash 커밋은 lead가 병합한 뒤 채운다.
- `docs/features/grok-project-skills/`를 지운다.

검증: `node .agents/skills/verify/scripts/verify.mjs` 통과. 아래 검색의 결과가 비어 있다.

`rg -n "Grok Build has no verified built-in commands|for Grok Build and GitHub Copilot \`\{skills: \[\]\}\`|to a Claude Code, Codex or Antigravity conversation" docs/PRODUCT.md docs/ARCHITECTURE.md`

Grok 카드 목록 문장은 T5 결과와 맞는지 눈으로 확인한다.
