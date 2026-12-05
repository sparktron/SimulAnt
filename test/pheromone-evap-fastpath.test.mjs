import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN } from '../src/sim/world.js';

// v0.83.6 — on a tick without diffusion (D === 0, every other tick at
// diffIntervalTicks 2) World.#updatePheromonesField takes an evaporation-only
// fast path that visits only the cells in the active list, and every tick
// writes the new active list into the stale list's array. Both must stay
// bit-identical to a naive full-grid sweep. This test stresses what the fast
// path has to get right:
//   - duplicate active entries (several deposits on one cell in one tick),
//   - cells that turn impassable while they hold scent (mask flips),
//   - values in the [1e-5, 1e-4) band below the diffusion threshold,
//   - an evaporation rate that empties a cell in one tick (keep clamps to 0),
//   - the rival-colony trail fields, which share the same updater,
//   - grid edges, walls and a diffusion cadence of 2 and 3.
// It also checks the active lists against the fields every tick: same set,
// no duplicates.

// Reference: the per-cell kernel over the whole grid (no active lists).
function fullSweep(src, mask, w, h, lambda, D, clampMax) {
  const dst = new Float32Array(src.length);
  const threshold = 1e-4;
  for (let idx = 0; idx < src.length; idx += 1) {
    if (!mask[idx]) continue;
    const x = idx % w;
    const y = (idx - x) / w;
    const center = src[idx];
    let v;
    if (center < threshold) {
      if (D === 0) continue;
      let sum = 0; let has = false;
      if (x > 0 && mask[idx - 1] && src[idx - 1] >= threshold) { sum += src[idx - 1]; has = true; }
      if (x < w - 1 && mask[idx + 1] && src[idx + 1] >= threshold) { sum += src[idx + 1]; has = true; }
      if (y > 0 && mask[idx - w] && src[idx - w] >= threshold) { sum += src[idx - w]; has = true; }
      if (y < h - 1 && mask[idx + w] && src[idx + w] >= threshold) { sum += src[idx + w]; has = true; }
      if (!has) continue;
      v = Math.max(0, Math.min(clampMax, D * sum));
    } else {
      let sum = 0; let passable = 0;
      if (x > 0 && mask[idx - 1]) { sum += src[idx - 1]; passable += 1; }
      if (x < w - 1 && mask[idx + 1]) { sum += src[idx + 1]; passable += 1; }
      if (y > 0 && mask[idx - w]) { sum += src[idx - w]; passable += 1; }
      if (y < h - 1 && mask[idx + w]) { sum += src[idx + w]; passable += 1; }
      const localDecay = Math.max(0, 1 - lambda - D * passable);
      v = Math.max(0, Math.min(clampMax, localDecay * center + D * sum));
    }
    dst[idx] = v < 1e-5 ? 0 : v;
  }
  return dst;
}

function assertListMatchesField(size, list, field, label) {
  const seen = new Uint8Array(size);
  for (const idx of list) {
    assert.equal(seen[idx], 0, `${label}: duplicate active entry ${idx}`);
    seen[idx] = 1;
    assert.notEqual(field[idx], 0, `${label}: active entry ${idx} is zero in the field`);
  }
  for (let i = 0; i < size; i += 1) {
    if (field[i] !== 0) assert.equal(seen[i], 1, `${label}: non-zero cell ${i} missing from active list`);
  }
}

