// Pure data types. Nothing in src/sim may touch the DOM, time, or Math.random.

export type Cell = [number, number];

export interface TowerDef {
  name: string;
  description: string;
  cost: number;
  range: number; // tiles
  damage: number; // per hit, before armor
  fireRate: number; // shots per second
  splash?: number; // tiles; if set, damages every enemy within this radius of the target
  slow?: { factor: number; duration: number }; // speed multiplier and seconds, applied to every enemy hit
  color: string;
}

export interface EnemyDef {
  name: string;
  hp: number;
  speed: number; // tiles per second
  armor?: number; // flat damage reduction per hit (min 1 damage)
  reward: number;
  leakDamage: number;
  radius: number; // tiles, render only
  color: string;
}

export interface SpawnGroup {
  enemy: string;
  count: number;
  interval: number; // seconds between spawns
  delay?: number; // seconds after wave start
  hpScale?: number;
}

export interface WaveDef {
  groups: SpawnGroup[];
}

export interface Balance {
  grid: { cols: number; rows: number };
  path: Cell[]; // axis-aligned waypoints, may start/end off-grid
  economy: { startGold: number; startLives: number };
  towers: Record<string, TowerDef>;
  enemies: Record<string, EnemyDef>;
  waves: WaveDef[];
}

export type Command =
  | { type: 'build'; tower: string; x: number; y: number }
  | { type: 'startWave' };

export interface LoggedCommand {
  tick: number;
  cmd: Command;
}

export interface Enemy {
  id: number;
  kind: string;
  hp: number;
  maxHp: number;
  dist: number; // tiles travelled along the path
  slowFactor: number; // speed multiplier while tick < slowUntil
  slowUntil: number; // tick
}

export interface Tower {
  id: number;
  kind: string;
  x: number;
  y: number;
  cooldown: number; // seconds until it can fire
}

export type Phase = 'build' | 'wave' | 'won' | 'lost';

export type GameEvent =
  | { type: 'shot'; tower: string; x1: number; y1: number; x2: number; y2: number }
  | { type: 'splash'; x: number; y: number; r: number }
  | { type: 'kill'; enemyId: number; reward: number }
  | { type: 'leak'; enemyId: number }
  | { type: 'waveCleared'; wave: number }
  | { type: 'gameOver'; won: boolean };

export interface GameState {
  tick: number;
  phase: Phase;
  gold: number;
  lives: number;
  wavesStarted: number;
  enemies: Enemy[];
  towers: Tower[];
  nextId: number;
  spawnQueue: { at: number; kind: string; hpScale: number }[];
  events: GameEvent[]; // events produced by the latest step/command; cleared at the start of each step
  stats: { kills: number; leaks: number; goldSpent: number };
  log: LoggedCommand[]; // every accepted command, for deterministic replay
}

export type CommandResult = { ok: true } | { ok: false; reason: string };
