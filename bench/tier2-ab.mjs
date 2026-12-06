/*
 * Tier 2 behavior-review bench. One (root, seed) run per process.
 *
 *   node bench/tier2-ab.mjs <repo-root> <seed> <ticks> <out.json>
 *
 * Reports per colony: queen health mean/min, eggs laid, successions, food
 * delivered to the store, deaths by cause, births, final population.
 * Observation only: wraps depositFoodFromAnt without changing its result.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [rootArg, seed, ticksArg, out] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');
const TICKS = Number(ticksArg) || 8000;
// KILLQUEEN=<tick>: kill both queens at that tick to exercise succession.
const KILL = Number(process.env.KILLQUEEN) || 0;
const config = sanitizeTickConfig({ ...getDefaultConfig() });
if (process.env.JOINMAX) config.combatJoinMax = Number(process.env.JOINMAX);
const sim = new SimulationCore(seed);
const colonies = [sim.colony, sim.rivalColony];
const round = (x) => Math.round(x * 100) / 100;
const rec = new Map(colonies.map((c) => {
  const r = { delivered: 0, qSum: 0, qN: 0, qMin: Infinity };
  const dep = c.depositFoodFromAnt.bind(c);
  c.depositFoodFromAnt = (ant, ...a) => {
    const n = ant?.carrying?.pelletNutrition || 0;
    const ok = dep(ant, ...a);
    if (ok) r.delivered += n;
    return ok;
  };
  return [c, r];
}));
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  if (t === KILL) for (const c of colonies) {
    c.queen.alive = false; c.queen.health = 0; c.queenDeaths += 1; c._queenDeathCounter = c._updateCounter;
  }
  for (const c of colonies) {
    const r = rec.get(c);
    const h = c.queen.alive ? c.queen.health / c.queen.healthMax : 0;
    r.qSum += h; r.qN += 1; if (h < r.qMin) r.qMin = h;
  }
}
writeFileSync(out, JSON.stringify({ seed, ticks: TICKS, colonies: colonies.map((c, i) => {
  const r = rec.get(c);
  return {
    colony: i === 0 ? 'black' : 'red',
    ants: c.ants.length, eggsLaid: c.queen.eggsLaid, successions: c.queenSuccessions,
    queenDeaths: c.queenDeaths, queenHealthMean: round(r.qSum / r.qN), queenHealthMin: round(r.qMin),
    delivered: round(r.delivered), births: c.births, deaths: c.deaths,
    combat: c.deathsByCause.combat ?? 0, deathsByCause: { ...c.deathsByCause },
  };
}) }));