function runScenario({ cadence, evapFood, ticks, seed, wallDensity = 0, churn = 0 }) {
  const W = 32; const H = 28;
  const world = new World(W, H);
  world.terrain.fill(TERRAIN.GROUND);
  for (const [x, y] of [[12, 12], [12, 13], [12, 14], [20, 5], [0, 7], [31, 20], [16, 0], [16, 27]]) {
    world.terrain[world.index(x, y)] = TERRAIN.WALL;
  }
  world.markTerrainDirty();

  let s = seed >>> 0;
  const rand = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 0x1000000; };
  if (wallDensity > 0) {
    for (let i = 0; i < world.size; i += 1) if (rand() < wallDensity) world.setTerrain(i, TERRAIN.WALL);
  }

  const config = {
    tickSeconds: 1 / 30,
    evapFood, evapHome: 0.015, evapDanger: 0.6,
    diffFood: 0.02, diffHome: 0.18, diffDanger: 0.12,
    diffIntervalTicks: cadence, pheromoneMaxClamp: 150,
  };
  const dt = config.tickSeconds;
  const clampMax = config.pheromoneMaxClamp;

  // Reference fields, one per world field the updater runs.
  const ref = {
    food: new Float32Array(world.size), home: new Float32Array(world.size),
    danger: new Float32Array(world.size),
    rivalFood: new Float32Array(world.size), rivalHome: new Float32Array(world.size),
  };
  const mask = new Uint8Array(world.size);
  const refreshMask = () => {
    for (let i = 0; i < world.size; i += 1) {
      const t = world.terrain[i];
      mask[i] = (t !== TERRAIN.WALL && t !== TERRAIN.WATER && t !== TERRAIN.SOIL) ? 1 : 0;
    }
  };
  refreshMask();

  const deposit = (channel, idx, amt) => {
    if (channel === 'food') world.depositToFood(idx, amt, clampMax);
    else if (channel === 'home') world.depositToHome(idx, amt, clampMax);
    else if (channel === 'danger') world.depositDanger(idx, amt, clampMax);
    else if (channel === 'rivalFood') world.depositToFood(idx, amt, clampMax, 'red');
    else world.depositToHome(idx, amt, clampMax, 'red');
    ref[channel][idx] = Math.min(clampMax, ref[channel][idx] + amt);
  };
  const channels = ['food', 'home', 'danger', 'rivalFood', 'rivalHome'];
  let diffusedTicks = 0;
  let evapOnlyTicks = 0;

  for (let tick = 1; tick <= ticks; tick += 1) {
    // Several deposits, often on the same cell (duplicates in the active list),
    // some tiny enough to sit below the 1e-4 diffusion threshold.
    const n = 6 + Math.floor(rand() * 10);
    for (let k = 0; k < n; k += 1) {
      const idx = Math.floor(rand() * world.size);
      const channel = channels[Math.floor(rand() * channels.length)];
      const amt = rand() < 0.25 ? 1e-5 + rand() * 9e-5 : rand() * 6;
      const repeats = rand() < 0.3 ? 3 : 1;
      for (let r = 0; r < repeats; r += 1) deposit(channel, idx, amt);
    }

    // Now and then turn a scented cell into a wall, or open one back up, so
    // the mask flips under cells that are in the active list.
    if (tick % 7 === 0) {
      const idx = world._activeHome[Math.floor(rand() * world._activeHome.length)] ?? 0;
      world.setTerrain(idx, TERRAIN.WALL);
      refreshMask();
    } else if (tick % 11 === 0) {
      const idx = Math.floor(rand() * world.size);
      world.setTerrain(idx, TERRAIN.GROUND);
      refreshMask();
    }
    // Terrain churn: flip cells next to scent between passable and blocked
    // kinds, so neighbour passability changes under live diffusion.
    const kinds = [TERRAIN.WALL, TERRAIN.GROUND, TERRAIN.SOIL, TERRAIN.TUNNEL, TERRAIN.WATER];
    for (let c = 0; c < churn; c += 1) {
      const list = world._activeFood.length ? world._activeFood : world._activeHome;
      const base = list.length ? list[Math.floor(rand() * list.length)] : Math.floor(rand() * world.size);
      const near = base + [0, -1, 1, -W, W][Math.floor(rand() * 5)];
      if (near >= 0 && near < world.size) world.setTerrain(near, kinds[Math.floor(rand() * kinds.length)]);
    }
    if (churn) refreshMask();

    world.updatePheromones(config, tick);

    const diffuse = tick % cadence === 0;
    if (diffuse) diffusedTicks += 1; else evapOnlyTicks += 1;
    const step = (key, evap, diff) => {
      ref[key] = fullSweep(ref[key], mask, W, H, evap * dt, (diffuse ? diff : 0) / 4, clampMax);
    };
    step('food', config.evapFood, config.diffFood);
    step('home', config.evapHome, config.diffHome);
    step('danger', config.evapDanger, config.diffDanger);
    step('rivalFood', config.evapFood, config.diffFood);
    step('rivalHome', config.evapHome, config.diffHome);

    const rival = world._rivalTrails;
    const live = {
      food: [world.toFood, world._activeFood],
      home: [world.toHome, world._activeHome],
      danger: [world.danger, world._activeDanger],
      rivalFood: [rival.food.values, rival.food.active],
      rivalHome: [rival.home.values, rival.home.active],
    };
    for (const key of channels) {
      const [field, list] = live[key];
      for (let i = 0; i < world.size; i += 1) {
        if (field[i] !== ref[key][i]) {
          assert.fail(`${key} tick ${tick} (${diffuse ? 'diffusion' : 'evaporation-only'}): cell ${i} = ${field[i]}, full sweep = ${ref[key][i]}`);
        }
      }
      assertListMatchesField(world.size, list, field, `${key} tick ${tick}`);
    }
  }
  return { diffusedTicks, evapOnlyTicks };
}

test('evaporation-only ticks match the full sweep at cadence 2 (default rates)', () => {
  const { diffusedTicks, evapOnlyTicks } = runScenario({ cadence: 2, evapFood: 0.25, ticks: 240, seed: 0xc0ffee });
  assert.ok(diffusedTicks > 100 && evapOnlyTicks > 100, 'both kinds of tick were exercised');
});

test('evaporation-only ticks match the full sweep at cadence 3 with fast food decay', () => {
  // evapFood 9 → lambda 0.3 per tick: food cells drop through the 1e-4 and
  // 1e-5 cut-offs within a few dozen ticks.
  runScenario({ cadence: 3, evapFood: 9, ticks: 240, seed: 0x5eed01 });
});

test('a rate that empties a cell in one tick clears it on evaporation-only ticks', () => {
  // evapFood 45 → lambda 1.5: keep = max(0, 1 - lambda) = 0, so every food
  // cell must vanish (and leave the active list) on the next update.
  runScenario({ cadence: 2, evapFood: 45, ticks: 80, seed: 0xabcdef });
});

test('diffusing ticks match the full sweep on a walled map with terrain changing every tick', () => {
  // Cadence 1: every tick diffuses. A quarter of the cells start as walls and
  // several cells beside scent change kind each tick, so the per-cell
  // neighbour-passability bits (v0.83.7) are refreshed from the terrain log
  // under live scent.
  runScenario({ cadence: 1, evapFood: 0.25, ticks: 200, seed: 0x7a11ed, wallDensity: 0.25, churn: 4 });
});
