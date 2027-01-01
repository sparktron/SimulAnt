// Larval feedback A/B (P1, v0.117.0; see docs/larval-feedback-design.md).
// node bench/larval-feedback-ab.mjs <repoRoot> <seed> <ticks> [configOverridesJson] [variantLabel]
// One JSON line per colony. Window = second half of the run.
// Since v0.118.0 the defaults are the `swing` arm; pass {"queenLarvalFeedback":false} for `off`
// and set queenLarvalFloor 1 / queenLarvalBoost 0.33 for `raise`.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [rootArg, seed = 'lf1', ticksArg = '16000', overridesArg = '{}', variant = 'off'] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');
const overrides = JSON.parse(overridesArg);
const config = sanitizeTickConfig({ ...getDefaultConfig(), ...overrides });
for (const [k, v] of Object.entries(overrides)) if (config[k] !== v) throw new Error(`${k} not applied (got ${config[k]})`);
const sim = new SimulationCore(seed);
sim.stats.record = () => {};
const TICKS = Number(ticksArg);
const colonies = [['black', sim.colony], ['red', sim.rivalColony]];
const acc = colonies.map(() => ({ ants: 0, food: 0, cue: 0, cue2: 0, late: 0, minFood: Infinity, zero: 0, n: 0, queenDead: false, eggs0: 0, births0: 0 }));
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  colonies.forEach(([, c], i) => {
    const a = acc[i];
    if (!c.queen.alive) a.queenDead = true;
    if (t === TICKS / 2) { a.eggs0 = c.queen.eggsLaid; a.births0 = c.births; }
    if (t % 25 !== 0) return;
    a.minFood = Math.min(a.minFood, c.foodStored);
    if (t <= TICKS / 2) return;
    const cue = c.queen.larvalCue ?? 0;
    a.n += 1; a.ants += c.ants.length; a.food += c.foodStored;
    a.cue += cue; a.cue2 += cue * cue;
    a.late += c.larvae.filter((l) => l.stage === 3).length;
    if (c.foodStored < 1) a.zero += 1;
  });
}
colonies.forEach(([name, c], i) => {
  const a = acc[i];
  const cue = a.cue / a.n;
  console.log(JSON.stringify({ seed, variant, colony: name, finalAnts: c.ants.length, winAnts: +(a.ants / a.n).toFixed(2),
    winFood: +(a.food / a.n).toFixed(1), minFood: Math.round(a.minFood), emptyShare: +(a.zero / a.n).toFixed(3),
    winEggs: c.queen.eggsLaid - a.eggs0, winBirths: c.births - a.births0, cueMean: +cue.toFixed(3), cueSd: +Math.sqrt(Math.max(0, a.cue2 / a.n - cue * cue)).toFixed(3),
    lateLarvae: +(a.late / a.n).toFixed(2), queenAlive: c.queen.alive && !a.queenDead,
    starv: c.deathsByCause?.starvation ?? 0, combat: c.deathsByCause?.combat ?? 0, pred: c.deathsByCause?.predation ?? 0 }));
});
