import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN } from '../src/sim/world.js';

// v0.83.11 — on a tick without diffusion (D === 0) each pheromone channel
// evaporates in place: the live buffer is updated where it is, the list is
// compacted in place (stamps dedupe repeated deposits), and the scratch buffer
// and its list are not touched. Diffusing ticks still write the scratch buffer
// and swap it in. The values must be exactly those of the per-cell kernel.
// This test checks what the v0.83.6 fast-path test does not:
//   - which buffer is live after each kind of tick (no swap on D === 0),
//   - the recruit and explored channels,
//   - zero writes between ticks (the Erase tool writes 0 into live trails),
//   - a cell deposited several times in one tick evaporates once,
//   - the stamp epoch wrapping past 2^32 - 1.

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

const W = 24; const H = 20;
const config = {
  tickSeconds: 1 / 30,
  evapFood: 0.05, evapHome: 0.015, evapDanger: 0.6, evapRecruit: 0.3, evapExplored: 0.1,
  diffFood: 0.02, diffHome: 0.18, diffDanger: 0.12, diffRecruit: 0.08, diffExplored: 0.04,
  diffIntervalTicks: 2, pheromoneMaxClamp: 150,
};

// name -> how to read the live field and list, deposit, and the config keys.
const CHANNELS = {
  food: { live: w => w.toFood, list: w => w._activeFood, dep: (w, i, a, c) => w.depositToFood(i, a, c), evap: 'evapFood', diff: 'diffFood' },
  home: { live: w => w.toHome, list: w => w._activeHome, dep: (w, i, a, c) => w.depositToHome(i, a, c), evap: 'evapHome', diff: 'diffHome' },
  danger: { live: w => w.danger, list: w => w._activeDanger, dep: (w, i, a, c) => w.depositDanger(i, a, c), evap: 'evapDanger', diff: 'diffDanger' },
  recruit: { live: w => w.recruit, list: w => w._activeRecruit, dep: (w, i, a, c) => w.depositRecruit(i, a, c), evap: 'evapRecruit', diff: 'diffRecruit' },
  explored: { live: w => w.explored, list: w => w._activeExplored, dep: (w, i, a, c) => w.depositExplored(i, a, c), evap: 'evapExplored', diff: 'diffExplored' },
  rivalFood: { live: w => w.getTrail('food', 'red'), list: w => w._rivalTrails.food.active, dep: (w, i, a, c) => w.depositToFood(i, a, c, 'red'), evap: 'evapFood', diff: 'diffFood' },
  rivalHome: { live: w => w.getTrail('home', 'red'), list: w => w._rivalTrails.home.active, dep: (w, i, a, c) => w.depositToHome(i, a, c, 'red'), evap: 'evapHome', diff: 'diffHome' },
};
const NAMES = Object.keys(CHANNELS);

function makeWorld() {
  const world = new World(W, H);
  world.terrain.fill(TERRAIN.GROUND);
  for (const [x, y] of [[5, 5], [5, 6], [5, 7], [0, 3], [23, 10], [12, 0], [12, 19]]) {
    world.terrain[world.index(x, y)] = TERRAIN.WALL;
  }
  world.markTerrainDirty();
  return world;
}

function maskOf(world) {
  const mask = new Uint8Array(world.size);
  for (let i = 0; i < world.size; i += 1) {
    const t = world.terrain[i];
    mask[i] = (t !== TERRAIN.WALL && t !== TERRAIN.WATER && t !== TERRAIN.SOIL) ? 1 : 0;
  }
  return mask;
}

function runAgainstReference({ seed, ticks, epochStart = null }) {
  const world = makeWorld();
  if (epochStart !== null) world._evapEpoch = epochStart;
  const clampMax = config.pheromoneMaxClamp;
  const ref = Object.fromEntries(NAMES.map(n => [n, new Float32Array(world.size)]));
  let s = seed >>> 0;
  const rand = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 0x1000000; };
  let mask = maskOf(world);

  for (let tick = 1; tick <= ticks; tick += 1) {
    const n = 4 + Math.floor(rand() * 8);
    for (let k = 0; k < n; k += 1) {
      const idx = Math.floor(rand() * world.size);
      const name = NAMES[Math.floor(rand() * NAMES.length)];
      const amt = rand() < 0.25 ? 1e-5 + rand() * 9e-5 : rand() * 5;
      const repeats = rand() < 0.4 ? 3 : 1;
      for (let r = 0; r < repeats; r += 1) {
        CHANNELS[name].dep(world, idx, amt, clampMax);
        ref[name][idx] = Math.min(clampMax, ref[name][idx] + amt);
      }
    }
    // Erase-tool style writes: zero a listed cell in the live buffer directly.
    if (tick % 3 === 0) {
      for (const name of ['food', 'home', 'rivalFood']) {
        const list = CHANNELS[name].list(world);
        if (list.length === 0) continue;
        const idx = list[Math.floor(rand() * list.length)];
        CHANNELS[name].live(world)[idx] = 0;
        ref[name][idx] = 0;
      }
    }
    if (tick % 9 === 0) {
      const list = world._activeHome;
      if (list.length > 0) world.setTerrain(list[Math.floor(rand() * list.length)], TERRAIN.WALL);
      mask = maskOf(world);
    }

    const diffusing = tick % config.diffIntervalTicks === 0;
    const before = Object.fromEntries(NAMES.map(name => [name, CHANNELS[name].live(world)]));
    world.updatePheromones(config, tick);

    for (const name of NAMES) {
      const ch = CHANNELS[name];
      const D = diffusing ? Math.max(0, config[ch.diff]) / 4 : 0;
      const lambda = Math.max(0, config[ch.evap]) * config.tickSeconds;
      ref[name] = fullSweep(ref[name], mask, W, H, lambda, D, clampMax);
      const live = ch.live(world);
      if (diffusing) assert.notEqual(live, before[name], `${name} tick ${tick}: diffusing tick must swap buffers`);
      else assert.equal(live, before[name], `${name} tick ${tick}: evaporation-only tick must stay in place`);
      for (let i = 0; i < world.size; i += 1) {
        if (live[i] !== ref[name][i]) {
          assert.fail(`${name} tick ${tick} cell ${i}: world ${live[i]} vs reference ${ref[name][i]}`);
        }
      }
      assertListMatchesField(world.size, ch.list(world), live, `${name} tick ${tick}`);
    }
  }
  return world;
}

