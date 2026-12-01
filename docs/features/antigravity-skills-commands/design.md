# Antigravity(`agy`) 프로젝트 스킬 및 프로바이더 커맨드 지원 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript, main + renderer)**
  - `app/src/main/conversation/providerCommands.ts`: `COMMAND_ALLOWLIST.antigravity`에 라이브 PoC로 확인된 커맨드·최소 버전 등록, `UNSUPPORTED_COMMANDS.antigravity` 정리(터미널 전용 6종 + 미허용 `CANDIDATES` + PoC에서 충돌이 확인된 `agy` 고유 커맨드), `commandBoundary`(`/compact` 지원 확인 시 `"compacted"` 적용).
  - `app/src/main/conversation/commandRecords.ts` · `app/src/main/conversation/service.ts`: **라이브 실행 중 `/compact` 경계선 감지 경로** 추가. `commandTurns.ts:22`는 현재 앱 실행에서 `live.get(turnId)`를 사용하므로(`service.ts` `noteCommand`가 커맨드 턴 시작 시 `null` 기록), Task 0에서 수집한 `agy acp` 압축 신호를 `commandRecords.ts` 순수 함수로 판별해 `this.boundary(id, "compacted")`를 호출하고 `usage_update`로 Context window ring을 갱신한다.
  - `app/src/main/conversation/skills.ts`: `SkillCatalog.skills()`가 `provider === "antigravity"`도 조회하도록 확장, `parseAntigravitySkills(raw)` 순수 파서 추가(레포 `.agents/skills/`를 직접 읽지 않고 `agy`가 보고한 출처/목록만 파싱, `doan` 스텁·글로벌·빌트인 스킬 제외, `ROWS=200`/`NAME=64`/`DESCRIPTION=200`/`UNWRITABLE` 보안 제한 적용). `allowedCommands("antigravity", installed)`는 확인된 allowlist 커맨드를 Claude/Codex처럼 Home·새 대화에서도 `kind: "command"`로 반환한다(`parseCliVersion(installed)?.core` 비교).
  - `app/src/main/conversation/runners.ts` · `app/src/main/conversation/acpRunner.ts` · `app/src/main/conversation/ipc.ts`: 저장된 Doan 연결 프로필(outer userData fence + `readListing` lease)에서 Antigravity 스킬 조회 러너 연결. `ipc.ts:166`에서 `antigravity`는 `SkillCatalog`가 반환하는 `kind: "command"`와 `service.acpCommands`가 중복 합산되지 않도록 `service.acpCommands`를 중복 추가하지 않고 `service.acpPassthrough`만 합산한다(기존 `homeComposer.ts:463`·`commandView.ts:12-18`이 `skill > command > passthrough > unsupported` 우선순위를 처리).
  - `app/src/main/conversation/fixtures/acp-antigravity.json`: PoC에서 관찰된 실제 `available_commands_update`·`/compact` 등 커맨드 턴 응답 픽스처 반영(민감정보·경로 정규화).
  - `app/src/renderer/useProjectSkills.ts`: **필수 수정**. 현재 `fixedTable = provider === "claude" || provider === "codex"`와 `supported = fixedTable || conversation !== null`(`useProjectSkills.ts:20-23`)을 분리한다:
    - 사전 조회 대상(`claude`/`codex`/`antigravity`)은 `conversationId === null`인 Home·Project Overview·새 대화에서도 `listConversationSkills`를 호출한다.
    - `antigravity`는 기존 대화(`conversationId !== null`)에서는 `conversationId`를 함께 전달해 `acpPassthrough`를 받는다.
    - 새 대화(`null`) → 기존 대화(`conversationId`) 전환 시 같은 `(root, provider, generation)`의 프로젝트 스킬·고정 커맨드가 일시적으로 비어 깜빡이지 않도록, 새 키 응답이 오기 전 이전 목록을 유지하거나 프로젝트 목록 키와 대화 passthrough 키를 분리한다.
  - `app/src/renderer/commandView.ts` · `app/src/renderer/ComposerParts.tsx` · `app/src/renderer/DockedComposer.tsx` · `app/src/renderer/HomeComposerView.tsx` · `app/src/renderer/ConversationThread.tsx`: Antigravity에서 `Project`/`Commands` 탭, 실행 라벨(`Compacting…`), boundary, 안내 카드, 4개 표면 규약 회귀 확인 및 테스트 보강.
