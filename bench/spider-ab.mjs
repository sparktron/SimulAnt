// Spider A/B (v0.102.0): same harness, arm toggles spiderEnabled (large prey stays on).
// node bench/spider-ab.mjs <repoRoot> <seed> <ticks> <on|off>  (see docs/large-prey-design.md)
// One JSON line per colony plus one for the beetles. Window = second half of the run.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [rootArg, seed = 'ab1', ticksArg = '16000', arm = 'off'] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');
const config = sanitizeTickConfig({ ...getDefaultConfig(), spiderEnabled: arm === 'on', spiderIntervalTicks: 4000 });
const sim = new SimulationCore(seed);
sim.stats.record = () => {};
const TICKS = Number(ticksArg);
const colonies = [['black', sim.colony], ['red', sim.rivalColony]];
const acc = colonies.map(() => ({ ants: 0, food: 0, minFood: Infinity, n: 0, queenDead: false }));
let seenSpider = null, spawned = 0, slain = 0, corpseHauled = 0;
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  const sp = sim.world.predators[0] ?? null;
  if (sp && sp !== seenSpider) spawned += 1;
  if (!sp && seenSpider) slain += 1;
  seenSpider = sp;
  if (t > TICKS / 2 && t % 25 === 0) {
    colonies.forEach(([, c], i) => {
      const a = acc[i];
      a.n += 1; a.ants += c.ants.length; a.food += c.foodStored; a.minFood = Math.min(a.minFood, c.foodStored);
      if (!c.queen.alive) a.queenDead = true;
    });
  }
}
colonies.forEach(([name, c], i) => {
  const a = acc[i];
  console.log(JSON.stringify({ seed, arm, colony: name, finalAnts: c.ants.length, winAnts: +(a.ants / a.n).toFixed(2),
    winFood: +(a.food / a.n).toFixed(1), minFood: Math.round(a.minFood), queenAlive: c.queen.alive && !a.queenDead,
    starv: c.deathsByCause?.starvation ?? 0, pred: c.deathsByCause?.predation ?? 0 }));
});
console.log(JSON.stringify({ seed, arm, spiders: true, spawned, slain, alive: sim.world.predators.length }));
