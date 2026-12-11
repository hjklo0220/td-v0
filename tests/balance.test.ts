// Balance gate: the real data/balance.json must stay inside the difficulty band.
// The gates themselves (and the feedback each came from) live in src/sim/gates.ts.
// If one fails: retune (see the /balance skill), or consciously change the gate and write down why in FEEDBACK.md.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GateContext, check, gatesFor } from '../src/sim/gates';
import { realWorld } from './helpers';

const world = realWorld();
const ctx = new GateContext(world, 20);

describe('difficulty band', () => {
  for (const gate of gatesFor(world)) {
    it(`${gate.id}: ${gate.title}`, () => {
      const r = check(gate, ctx);
      assert.ok(
        r.pass,
        `${gate.id}: ${r.value} ${gate.op} ${gate.threshold} failed${r.detail ? ` (${r.detail})` : ''}\n  from: ${gate.source}`,
      );
    });
  }
});
