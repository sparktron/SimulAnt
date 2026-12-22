import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { nestTemperature, broodNestTemperature } from '../src/sim/WorldClock.js';
import { broodClimateReading, formatClockStatus } from '../src/ui/broodClimate.js';

// v0.113.0: the status line shows the season and the nest temperature at brood depth.
const CONFIG = sanitizeTickConfig({ ...getDefaultConfig(), broodTemperatureEnabled: true, dayNightEnabled: true });

test('brood climate reading: mean resting depth, skipping carried brood', () => {
  const colony = { larvae: [{ y: 104 }, { y: 108 }, { y: 150, carriedBy: 7 }, { y: NaN }] };
  const r = broodClimateReading(colony, 100, 250, CONFIG);
  assert.equal(r.depth, 6);
  assert.equal(r.tempC, broodNestTemperature(250, 6, CONFIG), 'the reading is what brood feels');
  assert.equal(broodClimateReading(colony, 100, 250, { ...CONFIG, seasonsEnabled: false }).tempC, nestTemperature(250, 6, { ...CONFIG, seasonsEnabled: false }));
  assert.equal(broodClimateReading({ larvae: [] }, 100, 250, CONFIG), null, 'no brood, no reading');
  assert.equal(broodClimateReading(colony, 100, 250, { ...CONFIG, broodTemperatureEnabled: false }), null);
  assert.equal(broodClimateReading(colony, 100, 250, { ...CONFIG, dayNightEnabled: false }), null);
});

test('brood climate reading works on a real colony', () => {
  const sim = new SimulationCore('status-brood');
  for (let t = 0; t < 600; t += 1) sim.update(CONFIG);
  const r = broodClimateReading(sim.colony, sim.world.nestY, sim.tick, CONFIG);
  assert.ok(r, 'a 600-tick colony has resting brood');
  assert.ok(r.depth >= 0 && Number.isFinite(r.tempC));
});

test('status line text: season, time, surface and brood temperature', () => {
  assert.equal(formatClockStatus(null), '');
  assert.equal(formatClockStatus({ time: 'Day 1 14:00', tempC: 30.6, season: null, brood: null }), ' · Day 1 14:00 · 31°C');
  assert.equal(formatClockStatus({ time: 'Day 1 14:00', tempC: 30.6, season: 'summer', brood: { tempC: 26.4, depth: 6.6 } }),
    ' · summer · Day 1 14:00 · 31°C · brood 26° @7');
  assert.equal(formatClockStatus({ time: '14:00', tempC: 30.6, season: null, raining: true, brood: null }), ' · 14:00 · 31°C · rain');
});
