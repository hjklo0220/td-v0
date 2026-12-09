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
  };
}

export interface BotContext {
  world: World;
  state: GameState;
  rng: () => number;
  act: (cmd: Command) => boolean;
}

/** A bot decides what to build during each build phase. It must not start the wave itself. */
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
  const r = world.balance.towers[tower].range;
  let n = 0;
  for (let d = 0; d <= world.totalLen; d += 0.25) {
    const p = posAt(world, d);
    const dx = p.x - (x + 0.5);
    const dy = p.y - (y + 0.5);
    if (dx * dx + dy * dy <= r * r) n++;
  }
  return n;
}

const cheapestTower = (world: World) =>
  Object.entries(world.balance.towers).sort((a, b) => a[1].cost - b[1].cost)[0][0];

export const bots: Record<string, Bot> = {
  /** Does nothing. Measures how hard the game is with zero effort. */
  idle: () => {},

  /** Spends all gold on random buildable cells. A weak but non-zero player. */
  random: ({ world, state, rng, act }) => {
    const tower = cheapestTower(world);
    for (;;) {
      const cells = buildableCells(world, state, tower);
      if (cells.length === 0) return;
      const [x, y] = cells[Math.floor(rng() * cells.length)];
      if (!act({ type: 'build', tower, x, y })) return;
    }
  },

  /** Spends all gold on the cell covering the most path. Roughly a competent player. */
  greedy: ({ world, state, rng, act }) => {
    const tower = cheapestTower(world);
    for (;;) {
      const cells = buildableCells(world, state, tower);
      if (cells.length === 0) return;
      let best = -1;
      let picks: [number, number][] = [];
      for (const [x, y] of cells) {
        const c = coverage(world, tower, x, y);
        if (c > best) [best, picks] = [c, [[x, y]]];
        else if (c === best) picks.push([x, y]);
      }
      const [x, y] = picks[Math.floor(rng() * picks.length)];
      if (!act({ type: 'build', tower, x, y })) return;
    }
  },
};

export function runBot(world: World, bot: Bot, seed: number): { result: RunResult; log: LoggedCommand[] } {
  const state = newState(world);
  const rng = mulberry32(seed);
  const act = (cmd: Command) => applyCommand(world, state, cmd).ok;
  let wavesCleared = 0;
  while (!isOver(state) && state.tick < MAX_TICKS) {
    if (state.phase === 'build') {
      bot({ world, state, rng, act });
      act({ type: 'startWave' });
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
