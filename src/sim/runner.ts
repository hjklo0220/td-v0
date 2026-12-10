// Headless runners: scripted bots and replays. Used by tests, the CLI, and balance checks.
import { applyCommand, buildError, isOver, newState, step } from './sim';
import type { Command, GameState, LoggedCommand } from './types';
import { TICKS_PER_SECOND, posAt, type World } from './world';

const MAX_TICKS = TICKS_PER_SECOND * 60 * 30; // 30 game-minutes safety cap

/** Small seeded PRNG (mulberry32). The only randomness allowed in headless runs. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RunResult {
  won: boolean;
  wavesCleared: number;
  totalWaves: number;
  lives: number;
  gold: number;
  towers: number;
  kills: number;
  leaks: number;
  ticks: number;
  livesLostByWave: number[]; // lives lost to leaks, by the wave the leaking enemy came from
  timedOut: boolean; // hit MAX_TICKS without the game ending
}

function summarize(world: World, s: GameState, wavesCleared: number): RunResult {
  return {
    won: s.phase === 'won',
    wavesCleared,
    totalWaves: world.balance.waves.length,
    lives: s.lives,
    gold: s.gold,
    towers: s.towers.length,
    kills: s.stats.kills,
    leaks: s.stats.leaks,
    ticks: s.tick,
    livesLostByWave: [...s.stats.livesLostByWave],
    timedOut: !isOver(s) && s.tick >= MAX_TICKS,
  };
}

export interface BotContext {
  world: World;
  state: GameState;
  rng: () => number;
  act: (cmd: Command) => boolean;
}

/**
 * A bot decides what to build. It is called at the start of every build phase and once per second
 * during waves (players can build mid-wave, and timed waves may overlap with no build phase between).
 * It must not start waves itself.
 */
export type Bot = (ctx: BotContext) => void;

function buildableCells(world: World, s: GameState, tower: string): [number, number][] {
  const out: [number, number][] = [];
  const { cols, rows } = world.balance.grid;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const err = buildError(world, s, tower, x, y);
      if (err === null) out.push([x, y]);
    }
  return out;
}

/** How much of the path (in samples) a tower at (x,y) would cover. */
function coverage(world: World, tower: string, x: number, y: number): number {
  const { range: r, minRange: m = 0 } = world.balance.towers[tower];
  let n = 0;
  for (let d = 0; d <= world.totalLen; d += 0.25) {
    const p = posAt(world, d);
    const dx = p.x - (x + 0.5);
    const dy = p.y - (y + 0.5);
    const d2 = dx * dx + dy * dy;
    if (d2 <= r * r && d2 >= m * m) n++;
  }
  return n;
}

/**
 * Cells where at least one tower kind covers >= `share` of the best coverage that kind can get.
 * A rough count of "places worth building": more means placement is a real decision.
 */
export function goodCells(world: World, share = 0.7): number {
  const { cols, rows } = world.balance.grid;
  const good = new Set<string>();
  for (const k of Object.keys(world.balance.towers)) {
    const scores: [string, number][] = [];
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) if (!world.pathCells.has(`${x},${y}`)) scores.push([`${x},${y}`, coverage(world, k, x, y)]);
    const best = Math.max(...scores.map((s) => s[1]));
    for (const [c, v] of scores) if (v >= share * best) good.add(c);
  }
  return good.size;
}

/** Every combination of 2 or 3 tower kinds. */
export function towerCombos(world: World): string[][] {
  const k = Object.keys(world.balance.towers);
  const out: string[][] = [];
  for (let i = 0; i < k.length; i++)
    for (let j = i + 1; j < k.length; j++) {
      out.push([k[i], k[j]]);
      for (let l = j + 1; l < k.length; l++) out.push([k[i], k[j], k[l]]);
    }
  return out;
}

/** Build one `tower` on the buildable cell covering the most path (ties broken by rng). */
function buildBest(ctx: BotContext, tower: string): boolean {
  const { world, state, rng, act } = ctx;
  const cells = buildableCells(world, state, tower);
  if (cells.length === 0) return false;
  let best = -1;
  let picks: [number, number][] = [];
  for (const [x, y] of cells) {
    const c = coverage(world, tower, x, y);
    if (c > best) [best, picks] = [c, [[x, y]]];
    else if (c === best) picks.push([x, y]);
  }
  const [x, y] = picks[Math.floor(rng() * picks.length)];
  return act({ type: 'build', tower, x, y });
}

