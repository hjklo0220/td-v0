// Balance gate: the real data/balance.json must stay inside a target difficulty band.
// If you change numbers and this fails, either retune or consciously update the band here
// (and write down why in FEEDBACK.md).
//
// Each band encodes a piece of player feedback as a cheap, deterministic check:
//   - "too easy" (2026-12-10)          -> a competent player must lose some lives
//   - "wants strategy" (2026-12-10)    -> no single tower kind may win on its own
//   - agent playtest (2026-12-10)      -> difficulty is a curve, not one cliff wave
//   - jun, stun/shred direction (2026-12-11) -> shred + arrow must beat either alone; timed waves always end
//   - jun, "still too simple" x2 (2026-12-11) -> many tower combos win, every tower is in one, many cells worth building
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { botsFor, comboBot, goodCells, lossProfile, runBot, towerCombos, type Bot, type RunResult } from '../src/sim/runner';
import { realWorld } from './helpers';

const world = realWorld();
const bots = botsFor(world);
const SEEDS = 20;

const cache = new Map<string, RunResult[]>();
function runs(bot: string, impl: Bot = bots[bot]): RunResult[] {
  if (!cache.has(bot)) {
    const out: RunResult[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) out.push(runBot(world, impl, seed).result);
    cache.set(bot, out);
  }
  return cache.get(bot)!;
}
const winRate = (bot: string, impl?: Bot) => runs(bot, impl).filter((r) => r.won).length / SEEDS;
const avgLives = (bot: string) => runs(bot).reduce((a, r) => a + r.lives, 0) / SEEDS;

describe('difficulty band', () => {
  it('doing nothing loses', () => {
    assert.equal(winRate('idle'), 0);
  });

  it('a competent (mixed) player usually wins', () => {
    assert.ok(winRate('mixed') >= 0.8, `mixed win rate ${winRate('mixed')}`);
  });

  it('a competent player is still under pressure (not trivially easy)', () => {
    const start = world.balance.economy.startLives;
    assert.ok(avgLives('mixed') <= start * 0.9, `mixed keeps ${avgLives('mixed')}/${start} lives on average`);
  });

  it('early game is forgiving: random placement usually survives the first two waves', () => {
    // From agent playtest (2026-12-10): frost+cannon opener in so-so spots death-spiraled by wave 3.
    const survived2 = runs('random').filter((r) => r.wavesCleared >= 2).length / SEEDS;
    assert.ok(survived2 >= 0.8, `random clears 2 waves in ${survived2 * 100}% of runs`);
  });

  it('random placement does not reliably win', () => {
    assert.ok(winRate('random') <= 0.3, `random win rate ${winRate('random')}`);
  });

  for (const k of Object.keys(world.balance.towers)) {
    it(`using only ${k} does not reliably win (no dominant tower)`, () => {
      assert.ok(winRate(`only-${k}`) <= 0.2, `only-${k} win rate ${winRate(`only-${k}`)}`);
    });
  }

  it('difficulty is a curve: no single wave causes more than half of a competent player\'s losses', () => {
    // From agent playtest (2026-12-10): 89% of mixed's lost lives came from wave 4 alone.
    const p = lossProfile(runs('mixed'));
    assert.ok(p.total > 0, 'mixed never loses a life');
    assert.ok(p.peakShare <= 0.5, `wave ${p.peakWave + 1} causes ${Math.round(p.peakShare * 100)}% of losses: ${p.avgByWave.map((x) => x.toFixed(2)).join(' ')}`);
  });

  it('the last two waves still cost a competent player something', () => {
    // Same playtest: waves 5-8 were nearly free once enough towers were up.
    assert.ok(lossProfile(runs('mixed')).lateLoss > 0, 'mixed loses nothing in the last two waves');
  });

  it('shred makes arrows work: arrow+shred together beat either one alone', () => {
    // From jun (2026-12-11): debuffs should create tower-to-tower synergy, not just enemy counters.
    const score = (rs: RunResult[]) => rs.reduce((a, r) => a + r.wavesCleared + r.lives / 100, 0) / rs.length;
    const combo = score(runs('combo-arrow-shred', comboBot(['arrow', 'shred'])));
    const arrow = score(runs('only-arrow'));
    const shred = score(runs('only-shred'));
    assert.ok(combo > arrow && combo > shred, `combo ${combo}, only-arrow ${arrow}, only-shred ${shred}`);
  });

  it('every game ends (timed waves cannot stall forever)', () => {
    for (const b of Object.keys(bots)) assert.equal(runs(b).filter((r) => r.timedOut).length, 0, b);
  });

  describe('strategy diversity', () => {
    // From jun (2026-12-11), second time "too simple": many strategies should work, not one recipe.
    const winning = () =>
      towerCombos(world).filter((c) => winRate(`combo-${c.join('+')}`, comboBot(c)) >= 0.5);

    it('at least 6 different 2-3 tower combos win half the time or more', () => {
      const w = winning();
      assert.ok(w.length >= 6, `only ${w.length} winning combos: ${w.map((c) => c.join('+')).join(', ')}`);
    });

    it('every tower is part of at least one winning combo (no dead towers)', () => {
      const used = new Set(winning().flat());
      const dead = Object.keys(world.balance.towers).filter((k) => !used.has(k));
      assert.deepEqual(dead, []);
    });

    it('many cells are worth building on (placement is a decision)', () => {
      // v0.3 had about 10 strong cells, all hugging the path. Long range opens the second row.
      const n = goodCells(world);
      assert.ok(n >= 25, `only ${n} good cells`);
    });
  });
});
