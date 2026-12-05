import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN } from '../src/sim/world.js';
import { Colony } from '../src/sim/colony.js';
import { SeededRng } from '../src/sim/rng.js';
import { DIRS } from '../src/sim/ant/constants.js';
import { getCrowdingPenalty, windowCrowdingPenalty } from '../src/sim/ant/steering.js';

// v0.83.5: moveByPheromone reads each candidate's crowding penalty from one
// 7x7 window of ant counts around the stepping ant instead of a fresh 5x5
// countAntsAt sweep per candidate. The penalty must be exactly the value
// getCrowdingPenalty gives — on the map edge, next to an entrance, and on
// stacked tiles — or steering stops being bit-identical.

test('the windowed crowding penalty equals getCrowdingPenalty for every candidate', () => {
  const world = new World(64, 64);
  world.terrain.fill(TERRAIN.GROUND);
  world.markTerrainDirty();
  const colony = new Colony(world, new SeededRng('crowd-window-colony'), 0);
  const rng = new SeededRng('crowd-window');
  const ri = (lo, hi) => lo + rng.int(hi - lo); // integer in [lo, hi)
  // Two entrances, so the nearest-entrance exemption has to pick between them.
  colony.nestEntrances = [{ x: 20, y: 20 }, { x: 45, y: 40 }];

  let checked = 0;
  let nonZero = 0;
  let exempt = 0;
  for (let round = 0; round < 40; round += 1) {
    colony._antGrid.fill(0);
    const ants = ri(0, 400);
    for (let i = 0; i < ants; i += 1) {
      // Cluster half the ants round the entrance and the map corner so the
      // exemption and the edge clamp are both exercised.
      const zone = ri(0, 3);
      const entrance = colony.nestEntrances[ri(0, 2)];
      const cx = zone === 0 ? entrance.x : zone === 1 ? 1 : ri(0, 64);
      const cy = zone === 0 ? entrance.y : zone === 1 ? 1 : ri(0, 64);
      const x = Math.max(0, Math.min(63, cx + ri(-4, 5)));
      const y = Math.max(0, Math.min(63, cy + ri(-4, 5)));
      colony._antGrid[world.index(x, y)] += 1;
    }
    for (let probe = 0; probe < 60; probe += 1) {
      const zone = probe % 3;
      const entrance = colony.nestEntrances[probe % 2];
      const x = zone === 0 ? entrance.x + ri(-6, 7) : zone === 1 ? ri(0, 4) : ri(0, 64);
      const y = zone === 0 ? entrance.y + ri(-6, 7) : zone === 1 ? ri(0, 4) : ri(0, 64);
      for (let d = 0; d < DIRS.length; d += 1) {
        const nx = x + DIRS[d][0];
        const ny = y + DIRS[d][1];
        const expected = getCrowdingPenalty(null, nx, ny, colony);
        assert.equal(windowCrowdingPenalty(colony, x, y, d), expected, `ant (${x},${y}) dir ${d}`);
        checked += 1;
        if (expected > 0) nonZero += 1;
        const near = colony.nearestEntrance(nx, ny);
        if (Math.hypot(nx - near.x, ny - near.y) < 4) exempt += 1;
      }
    }
  }
  assert.ok(checked === 40 * 60 * 8);
  assert.ok(nonZero > 1000, `crowded candidates were tested (${nonZero})`);
  assert.ok(exempt > 100, `entrance-exempt candidates were tested (${exempt})`);
});

test('the windowed crowding penalty is not carried over from the previous ant', () => {
  const world = new World(64, 64);
  world.terrain.fill(TERRAIN.GROUND);
  world.markTerrainDirty();
  const colony = new Colony(world, new SeededRng('crowd-window-stale'), 0);
  colony.nestEntrances = [{ x: 20, y: 20 }];
  // A crowd far from the entrance and a crowd just outside its exempt radius.
  for (const [cx, cy] of [[50, 50], [24, 20]]) {
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) colony._antGrid[world.index(cx + dx, cy + dy)] += 2;
    }
  }
  // Alternate: a far ant (no candidate exempt, crowded window), then an ant 4
  // tiles from the entrance stepping west into the exempt radius, then east
  // out of it. Each call must use its own ant's window and entrance check.
  const WEST = 4; const EAST = 0;
  for (let i = 0; i < 20; i += 1) {
    for (const [x, y, d] of [[50, 50, i % 8], [24, 20, WEST], [50, 50, (i + 3) % 8], [24, 20, EAST]]) {
      const expected = getCrowdingPenalty(null, x + DIRS[d][0], y + DIRS[d][1], colony);
      assert.equal(windowCrowdingPenalty(colony, x, y, d), expected, `call ${i} ant (${x},${y}) dir ${d}`);
    }
  }
  assert.equal(getCrowdingPenalty(null, 23, 20, colony), 0, 'west of (24,20) is exempt');
  assert.ok(getCrowdingPenalty(null, 25, 20, colony) > 0, 'east of (24,20) is crowded');
});
