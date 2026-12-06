// Nest chores (v0.83.0): idle nurses spread brood, idle diggers spread food,
// nurses share out hungry larvae, and rations come from the nearest stack.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { Colony } from '../src/sim/colony.js';
import { Ant } from '../src/sim/ant.js';
import { SeededRng } from '../src/sim/rng.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig } from '../src/ui/params.js';

function choreConfig(overrides = {}) {
  return sanitizeTickConfig({ ...getDefaultConfig(), queenEggTicks: 1e9, ...overrides });
}

function ledgerDrift(colony) {
  const pellets = colony.nestFoodPellets.reduce((sum, pellet) => sum + pellet.amount, 0);
  return colony.foodStored - (colony._virtualFoodStored + pellets + colony._foodLedgerAdjustment);
}

function worker(colony, rng, focus, x, y) {
  const ant = new Ant(x, y, rng, 'worker');
  ant.workFocus = focus;
  ant.hunger = ant.hungerMax;
  ant.health = ant.healthMax;
  return ant;
}

function fedLarva(x, y) {
  return { stage: 1, progress: 0, nutrition: 50, x, y };
}

test('the queen lays her egg on her own chamber tile', () => {
  const sim = new SimulationCore('egg-at-queen');
  const config = choreConfig({ queenEggTicks: 1 });
  const { colony } = sim;
  colony.ants = [];
  colony.larvae = [];
  colony.foodStored = 500;
  colony.queen.hunger = colony.queen.hungerMax;
  for (let i = 0; i < 20 && colony.larvae.length === 0; i += 1) colony.update(config);
  assert.ok(colony.larvae.length > 0, 'an egg is laid');
  assert.equal(colony.larvae[0].x, colony.queen.x);
  assert.equal(colony.larvae[0].y, colony.queen.y);
});

test('an idle nurse carries piled larvae to free, spaced brood tiles', () => {
  const sim = new SimulationCore('nurse-spreads-brood');
  const config = choreConfig();
  const { colony, rng } = sim;
  const pile = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6);
  assert.ok(pile, 'the starter nest has a brood tile');
  const pileLarvae = [0, 1, 2, 3, 4].map(() => fedLarva(pile.x, pile.y));
  colony.larvae = [...pileLarvae];
  colony.queen.brood = 0;
  const nurse = worker(colony, rng, 'nurse', pile.x, pile.y);
  colony.ants = [nurse];
  colony.rebuildAntGridFromAnts();

  let carried = false;
  for (let i = 0; i < 150; i += 1) {
    nurse.workFocus = 'nurse';
    nurse.hunger = nurse.hungerMax;
    colony.update(config);
    carried ||= nurse.carrying?.type === 'larva';
    if (colony.larvae.some(larva => larva.carriedBy != null)) {
      const larva = colony.larvae.find(l => l.carriedBy != null);
      assert.equal(larva.carriedBy, nurse.id);
      assert.deepEqual([larva.x, larva.y], [nurse.x, nurse.y], 'a carried larva rides with its nurse');
    }
  }
  assert.ok(carried, 'the nurse picked a larva up');
  assert.notEqual(nurse.carrying?.type, 'larva', 'no larva is left in transit');
  assert.ok(pileLarvae.every(larva => colony.larvae.includes(larva)), 'no piled larva was lost');
  const tiles = new Set(pileLarvae.map(larva => `${larva.x},${larva.y}`));
  assert.equal(tiles.size, pileLarvae.length, 'no two larvae share a tile');
  assert.ok(pileLarvae.every(larva => colony.isChamberTile(larva.x, larva.y)));
  // A fresh egg the queen just laid on her own tile may still be waiting to be
  // carried off; none of the piled larvae may be.
  const misplaced = colony.findMisplacedLarva(nurse.x, nurse.y, 64);
  assert.ok(misplaced == null || !pileLarvae.includes(misplaced), 'no piled larva is left to move');
});

