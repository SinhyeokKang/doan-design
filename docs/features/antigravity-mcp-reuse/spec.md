# Antigravity MCP 설정 재사용 — 스펙

## 사용자

- **사람 (Doan 앱 사용자)**: Antigravity 계정으로 Doan에서 캔버스·프로젝트 대화를 진행하면서, 이미 자신의 Mac(Antigravity App 또는 `agy` CLI)에 연결해 둔 MCP 서버 도구(Notion, Atlassian, Figma 등)를 Doan 안의 Antigravity 대화에서도 그대로 사용하고 싶은 사용자.
- **에이전트 (Antigravity `agy acp`)**: 사용자가 옵트인(opt-in)으로 허용한 경우, Doan이 실행하는 Antigravity 대화 턴 안에서 사용자의 `mcp_config.json`에 등록된 MCP 서버의 도구를 조회하고 호출한다.

## 문제

- Doan의 MCP Connectors는 현재 Claude Code와 Codex만 지원한다([PRODUCT.md](../../PRODUCT.md) §3 In scope 9). Antigravity는 CLI(`agy` 1.5.20)에 비대화형 OAuth `login`/`logout` 명령이 없고, OAuth 인증이 Antigravity App UI 전용이며 토큰도 OS Keychain이 아닌 평문 파일(`~/.gemini/antigravity/mcp_oauth_tokens.json`)에 저장된다.
- 동시에 Doan은 Antigravity를 격리된 전용 `HOME`(`<userData>/agent-auth/profiles/antigravity`)에서 실행하므로, 사용자가 Antigravity App이나 터미널에서 이미 연결해 둔 MCP 서버와 토큰을 Doan 대화 안에서는 전혀 볼 수 없다.
- 결과적으로 Antigravity 사용자는 스펙·티켓 내용을 매번 직접 복사해 대화창에 붙여넣어야 한다.

## 완료 조건 (Done when)

1. **카테고리 노출**: Claude Code, Codex 또는 **Antigravity** 중 하나라도 Doan에 로그인되어 있으면 `Settings > MCP Connectors`가 표시된다. 셋 모두 로그아웃되면 기존 규칙대로 `Agents`로 이동하고 안내 문구가 한 번 읽힌다.
2. **옵트인 토글**: Antigravity가 Doan에 로그인되어 있으면 `Settings > MCP Connectors`에 Antigravity 섹션이 표시되고, 기본값이 꺼짐(`false`)인 "Use your Antigravity MCP servers" 스위치로 재사용 여부를 켜고 끌 수 있다.
3. **서버 목록과 상태 표시**: 토글이 켜져 있을 때(또는 섹션 진입 시) 사용자의 실제 `~/.gemini/config/mcp_config.json`에서 읽은 활성 서버 목록(이름, 타입 `http`/`stdio`, URL 또는 커맨드)을 읽기 전용으로 보여준다. 설정 파일이 없거나 비어 있거나 파싱할 수 없으면 해당 상태와 안내(Antigravity App/CLI에서 설정)를 보여주고 Doan이 파일을 수정하지 않는다.
4. **대화 턴 적용**: 토글이 켜진 상태에서 Antigravity 대화를 시작하거나 다음 턴을 실행하면, `agy acp`가 사용자의 MCP 설정과 OAuth 토큰을 읽어 해당 MCP 서버의 도구를 호출할 수 있다. 실행 중인 턴에는 기존 도구가 유지되고, 토글 변경 시 섹션에 "Applies from Antigravity’s next turn. The running turn keeps its current tools." 안내가 뜬다.
5. **실제 설정 비파괴·로그아웃 격리**: 토글을 끄거나 Antigravity를 Doan에서 로그아웃·계정 교체하더라도 사용자의 실제 `~/.gemini/config/mcp_config.json`과 실제 `mcp_oauth_tokens.json`은 삭제하거나 수정하지 않는다. 로그아웃 시에는 Doan 프로필 내부의 연결(링크/복사본)만 제거하고 토글을 꺼짐으로 되돌린다.
6. **실제 `agy acp` 검증 통과**: Antigravity App에서 OAuth MCP 서버를 인증해 둔 상태로, Doan의 Seatbelt fence 안에서 실제 Antigravity 턴이 해당 MCP 도구를 호출하고 ACP 권한 승인 카드가 정상 동작하는 것을 확인한다.

## 비목표 (Non-goals)

- Doan 자체의 MCP OAuth 클라이언트 구현 및 Antigravity용 Connect/Disconnect/Add/Remove 흐름 (이는 `agy` CLI에 비대화형 OAuth 명령이 추가될 때 별도 검토).
- Antigravity의 `mcp_config.json`을 Doan UI에서 직접 편집·추가·삭제하는 기능.
- Cursor 및 GitHub Copilot의 MCP 커넥터 지원.
- 터미널 세션(레거시 외부 경로)에 대한 MCP 설정 관리.
- 워크스페이스 단위 `.agents/mcp_config.json` 또는 플러그인 번들 MCP 설정의 별도 UI 노출 (`agy` 자체가 워크스페이스 설정을 읽는 동작은 건드리지 않음).
