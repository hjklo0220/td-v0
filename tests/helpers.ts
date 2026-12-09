import { readFileSync } from 'node:fs';
import { buildWorld, loadBalance } from '../src/sim/world';

export const realBalance = () => loadBalance(JSON.parse(readFileSync('data/balance.json', 'utf8')));
export const realWorld = () => buildWorld(realBalance());
