// Try balance changes without editing data/balance.json, and see every gate's verdict for each.
//
//   npm run tune -- --set towers.sniper.damage=30
//   npm run tune -- --sweep towers.sniper.damage=25,30,35 --sweep towers.sniper.cost=90,100
//   npm run tune -- --set "waves.7.groups.*.hpScale*=0.9"      (* = every element; *= multiplies)
//   npm run tune -- --sweep ... --seeds 50 --show difficulty-curve,many-winning-combos
//
// Prints one row per candidate (the unchanged balance first): FAIL/THIN counts and the gates that
// are failing or thin. Pick a candidate with no FAIL and as few THIN as possible, then write it
// into data/balance.json by hand and run `npm run check`. See .claude/skills/balance/SKILL.md.
import { readFileSync } from 'node:fs';
import { checkAll, type GateResult } from '../src/sim/gates';
import type { Balance } from '../src/sim/types';
import { buildWorld, loadBalance } from '../src/sim/world';

const args = process.argv.slice(2);
const all = (name: string) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));
const opt = (name: string) => all(name)[0];
const seeds = Number(opt('seeds') ?? 20);
const show = new Set((opt('show') ?? '').split(',').filter(Boolean));
const raw = JSON.parse(readFileSync(opt('balance') ?? 'data/balance.json', 'utf8'));

interface Edit {
  path: string;
  op: '=' | '*=';
  value: number;
}

function parseEdit(s: string): Edit {
  const m = /^([\w.*-]+?)(\*?=)(-?[\d.]+)$/.exec(s);
  if (!m) throw new Error(`bad edit "${s}": use path=value or path*=factor`);
  return { path: m[1], op: m[2] as Edit['op'], value: Number(m[3]) };
}

function apply(obj: unknown, edit: Edit) {
  const keys = edit.path.split('.');
  let touched = 0;
  const walk = (node: any, i: number) => {
    if (node === null || typeof node !== 'object') return;
    const k = keys[i];
    const next = k === '*' ? Object.keys(node) : [k];
    for (const key of next) {
      if (i === keys.length - 1) {
        // Only change numbers that exist: a typo must not silently add a new field.
        if (typeof node[key] !== 'number' && !(edit.op === '*=' && node[key] === undefined && key === 'hpScale'))
          throw new Error(`edit "${edit.path}": ${key} is not an existing number`);
        if (edit.op === '=') node[key] = edit.value;
        else node[key] = Math.round((node[key] ?? 1) * edit.value * 1000) / 1000;
        touched++;
      } else walk(node[key], i + 1);
    }
  };
  walk(obj, 0);
  if (touched === 0) throw new Error(`edit "${edit.path}" matched nothing`);
}

const fixed = all('set').map(parseEdit);
const sweeps = all('sweep').map((s) => {
  const m = /^([\w.*-]+?)(\*?=)(.+)$/.exec(s);
  if (!m) throw new Error(`bad sweep "${s}": use path=v1,v2 or path*=f1,f2`);
  return m[3].split(',').map((v) => parseEdit(`${m[1]}${m[2]}${v}`));
});
// cartesian product of all sweeps
let candidates: Edit[][] = [[]];
for (const options of sweeps) candidates = candidates.flatMap((c) => options.map((o) => [...c, o]));
const runs: { label: string; edits: Edit[] }[] = [{ label: '(current balance.json)', edits: [] }];
if (fixed.length || sweeps.length)
  for (const c of candidates)
    runs.push({ label: [...fixed, ...c].map((e) => `${e.path}${e.op}${e.value}`).join(' '), edits: [...fixed, ...c] });

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const brief = (r: GateResult) => `${r.gate.id}(${fmt(r.value)})`;

console.log(`seeds ${seeds}; ${runs.length} candidate(s)\n`);
for (const run of runs) {
  const b: Balance = loadBalance(structuredClone(raw));
  for (const e of run.edits) apply(b, e);
  const results = checkAll(buildWorld(b), seeds);
  const fail = results.filter((r) => r.verdict === 'FAIL');
  const thin = results.filter((r) => r.verdict === 'THIN');
  const verdict = fail.length ? 'FAIL' : thin.length ? 'THIN' : 'PASS';
  console.log(`${verdict.padEnd(4)}  ${run.label}`);
  if (fail.length) console.log(`        fail: ${fail.map(brief).join(' ')}`);
  if (thin.length) console.log(`        thin: ${thin.map(brief).join(' ')}`);
  const extra = results.filter((r) => show.has(r.gate.id));
  if (extra.length) console.log(`        show: ${extra.map((r) => `${brief(r)}${r.detail ? ` [${r.detail}]` : ''}`).join(' ')}`);
}
