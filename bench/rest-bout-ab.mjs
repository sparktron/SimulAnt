// node bench/rest-bout-ab.mjs <repoRoot> <seed> <ticks>  (see docs/nest-chores-experiment.md)
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [rootArg, seed = 'ab1', ticksArg = '6000'] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');
const config = sanitizeTickConfig({ ...getDefaultConfig() });
const sim = new SimulationCore(seed);
sim.stats.record = () => {};
const TICKS = Number(ticksArg);
const c = sim.colony, w = sim.world;
let samples = 0, hungry = 0, larvaN = 0, larvaSum = 0, nurseN = 0, nurseOut = 0, clump = 0, ug = 0, minFood = Infinity;
const t0 = performance.now();
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  if (t > TICKS / 2 && t % 25 === 0) {
    samples += 1;
    minFood = Math.min(minFood, c.foodStored);
    larvaSum += c.larvae.length;
    for (const l of c.larvae) if (l.stage <= 4) { larvaN += 1; if ((l.nutrition ?? 0) < 1) hungry += 1; }
    const grid = new Map();
    for (const a of c.ants) if (a.alive) { const k = a.x + ',' + a.y; grid.set(k, (grid.get(k) ?? 0) + 1); }
    const field = c.getNestExitField();
    for (const a of c.ants) {
      if (!a.alive) continue;
      const inside = w.isUndergroundTile(a.x, a.y);
      if (a.role === 'worker' && a.workFocus === 'nurse' && a.carrying?.type !== 'queen-food') { nurseN += 1; if (!inside) nurseOut += 1; }
      if (!inside || field.distanceAt(a.x, a.y) < 5) continue;
      ug += 1;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += grid.get((a.x+dx)+','+(a.y+dy)) ?? 0;
      if (n - 1 >= 4) clump += 1;
    }
  }
}
const ms = performance.now() - t0;
const pellets = c.nestFoodPellets.reduce((s, p) => s + p.amount, 0);
const drift = c.foodStored - (c._virtualFoodStored + pellets + c._foodLedgerAdjustment);
console.log(JSON.stringify({ seed, ants: c.ants.length, food: Math.round(c.foodStored), minFood: Math.round(minFood),
  eggs: c.queen.eggsLaid, larvae: c.larvae.length, avgLarvae: +(larvaSum / samples).toFixed(1),
  hungryLarva: +(hungry / Math.max(1, larvaN)).toFixed(3), queen: c.queen.alive,
  clump: +(clump / Math.max(1, ug)).toFixed(3), nurseOut: +(nurseOut / Math.max(1, nurseN)).toFixed(3),
  drift: +drift.toFixed(6), starv: c.deathsByCause?.starvation ?? 0, combat: c.deathsByCause?.combat ?? 0, sec: +(ms / 1000).toFixed(2) }));
