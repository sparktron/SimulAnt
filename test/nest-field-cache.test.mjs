import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN, TERRAIN_LOG_SIZE } from '../src/sim/world.js';
import { SeededRng } from '../src/sim/rng.js';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { NestExitField } from '../src/sim/behavior/NestExitField.js';
import { NEST_DESTINATION_FIELD_CACHE_SIZE } from '../src/sim/colony.js';

// 48x48 world: surface above nestY (24), soil below, one shaft from the
// mouth at (24,24) down to a small chamber.
function soilWorld() {
  const world = new World(48, 48);
  for (let y = 0; y < world.height; y += 1) {
    for (let x = 0; x < world.width; x += 1) {
      world.terrain[world.index(x, y)] = y > world.nestY ? TERRAIN.SOIL : TERRAIN.GROUND;
    }
  }
  for (let y = 24; y <= 32; y += 1) world.terrain[world.index(24, y)] = TERRAIN.TUNNEL;
  for (let y = 32; y <= 35; y += 1) {
    for (let x = 21; x <= 27; x += 1) world.terrain[world.index(x, y)] = TERRAIN.CHAMBER;
  }
  world.markTerrainDirty();
  return world;
}

function assertMatchesRebuild(world, field, sources, label) {
  const fresh = new NestExitField(world);
  fresh.ensureCurrent(sources);
  for (let i = 0; i < world.size; i += 1) {
    if (fresh.distance[i] !== field.distance[i]) {
      assert.fail(`${label}: tile (${i % world.width},${Math.floor(i / world.width)}) `
        + `is ${field.distance[i]}, a rebuild gives ${fresh.distance[i]}`);
    }
  }
}

test('world logs the tile of each terrain write and forgets bulk or old writes', () => {
  const world = soilWorld();
  const start = world.terrainVersion;
  world.setTerrain(world.index(5, 30), TERRAIN.TUNNEL);
  world.setTerrain(world.index(6, 30), TERRAIN.TUNNEL);
  assert.equal(world.terrainChangeAt(start + 1), world.index(5, 30));
  assert.equal(world.terrainChangeAt(start + 2), world.index(6, 30));
  assert.equal(world.terrainChangeAt(start), -1, 'the bulk write in soilWorld');
  assert.equal(world.terrainChangeAt(start + 3), -1, 'not written yet');
  for (let i = 0; i < TERRAIN_LOG_SIZE; i += 1) world.setTerrain(world.index(7, 30), TERRAIN.TUNNEL);
  assert.equal(world.terrainChangeAt(start + 1), -1, 'dropped out of the log');
});

test('a destination field caught up on dug tiles equals a rebuild', () => {
  const world = soilWorld();
  const rng = new SeededRng('field-catch-up');
  const target = [{ x: 24, y: 34 }];
  const field = new NestExitField(world);
  field.ensureCurrent(target);
  const open = [];
  for (let y = 25; y < world.height; y += 1) {
    for (let x = 0; x < world.width; x += 1) {
      if (world.terrain[world.index(x, y)] !== TERRAIN.SOIL) open.push(world.index(x, y));
    }
  }
  // Dig random soil tiles next to the nest, a few per step, sometimes closing
  // one again or adding a wall. Check against a rebuild after every step.
  for (let step = 0; step < 300; step += 1) {
    const writes = 1 + rng.int(4);
    for (let w = 0; w < writes; w += 1) {
      const roll = rng.next();
      if (roll < 0.08 && open.length > 0) {
        world.setTerrain(open[rng.int(open.length)], TERRAIN.SOIL);
      } else if (roll < 0.12) {
        world.setTerrain(world.index(rng.int(world.width), 25 + rng.int(22)), TERRAIN.WALL);
      } else {
        const from = open[rng.int(open.length)];
        const x = (from % world.width) + rng.int(3) - 1;
        const y = Math.floor(from / world.width) + rng.int(3) - 1;
        if (y <= world.nestY || !world.inBounds(x, y)) continue;
        world.setTerrain(world.index(x, y), rng.chance(0.3) ? TERRAIN.CHAMBER : TERRAIN.TUNNEL);
        open.push(world.index(x, y));
      }
    }
    field.ensureCurrent(target);
    assertMatchesRebuild(world, field, target, `step ${step}`);
  }
});

test('a pocket joined to the nest by one dug tile gets its true distances', () => {
  const world = soilWorld();
  // A long loop from the chamber that ends one soil tile from the target's
  // side, so the tile that opens last is reached first through the long way.
  for (let x = 28; x <= 40; x += 1) world.setTerrain(world.index(x, 33), TERRAIN.TUNNEL);
  for (let y = 33; y <= 40; y += 1) world.setTerrain(world.index(40, y), TERRAIN.TUNNEL);
  for (let x = 20; x <= 40; x += 1) world.setTerrain(world.index(x, 40), TERRAIN.TUNNEL);
  const target = [{ x: 22, y: 34 }];
  const field = new NestExitField(world);
  field.ensureCurrent(target);
  world.setTerrain(world.index(20, 39), TERRAIN.TUNNEL);
  world.setTerrain(world.index(20, 38), TERRAIN.TUNNEL);
  world.setTerrain(world.index(20, 37), TERRAIN.TUNNEL);
  world.setTerrain(world.index(20, 36), TERRAIN.TUNNEL);
  field.ensureCurrent(target);
  assertMatchesRebuild(world, field, target, 'shortcut');
  assert.equal(field.distanceAt(20, 40), 6, 'the shortcut, not the loop');
});

test('the destination-field cache keeps recently used targets and reuses evicted fields', () => {
  const sim = new SimulationCore('field-cache');
  const { colony, world } = sim;
  const tiles = [];
  for (let i = (world.nestY + 1) * world.width; i < world.size; i += 1) {
    if (world.isUndergroundTile(i % world.width, Math.floor(i / world.width))) tiles.push(i);
  }
  assert.ok(tiles.length > NEST_DESTINATION_FIELD_CACHE_SIZE + 1, 'enough nest tiles to overflow the cache');
  const at = i => [i % world.width, Math.floor(i / world.width)];
  const first = colony.getNestDestinationField(...at(tiles[0]));
  for (let n = 1; n < NEST_DESTINATION_FIELD_CACHE_SIZE; n += 1) {
    colony.getNestDestinationField(...at(tiles[n]));
    // A hit on the first target keeps it from being the oldest entry.
    assert.equal(colony.getNestDestinationField(...at(tiles[0])), first);
  }
  const fields = colony._nestDestinationFields;
  assert.equal(fields.size, NEST_DESTINATION_FIELD_CACHE_SIZE);
  const evicted = fields.get(tiles[1]);
  const reused = colony.getNestDestinationField(...at(tiles[NEST_DESTINATION_FIELD_CACHE_SIZE]));
  assert.equal(fields.size, NEST_DESTINATION_FIELD_CACHE_SIZE);
  assert.equal(fields.has(tiles[1]), false, 'the least recently used target is evicted');
  assert.equal(fields.get(tiles[0]), first, 'the recently used target stays');
  assert.equal(reused, evicted, "the evicted field's arrays are reused");
  assertMatchesRebuild(world, reused, [{ x: at(tiles[NEST_DESTINATION_FIELD_CACHE_SIZE])[0],
    y: at(tiles[NEST_DESTINATION_FIELD_CACHE_SIZE])[1] }], 'reused field');
});