test('in-place evaporation matches the full-grid kernel on every channel, with erase writes', () => {
  for (const seed of [1, 7, 42]) runAgainstReference({ seed, ticks: 120 });
});

test('in-place evaporation survives the stamp epoch wrapping past 2^32 - 1', () => {
  const world = runAgainstReference({ seed: 3, ticks: 40, epochStart: 0xFFFFFFFF - 6 });
  // 7 channels x 20 evaporation-only ticks = 140 epochs, the 7th wraps to 1.
  assert.equal(world._evapEpoch, 140 - 6);
});

test('a cell deposited several times evaporates once on an evaporation-only tick', () => {
  const world = makeWorld();
  const idx = world.index(10, 10);
  world.depositToFood(idx, 2, 150);
  world.depositToFood(idx, 2, 150);
  world.depositToFood(idx, 2, 150);
  assert.equal(world._activeFood.length, 3);
  world.updatePheromones(config, 1); // odd tick: no diffusion at cadence 2
  const keep = Math.fround(Math.max(0, 1 - config.evapFood * config.tickSeconds) * 6);
  assert.equal(world.toFood[idx], keep);
  assert.deepEqual(world._activeFood, [idx]);
});

test('an evaporation-only tick leaves the scratch buffer and its list alone', () => {
  const world = makeWorld();
  for (let k = 0; k < 30; k += 1) world.depositToHome(world.index(3 + (k % 15), 4 + (k % 9)), 3, 150);
  world.updatePheromones(config, 2); // diffusing: swaps, old live becomes scratch
  const scratch = world._toHomeNext;
  const scratchCopy = scratch.slice();
  const scratchList = world._activeHomeScratch;
  const scratchListCopy = scratchList.slice();
  world.updatePheromones(config, 3); // evaporation only
  assert.equal(world._toHomeNext, scratch);
  assert.deepEqual(scratch, scratchCopy);
  assert.equal(world._activeHomeScratch, scratchList);
  assert.deepEqual(scratchList, scratchListCopy);
  world.updatePheromones(config, 4); // diffusing again: scratch is cleared and written
  assert.equal(world.toHome, scratch);
  assertListMatchesField(world.size, world._activeHome, world.toHome, 'home after swap');
  assertListMatchesField(world.size, world._activeHomeScratch, world._toHomeNext, 'home scratch after swap');
});

test('evaporation-only ticks clamp a cell an unclamped deposit pushed past the max', () => {
  const world = makeWorld();
  const idx = world.index(8, 8);
  world.depositToFood(idx, 400); // clampMax defaults to Infinity (dig boosts)
  assert.equal(world.toFood[idx], 400);
  world.updatePheromones(config, 1);
  assert.equal(world.toFood[idx], config.pheromoneMaxClamp);
});

test('evaporation-only ticks drop a result below 1e-5 to zero and off the list', () => {
  const world = makeWorld();
  const idx = world.index(8, 8);
  world.depositDanger(idx, 1.5e-4, 150);
  // keep = 1 - 28.5 / 30 = 0.05, so 1.5e-4 -> 7.5e-6, under the 1e-5 floor.
  world.updatePheromones({ ...config, evapDanger: 28.5 }, 1);
  assert.equal(world.danger[idx], 0);
  assert.deepEqual(world._activeDanger, []);
});

test('the epoch wrap clears old stamps so no cell is skipped', () => {
  const world = makeWorld();
  const idx = world.index(8, 8);
  world.depositToFood(idx, 2, 150);
  world._evapStamp[idx] = 1;          // left over from long ago
  world._evapEpoch = 0xFFFFFFFF;      // food is stepped first and gets epoch 1
  world.updatePheromones(config, 1);
  const keep = Math.fround(Math.max(0, 1 - config.evapFood * config.tickSeconds) * 2);
  assert.equal(world.toFood[idx], keep);
  assert.deepEqual(world._activeFood, [idx]);
});
