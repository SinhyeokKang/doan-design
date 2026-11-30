# 외부 소스 연결 진행

- 계획: [tasks.md](tasks.md), [spec.md](spec.md), [design.md](design.md).
- 시작: `0acdddc3125bc025ac3c320ca58043138789ab47`.
- 통합 브랜치: `feat/external-source` 유지. PR 대상은 develop, 병합은 lead가 한다.
- lead: `term_bf783c4a-7075-4f0f-a02a-ee282db7a7d8`. PR 또는 blocker에서 알린다.

## 결정 기록

- 사용자가 구현과 초안을 승인했다. D1–D10과 기존 PoC 결과를 따른다. 새 제품 판단은 사용자에게 직접 묻는다.
- Codex 워커의 기본 모델은 `gpt-6.2-sol` medium이다. 구현·리뷰·수정 모두 Sol은 high까지, Astra는 medium까지 쓴다. 여러 단계를 추적해야 하는 작업은 Sol high로 배정할 수 있다. 수정도 건별로 판단한다. 정해진 동작을 복구하는 수정은 Sol이 맡고, 경로·권한·수명 경계를 판단해야 하는 수정은 `gpt-6.2-astra` medium이 맡는다.
- lead 전달: 이후 새 배치·리뷰·수정은 `gpt-6.2-astra` medium 이하 또는 `gpt-6.2-sol`을 사용한다. 시작 응답의 실제 모델과 effort를 확인하고, 사용할 수 없으면 대체 모델을 시작하기 전에 보고한다. 이미 진행 중인 작업과 사용자 검토는 유지한다.
- 방어 검증은 격리된 합성 저장소에서만 한다. exploit 개발이나 취약점 재현은 하지 않는다.
- 진행자 판단: 같은 형식과 경로 계약을 고치는 배치는 순차 실행한다. 근거는 파일 중복 금지와 선행 계약 의존이다.
- 진행자 판단: 버전 일치 Orca 가이드가 watch script를 금지하므로 자동 wake와 worker-read를 사용한다. mail을 script에서 소비하지 않는다.
- 시작 작업 트리는 깨끗하고 다른 conductor의 checkout은 없다. 기존 P1과 초안은 완료 증거로 유지한다.
- 사용자 결정: 여러 GitHub 저장소는 Doan 폴더 카드의 'Source repository' 줄에서 고른다(design D11). notice 방식(RD·RM)은 버렸다. 프레임 04·05 확정.

- 사용자 결정 D13: 기존 local 프로젝트의 소스 연결과 반복 init은 local 모드를 유지한다. 새 Separate folder 설정은 repo 모드다.

- D15는 B가 공유 스키마·앱 계약을 맡고 Go CLI 옵션과 테스트는 별도 워커가 맡는다.
- antigravity-usage 병합 SHA를 lead가 전달하면 깨끗한 통합 시점에 최신 origin/develop을 병합한다. 전체 gate와 Electron probe는 lead와 일정을 맞추고 최종 통합 HEAD에서 검증한다.

## 배치

추가 요청: 앱 폴더에 GitHub 저장소가 여럿일 때의 동작은 design D11로 정했다(notice 대신 Doan 폴더 카드의 'Source repository' 줄). 프레임 04·05는 Claude 세션이 다시 그렸고(RD·RM 결과를 대체) 사용자가 확정했다(tasks 1a). URL로 시작한 두 화면은 URL의 저장소를 사용하고 선택 줄을 생략한다(D16). Project Settings 최초 연결 메뉴와 Escape 취소는 D14로 확정했고, 프레임 02에 그 타일을 추가해 사용자가 확정했다(tasks 1b). CLI 최초 연결은 사용자 결정 D12에 따라 A에서 구현한다.

| 배치 | task·파일 소유권 | 선행 | 모델·effort와 근거 | 검증 | 상태 |
|---|---|---|---|---|---|
| P | P1·1, 기존 PoC·초안 | 없음 | 기존 수행 | tasks의 확인 기록 | 완료 |
| RD | 추가 요청: external-source 캔버스의 remote 선택 프레임만 | 없음, A와 파일 중복 없음 | Astra medium: 기존 notice에 맞춘 초안 | doan check·ls, conductor 검토 후 사용자 확인 | 대체됨: D11 초안 확정(tasks 1a) |
| RM | 사용자 수정: notice 버튼과 기존 Change 메뉴 프리미티브 재사용 | RD 통합 | gpt-6-astra medium: 모델 정정 전달 전에 시작 | doan check·ls, 프레임 확인 | 대체됨: D11 초안 확정(tasks 1a), ctx_cc56dabb5cd5 |
| A | 2, 3·4의 Go, 5: schema, cli(guide 제외), app/src/formats, gitConfig 공유 fixture 테스트 | P | Astra medium: 형식과 경로 계약 판단 | red→green, Go test/vet, app test, 합성 CLI 상태·골든 | 통합 완료 (f93befe89) |
| AR | A 독립 리뷰·handoff 확인, 수정은 A 소유자 | A | Astra medium: 경계 계약 리뷰 | code-review, 빨강 0 | 독립 리뷰 완료 |
| B | 3·4의 TS main, 6: app main·preload·필요한 공유 타입, 남은 provider PoC | A 통합 | gpt-6.2-astra medium: 감시·provider·서버 경계 | app test/typecheck/lint, runtime 지원 test, 격리 probe | 구현 중 |
| BR | B 독립 리뷰·수정 | B | gpt-6.2-astra medium: 수명·경계 검토 | code-review, 빨강 0 | 대기 |
| C | 3·4의 renderer, 7: renderer·docs/design 측정 | B 통합 | gpt-6.2-sol high: 설정 진입점별 선택·취소·저장, 폴더 복원 뒤 캔버스 갱신, 프레임 01–05 실측을 함께 맞춘다 | app test/typecheck/lint, design-sync, runtime-test | 대기 |
| CR | C 독립 리뷰·수정 | C | gpt-6.2-sol medium: 독립 리뷰에서 확정 프레임과 상태 전이별 포커스·접근성·실측 증거를 대조한다 | code-review, 빨강 0 | 대기 |
| D | 8: skill stub·guide·eval·usability 결과 | C 통합 | gpt-6.2-sol high: CLI 가이드와 연결 저장소 fixture를 맞추고 패키지로 실제 에이전트 평가까지 실행해 실패 원인을 가려낸다 | self-test, package, agent-eval | 대기 |
| DR | D 독립 리뷰·수정 | D | gpt-6.2-sol medium: 가이드 예시와 평가의 통과·실패 판정이 CLI 계약에 맞는지 독립적으로 확인한다 | code-review, 빨강 0 | 대기 |
| E | 9: 통합 gate·실제 앱 증거, 코드 결함은 소유자에게 반환 | D 통합 | gpt-6.2-sol high: 격리 앱에서 설정·렌더링·삭제·복원·remote 불일치·에이전트 편집을 검증하고 통합 gate 결과와 함께 판정한다 | verify --eval, tasks의 전체 runtime probe | 대기 |
| F | 10: PRODUCT·ARCHITECTURE·BACKLOG·DIRECTORY 확인·승격·feature 삭제, PR·cleanup | E | conductor: 문서 최신화와 통합 책임 | 문서 참조 검사, clean tree, PR | 대기 |

모든 미완료 checkbox는 A–F에 배정했다. 각 구현 배치 뒤 리뷰와 수정이 끝나면 통합한다. 정적 gate와 GUI probe도 동시에 돌리지 않는다. 문서 승격 전 증거는 conductor의 `.scratch/`에 복사한다.
