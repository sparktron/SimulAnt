import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { isForagingWeather, isRaining, rainStartTick } from '../src/sim/WorldClock.js';

// Rain (docs/rain-design.md).

const DEFAULTS = sanitizeTickConfig(getDefaultConfig());
const RAIN = { ...DEFAULTS, rainEnabled: true };
const DAY = RAIN.dayLengthTicks;
// Rains all day, every day but the first; the band never closes on its own.
const SOAKED = {
  ...RAIN, rainChancePerDay: 1, rainLengthTicks: DAY, forageMinTempC: -50, forageMaxTempC: 80,
  healthRegenRate: 0, healthDrainRate: 0,
};

const starts = (seed, days, config = RAIN) => Array.from({ length: days }, (_, day) => rainStartTick(day, config, seed));

test('rain is off by default and the sanitizer keeps its keys', () => {
  assert.equal(DEFAULTS.rainEnabled, false);
  assert.equal(DEFAULTS.rainChancePerDay, 0.33);
  assert.equal(DEFAULTS.rainLengthTicks, 150);
  assert.equal(DEFAULTS.rainScentKeep, 0.95);
  const safe = sanitizeTickConfig({ ...getDefaultConfig(), rainEnabled: 1, rainChancePerDay: 7, rainLengthTicks: 0, rainScentKeep: NaN });
  assert.equal(safe.rainEnabled, true);
  assert.equal(safe.rainChancePerDay, 1);
  assert.equal(safe.rainLengthTicks, 1);
  assert.equal(safe.rainScentKeep, 0.95);
});

test('the schedule repeats for a seed, differs between seeds and matches the chance', () => {
  assert.deepEqual(starts('a', 200), starts('a', 200));
  assert.notDeepEqual(starts('a', 200), starts('b', 200));
  let wet = 0;
  for (let s = 0; s < 10; s += 1) {
    const all = starts(`s${s}`, 301);
    assert.equal(all[0], -1, 'the first day is dry');
    wet += all.filter((t) => t >= 0).length;
  }
  assert.ok(Math.abs(wet / 3000 - 0.33) < 0.03, `share of wet days ${wet / 3000}`);
});

test('each rain lasts rainLengthTicks and ends on its own day', () => {
  let rainy = 0;
  for (let t = 0; t < 60 * DAY; t += 1) {
    const raining = isRaining(t, RAIN, 'len');
    if (raining) rainy += 1;
    const start = rainStartTick(Math.floor(t / DAY), RAIN, 'len');
    assert.equal(raining, start >= 0 && t >= start && t < start + 150, `tick ${t}`);
  }
  const all = starts('len', 60);
  for (const [day, start] of all.entries()) {
    if (start >= 0) assert.ok(start >= day * DAY && start + 150 <= (day + 1) * DAY);
  }
  assert.equal(rainy, all.filter((t) => t >= 0).length * 150);
  assert.ok(rainy > 0);
});

test('rain needs its switch and the day/night cycle, and closes foraging', () => {
  const tick = DAY + DAY / 2;
  assert.equal(isRaining(tick, SOAKED, 'x'), true);
  assert.equal(isRaining(tick, { ...SOAKED, rainEnabled: false }, 'x'), false);
  assert.equal(isRaining(tick, { ...SOAKED, dayNightEnabled: false }, 'x'), false);
  assert.equal(isForagingWeather(tick, SOAKED), true);
  assert.equal(isForagingWeather(tick, SOAKED, true), false);
  assert.equal(isForagingWeather(tick, { ...SOAKED, dayNightEnabled: false }, true), true);
});

// One worker, placed in the shaft or on the surface, in a full-store colony.
function forager(seed, where) {
  const sim = new SimulationCore(seed);
  const { colony } = sim;
  sim.microEngine.setExternalState({
    foodPellets: [], nestEntrances: sim.nestEntrances, rivalNestEntrances: sim.rivalNestEntrances,
  });
  const entrance = sim.nestEntrances[0];
  const field = colony.getNestExitField();
  const ant = colony.ants.find((a) => a.role === 'worker');
  const shaftY = entrance.y + 2;
  const at = where === 'shaft'
    ? { x: [0, -1, 1].map((dx) => entrance.x + dx).find((x) => field.distanceAt(x, shaftY) > 0), y: shaftY }
    : { x: entrance.x + 4, y: entrance.y - 6 };
  Object.assign(ant, {
    ...at, workFocus: 'forage', carrying: null, carryingType: 'none',
    hunger: ant.hungerMax, health: ant.healthMax, state: 'FORAGE_SEARCH', _nestDepartureDelay: 0,
  });
  colony.ants = [ant];
  sim.rivalColony.ants = [];
  colony.rebuildAntGridFromAnts();
  sim.rivalColony.rebuildAntGridFromAnts();
  return { sim, colony, ant, entrance };
}

