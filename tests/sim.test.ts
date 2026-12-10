import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bots, runBot, runReplay } from '../src/sim/runner';
import { applyCommand, effectiveArmor, newState, step } from '../src/sim/sim';
import type { Balance, GameState, TowerDef } from '../src/sim/types';
import { TICKS_PER_SECOND, buildWorld, type World } from '../src/sim/world';
import { realWorld } from './helpers';

/** Minimal hand-made balance so rule tests don't break when real numbers are tuned. */
const tiny: Balance = {
  grid: { cols: 5, rows: 3 },
  path: [[-1, 1], [5, 1]],
  economy: { startGold: 100, startLives: 3 },
  towers: { t: { name: 't', description: '', cost: 50, range: 1.5, damage: 100, fireRate: 1, color: '#fff' } },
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

describe('tower effects', () => {
  // Long straight path, one tower right above the middle, enemies far apart unless stated.
  const base = (tower: Balance['towers'][string], enemy: Partial<Balance['enemies'][string]> = {}): Balance => ({
    ...tiny,
    grid: { cols: 9, rows: 3 },
    path: [[-1, 1], [9, 1]],
    economy: { startGold: 1000, startLives: 100 },
    towers: { t: tower },
    enemies: { e: { ...tiny.enemies.e, hp: 1000, speed: 1, ...enemy } },
  });
  const tw: TowerDef = { name: 't', description: '', cost: 10, range: 1.5, damage: 10, fireRate: 1, color: '#fff' };

  function firstHit(b: Balance, count = 1, interval = 1) {
    const w = buildWorld({ ...b, waves: [{ groups: [{ enemy: 'e', count, interval }] }] });
    const s = newState(w);
    applyCommand(w, s, { type: 'build', tower: 't', x: 4, y: 0 });
    applyCommand(w, s, { type: 'startWave' });
    while (!s.events.some((e) => e.type === 'shot')) step(w, s);
    return { w, s };
  }

  it('armor reduces damage per hit, never below 1', () => {
    const { s } = firstHit(base(tw, { armor: 4 }));
    assert.equal(s.enemies[0].maxHp - s.enemies[0].hp, 6);
    const { s: s2 } = firstHit(base(tw, { armor: 50 }));
    assert.equal(s2.enemies[0].maxHp - s2.enemies[0].hp, 1);
  });

  it('splash damages every enemy near the target, single-target hits one', () => {
    const packed = (t: TowerDef) => firstHit(base(t), 3, 0.05).s;
    const hurt = (s: GameState) => s.enemies.filter((e) => e.hp < e.maxHp).length;
    assert.equal(hurt(packed(tw)), 1);
    assert.equal(hurt(packed({ ...tw, splash: 1 })), 3);
  });

  it('slow reduces speed for its duration, then wears off', () => {
    const { w, s } = firstHit(base({ ...tw, fireRate: 0.01, slow: { factor: 0.5, duration: 1 } }));
    const e = s.enemies[0];
    let d = e.dist;
    step(w, s);
    assert.ok(Math.abs(e.dist - d - 0.5 / TICKS_PER_SECOND) < 1e-9, 'slowed to half speed');
    for (let i = 0; i < TICKS_PER_SECOND; i++) step(w, s);
    d = e.dist;
    step(w, s);
    assert.ok(Math.abs(e.dist - d - 1 / TICKS_PER_SECOND) < 1e-9, 'back to full speed');
  });

  it('shred lowers armor per hit up to a cap, can go negative, then wears off', () => {
    const shredder: TowerDef = { ...tw, damage: 10, fireRate: 60, shred: { amount: 3, maxStacks: 2, duration: 1 } };
    const { w, s } = firstHit(base(shredder, { armor: 4 }));
    const e = s.enemies[0];
    assert.equal(e.maxHp - e.hp, 6, 'first hit uses full armor');
    assert.equal(effectiveArmor(w, s, e), 1);
    let hp = e.hp;
    step(w, s); // 2nd hit: armor 1 -> 9 damage, then stacks to the cap (4 - 6 = -2)
    assert.equal(hp - e.hp, 9);
    hp = e.hp;
    step(w, s); // capped: armor -2 -> 12 damage
    assert.equal(hp - e.hp, 12);
    assert.equal(effectiveArmor(w, s, e), -2);
    s.towers = [];
    for (let i = 0; i < TICKS_PER_SECOND; i++) step(w, s);
    assert.equal(effectiveArmor(w, s, e), 4, 'shred wore off');
  });

  it('stun: every Nth shot stops movement for its duration', () => {
    const stunner: TowerDef = { ...tw, damage: 1, fireRate: 1, stun: { every: 2, duration: 0.5 } };
    const { w, s } = firstHit(base(stunner));
    const e = s.enemies[0];
    assert.ok(e.stunUntil <= s.tick, 'first shot does not stun');
    while (s.towers[0].shots < 2) step(w, s);
    const d = e.dist;
    for (let i = 0; i < TICKS_PER_SECOND / 2 - 1; i++) step(w, s);
    assert.equal(e.dist, d, 'held in place');
    step(w, s);
    step(w, s);
    assert.ok(e.dist > d, 'moves again');
  });

  it('enough stun holds an enemy indefinitely (stuns add up, no immunity)', () => {
    // Stuns every shot, 1s per stun, 2 shots/s: stun time grows faster than it runs out.
    const lock: TowerDef = { ...tw, damage: 1, fireRate: 2, stun: { every: 1, duration: 1 } };
    const { w, s } = firstHit(base(lock, { hp: 1e9 }));
    const e = s.enemies[0];
    const d = e.dist;
    for (let i = 0; i < TICKS_PER_SECOND * 20; i++) step(w, s);
    assert.equal(e.dist, d);
  });

  it('minimum range: never fires at enemies closer than minRange', () => {
    // Tower centre (4.5, 0.5), path along y = 1.5: an enemy right below is 1.0 away.
    const sniper: TowerDef = { ...tw, range: 4, minRange: 1.2, fireRate: 60 };
    const w = buildWorld({ ...base(sniper), waves: [{ groups: [{ enemy: 'e', count: 1, interval: 1 }] }] });
    const s = newState(w);
    applyCommand(w, s, { type: 'build', tower: 't', x: 4, y: 0 });
    applyCommand(w, s, { type: 'startWave' });
    let shots = 0;
    let closeShots = 0;
    for (let i = 0; i < TICKS_PER_SECOND * 12 && s.phase === 'wave'; i++) {
      step(w, s);
      for (const ev of s.events)
        if (ev.type === 'shot') {
          shots++;
          if (Math.hypot(ev.x2 - ev.x1, ev.y2 - ev.y1) < 1.2) closeShots++;
        }
    }
    assert.ok(shots > 0, 'fires at distant enemies');
    assert.equal(closeShots, 0);
  });
});

describe('wave timer', () => {
  const timed = (limit: number | undefined): Balance => ({
    ...tiny,
    economy: { startGold: 0, startLives: 100 },
    enemies: { e: { ...tiny.enemies.e, speed: 0.5, leakDamage: 1 } }, // 12s to cross
    waves: [
      { groups: [{ enemy: 'e', count: 1, interval: 1 }], timeLimit: limit },
      { groups: [{ enemy: 'e', count: 2, interval: 1 }], timeLimit: limit },
    ],
  });

  it('starts the next wave on its own when time runs out, even with enemies on the field', () => {
    const w = buildWorld(timed(3));
    const s = newState(w);
    applyCommand(w, s, { type: 'startWave' });
    for (let i = 0; i < 3 * TICKS_PER_SECOND; i++) step(w, s);
    assert.equal(s.wavesStarted, 2);
    assert.equal(s.enemies[0].wave, 0, 'wave 1 enemy still walking');
    assert.equal(s.log.length, 1, 'auto start is a rule, not a logged command');
  });

  it('attributes leaked lives to the wave the enemy came from, and the game still ends', () => {
    const w = buildWorld(timed(3));
    const s = newState(w);
    applyCommand(w, s, { type: 'startWave' });
    const cleared: number[] = [];
    for (let i = 0; i < TICKS_PER_SECOND * 60 && s.phase === 'wave'; i++) {
      step(w, s);
      for (const ev of s.events) if (ev.type === 'waveCleared') cleared.push(ev.wave);
    }
    assert.equal(s.phase, 'won');
    assert.deepEqual(s.stats.livesLostByWave, [1, 2]);
    assert.deepEqual(cleared, [1, 2]);
  });

  it('without a time limit the next wave waits for the player', () => {
    const w = buildWorld(timed(undefined));
    const s = newState(w);
    applyCommand(w, s, { type: 'startWave' });
    runUntilNotWave(w, s);
    assert.equal(s.phase, 'build');
    assert.equal(s.wavesStarted, 1);
  });
});

describe('determinism', () => {
  const w = realWorld();
  it('same bot + seed gives identical results', () => {
    assert.deepEqual(runBot(w, bots.random, 7).result, runBot(w, bots.random, 7).result);
  });
  it('replaying a command log reproduces the run exactly', () => {
    const { result, log } = runBot(w, bots.mixed, 3);
    assert.deepEqual(runReplay(w, log), result);
  });
});
