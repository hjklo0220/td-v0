// Balance gate: the real data/balance.json must stay inside a target difficulty band.
// If you change numbers and this fails, either retune or consciously update the band here
// (and write down why in FEEDBACK.md).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bots, runBot } from '../src/sim/runner';
import { realWorld } from './helpers';

const world = realWorld();
const SEEDS = 20;

function winRate(bot: keyof typeof bots) {
  let wins = 0;
  for (let seed = 1; seed <= SEEDS; seed++) if (runBot(world, bots[bot], seed).result.won) wins++;
  return wins / SEEDS;
}

describe('difficulty band', () => {
  it('doing nothing loses', () => {
    assert.equal(winRate('idle'), 0);
  });
  it('a competent (greedy) player usually wins', () => {
    assert.ok(winRate('greedy') >= 0.8, `greedy win rate ${winRate('greedy')}`);
  });
  it('random placement does not reliably win', () => {
    assert.ok(winRate('random') <= 0.5, `random win rate ${winRate('random')}`);
  });
});
