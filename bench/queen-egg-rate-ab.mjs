/*
 * A/B of queenEggTicks (the queen's laying interval) at default config.
 * One (arm, seed) run per process, 16,000 ticks, both colonies observed.
 * Method and results: docs/queen-egg-rate-experiment.md.
 *
 *   node bench/queen-egg-rate-ab.mjs . e15 ab1 16000 /tmp/out.json
 *
 * Arg 1 is the repo root holding src/. arm: e20 | e15 | e10.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [rootArg, arm, seed, ticksArg, out] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');

const ARMS = { e20: 20, e15: 15, e10: 10 };
if (!(arm in ARMS)) throw new Error(`arm must be one of ${Object.keys(ARMS).join(', ')}`);
const TICKS = Number(ticksArg) || 16000;
const WINDOW_START = Math.floor(TICKS / 2); // window = second half
const MID_TICK = 9000; // comparable to the earlier 9,000-tick baselines
const config = sanitizeTickConfig({ ...getDefaultConfig(), queenEggTicks: ARMS[arm] });
if (config.queenEggTicks !== ARMS[arm]) throw new Error(`queenEggTicks not applied (got ${config.queenEggTicks})`);
const sim = new SimulationCore(seed);
// HUD telemetry has no simulation feedback; skip it to save time.
sim.stats.record = () => {};
const colonies = [sim.colony, sim.rivalColony];
const round = (x) => Math.round(x * 1000) / 1000;

const rec = new Map(colonies.map((c) => [c, {
  colony: c === sim.colony ? 'black' : 'red',
  winTicks: 0, antSum: 0, foodSum: 0, minFoodWin: Infinity, larvaeSum: 0,
  qHealthSum: 0, qFedSum: 0, qN: 0, crowdSum: 0, crowdedTicks: 0,
  antsAtMid: null, deathsAtWin: null, birthsAtWin: 0, eggsAtWin: 0, snapshots: [],
}]));

const t0 = performance.now();
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  for (const c of colonies) {
    const r = rec.get(c);
    if (t === MID_TICK) r.antsAtMid = c.ants.length;
    if (t === WINDOW_START) {
      r.deathsAtWin = { ...c.deathsByCause };
      r.birthsAtWin = c.births;
      r.eggsAtWin = c.queen.eggsLaid;
    }
    if (t > WINDOW_START) {
      r.winTicks += 1;
      r.antSum += c.ants.length;
      r.foodSum += c.foodStored;
      if (c.foodStored < r.minFoodWin) r.minFoodWin = c.foodStored;
      r.larvaeSum += c.larvae.length;
      r.crowdSum += c.nestCrowding ?? 0;
      if ((c.nestCrowding ?? 0) > 0) r.crowdedTicks += 1;
      if (c.queen.alive) {
        r.qHealthSum += c.queen.health / c.queen.healthMax;
        r.qFedSum += c.queen.hunger / c.queen.hungerMax;
        r.qN += 1;
      }
    }
    if (t % 1000 === 0) {
      r.snapshots.push({ t, ants: c.ants.length, food: round(c.foodStored), larvae: c.larvae.length, queenAlive: c.queen.alive });
    }
  }
}

const result = {
  arm, queenEggTicks: ARMS[arm], seed, ticks: TICKS, windowStart: WINDOW_START,
  ms: Math.round(performance.now() - t0),
  colonies: colonies.map((c) => {
    const r = rec.get(c);
    const deathsWin = {};
    for (const [k, v] of Object.entries(c.deathsByCause)) deathsWin[k] = v - (r.deathsAtWin?.[k] ?? 0);
    const w = Math.max(1, r.winTicks);
    const q = Math.max(1, r.qN);
    return {
      colony: r.colony,
      antsAtMid: r.antsAtMid,
      finalAnts: c.ants.length,
      meanAntsWin: round(r.antSum / w),
      meanFoodWin: round(r.foodSum / w),
      minFoodWin: round(r.minFoodWin),
      finalFood: round(c.foodStored),
      meanLarvaeWin: round(r.larvaeSum / w),
      meanNestCrowdingWin: round(r.crowdSum / w),
      fracNestCrowdedWin: round(r.crowdedTicks / w),
      meanQueenHealthWin: round(r.qHealthSum / q),
      meanQueenFedWin: round(r.qFedSum / q),
      eggsLaid: c.queen.eggsLaid,
      eggsWin: c.queen.eggsLaid - r.eggsAtWin,
      births: c.births,
      birthsWin: c.births - r.birthsAtWin,
      deathsByCause: { ...c.deathsByCause },
      deathsWin,
      queenDeaths: c.queenDeaths,
      finalQueenAlive: c.queen.alive,
      snapshots: r.snapshots,
    };
  }),
};
writeFileSync(out, JSON.stringify(result));
console.log(`${arm} ${seed} ${result.ms}ms ants ${result.colonies.map((c) => c.finalAnts).join('/')} `
  + `meanAntsWin ${result.colonies.map((c) => c.meanAntsWin.toFixed(0)).join('/')}`);
