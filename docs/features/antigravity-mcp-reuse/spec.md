# Antigravity MCP 설정 재사용 — 스펙

## 사용자

- **사람 (Doan 앱 사용자)**: Antigravity 계정으로 Doan에서 캔버스·프로젝트 대화를 진행하면서, 이미 자신의 Mac(Antigravity App 또는 `agy` CLI)에 연결해 둔 MCP 서버 도구(Notion, Atlassian, Figma 등)를 Doan 안의 Antigravity 대화에서도 그대로 사용하고 싶은 사용자.
- **에이전트 (Antigravity `agy acp`)**: 사용자가 옵트인(opt-in)으로 허용한 경우, Doan이 실행하는 Antigravity 대화 턴 안에서 사용자의 `mcp_config.json`에 등록된 활성 MCP 서버의 도구를 조회하고 호출한다.

## 문제

- Doan의 MCP Connectors는 현재 Claude Code와 Codex만 지원한다([PRODUCT.md](../../PRODUCT.md) §3 In scope 9). Antigravity는 CLI(`agy` 1.5.20)에 비대화형 OAuth `login`/`logout` 명령이 없고, OAuth 인증이 Antigravity App UI 전용이며 토큰도 OS Keychain이 아닌 평문 파일(`~/.gemini/antigravity/mcp_oauth_tokens.json`)에 저장된다.
- 동시에 Doan은 Antigravity를 격리된 전용 `HOME`(`<userData>/agent-auth/profiles/<profile>`)에서 실행하므로, 사용자가 Antigravity App이나 터미널에서 이미 연결해 둔 MCP 서버와 토큰을 Doan 대화 안에서는 전혀 볼 수 없다.
- 결과적으로 Antigravity 사용자는 스펙·티켓 내용을 매번 직접 복사해 대화창에 붙여넣어야 한다.

## 완료 조건 (Done when)

1. **카테고리 노출 및 페이지 헤더**:
   - Claude Code, Codex 또는 **Antigravity** 중 하나라도 Doan에 로그인되어 있으면 `Settings > MCP Connectors`가 표시된다.
   - 셋 모두 로그아웃되면 기존 규칙대로 `Agents`로 이동하고 단일 라이브 리전이 `"MCP Connectors is available while Claude Code, Codex or Antigravity is signed in."`을 한 번 읽는다.
   - 페이지 설명은 Cursor와 GitHub Copilot만 미지원임을 안내하고 Antigravity는 로컬 설정 재사용임을 반영한다.
   - Claude Code와 Codex가 모두 로그아웃되고 Antigravity만 로그인된 상태에서는 페이지 헤더의 `Add server by URL` 버튼을 숨긴다.
2. **옵트인 토글 및 비활성·오류 상태**:
   - Antigravity가 Doan에 로그인되어 있으면 `Settings > MCP Connectors`에 Antigravity 섹션(Claude Code → Codex → Antigravity 순서)이 표시되고, 기본값이 꺼짐(`false`)인 "Use your Antigravity MCP servers" 스위치로 재사용 여부를 켜고 끌 수 있다.
   - Antigravity가 로그인되어 있으나 실행할 수 없는 상태(`reauth_required`, `version_unsupported`, `unverified`, `not_ready`)에서는 기존 규칙대로 섹션 헤더에 사유와 `Open Agents settings`를 표시하고 스위치를 비활성화한다.
   - 앱 `preferences.json`이 `newer`이거나 아직 로드되지 않았을 때만 스위치를 비활성화한다(`broken`일 때는 기존 `Settings storage` 규칙대로 기본값을 적용하고 안내를 띄우되 저장은 허용한다).
   - 토글 저장에 실패하면 마지막 저장 값으로 되돌리고 오류 안내와 `Retry`를 표시한다. 모든 상태 변화 낭독은 페이지의 단일 라이브 리전(`.ob-live`)만 사용하며 초기 진입 읽기는 낭독하지 않는다.
