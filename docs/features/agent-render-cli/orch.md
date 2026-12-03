# agent-render-cli 배치 계획

시작 커밋은 `cd29bf8e7`, 통합 브랜치는 `feat/agent-render-cli`다. [요구사항](spec.md)과 [작업별 검증 조건](tasks.md)을 따른다.

## 결정

- 체인에 기록된 12월 4일 사용자 승인에 따라 구현과 독립 리뷰는 Codex가 맡는다. 실제 에이전트 프로브와 eval에서만 지정된 두 에이전트를 실행한다. 로그인은 임시 복제본에서만 쓰고 지운다.
- 작업 2·15에서 승인 없이 실행할 수 없는 조합은 근거와 함께 PR 첫머리에 적고 병합 전 사용자 결정을 받는다. 다른 컨덕터의 PR이 먼저 병합되면 develop을 merge한다.
- 사용자는 Claude Code Ask first·Accept edits에서 임시 PNG를 읽을 때 승인이 한 번 필요한 점과 Plan에서 렌더가 실행되지 않은 점을 수용했다. 현재 권한과 출력 위치를 유지하고 구현을 계속하며 이 세 조합을 PR에 기록한다. 작업 15에서 실제 명령으로 다시 확인한다.

## 배치

|배치·작업|소유 파일|선행|모델·이유|검증|상태|
|---|---|---|---|---|---|
|인계·프로브 1–2|design.md, 임시 프로브|없음|Astra medium, 모드와 로그인 격리 판정|PR 두 건 대조, 승인·이미지·65초·정리 확인|시작|
|스키마 3–4|schema, Go·TS formats 테스트, runtime.render 테스트|인계|Astra medium, 양쪽 형식 일치|양 언어 fixture와 줄 길이, /verify|대기|
|CLI 5–7(Go), 10–11|cli/internal의 인자·출력·재시도·명령·help|스키마|Astra medium, 요청 재시도와 파일 정리|Go test·vet, /verify|대기|
|앱 5·7(TS), 8–9|app/src/main 디스패치·소켓·index와 테스트|스키마|Astra medium, 비동기 상태와 토큰 경계|Vitest, typecheck, lint, /verify|대기|
|허용 규칙 13–14|setup, providers, About과 테스트|인계|Astra medium, 허용 범위와 기존 설치 호환|규칙·마이그레이션 테스트, /verify|대기|
|실제 앱 12·15|격리 프로브와 측정 기록|CLI·앱·허용 규칙|Astra medium, 입력과 포커스 및 모드 판정|패키징 PNG 크기, front, 종료, 로그인 정리|대기|
|가이드 16–17|skill.md, skill_test.go|CLI|Sol high, 문구·예산 대조|Go 테스트, 바이트 차이|대기|
|eval 18–19|eval, design.md, 사용성 기록|실제 앱·가이드|Astra medium, 시나리오 판정|self-test와 영향 시나리오별 양쪽 3회|대기|
|통합 20–21|제품·구조·백로그와 기능 문서|모든 배치|컨덕터, 통합 상태 검증|/verify --eval, 승격 검색과 PR|대기|

인계 뒤 허용 규칙과 스키마를 병렬로 진행한다. 스키마 통합 뒤 Go와 TS 담당을 나눈다. 각 배치의 독립 리뷰는 계약과 검증 근거를 판단하는 Astra medium이 맡고 수정은 원 담당자가 맡는다. 여러 배치에서 쓰는 design.md와 실제 로그인 프로브는 차례로 작업한다.
