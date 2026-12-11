// Balance gates: the difficulty band data/balance.json must stay inside, as data.
//
// Each gate is one piece of playtest feedback turned into a cheap, deterministic check.
// The same list drives `tests/balance.test.ts` (pass/fail), `npm run sim -- --gates` (margins),
// and `scripts/tune.ts` (does a candidate balance pass, and by how much).
//
// Adding a gate: append an entry below. Write `source` as "<who> (<date>): <what they said>",
// so anyone reading a failure knows which feedback they are about to break.
// Changing a threshold is a design decision: record why in FEEDBACK.md.
import { botsFor, comboBot, goodCells, lossProfile, runBot, towerCombos, type Bot, type RunResult } from './runner';
import type { World } from './world';

export type Op = '>=' | '<=' | '>' | '==';

export interface Gate {
  id: string; // short, stable, kebab-case; shows up in test names and reports
  title: string; // one line, plain words
  source: string; // feedback that created it
  op: Op;
  threshold: number;
  // Passing by less than this counts as THIN: still green, but one small tweak may break it.
  warn: number;
  measure: (ctx: GateContext) => number;
  detail?: (ctx: GateContext) => string; // extra context printed with the value
}

/** Lazily runs and caches bots so many gates can share the same runs. */
export class GateContext {
  readonly bots: Record<string, Bot>;
  private cache = new Map<string, RunResult[]>();
  constructor(
    readonly world: World,
    readonly seeds = 20,
  ) {
    this.bots = botsFor(world);
  }
  runs(name: string, impl: Bot = this.bots[name]): RunResult[] {
    if (!impl) throw new Error(`unknown bot ${name}`);
    if (!this.cache.has(name)) {
      const out: RunResult[] = [];
      for (let seed = 1; seed <= this.seeds; seed++) out.push(runBot(this.world, impl, seed).result);
      this.cache.set(name, out);
    }
    return this.cache.get(name)!;
  }
  winRate(name: string, impl?: Bot) {
    const rs = this.runs(name, impl);
    return rs.filter((r) => r.won).length / rs.length;
  }
  avg(name: string, f: (r: RunResult) => number, impl?: Bot) {
    const rs = this.runs(name, impl);
    return rs.reduce((a, r) => a + f(r), 0) / rs.length;
  }
  combo(kinds: string[]) {
    return this.runs(`combo-${kinds.join('+')}`, comboBot(kinds));
  }
  winningCombos(minWin = 0.5) {
    return towerCombos(this.world).filter((c) => {
      const rs = this.combo(c);
      return rs.filter((r) => r.won).length / rs.length >= minWin;
    });
  }
}

const towerKinds = (ctx: GateContext) => Object.keys(ctx.world.balance.towers);

