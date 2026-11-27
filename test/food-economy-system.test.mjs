import test from 'node:test';
import assert from 'node:assert/strict';
import { FoodEconomySystem } from '../src/sim/systems/FoodEconomySystem.js';
import { SeededRng } from '../src/sim/rng.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig, parameterDefinitions } from '../src/ui/params.js';

// FoodEconomySystem (v0.50.0 dual-trigger strategy): a respawn fires when EITHER
// free (unclaimed) surface pellets fall below minSurfacePellets OR the larder
// (foodStored) falls below max(foodMinReserve, ants*foodReservePerAnt), dropping one
// small cluster (bootFoodTotal/4) 30–60 tiles from the nest. A foodRespawnCooldownTicks
// rate-limit (skipped when no `tick` is supplied) bounds the supply. It reads world
// geometry, the colony's ant count + foodStored, its rng, and spawnFoodCluster —
// lightweight fakes fully exercise the logic.
//
// HISTORY: v0.43.3 was surface-count-ONLY, which let distant uncollected pellets keep
// the surface count high and silence respawn while the colony starved (the RCA cause
// #2). v0.50.0 revives the reserve params (foodReservePerAnt / foodMinReserve /
// foodRespawnCooldownTicks) as the hunger trigger + rate limit. Since v0.57.4,
// production supplies both colonies and centers each drop on the colony with the
// greatest normalized reserve shortfall. See
// docs/starvation-collapse-rca-2026-06-02.md.
function makeWorld() {
  return { width: 256, height: 256, nestX: 128, nestY: 128 };
}

function makeSystem(opts = {}) {
  const calls = [];
  const colony = {
    ants: new Array(opts.ants ?? 100).fill({}),
    // High by default so surface-trigger tests isolate the surface gate; hunger
    // tests pass a low foodStored explicitly.
    foodStored: opts.foodStored ?? 1_000_000,
  };
  const sys = new FoodEconomySystem({
    world: makeWorld(),
    colony,
    rng: new SeededRng(opts.seed ?? 'food-econ'),
    spawnFoodCluster: (x, y, r, count) => calls.push({ x, y, r, count }),
    bootFoodTotal: opts.bootFoodTotal ?? 390,
    minSurfacePellets: opts.minSurfacePellets ?? 200,
    maxSurfacePellets: opts.maxSurfacePellets ?? 500,
    foodReservePerAnt: opts.foodReservePerAnt ?? 12,
    foodMinReserve: opts.foodMinReserve ?? 150,
    foodRespawnCooldownTicks: opts.foodRespawnCooldownTicks ?? 60,
    foodDropDistanceMin: opts.foodDropDistanceMin ?? 30,
    foodDropDistanceRange: opts.foodDropDistanceRange ?? 30,
  });
  return { sys, calls, colony };
}

function makeGlobalSystem(opts = {}) {
  const calls = [];
  const black = {
    id: 'black',
    homeX: 64,
    homeY: 128,
    ants: new Array(opts.blackAnts ?? 100).fill({}),
    foodStored: opts.blackFood ?? 1_000_000,
  };
  const red = {
    id: 'red',
    homeX: 192,
    homeY: 128,
    ants: new Array(opts.redAnts ?? 100).fill({}),
    foodStored: opts.redFood ?? 1_000_000,
  };
  const sys = new FoodEconomySystem({
    world: makeWorld(),
    colonies: [black, red],
    rng: new SeededRng(opts.seed ?? 'global-food-econ'),
    spawnFoodCluster: (x, y, r, count) => calls.push({ x, y, r, count }),
    bootFoodTotal: 390,
    minSurfacePellets: 200,
    foodReservePerAnt: 12,
    foodMinReserve: 150,
  });
  return { sys, calls, black, red };
}

// Build N free pellets (+ optionally some already-claimed ones the floor ignores).
function pellets(free, taken = 0) {
  const out = [];
  for (let i = 0; i < free; i += 1) out.push({ takenByAntId: null });
  for (let i = 0; i < taken; i += 1) out.push({ takenByAntId: `ant-${i}` });
  return out;
}

test('does not respawn while free surface pellets are at or above the floor', () => {
  // Exactly at the floor is inclusive (>= threshold short-circuits).
  const atFloor = makeSystem({ minSurfacePellets: 200 });
  atFloor.sys.update({ foodPellets: pellets(200) });
  assert.equal(atFloor.calls.length, 0, 'floor is inclusive — no drop at exactly the floor');

  const plenty = makeSystem({ minSurfacePellets: 200 });
  plenty.sys.update({ foodPellets: pellets(400) });
  assert.equal(plenty.calls.length, 0, 'plenty of free pellets — no drop');
});

