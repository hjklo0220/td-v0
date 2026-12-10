// Browser shell: input, fixed-timestep loop, canvas rendering. No game rules live here.
import balanceJson from '../../data/balance.json';
import { applyCommand, buildError, effectiveArmor, isOver, newState, step } from '../sim/sim';
import type { Command, GameState, TowerDef } from '../sim/types';
import { DT, TICKS_PER_SECOND, buildWorld, cellKey, loadBalance, posAt } from '../sim/world';

const TILE = 48;
const balance = loadBalance(balanceJson);
const world = buildWorld(balance);
const { cols, rows } = balance.grid;
const towerKinds = Object.keys(balance.towers);
let towerKind = towerKinds[0];

let state: GameState = newState(world);
let speed = 1;
let acc = 0;
let last = performance.now();
let hover: { x: number; y: number } | null = null;
let shots: { x1: number; y1: number; x2: number; y2: number; color: string; ttl: number }[] = [];
let rings: { x: number; y: number; r: number; ttl: number }[] = [];
let msgTimer = 0;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('game');
canvas.width = cols * TILE;
canvas.height = rows * TILE;
const ctx = canvas.getContext('2d')!;

function say(text: string) {
  $('msg').textContent = text;
  msgTimer = 2.5;
}

function act(cmd: Command) {
  const r = applyCommand(world, state, cmd);
  if (!r.ok) say(r.reason);
  return r.ok;
}

function restart() {
  state = newState(world);
  shots = [];
  rings = [];
  say('새 게임');
}

// ---- tower picker ----
const towerButtons = towerKinds.map((k, i) => {
  const def = balance.towers[k];
  const b = document.createElement('button');
  b.className = 'tower-btn';
  b.innerHTML =
    `<span class="row"><span class="swatch" style="background:${def.color}"></span>` +
    `${i + 1}. ${def.name} <span class="cost">${def.cost}G</span></span><span class="desc">${def.description}</span>`;
  b.addEventListener('click', () => selectTower(k));
  $('towers').appendChild(b);
  return b;
});
function selectTower(k: string) {
  towerKind = k;
  towerButtons.forEach((b, i) => b.classList.toggle('selected', towerKinds[i] === k));
}
selectTower(towerKind);

// ---- input ----
function cellAt(e: MouseEvent) {
  const r = canvas.getBoundingClientRect();
  return {
    x: Math.floor(((e.clientX - r.left) / r.width) * cols),
    y: Math.floor(((e.clientY - r.top) / r.height) * rows),
  };
}
canvas.addEventListener('mousemove', (e) => (hover = cellAt(e)));
canvas.addEventListener('mouseleave', () => (hover = null));
// Use the click's own position: touch and synthetic clicks fire no mousemove first.
canvas.addEventListener('click', (e) => {
  const c = (hover = cellAt(e));
  act({ type: 'build', tower: towerKind, x: c.x, y: c.y });
});
$('btn-wave').addEventListener('click', () => act({ type: 'startWave' }));
$('btn-speed').addEventListener('click', cycleSpeed);
$('btn-restart').addEventListener('click', restart);
$('btn-replay').addEventListener('click', downloadReplay);
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    act({ type: 'startWave' });
  } else if (e.code === 'KeyF') cycleSpeed();
  else if (e.code === 'KeyR') restart();
  else if (/^Digit[1-9]$/.test(e.code)) {
    const k = towerKinds[Number(e.code.slice(5)) - 1];
    if (k) selectTower(k);
  }
});

function cycleSpeed() {
  setSpeed(speed === 1 ? 2 : speed === 2 ? 4 : 1);
}
function setSpeed(n: number) {
  speed = n;
  $('btn-speed').textContent = `속도 x${speed} (F)`;
}

