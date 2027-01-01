import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { localCrowd } from '../src/sim/ant/steering.js';

test('localCrowd counts the 3×3 exactly, at the world edge too', () => {
  const { colony, world } = new SimulationCore('local-crowd');
  for (let i = 0; i < world.size; i += 1) colony._antGrid[i] = (i * 7) % 5;
  const edge = [-1, 0, 1, 2, 100, world.width - 2, world.width - 1, world.width];
  for (const y of edge) {
    for (const x of edge) {
      let expected = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) expected += colony.countAntsAt(x + dx, y + dy);
      }
      assert.equal(localCrowd(colony, x, y), expected, `(${x}, ${y})`);
    }
  }
});
