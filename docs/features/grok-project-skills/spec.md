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
2. Grok Build를 고른 composer는 Home, 새 대화, 기존 대화 모두에서 Claude Code·Codex·Antigravity와 같은 규칙으로 프로젝트 스킬을 보여 준다(PRODUCT §5 item 1 'Project skills': 탭, `/` 목록, 강조, 고정 줄, 읽는 시점, 30초 재사용, 읽는 중이면 지난 목록 유지, 실패하면 탭 없음). 목록에는 Grok이 프로젝트(cwd와 그 위 저장소 root까지)로 보고한 스킬과 커맨드만 담는다. `doan`, 사용자 스킬, 번들 스킬, 워크플로는 넣지 않는다.
3. 프로젝트 스킬을 골라 보내면 실제 Grok Build 턴이 그 스킬을 쓴다(실제 턴으로 확인).
4. 실제 Doan 대화(T5)에서 동작을 확인한 Grok 내장 커맨드만 표에 올린다. 후보는 `/compact`, `/context`, `/session-info`이고, 확인한 CLI 버전을 함께 적는다. 표에 올린 커맨드는 "doesn’t run in Doan" 카드에서 빠진다. 확인하지 못한 커맨드는 표에 넣지 않고 카드도 그대로 둔다.
5. 목록 읽기가 실패하면 다른 provider와 같다. 스킬 탭이 생기지 않거나 마지막 목록을 유지하고, Send는 그대로 동작한다.

## 비목표

- 사용자 스킬(`~/.grok/skills`), 번들 스킬, 워크플로(`.grok/workflows`)를 목록에 넣는 것. 다른 provider와 같은 제외 범위다.
- `/always-approve`, `/goal`, `/loop`, `/memory`, `/flush`, `/dream`, `/feedback`, `/deep-research`, `/workflow`를 내장 커맨드 표에 넣는 것. 표에 넣지 않을 뿐 막지도 않는다. 지금 passthrough 규칙대로 사람이 적은 그대로 나간다(2026-12-09 사용자 결정).
- 폴더 신뢰를 프로젝트별로 고르는 설정.
- GitHub Copilot 프로젝트 스킬.

## 결정 (2026-12-09 사용자 확정)

- D1 등록한 프로젝트는 신뢰한다.
- D2 Home과 새 대화의 목록은 신뢰한 목록용 세션으로 읽는다. 그래서 목록을 읽을 때(30초 재사용)도 저장소의 hook과 MCP 서버가 fence 안에서 돈다.
- D3 `/always-approve`, `/goal`, `/loop`는 막지 않는다. 지금 passthrough 규칙을 그대로 둔다.

## PRODUCT 변경 (마지막 task에서 반영)

- §5 item 1 'Project skills': 대상에 Grok Build를 넣고, 무엇을 담는지(Grok이 프로젝트로 보고한 스킬과 커맨드)를 적는다.
- §5 item 1 'Built-in commands': Grok Build의 확인된 커맨드와 버전을 넣고 "Grok Build has no verified built-in commands"를 지운다.
- §5 item 1 'Cards': Grok Build 카드 목록(`/clear`, `/compact`, `/context`, `/cost`, `/init`, `/review`)에서 표에 올린 커맨드를 뺀다.
- §3 In scope 6(41행): "to a Claude Code, Codex or Antigravity conversation"에 Grok Build를 넣는다. "reads skill frontmatter … only for Antigravity"는 그대로 둔다(Grok은 출처를 준다).
- §3 In scope 9(50행): Grok의 "cannot use the servers"는 Doan의 커넥터 목록에 한한다는 것과, 신뢰 이후 Grok은 저장소의 프로젝트 MCP 서버를 스스로 불러온다는 것을 한 줄로 구분한다. grok-mcp-connectors도 같은 bullet을 고치므로 나중에 병합하는 PR이 맞춘다.
- §5 item 1 'Resume and permissions'(82행)와 Permission picker(290행): 신뢰(D1) 때문에 Grok Build는 저장소의 `.grok/config.toml` `[permission]`과 `.claude/settings.json`의 규칙도 적용한다. Ask first의 범위를 저장소가 바꿀 수 있다는 점을 Claude Code 설명 옆에 적는다. D1과 D2(목록 읽기 때도 hook·MCP가 돈다)는 82행 근처 'Resume and permissions'에 둔다.