3. **읽기 전용 서버 목록과 파일 상태**:
   - 토글이 꺼짐(`false`) 상태에서는 사용자의 `~/.gemini/config/mcp_config.json`을 읽지 않고 서버 목록과 파일 상태를 숨긴다.
   - 토글이 켜짐(`true`) 상태에서는 `~/.gemini/config/mcp_config.json`에서 `disabled !== true`인 활성 서버 전체(원격 HTTP와 로컬 `stdio`·커스텀 헤더 포함; `PRODUCT.md` §3 In scope 9의 Antigravity 옵트인 예외)를 읽어 읽기 전용으로 표시한다(이름, 타입 `http`/`stdio`, URL 또는 커맨드; URL 호스트가 공식 프리셋 호스트 `mcp.notion.com`·`mcp.atlassian.com`·`mcp.figma.com`과 일치하면 번들 로고 표시, 그 외에는 기본 아이콘).
   - 파일이 없거나(`missing`), 활성 서버가 0개이거나(`empty`, 모든 서버가 `disabled: true`인 경우 포함), 파싱할 수 없으면(`invalid`) 해당 상태와 안내(Antigravity App/CLI에서 설정)를 보여주고 Doan이 파일을 수정하지 않는다. 서버 URL, `stdio` 커맨드, 설정 파일 경로만 텍스트 선택을 허용한다.
4. **대화 턴 적용 및 실행 중 턴 보호**:
   - 토글이 켜진 상태에서 Antigravity 대화를 시작하거나 다음 턴을 실행하면, `agy acp`가 사용자의 활성 MCP 설정과 OAuth 토큰을 읽어 해당 MCP 서버의 도구를 호출할 수 있다.
   - 실행 중인 Antigravity 턴이 있을 때 토글을 켜거나 끄면, 진행 중인 턴의 도구와 프로필 링크는 건드리지 않고 다음 턴 시작 시점에 반영한다. 이때 토글 행 아래에 `"Applies from Antigravity’s next turn. The running turn keeps its current tools."`를 해당 턴이 끝날 때까지 표시한다(토스트 없음).
5. **토큰 갱신 범위 및 비파괴·로그아웃/교체 격리**:
   - 토글이 켜진 동안 Antigravity 프로필의 OAuth 토큰 경로는 사용자의 실제 `mcp_oauth_tokens.json`을 심링크로 공유한다. 따라서 대화 중 만료된 OAuth 토큰을 `agy acp`가 자동 갱신하면 사용자의 실제 토큰 파일이 갱신될 수 있다(`PRODUCT.md` §3 In scope 9 예외).
   - 토글 해제, Antigravity 로그아웃, **완료된 계정 교체(replacement)** 시에는 사용자의 실제 `~/.gemini/config/mcp_config.json`과 실제 `mcp_oauth_tokens.json`을 절대 삭제·수정하지 않고, Doan 프로필 내부의 설정·심링크만 정리하고 토글을 `false`로 초기화한다. 취소된 계정 교체는 기존 토글과 링크를 유지한다.
   - 실행 중인 Antigravity 대화의 로그아웃 확인창에는 기존 `"Its MCP connectors need connecting again."` 문구를 붙이지 않는다.
6. **실제 `agy acp` 검증 통과**: Antigravity App에서 OAuth MCP 서버를 인증해 둔 상태로, Doan의 Seatbelt fence 안에서 실제 Antigravity 턴이 해당 MCP 도구를 호출하고 ACP `session/request_permission` 권한 승인 카드가 정상 동작하는 것을 확인한다.

## 비목표 (Non-goals)

- Doan 자체의 MCP OAuth 클라이언트 구현 및 Antigravity용 Connect/Disconnect/Add/Remove 흐름 (이는 `agy` CLI에 비대화형 OAuth 명령이 추가될 때 별도 검토).
- Antigravity의 `mcp_config.json`을 Doan UI에서 직접 편집·추가·삭제하는 기능.
- Cursor 및 GitHub Copilot의 MCP 커넥터 지원.
- 터미널 세션(레거시 외부 경로)에 대한 MCP 설정 관리.
- 워크스페이스 단위 `.agents/mcp_config.json` 또는 플러그인 번들 MCP 설정의 별도 UI 노출 (`agy` 자체가 워크스페이스 설정을 읽는 동작은 건드리지 않음).
