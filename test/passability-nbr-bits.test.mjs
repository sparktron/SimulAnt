import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN, TERRAIN_LOG_SIZE } from '../src/sim/world.js';

// v0.83.7 — World keeps a per-cell byte of which 4-neighbours are inside the
// grid and passable (_nbrPassBits), next to the passability mask. Both are
// refreshed from the terrain log when every write since the last build is a
// single-tile setTerrain; a bulk write (markTerrainDirty) or more writes than
// the log holds forces a full rebuild. Either way they must equal a fresh
// computation from the terrain.

function reference(world) {
  const w = world.width; const h = world.height;
  const mask = new Uint8Array(world.size);
  for (let i = 0; i < world.size; i += 1) {
    const t = world.terrain[i];
    mask[i] = (t !== TERRAIN.WALL && t !== TERRAIN.WATER && t !== TERRAIN.SOIL) ? 1 : 0;
  }
  const bits = new Uint8Array(world.size);
  for (let i = 0; i < world.size; i += 1) {
    const x = i % w; const y = (i - x) / w;
    let b = 0;
    if (x > 0 && mask[i - 1]) b |= 1;
    if (x < w - 1 && mask[i + 1]) b |= 2;
    if (y > 0 && mask[i - w]) b |= 4;
    if (y < h - 1 && mask[i + w]) b |= 8;
    bits[i] = b;
  }
  return { mask, bits };
}

function assertCurrent(world, label) {
  world.getPheromoneStats(); // builds the mask (and the neighbour bits) if dirty
  const ref = reference(world);
  for (let i = 0; i < world.size; i += 1) {
    if (world._passabilityMask[i] !== ref.mask[i]) assert.fail(`${label}: mask[${i}] = ${world._passabilityMask[i]}, expected ${ref.mask[i]}`);
    if (world._nbrPassBits[i] !== ref.bits[i]) assert.fail(`${label}: nbrBits[${i}] = ${world._nbrPassBits[i]}, expected ${ref.bits[i]}`);
  }
}

test('neighbour bits and mask track single-tile writes, bulk writes and log overruns', () => {
  const W = 20; const H = 17;
  const world = new World(W, H);
  assertCurrent(world, 'fresh world');

  let s = 0x2468ace;
  const rand = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 0x1000000; };
  const kinds = [TERRAIN.WALL, TERRAIN.GROUND, TERRAIN.SOIL, TERRAIN.TUNNEL, TERRAIN.WATER, TERRAIN.CHAMBER];
  // Edge and corner cells get extra weight so the in-grid bits are exercised.
  const pick = () => {
    const r = rand();
    if (r < 0.15) return Math.floor(rand() * W);                       // top row
    if (r < 0.3) return (H - 1) * W + Math.floor(rand() * W);          // bottom row
    if (r < 0.4) return Math.floor(rand() * H) * W;                     // left column
    if (r < 0.5) return Math.floor(rand() * H) * W + W - 1;             // right column
    return Math.floor(rand() * world.size);
  };

  for (let round = 0; round < 120; round += 1) {
    const r = rand();
    let label;
    if (r < 0.1) {
      // Bulk write: direct terrain writes, then markTerrainDirty.
      for (let k = 0; k < 30; k += 1) world.terrain[pick()] = kinds[Math.floor(rand() * kinds.length)];
      world.markTerrainDirty();
      label = 'bulk';
    } else if (r < 0.2) {
      // More single-tile writes than the log holds: must fall back to a rebuild.
      for (let k = 0; k < TERRAIN_LOG_SIZE + 5; k += 1) world.setTerrain(pick(), kinds[Math.floor(rand() * kinds.length)]);
      label = 'overrun';
    } else if (r < 0.3) {
      // Bulk write in the middle of single-tile writes.
      world.setTerrain(pick(), TERRAIN.WALL);
      world.terrain[pick()] = TERRAIN.SOIL;
      world.markTerrainDirty();
      world.setTerrain(pick(), TERRAIN.GROUND);
      label = 'mixed';
    } else {
      // A few single-tile writes, sometimes the same tile twice.
      const n = 1 + Math.floor(rand() * 12);
      for (let k = 0; k < n; k += 1) {
        const idx = pick();
        world.setTerrain(idx, kinds[Math.floor(rand() * kinds.length)]);
        if (rand() < 0.2) world.setTerrain(idx, kinds[Math.floor(rand() * kinds.length)]);
      }
      label = `incremental x${n}`;
    }
    assertCurrent(world, `round ${round} (${label})`);
  }
});

test('batches of writes on both sides of the log size update correctly', () => {
  const world = new World(16, 16);
  assertCurrent(world, 'fresh');
  for (let k = 0; k < TERRAIN_LOG_SIZE - 1; k += 1) world.setTerrain((k * 37) % world.size, k % 3 === 0 ? TERRAIN.WALL : TERRAIN.GROUND);
  assertCurrent(world, `${TERRAIN_LOG_SIZE - 1} writes`);
  for (let k = 0; k < TERRAIN_LOG_SIZE; k += 1) world.setTerrain((k * 53) % world.size, k % 2 ? TERRAIN.SOIL : TERRAIN.TUNNEL);
  assertCurrent(world, `${TERRAIN_LOG_SIZE} writes`);
});
