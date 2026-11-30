/*
 * A/B of queenFoodRequestHungerThreshold at default config. One (arm, seed)
 * run per process. Method and results: docs/queen-courier-threshold-experiment.md.
 *
 *   node bench/queen-courier-threshold-ab.mjs . t065 ab1 9000 /tmp/out.json
 *
 * Arg 1 is the repo root holding src/. arm: t045 | t065.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [rootArg, arm, seed, ticksArg, out] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');

const ARMS = { t045: 0.45, t065: 0.65 };
if (!(arm in ARMS)) throw new Error('arm must be t045 or t065');
const TICKS = Number(ticksArg) || 9000;
const config = sanitizeTickConfig({ ...getDefaultConfig(), queenFoodRequestHungerThreshold: ARMS[arm] });
const sim = new SimulationCore(seed);
const colonies = [sim.colony, sim.rivalColony];
const round = (x) => Math.round(x * 1000) / 1000;

const rec = new Map(colonies.map((c) => {
  const r = {
    colony: c === sim.colony ? 'black' : 'red',
    queenIntake: 0, fedSum: 0, fedN: 0, fedAboveKnee: 0, foodSum: 0, foodN: 0,
    minFood: Infinity, snapshots: [],
  };
  // Observation only: count nutrition delivered to the queen. Same arguments,
  // same return value, so the run is unchanged.
  const feed = c.feedQueen.bind(c);
  c.feedQueen = (n, cfg) => { const got = feed(n, cfg); r.queenIntake += got; return got; };
  return [c, r];
}));

const t0 = performance.now();
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  for (const c of colonies) {
    const r = rec.get(c);
    if (t > 1000) {
      if (c.queen.alive) {
        const f = c.queen.hunger / c.queen.hungerMax;
        r.fedSum += f; r.fedN += 1; if (f >= 0.65) r.fedAboveKnee += 1;
      }
      r.foodSum += c.foodStored; r.foodN += 1;
      if (c.foodStored < r.minFood) r.minFood = c.foodStored;
    }
    if (t % 1000 === 0) r.snapshots.push({ t, ants: c.ants.length, food: round(c.foodStored), larvae: c.larvae.length });
  }
}

const result = {
  arm, threshold: ARMS[arm], seed, ticks: TICKS, ms: Math.round(performance.now() - t0),
  colonies: colonies.map((c) => {
    const r = rec.get(c);
    return {
      colony: r.colony,
      finalAnts: c.ants.length,
      finalFood: round(c.foodStored),
      meanFood: round(r.foodSum / Math.max(1, r.foodN)),
      minFood: round(r.minFood),
      queenIntake: round(r.queenIntake),
      meanQueenFed: round(r.fedSum / Math.max(1, r.fedN)),
      fracQueenAboveKnee: round(r.fedAboveKnee / Math.max(1, r.fedN)),
      eggsLaid: c.queen.eggsLaid,
      births: c.births,
      deaths: c.deaths,
      deathsByCause: { ...c.deathsByCause },
      queenDeaths: c.queenDeaths,
      finalQueenAlive: c.queen.alive,
      snapshots: r.snapshots,
    };
  }),
};
writeFileSync(out, JSON.stringify(result));
console.log(`${arm} ${seed} ${result.ms}ms ants ${result.colonies.map((c) => c.finalAnts).join('/')}`);