test('an idle digger thins a crowded food stack without changing the store', () => {
  const sim = new SimulationCore('digger-spreads-food');
  const config = choreConfig();
  const { colony, world, rng } = sim;
  colony.foodStored = 0;
  colony._virtualFoodStored = 0;
  colony._foodLedgerAdjustment = 0;
  colony.nestFoodPellets = [];
  colony._nestFoodTiles.clear();
  world.nestFood.fill(0);
  const centre = colony.findNestFoodDropPoint();
  let stacked = 0;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const x = centre.x + dx;
      const y = centre.y + dy;
      if (!colony.isChamberTile(x, y)) continue;
      for (let i = 0; i < 4; i += 1) stacked += colony.depositPellet(5, x, y);
    }
  }
  const before = colony.foodDensityAt(centre.x, centre.y);
  assert.ok(before >= config.storeSpreadMinDensity, 'the stack starts crowded');
  const digger = worker(colony, rng, 'dig', centre.x, centre.y);
  colony.ants = [digger];
  colony.setDigFronts([]);  // no excavation work: the digger is idle
  colony.rebuildAntGridFromAnts();

  let lifted = false;
  for (let i = 0; i < 400; i += 1) {
    digger.hunger = digger.hungerMax;
    digger.update(world, colony, rng, config);
    lifted ||= digger.carrying?.type === 'stored-food';
    assert.ok(Math.abs(ledgerDrift(colony)) < 1e-9, 'the food ledger stays exact while a pellet is in transit');
    assert.ok(Math.abs(colony.foodStored - stacked) < 1e-9, 'moving food never changes the store');
  }
  assert.ok(lifted, 'the digger picked up a stored pellet');
  assert.ok(colony.foodDensityAt(centre.x, centre.y) < before, 'the crowded stack got thinner');
  assert.equal(colony.nestFoodPellets.reduce((sum, p) => sum + p.amount, 0)
    + (digger.carrying?.pelletNutrition ?? 0), stacked);
  for (const pellet of colony.nestFoodPellets) {
    assert.ok(colony.isChamberTile(pellet.x, pellet.y));
    assert.ok(colony.storageStackAt(pellet.x, pellet.y) <= 4);
  }
});

test('nurses fetching rations spread over the hungry larvae', () => {
  const sim = new SimulationCore('feed-claims');
  const { colony, rng } = sim;
  const first = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6);
  colony.larvae = [{ stage: 1, progress: 0, nutrition: 0, ...first }];
  const second = colony.findBroodTile(first.x, first.y);
  colony.larvae.push({ stage: 1, progress: 0, nutrition: 0, ...second });
  const a = worker(colony, rng, 'nurse', first.x, first.y);
  const b = worker(colony, rng, 'nurse', first.x, first.y);
  colony.ants = [a, b];

  const targetA = colony.findHungryLarva(a.x, a.y, 20, a);
  assert.equal(targetA, colony.larvae[0]);
  colony.setNestTask(a, 'feed', targetA.x, targetA.y);
  assert.equal(colony.findHungryLarva(a.x, a.y, 20, a), targetA, 'a nurse keeps its own claim');
  assert.equal(colony.findHungryLarva(b.x, b.y, 20, b), colony.larvae[1], 'the claimed larva is skipped');
  assert.equal(colony.findHungryLarva(b.x, b.y, 20), targetA, 'without an ant, claims are ignored');
});

test('a ration is drawn from the stack the nurse stands at, keeping the ledger exact', () => {
  const { colony } = new SimulationCore('ration-at');
  colony._virtualFoodStored = 0;
  colony.foodStored = 0;
  colony._foodLedgerAdjustment = 0;
  colony.nestFoodPellets = [];
  colony._nestFoodTiles.clear();
  const near = colony.findNestFoodDropPoint();
  colony.depositPellet(10, near.x, near.y);
  const far = colony.findNestFoodDropPoint(null, null, null);
  colony.depositPellet(10, far.x, far.y);
  const other = colony.nestFoodPellets.find(p => p.x !== near.x || p.y !== near.y);
  assert.ok(other, 'two separate stacks');

  assert.deepEqual(colony.findRationSource(other.x, other.y), { x: other.x, y: other.y });
  assert.equal(colony.consumeRationAt(4, other.x, other.y), 4);
  assert.equal(other.amount, 6, 'the ration came from the nurse\'s stack');
  assert.equal(colony.consumeRationAt(9, other.x, other.y), 9, 'a short stack is topped up from the rest');
  assert.equal(colony.foodStored, 7);
  assert.ok(Math.abs(ledgerDrift(colony)) < 1e-9);
});

test('foragers do not stack food on a brood tile', () => {
  const sim = new SimulationCore('food-off-brood');
  const { colony } = sim;
  const drop = colony.findNestFoodDropPoint();
  colony.larvae = [fedLarva(drop.x, drop.y)];
  const moved = colony.findNestFoodDropPoint();
  assert.notDeepEqual(moved, drop);
});

