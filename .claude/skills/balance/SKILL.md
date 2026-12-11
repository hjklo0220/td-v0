---
name: balance
description: Change numbers in data/balance.json (tower stats, waves, economy) safely - measure the gates first, sweep candidates with scripts/tune.ts, pick one with margin, apply, and report before/after. Use whenever a task changes balance numbers, a balance gate fails or is THIN, or the user says something is too easy/hard/strong/weak and the fix is numeric. Also /balance.
---

# /balance: 수치 변경 → 게이트 여유까지 확인

수치는 감으로 바꾸지 않는다. **기준선 → 가설 → 스윕 → 여유 있는 후보 → 적용 → 전후 비교** 순서로 한다.
게이트 정의(와 각 게이트를 만든 피드백)는 `src/sim/gates.ts`에 있다.

## 1. 기준선
- `npm run sim -- --gates`로 현재 게이트 상태를 본다. 판정은 세 가지:
  - `PASS`: 여유 있게 통과
  - `THIN`: 통과했지만 여유가 그 게이트의 `warn`보다 작음. 작은 변경에도 깨질 수 있음
  - `FAIL`: 실패
- **THIN이나 FAIL을 고치기 전에 `--seeds 50`으로 다시 잰다.** 20시드는 비율 지표(손실 비중 등)에서 흔들린다.
  50시드에서 사라지면 수치 문제가 아니라 표본 문제다. 수치를 건드리지 말고 그렇게 보고한다.
  (2026-12-12: difficulty-curve가 20시드에서 0.47 THIN, 50시드에서 0.38 PASS였다.)

## 2. 가설 (한 줄)
- 무엇을 왜 바꾸는지 한 줄로 적는다. 예: "저격탑 단독 승리 → 피해를 낮춘다".
- 한 번에 한 축만 바꾼다(타워 하나, 또는 웨이브 구간 하나).

## 3. 스윕
- `npm run tune -- --sweep <path>=<v1>,<v2>,... [--sweep ...] [--show <gate-id>,...]`
  - 경로 예: `towers.sniper.damage`, `waves.7.groups.0.hpScale`, `waves.7.groups.*.hpScale` (`*` = 전부)
  - `*=`는 곱하기: `--sweep "waves.6.groups.*.hpScale*=0.9,1.1"`
  - 없는 경로나 숫자가 아닌 값을 바꾸려 하면 에러가 난다(오타 방지).
- 결과가 수치에 민감하면(예: 저격탑 피해 25 → mixed 붕괴, 40 → 단독 승리) 중간값을 더 촘촘히 스윕한다.

## 4. 후보 고르기
- 우선순위: FAIL 0개 → THIN이 적은 것 → 가설과 관련된 게이트의 여유가 큰 것.
- 고른 후보를 `--seeds 50`으로 한 번 더 확인한다.
- **게이트 기준을 옮겨서 통과시키지 않는다.** 기준을 바꿔야 한다고 판단되면 사용자에게 이유를 말하고, 동의를 받으면 `FEEDBACK.md`에 기록한다.

## 5. 적용과 보고
- `data/balance.json`을 직접 고친다(형식 유지). 그리고 `npm run check`.
- 보고에 포함할 것:
  - 가설 한 줄
  - 바꾼 값 (전 → 후)
  - 관련 게이트의 값과 여유 (전 → 후), 새로 생긴 THIN
  - 측정 못 하는 것(체감)은 사람 플레이로 확인해야 한다고 명시
- 수치 변경을 일으킨 피드백 항목이 있으면 `FEEDBACK.md`의 그 항목 아래에 결과를 덧붙인다.
