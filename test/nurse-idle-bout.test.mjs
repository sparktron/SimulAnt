// Nurse idle bouts (v0.84.0): a nurse resting by the brood with nothing to do
// stays put for a short bout before it looks for hungry larvae again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { Ant } from '../src/sim/ant.js';
import { Colony } from '../src/sim/colony.js';
import { SeededRng } from '../src/sim/rng.js';
import { runNurseBehavior } from '../src/sim/ant/roles.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig } from '../src/ui/params.js';

const BOUT = 8;

function setup(seed) {
  const sim = new SimulationCore(seed);
  const config = sanitizeTickConfig({ ...getDefaultConfig(), queenEggTicks: 1e9 });
  const { colony, rng } = sim;
  const tile = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6);
  assert.ok(tile, 'the starter nest has a brood tile');
  const larva = { stage: 1, progress: 0, nutrition: 50, x: tile.x, y: tile.y };
  colony.larvae = [larva];
  colony.queen.brood = 1;
  colony.queen.hunger = colony.queen.hungerMax;
  colony.foodStored = Math.max(colony.foodStored, 200);
  const nurse = new Ant(tile.x, tile.y, rng, 'worker');
  nurse.workFocus = 'nurse';
  colony.ants = [nurse];
  colony.rebuildAntGridFromAnts();
  return { sim, config, colony, rng, larva, nurse };
}

function keepNurseFed(nurse, colony) {
  nurse.workFocus = 'nurse';
  nurse.hunger = nurse.hungerMax;
  nurse.health = nurse.healthMax;
  colony.queen.hunger = colony.queen.hungerMax;
}

function enterBout(colony, nurse, config) {
  for (let i = 0; i < 60; i += 1) {
    keepNurseFed(nurse, colony);
    colony.update(config);
    if (nurse._nurseIdleUntil > nurse.stepCounter) return;
  }
  assert.fail('the idle nurse never started a rest bout');
}

test('a resting nurse notices a newly hungry larva only after its bout ends', () => {
  const { config, colony, larva, nurse } = setup('nurse-idle-bout');
  enterBout(colony, nurse, config);
  const boutEnd = nurse._nurseIdleUntil;
  assert.ok(boutEnd - nurse.stepCounter <= BOUT, 'a bout lasts at most the bout length');

  larva.nutrition = 0;  // the larva turns hungry mid-bout
  const position = [nurse.x, nurse.y];
  while (nurse.stepCounter < boutEnd) {
    keepNurseFed(nurse, colony);
    colony.update(config);
    if (nurse.stepCounter < boutEnd) {
      assert.deepEqual([nurse.x, nurse.y], position, 'a resting nurse stays put');
      assert.equal(nurse.carrying, null, 'a resting nurse fetches no ration');
      assert.notEqual(nurse.nestTask?.kind, 'feed', 'a resting nurse claims no larva');
    }
  }

  let reacted = false;
  for (let i = 0; i < 4 && !reacted; i += 1) {
    keepNurseFed(nurse, colony);
    colony.update(config);
    reacted = nurse.carrying?.type === 'brood-food' || nurse.nestTask?.kind === 'feed';
  }
  assert.ok(reacted, 'after the bout the nurse goes to feed the hungry larva');
});

test('crowding ends a rest bout early', () => {
  const { sim, config, colony, rng, larva, nurse } = setup('nurse-idle-crowd');
  enterBout(colony, nurse, config);
  assert.ok(nurse._nurseIdleUntil > nurse.stepCounter);
  larva.nutrition = 0;
  const context = { inNest: true, inNestInterior: true, entrance: colony.nestEntrances[0] ?? null };

  runNurseBehavior(nurse, sim.world, colony, rng, config, context);
  assert.notEqual(nurse.nestTask?.kind, 'feed', 'control: an uncrowded resting nurse ignores the larva');

  const others = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => new Ant(nurse.x + dx, nurse.y + dy, rng, 'worker'));
  colony.ants = [nurse, ...others];
  colony.rebuildAntGridFromAnts();
  runNurseBehavior(nurse, sim.world, colony, rng, config, context);
  assert.equal(nurse.nestTask?.kind, 'feed', 'a crowded nurse ends its bout and looks for hungry larvae');
});

test('a rest bout survives save and load', () => {
  const { sim, config, colony, nurse } = setup('nurse-idle-save');
  enterBout(colony, nurse, config);
  const saved = JSON.parse(JSON.stringify(colony.serialize()));
  const restored = Colony.fromSerialized(sim.world, new SeededRng('nurse-idle-load'), saved);
  const copy = restored.ants.find(ant => ant.id === nurse.id);
  assert.equal(copy._nurseIdleUntil, nurse._nurseIdleUntil);
  assert.ok(copy._nurseIdleUntil > copy.stepCounter, 'the restored nurse is still resting');
});
