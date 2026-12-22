import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { hatchBodySize } from '../src/sim/colony.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { drawAntAtSize, isMinim } from '../src/render/antLook.js';

// P2 v1: the first workers are drawn small (docs/minim-workers-design.md).

const config = sanitizeTickConfig(getDefaultConfig());
const sizes = (sim) => [sim.colony, sim.rivalColony]
  .map((colony) => colony.ants.map((ant) => [ant.id, ant.bodySize]));

test('the 36 starting workers of both colonies are minims and the 4 soldiers are not', () => {
  const sim = new SimulationCore('minim-start');
  for (const colony of [sim.colony, sim.rivalColony]) {
    const workers = colony.ants.filter((ant) => ant.role === 'worker');
    const soldiers = colony.ants.filter((ant) => ant.role === 'soldier');
    assert.equal(workers.length, 36);
    assert.equal(soldiers.length, 4);
    assert.ok(workers.every((ant) => ant.bodySize === 0.75 && isMinim(ant)));
    assert.ok(soldiers.every((ant) => ant.bodySize === 1 && !isMinim(ant)));
  }
});

test('worker size ramps evenly to 1 over births 41-80; other castes are always full size', () => {
  assert.equal(hatchBodySize('worker', 40), 0.75);
  assert.equal(hatchBodySize('worker', 60), 0.875);
  assert.equal(hatchBodySize('worker', 80), 1);
  assert.equal(hatchBodySize('worker', 5000), 1);
  for (let n = 41; n <= 80; n += 1) assert.ok(hatchBodySize('worker', n) > hatchBodySize('worker', n - 1));
  for (const role of ['soldier', 'breeder']) assert.equal(hatchBodySize(role, 41), 1);
});

test('hatchlings in a running colony get their birth size and keep it, and it survives save and load', () => {
  const sim = new SimulationCore('minim-run');
  const { colony } = sim;
  const seen = new Map(colony.ants.map((ant) => [ant.id, ant.bodySize]));
  let previous = 0.75;
  let hatched = 0;
  let saved = false;
  for (let t = 0; t < 3000 && colony.births < 90; t += 1) {
    sim.update(config);
    // New ants are appended in birth order, so worker sizes never go down.
    for (const ant of colony.ants) {
      if (seen.has(ant.id)) { assert.equal(ant.bodySize, seen.get(ant.id)); continue; }
      seen.set(ant.id, ant.bodySize);
      hatched += 1;
      if (ant.role !== 'worker') { assert.equal(ant.bodySize, 1); continue; }
      assert.ok(ant.bodySize > 0.75 && ant.bodySize >= previous);
      previous = ant.bodySize;
    }
    if (!saved && colony.births >= 60) {
      saved = true;
      const data = JSON.parse(JSON.stringify(sim.serialize({})));
      const loaded = new SimulationCore('other');
      loaded.loadFromSerialized(data);
      assert.deepEqual(sizes(loaded), sizes(sim));
      assert.ok(data.colony.ants.every((ant) => ant.bodySize !== 1), 'full size is left out of the save');

      // A save from before v0.119.0 has no sizes.
      for (const ant of [...data.colony.ants, ...data.rivalColony.ants]) delete ant.bodySize;
      const old = new SimulationCore('other');
      old.loadFromSerialized(data);
      assert.ok(sizes(old).flat().every(([, size]) => size === 1));
    }
  }
  assert.ok(saved && hatched >= 45, `only ${hatched} hatched`);
  assert.equal(previous, 1, 'the ramp ends at full size');
});

test('body size changes nothing in the simulation', () => {
  const run = (resize) => {
    const sim = new SimulationCore('minim-inert');
    for (let t = 0; t < 1500; t += 1) {
      if (resize) for (const c of [sim.colony, sim.rivalColony]) for (const ant of c.ants) ant.bodySize = 0.5;
      sim.update(config);
    }
    return JSON.stringify(sim.serialize({}), (key, value) => (key === 'bodySize' ? undefined : value));
  };
  assert.ok(run(true) === run(false), 'a run with every ant resized must match');
});

test('ants are drawn scaled about their tile centre, and full-size ants without a transform', () => {
  const draw = (bodySize) => {
    const calls = [];
    const ctx = Object.fromEntries(['save', 'restore', 'translate', 'scale']
      .map((name) => [name, (...args) => calls.push([name, ...args])]));
    drawAntAtSize(ctx, { drawAnt: () => calls.push(['ant']) }, { x: 10, y: 20, bodySize }, {}, {});
    return calls;
  };
  assert.deepEqual(draw(1), [['ant']]);
  assert.deepEqual(draw(undefined), [['ant']]);
  assert.deepEqual(draw(0.75), [
    ['save'], ['translate', 10.5, 20.5], ['scale', 0.75, 0.75], ['translate', -10.5, -20.5], ['ant'], ['restore'],
  ]);
});