test('respawns one concentrated cluster when free pellets fall below the floor', () => {
  const { sys, calls } = makeSystem({ minSurfacePellets: 200 });
  sys.update({ foodPellets: pellets(50) }); // 50 < 200
  assert.equal(calls.length, 1, 'exactly one cluster when below the surface floor');
  assert.equal(calls[0].count, 98, 'cluster size is a quarter of the boot total (390/4)');
});

test('only FREE pellets count toward the floor — claimed pellets do not', () => {
  // 50 free + 300 claimed: total 350 but only 50 are available → still a famine.
  const { sys, calls } = makeSystem({ minSurfacePellets: 200 });
  sys.update({ foodPellets: pellets(50, 300) });
  assert.equal(calls.length, 1, 'claimed pellets are spoken for and do not satisfy the floor');
});

test('the surface floor is configurable, and per-tick config overrides the default', () => {
  // Constructor floor.
  const ctor = makeSystem({ minSurfacePellets: 80 });
  ctor.sys.update({ foodPellets: pellets(100) });
  assert.equal(ctor.calls.length, 0, '100 free >= constructor floor 80 → no drop');

  // config.minSurfacePellets wins over the constructor value.
  const overridden = makeSystem({ minSurfacePellets: 80 });
  overridden.sys.update({ foodPellets: pellets(100), config: { minSurfacePellets: 200 } });
  assert.equal(overridden.calls.length, 1, 'config floor 200 > 100 free → drop');
});

test('no respawn when the colony is extinct', () => {
  const { sys, calls } = makeSystem({ ants: 0 });
  sys.update({ foodPellets: pellets(0) });
  assert.equal(calls.length, 0, 'no ants → nothing to feed, even with zero pellets');
});

test('an empty / missing foodPellets list reads as a famine and drops', () => {
  const { sys, calls } = makeSystem({ minSurfacePellets: 200 });
  sys.update({}); // foodPellets defaults to [] → 0 free < floor
  assert.equal(calls.length, 1, 'no surface pellets at all is the strongest famine signal');
});

test('respawn drop lands on the surface band, well away from the nest', () => {
  const { sys, calls } = makeSystem({ minSurfacePellets: 200 });
  sys.update({ foodPellets: pellets(0) });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].y <= 128 - 2, `drop y ${calls[0].y} must be above the horizon`);
  const d = Math.hypot(calls[0].x - 128, calls[0].y - 128);
  // The long-run environmental sweep selected 30–60 tiles as the sustainable
  // logistics band; allow rounding/clamp slack at either edge.
  assert.ok(d >= 25 && d <= 65, `drop should be 30–60 tiles from nest, got ${d.toFixed(1)}`);
  assert.equal(calls[0].r, 8, 'fixed cluster radius');
});

test('respawn location is deterministic for a fixed seed', () => {
  const a = makeSystem({ seed: 'identical' });
  const b = makeSystem({ seed: 'identical' });
  a.sys.update({ foodPellets: pellets(0) });
  b.sys.update({ foodPellets: pellets(0) });
  assert.deepEqual(a.calls[0], b.calls[0], 'same seed → same drop');

  const c = makeSystem({ seed: 'different' });
  c.sys.update({ foodPellets: pellets(0) });
  assert.notDeepEqual(c.calls[0], a.calls[0], 'different seed → different drop');
});

test('cluster size tracks bootFoodTotal (a quarter of it)', () => {
  const { sys, calls } = makeSystem({ bootFoodTotal: 800, minSurfacePellets: 200 });
  sys.update({ foodPellets: pellets(0) });
  assert.equal(calls[0].count, 200, 'cluster size is a quarter of the boot total (800/4)');
});

// --- v0.50.0 hunger trigger (RCA cause #2 fix) ------------------------------

test('HUNGER trigger fires even when the surface is full (the RCA bug fix)', () => {
  // 400 free pellets sit uncollected (e.g. unreachable) — the old surface-only
  // gate would stay silent. With a starved larder the colony is HUNGRY → drop.
  const { sys, calls } = makeSystem({
    ants: 100, foodStored: 0, minSurfacePellets: 200,
  });
  sys.update({ foodPellets: pellets(400) });
  assert.equal(calls.length, 1, 'hungry larder fires the net despite a full surface');
});

test('global hunger trigger monitors the rival colony and drops near its home', () => {
  const { sys, calls, red } = makeGlobalSystem({ blackFood: 10_000, redFood: 0 });

  sys.update({ foodPellets: pellets(400) });

  assert.equal(calls.length, 1, 'red hunger should trigger relief even while black is well stocked');
  const redDistance = Math.hypot(calls[0].x - red.homeX, calls[0].y - red.homeY);
  const blackDistance = Math.hypot(calls[0].x - 64, calls[0].y - 128);
  assert.ok(redDistance >= 25 && redDistance <= 65, `drop should use red's 30–60 tile band, got ${redDistance}`);
  assert.ok(redDistance < blackDistance, 'relief drop should be closer to red than black');
});

