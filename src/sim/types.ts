// Pure data types. Nothing in src/sim may touch the DOM, time, or Math.random.

export type Cell = [number, number];

export interface TowerDef {
  name: string;
  description: string;
  cost: number;
  range: number; // tiles
  minRange?: number; // tiles; cannot target enemies closer than this (long-range towers want distance)
  damage: number; // per hit, before armor
  fireRate: number; // shots per second
  splash?: number; // tiles; if set, damages every enemy within this radius of the target
  slow?: { factor: number; duration: number }; // speed multiplier and seconds, applied to every enemy hit
  // Every `every`-th shot stuns everything it hits for `duration` seconds. Stuns from many towers
  // add up in time, so enough stun can hold an enemy in place indefinitely. That is by design:
  // the wave timer is what keeps it from trivializing the game.
  stun?: { every: number; duration: number };
  // Each hit lowers armor by `amount` (stacking up to `maxStacks` hits) for `duration` seconds.
  // Armor may go negative, which makes every hit deal extra damage.
  shred?: { amount: number; maxStacks: number; duration: number };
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
  // Seconds after this wave starts when the next wave starts on its own, even if enemies remain.
  // Omit for no timer: the next wave waits for a clear field and the player's start command.
  timeLimit?: number;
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
  wave: number; // 0-based index of the wave that spawned it
  hp: number;
  maxHp: number;
  dist: number; // tiles travelled along the path
  slowFactor: number; // speed multiplier while tick < slowUntil
  slowUntil: number; // tick
  stunUntil: number; // tick; no movement while tick < stunUntil
  shred: number; // armor reduction while tick < shredUntil
  shredUntil: number; // tick
}

export interface Tower {
  id: number;
  kind: string;
  x: number;
  y: number;
  cooldown: number; // seconds until it can fire
  shots: number; // shots fired so far (drives stun.every)
}

export type Phase = 'build' | 'wave' | 'won' | 'lost';

export type GameEvent =
  | { type: 'shot'; tower: string; x1: number; y1: number; x2: number; y2: number }
  | { type: 'splash'; x: number; y: number; r: number }
  | { type: 'kill'; enemyId: number; reward: number }
  | { type: 'leak'; enemyId: number }
  | { type: 'waveStart'; wave: number; auto: boolean } // 1-based; auto = started by the previous wave's timer
  | { type: 'waveCleared'; wave: number } // 1-based; every enemy of that wave is dead or leaked
  | { type: 'gameOver'; won: boolean };

export interface GameState {
  tick: number;
  phase: Phase;
  gold: number;
  lives: number;
  wavesStarted: number;
  waveDeadline: number | null; // tick when the next wave auto-starts, if the latest wave has a timer
  waveRemaining: number[]; // per wave: enemies not yet dead or leaked (queued ones included)
  enemies: Enemy[];
  towers: Tower[];
  nextId: number;
  spawnQueue: { at: number; kind: string; hpScale: number; wave: number }[];
  events: GameEvent[]; // events produced by the latest step/command; cleared at the start of each step
  stats: { kills: number; leaks: number; goldSpent: number; livesLostByWave: number[] };
  log: LoggedCommand[]; // every accepted command, for deterministic replay
}

export type CommandResult = { ok: true } | { ok: false; reason: string };
