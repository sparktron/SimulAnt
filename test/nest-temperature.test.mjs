import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import {
  dayPhase, surfaceTemperature, nestTemperature, broodNestTemperature, broodDevelopmentFactor, broodStageOptimum,
} from '../src/sim/WorldClock.js';

// P4: nest temperature by depth, brood development by temperature, and
// nurses carrying brood toward the optimum (docs/nest-temperature-design.md).

// Seasons are on by default since v0.116.0; pinned off here unless a test turns them on.
// Larval feedback (on since v0.118.0) is pinned off too: it shifts egg timing, and the
// carried-vs-still comparison below depends on the seed either way.
const BASE = sanitizeTickConfig({ ...getDefaultConfig(), seasonsEnabled: false, queenLarvalFeedback: false });
const ON = { ...BASE, broodTemperatureEnabled: true };
const DAY = BASE.dayLengthTicks;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test('brood temperature is off by default and the sanitizer keeps its keys', () => {
  const d = getDefaultConfig();
  assert.equal(d.broodTemperatureEnabled, true, 'v0.112.0: on by default');
  assert.equal(d.broodMoveByTemperature, true);
  assert.equal(d.nestTempDampingDepth, 10);
  assert.equal(d.broodOptimalTempC, 27);
  assert.equal(d.broodTempOwnTrips, true, 'v0.111.0: nurse trips on by default');
  assert.equal(sanitizeTickConfig({ ...d, broodTempOwnTrips: undefined }).broodTempOwnTrips, true);
  assert.equal(sanitizeTickConfig({ ...d, broodTempOwnTrips: false }).broodTempOwnTrips, false);
  assert.equal(d.broodTempHysteresisC, 4, 'v0.111.0: 4 °C margin by default');
  assert.equal(sanitizeTickConfig({ ...d, broodTempHysteresisC: undefined }).broodTempHysteresisC, 4);
  const safe = sanitizeTickConfig({ ...d, broodTemperatureEnabled: 1, broodMoveByTemperature: false, nestTempDampingDepth: 0, broodTempQ10: NaN });
  assert.equal(safe.broodTemperatureEnabled, true);
  assert.equal(safe.broodMoveByTemperature, false);
  assert.equal(safe.nestTempDampingDepth, 0.1);
  assert.equal(safe.broodTempQ10, 2);
});

