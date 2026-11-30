# 외부 소스 저장소 연결 — tasks

결정은 design.md '결정'(D1–D5)을 따른다.

## PoC

- [ ] P1. provider별 추가 디렉터리(design 'PoC 의존'). `.scratch/external-source/`에 provider와 권한 모드마다 소스 폴더 읽기·편집 결과를 적는다. 실제 sign-in은 AGENTS.md 'Real agent sign-ins'대로 임시 복사본으로 한다. 검증: 기록 파일에 5개 provider × 4개 모드의 결과가 있다. 받지 못하는 provider가 있으면 사람에게 알리고 design을 고친다.
  - **커밋 경계**: `docs(feature): external-source PoC results`

## 구현

1. [ ] 형식: `schema/config.v1.schema.json`에 `sources`(최대 1개), 새 `schema/doan-source.v1.schema.json`과 fixture(정상, remote 불일치, 깨진 파일, 상대 경로). `v` 결정을 따른다. 검증: `go test ./...`와 `npm --prefix app test`가 fixture를 읽고 green.
   - **커밋 경계**
2. [ ] 순수 함수 테스트(red): `normalizeRemote`, `sourceState`, `resolveCodePath`, `scopeEntries`, `parseSourceMapping`, `sourceNoticeState`, `agentDirectories`. 검증: 새 테스트가 red.
3. [ ] 순수 함수 구현. 검증: `go test ./...`, `npm --prefix app test` green.
   - **커밋 경계**
4. [ ] CLI: 연결 파일 읽기·쓰기, `doan config --source-folder`·`--clear-source`, `ls`의 `source`와 루트별 `scope`, `check`의 소스 루트 해석과 `source_not_mapped`, `export`의 소스 scope. 검증: `go test ./...`, `go vet ./...` green, 임시 저장소 두 개로 `go run ./cli/cmd/doan ls --json --repo <tmp>`가 `source.state`를 `not_mapped` → `mapped` → `missing`으로 보고한다.
   - **커밋 경계**
5. [ ] app main: 서버의 두 번째 루트와 folder key, 소스 clone 경로(`runClone` 재사용), 대화의 추가 디렉터리(P1 결과대로), 소스 상태 감시. 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` green.
   - **커밋 경계**
5b. [ ] onboarding: app-socket `storage: "separate"`와 Doan 폴더 위치, `doan init`의 소스 연결 인자, `projectAdder` 계획과 변경 목록. 검증: `go test ./...`, `npm --prefix app test` green, 임시 HOME에서 `doan onboarding project inspect --storage separate …`가 계획에 Doan 폴더 생성·소스 연결을 보인다.
   - **커밋 경계**
6. [ ] UI 초안: `/design-draft`로 첫 실행·Add Projects의 'Doan files' 세 radio와 Doan 폴더 위치, Project Settings 'Source repository' 절, 소스 없음 notice를 그린다. 사람이 앱에서 초안을 확인한다. 검증: `doan check`가 초안에 error 없음.
   - **커밋 경계**
7. [ ] app renderer: 설정 패널의 세 radio와 Doan 폴더 위치, Project Settings 절, 프로젝트·캔버스 notice, Locate folder…·Clone… 흐름. `/design-sync`로 초안과 맞춘다. 검증: `npm --prefix app test`, typecheck, lint green.
   - **커밋 경계**
8. [ ] skill·guide: 소스가 있을 때의 경로 기준과 `source.path` 안내. 검증: `npm --prefix app test`와 `go test ./...` green, `/agent-eval` 한 round에서 소스 연결 저장소의 토큰을 맞게 쓴다.
   - **커밋 경계**
9. [ ] `/verify` 전체 gate와 `/runtime-test`: 소스 없는 기존 프로젝트가 그대로 동작, Separate folder로 새 프로젝트 설정, 소스 연결 뒤 캔버스가 소스 토큰으로 그려짐, 폴더 삭제 시 notice, Clone 성공·취소, 대화 에이전트가 소스 파일을 고침. 검증: `node .agents/skills/verify/scripts/verify.mjs` PASS와 probe 스크린샷.
10. [ ] 문서 승격과 삭제: PRODUCT(§3 Out of scope 6 예외, §4 루프 5 'Tie to code', §5 item 0 Doan files·Project Settings·item 2 notice), ARCHITECTURE(§1 item 6, §3 serving scope, §7 대화 추가 디렉터리, §11 형식 목록, §12 `config`·`ls`, §13 'Read-only Git metadata'), BACKLOG에 '소스 여러 개'를 올린다. `docs/features/external-source/`를 지운다. 검증: `rg -n 'external-source' docs` 결과가 없다.
   - **커밋 경계**: 문서마다 `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`
