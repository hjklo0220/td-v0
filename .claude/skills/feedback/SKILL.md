---
name: feedback
description: Record a playtest feedback from the user into FEEDBACK.md, cross-check it against the headless balance report, turn it into measurable checks and a scoped next step. Use when the user shares how a play session felt (fun, boring, too easy/hard, wants X), even informally, or types /feedback.
---

# /feedback: 플레이 피드백 → 측정 가능한 다음 작업

사용자의 주관적인 플레이 감상을 **기록**하고, **숫자와 대조**하고, **확정적인 검증으로 내릴 수 있는 부분을 찾아** 다음 루프의 범위를 정한다.
목표는 사람이 같은 지적을 두 번 하지 않게 만드는 것.

## 1. 기록 (사용자 말 그대로)
- `git rev-parse --short HEAD`로 빌드 해시 확인. 커밋 안 된 변경이 있으면 해시 뒤에 `+dirty`.
- `FEEDBACK.md`의 `---` 바로 아래(최신이 위)에 템플릿 형식으로 추가:
  결과 / 재미있었던 것 / 지루하거나 짜증났던 것 / 바꾸고 싶은 것 / 리플레이.
- **사용자의 표현을 요약하거나 해석하지 말고 그대로 옮긴다.** 문장만 다듬는다. 빠진 항목은 "언급 없음".
- 리플레이 파일을 줬다면 `replays/`에 넣고 `npm run sim -- --replay <file>`로 재현해 결과를 같이 적는다.

## 2. 숫자와 대조
- `npm run sim` 실행. 피드백의 각 주장에 대해 리포트가 **뒷받침하는지 / 반박하는지 / 측정 못 하는지** 판단한다.
  - 예: "너무 쉬움" ↔ mixed 봇 평균 남은 생명이 시작 생명에 가까운가
  - 예: "전략이 없음" ↔ `only-*` 봇 중 하나가 이기는가
- 측정 못 하는 주장(예: "타격감이 없다")은 그렇다고 명시한다. 억지로 숫자에 끼우지 않는다.

## 3. 에이전트 분석 (같은 항목 아래 `**에이전트 분석**`으로)
- 원인 가설: 무엇 때문에 그렇게 느꼈을지, 코드와 수치 근거와 함께.
- **게이트 후보**: 이 피드백을 `tests/balance.test.ts`의 확정적 조건으로 바꿀 수 있으면 구체적 조건을 적는다
  (예: "mixed 평균 남은 생명 ≤ 시작의 90%"). 바꿀 수 없으면 왜 안 되는지.
- 다음 작업 후보: **한 루프에 한 가지 축만** 바꾸도록 범위를 좁힌다. 여러 개면 우선순위와 이유.

## 4. 반복 패턴 확인
- `FEEDBACK.md`의 이전 항목을 읽고, 같은 종류의 지적이 **두 번째**라면:
  - 확정적으로 검증 가능하면 → 게이트로 승격 (이번 작업 범위에 포함하자고 제안)
  - 작업 방식에 관한 것이면 → `CLAUDE.md` 규칙 또는 새 스킬로 승격 제안
- 승격했다면 게이트 주석에 출처 피드백 날짜를 남긴다 (`balance.test.ts` 상단 목록 참고).

## 5. 마무리
- `FEEDBACK.md`만 커밋: `Feedback: <한 줄 요약>`. 푸시는 원격이 있으면 한다.
- 사용자에게: 기록한 위치, 숫자 대조 결과 한두 줄, 제안하는 다음 범위, 그리고 진행 여부를 묻는 질문 하나.
- 다음 작업을 이 스킬 안에서 시작하지 않는다. 기록과 제안까지가 이 스킬의 범위.
