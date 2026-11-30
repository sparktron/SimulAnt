/*
 * Worker/brood heir restore A/B under forced queen death. One (condition, arm,
 * seed) run per process, 9,000 ticks, queens of both colonies killed at tick
 * 4,000, 0% breeders. Arms set the heir's restore fractions (v0.81.0 params).
 * Method and results: docs/worker-heir-restore-experiment.md.
 *
 *   node bench/worker-heir-restore-ab.mjs . nobrood h90 ab1 /tmp/out.json
 *
 * Arg 1 is the repo root holding src/. condition: brood | nobrood. arm: h70 | h90.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [rootArg, condition, arm, seed, out] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');

const ARMS = {
  h70: { queenSuccessionHeirHealthFraction: 0.7, queenSuccessionHeirHungerFraction: 0.6 },
  h90: { queenSuccessionHeirHealthFraction: 0.9, queenSuccessionHeirHungerFraction: 0.8 },
};
if (!ARMS[arm] || !['brood', 'nobrood'].includes(condition)) throw new Error('bad args');
const TICKS = 9000;
const KILL_TICK = 4000;

const config = sanitizeTickConfig({ ...getDefaultConfig(), ...ARMS[arm] });
for (const [k, v] of Object.entries(ARMS[arm])) {
  if (config[k] !== v) throw new Error(`config override ${k} not applied (got ${config[k]})`);
}
const sim = new SimulationCore(seed);
const colonies = [sim.colony, sim.rivalColony];
for (const c of colonies) c.setCasteAllocation({ workers: 90, soldiers: 10, breeders: 0 });

const rec = new Map(colonies.map((c) => [c, {
  colony: c === sim.colony ? 'black' : 'red',
  queenAliveAtKill: null, antsAtKill: null, breedersAtKill: null, larvaeAtKill: null,
  recoveryTicks: null, heir: null, minAntsAfterKill: null, birthsAfterKill: null,
  queenHealthFracAtRestore: null, queenHungerFracAtRestore: null, foodAtEnd: null,
  finalAnts: null, finalBreeders: null, finalQueenAlive: null, queenDeaths: null,
}]));

const t0 = performance.now();
for (let t = 1; t <= TICKS; t += 1) {
  if (t === KILL_TICK) {
    for (const c of colonies) {
      const r = rec.get(c);
      r.queenAliveAtKill = c.queen.alive;
      r.antsAtKill = c.ants.length;
      r.breedersAtKill = c.ants.filter((a) => a.role === 'breeder').length;
      r.larvaeAtKill = c.larvae.length;
      r.minAntsAfterKill = c.ants.length;
      if (c.queen.alive) {
        c.queen.alive = false;
        c.queen.health = 0;
        c.queenDeaths += 1;
        c._queenDeathCounter = c._updateCounter;
      }
      if (condition === 'nobrood') {
        c.larvae = [];
        c.queen.brood = 0;
      }
      r._snap = { succ: c.queenSuccessions, bs: c.breederSuccessions, births: c.births };
    }
  }
  sim.update(config);
  if (t < KILL_TICK) continue;
  for (const c of colonies) {
    const r = rec.get(c);
    r.minAntsAfterKill = Math.min(r.minAntsAfterKill, c.ants.length);
    if (r.recoveryTicks === null && c.queen.alive && c.queenSuccessions > r._snap.succ) {
      r.recoveryTicks = t - KILL_TICK + 1;
      r.heir = c.breederSuccessions > r._snap.bs ? 'breeder'
        : (c.births > r._snap.births ? 'brood' : 'worker');
      r.queenHealthFracAtRestore = Math.round((c.queen.health / c.queen.healthMax) * 1000) / 1000;
      r.queenHungerFracAtRestore = Math.round((c.queen.hunger / c.queen.hungerMax) * 1000) / 1000;
    }
  }
}
for (const c of colonies) {
  const r = rec.get(c);
  r.birthsAfterKill = c.births - r._snap.births;
  r.foodAtEnd = Math.round(c.foodStored * 100) / 100;
  delete r._snap;
  r.finalAnts = c.ants.length;
  r.finalBreeders = c.ants.filter((a) => a.role === 'breeder').length;
  r.finalQueenAlive = c.queen.alive;
  r.queenDeaths = c.queenDeaths;
}
const result = { condition, arm, seed, ms: Math.round(performance.now() - t0), colonies: [...rec.values()] };
writeFileSync(out, JSON.stringify(result));
console.log(`${condition} ${arm} ${seed} ${result.ms}ms`);
