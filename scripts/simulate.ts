// Headless balance report.
//   npm run sim                         -> all bots x 20 seeds, table
//   npm run sim -- --seeds 50 --json    -> machine-readable
//   npm run sim -- --markdown           -> table for CI job summary
//   npm run sim -- --replay replays/x.json
//   npm run sim -- --gates                -> also every balance gate with its margin (PASS / THIN / FAIL)
import { readFileSync } from 'node:fs';
import { botsFor, lossProfile, runBot, runReplay, type RunResult } from '../src/sim/runner';
import { buildWorld, loadBalance } from '../src/sim/world';
import { checkAll, formatGates } from '../src/sim/gates';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);

const balance = loadBalance(JSON.parse(readFileSync(opt('balance') ?? 'data/balance.json', 'utf8')));
const world = buildWorld(balance);

const replayPath = opt('replay');
if (replayPath) {
  const data = JSON.parse(readFileSync(replayPath, 'utf8'));
  const result = runReplay(world, data.log);
  console.log(JSON.stringify({ replay: replayPath, recorded: data.summary, simulated: result }, null, 2));
  process.exit(0);
}

const seeds = Number(opt('seeds') ?? 20);
const bots = botsFor(world);
const botNames = opt('bot') ? [opt('bot')!] : Object.keys(bots);

interface Report {
  bot: string;
  runs: number;
  winRate: number;
  avgWavesCleared: number;
  avgLivesLeft: number;
  avgLeaks: number;
  minLives: number;
  peakWave: string; // wave that costs the most lives, and its share of all lives lost
  lateLoss: number; // avg lives lost to the last two waves
  timeouts: number;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (n: number) => Math.round(n * 100) / 100;

function profileColumns(results: RunResult[]) {
  const p = lossProfile(results);
  return {
    peakWave: p.total === 0 ? '-' : `w${p.peakWave + 1} ${Math.round(p.peakShare * 100)}%`,
    lateLoss: round(p.lateLoss),
  };
}

const reports: Report[] = botNames.map((name) => {
  const bot = bots[name];
  if (!bot) throw new Error(`unknown bot ${name}; have ${Object.keys(bots).join(', ')}`);
  const results: RunResult[] = [];
  for (let seed = 1; seed <= seeds; seed++) results.push(runBot(world, bot, seed).result);
  return {
    bot: name,
    runs: results.length,
    winRate: round(results.filter((r) => r.won).length / results.length),
    avgWavesCleared: round(avg(results.map((r) => r.wavesCleared))),
    avgLivesLeft: round(avg(results.map((r) => r.lives))),
    avgLeaks: round(avg(results.map((r) => r.leaks))),
    minLives: Math.min(...results.map((r) => r.lives)),
    ...profileColumns(results),
    timeouts: results.filter((r) => r.timedOut).length,
  };
});

if (flag('json')) console.log(JSON.stringify(reports, null, 2));
else if (flag('markdown')) {
  const cols = Object.keys(reports[0]) as (keyof Report)[];
  console.log(`### Balance report (${seeds} seeds)\n`);
  console.log(`| ${cols.join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |`);
  for (const r of reports) console.log(`| ${cols.map((c) => r[c]).join(' | ')} |`);
} else console.table(reports);

if (flag('gates')) {
  const results = checkAll(world, seeds);
  const md = flag('markdown');
  console.log(md ? '\n### Balance gates\n' : '\nBalance gates (THIN = passing by less than its warn margin):');
  console.log(formatGates(results, md));
  const thin = results.filter((r) => r.verdict === 'THIN').map((r) => r.gate.id);
  const fail = results.filter((r) => r.verdict === 'FAIL').map((r) => r.gate.id);
  if (thin.length) console.log(`\nTHIN: ${thin.join(', ')}`);
  if (fail.length) console.log(`FAIL: ${fail.join(', ')}`);
}
