# Antigravity(`agy`) 프로젝트 스킬 및 프로바이더 커맨드 지원 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript, main + renderer 소폭)**
  - `app/src/main/conversation/providerCommands.ts`: `COMMAND_ALLOWLIST.antigravity`에 라이브 PoC로 확인된 커맨드·최소 버전 등록, `UNSUPPORTED_COMMANDS.antigravity` 정리(확인된 커맨드 제거, 미지원 확인 커맨드 유지), `commandBoundary`(`/compact` 지원 확인 시 `"compacted"` 자동 적용 확인).
  - `app/src/main/conversation/skills.ts`: `SkillCatalog.skills()`가 `provider === "antigravity"`도 조회하도록 확장, `parseAntigravitySkills(...)` 순수 파서 추가(PoC에서 확인된 `agy` 스킬 조회 출력/경로 기반, `doan` 스텁·글로벌·빌트인 스킬 제외, `ROWS=200`/`NAME=64`/`DESCRIPTION=200`/`UNWRITABLE` 보안 제한 동일 적용), `allowedCommands`에서 `antigravity` 목록 정책 반영(PoC 결과에 따라 `SkillCatalog` 함께 반환 또는 ACP `available_commands_update` 기반).
  - `app/src/main/conversation/runners.ts` · `app/src/main/conversation/acpRunner.ts` · `app/src/main/conversation/service.ts` · `app/src/main/conversation/ipc.ts`: Antigravity 프로젝트 스킬 조회 러너 연결(fenced 임시/프로필 실행 및 listing lease 준수), `available_commands_update`의 프로젝트 스킬 vs 빌트인 커맨드 vs passthrough 중복 제거.
  - `app/src/main/conversation/fixtures/acp-antigravity.json`: PoC에서 관찰된 실제 `available_commands_update`·`/compact` 등 커맨드 턴 응답 픽스처 반영(민감정보·경로 정규화).
  - `app/src/renderer/commandView.ts` · `app/src/renderer/useProjectSkills.ts` · `app/src/renderer/ComposerParts.tsx` (필요 시): `antigravity`에서 Commands/Project 탭과 실행 라벨(`Compacting…`)·안내 카드 문구 확인(기존 렌더러 파이프라인이 provider-agnostic하게 이미 `skills`·`commands`·`passthrough`를 처리하므로 최소 변경).
- **CLI (Go) / skills / 공유 포맷**: 변경 없음.

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. `parseAntigravitySkills(raw, projectNames?)` (`skills.ts`): `agy`가 보고한 목록(또는 프로젝트 스킬 메타)에서 `doan` 스텁·글로벌·빌트인 스킬을 제외하고, `NAME`/`DESCRIPTION`/`UNWRITABLE`/`ROWS` 제한과 중복 제거를 적용해 `SkillSummary[]` (`kind: "skill"`)로 변환.
2. `allowedCommands("antigravity", installed, reported)` (`skills.ts`): 확인된 최소 `agy` 버전(core 비교, `+build` 접미사 처리 — `docs/postmortem/2026-11.md:329`) 이상에서만 PoC 확인 커맨드를 `kind: "command"`로 반환.
3. `commandName("antigravity", text)` / `unsupportedCommand("antigravity", text)` / `commandBoundary("antigravity", name)` / `passthroughCommands("antigravity", reported)` (`providerCommands.ts`): 허용 커맨드·차단 카드·경계선·passthrough 분류 및 프로젝트 스킬 우선순위(`commandView.ts`).
4. `dedupeAntigravityEntries(skills, commands, passthrough)` (필요 시): `agy`가 `available_commands_update`에 프로젝트 스킬과 빌트인 커맨드를 함께 보낼 경우, 프로젝트 스킬이 `Commands`나 `passthrough`에 중복 노출되지 않도록 분리.

## 포맷 변경
- 없음. JSON Schema, `.doan/config.json`, `runtime.json`, app socket, `sessions.v1`, 대화 history 포맷 변경 없음 (`commandTurns.ts`는 이미 저장된 메시지 텍스트와 `commandName`/`commandBoundary`로 재시작 후 경계선을 재구성한다).

## 컨벤션 영향
- 없음 (`ARCHITECTURE.md` §1 캔버스 컨벤션·`doan check` 규칙 변경 없음).