/** Only ever builds one tower kind, placed well. If this reliably wins, that tower dominates. */
const monoBot =
  (tower: string): Bot =>
  (ctx) => {
    while (buildBest(ctx, tower));
  };

/**
 * Builds a mix of every tower kind (keeps counts close to equal), placed well.
 * Stands in for a competent player who uses the counters. Saves gold rather than
 * buying an off-mix tower.
 */
const mixedBot: Bot = (ctx) => comboBot(Object.keys(ctx.world.balance.towers))(ctx);

/** Builds the given kinds in equal numbers. Used to measure how well towers work together. */
export const comboBot =
  (kinds: string[]): Bot =>
  (ctx) => {
    for (;;) {
      const count = (k: string) => ctx.state.towers.filter((t) => t.kind === k).length;
      const next = [...kinds].sort((a, b) => count(a) - count(b))[0];
      if (!buildBest(ctx, next)) return;
    }
  };

export const bots: Record<string, Bot> = {
  /** Does nothing. Measures how hard the game is with zero effort. */
  idle: () => {},

  /** Random affordable towers on random buildable cells. A weak but non-zero player. */
  random: ({ world, state, rng, act }) => {
    for (;;) {
      const kinds = Object.keys(world.balance.towers).filter((k) => world.balance.towers[k].cost <= state.gold);
      if (kinds.length === 0) return;
      const tower = kinds[Math.floor(rng() * kinds.length)];
      const cells = buildableCells(world, state, tower);
      if (cells.length === 0) return;
      const [x, y] = cells[Math.floor(rng() * cells.length)];
      if (!act({ type: 'build', tower, x, y })) return;
    }
  },

  mixed: mixedBot,
};

/** Per-tower mono bots, generated from the balance so new towers are covered automatically. */
export function botsFor(world: World): Record<string, Bot> {
  const out: Record<string, Bot> = { ...bots };
  for (const k of Object.keys(world.balance.towers)) out[`only-${k}`] = monoBot(k);
  return out;
}

export function runBot(world: World, bot: Bot, seed: number): { result: RunResult; log: LoggedCommand[] } {
  const state = newState(world);
  const rng = mulberry32(seed);
  const act = (cmd: Command) => applyCommand(world, state, cmd).ok;
  let wavesCleared = 0;
  while (!isOver(state) && state.tick < MAX_TICKS) {
    if (state.phase === 'build') {
      bot({ world, state, rng, act });
      act({ type: 'startWave' });
    } else if (state.phase === 'wave' && state.tick % TICKS_PER_SECOND === 0) {
      bot({ world, state, rng, act });
    }
    step(world, state);
    for (const e of state.events) if (e.type === 'waveCleared') wavesCleared++;
  }
  return { result: summarize(world, state, wavesCleared), log: state.log };
}

/** Re-run a recorded command log. Same balance + same log => identical result. */
export function runReplay(world: World, log: LoggedCommand[]): RunResult {
  const state = newState(world);
  let i = 0;
  let wavesCleared = 0;
  while (!isOver(state) && state.tick < MAX_TICKS) {
    while (i < log.length && log[i].tick <= state.tick) applyCommand(world, state, log[i++].cmd);
    if (i >= log.length && state.phase === 'build') break; // player stopped here
    step(world, state);
    for (const e of state.events) if (e.type === 'waveCleared') wavesCleared++;
  }
  return summarize(world, state, wavesCleared);
}

/**
 * Where the difficulty sits across waves, summed over many runs. Used by the report and the
 * "difficulty is a curve, not a cliff" gate.
 */
export function lossProfile(results: RunResult[]) {
  const n = results[0]?.livesLostByWave.length ?? 0;
  const byWave = Array.from({ length: n }, (_, w) => results.reduce((a, r) => a + r.livesLostByWave[w], 0));
  const total = byWave.reduce((a, b) => a + b, 0);
  const peakWave = byWave.indexOf(Math.max(...byWave));
  return {
    avgByWave: byWave.map((x) => x / results.length),
    total,
    peakWave,
    peakShare: total === 0 ? 0 : byWave[peakWave] / total,
    lateLoss: (byWave[n - 1] + (byWave[n - 2] ?? 0)) / results.length,
  };
}
