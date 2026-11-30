/*
 * E3 (docs/environmental-foraging-tests.md): does food income rise with
 * headcount, or saturate? Each arm caps both colonies' population with
 * antCap; everything else is default config. One (arm, seed) run per process.
 * Method and results: docs/forager-count-e3-experiment.md.
 *
 *   node bench/forager-count-e3.mjs . cap60 ab1 16000 /tmp/out.json
 *
 * Arg 1 is the repo root holding src/. arm: cap60 | cap100 | cap140 | free.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [rootArg, arm, seed, ticksArg, out] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');

const ARMS = { cap60: 60, cap100: 100, cap140: 140, free: null };
if (!(arm in ARMS)) throw new Error(`arm must be one of ${Object.keys(ARMS).join(', ')}`);
const TICKS = Number(ticksArg) || 16000;
const WINDOW_START = Math.floor(TICKS / 2); // measure the second half only
const overrides = ARMS[arm] == null ? {} : { antCap: ARMS[arm] };
const config = sanitizeTickConfig({ ...getDefaultConfig(), ...overrides });
const sim = new SimulationCore(seed);
// HUD telemetry has no simulation feedback; skip it to save time.
sim.stats.record = () => {};
const colonies = [sim.colony, sim.rivalColony];
const round = (x) => Math.round(x * 1000) / 1000;

let t = 0;
const rec = new Map(colonies.map((c) => {
  const r = {
    colony: c === sim.colony ? 'black' : 'red',
    deposited: 0, consumed: 0, depositedWin: 0, consumedWin: 0,
    antTicksWin: 0, foodSumWin: 0, atCapTicksWin: 0, winTicks: 0,
    deathsAtWin: null, birthsAtWin: 0, snapshots: [],
  };
  // Observation only: same arguments and return values, so the run is unchanged.
  const dep = c.depositPellet.bind(c);
  c.depositPellet = (...a) => {
    const got = dep(...a);
    r.deposited += got; if (t > WINDOW_START) r.depositedWin += got;
    return got;
  };
  const con = c.consumeFromStore.bind(c);
  c.consumeFromStore = (amount) => {
    const got = con(amount);
    r.consumed += got; if (t > WINDOW_START) r.consumedWin += got;
    return got;
  };
  return [c, r];
}));

const t0 = performance.now();
for (t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  for (const c of colonies) {
    const r = rec.get(c);
    if (t === WINDOW_START) {
      r.deathsAtWin = { ...c.deathsByCause };
      r.birthsAtWin = c.births;
    }
    if (t > WINDOW_START) {
      r.winTicks += 1;
      r.antTicksWin += c.ants.length;
      r.foodSumWin += c.foodStored;
      if (ARMS[arm] != null && c.ants.length >= ARMS[arm]) r.atCapTicksWin += 1;
    }
    if (t % 1000 === 0) {
      r.snapshots.push({ t, ants: c.ants.length, food: round(c.foodStored), queenAlive: c.queen.alive });
    }
  }
}

const result = {
  seed, arm, cap: ARMS[arm], ticks: TICKS, windowStart: WINDOW_START, ms: Math.round(performance.now() - t0),
  colonies: colonies.map((c) => {
    const r = rec.get(c);
    const deathsWin = {};
    for (const [k, v] of Object.entries(c.deathsByCause)) deathsWin[k] = v - (r.deathsAtWin?.[k] ?? 0);
    const meanAntsWin = r.antTicksWin / r.winTicks;
    return {
      colony: r.colony,
      finalAnts: c.ants.length, queenAlive: c.queen.alive, finalFood: round(c.foodStored),
      deposited: round(r.deposited), consumed: round(r.consumed),
      depositedWin: round(r.depositedWin), consumedWin: round(r.consumedWin),
      meanAntsWin: round(meanAntsWin), meanFoodWin: round(r.foodSumWin / r.winTicks),
      incomePerAntPer1k: round((r.depositedWin / meanAntsWin) * (1000 / r.winTicks)),
      fracAtCapWin: round(r.atCapTicksWin / r.winTicks),
      birthsWin: c.births - r.birthsAtWin, deathsWin,
      snapshots: r.snapshots,
    };
  }),
};
writeFileSync(out, JSON.stringify(result));
console.log(`${arm} ${seed} ${result.ms}ms ants ${result.colonies.map((c) => c.finalAnts).join('/')} `
  + `meanAntsWin ${result.colonies.map((c) => c.meanAntsWin.toFixed(0)).join('/')} `
  + `depWin ${result.colonies.map((c) => c.depositedWin.toFixed(0)).join('/')}`);
