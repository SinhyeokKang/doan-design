# Grok Build 프로젝트 신뢰, 프로젝트 스킬, 내장 커맨드 — spec

## 사용자

- **사람**: Grok Build 대화의 composer에서 Presets 팝오버의 Project 탭과 `/` 목록으로 저장소의 프로젝트 스킬과 확인된 내장 커맨드를 고르고 보낸다. Claude Code, Codex, Antigravity와 같다.
- **에이전트(Doan 안의 Grok Build)**: 저장소의 AGENTS.md와 프로젝트 스킬·커맨드를 불러온 상태로 턴을 돈다. 그래야 "Use the project skill `<name>`." 줄을 받았을 때 그 스킬을 쓸 수 있다.

## 문제 (관찰한 사실)

2026-12-09 격리 HOME probe(grok 1.0.98, x.ai 테스트 계정, `grok agent stdio`)에서 확인한 것:
- Doan이 Grok Build를 돌릴 때 폴더를 신뢰하지 않는다. 실제 Doan Grok 프로필 `.grok/`에 `trusted_folders.toml`이 없고, Doan 코드에는 신뢰를 주는 경로가 없다. 신뢰하지 않은 폴더에서 Grok은 아래를 모두 건너뛴다(`~/.grok/docs/user-guide/10-hooks.md`, `08-skills.md`, `12-project-rules.md`).
  - 저장소의 AGENTS.md: 실제 턴으로 확인했다. AGENTS.md에 "End every reply with the single word PINEAPPLE."을 두었을 때, 신뢰 없는 턴은 따르지 않았고 `GROK_FOLDER_TRUST=0` 턴은 따랐다.
  - 프로젝트 스킬과 커맨드
  - 프로젝트 hook, 프로젝트 MCP 서버
- 신뢰가 있으면 ACP `available_commands_update`가 프로젝트 항목마다 `_meta: {scope: "local", path, bareName, qualifiedName}`을 함께 보낸다. 대상은 `.grok/skills`, `.agents/skills`, `.claude/skills`, `.claude/commands`, `.cursor/commands`다. 사용자 스킬은 `scope: "user"`, 번들 스킬은 `scope: "bundled"`, 워크플로는 `workflowSource`로 구분된다.
- Doan은 Grok Build에 스킬 목록을 `{skills: []}`로 돌려준다(ARCHITECTURE 'Project skills'). PRODUCT §5 item 1은 "Grok Build has no verified built-in commands"라고 적고 있어서 composer에 Project 탭도 내장 커맨드도 없다.

## 완료 조건

1. Doan이 띄우는 모든 Grok Build 프로세스(대화, 목록 읽기)는 등록된 프로젝트 폴더를 신뢰한다. AGENTS.md에 둔 규칙을 Grok Build 대화의 실제 턴이 따른다.
2. Grok Build를 고른 composer는 Claude Code·Codex·Antigravity와 같은 규칙(PRODUCT §5 item 1 'Project skills': 탭, `/` 목록, 강조, 고정 줄, 읽는 시점, 30초 재사용)으로 프로젝트 스킬을 보여 준다. 목록은 Grok이 보고한 `scope`가 프로젝트인 항목만 담는다. `doan`과 사용자·번들 스킬, 워크플로는 넣지 않는다.
3. 프로젝트 스킬을 골라 보내면 실제 Grok Build 턴이 그 스킬을 쓴다(실제 턴으로 확인).
4. 실제 Doan 대화에서 동작을 확인한 Grok 내장 커맨드만 표에 올린다. 후보는 `/compact`, `/context`, `/session-info`이고, 확인한 CLI 버전을 함께 적는다. 확인하지 못한 커맨드는 표에 넣지 않는다.
5. 목록 읽기가 실패하면 다른 provider와 같다. 스킬 탭이 생기지 않거나 마지막 목록을 유지하고, Send는 그대로 동작한다.

## 비목표

- 사용자 스킬(`~/.grok/skills`), 번들 스킬, 워크플로(`.grok/workflows`)를 목록에 넣는 것. 다른 provider와 같은 제외 범위다.
- `/always-approve`, `/goal`, `/loop`, `/memory`, `/flush`, `/dream`, `/feedback`, `/deep-research`, `/workflow`를 내장 커맨드 표에 넣는 것. 권한을 바꾸거나 스스로 반복하는 커맨드는 Out of scope 4와 권한 모드 규칙에 걸린다.
- 폴더 신뢰를 프로젝트별로 고르는 설정.
- GitHub Copilot 프로젝트 스킬.

## PRODUCT 변경 (마지막 task에서 반영)

- §5 item 1 'Project skills': 대상에 Grok Build를 넣고, 무엇을 담는지(Grok이 프로젝트로 보고한 스킬과 커맨드)를 적는다.
- §5 item 1 'Built-in commands': Grok Build의 확인된 커맨드와 버전을 넣고 "Grok Build has no verified built-in commands"를 지운다.
- Doan이 Grok Build 프로세스에 등록 프로젝트 폴더 신뢰를 준다는 것과, 그래서 저장소의 AGENTS.md, 프로젝트 hook, 프로젝트 MCP 서버가 fence 안에서 불러와진다는 것(2026-12-09 사용자 결정). 위치는 §3 In scope 6이나 §5 item 1 중 Claude Code의 프로젝트 설정을 다루는 곳에 둔다.
