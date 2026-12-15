import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import {
  dayPhase, surfaceTemperature, nestTemperature, broodDevelopmentFactor,
} from '../src/sim/WorldClock.js';

// P4: nest temperature by depth, brood development by temperature, and
// nurses carrying brood toward the optimum (docs/nest-temperature-design.md).

const BASE = sanitizeTickConfig(getDefaultConfig());
const ON = { ...BASE, broodTemperatureEnabled: true };
const DAY = BASE.dayLengthTicks;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test('brood temperature is off by default and the sanitizer keeps its keys', () => {
  const d = getDefaultConfig();
  assert.equal(d.broodTemperatureEnabled, false);
  assert.equal(d.broodMoveByTemperature, true);
  assert.equal(d.nestTempDampingDepth, 10);
  assert.equal(d.broodOptimalTempC, 27);
  assert.equal(d.broodTempOwnTrips, false);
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
  const trips = broodDepths({ ...ON, broodTempOwnTrips: true });
  const carried = broodDepths(ON);
  const still = broodDepths({ ...ON, broodMoveByTemperature: false });
  const shift = (r) => r.night - r.afternoon;
  assert.ok(trips.n > 100, `too few larva samples: ${trips.n}`);
  assert.ok(shift(trips) > 2.5, `with trips: night ${trips.night.toFixed(1)}, afternoon ${trips.afternoon.toFixed(1)}`);
  assert.ok(Math.abs(shift(still)) < 2, `without moving: night ${still.night.toFixed(1)}, afternoon ${still.afternoon.toFixed(1)}`);
  assert.ok(shift(carried) > shift(still), 'steering larvae already carried still shifts them');
  assert.ok(shift(carried) < shift(trips), 'without own trips the shift is smaller');
  assert.deepEqual(broodDepths(ON), carried, 'same seed, same depths');
});

test('a save loaded with brood temperature on replays the same as the run it came from', () => {
  const a = new SimulationCore('nt-save');
  for (let t = 0; t < 1200; t += 1) a.update(ON);
  const b = new SimulationCore('other-seed');
  b.loadFromSerialized(JSON.parse(JSON.stringify(a.serialize({}))));
  for (let t = 0; t < 200; t += 1) { a.update(ON); b.update(ON); }
  assert.equal(JSON.stringify(b.serialize({})), JSON.stringify(a.serialize({})));
});