/** Gates that apply to every tower kind are generated, so new towers are covered automatically. */
export function gatesFor(world: World): Gate[] {
  const perTower: Gate[] = Object.keys(world.balance.towers).map((k) => ({
    id: `no-dominant-${k}`,
    title: `${k} 하나만 지어서는 이기기 어렵다`,
    source: 'jun (2026-12-10): 전략적인 요소가 있었으면',
    op: '<=',
    threshold: 0.2,
    warn: 0.1,
    measure: (ctx) => ctx.winRate(`only-${k}`),
  }));

  return [
    {
      id: 'idle-loses',
      title: '아무것도 안 하면 진다',
      source: 'v0 초기 설계',
      op: '<=',
      threshold: 0,
      warn: 0,
      measure: (ctx) => ctx.winRate('idle'),
    },
    {
      id: 'competent-wins',
      title: '잘하는 플레이어(mixed)는 대체로 이긴다',
      source: 'v0 초기 설계',
      op: '>=',
      threshold: 0.8,
      warn: 0.1,
      measure: (ctx) => ctx.winRate('mixed'),
    },
    {
      id: 'competent-under-pressure',
      title: '잘하는 플레이어도 생명을 잃는다 (평균 남은 생명)',
      source: 'jun (2026-12-10): 너무 쉬워서 지루함',
      op: '<=',
      threshold: world.balance.economy.startLives * 0.9,
      warn: 1,
      measure: (ctx) => ctx.avg('mixed', (r) => r.lives),
    },
    {
      id: 'early-game-forgiving',
      title: '아무 데나 지어도 대부분 웨이브 2까지는 버틴다 (비율)',
      source: '에이전트 플레이테스트 (2026-12-10): 냉기+대포 시작이 웨이브 3에 연쇄 붕괴',
      op: '>=',
      threshold: 0.8,
      warn: 0.1,
      measure: (ctx) => ctx.avg('random', (r) => (r.wavesCleared >= 2 ? 1 : 0)),
    },
    {
      id: 'random-rarely-wins',
      title: '아무 데나 지어서는 이기기 어렵다',
      source: 'v0 초기 설계',
      op: '<=',
      threshold: 0.3,
      warn: 0.1,
      measure: (ctx) => ctx.winRate('random'),
    },
    ...perTower,
    {
      id: 'difficulty-curve',
      title: '한 웨이브가 mixed 손실의 절반을 넘지 않는다 (비중)',
      source: '에이전트 플레이테스트 (2026-12-10): 손실의 89%가 웨이브 4 하나',
      op: '<=',
      threshold: 0.5,
      warn: 0.05,
      measure: (ctx) => {
        const p = lossProfile(ctx.runs('mixed'));
        return p.total === 0 ? 1 : p.peakShare; // losing nothing at all is not a curve either
      },
      detail: (ctx) => {
        const p = lossProfile(ctx.runs('mixed'));
        return `peak w${p.peakWave + 1}; by wave ${p.avgByWave.map((x) => x.toFixed(1)).join(' ')}`;
      },
    },
    {
      id: 'late-pressure',
      title: '마지막 2웨이브도 mixed에게 생명을 빼앗는다 (평균)',
      source: '에이전트 플레이테스트 (2026-12-10): 웨이브 5~8이 거의 공짜',
      op: '>',
      threshold: 0,
      warn: 0.5,
      measure: (ctx) => lossProfile(ctx.runs('mixed')).lateLoss,
    },
    {
      id: 'shred-arrow-synergy',
      title: '산성+화살 조합이 각각 단독보다 낫다 (점수 차, 웨이브 단위)',
      source: 'jun (2026-12-11): 스턴, 방깍 같은 개념',
      op: '>',
      threshold: 0,
      warn: 0.5,
      measure: (ctx) => {
        const score = (rs: RunResult[]) => rs.reduce((a, r) => a + r.wavesCleared + r.lives / 100, 0) / rs.length;
        return score(ctx.combo(['arrow', 'shred'])) - Math.max(score(ctx.runs('only-arrow')), score(ctx.runs('only-shred')));
      },
    },
    {
      id: 'games-end',
      title: '모든 게임이 끝난다 (시간 초과 판 수)',
      source: 'jun (2026-12-11): 스턴으로 완전히 묶을 수 있게, 대신 웨이브 시간 제한',
      op: '<=',
      threshold: 0,
      warn: 0,
      measure: (ctx) =>
        Object.keys(ctx.bots).reduce((a, b) => a + ctx.runs(b).filter((r) => r.timedOut).length, 0),
    },
    {
      id: 'many-winning-combos',
      title: '승률 50% 이상인 2~3종 조합 수',
      source: 'jun (2026-12-11): 너무 단순하다 (두 번째)',
      op: '>=',
      threshold: 6,
      warn: 1,
      measure: (ctx) => ctx.winningCombos().length,
      detail: (ctx) => ctx.winningCombos().map((c) => c.join('+')).join(', '),
    },
    {
      id: 'no-dead-towers',
      title: '승리 조합에 한 번도 안 들어가는 타워 수',
      source: 'jun (2026-12-11): 너무 단순하다 (두 번째)',
      op: '<=',
      threshold: 0,
      warn: 0,
      measure: (ctx) => {
        const used = new Set(ctx.winningCombos().flat());
        return towerKinds(ctx).filter((k) => !used.has(k)).length;
      },
    },
    {
      id: 'many-good-cells',
      title: '지을 가치가 있는 칸 수',
      source: 'jun (2026-12-11): 커브 가운데 칸, 두 번째 칸도 활용하고 싶다',
      op: '>=',
      threshold: 25,
      warn: 3,
      measure: (ctx) => goodCells(ctx.world),
    },
    // ↓ 새 게이트는 여기에. 형식은 위와 같다.
  ];
}

export type Verdict = 'PASS' | 'THIN' | 'FAIL';

export interface GateResult {
  gate: Gate;
  value: number;
  pass: boolean;
  margin: number; // how far past the threshold, in the passing direction (negative = failing)
  verdict: Verdict;
  detail?: string;
}

export function check(gate: Gate, ctx: GateContext): GateResult {
  const value = gate.measure(ctx);
  const t = gate.threshold;
  const margin = gate.op === '>=' || gate.op === '>' ? value - t : gate.op === '<=' ? t - value : -Math.abs(value - t);
  const pass =
    gate.op === '>=' ? value >= t : gate.op === '>' ? value > t : gate.op === '<=' ? value <= t : value === t;
  const verdict: Verdict = !pass ? 'FAIL' : margin < gate.warn ? 'THIN' : 'PASS';
  return { gate, value, pass, margin, verdict, detail: gate.detail?.(ctx) };
}

export function checkAll(world: World, seeds = 20): GateResult[] {
  const ctx = new GateContext(world, seeds);
  return gatesFor(world).map((g) => check(g, ctx));
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** One line per gate, for terminals and CI summaries. */
export function formatGates(results: GateResult[], markdown = false): string {
  const rows = results.map((r) => [
    r.verdict,
    r.gate.id,
    `${fmt(r.value)} ${r.gate.op} ${fmt(r.gate.threshold)}`,
    r.pass ? `+${fmt(r.margin)}` : fmt(r.margin),
    r.detail ?? '',
  ]);
  const head = ['', 'gate', 'value', 'margin', 'detail'];
  if (markdown)
    return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((c) => `| ${c.join(' | ')} |`)].join('\n');
  const w = head.map((_, i) => Math.max(...[head, ...rows].map((r) => r[i].length)));
  return [head, ...rows].map((r) => r.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd()).join('\n');
}