## 결정 영향
- **`docs/PRODUCT.md` §3 In scope 6 & §5 item 1 ('Project skills', 'Built-in commands')**: 프로젝트 스킬 지원 대상에 Antigravity를 추가하고, `Built-in commands`에 PoC로 확인된 Antigravity 최소 버전·허용 커맨드·카드 목록을 반영한다(마지막 승격 태스크).
- **`docs/ARCHITECTURE.md` §7 'Project skills' & 'Provider built-in commands'**: `SkillCatalog` 대상에 Antigravity 추가 및 `agy` 스킬/커맨드 조회 경로를 기록한다.
- **보안·Fence 경계 (`ARCHITECTURE.md` §7 'Agent authentication' 'Fence', `skills.ts:7`)**:
  - 스킬 이름·설명은 untrusted 레포지토리 텍스트이므로 기존 `ROWS`/`NAME`/`DESCRIPTION`/`UNWRITABLE` 검증을 그대로 적용한다.
  - `agy` 프로세스를 listing용으로 띄울 경우에도 Doan 프로필의 outer userData fence와 listing lease(`readListing`) 안에서 실행해 send나 sign-out을 막지 않는다.
  - Antigravity의 `userData` 밖 경로 제한 및 로컬 MCP opt-in 재사용 규칙을 건드리지 않는다.

## PoC 의존성 (Task 0으로 먼저 검증 — 필수)
- **미검증 가정**: 현재 설치된 `agy` (`1.5.21`)를 Doan과 동일한 fenced 임시 프로필(클론된 실제 로그인, 종료 시 정리 — `AGENTS.md` 'Real agent sign-ins')에서 실행해 다음을 확인해야 한다:
  1. **프로젝트 스킬 발견 경로**: `.agents/skills/<name>/SKILL.md`를 둔 임시 레포에서 `agy acp` `session/new`의 `available_commands_update`에 해당 스킬이 나타나는지, `source`/`scope` 같은 구분 필드가 있는지, 그리고 `agy` CLI에 별도 스킬 목록 서브커맨드가 있는지(없다면 `session/new` 호출 시간과 비용, 프로젝트 스킬과 글로벌/빌트인 스킬 구분 전략 확정).
  2. **빌트인 커맨드 라이브 실행**: `agy acp`가 보고하는 커맨드(`/compact`, `/goal`, `/grill-me`, `/learn`, `/plan`, `/schedule`, `/browser`, `/swarm` 등)를 실제 턴으로 보내 각각:
     - 정상 완료 여부, 에러/행(hang) 여부,
     - `/compact` 실행 후 `usage_update` 감소 및 컨텍스트 압축 실제 반영 여부(재개 턴 포함),
     - `/plan`이 `docs/BACKLOG.md:11`의 구 1.3.0 한계(본문 미표시·승인 UI 부재)를 여전히 가지는지,
     - `/schedule`·`/browser`·`/swarm`이 Doan의 턴당 1 프로세스 + fence 모델과 양립하는지.
  3. **스킬 고정 줄 동작**: `"Use the project skill \`<name>\`."` 메시지가 `agy acp` 턴에서 실제로 해당 프로젝트 스킬을 읽어 적용하는지.
- PoC 결과에 따라 `COMMAND_ALLOWLIST.antigravity`, `UNSUPPORTED_COMMANDS.antigravity`, 그리고 스킬 조회 구현 방식을 확정한 뒤 Task 1로 진행한다.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:329-331` (`+build` 버전 접미사)**: `allowedCommands`는 반드시 `parseCliVersion(installed)?.core`로 비교해 `x.y.z+build` 형태에서도 커맨드 목록이 비지 않게 한다.
- **`docs/postmortem/2026-11.md:29-32` (`agy` 버전 미달/구 서버 거부 문구)**: 버전 미달 시 커맨드 목록은 비우되 기존 거부 문구 계약을 깨지 않는다.
- **`docs/postmortem/2026-11.md:434-436` (짧은 profile HOME 경로 fence 검증 및 early-exit stderr 로깅)**: PoC와 단위 테스트에서 짧은 경로·표준 Doan 프로필 경로 모두 fence 안에서 `agy`가 정상 기동되는지 확인한다.
- **`docs/postmortem/2026-11.md:492-497` (ACP 턴 스테이지 settle)** 및 **`docs/postmortem/2026-11.md` (2026-11-06 connectionId 키잉)**: `SkillCatalog`와 `acpCommandsAfter`는 반드시 `(root, provider, connectionId, installed)` 키를 유지해 계정 교체·로그아웃 후 이전 연결의 스킬/커맨드가 남지 않게 한다.
