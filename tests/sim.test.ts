import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bots, runBot, runReplay } from '../src/sim/runner';
import { applyCommand, newState, step } from '../src/sim/sim';
import type { Balance, GameState } from '../src/sim/types';
import { TICKS_PER_SECOND, buildWorld, type World } from '../src/sim/world';
import { realWorld } from './helpers';

/** Minimal hand-made balance so rule tests don't break when real numbers are tuned. */
const tiny: Balance = {
  grid: { cols: 5, rows: 3 },
  path: [[-1, 1], [5, 1]],
  economy: { startGold: 100, startLives: 3 },
  towers: { t: { name: 't', cost: 50, range: 1.5, damage: 100, fireRate: 1, color: '#fff' } },
  enemies: { e: { name: 'e', hp: 50, speed: 2, reward: 7, leakDamage: 1, radius: 0.2, color: '#f00' } },
  waves: [{ groups: [{ enemy: 'e', count: 1, interval: 1 }] }],
};

function runUntilNotWave(world: World, s: GameState) {
  for (let i = 0; i < TICKS_PER_SECOND * 60 && s.phase === 'wave'; i++) step(world, s);
}

describe('world', () => {
  it('derives path length and cells from waypoints', () => {
    const w = buildWorld(tiny);
    assert.equal(w.totalLen, 6);
    assert.equal(w.pathCells.size, 5);
  });
});

describe('build rules', () => {
  it('rejects path, out of bounds, occupied, and unaffordable cells', () => {
    const w = buildWorld(tiny);
    const s = newState(w);
    const build = (x: number, y: number) => applyCommand(w, s, { type: 'build', tower: 't', x, y }).ok;
    assert.equal(build(2, 1), false, 'path');
    assert.equal(build(9, 0), false, 'out of bounds');
    assert.equal(build(0, 0), true);
    assert.equal(build(0, 0), false, 'occupied');
    assert.equal(build(1, 0), true);
    assert.equal(build(2, 0), false, 'no gold');
    assert.equal(s.gold, 0);
  });
});

describe('combat', () => {
  it('an undefended enemy leaks and costs a life', () => {
    const w = buildWorld(tiny);
    const s = newState(w);
    applyCommand(w, s, { type: 'startWave' });
    runUntilNotWave(w, s);
    assert.equal(s.lives, 2);
    assert.equal(s.stats.leaks, 1);
    assert.equal(s.phase, 'won'); // only one wave, and lives remain
  });

  it('a tower kills the enemy and pays the reward', () => {
    const w = buildWorld(tiny);
    const s = newState(w);
    applyCommand(w, s, { type: 'build', tower: 't', x: 2, y: 0 });
    applyCommand(w, s, { type: 'startWave' });
    runUntilNotWave(w, s);
    assert.equal(s.stats.kills, 1);
    assert.equal(s.lives, 3);
    assert.equal(s.gold, 50 + 7);
  });

  it('losing all lives ends the game', () => {
    const w = buildWorld({ ...tiny, economy: { startGold: 0, startLives: 1 } });
    const s = newState(w);
    applyCommand(w, s, { type: 'startWave' });
    runUntilNotWave(w, s);
    assert.equal(s.phase, 'lost');
  });
});

describe('determinism', () => {
  const w = realWorld();
  it('same bot + seed gives identical results', () => {
    assert.deepEqual(runBot(w, bots.random, 7).result, runBot(w, bots.random, 7).result);
  });
  it('replaying a command log reproduces the run exactly', () => {
    const { result, log } = runBot(w, bots.greedy, 3);
    assert.deepEqual(runReplay(w, log), result);
  });
});
