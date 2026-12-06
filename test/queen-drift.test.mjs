import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { TERRAIN } from '../src/sim/world.js';
import { getDefaultConfig } from '../src/ui/params.js';

// v0.89.0: the queen ambles around her royal chamber instead of standing
// frozen on one tile.

function track(sim, ticks, config = getDefaultConfig()) {
  const queen = sim.colony.queen;
  const path = [{ x: queen.x, y: queen.y }];
  for (let i = 0; i < ticks; i += 1) {
    sim.update(config);
    if (!queen.alive) break;
    path.push({ x: queen.x, y: queen.y });
  }
  return path;
}

test('queen walks a few tiles around her chamber, one slow step at a time', () => {
  const sim = new SimulationCore('queen-drift');
  const config = getDefaultConfig();
  const anchor = sim.colony.findChamberTile(sim.colony.homeX - 3, sim.colony.homeY + 6);
  const path = track(sim, 1500, config);
  const tiles = new Set(path.map(p => `${p.x},${p.y}`));
  assert.ok(tiles.size >= 3, `queen visited only ${tiles.size} tiles`);

  let lastStep = -Infinity;
  for (let i = 1; i < path.length; i += 1) {
    const { x, y } = path[i];
    assert.equal(sim.world.terrain[sim.world.index(x, y)], TERRAIN.CHAMBER);
    assert.ok(Math.max(Math.abs(x - anchor.x), Math.abs(y - anchor.y)) <= config.queenDriftRadius + 1);
    const step = Math.max(Math.abs(x - path[i - 1].x), Math.abs(y - path[i - 1].y));
    assert.ok(step <= 1, 'queen moves one tile at a time');
    if (step === 1) {
      assert.ok(i - lastStep >= config.queenDriftStepTicks, 'queen steps no faster than queenDriftStepTicks');
      lastStep = i;
    }
  }
});

test('queen drift is seeded and survives save/load mid-walk', () => {
  const a = new SimulationCore('queen-drift-seed');
  const b = new SimulationCore('queen-drift-seed');
  track(a, 300);
  track(b, 300);
  assert.deepEqual({ x: a.colony.queen.x, y: a.colony.queen.y }, { x: b.colony.queen.x, y: b.colony.queen.y });

  // Save when she is mid-walk if possible, otherwise mid-rest.
  for (let i = 0; i < 400 && !a.colony._queenTargetTile; i += 1) {
    a.update(getDefaultConfig());
  }
  const saved = JSON.parse(JSON.stringify(a.serialize({})));
  const restored = new SimulationCore('other-seed');
  restored.loadFromSerialized(saved);
  assert.deepEqual(track(restored, 400), track(a, 400));
});

test('a zero drift radius keeps the queen still', () => {
  const sim = new SimulationCore('queen-drift');
  const config = { ...getDefaultConfig(), queenDriftRadius: 0 };
  const path = track(sim, 600, config);
  assert.equal(new Set(path.map(p => `${p.x},${p.y}`)).size, 1);
});