test('global hunger trigger selects the greatest normalized reserve shortfall', () => {
  // Both colonies have a 1200 floor. Black is 25% short; red is 75% short.
  const { sys, calls, red } = makeGlobalSystem({ blackFood: 900, redFood: 300 });

  sys.update({ foodPellets: pellets(400) });

  assert.equal(calls.length, 1);
  const redDistance = Math.hypot(calls[0].x - red.homeX, calls[0].y - red.homeY);
  assert.ok(redDistance >= 25 && redDistance <= 65, 'the needier red colony should receive the drop');
});

test('surface-only replenishment uses seeded tie-breaking instead of black array order', () => {
  let blackDrops = 0;
  let redDrops = 0;
  for (let i = 0; i < 20; i += 1) {
    const { sys, calls } = makeGlobalSystem({ seed: `surface-tie-${i}` });
    sys.update({ foodPellets: pellets(0) });
    const blackDistance = Math.hypot(calls[0].x - 64, calls[0].y - 128);
    const redDistance = Math.hypot(calls[0].x - 192, calls[0].y - 128);
    if (blackDistance < redDistance) blackDrops += 1;
    else redDrops += 1;
  }

  assert.ok(blackDrops > 0, 'equal-need surface drops should sometimes select black');
  assert.ok(redDrops > 0, 'equal-need surface drops should sometimes select red');
});

test('a well-stocked larder AND full surface → no drop', () => {
  const { sys, calls } = makeSystem({
    ants: 100, foodStored: 1_000_000, minSurfacePellets: 200,
  });
  sys.update({ foodPellets: pellets(400) });
  assert.equal(calls.length, 0, 'neither trigger crosses → silent');
});

test('hunger floor is population-scaled: max(minReserve, ants*perAnt)', () => {
  // 100 ants * 12 = 1200 floor (above the 150 minReserve).
  const hungry = makeSystem({ ants: 100, foodStored: 1199, foodReservePerAnt: 12, foodMinReserve: 150 });
  hungry.sys.update({ foodPellets: pellets(400) });
  assert.equal(hungry.calls.length, 1, 'foodStored 1199 < 1200 floor → hungry');

  const fed = makeSystem({ ants: 100, foodStored: 1200, foodReservePerAnt: 12, foodMinReserve: 150 });
  fed.sys.update({ foodPellets: pellets(400) });
  assert.equal(fed.calls.length, 0, 'foodStored 1200 >= floor → not hungry (inclusive)');

  // Tiny colony: the minReserve floor dominates the per-ant term.
  const tiny = makeSystem({ ants: 1, foodStored: 149, foodReservePerAnt: 12, foodMinReserve: 150 });
  tiny.sys.update({ foodPellets: pellets(400) });
  assert.equal(tiny.calls.length, 1, '1 ant: floor is max(150, 12)=150; 149 < 150 → hungry');
});

test('cooldown rate-limits drops when a real tick is supplied', () => {
  const { sys, calls } = makeSystem({ ants: 100, foodStored: 0, foodRespawnCooldownTicks: 60 });
  sys.update({ foodPellets: pellets(0), tick: 1000 });
  assert.equal(calls.length, 1, 'first drop fires');
  sys.update({ foodPellets: pellets(0), tick: 1030 }); // 30 < 60 cooldown
  assert.equal(calls.length, 1, 'within cooldown → suppressed (prevents hunger flooding)');
  sys.update({ foodPellets: pellets(0), tick: 1060 }); // 60 >= 60 cooldown
  assert.equal(calls.length, 2, 'cooldown elapsed → drops again');
});

test('cooldown is skipped when no tick is supplied (tick-less callers/tests)', () => {
  const { sys, calls } = makeSystem({ ants: 100, foodStored: 0 });
  sys.update({ foodPellets: pellets(0) });
  sys.update({ foodPellets: pellets(0) });
  assert.equal(calls.length, 2, 'no tick → not throttled');
});

