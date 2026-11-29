/*
 * Ablate worker-heir succession levers (delay, food cost, restored queen
 * health/hunger) under a forced brood-less queen death at t=4,000. 0% breeders.
 * Method and results: docs/breeder-heir-ablation-experiment.md.
 *
 *   node bench/breeder-heir-ablation.mjs . restore ab1 /tmp/out.json
 *
 * arm: base | delay | food | restore | all
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [rootArg, arm, seed, out] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');

const ARMS = {
  base: {},
  delay: { cfg: { queenSuccessionDelayTicks: 30 } },
  food: { cfg: { queenSuccessionFoodCost: 20 } },
  restore: { restoreBoost: true },
  all: { cfg: { queenSuccessionDelayTicks: 30, queenSuccessionFoodCost: 20 }, restoreBoost: true },
};
const A = ARMS[arm];
if (!A) throw new Error(`bad arm ${arm}`);
const TICKS = 9000;
const KILL_TICK = 4000;

const config = sanitizeTickConfig({ ...getDefaultConfig(), ...(A.cfg || {}) });
for (const [k, v] of Object.entries(A.cfg || {})) {
  if (config[k] !== v) throw new Error(`config override ${k} not applied (got ${config[k]})`);
}
const sim = new SimulationCore(seed);
const colonies = [sim.colony, sim.rivalColony];
for (const c of colonies) c.setCasteAllocation({ workers: 90, soldiers: 10, breeders: 0 });

const rec = new Map(colonies.map((c) => [c, {
  colony: c === sim.colony ? 'black' : 'red',
  queenAliveAtKill: null, antsAtKill: null, foodAtKill: null,
  recoveryTicks: null, foodAtRestore: null, queenHealthFracAtRestore: null, queenHungerFracAtRestore: null,
  minAntsAfterKill: null, birthsAfterKill: null,
  finalAnts: null, finalQueenAlive: null, queenDeaths: null,
}]));

const t0 = performance.now();
for (let t = 1; t <= TICKS; t += 1) {
  if (t === KILL_TICK) {
    for (const c of colonies) {
      const r = rec.get(c);
      r.queenAliveAtKill = c.queen.alive;
      r.antsAtKill = c.ants.length;
      r.foodAtKill = Math.round(c.foodStored * 100) / 100;
      r.minAntsAfterKill = c.ants.length;
      if (c.queen.alive) {
        c.queen.alive = false;
        c.queen.health = 0;
        c.queenDeaths += 1;
        c._queenDeathCounter = c._updateCounter;
      }
      c.larvae = [];
      c.queen.brood = 0;
      r._snap = { succ: c.queenSuccessions, births: c.births };
    }
  }
  sim.update(config);
  if (t < KILL_TICK) continue;
  for (const c of colonies) {
    const r = rec.get(c);
    r.minAntsAfterKill = Math.min(r.minAntsAfterKill, c.ants.length);
    if (r.recoveryTicks === null && c.queen.alive && c.queenSuccessions > r._snap.succ) {
      r.recoveryTicks = t - KILL_TICK + 1;
      if (A.restoreBoost) {
        c.queen.health = Math.min(c.queen.healthMax, c.queen.health + 0.2 * c.queen.healthMax);
        c.queen.hunger = Math.min(c.queen.hungerMax, c.queen.hunger + 0.2 * c.queen.hungerMax);
      }
      r.foodAtRestore = Math.round(c.foodStored * 100) / 100;
      r.queenHealthFracAtRestore = Math.round((c.queen.health / c.queen.healthMax) * 1000) / 1000;
      r.queenHungerFracAtRestore = Math.round((c.queen.hunger / c.queen.hungerMax) * 1000) / 1000;
    }
  }
}
for (const c of colonies) {
  const r = rec.get(c);
  r.birthsAfterKill = c.births - r._snap.births;
  delete r._snap;
  r.finalAnts = c.ants.length;
  r.finalQueenAlive = c.queen.alive;
  r.queenDeaths = c.queenDeaths;
}
const result = { arm, seed, ms: Math.round(performance.now() - t0), colonies: [...rec.values()] };
writeFileSync(out, JSON.stringify(result));
console.log(`${arm} ${seed} ${result.ms}ms`);
