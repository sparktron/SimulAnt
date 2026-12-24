// Seasons A/B (v0.106.0): same harness as day-night-ab, arm toggles seasonsEnabled
// on top of the default day/night cycle. Since v0.116.0 `on` uses the default
// seasons (±6 °C, broodSeasonalTemp false); `off` turns them off.
// node bench/seasons-ab.mjs <repoRoot> <seed> <ticks> <on|off|nestflat|washonly> [configOverridesJson] [variantLabel]  (see docs/day-night-temperature-design.md)
// Arm `nestflat` (diagnostic): seasons on at the surface, but brood reads nest
// temperature without the seasonal term (bench-only patch of broodTempAt).
// Arm `washonly` (rain, docs/rain-design.md): seasons on, rain washes surface scent
// but does not stop foraging. Pass {"rainEnabled":false} in the overrides for it.
// One JSON line per colony. Window = second half of the run. winterMinFood is the
// lowest store seen in winter anywhere in the run (both arms use the same calendar).
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [rootArg, seed = 'ab1', ticksArg = '16000', arm = 'off', overridesArg = '{}', variant = arm] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');
const { seasonLabel, nestTemperature, isRaining } = await import(ROOT + '/src/sim/WorldClock.js');
const config = sanitizeTickConfig({ ...getDefaultConfig(), seasonsEnabled: arm !== 'off', ...JSON.parse(overridesArg) });
const calendar = { ...config, seasonsEnabled: true };
const sim = new SimulationCore(seed);
sim.stats.record = () => {};
if (arm === 'nestflat') {
  for (const c of [sim.colony, sim.rivalColony]) {
    c.broodTempAt = function broodTempAtNoSeason(y) {
      const climate = this._broodClimate;
      let temp = climate.temps.get(y);
      if (temp === undefined) {
        temp = nestTemperature(climate.tick, y - this.world.nestY, { ...climate.config, seasonsEnabled: false });
        climate.temps.set(y, temp);
      }
      return temp;
    };
  }
}
if (arm === 'washonly') {
  if (config.rainEnabled) throw new Error('washonly needs rainEnabled off');
  const { world } = sim;
  const step = world.updatePheromones;
  world.updatePheromones = function washOnly(cfg, tick) {
    this.raining = isRaining(tick, { ...cfg, rainEnabled: true }, this.weatherSeed);
    step.call(this, cfg, tick);
    this.raining = false;
  };
}
const TICKS = Number(ticksArg);
const colonies = [['black', sim.colony], ['red', sim.rivalColony]];
const acc = colonies.map(() => ({ ants: 0, food: 0, minFood: Infinity, winterMinFood: Infinity, n: 0, queenDead: false }));
for (let t = 1; t <= TICKS; t += 1) {
  sim.update(config);
  if (t % 25 !== 0) continue;
  const winter = seasonLabel(t, calendar) === 'winter';
  colonies.forEach(([, c], i) => {
    const a = acc[i];
    if (winter) a.winterMinFood = Math.min(a.winterMinFood, c.foodStored);
    if (!c.queen.alive) a.queenDead = true;
    if (t <= TICKS / 2) return;
    a.n += 1; a.ants += c.ants.length; a.food += c.foodStored; a.minFood = Math.min(a.minFood, c.foodStored);
  });
}
colonies.forEach(([name, c], i) => {
  const a = acc[i];
  console.log(JSON.stringify({ seed, arm, variant, colony: name, finalAnts: c.ants.length, winAnts: +(a.ants / a.n).toFixed(2),
    winFood: +(a.food / a.n).toFixed(1), minFood: Math.round(a.minFood), winterMinFood: Math.round(a.winterMinFood),
    queenAlive: c.queen.alive && !a.queenDead,
    starv: c.deathsByCause?.starvation ?? 0, pred: c.deathsByCause?.predation ?? 0 }));
});