function run({ sim, colony, ant }, raining, ticks, onTick) {
  sim.world.clockTick = DAY + DAY / 2;
  sim.world.raining = raining;
  for (let i = 0; i < ticks; i += 1) {
    colony.foodStored = colony.foodStoreTarget;
    ant.update(sim.world, colony, sim.rng, SOAKED);
    onTick(i);
  }
}

test('in rain an unladen forager in the nest stays in; in the dry it goes out', () => {
  for (const raining of [true, false]) {
    const s = forager('rain-nest', 'shaft');
    let surfaced = false;
    run(s, raining, 300, () => { if (s.ant.y <= s.entrance.y) surfaced = true; });
    assert.equal(surfaced, !raining, `raining ${raining}, state ${s.ant.state}`);
  }
});

test('in rain an unladen surface forager walks home and stays in', () => {
  const s = forager('rain-surface', 'surface');
  let wentIn = false;
  let resurfaced = false;
  run(s, true, 400, () => {
    const underground = s.ant.y > s.entrance.y;
    if (underground) wentIn = true;
    else if (wentIn) resurfaced = true;
  });
  assert.equal(wentIn, true, `never got underground (state ${s.ant.state})`);
  assert.equal(resurfaced, false);
});

test('in rain a food carrier finishes its trip home', () => {
  const s = forager('rain-carrier', 'surface');
  s.ant.carrying = { type: 'food', pelletId: 'p', pelletNutrition: 12, pickupDistance: 8 };
  s.ant.carryingType = 'food';
  s.ant.state = 'RETURN_HOME';
  let gaveUp = false;
  let delivered = false;
  run(s, true, 400, () => {
    if (!s.ant.carrying) delivered = true;
    if (s.ant.carrying && s.ant.state === 'RETURN_NEST_COLD') gaveUp = true;
  });
  assert.equal(gaveUp, false, 'a carrier was treated as unladen');
  assert.equal(delivered, true, `still carrying at the end (state ${s.ant.state})`);
});

test('rain washes surface scent of both colonies and leaves nest scent alone', () => {
  // No diffusion, so each cell depends on itself only.
  const config = { ...SOAKED, diffFood: 0, diffHome: 0, diffDanger: 0, diffRecruit: 0, diffExplored: 0 };
  const fields = (world) => [
    world.toFood, world.toHome, world.danger, world.recruit, world.explored,
    world.getTrail('food', 'red'), world.getTrail('home', 'red'),
  ];
  const [dry, wet] = [false, true].map((raining) => {
    const { world } = new SimulationCore('rain-wash');
    const surface = world.index(world.nestX, world.nestY - 10);
    const nest = world.index(world.nestX, world.nestY + 1);
    for (const idx of [surface, nest]) {
      for (const colony of ['black', 'red']) {
        world.depositToFood(idx, 1, 10, colony);
        world.depositToFood(idx, 1, 10, colony); // the active list may repeat a cell
        world.depositToHome(idx, 1, 10, colony);
      }
      world.depositDanger(idx, 1, 10);
      world.depositRecruit(idx, 1, 10);
      world.depositExplored(idx, 1, 10);
    }
    world.raining = raining;
    world.updatePheromones(config, 1);
    return { surface: fields(world).map((f) => f[surface]), nest: fields(world).map((f) => f[nest]) };
  });
  assert.deepEqual(wet.nest, dry.nest);
  wet.surface.forEach((value, i) => {
    assert.ok(dry.surface[i] > 0, `channel ${i} is empty`);
    assert.ok(Math.abs(value - dry.surface[i] * 0.95) < 1e-6, `channel ${i}: ${value} vs ${dry.surface[i]}`);
  });
  assert.ok(wet.nest.every((value) => value > 0));
});

test('a save made during a rain replays the same as the run it came from', () => {
  // A short day puts a rain within reach without a long run.
  const config = { ...getDefaultConfig(), rainEnabled: true, rainChancePerDay: 1, dayLengthTicks: 300 };
  const a = new SimulationCore('rain-save');
  const start = rainStartTick(1, config, 'rain-save');
  while (a.tick < start + 40) a.update(config);
  assert.equal(a.world.raining, true);
  const b = new SimulationCore('other-seed');
  b.loadFromSerialized(JSON.parse(JSON.stringify(a.serialize({}))));
  let rainyTicks = 0;
  for (let t = 0; t < 150; t += 1) {
    a.update(config);
    b.update(config);
    assert.equal(b.world.raining, a.world.raining, `tick ${a.tick}`);
    if (a.world.raining) rainyTicks += 1;
  }
  assert.equal(rainyTicks, 109, 'the run covers the rest of the rain and its end');
  assert.equal(JSON.stringify(b.serialize({})), JSON.stringify(a.serialize({})));
});
