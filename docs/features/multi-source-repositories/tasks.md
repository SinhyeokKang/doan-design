# 다중 소스 리포지토리 연결 (Multi-source repositories) — Tasks

> 순서: 스키마·픽스처 → Go 순수 함수 → Go I/O·CLI·내보내기 → TS 순수 함수·메인(서빙·감시·IPC·에이전트) → Renderer UI → 격리 실앱 검증·전체 게이트 → 문서 승격 및 피처 디렉터리 삭제. 각 태스크가 커밋 경계다.

## Task 1. `config.v3` 스키마·픽스처 및 TS/Go 검증기 등록 (`/tdd` → 구현)
- `schema/config.v3.schema.json`을 추가하고 `schema/fixtures/config-v3/{valid,invalid}/` 픽스처(다중 소스 정상, 중복 `name`/`remote`·잘못된 `name`·`..` 경로·추가 필드 거부 등)를 작성한다.
- `schema/embed.go`, `cli/internal/formats/validate.go`, `app/src/formats/validate.ts`에 `v: 3` 검증을 연결하고 v1·v2 비회귀 테스트를 유지한다.
- **검증**: `go test ./cli/internal/formats/...`, `npm --prefix app test -- validate`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(multi-source): add config v3 schema, fixtures and validators`

## Task 2. Go 다중 소스 순수 함수 (`/tdd` → 구현)
- `cli/internal/repo/source.go`에 순수 함수와 단위 테스트(`source_test.go`)를 추가한다:
  - `ParseVirtualSourcePath` (`.doan/sources/<name>/<rel>` 및 v2 `.doan/source/<rel>` 구분·경계 검사)
  - `DefaultSourceName`, `ValidateSourceName` (정규화·충돌 접미사 `-2`, `-3`)
  - `ParseSourceMappings`, `FormatSourceMappings` (매핑 v1 읽기 호환 + v2 다중 쓰기)
  - `ResolveSourceStates` (소스별 `mapped`/`not_mapped`/`missing`/`mismatch` 판정)
  - `CheckSourceDisjoint` (Doan 루트·`userData`·기존 소스 간 겹침 거부)
- **검증**: `go test ./cli/internal/repo/...` 및 `go vet ./...` 통과.
- **커밋 경계**: `feat(multi-source): add pure multi-source path, naming and state logic`

## Task 3. Go I/O, Resolver, CLI(`ls`·`config`·`check`·`init`·`skill`) 및 `export` (`/tdd` → 구현)
- `cli/internal/repo/{config,source_io,resolve,find}.go`:
  - `config.v3` 읽기/쓰기, 공용 디렉터리 락 + 스냅샷 재검증 하에 다중 소스 추가·교체·제거(포스트모템 2026-12-01 경합 테스트 포함).
  - 소스별 독립 `Resolver`와 서빙 `scope` 계산(세그먼트 realpath·`.git`/`.env*`/소스 측 `.doan` 차단).
- `cli/internal/cli/{ls,config,source,check,init,skill.md}`:
  - `doan ls --json` 다중 `sources` 출력.
  - `doan config` 소스 추가·교체·제거·전체 해제 플래그 및 v2→v3 승격.
  - `doan check` 다중 소스 스타일시트·`data-doan-implements`·소스별 `source_not_mapped` 경고.
  - `cli/internal/export/inline.go`: 도달한 소스만 가용성 검사 및 인라인.
  - `cli/internal/cli/skill.md` 갱신 및 `skillOutputBudget` 확인.
- **검증**: `go test ./...`, `go vet ./...` 통과.
- **커밋 경계**: `feat(multi-source): implement multi-source CLI, check, export and skill guide`

## Task 4. App Main 순수 함수·서빙·감시·IPC·에이전트 런타임 (`/tdd` → 구현)
- `app/src/main/source.ts` 및 `source.test.ts`: `projectSources`, 다중 `sourceLabel`, 다중 `agentDirectories`, `sourceNoticeSummary` 구현 및 테스트.
- `app/src/main/serve/server.ts`: `.doan/sources/<name>/<path>` 라우팅과 소스별 독립 `scope`·보안 검사.
- `app/src/main/watch.ts`: 모든 알려진 소스의 에셋·Git 메타데이터·include·끊긴 심볼릭 링크 타깃 감시(포스트모템 2026-12-01 회귀 테스트 포함).
- `app/src/main/{folderState,view,settings}.ts`: `addSource`/`setSource`/`removeSource` IPC, `chooseConfigPath` 다중 소스 루트 지원, `readSourceRepositories` 불완전 탐색 보존.
- `app/src/main/conversation/{service,prepare,runners,acpRunner}.ts`·`agentAuth/fence.ts`: 다중 소스 디렉터리 전달, 매핑 변경 시 프로세스 갱신, 활동 경로 `sources/<name>/<path>` 표시.
- **검증**: `npm --prefix app test -- source server watch folderState settings prepare runners acpRunner service fence`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(multi-source): support multiple sources in app serving, watcher, IPC and runners`

## Task 5. Renderer UI (Project Settings, Overview/캔버스 공지, 컴포저 안내) (`/tdd` → 구현)
- `app/src/renderer/sourcePresentation.ts`: 다중 소스 상태·오류·프로바이더 안내 문구 및 단위 테스트.
- `app/src/renderer/ProjectSettingsPage.tsx`: `Source repositories` 목록(`name`, `remote`, 상태/경로, `Change`/`Locate folder`/`Remove`), `Add repository`, 기존 `SourceRepositoryMenu` 및 삭제 확인 다이얼로그 연동, 페이지 락 유지.
- `app/src/renderer/ProjectSourceNotice.tsx`·`ProjectOverview.tsx`: 문제 소스 1개/N개 공지 및 복구 액션.
- **검증**: `npm --prefix app test -- sourcePresentation ProjectSettingsPage ProjectSourceNotice ProjectOverview HomeComposerView DockedComposer`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.
- **커밋 경계**: `feat(multi-source): add multi-source management UI in Project Settings and notices`

## Task 6. 격리 실앱 검증 및 전체 게이트 (`/runtime-test` → `/verify`)
- `app/runtime/` 격리 환경에서 실앱 프로브(`.scratch/runtime-test/multi-source-repositories/probe.mjs`)로 2개 소스 리포지토리 연결, Project Settings 추가·위치 지정·제거, 두 소스의 토큰 CSS·에셋 동시 서빙 및 핫 리로드, 1개 소스 누락 시 공지 및 나머지 소스 정상 서빙, `doan export` 동작을 확인한다.
- **검증**: `npm --prefix app run build`, `node .scratch/runtime-test/multi-source-repositories/probe.mjs` 통과, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 7. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md`(§3 In scope 5, §3 Agent conversation foundation contract 'Linked source', §5 item 0 'Doan files'·'Project Settings', §5 CLI 8·9·12), `docs/ARCHITECTURE.md`(§1 Conventions 6·7, §3, §7, §11, §12 'Commands'·'Linked source', §13 'Source watching'), `docs/BACKLOG.md`(항목 1에서 다중 소스 연결 부분 제거, 비-GitHub 소스·인레포 마이그레이션만 유지)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/multi-source-repositories/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status` 확인.
- **커밋 경계**: `docs: promote multi-source-repositories and remove feature docs`
