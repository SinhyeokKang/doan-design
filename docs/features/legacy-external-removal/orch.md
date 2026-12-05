# orchestrate 기록

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 hash: `4511ae511` (origin/develop, in-app-control-cleanup #528 머지 뒤)
- 통합 branch: `feat/legacy-external-removal` → PR base `develop`
- 모델 교차: 없음(Claude 계열만)

## 결정 기록

- 사용자에게 묻는 항목 없음 — feature-review와 draft 확인에서 제품 결정이 끝났다(spec.md '사용자 결정', design.md '화면'). 아래는 conductor 판단이다.
- task 2·3·4를 한 worker(B)가 차례로 한다 — conductor 판단: 셋 다 `service.ts`·렌더러 composer를 고쳐 병렬이 불가하고, 맥락을 이어 가는 편이 안전하다. 커밋은 task마다 나눈다.
- task 5(격리 앱 확인)는 통합 뒤 별도 worker(E)가 `/runtime-test`로 한다 — conductor 판단: GUI probe와 정적 gate가 겹치지 않게 한다.
- task 6(`/agent-eval`)은 tasks.md 판단대로 돌리지 않는다. 통합 HEAD에서 `verify.mjs --eval`만 돌린다. `doan check` 출력·메시지·가이드가 바뀌면 다시 판단한다.
- task 8(문서 승격)은 worker D가 코드와 병렬로 하고, 통합 뒤 conductor가 코드와 대조한다. draft의 `04-conversation/` 이동과 이 디렉터리 삭제는 conductor가 마지막에 한다.

## batch

| batch | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| A | task 1 | `cli/internal/cli/{sessions,sessions_test,check,run,work_rules}.go`, 새 `check_*_test.go` | 없음 | Sonnet high (기계적 삭제, 테스트 하나) | `go test ./...`, `go vet ./...` | 대기 |
| B | task 2·3·4 | `app/src/**`, `schema/sessions.v1*`, `schema/fixtures/sessions/`, `cli/internal/formats/validate.go` | 없음 | Opus medium (거절 입구·runner owner 필수화·읽기 전용 UI, 회귀 위험 큼) | task별 tasks.md 검증, 마지막 `verify.mjs` | 대기 |
| C | task 7 | `.doan/canvases/04-conversation/doan-canvas-conversation.html`, `03-canvas/canvas-capture.html`, `06-prototype-export/prototype-conversation.html`, `05-composer/context-window-ring.html`, `05-composer/context-ring-drawer.html` | 없음 | Sonnet medium (상태 삭제) | `doan ls --json`, `doan check --json` | 대기 |
| D | task 8 (문서) | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/design/*.md`, `docs/BACKLOG.md` | 없음 | Opus medium (source of truth 문구 판단) | `verify.mjs` | 대기 |
| R | B 리뷰 | 보고만 | B | Opus medium | `/code-review` | 대기 |
| E | task 5 | 보고만(`.scratch/`) | A·B 통합 | Sonnet high (절차 많음, 판단 적음) | tasks.md task 5 항목 | 대기 |

## 겹침과 순서

- A·B·C·D는 파일이 겹치지 않아 병렬로 띄운다. B만 Go 파일 `cli/internal/formats/validate.go`를 건드리고 A는 `cli/internal/cli/`만 건드린다.
- 통합 순서: A → B → C → D. R은 B 완료 뒤, E는 A·B 통합 뒤.
- 마지막: conductor가 draft 이동, `doan ls`·`doan check`, 이 디렉터리 삭제, `verify.mjs --eval`, push, PR.
