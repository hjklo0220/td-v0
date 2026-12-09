import type { Command, CommandResult, GameState } from './types';
import { DT, TICKS_PER_SECOND, cellKey, posAt, type World } from './world';

export function newState(world: World): GameState {
  const { economy } = world.balance;
  return {
    tick: 0,
    phase: 'build',
    gold: economy.startGold,
    lives: economy.startLives,
    wavesStarted: 0,
    enemies: [],
    towers: [],
    nextId: 1,
    spawnQueue: [],
    events: [],
    stats: { kills: 0, leaks: 0, goldSpent: 0 },
    log: [],
  };
}

export const isOver = (s: GameState) => s.phase === 'won' || s.phase === 'lost';

/** Returns null if building is allowed, otherwise a player-facing reason. */
export function buildError(world: World, s: GameState, tower: string, x: number, y: number): string | null {
  const def = world.balance.towers[tower];
  const { cols, rows } = world.balance.grid;
  if (isOver(s)) return '게임이 끝났습니다';
  if (!def) return `알 수 없는 타워: ${tower}`;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= cols || y >= rows) return '맵 밖입니다';
  if (world.pathCells.has(cellKey(x, y))) return '길 위에는 지을 수 없습니다';
  if (s.towers.some((t) => t.x === x && t.y === y)) return '이미 타워가 있습니다';
  if (s.gold < def.cost) return `골드가 부족합니다 (${def.cost} 필요)`;
  return null;
}

export function applyCommand(world: World, s: GameState, cmd: Command): CommandResult {
  if (cmd.type === 'build') {
    const err = buildError(world, s, cmd.tower, cmd.x, cmd.y);
    if (err) return { ok: false, reason: err };
    const def = world.balance.towers[cmd.tower];
    s.gold -= def.cost;
    s.stats.goldSpent += def.cost;
    s.towers.push({ id: s.nextId++, kind: cmd.tower, x: cmd.x, y: cmd.y, cooldown: 0 });
  } else {
    if (s.phase !== 'build') return { ok: false, reason: '웨이브 진행 중입니다' };
    const wave = world.balance.waves[s.wavesStarted];
    if (!wave) return { ok: false, reason: '남은 웨이브가 없습니다' };
    for (const g of wave.groups) {
      for (let i = 0; i < g.count; i++) {
        const at = s.tick + Math.round(((g.delay ?? 0) + i * g.interval) * TICKS_PER_SECOND);
        s.spawnQueue.push({ at, kind: g.enemy, hpScale: g.hpScale ?? 1 });
      }
    }
    s.spawnQueue.sort((a, b) => a.at - b.at);
    s.wavesStarted++;
    s.phase = 'wave';
  }
  s.log.push({ tick: s.tick, cmd: structuredClone(cmd) });
  return { ok: true };
}

/** Advance the game by exactly one fixed tick (DT seconds). Deterministic. */
export function step(world: World, s: GameState): void {
  s.events = [];
  if (isOver(s)) return;
  s.tick++;
  if (s.phase !== 'wave') return;

  const { enemies: enemyDefs, towers: towerDefs } = world.balance;

  // 1. spawn
  while (s.spawnQueue.length > 0 && s.spawnQueue[0].at <= s.tick) {
    const sp = s.spawnQueue.shift()!;
    const hp = enemyDefs[sp.kind].hp * sp.hpScale;
    s.enemies.push({ id: s.nextId++, kind: sp.kind, hp, maxHp: hp, dist: 0, slowFactor: 1, slowUntil: 0 });
  }

  // 2. move + leak
  for (const e of s.enemies) {
    const slow = s.tick < e.slowUntil ? e.slowFactor : 1;
    e.dist += enemyDefs[e.kind].speed * slow * DT;
    if (e.dist >= world.totalLen) {
      s.lives -= enemyDefs[e.kind].leakDamage;
      s.stats.leaks++;
      e.hp = 0;
      s.events.push({ type: 'leak', enemyId: e.id });
    }
  }
  s.enemies = s.enemies.filter((e) => e.dist < world.totalLen);

  // 3. towers fire at the enemy furthest along the path within range
  for (const t of s.towers) {
    const def = towerDefs[t.kind];
    t.cooldown = Math.max(0, t.cooldown - DT);
    if (t.cooldown > 0) continue;
    const cx = t.x + 0.5;
    const cy = t.y + 0.5;
    let target = null;
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const p = posAt(world, e.dist);
      const dx = p.x - cx;
      const dy = p.y - cy;
      if (dx * dx + dy * dy <= def.range * def.range && (!target || e.dist > target.dist)) target = e;
    }
    if (!target) continue;
    t.cooldown = 1 / def.fireRate;
    const p = posAt(world, target.dist);
    s.events.push({ type: 'shot', tower: t.kind, x1: cx, y1: cy, x2: p.x, y2: p.y });

    let hits = [target];
    if (def.splash) {
      const r2 = def.splash * def.splash;
      hits = s.enemies.filter((e) => {
        if (e.hp <= 0) return false;
        const q = posAt(world, e.dist);
        return (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= r2;
      });
      s.events.push({ type: 'splash', x: p.x, y: p.y, r: def.splash });
    }
    for (const e of hits) {
      e.hp -= Math.max(1, def.damage - (enemyDefs[e.kind].armor ?? 0));
      if (def.slow) {
        const active = s.tick < e.slowUntil;
        if (!active || def.slow.factor <= e.slowFactor) e.slowFactor = def.slow.factor;
        e.slowUntil = Math.max(e.slowUntil, s.tick + Math.round(def.slow.duration * TICKS_PER_SECOND));
      }
    }
  }

  // 4. deaths
  for (const e of s.enemies) {
    if (e.hp > 0) continue;
    const reward = enemyDefs[e.kind].reward;
    s.gold += reward;
    s.stats.kills++;
    s.events.push({ type: 'kill', enemyId: e.id, reward });
  }
  s.enemies = s.enemies.filter((e) => e.hp > 0);

  // 5. end conditions
  if (s.lives <= 0) {
    s.lives = 0;
    s.phase = 'lost';
    s.events.push({ type: 'gameOver', won: false });
  } else if (s.spawnQueue.length === 0 && s.enemies.length === 0) {
    s.events.push({ type: 'waveCleared', wave: s.wavesStarted });
    if (s.wavesStarted >= world.balance.waves.length) {
      s.phase = 'won';
      s.events.push({ type: 'gameOver', won: true });
    } else {
      s.phase = 'build';
    }
  }
}
