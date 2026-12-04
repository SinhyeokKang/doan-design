# 구현 순서와 검증

1. **회귀 테스트 커밋** — 루트 한 개, 하위 루트 세 개, 설정 없는 체크아웃, 손상된 설정, 불완전한 검색과 검사 실패를 분리한다. 등록 전 설정 변경 여부와 재시도 시 클론 호출 횟수를 검증한다. `npm --prefix app test`로 새 동작이 현재 실패하는지 확인한다.
2. **앱 로직 커밋** — 검사 결과 분기와 앱 전용 클론 결과를 연결한다. 기존 onboarding v2 소켓과 CLI의 일반 및 Separate folder 호출을 회귀 테스트로 고정한다. `npm --prefix app test`, `npm --prefix app run typecheck`, `go test ./...`로 확인한다.
3. **화면 커밋** — 첫 실행과 Add Projects 모두 클론 전에는 URL·목적지만 표시하고, 미설정 체크아웃에서만 기존 설정 화면을 연다. 뒤로 가기, 오류, 재시도, 중복 실행을 확인한다. `npm --prefix app test`로 화면 분기와 포커스를 검증한다.
4. **실제 앱 검증** — 격리된 Electron 앱에서 다중 프로젝트 체크아웃과 빈 설정 체크아웃을 각각 클론한다. Added 목록, 원본 설정 보존, 각 저장 방식, 설정 취소 후 체크아웃 보존·미등록·설정 파일 미생성, 같은 폴더를 다시 골라 설정 완료을 확인한다. 저장소의 격리 실행 지침과 `npm --prefix app run build`를 사용한다.
5. **문서 승격 커밋** — 구현된 흐름을 PRODUCT와 ARCHITECTURE에 영문으로 반영하고 이 기능 문서 디렉터리를 지운다. `node .agents/skills/verify/scripts/verify.mjs`로 최종 검증한다.
