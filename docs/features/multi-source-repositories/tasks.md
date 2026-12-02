# 다중 소스 리포지토리 연결 (Multi-source repositories) — Tasks

> 순서: 스키마·픽스처 → Go 순수 함수 → Go I/O·CLI·내보내기 → TS 순수 함수·메인(서빙·감시·IPC·에이전트) → Renderer UI → 격리 실앱 검증·드래프트 대조·전체 게이트 → 에이전트 평가 → 문서 승격 및 피처 디렉터리 삭제. 각 태스크가 커밋 경계다.

## Task 1. `config.v3` 스키마·구조 픽스처 및 TS/Go 검증기 등록 (`/tdd` → 구현)
- `schema/config.v3.schema.json`을 추가하고 `schema/fixtures/config-v3/{valid,invalid}/` 구조 픽스처(다중 소스 정상, 잘못된 `name` 패턴·`..` 경로·빈 배열/상한 초과·추가 필드 거부 등)를 작성한다.
- `cli/internal/formats/validate.go`, `app/src/formats/validate.ts`에 `v: 3` 스키마 검증을 연결하고 v1·v2 비회귀 테스트를 유지한다(필드별 중복 `name`/`remote`는 JSON Schema 대상이 아니므로 Task 2·3의 코드 검증으로 분리).
- **검증**: `go test ./cli/internal/formats/...`, `npm --prefix app test -- validate`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(multi-source): add config v3 schema, fixtures and validators`

## Task 2. Go 다중 소스 순수 함수 및 중복 의미 검증 (`/tdd` → 구현)
- `cli/internal/repo/source.go`·`config.go`에 순수 함수와 단위 테스트(`source_test.go`, `config_test.go`)를 추가한다:
  - `ParseVirtualSourcePath` (`.doan/sources/<name>/<rel>` 및 v2 `.doan/source/<rel>` 구분·경계 검사)
  - `DefaultSourceName`, `ValidateSourceName` (정규화·충돌 접미사 `-2`, `-3`)
  - `ParseConfig`의 v3 중복 `name`/`remote` 코드 검증
  - `ParseSourceMappings`, `FormatSourceMappings` (매핑 v1 읽기 호환 + v2 다중 쓰기)
  - `ResolveSourceStates` (소스별 `mapped`/`not_mapped`/`missing`/`mismatch` 판정 및 읽기 시점 매핑 겹침 검사)
  - `CheckSourceDisjoint` (Doan 루트·`userData`·다른 매핑 소스 간 realpath 기준 겹침 거부, 자기 자신 `remote` 제외, 심볼릭 링크된 소스 루트 겹침 케이스 포함)
- **검증**: `go test ./cli/internal/repo/...` 및 `go vet ./...` 통과.
- **커밋 경계**: `feat(multi-source): add pure multi-source path, naming and state logic`

## Task 3. Go I/O, Resolver, CLI(`ls`·`config`·`check`·`init`·`export`·`skill`) (`/tdd` → 구현)
- `cli/internal/repo/{config,source_io,resolve,scope,find}.go`:
  - `config.v3` 읽기/쓰기, 공용 디렉터리 락 내 `remote`별 매핑 upsert + 스냅샷 재검증 하에 다중 소스 추가·교체·제거.
  - 경합·롤백 테스트: 같은 스냅샷 다중 소스 경합, 일반 `config`/`init` 경합 및 패배자 생성 `.git` 보호(포스트모템 2026-12-01 Recurrence), `v2`→`v3` 승격 중 쓰기 실패 롤백, `v3` 2→1(`v3` 유지) 및 1→0(`v1` 전환).
  - 소스별 독립 `Resolver`와 서빙 `scope` 계산(세그먼트 realpath·`.git`/`.env*`/소스 측 `.doan` 차단).
- `cli/internal/cli/{read,config,source,run,check,init,export}.go`, `cli/internal/check/check.go`, `cli/internal/export/inline.go`, `cli/internal/cli/skill.md`:
  - `doan ls --json`(`read.go` `List`) 다중 `sources` 출력 및 v2 `source` 병행 유지.
  - `doan config` 단일 인자 플래그(`--add-source`, `--source-folder`, `--remove-source`, `--clear-source`, `--source-name`, `--source-remote`)와 `v2`→`v3` 승격 시 `tokenCss`/`serve` 접두사 변환 및 `guidance` 반환. `doan init --source-folder` 기존 단일/동일 소스 재연결 동작 유지.
  - `doan check`: 혼합 상태(소스 A mapped + 소스 B unmapped: A 검사 유지, B만 `.doan/sources/<name>/`로 `source_not_mapped` 보고), `doan check <path>`에 `.doan/sources/<name>/...` 인자 전달, `app_not_running` 상태 동작 확인.
  - `doan export`: 도달한 mapped 소스만 참조할 때 다른 unmapped 소스가 있어도 성공, unmapped 소스 참조 시 거부.
  - `cli/internal/cli/skill.md` 다중 소스 안내 추가 및 기존 문구 압축(`skillOutputBudget` 22,000 B 통과).
- **검증**: `go test ./...`, `go vet ./...` 통과.
- **커밋 경계**: `feat(multi-source): implement multi-source CLI, check, export and skill guide`

## Task 4. App Main 순수 함수·서빙·감시·IPC·에이전트 런타임 (`/tdd` → 구현)
- `app/src/main/source.ts` 및 `source.test.ts`: `projectSources`, 다중 `sourceLabel`, 다중 `agentDirectories`, `sourceNoticeSummary` 구현 및 테스트.
- `app/src/main/serve/server.ts`: `.doan/sources/<name>/<path>` 라우팅과 소스별 독립 `scope`·보안 검사.
- `app/src/main/watch.ts`: 모든 알려진 소스의 에셋·Git 메타데이터·include·끊긴 심볼릭 링크 타깃 감시, 동일 부모 디렉터리 공유 시 `names`/`sourceGit` 병합 및 `sourceBase` 배열화(포스트모템 2026-12-01 타깃 단독 삭제·재생성 및 unavailable 소스 에셋 편집 quiet 회귀 테스트 포함).
- `app/src/main/{configBridge,shell,index,folderState,view}.ts`, `app/src/preload/index.ts`, `app/src/main/onboarding/{repository,gitConfig}.ts`: `addSource`/`setSource`/`removeSource` IPC, `ConfigReply` `guidance` 전달, `choose` 다중 소스 루트 지원, `removeServe` `.doan/sources/` 분기, 대상 식별자 메인 검증, `uncertain` 플래그 보존.
- `app/src/main/conversation/{service,prepare,runners,acpRunner}.ts`·`agentAuth/fence.ts`: 다중 소스 디렉터리 전달(Codex Doan 연결은 `userData` fence 프로필 유지 + 리터럴 인코딩 불가 경로만 생략), 매핑 목록 변경 시 프로세스 갱신, 활동 경로 `sources/<name>/<path>` 표시.
- **검증**: `npm --prefix app test -- source server watch folderState view configBridge gitConfig repository prepare runners acpRunner service fence`, `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(multi-source): support multiple sources in app serving, watcher, IPC and runners`

## Task 5. Renderer UI (Project Settings, Overview/캔버스 공지, 컴포저 안내) (`/tdd` → 구현)
- `app/src/renderer/sourcePresentation.ts` 및 신규 `sourcePresentation.test.ts`: 다중 소스 상태·`source_overlap`/중복 `remote` 오류 매핑·`sourceProviderNote` 단/복수 문구.
- `app/src/renderer/projectSettingsRules.ts`: 다중 소스 행 포커스 복귀 규칙(`Change`/`Locate`/`Remove`·`Add repository`·대상 소멸) 및 `Shared with canvases` 소스 경로 표시·오류 문구.
- `app/src/renderer/ProjectSettingsPage.tsx`: `Source repositories` 빈 상태·소스 목록(`v3` `name`+`remote`, `v2` `remote`, 문제 행에서도 `name`/`remote` 유지, 행별 `aria-label`), `Add repository`, `SourceRepositoryMenu`(기존 소스 존재 시 유지, 기연결 리모트 비활성 표시), 섹션 하단 `Saving`/`Saved`·`role="alert"` 오류·`v2`→`v3` `guidance`, 대상 식별자(`name ?? remote`) 기반 `Remove` 확인 다이얼로그, 페이지 락.
- `app/src/renderer/{problemView.ts,ProblemOverlay,ShellSidebar,ProjectSourceNotice,ProjectOverview,App,CanvasConversationPanel,HomeComposerView}.tsx`: 사용할 수 없는 소스가 있으면 프로젝트 전체를 problem overlay로 덮고(`Project Settings` 하나, 대화 시작 차단), 사이드바 프로젝트 행 상태 칸에 unlink 아이콘, 모든 problem 상태 칸 색을 `--text-warning`으로(`styles.css` `.row-slot.problem`), 기존 Overview 공지와 캔버스 배너 제거, `entry.sources` 전환.
- `/design-sync`: Project Settings `Source repositories` 섹션, 프로젝트 problem overlay, 사이드바 unlink 상태 칸을 드래프트 `.doan/canvases/multi-source-repositories.html`과 계산된 스타일로 대조하고, 측정값을 `docs/design/`에 기록한다.
- **검증**: `npm --prefix app test -- sourcePresentation projectSettingsRules ProjectSettingsPage problemView ProblemOverlay ShellSidebar ProjectOverview HomeComposerView DockedComposer CanvasConversationPanel App`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.
- **커밋 경계**: `feat(multi-source): add multi-source management UI in Project Settings and notices`

## Task 6. 격리 실앱 검증 및 전체 게이트 (`/runtime-test` → `/verify`)
- `go build -o <tmp>/doan ./cli/cmd/doan`으로 최신 CLI를 빌드하고 `DOAN_CLI=<tmp>/doan`과 `app/runtime/` 격리 환경에서 실앱 프로브(`.scratch/runtime-test/multi-source-repositories/probe.mjs`)로 2개 소스 리포지토리 연결, Project Settings 추가(`v2`→`v3` 승격 `guidance` 확인)·위치 지정·제거, 두 소스의 토큰 CSS·에셋 동시 서빙 및 핫 리로드, 1개/2개 소스 누락 시 프로젝트 problem overlay(`Project Settings` 행동 하나, 대화 시작 차단)·사이드바 unlink 상태 칸, 마지막 소스 연결 후 overlay 해제와 캔버스 재로드, `doan export` 동작을 확인한다.
- **검증**: `go build -o <tmp>/doan ./cli/cmd/doan`, `npm --prefix app run build`, `DOAN_CLI=<tmp>/doan node .scratch/runtime-test/multi-source-repositories/probe.mjs` 통과, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 7. 에이전트 평가 (`/agent-eval`)
- `npm --prefix app run package`로 CLI를 패키징한 뒤, 바뀐 `skill.md` 소스 안내와 `serve`/`tokenCss` 경로 처리를 거치는 시나리오만 돌린다: `node eval/run.ts --scenarios W20,H5 --agents claude,codex`.
- 회차를 `docs/usability-eval/rounds-<YYYY-MM>.md`에 기록하고, 발견한 사용성 문제는 `docs/USABILITY-EVAL.md`에 남긴 뒤 같은 브랜치에서 고친다.
- **검증**: 두 시나리오가 두 에이전트에서 통과한다. 실패하면 원인과 수정 내역을 회차 기록에 남긴다.

## Task 8. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md`(§3 In scope 5, §3 Agent conversation foundation contract 'Linked source', §5 item 0 'Doan files'·'Project Settings', §5 item 2 캔버스 소스 배너, §5 CLI 8·9·12), `docs/ARCHITECTURE.md`(§1 Conventions 6·7, §3, §7, §11, §12 'Commands'·'Linked source', §13 'Source watching'), `docs/BACKLOG.md`(항목 1에서 다중 소스 연결 부분 제거, 비-GitHub 소스·인레포 마이그레이션만 유지)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/multi-source-repositories/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status` 확인.
- **커밋 경계**: `docs: promote multi-source-repositories and remove feature docs`
