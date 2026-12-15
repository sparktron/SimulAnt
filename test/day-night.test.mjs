import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import {
  dayPhase, surfaceTemperature, isForagingWeather, daylight, clockLabel,
} from '../src/sim/WorldClock.js';

// Day/night cycle and foraging temperature band
// (docs/day-night-temperature-design.md).

const BASE = sanitizeTickConfig(getDefaultConfig());
const ON = { ...BASE, dayNightEnabled: true, healthRegenRate: 0, healthDrainRate: 0 };
const MIDNIGHT = 0;
const NOON = BASE.dayLengthTicks / 2;

test('day/night is off by default and the sanitizer keeps its keys', () => {
  assert.equal(getDefaultConfig().dayNightEnabled, false);
  const safe = sanitizeTickConfig({ ...getDefaultConfig(), dayLengthTicks: -5, surfaceTempMeanC: -8, forageMinTempC: NaN });
  assert.equal(safe.dayLengthTicks, 1);
  assert.equal(safe.surfaceTempMeanC, -8, 'negative temperatures are valid');
  assert.equal(safe.forageMinTempC, 15);
});

test('the clock is coldest at midnight, warmest at noon and repeats each day', () => {
  assert.equal(dayPhase(MIDNIGHT, BASE), 0);
  assert.equal(dayPhase(NOON, BASE), 0.5);
  assert.equal(surfaceTemperature(MIDNIGHT, BASE), 12);
  assert.equal(surfaceTemperature(NOON, BASE), 32);
  assert.equal(surfaceTemperature(123 + BASE.dayLengthTicks * 3, BASE), surfaceTemperature(123, BASE));
  assert.equal(daylight(MIDNIGHT, BASE), 0);
  assert.equal(daylight(NOON, BASE), 1);
  assert.equal(clockLabel(MIDNIGHT, BASE), '00:00');
  assert.equal(clockLabel(NOON, BASE), '12:00');
});

test('the default band closes about a quarter of each day, around midnight', () => {
  assert.equal(isForagingWeather(MIDNIGHT, BASE), true, 'off means always open');
  assert.equal(isForagingWeather(MIDNIGHT, ON), false);
  assert.equal(isForagingWeather(NOON, ON), true);
  let closed = 0;
  for (let t = 0; t < ON.dayLengthTicks; t += 1) if (!isForagingWeather(t, ON)) closed += 1;
  const share = closed / ON.dayLengthTicks;
  assert.ok(share > 0.22 && share < 0.28, `closed share ${share}`);
});

// One forager on the colony's real map, either just inside the shaft or a few
// tiles out on the surface. The store sits at its target, under the full-store
// rest threshold, so only the temperature band can keep it in.
function forager(seed, where) {
  const sim = new SimulationCore(seed);
  const colony = sim.colony;
  sim.microEngine.setExternalState({
    foodPellets: [], nestEntrances: sim.nestEntrances, rivalNestEntrances: sim.rivalNestEntrances,
  });
  const entrance = sim.nestEntrances[0];
  const field = colony.getNestExitField();
  const [ant] = colony.ants.filter((a) => a.role === 'worker');
  let x = entrance.x;
  let y = entrance.y + 2;
  if (where === 'shaft') {
    x = [0, -1, 1].map((dx) => entrance.x + dx).find((cx) => field.distanceAt(cx, y) > 0);
  } else {
    y = entrance.y - 6;
    x = entrance.x + 4;
  }
  Object.assign(ant, {
    x, y, workFocus: 'forage', carrying: null, carryingType: 'none',
    hunger: ant.hungerMax, health: ant.healthMax, state: 'FORAGE_SEARCH', _nestDepartureDelay: 0,
  });
  colony.ants = [ant];
  sim.rivalColony.ants = [];
  colony.rebuildAntGridFromAnts();
  sim.rivalColony.rebuildAntGridFromAnts();
  return { sim, colony, ant, entrance };
}

