// Where stored food comes from and goes, per 100-tick bin and colony.
// node bench/store-flow.mjs <repoRoot> <seed> <ticks> [configOverridesJson]  (see docs/empty-store-trace.md)
// One JSON line per colony-bin. Read-only wrappers: the run itself is unchanged.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [rootArg, seed = 'ab1', ticksArg = '16000', overridesArg = '{}'] = process.argv.slice(2);
const ROOT = pathToFileURL(resolve(rootArg)).href;
const { SimulationCore } = await import(ROOT + '/src/sim/SimulationCore.js');
const { sanitizeTickConfig } = await import(ROOT + '/src/sim/core/SimulationTypes.js');
const { getDefaultConfig } = await import(ROOT + '/src/ui/params.js');
const { seasonLabel, isForagingWeather } = await import(ROOT + '/src/sim/WorldClock.js');
const config = sanitizeTickConfig({ ...getDefaultConfig(), ...JSON.parse(overridesArg) });
const sim = new SimulationCore(seed);
sim.stats.record = () => {};
const BIN = 100;
const colonies = [['black', sim.colony], ['red', sim.rivalColony]];
const fresh = () => ({ in: 0, loads: 0, meals: 0, brood: 0, queen: 0, foodMin: Infinity, zero: 0, shut: 0, rain: 0, out: 0, carry: 0, rest: 0 });
const acc = colonies.map(fresh);
colonies.forEach(([, c], i) => {
  let kind = 'meals';
  const wrap = (name, before, after) => {
    const original = c[name];
    c[name] = function wrapped(...args) { before?.(); const got = original.apply(this, args); after(got); return got; };
  };
  wrap('depositPellet', null, (got) => { if (got > 0) { acc[i].in += got; acc[i].loads += 1; } });
  // consumeRationAt and reserveQueenFoodRation may call consumeFromStore inside.
  wrap('consumeFromStore', null, (got) => { if (kind === 'meals') acc[i].meals += got; });
  wrap('consumeRationAt', () => { kind = 'brood'; }, (got) => { acc[i].brood += got; kind = 'meals'; });
  wrap('reserveQueenFoodRation', () => { kind = 'queen'; }, (got) => { acc[i].queen += got; kind = 'meals'; });
});
const start = colonies.map(([, c]) => c.foodStored);
for (let t = 1; t <= Number(ticksArg); t += 1) {
  sim.update(config);
  const shut = !isForagingWeather(sim.world.clockTick ?? 0, config, sim.world.raining);
  colonies.forEach(([, c], i) => {
    const a = acc[i];
    a.foodMin = Math.min(a.foodMin, c.foodStored);
    if (c.foodStored <= 0.5) a.zero += 1;
    if (shut) a.shut += 1;
    if (sim.world.raining) a.rain += 1;
    if (t % 10 === 0) for (const ant of c.ants) {
      if (ant.y < sim.world.nestY) a.out += 0.1;
      if (ant.carrying?.type === 'food' && ant.y < sim.world.nestY) a.carry += 0.1;
      if (ant.state === 'REST_IN_NEST') a.rest += 0.1;
    }
  });
  if (t % BIN) continue;
  const free = sim.foodPellets.filter((p) => p.takenByAntId == null).length;
  colonies.forEach(([name, c], i) => {
    const a = acc[i];
    const row = { seed, colony: name, t, season: seasonLabel(t, config), ants: c.ants.length, larvae: c.larvae.length,
      food: c.foodStored, target: c.foodStoreTarget, ...a, start: start[i], free, deaths: { ...c.deathsByCause } };
    console.log(JSON.stringify(row, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)));
    start[i] = c.foodStored;
    acc[i] = fresh();
  });
}