test('nest tasks and carried larvae survive save and load', () => {
  const sim = new SimulationCore('chore-save');
  const { colony, world, rng } = sim;
  const tile = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6);
  const larva = fedLarva(tile.x, tile.y);
  colony.larvae = [larva];
  const nurse = worker(colony, rng, 'nurse', tile.x, tile.y);
  const digger = worker(colony, rng, 'dig', tile.x, tile.y);
  colony.ants = [nurse, digger];
  const destination = colony.findBroodTile(tile.x + 3, tile.y);
  colony.pickUpLarva(nurse, larva, destination);
  colony.setNestTask(digger, 'food', tile.x, tile.y);

  const restored = Colony.fromSerialized(world, new SeededRng('chore-load'), JSON.parse(JSON.stringify(colony.serialize())));
  const restoredNurse = restored.ants.find(ant => ant.id === nurse.id);
  const restoredDigger = restored.ants.find(ant => ant.id === digger.id);
  assert.equal(restoredNurse.carrying.type, 'larva');
  assert.equal(restored.findCarriedLarva(restoredNurse)?.carriedBy, nurse.id);
  assert.equal(restoredDigger.nestTask.kind, 'food');
  assert.equal(restored.isChoreTileClaimed(tile.x, tile.y, restoredNurse), false, 'claims rebuild on update');
});

test('a larva is dropped where its carrier dies', () => {
  const sim = new SimulationCore('carrier-dies');
  const config = choreConfig();
  const { colony, rng } = sim;
  const tile = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6);
  const larva = fedLarva(tile.x, tile.y);
  colony.larvae = [larva];
  const nurse = worker(colony, rng, 'nurse', tile.x, tile.y);
  colony.ants = [nurse];
  colony.pickUpLarva(nurse, larva, colony.findBroodTile(tile.x + 3, tile.y));
  nurse.alive = false;
  colony.update(config);
  assert.equal(larva.carriedBy, undefined);
  assert.ok(colony.isChamberTile(larva.x, larva.y));
});

test('idle nurses and diggers stay inside the nest', () => {
  const sim = new SimulationCore('idle-stay-in');
  const config = choreConfig();
  const { colony, world, rng } = sim;
  const tile = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6);
  const larva = fedLarva(tile.x, tile.y);
  colony.larvae = [larva];
  colony.queen.brood = 0;
  const nurse = worker(colony, rng, 'nurse', tile.x, tile.y);
  const digger = worker(colony, rng, 'dig', tile.x, tile.y);
  colony.ants = [nurse, digger];
  colony.setDigFronts([]);
  colony.rebuildAntGridFromAnts();

  const leash = config.nurseBroodSensingRadius * 0.5;
  for (let i = 0; i < 1500; i += 1) {
    for (const ant of colony.ants) ant.hunger = ant.hungerMax;
    nurse.workFocus = 'nurse';
    digger.workFocus = 'dig';
    colony.update(config);
    larva.nutrition = 50;  // never hungry: the nurse has nothing to do
    assert.ok(world.isUndergroundTile(nurse.x, nurse.y), `idle nurse left the nest at tick ${i}`);
    assert.ok(world.isUndergroundTile(digger.x, digger.y), `idle digger left the nest at tick ${i}`);
  }
  const live = colony.larvae.find(l => l.carriedBy == null) ?? larva;
  assert.ok(Math.hypot(nurse.x - live.x, nurse.y - live.y) <= leash + 1.5, 'the idle nurse stays near the brood');
});

test('a digger keeps the dig front it chose until another digger takes it', () => {
  const sim = new SimulationCore('dig-commit');
  const config = choreConfig();
  const { colony, world, rng } = sim;
  colony.larvae = [];
  const start = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6);
  const far = colony.findBroodTile(start.x + 8, start.y);
  const near = colony.findBroodTile(start.x - 3, start.y);
  const dist = p => Math.hypot(p.x - start.x, p.y - start.y);
  assert.ok(dist(far) > dist(near) && dist(near) > Math.SQRT2, 'the other front is nearer by straight line');
  const digger = worker(colony, rng, 'dig', start.x, start.y);
  colony.ants = [digger];
  colony.rebuildAntGridFromAnts();
  const front = (p, diggerId = null) => ({ x: p.x, y: p.y, staffed: true, diggerId });

  colony.setDigFronts([front(far), front(near)]);
  digger.digFront = { x: far.x, y: far.y };
  const field = colony.getNestDestinationField(far.x, far.y);
  const before = field.distanceAt(digger.x, digger.y);
  digger.update(world, colony, rng, config);
  assert.equal(digger.state, 'DIG_MOVE_TO_FRONT');
  assert.deepEqual(digger.digFront, { x: far.x, y: far.y }, 'the chosen front is kept');
  assert.ok(field.distanceAt(digger.x, digger.y) < before, 'and the digger walks toward it');

  colony.setDigFronts([front(far, 'ant-someone-else'), front(near)]);
  digger.update(world, colony, rng, config);
  assert.deepEqual(digger.digFront, { x: near.x, y: near.y }, 'a front another digger took is dropped');
});
