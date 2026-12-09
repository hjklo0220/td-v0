// Balance gate: the real data/balance.json must stay inside a target difficulty band.
// If you change numbers and this fails, either retune or consciously update the band here
// (and write down why in FEEDBACK.md).
//
// Each band encodes a piece of player feedback as a cheap, deterministic check:
//   - "too easy" (2026-12-10)          -> a competent player must lose some lives
//   - "wants strategy" (2026-12-10)    -> no single tower kind may win on its own
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { botsFor, runBot, type RunResult } from '../src/sim/runner';
import { realWorld } from './helpers';

const world = realWorld();
const bots = botsFor(world);
const SEEDS = 20;

const cache = new Map<string, RunResult[]>();
function runs(bot: string): RunResult[] {
  if (!cache.has(bot)) {
    const out: RunResult[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) out.push(runBot(world, bots[bot], seed).result);
    cache.set(bot, out);
  }
  return cache.get(bot)!;
}
const winRate = (bot: string) => runs(bot).filter((r) => r.won).length / SEEDS;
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
});