test('drop distance band is configurable (the E4 logistics lever)', () => {
  // Pull drops close to the nest: 20–30 tiles.
  const close = makeSystem({ foodDropDistanceMin: 20, foodDropDistanceRange: 10 });
  close.sys.update({ foodPellets: pellets(0) });
  const dc = Math.hypot(close.calls[0].x - 128, close.calls[0].y - 128);
  assert.ok(dc >= 18 && dc <= 32, `close band → ~20–30 tiles, got ${dc.toFixed(1)}`);

  // Per-tick config overrides the constructor band.
  const far = makeSystem({ foodDropDistanceMin: 20, foodDropDistanceRange: 10 });
  far.sys.update({ foodPellets: pellets(0), config: { foodDropDistanceMin: 100, foodDropDistanceRange: 20 } });
  const df = Math.hypot(far.calls[0].x - 128, far.calls[0].y - 128);
  assert.ok(df >= 95, `config far band → >=100 tiles, got ${df.toFixed(1)}`);
});

test('config overrides the hunger params per tick', () => {
  // Constructor floor 0 (never hungry); config lifts perAnt so the colony is hungry.
  const { sys, calls } = makeSystem({ ants: 100, foodStored: 500, foodReservePerAnt: 0, foodMinReserve: 0 });
  sys.update({ foodPellets: pellets(400) });
  assert.equal(calls.length, 0, 'ctor floor 0 → not hungry, surface full → silent');
  sys.update({ foodPellets: pellets(400), config: { foodReservePerAnt: 12, foodMinReserve: 150 } });
  assert.equal(calls.length, 1, 'config floor 1200 > 500 → hungry → drop');
});


test('surface cap blocks hunger drops at and above capacity', () => {
  const { sys, calls } = makeSystem({ foodStored: 0 });
  sys.update({ foodPellets: pellets(500), tick: 0 });
  sys.update({ foodPellets: pellets(700), tick: 100 });
  assert.equal(calls.length, 0);
});

test('drops fit remaining capacity and resume after foraging without consuming cooldown', () => {
  const { sys, calls } = makeSystem({ foodStored: 0, maxSurfacePellets: 250 });
  sys.update({ foodPellets: pellets(250), tick: 100 });
  assert.equal(calls.length, 0);
  sys.update({ foodPellets: pellets(240), tick: 101 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].count, 10);
  sys.update({ foodPellets: pellets(230), tick: 102 });
  assert.equal(calls.length, 1, 'successful drops still honor cooldown');
  sys.update({ foodPellets: pellets(230), tick: 161 });
  assert.equal(calls[1].count, 20);
});

test('cap overrides the surface floor and ignores carried pellets', () => {
  const { sys, calls } = makeSystem({ minSurfacePellets: 200, maxSurfacePellets: 100 });
  sys.update({ foodPellets: pellets(100) });
  assert.equal(calls.length, 0, 'maximum wins over a larger minimum');
  sys.update({ foodPellets: pellets(90, 500) });
  assert.equal(calls[0].count, 10, 'carried pellets do not use free surface capacity');
});

test('per-tick surface cap overrides constructor and zero disables replenishment', () => {
  const { sys, calls } = makeSystem({ foodStored: 0, maxSurfacePellets: 250 });
  sys.update({ foodPellets: pellets(0), config: { maxSurfacePellets: 0 } });
  assert.equal(calls.length, 0);
  sys.update({ foodPellets: pellets(90), config: { maxSurfacePellets: 100 } });
  assert.equal(calls[0].count, 10);
});

test('surface cap defaults, parameter metadata and sanitization agree', () => {
  assert.equal(getDefaultConfig().maxSurfacePellets, 500);
  assert.equal(parameterDefinitions.maxSurfacePellets.group, 'Food Economy');
  for (const value of [undefined, NaN, Infinity, -1]) {
    assert.equal(sanitizeTickConfig({ maxSurfacePellets: value }).maxSurfacePellets, 500);
  }
  assert.equal(sanitizeTickConfig({ maxSurfacePellets: 0 }).maxSurfacePellets, 0);
  assert.equal(sanitizeTickConfig({ maxSurfacePellets: 42.9 }).maxSurfacePellets, 42);
});

test('the respawn cooldown clock survives save and load', () => {
  const sys = new FoodEconomySystem({ world: { nestX: 0, nestY: 0 }, colonies: [], rng: new SeededRng('cooldown-save'), spawnFoodCluster: () => {} });
  assert.deepEqual(sys.serialize(), { lastDropTick: null }, 'no drop yet saves as null (JSON-safe)');
  sys._lastDropTick = 1234;
  const saved = JSON.parse(JSON.stringify(sys.serialize()));
  const restored = new FoodEconomySystem({ world: { nestX: 0, nestY: 0 }, colonies: [], rng: new SeededRng('x'), spawnFoodCluster: () => {} });
  restored.loadFromSerialized(saved);
  assert.equal(restored._lastDropTick, 1234);
  restored.loadFromSerialized(undefined);
  assert.equal(restored._lastDropTick, -Infinity, 'older saves without the field keep the old default');
});
