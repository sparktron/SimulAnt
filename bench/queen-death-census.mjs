/*
 * Natural queen-death census at default config. One seed per process.
 * Method and results: docs/queen-death-rate-experiment.md.
 *
 *   node bench/queen-death-census.mjs . ab1 30000 /tmp/out.json
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [rootArg, seed, ticksArg, out] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');

const TICKS = Number(ticksArg) || 30000;
const config = sanitizeTickConfig(getDefaultConfig());
const sim = new SimulationCore(seed);
const colonies = [sim.colony, sim.rivalColony];
const round = (x) => Math.round(x * 1000) / 1000;

const state = new Map(colonies.map((c) => [c, {
  colony: c === sim.colony ? 'black' : 'red',
  allocation: { ...c.casteAllocation },
  deaths: [], pending: null,
  minQueenHungerFrac: 1, ticksAtZeroHunger: 0,
  snapshots: [],
  lastDeaths: c.queenDeaths, lastSucc: c.queenSuccessions, lastBirths: c.births,
  pre: null,
}]));

const t0 = performance.now();
for (let t = 1; t <= TICKS; t += 1) {
  // Brood and store as they were going into the tick in which the queen dies.
  for (const c of colonies) {
    state.get(c).pre = { larvae: c.larvae.length, brood: c.queen.brood, ants: c.ants.length, food: c.foodStored };
  }
  sim.update(config);
  for (const c of colonies) {
    const s = state.get(c);
    if (c.queen.alive) {
      const f = c.queen.hunger / c.queen.hungerMax;
      if (f < s.minQueenHungerFrac) s.minQueenHungerFrac = f;
      if (c.queen.hunger <= 0) s.ticksAtZeroHunger += 1;
    }
    if (c.queenDeaths > s.lastDeaths) {
      s.pending = {
        tick: t, larvae: s.pre.larvae, broodCounter: s.pre.brood, ants: s.pre.ants,
        food: round(s.pre.food), recoveryTicks: null, heir: null,
      };
      s.deaths.push(s.pending);
      s.lastDeaths = c.queenDeaths;
      s.lastSucc = c.queenSuccessions;
      s.lastBirths = c.births;
    }
    if (s.pending && c.queen.alive && c.queenSuccessions > s.lastSucc) {
      s.pending.recoveryTicks = t - s.pending.tick;
      // Brood heirs hatch (births +1) on the revival tick; adult heirs do not.
      s.pending.heir = c.births > s.lastBirths ? 'brood' : 'adult';
      s.pending = null;
      s.lastSucc = c.queenSuccessions;
    }
    s.lastBirths = c.births;
    if (t % 1000 === 0) {
      s.snapshots.push({
        t, ants: c.ants.length, food: round(c.foodStored), queenAlive: c.queen.alive,
        queenHungerFrac: round(c.queen.hunger / c.queen.hungerMax),
        queenHealthFrac: round(c.queen.health / c.queen.healthMax), larvae: c.larvae.length,
      });
    }
  }
}

const result = {
  seed, ticks: TICKS, ms: Math.round(performance.now() - t0),
  colonies: colonies.map((c) => {
    const s = state.get(c);
    return {
      colony: s.colony, allocation: s.allocation,
      queenDeaths: c.queenDeaths, queenSuccessions: c.queenSuccessions,
      finalAnts: c.ants.length, extinct: c.ants.length === 0, finalQueenAlive: c.queen.alive,
      minQueenHungerFrac: round(s.minQueenHungerFrac), ticksAtZeroHunger: s.ticksAtZeroHunger,
      deaths: s.deaths, snapshots: s.snapshots,
    };
  }),
};
writeFileSync(out, JSON.stringify(result));
console.log(`${seed} ${result.ms}ms deaths ${result.colonies.map((c) => c.queenDeaths).join('/')}`);