function run(setup, config, clockTick, ticks, onTick) {
  const { sim, colony, ant } = setup;
  sim.world.clockTick = clockTick;
  for (let i = 0; i < ticks; i += 1) {
    colony.foodStored = colony.foodStoreTarget;
    ant.update(sim.world, colony, sim.rng, config);
    onTick?.(i);
  }
}

test('at night an unladen forager in the nest stays in; at noon it goes out', () => {
  const night = forager('dn-night', 'shaft');
  let surfaced = null;
  run(night, ON, MIDNIGHT, 300, (i) => { if (surfaced === null && night.ant.y <= night.entrance.y) surfaced = i; });
  assert.equal(surfaced, null, `surfaced at tick ${surfaced} in the cold`);
  assert.equal(night.ant.state, 'REST_IN_NEST');

  const noon = forager('dn-noon', 'shaft');
  surfaced = null;
  run(noon, ON, NOON, 300, (i) => { if (surfaced === null && noon.ant.y <= noon.entrance.y) surfaced = i; });
  assert.notEqual(surfaced, null, `should surface at noon (state ${noon.ant.state})`);

  const off = forager('dn-off', 'shaft');
  surfaced = null;
  run(off, { ...ON, dayNightEnabled: false }, MIDNIGHT, 300, (i) => { if (surfaced === null && off.ant.y <= off.entrance.y) surfaced = i; });
  assert.notEqual(surfaced, null, 'with the cycle off the clock does nothing');
});

test('at night an unladen surface forager walks home and stays in', () => {
  const s = forager('dn-surface', 'surface');
  let wentIn = null;
  let resurfaced = false;
  const states = new Set();
  run(s, ON, MIDNIGHT, 400, (i) => {
    states.add(s.ant.state);
    const underground = s.ant.y > s.entrance.y;
    if (underground && wentIn === null) wentIn = i;
    if (wentIn !== null && !underground) resurfaced = true;
  });
  assert.ok(states.has('RETURN_NEST_COLD'), `states seen: ${[...states].join(', ')}`);
  assert.notEqual(wentIn, null, 'forager never got underground');
  assert.equal(resurfaced, false, 'forager bounced back out at the mouth');
});

test('a food carrier at night still finishes its trip home', () => {
  const s = forager('dn-carrier', 'surface');
  s.ant.carrying = { type: 'food', pelletId: 'p', pelletNutrition: 12, pickupDistance: 8 };
  s.ant.carryingType = 'food';
  s.ant.state = 'RETURN_HOME';
  const states = new Set();
  run(s, ON, MIDNIGHT, 5, () => states.add(s.ant.state));
  assert.ok(!states.has('RETURN_NEST_COLD'), `carrier was treated as unladen: ${[...states].join(', ')}`);
});

test('full simulation: fewer workers are out around midnight than around noon, deterministically', () => {
  // A short day keeps the test fast. Sum surface workers over the last two days,
  // sampling every 10 ticks, split into a noon window (phase 0.35–0.65) and a
  // night window (phase ≥ 0.9 or < 0.1, inside the closed band).
  const config = { ...getDefaultConfig(), dayNightEnabled: true, dayLengthTicks: 600 };
  const counts = (seed) => {
    const sim = new SimulationCore(seed);
    const out = { noon: 0, night: 0 };
    for (let t = 1; t <= 1800; t += 1) {
      sim.update(config);
      if (t < 600 || t % 10 !== 0) continue;
      const phase = dayPhase(t, config);
      const onSurface = sim.colony.ants.filter((a) => a.role === 'worker' && !sim.world.isBelowSurface(a.x, a.y)).length;
      if (phase >= 0.35 && phase <= 0.65) out.noon += onSurface;
      else if (phase >= 0.9 || phase < 0.1) out.night += onSurface;
    }
    return out;
  };
  const a = counts('dn-full');
  assert.ok(a.night < a.noon / 2, `noon ${a.noon}, night ${a.night}`);
  assert.deepEqual(counts('dn-full'), a, 'same seed, same counts');
});