- **CLI (Go) / skills / 공유 포맷**: 변경 없음.

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. `parseAntigravitySkills(raw)` (`app/src/main/conversation/skills.ts`): `agy`가 보고한 스킬 목록에서 `doan` 스텁·글로벌·빌트인 스킬을 제외하고, `NAME`/`DESCRIPTION`/`UNWRITABLE`/`ROWS` 제한과 중복 제거를 적용해 `SkillSummary[]` (`kind: "skill"`)로 변환(손상/비정상 응답은 `session_unavailable` throw).
2. `allowedCommands("antigravity", installed)` (`app/src/main/conversation/skills.ts`): 확인된 최소 `agy` 버전(`parseCliVersion(installed)?.core`, `+build` 접미사 처리) 이상에서만 PoC 확인 커맨드를 `kind: "command"`로 반환하고, 버전 미달 또는 `installed === undefined`이면 빈 배열 반환.
3. `commandName("antigravity", text)` / `unsupportedCommand("antigravity", text)` / `commandBoundary("antigravity", name)` / `passthroughCommands("antigravity", reported)` (`app/src/main/conversation/providerCommands.ts`): 허용 커맨드·차단 카드·경계선·passthrough 분류.
4. `antigravityCompacted(...)` (`app/src/main/conversation/commandRecords.ts`): Task 0에서 수집한 `agy acp` `/compact` 응답 프레임에서 라이브 완료 경계선 신호를 판별하는 순수 함수.

## 포맷 변경
- 없음. JSON Schema, `.doan/config.json`, `runtime.json`, app socket, `sessions.v1`, 대화 history 포맷 변경 없음 (`commandTurns.ts`는 저장된 메시지 텍스트와 `commandName`/`commandBoundary`로 재시작 후 경계선을 재구성한다).

## 컨벤션 영향
- 없음 (`docs/ARCHITECTURE.md` §1 캔버스 컨벤션·`doan check` 규칙 변경 없음).

## 결정 영향
- **`docs/PRODUCT.md` §3 In scope 6 & §5 item 1 ('Project skills', 'Built-in commands')**:
  - 프로젝트 스킬 지원 대상에 Antigravity를 추가한다(Doan이 스킬을 직접 읽지 않는 원칙 유지).
  - **결정 변경**: `Built-in commands`에서 Antigravity의 확인된 allowlist 커맨드는 Claude Code·Codex와 마찬가지로 Home과 새 대화에서도 표시하도록 갱신하고(ACP passthrough는 기존처럼 첫 세션 이후 노출), 확인된 최소 버전·허용 커맨드·카드 목록을 기록한다(마지막 승격 태스크).
- **`docs/ARCHITECTURE.md` §7 'Project skills' & 'Provider built-in commands'**: `SkillCatalog` 대상에 Antigravity 추가, `agy` 스킬 조회 경로, 라이브 `/compact` boundary 감지 및 `ipc.ts` 중복 방지 규칙을 기록한다.
- **`MINIMUM_VERSIONS.antigravity`(`1.5.20`) 호환성**: allowlist 버전이 `1.5.20`보다 높으면 `1.5.20`에서는 allowlist 커맨드만 미노출한다(기존 최소 버전 거부 문구 계약 유지). 스킬 조회 자체가 `1.5.20`에서 동작하지 않으면 최소 버전 상향 여부를 Task 0에서 확인한다.
- **보안·Fence 경계 (`docs/ARCHITECTURE.md` §7 'Agent authentication' 'Fence', `skills.ts:7`)**:
  - 스킬 이름·설명은 untrusted 레포지토리 텍스트이므로 `ROWS`/`NAME`/`DESCRIPTION`/`UNWRITABLE` 검증을 그대로 적용한다.
  - `agy` 프로세스를 listing용으로 띄울 경우 저장된 Doan 연결 프로필의 outer userData fence와 listing lease(`readListing`) 안에서 실행해 send나 sign-out을 막지 않는다.
  - Antigravity의 `userData` 밖 경로 제한 및 로컬 MCP opt-in 재사용 규칙을 건드리지 않는다.