function downloadReplay() {
  const data = {
    version: 1,
    savedAt: new Date().toISOString(),
    summary: { phase: state.phase, wavesStarted: state.wavesStarted, lives: state.lives, gold: state.gold, ...state.stats },
    log: state.log,
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = `replay-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---- loop ----
function frame(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  acc += dt * speed;
  while (acc >= DT) {
    step(world, state);
    for (const ev of state.events) {
      if (ev.type === 'shot') shots.push({ ...ev, color: balance.towers[ev.tower].color, ttl: 0.08 });
      else if (ev.type === 'splash') rings.push({ ...ev, ttl: 0.2 });
      else if (ev.type === 'waveCleared' && state.phase === 'build') say(`웨이브 ${ev.wave} 클리어!`);
      else if (ev.type === 'waveStart' && ev.auto) say(`시간 초과! 웨이브 ${ev.wave} 시작`);
    }
    acc -= DT;
  }
  shots = shots.filter((s) => (s.ttl -= dt) > 0);
  rings = rings.filter((r) => (r.ttl -= dt) > 0);
  if (msgTimer > 0 && (msgTimer -= dt) <= 0) $('msg').textContent = '';
  draw();
  hud();
  requestAnimationFrame(frame);
}

function hud() {
  $('gold').textContent = String(state.gold);
  $('lives').textContent = String(state.lives);
  $('wave').textContent = `${state.wavesStarted} / ${balance.waves.length}`;
  const timed = state.phase === 'wave' && state.waveDeadline !== null && state.wavesStarted < balance.waves.length;
  const left = timed ? Math.max(0, Math.ceil((state.waveDeadline! - state.tick) / TICKS_PER_SECOND)) : 0;
  $('timer').textContent = timed ? `⏱ ${left}s` : '';
  $('timer').style.color = timed && left <= 5 ? '#f88' : '';
  ($('btn-wave') as HTMLButtonElement).disabled = state.phase !== 'build';
  towerButtons.forEach((b, i) => b.classList.toggle('poor', balance.towers[towerKinds[i]].cost > state.gold));
}

// ---- render ----
function draw() {
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      ctx.fillStyle = world.pathCells.has(cellKey(x, y)) ? '#8a7350' : (x + y) % 2 ? '#2f4a2c' : '#2b4429';
      ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
    }

  if (hover && !isOver(state)) {
    const ok = buildError(world, state, towerKind, hover.x, hover.y) === null;
    const def = balance.towers[towerKind];
    ctx.fillStyle = ok ? 'rgba(120,220,120,0.35)' : 'rgba(230,80,80,0.35)';
    ctx.fillRect(hover.x * TILE, hover.y * TILE, TILE, TILE);
    if (ok) rangeRings(hover.x, hover.y, def);
  }

  for (const t of state.towers) {
    const def = balance.towers[t.kind];
    ctx.fillStyle = def.color;
    ctx.fillRect(t.x * TILE + 8, t.y * TILE + 8, TILE - 16, TILE - 16);
    ctx.fillStyle = '#1a1f24';
    ctx.font = 'bold 16px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.name[0], (t.x + 0.5) * TILE, (t.y + 0.5) * TILE + 1);
    if (hover && hover.x === t.x && hover.y === t.y) rangeRings(t.x, t.y, def);
  }

  for (const e of state.enemies) {
    const def = balance.enemies[e.kind];
    const p = posAt(world, e.dist);
    const px = p.x * TILE;
    const py = p.y * TILE;
    circle(px, py, def.radius * TILE, def.color, true);
    if (def.armor) circle(px, py, def.radius * TILE - 2, '#e6e6e6', false);
    if (state.tick < e.slowUntil) circle(px, py, def.radius * TILE + 3, '#a0e8f0', false);
    if (state.tick < e.shredUntil) {
      // shredded: green ring + current armor, so "armor went negative" is visible
      circle(px, py, def.radius * TILE + 6, '#80d050', false);
      ctx.fillStyle = '#b0f080';
      ctx.font = 'bold 11px system-ui';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`🛡${effectiveArmor(world, state, e)}`, px + def.radius * TILE + 4, py + 8);
    }
    if (state.tick < e.stunUntil) {
      ctx.fillStyle = '#ffe040';
      ctx.font = 'bold 13px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', px, py - def.radius * TILE - 14);
    }
    const w = TILE * 0.6;
    ctx.fillStyle = '#300';
    ctx.fillRect(px - w / 2, py - def.radius * TILE - 8, w, 4);
    ctx.fillStyle = '#4f4';
    ctx.fillRect(px - w / 2, py - def.radius * TILE - 8, w * Math.max(0, e.hp / e.maxHp), 4);
  }

  ctx.lineWidth = 2;
  for (const r of rings) circle(r.x * TILE, r.y * TILE, r.r * TILE, `rgba(255,220,150,${r.ttl * 4})`, false);
  for (const s of shots) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(s.x1 * TILE, s.y1 * TILE);
    ctx.lineTo(s.x2 * TILE, s.y2 * TILE);
    ctx.stroke();
  }

  if (isOver(state)) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = state.phase === 'won' ? '#8f8' : '#f88';
    ctx.font = 'bold 40px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(state.phase === 'won' ? '승리!' : '패배...', canvas.width / 2, canvas.height / 2);
    ctx.font = '18px system-ui';
    ctx.fillStyle = '#ddd';
    ctx.fillText('R 키로 재시작', canvas.width / 2, canvas.height / 2 + 36);
  }
}

/** Range circle, plus a red inner circle for the dead zone of long-range towers. */
function rangeRings(x: number, y: number, def: TowerDef) {
  circle((x + 0.5) * TILE, (y + 0.5) * TILE, def.range * TILE, 'rgba(255,255,255,0.5)', false);
  if (def.minRange) circle((x + 0.5) * TILE, (y + 0.5) * TILE, def.minRange * TILE, 'rgba(255,110,110,0.7)', false);
}

function circle(x: number, y: number, r: number, color: string, fill: boolean) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

// Debug hook so an agent (or you, in devtools) can inspect and drive the game.
(window as unknown as { __td: unknown }).__td = {
  get state() {
    return state;
  },
  world,
  act,
  restart,
  setSpeed,
};

requestAnimationFrame(frame);