test('the nest matches the surface at depth 0 and damps and delays the swing with depth', () => {
  const seasons = { ...BASE, seasonsEnabled: true };
  for (const t of [0, 250, 500, 777, 3100]) {
    assert.ok(near(nestTemperature(t, 0, BASE), surfaceTemperature(t, BASE)));
    assert.ok(near(nestTemperature(t, 0, seasons), surfaceTemperature(t, seasons)));
  }
  // Swing (max − min over one day) at depth D is the surface swing / e.
  const swing = (depth) => {
    let lo = Infinity; let hi = -Infinity;
    for (let t = 0; t < DAY; t += 1) { const v = nestTemperature(t, depth, BASE); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return hi - lo;
  };
  assert.ok(near(swing(0), 20, 1e-3));
  assert.ok(near(swing(10), 20 / Math.E, 0.01), `depth 10 swing ${swing(10)}`);
  assert.ok(swing(40) < 0.5, 'deep tunnels sit near the mean');
  // The warmest moment comes later deeper down.
  const peakPhase = (depth) => {
    let best = 0;
    for (let t = 0; t < DAY; t += 1) if (nestTemperature(t, depth, BASE) > nestTemperature(best, depth, BASE)) best = t;
    return dayPhase(best, BASE);
  };
  assert.equal(peakPhase(0), 0.5);
  assert.ok(peakPhase(10) > 0.6 && peakPhase(10) < 0.7, `depth 10 peaks at phase ${peakPhase(10)}`);
  // At midnight the deep nest is warmer than the shallow nest; at noon cooler.
  assert.ok(nestTemperature(0, 20, BASE) > nestTemperature(0, 2, BASE));
  assert.ok(nestTemperature(DAY / 2, 20, BASE) < nestTemperature(DAY / 2, 2, BASE));
});

test('brood develops fastest at the optimum, normally at the mean and slowly when cold or hot', () => {
  assert.equal(broodDevelopmentFactor(22, BASE), 1);
  assert.ok(near(broodDevelopmentFactor(27, BASE), Math.SQRT2));
  assert.ok(near(broodDevelopmentFactor(12, BASE), 0.5));
  assert.equal(broodDevelopmentFactor(38, BASE), 0.1);
  assert.equal(broodDevelopmentFactor(-30, BASE), 0.1);
  assert.ok(broodDevelopmentFactor(32, BASE) < broodDevelopmentFactor(27, BASE));
  assert.ok(broodDevelopmentFactor(32, BASE) > broodDevelopmentFactor(38, BASE));
  assert.equal(broodDevelopmentFactor(15, { ...BASE, broodTempQ10: 1 }), 1, 'Q10 1 turns the effect off below the optimum');
});

test('eggs, larvae and pupae each have their own optimum', () => {
  assert.equal(broodStageOptimum(1, BASE), 25, 'egg');
  assert.equal(broodStageOptimum(2, BASE), 27, 'young larva');
  assert.equal(broodStageOptimum(3, BASE), 27, 'old larva');
  assert.equal(broodStageOptimum(4, BASE), 30, 'pupa');
  assert.equal(broodStageOptimum(5, BASE), 30, 'hatchling waiting for room');
  // At 30 °C a pupa is at its optimum; an egg is already past its own.
  assert.ok(broodDevelopmentFactor(30, BASE, broodStageOptimum(4, BASE)) > broodDevelopmentFactor(30, BASE, broodStageOptimum(1, BASE)));
  assert.ok(near(broodDevelopmentFactor(27, BASE), broodDevelopmentFactor(27, BASE, 27)), 'the larva optimum is the default');
  const safe = sanitizeTickConfig({ ...BASE, broodEggOptimalTempC: 'x', broodPupaOptimalTempC: 500 });
  assert.equal(safe.broodEggOptimalTempC, 25);
  assert.equal(safe.broodPupaOptimalTempC, 80);
});

// Mean resting brood depth by stage (1 egg, 4 pupa) in the night and
// afternoon windows of broodDepths.
function stageDepths(config, seed = 'nt-brood') {
  const sim = new SimulationCore(seed);
  const sums = {};
  for (let t = 1; t <= 4000; t += 1) {
    sim.update(config);
    if (t < 2000 || t % 10 !== 0) continue;
    const phase = dayPhase(t, config);
    const window = phase >= 0.9 || phase < 0.1 ? 'night' : (phase >= 0.5 && phase < 0.7 ? 'afternoon' : null);
    if (!window) continue;
    for (const larva of sim.colony.larvae) {
      if (larva.carriedBy != null || !Number.isFinite(larva.y)) continue;
      const key = `${window}${Math.min(4, larva.stage)}`;
      const entry = (sums[key] ??= { total: 0, n: 0 });
      entry.total += larva.y - sim.world.nestY;
      entry.n += 1;
    }
  }
  return Object.fromEntries(Object.entries(sums).map(([k, { total, n }]) => [k, total / n]));
}

test('full simulation: nurses move eggs and pupae too, and keep pupae warmer than eggs', () => {
  // Isolate thermal sorting from predator casualties and hauling work. The
  // next full-simulation test still exercises the normal prey/predator settings.
  const d = stageDepths({ ...ON, broodTempOwnTrips: true, largePreyEnabled: false, spiderEnabled: false });
  const f = (v) => v.toFixed(1);
  assert.ok(d.night1 > d.afternoon1 + 2, `eggs: night ${f(d.night1)}, afternoon ${f(d.afternoon1)}`);
  assert.ok(d.night4 > d.afternoon4 + 5, `pupae: night ${f(d.night4)}, afternoon ${f(d.afternoon4)}`);
  // Afternoon shallow rows are the warmest; pupae (30 °C) go higher than eggs (25 °C).
  // At the v0.111.0 4 °C margin this seed shows 5.8 vs 6.5 tiles; the 48-colony
  // bench gives pupae 2.5 tiles above eggs on warm afternoons in every colony.
  assert.ok(d.afternoon4 < d.afternoon1 - 0.5, `afternoon: pupae ${f(d.afternoon4)}, eggs ${f(d.afternoon1)}`);
});

// Warm a colony up, then return mean larva depth (tiles below the surface)
// split into a night window (phase ≥ 0.9 or < 0.1) and an afternoon window
// (0.5–0.7, when shallow chambers are warmest), over two days.
function broodDepths(config, seed = 'nt-brood') {
  const sim = new SimulationCore(seed);
  const out = { night: [], afternoon: [] };
  for (let t = 1; t <= 4000; t += 1) {
    sim.update(config);
    if (t < 2000 || t % 10 !== 0) continue;
    const phase = dayPhase(t, config);
    const bucket = phase >= 0.9 || phase < 0.1 ? out.night : (phase >= 0.5 && phase < 0.7 ? out.afternoon : null);
    if (!bucket) continue;
    for (const larva of sim.colony.larvae) {
      if (larva.carriedBy == null && Number.isFinite(larva.y)) bucket.push(larva.y - sim.world.nestY);
    }
  }
  const mean = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  return { night: mean(out.night), afternoon: mean(out.afternoon), n: out.night.length + out.afternoon.length };
}

test('full simulation: nurses carry brood deeper at night than in the afternoon, deterministically', () => {
  const trips = broodDepths(ON);
  const carried = broodDepths({ ...ON, broodTempOwnTrips: false });
  const still = broodDepths({ ...ON, broodMoveByTemperature: false });
  const shift = (r) => r.night - r.afternoon;
  assert.ok(trips.n > 100, `too few larva samples: ${trips.n}`);
  assert.ok(shift(trips) > 2.5, `with trips: night ${trips.night.toFixed(1)}, afternoon ${trips.afternoon.toFixed(1)}`);
  assert.ok(Math.abs(shift(still)) < 2, `without moving: night ${still.night.toFixed(1)}, afternoon ${still.afternoon.toFixed(1)}`);
  assert.ok(shift(carried) > shift(still), 'steering larvae already carried still shifts them');
  assert.ok(shift(carried) < shift(trips), 'without own trips the shift is smaller');
  assert.deepEqual(broodDepths(ON), trips, 'same seed, same depths');
});

test('a save loaded with brood temperature on replays the same as the run it came from', () => {
  const a = new SimulationCore('nt-save');
  for (let t = 0; t < 1200; t += 1) a.update(ON);
  const b = new SimulationCore('other-seed');
  b.loadFromSerialized(JSON.parse(JSON.stringify(a.serialize({}))));
  for (let t = 0; t < 200; t += 1) { a.update(ON); b.update(ON); }
  assert.equal(JSON.stringify(b.serialize({})), JSON.stringify(a.serialize({})));
});

test('broodSeasonalTemp false keeps brood off the seasonal nest offset (v0.115.0)', () => {
  const d = getDefaultConfig();
  assert.equal(d.broodSeasonalTemp, false, 'v0.116.0: off by default, brood ignores the seasonal offset');
  assert.equal(sanitizeTickConfig({ ...d, broodSeasonalTemp: undefined }).broodSeasonalTemp, false);
  assert.equal(sanitizeTickConfig({ ...d, broodSeasonalTemp: true }).broodSeasonalTemp, true);

  const seasons = { ...ON, seasonsEnabled: true, broodSeasonalTemp: true };
  const buffered = { ...seasons, broodSeasonalTemp: false };
  const noSeasons = { ...ON, seasonsEnabled: false };
  const midsummer = 2 * DAY + 250;  // year phase 0.25 + afternoon, 8-day year
  for (const depth of [0, 3, 10, 25]) {
    for (const t of [0, 777, midsummer, 6 * DAY]) {
      assert.equal(broodNestTemperature(t, depth, seasons), nestTemperature(t, depth, seasons));
      assert.equal(broodNestTemperature(t, depth, buffered), nestTemperature(t, depth, noSeasons));
      assert.equal(broodNestTemperature(t, depth, { ...noSeasons, broodSeasonalTemp: false }), nestTemperature(t, depth, noSeasons));
    }
  }
  assert.ok(nestTemperature(midsummer, 3, seasons) - broodNestTemperature(midsummer, 3, buffered) > 4,
    'midsummer brood is several degrees cooler with the switch off');

  // In a running colony the per-row brood reading follows the switch.
  const run = (config) => {
    const sim = new SimulationCore('nt-seasonal');
    for (let t = 0; t < 300; t += 1) sim.update(config);
    const rows = [sim.world.nestY + 2, sim.world.nestY + 12];
    return { sim, temps: rows.map((y) => [y, sim.colony.broodTempAt(y)]) };
  };
  const fast = { yearLengthDays: 1 };  // midsummer at tick 250
  const on = run({ ...seasons, ...fast });
  const off = run({ ...buffered, ...fast });
  for (const [y, temp] of off.temps) {
    assert.equal(temp, nestTemperature(off.sim.world.clockTick, y - off.sim.world.nestY, { ...noSeasons, ...fast }));
  }
  for (const [y, temp] of on.temps) {
    assert.equal(temp, nestTemperature(on.sim.world.clockTick, y - on.sim.world.nestY, { ...seasons, ...fast }));
  }
  assert.ok(on.temps[0][1] > off.temps[0][1], 'the seasonal arm is warmer near midsummer');
});
