import type { Balance } from './types';

/** Fixed simulation timestep. All game logic advances in these steps. */
export const TICKS_PER_SECOND = 60;
export const DT = 1 / TICKS_PER_SECOND;

export interface Point {
  x: number;
  y: number;
}

/** Static data derived from Balance once. Immutable during a game. */
export interface World {
  balance: Balance;
  points: Point[]; // waypoint centres in tile units
  segLens: number[];
  totalLen: number;
  pathCells: Set<string>;
}

export const cellKey = (x: number, y: number) => `${x},${y}`;

/** Validate raw JSON (e.g. data/balance.json) into a Balance. Throws with a readable message. */
export function loadBalance(raw: unknown): Balance {
  const b = raw as Balance;
  const fail = (msg: string): never => {
    throw new Error(`invalid balance: ${msg}`);
  };
  if (!b?.grid || !Array.isArray(b.path) || !b.economy || !b.towers || !b.enemies || !Array.isArray(b.waves))
    fail('missing top-level field');
  b.path.forEach((c, i) => (Array.isArray(c) && c.length === 2) || fail(`path[${i}] must be [x, y]`));
  b.waves.forEach((w, i) =>
    w.groups.forEach((g) => b.enemies[g.enemy] || fail(`waves[${i}] references unknown enemy ${g.enemy}`)),
  );
  return b;
}

export function buildWorld(balance: Balance): World {
  const points = balance.path.map(([x, y]) => ({ x: x + 0.5, y: y + 0.5 }));
  const segLens: number[] = [];
  const pathCells = new Set<string>();
  const { cols, rows } = balance.grid;

  for (let i = 0; i < balance.path.length - 1; i++) {
    const [ax, ay] = balance.path[i];
    const [bx, by] = balance.path[i + 1];
    if (ax !== bx && ay !== by) throw new Error(`path segment ${i} is not axis-aligned`);
    segLens.push(Math.abs(bx - ax) + Math.abs(by - ay));
    const sx = Math.sign(bx - ax);
    const sy = Math.sign(by - ay);
    for (let x = ax, y = ay; ; x += sx, y += sy) {
      if (x >= 0 && x < cols && y >= 0 && y < rows) pathCells.add(cellKey(x, y));
      if (x === bx && y === by) break;
    }
  }

  const totalLen = segLens.reduce((a, b) => a + b, 0);
  return { balance, points, segLens, totalLen, pathCells };
}

/** Position (tile units) of something that has travelled `dist` along the path. */
export function posAt(world: World, dist: number): Point {
  let d = Math.max(0, dist);
  for (let i = 0; i < world.segLens.length; i++) {
    const len = world.segLens[i];
    if (d <= len) {
      const a = world.points[i];
      const b = world.points[i + 1];
      const t = len === 0 ? 0 : d / len;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    d -= len;
  }
  return { ...world.points[world.points.length - 1] };
}
