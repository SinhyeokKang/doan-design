# Grok Build 프로젝트 신뢰, 프로젝트 스킬, 내장 커맨드 — tasks

검증 명령은 AGENTS.md 'Commands'에 있는 것만 쓴다. `--` 줄은 커밋 경계다.

## T1. PoC (실제 Grok, 격리 HOME, 코드 변경 없음)

- 로그인: `.scratch/` 아래 임시 HOME에서 `HOME=<tmp> BROWSER=/usr/bin/true grok login --oauth`를 하고 ego로 승인한다. Doan vault는 복제하지 않는다.
- 실제 턴: 가장 가벼운 모델에 effort low로 돌린다.
- 정리: 실패해도 반드시 한다. `grok logout`, 임시 HOME 삭제, ego 공간 `finish`.
- 시작점: lead probe 스크립트 `/private/tmp/claude-501/s/455059274708/scratchpad/grok-probe/skills/`(`cmds.mjs`, `cmds2.mjs`, `turnq.mjs`). 경로는 바꿔 쓴다.

확인할 것:
1. `GROK_FOLDER_TRUST=0`이 `session/new`와 `session/load` 모두에서 AGENTS.md와 프로젝트 스킬을 불러오는지. `profileFencedCommand`의 sandbox-exec 정책 안에서도 그런지. 안 되면 `trusted_folders.toml`의 형식과 동작을 확인한다.
2. 상위 폴더(저장소 root 아래 하위 폴더를 cwd로 쓸 때)에서 온 스킬의 `_meta.scope` 값. 이름이 겹칠 때 `name`과 `qualifiedName`.
3. `available_commands_update`가 몇 번 오는지, 프로젝트 항목이 담긴 마지막 업데이트를 판정할 규칙.
4. `/compact`, `/context`, `/session-info`를 `session/prompt`의 텍스트로 보냈을 때 실제로 동작하는지와 그 출력.
5. 프롬프트 앞에 "Use the project skill `<name>`." 줄을 두었을 때 턴이 그 스킬을 쓰는지.
6. 신뢰가 있을 때 `x.ai/folder_trust/request`가 오는지.

검증: 관찰을 design.md에 기록하고 가설이 틀린 곳을 고친다. D1이나 신뢰 방법이 문서와 다르면 고치기 전에 사용자에게 묻는다. `available_commands_update` 원본을 `app/src/main/conversation/fixtures/grok-available-commands.json`으로 저장한다. 경로의 임시 HOME 부분은 지우고, 계정 정보가 없는지 확인한다.

--

## T2. 순수 함수

- `parseGrokSkills`: 프로젝트 scope만, root 안의 경로만, `doan`·이름 충돌 제외, 상한 적용.
- 마지막 목록 판정 함수.
- `providerCommands.ts` 표의 Grok 행. T1에서 확인한 커맨드와 버전만 넣는다.

검증: `npm --prefix app test` 통과. T1 fixture로 사용자·번들·워크플로 항목이 빠지는 것, root 밖 경로가 빠지는 것, 낮거나 모르는 Grok 버전에서 커맨드가 없는 것을 확인한다. `npm --prefix app run typecheck` 통과.

--

## T3. main 배선

- `agentAuth/providers.ts`: Grok 프로세스에 신뢰를 준다(T1에서 고른 방법). (b)라면 `fence.ts`가 `trusted_folders.toml`을 계속 닫아 두는지 확인한다.
- `conversation/skills.ts`: Grok 목록 읽기. `conversationId`가 없으면 listing lease 아래에서 ACP 세션을 열어 읽고, 있으면 runner의 마지막 목록을 읽는다. 읽기 실패는 시간을 저장하지 않는다.

검증: `npm --prefix app test` 통과. 대상은 `skills.test.ts`, `skills.commands.test.ts`, `agentAuth/providers.test.ts`(Grok env 또는 trusted_folders), `fence.test.ts`이고, Grok 읽기의 성공, 시간 초과, 프로세스 종료, 빈 목록 케이스를 다룬다. `npm --prefix app run lint` 통과.

--

## T4. renderer

- Grok을 Project 탭과 `/` 목록의 provider 조건에 넣는다(`useProjectSkills.ts` 등, 필요할 때만).

검증: `npm --prefix app test`의 renderer 테스트 통과. Grok Build를 고르면 Project 탭이 보이고, 목록이 비면 탭이 없다.

--

## T5. 실제 앱 확인 (`/runtime-test`)

격리 userData와 임시 HOME에서 개발 앱을 띄우고, Grok Build는 ego로 새로 로그인한다(vault는 복제하지 않는다). 테스트 저장소에 AGENTS.md 규칙과 `.agents/skills/<x>`를 둔다. 확인할 것:
- Grok Build 대화 턴이 AGENTS.md 규칙을 따르는지
- Project 탭에 `<x>`가 보이는지
- 골라 보낸 턴이 그 스킬을 쓰는지
- 확인된 내장 커맨드 하나가 동작하는지

실제 턴은 가장 가벼운 모델에 effort low로 돌리고, 정리는 실패해도 한다.

검증: `/runtime-test` 보고서와 스크린샷이 남는다. 확인하지 못한 항목은 BACKLOG로 넘긴다.

--

## T6. 문서 승격과 정리

- PRODUCT: spec.md 'PRODUCT 변경' 전부.
- ARCHITECTURE: 'Project skills'의 Grok 분기, 'Provider built-in commands', Grok 폴더 신뢰(D1)와 신뢰를 주는 방법.
- `/postmortem`: Grok 대화가 AGENTS.md를 읽지 않던 결함을 기록한다(2026-11 `HOME_STUB` 건과 같은 종류).
- `docs/features/grok-project-skills/`를 지운다.

검증: `node .agents/skills/verify/scripts/verify.mjs` 통과. `rg -n "Grok Build has no verified built-in commands|for Grok Build and GitHub Copilot \`\{skills: \[\]\}\`" docs/`의 결과가 비어 있다.