## PoC 의존성 (Task 0으로 먼저 검증 — 필수)
- **미검증 가정**: 현재 설치된 `agy` (`1.5.21`)를 Doan과 동일한 fenced 임시 프로필(클론된 실제 로그인, 종료 시 임시 홈·키체인 정리 — `AGENTS.md` 'Real agent sign-ins')에서 실행해 다음을 확인한다:
  1. **프로젝트 스킬 발견 경로와 비용**: `.agents/skills/<name>/SKILL.md`를 둔 임시 레포에서 `agy` CLI 스킬 조회 서브커맨드 유무와 `agy acp` `session/new`의 `available_commands_update` 실제 페이로드를 확인한다(프로젝트 스킬 포함 여부, 글로벌/빌트인과의 구분 필드 유무, `session/new` 응답 전/후 도착 타이밍, 기동 소요 시간, 빈 세션 파일 누적 여부). **구분 필드가 없고 프로젝트 전용 조회도 없다면 `.agents/skills/`를 직접 읽지 않고 Task 0에서 중단·재결정한다.**
  2. **빌트인 커맨드 라이브 실행**: `agy acp`가 보고하는 커맨드(`/compact`, `/goal`, `/grill-me`, `/learn`, `/plan`, `/schedule`, `/browser`, `/swarm` 등)를 실제 턴으로 보내 각각:
     - 정상 완료 여부, 에러/행(hang) 여부,
     - `/compact` 턴이 내보내는 ACP 프레임 전체 수집(라이브 boundary 감지 신호, `usage_update` 감소, 재개 턴 컨텍스트 압축 실제 반영 여부),
     - `/plan`이 `docs/BACKLOG.md:11`의 구 1.3.0 한계(본문 미표시·승인 UI 부재)를 여전히 가지는지,
     - `/schedule`·`/browser`·`/swarm`이 Doan의 턴당 1 프로세스 + fence 모델과 양립하는지.
  3. **스킬 고정 줄 동작**: `"Use the project skill \`<name>\`."` 메시지가 `agy acp` 턴에서 실제로 해당 프로젝트 스킬을 읽어 적용하는지.
- PoC 결과에 따라 `COMMAND_ALLOWLIST.antigravity`, `UNSUPPORTED_COMMANDS.antigravity`, `antigravityCompacted` 신호, 스킬 조회 방식을 확정한 뒤 Task 1로 진행한다.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:329-331` (`+build` 버전 접미사)**: `allowedCommands`는 반드시 `parseCliVersion(installed)?.core`로 비교해 `x.y.z+build` 형태에서도 커맨드 목록이 비지 않게 한다.
- **`docs/postmortem/2026-11.md:29-32` (`agy` 버전 미달/구 서버 거부 문구)**: 버전 미달 시 커맨드 목록은 비우되 기존 거부 문구 계약을 깨지 않는다.
- **`docs/postmortem/2026-11.md:434-436` (짧은 profile HOME 경로 fence 검증 및 early-exit stderr 로깅)**: PoC와 단위 테스트에서 짧은 경로·표준 Doan 프로필 경로 모두 fence 안에서 `agy`가 정상 기동되는지 확인한다.
- **`docs/postmortem/2026-11.md:492-497` (ACP 턴 스테이지 settle)**: 커맨드 실행 중 턴 스테이지 전환·종료가 settle 계약을 깨지 않는지 확인한다.
- **`docs/postmortem/2026-11.md` (2026-11-06 `connectionId` 키잉)**: `SkillCatalog`는 `(root, provider, connectionId, installed)` 키를, `service.ts`의 대화별 `this.acpLists`(`acpCommandsAfter`)는 `connectionId` 비교를 유지해 계정 교체·로그아웃 후 이전 연결의 스킬/커맨드가 남지 않게 한다.
