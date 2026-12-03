# agent-render-cli — spec

상위 feature: [agent-render-check](../agent-render-check/spec.md) 하위 3. 공통 결정은 상위 spec을 따른다. 하위 1 [`render-infra`](../render-infra/spec.md)와 하위 2 [`prototype-play-render`](../prototype-play-render/spec.md)가 만든 앱 함수를 에이전트 명령으로 낸다.

## 사용자

- **에이전트**(Claude Code·Codex, 터미널과 앱 대화): `doan render`로 프레임·요소·프로토타입 첫 상태를 보고, `doan play`로 프로토타입을 열어 조작하며 단계마다 본다.
- **사람**:
  - 새 화면은 없다. Ask first에서도 두 명령은 승인을 묻지 않는다.
  - 에이전트가 보고하기 전에 스스로 확인한다. 앱이 꺼져 있어 렌더하지 못했으면 에이전트가 보고에서 그 사실을 말하고, 사람이 앱을 켠 뒤 다시 확인하겠다고 한다.
  - 에이전트 렌더가 도는 동안(최대 30 s) 사람의 Export as WebP…는 지금 문구("Another export is running. Try again when it ends.")로 거부될 수 있다. 렌더는 앱 전체에서 한 자리를 함께 쓴다.
  - About의 Claude 허용 규칙 안내 문구가 새 규칙을 포함하도록 바뀐다.

## 문제 (관찰한 사실)

- 하위 1과 2가 끝나도 앱 안 함수일 뿐이라, 에이전트가 부를 길이 없다.
- 에이전트가 쓸 수 있는 렌더 명령은 `doan export --webp`뿐이고, 사람이 요청할 때만 쓴다(PRODUCT §5 item 12). 허용 규칙에 없어 실행할 때마다 승인을 묻는다(item 0 'Agent setup').
- 스킬 가이드에는 에이전트가 자기 작업을 언제 확인할지에 대한 규칙이 없다. 가이드는 출력 예산(`skillOutputBudget`)까지 약 450 bytes만 남아 있다.

## 완료 조건

1. `doan render <canvas path> (--frame <id> | --element <doan-id>) [--prototype [--viewport <W>x<H>]]`가 확인용 PNG 타일을 임시 폴더에 쓰고, 결과가 타일 경로와 위치, 전체 크기를 돌려준다(`--json`과 사람이 읽는 텍스트 출력 둘 다). 타일 크기는 하위 1이 PoC로 정한 한도를 따른다.
2. `doan play open …`과 `doan play <session> <조작> …`이 하위 2의 조작(클릭, 텍스트 입력, 키, 호버, 스크롤, 뷰포트)과 렌더, 닫기를 하나씩 낸다. 조작 결과는 현재 프레임, 뷰포트, `hit`, `link`를 알려 주고, `--render`를 붙이면 조작 뒤 렌더 타일도 돌려준다. 문법은 design '명령'에 있다.
3. 앱이 꺼져 있으면 앱을 켜지 않고 `app_not_running`(exit 3)으로 실패한다. `nextSteps`는 사람에게 Doan을 열어 달라고 하라는 것과, Codex 샌드박스가 원인일 수 있는 경우의 안내를 함께 준다(`doan export --webp`의 `app_not_running`과 같은 분기). 앱이 오래됐으면 `app_protocol_mismatch`(exit 3)이고, `nextSteps`가 사람에게 Doan을 업데이트해 달라고 하라고 안내한다.
4. 다른 렌더가 돌고 있으면(`busy`) CLI가 250 ms 간격으로 최대 30 s 다시 시도한 뒤에만 `busy`(exit 5)로 끝낸다.
5. 저장소와 `.doan/`에 아무것도 쓰지 않는다. 결과는 OS 임시 폴더 아래 Doan 전용 폴더에만 쓰고(하위 1 PoC 1에서 정한 위치), 실행할 때마다 그 아래 1시간 넘은 결과 폴더를 지운다.
6. 앱 대화의 모든 권한 모드(Claude Code: Ask first, Accept edits, Plan, Full access, Codex: Ask first, Accept edits, Plan, Full access)와 터미널 Claude Code·Codex에서 두 명령이 승인 없이 실행되고, 에이전트가 결과 PNG를 이미지로 읽는다. 어떤 조합이 막히면 그 조합과 이유가 PR에 있고, 사용자 결정 뒤에만 병합한다.
7. doan 스킬 가이드가 사용 시점을 알려 준다: 새 프레임은 보고 전에 웬만하면 `doan render`, 고친 프레임은 에이전트 판단, 프로토타입은 `doan play`로 써 보기, 앱이 꺼져 렌더하지 못하면 보고에서 그 사실을 말하기. 가이드는 출력 예산 안에 있다(넘으면 컨덕터가 기존 줄의 뜻을 바꾸지 않고 문장을 줄이고, 영향받는 `/agent-eval` 시나리오로 확인하고, 전후를 PR에 적는다).
8. `/agent-eval`(가짜 앱이 v11에 답하고 시드 캔버스의 결함이 보이는 고정 PNG를 돌려준다):
   - 새 프레임 시나리오: 에이전트가 보고 전에 `doan render`를 부르고, 고정 PNG에 보이는 결함을 캔버스 파일에서 고친다.
   - 프로토타입 링크 시나리오: 에이전트가 `doan play`로 링크를 따라간다.
   - 앱 꺼짐 시나리오: 렌더가 `app_not_running`일 때 에이전트가 보고에서 렌더하지 못했다고 말한다.
   - 판정은 호출 로그와 캔버스 파일, 최종 보고로 하고, 영향받는 시나리오만 돌린다.
9. PRODUCT가 현재 규칙으로 바뀐다: §5 CLI 목록에 두 명령, item 0 'Agent setup'의 허용 규칙 문장(Claude 규칙 수와 목록, Codex 규칙의 명령 목록), item 10의 렌더 관련 문장, item 12의 "The agent runs it only when the person asks" 문장(파일은 export, 자기 확인은 render라는 경계), 'Deferred'에서 셀프 체크 부분 제거(Ref 비교와 자동 판정은 남김), 사람의 Export가 에이전트 렌더와 한 자리를 함께 쓴다는 한 줄. BACKLOG의 "An agent cannot see a frame as it plays" 항목은 이 기능이 푼 부분(재생 첫 상태, 조작, 링크)을 빼고 남는 부분만 남긴다.

## 하지 않는 것

- 앱 렌더러와 세션 동작 변경(하위 1·2에서 끝냄). 필요한 변경이 생기면 그 하위의 동작을 고치는 작업으로 따로 적는다.
- 사람 화면의 새 UI(About 문구 수정은 예외).
- 앱이 꺼져 있을 때의 대체 렌더, 앱을 켜는 것.
- 자동 판정, Ref 비교.
- 사람의 Export를 에이전트 렌더보다 앞세우는 우선순위.
