// Brood temperature A/B (P4, v0.107.0): same harness as day-night-ab. Arms:
//   off  — broodTemperatureEnabled false (the game before v0.112.0)
//   dev  — brood develops by nest temperature, nurses ignore it
//   move — brood develops by temperature and nurses make trips to carry it
//          toward the optimum (broodTempOwnTrips, the v0.107.0 behaviour)
//   carry — nurses only steer larvae they move anyway (v0.108.0 default)
//   on   — brood temperature on with the shipped defaults (what the Brood temp
//          button gives; v0.111.0 = trips on at a 4 °C margin; v0.112.0 = the
//          default game)
// node bench/brood-temp-ab.mjs <repoRoot> <seed> <ticks> <off|dev|move|carry> [configOverridesJson] [variantLabel]
// One JSON line per colony. Window = second half of the run. broodFactor is the
// mean development factor the resting brood would get at its depth (computed in
// every arm, so off shows what the brood would feel without any help), using
// each stage's own optimum (eggs, larvae, pupae; v0.109.0). eggDepth/larvaDepth/
// pupaDepth: mean resting depth per stage over the window; warmEggDepth/
// warmPupaDepth: the same while the surface is in the warm half of its daily
// swing (above mean + amplitude/2), when pupae should sit above eggs (v0.111.0).
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [rootArg, seed = 'ab1', ticksArg = '16000', arm = 'off', overridesArg = '{}', variant = arm] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');
const { nestTemperature, broodDevelopmentFactor, broodStageOptimum, surfaceTemperature } = await import(ROOT + '/src/sim/WorldClock.js');
const config = sanitizeTickConfig({
  ...getDefaultConfig(), broodTemperatureEnabled: arm !== 'off',
  ...(arm === 'on' ? {} : { broodMoveByTemperature: arm === 'move' || arm === 'carry', broodTempOwnTrips: arm === 'move' }),
  ...JSON.parse(overridesArg),
});
const sim = new SimulationCore(seed);
sim.stats.record = () => {};
const TICKS = Number(ticksArg);
const colonies = [['black', sim.colony], ['red', sim.rivalColony]];
const acc = colonies.map(() => ({ ants: 0, food: 0, minFood: Infinity, n: 0, queenDead: false, factor: 0, fn: 0, depth: 0, births0: 0, sd: [0, 0, 0], sn: [0, 0, 0], wd: [0, 0, 0], wn: [0, 0, 0] }));
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  if (t === TICKS / 2) colonies.forEach(([, c], i) => { acc[i].births0 = c.births; });
  if (t <= TICKS / 2 || t % 25 !== 0) continue;
  const warm = surfaceTemperature(t, config) >= (config.surfaceTempMeanC ?? 22) + 0.5 * (config.surfaceTempAmplitudeC ?? 10);
  colonies.forEach(([, c], i) => {
    const a = acc[i];
    a.n += 1; a.ants += c.ants.length; a.food += c.foodStored; a.minFood = Math.min(a.minFood, c.foodStored);
    if (!c.queen.alive) a.queenDead = true;
    for (const larva of c.larvae) {
      if (larva.carriedBy != null || !Number.isFinite(larva.y)) continue;
      const depth = larva.y - sim.world.nestY;
      a.factor += broodDevelopmentFactor(nestTemperature(t, depth, config), config, broodStageOptimum(larva.stage, config));
      a.depth += depth;
      a.fn += 1;
      const k = larva.stage >= 4 ? 2 : larva.stage > 1 ? 1 : 0;
      a.sd[k] += depth; a.sn[k] += 1;
      if (warm) { a.wd[k] += depth; a.wn[k] += 1; }
    }
  });
}
colonies.forEach(([name, c], i) => {
  const a = acc[i];
  console.log(JSON.stringify({ seed, arm, variant, colony: name, finalAnts: c.ants.length, winAnts: +(a.ants / a.n).toFixed(2),
    winFood: +(a.food / a.n).toFixed(1), minFood: Math.round(a.minFood), winBirths: c.births - a.births0,
    broodFactor: +(a.factor / Math.max(1, a.fn)).toFixed(4), broodDepth: +(a.depth / Math.max(1, a.fn)).toFixed(2),
    eggDepth: +(a.sd[0] / Math.max(1, a.sn[0])).toFixed(2), larvaDepth: +(a.sd[1] / Math.max(1, a.sn[1])).toFixed(2),
    pupaDepth: +(a.sd[2] / Math.max(1, a.sn[2])).toFixed(2),
    warmEggDepth: +(a.wd[0] / Math.max(1, a.wn[0])).toFixed(2), warmPupaDepth: +(a.wd[2] / Math.max(1, a.wn[2])).toFixed(2),
    queenAlive: c.queen.alive && !a.queenDead,
    starv: c.deathsByCause?.starvation ?? 0, pred: c.deathsByCause?.predation ?? 0 }));
});
