import test from 'node:test';
import assert from 'node:assert/strict';
import { Colony } from '../src/sim/colony.js';
import { World, TERRAIN } from '../src/sim/world.js';
import { SeededRng } from '../src/sim/rng.js';
import { Ant } from '../src/sim/ant.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig } from '../src/ui/params.js';

function createTestConfig() {
  return {
    tickSeconds: 1 / 30,
    antCap: 200,
    evapFood: 0.1,
    evapHome: 0.55,
    evapDanger: 0.35,
    diffFood: 0.2,
    diffHome: 0.1,
    diffDanger: 0.12,
    diffIntervalTicks: 2,
    depositFood: 1.2,
    depositHome: 0.12,
    dangerDeposit: 0.6,
    hazardDeathChance: 0.02,
    digHomeBoost: 0.9,
    queenEggTicks: 20,
    queenEggFoodCost: 0.8,
    queenHungerDrain: 2.8,
    queenEatNutrition: 8,
    queenHealthDrainRate: 7,
    workerEatNutrition: 25,
    starvationRecoveryHealth: 5,
    healthDrainRate: 10,
    healthRegenRate: 1,
    soldierSpawnChance: 0.2,
    foodVisionRadius: 7,
    followAlpha: 1.5,
    followBeta: 3.4,
    wanderNoise: 0.06,
    momentumBias: 0.3,
    reversePenalty: 0.9,
    homeDepositIntervalTicks: 3,
    homeDepositMinDistance: 10,
    nearEntranceScatterRadius: 9,
    foodTrailDistanceScale: 1.1,
    maxFoodTrailScale: 3.2,
    pheromoneMaxClamp: 10,
  };
}

// --- Construction ---

test('nurse brood target selection stays within local nest range', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('local-brood-target'), 0);
  const x = colony.homeX;
  const y = colony.homeY + 8;

  for (let offset = 0; offset <= 14; offset += 1) {
    world.setTerrain(world.index(x + offset, y), TERRAIN.TUNNEL);
  }
  const nearLarva = { stage: 1, nutrition: 0, x: x + 2, y };
  const distantLarva = { stage: 1, nutrition: 0, x: x + 12, y };
  world.setTerrain(world.index(nearLarva.x, y), TERRAIN.CHAMBER);
  world.setTerrain(world.index(distantLarva.x, y), TERRAIN.CHAMBER);
  colony.larvae = [distantLarva, nearLarva];

  assert.equal(colony.findHungryLarva(x, y), nearLarva);
  assert.equal(colony.findHungryLarva(x + 8, y), distantLarva);
});

test('colony initializes with correct ant count', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('colony-init');
  const colony = new Colony(world, rng, 50);

  assert.equal(colony.ants.length, 50);
  assert.equal(colony.births, 50);
  assert.equal(colony.deaths, 0);
  // Bootstrap food: Math.max(2000, initialAnts * 25) — gives the colony
  // enough runway (30–60 sim sec) to establish foraging trails before
  // steady-state consumption catches up.
  assert.equal(colony.foodStored, 2000);
});

test('colony queen starts alive with full vitals', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('queen-init');
  const colony = new Colony(world, rng, 10);

  assert.ok(colony.queen.alive);
  assert.equal(colony.queen.hunger, 100);
  assert.equal(colony.queen.health, 100);
});

test('founding cohort spawns with staggered initial age, not all zero', () => {
  // Without this stagger, every founding ant hits senescence in the same
  // ~800-tick window, producing a death wave that crashes the colony at
  // its first peak (see telemetry from v0.26.3 7350-tick run).
  const world = new World(64, 64);
  const rng = new SeededRng('founding-age-spread');
  const colony = new Colony(world, rng, 40);

  const ages = colony.ants.map((a) => a.age);
  const zeroCount = ages.filter((a) => a === 0).length;
  const uniqueAges = new Set(ages).size;
  const minAge = Math.min(...ages);
  const maxAge = Math.max(...ages);

  assert.ok(zeroCount < 5, `Expected most founding ants to have non-zero age; got ${zeroCount}/40 at age 0`);
  assert.ok(uniqueAges > 20, `Expected meaningful age variety in founding cohort; got ${uniqueAges} unique ages`);
  assert.ok(maxAge - minAge > 1000, `Founding cohort should span >1000 ticks (got ${minAge}..${maxAge})`);
});

test('all initial ants spawn near nest', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('spawn-loc');
  const colony = new Colony(world, rng, 20);

  for (const ant of colony.ants) {
    const dist = Math.hypot(ant.x - world.nestX, ant.y - world.nestY);
    assert.ok(dist <= 10, `Ant spawned too far from nest: ${dist}`);
  }
});

// --- Queen Survival ---

test('queen health drains when starving', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('queen-starve');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();

  colony.queen.hunger = 0;
  colony.foodStored = 0;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  const healthBefore = colony.queen.health;
  colony.update(config);

  assert.ok(colony.queen.health < healthBefore, 'Queen health should decrease when starving');
});

test('queen dies when health reaches zero', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('queen-death');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();

  colony.queen.hunger = 0;
  colony.queen.health = 0.001;
  colony.foodStored = 0;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  colony.update(config);

  assert.equal(colony.queen.alive, false);
});

test('hungry queen relies on attendants even with stored food', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('queen-eat');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();

  colony.queen.hunger = 10;
  colony.foodStored = 100;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  colony.update(config);

  assert.equal(colony.foodStored, 100);
  assert.ok(colony.queen.hunger < 10);
});

// --- Egg Laying ---

test('queen lays eggs when food is available', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('egg-lay');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.queenEggTicks = 1; // lay immediately

  colony.foodStored = 100;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  const eggsBefore = colony.queen.eggsLaid;
  colony.update(config);

  assert.ok(colony.queen.eggsLaid > eggsBefore, 'Queen should lay eggs');
});

test('queen does not lay eggs without sufficient food', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('no-eggs');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();

  colony.foodStored = 0;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  const eggsBefore = colony.queen.eggsLaid;
  for (let i = 0; i < 30; i += 1) colony.update(config);

  assert.equal(colony.queen.eggsLaid, eggsBefore, 'Queen should not lay eggs without food');
});

// --- Health-scaled Egg Laying ---

test('queen egg-laying rate scales down as her health drops', () => {
  // At full health the queen lays ~1 egg per queenEggTicks; at half health
  // the same number of ticks should yield roughly half the eggs.
  function countEggsAtHealth(healthFraction) {
    const world = new World(64, 64);
    const rng = new SeededRng(`lay-rate-${healthFraction}`);
    const colony = new Colony(world, rng, 0);
    const config = createTestConfig();
    config.queenEggTicks = 4;
    config.queenEggFoodCost = 0;
    config.queenEggHealthCost = 0;
    config.queenLayingMinHealth = 0;
    config.queenHungerDrain = 0;        // hold the queen's vitals steady
    config.queenHealthDrainRate = 0;
    config.queenHealthRecoveryPerNutrition = 0;
    // Keep foodStored well above target so the food-reserve lay multiplier
    // (added in v0.27.1) doesn't confound the pure health-scaling test.
    colony.foodStored = 100000;
    colony.foodStoreTarget = 100;
    colony.setNestEntrances([]);
    colony.setSurfaceFoodPellets([]);
    colony.queen.health = colony.queen.healthMax * healthFraction;
    colony.queen.hunger = colony.queen.hungerMax;

    const eggsBefore = colony.queen.eggsLaid;
    for (let i = 0; i < 200; i += 1) {
      colony.update(config);
      // foodStoreTarget recomputes to max(100, ants × 5) each update; force
      // it back so foodFraction stays pinned at 1.
      colony.foodStored = 100000;
    }
    return colony.queen.eggsLaid - eggsBefore;
  }

  const fullHealthEggs = countEggsAtHealth(1.0);
  const halfHealthEggs = countEggsAtHealth(0.5);

  assert.ok(fullHealthEggs > 0, 'Queen at full health should lay eggs');
  assert.ok(
    halfHealthEggs < fullHealthEggs * 0.7,
    `Half-health queen should lay markedly fewer eggs (full=${fullHealthEggs}, half=${halfHealthEggs})`,
  );
});

test('queen stops laying entirely below queenLayingMinHealth', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('lay-stop');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.queenEggTicks = 1;
  config.queenEggFoodCost = 0;
  config.queenEggHealthCost = 0;
  config.queenLayingMinHealth = 0.5;
  config.queenHungerDrain = 0;
  config.queenHealthDrainRate = 0;
  config.queenHealthRecoveryPerNutrition = 0;
  colony.foodStored = 100;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);
  // Sit the queen just below the threshold (with the queen-hungry consume
  // disabled above, this stays put across the update loop).
  colony.queen.health = colony.queen.healthMax * 0.4;
  colony.queen.hunger = colony.queen.hungerMax;

  const eggsBefore = colony.queen.eggsLaid;
  for (let i = 0; i < 100; i += 1) colony.update(config);

  assert.equal(colony.queen.eggsLaid, eggsBefore, 'Queen below min-health floor should not lay');
});

test('queen laying slows as the food store falls below target', () => {
  // v0.70.0 (review item 10): attendant provisioning scales laying by
  // foodStored / (foodStoreTarget × queenLayingStoreRatio), capped at 1.
  // Before this the queen laid at full rate until the store was exactly empty.
  // queenLayingStoreRatio 0 restores the store-independent v0.53–v0.69 rule.
  function countEggsAtFoodFraction(foodFraction, storeRatio = 1) {
    const world = new World(64, 64);
    const rng = new SeededRng('food-lay-rate');
    const colony = new Colony(world, rng, 0);
    const config = createTestConfig();
    config.queenLayingStoreRatio = storeRatio;
    config.queenEggTicks = 4;
    config.queenEggFoodCost = 0;       // free eggs so foodStored stays stable
    config.queenEggHealthCost = 0;
    config.queenLayingMinHealth = 0;
    config.queenHungerDrain = 0;
    config.queenHealthDrainRate = 0;
    config.queenHealthRecoveryPerNutrition = 0;
    colony.foodStoreTarget = 100;
    colony.queen.health = colony.queen.healthMax;
    colony.queen.hunger = colony.queen.hungerMax;
    colony.setNestEntrances([]);
    colony.setSurfaceFoodPellets([]);

    const eggsBefore = colony.queen.eggsLaid;
    for (let i = 0; i < 200; i += 1) {
      colony.foodStored = foodFraction * 100;
      colony.foodStoreTarget = 100;
      colony.update(config);
    }
    return colony.queen.eggsLaid - eggsBefore;
  }

  const fullStoreEggs = countEggsAtFoodFraction(50.0);
  const lowStoreEggs = countEggsAtFoodFraction(0.3);

  assert.ok(fullStoreEggs > 0, 'Queen with stores above target should lay eggs');
  assert.equal(
    fullStoreEggs, countEggsAtFoodFraction(50.0, 0),
    'Above target the store factor is 1, so laying matches the store-independent rule',
  );
  assert.ok(lowStoreEggs > 0, 'A low but non-empty store still allows some laying');
  assert.ok(
    lowStoreEggs <= Math.ceil(fullStoreEggs * 0.4),
    // update() resets the target to max(100, ants × 5), so 30 food is ≤ 30% of it.
    `A store of 30 food (≤ 30% of target) should cut laying to ≤ 40% (full=${fullStoreEggs}, low=${lowStoreEggs})`,
  );

  // The factor can be switched off.
  assert.equal(
    countEggsAtFoodFraction(0.3, 0), countEggsAtFoodFraction(1.0, 0),
    'queenLayingStoreRatio 0 makes laying independent of the store',
  );
});

test('sanitized zero oophagy delay preserves well-fed stage-1 brood for the first tick', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('oophagy-minimum-delay'), 0);
  const config = sanitizeTickConfig({
    ...createTestConfig(),
    broodFoodDrainRate: 10,
    broodGestationSeconds: 1000,
    oophagyDelayTicks: 0,
    queenEggTicks: 100,
  });
  colony.queen.brood = 1;
  colony.larvae = [{ stage: 1, progress: 0, nutrition: 1 }];

  colony.update(config);

  assert.equal(config.oophagyDelayTicks, 1);
  assert.equal(colony.larvae.length, 1, 'well-fed brood must not be culled at zero malnourishment ticks');
  assert.equal(colony.queen.brood, 1);
});

test('oophagy culls a severely underfed stage-1 larva and recycles its nutrition', () => {
  // Mirrors real ant/wasp/bee brood cannibalism: when nurses can't keep the
  // chamber fed (broodFeedRatio<0.3, a LOCAL per-tick delivery signal, not a
  // colony-wide stockpile read), the least-invested brood is culled and its
  // nutrients reclaimed rather than lost to a slow starved corpse.
  const world = new World(64, 64);
  const rng = new SeededRng('oophagy-test');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.broodFoodDrainRate = 10;  // demand > 0 so an empty store starves the chamber
  config.broodGestationSeconds = 1000;  // slow enough the larva stays at stage 1
  config.oophagyDelayTicks = 5;
  config.oophagyRecycleNutrition = 7;
  config.queenEggTicks = 1e6;      // don't let the queen lay a replacement mid-test
  colony.foodStored = 0;           // nothing available to feed the brood chamber
  colony.queen.brood = 1;
  colony.larvae = [{ stage: 1, progress: 0, eggNutrition: 2 }];
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  for (let i = 0; i < 6; i += 1) {
    colony.update(config);
  }

  assert.equal(colony.larvae.length, 0, 'severely underfed stage-1 larva should be culled');
  assert.equal(colony.queen.brood, 0, 'brood count should drop with the culled larva');
  assert.equal(
    colony.foodStored, 2,
    'culling should recycle its nutrition back into the store',
  );
});

test('nest-space crowding throttles egg-laying once population exceeds excavated capacity', () => {
  // Real ant/termite colonies are capacity-bound by physically dug nest
  // volume. This locks in that a population past nestSpaceBaseCapacity (with
  // no excavatedTiles to compensate) lays markedly fewer eggs than one within
  // capacity, mirroring larvaeCrowding's accumulate/decay shape but gating
  // laying instead of gestation speed.
  function countEggsAtPopulation(antCount) {
    const world = new World(64, 64);
    const rng = new SeededRng(`nest-crowd-${antCount}`);
    const colony = new Colony(world, rng, 0);
    const config = createTestConfig();
    config.queenEggTicks = 4;
    config.queenEggFoodCost = 0;
    config.queenEggHealthCost = 0;
    config.queenLayingMinHealth = 0;
    config.queenHungerDrain = 0;
    config.queenHealthDrainRate = 0;
    config.queenHealthRecoveryPerNutrition = 0;
    config.nestSpaceBaseCapacity = 10;
    config.nestSpaceTilesPerAnt = 1000;  // excavatedTiles stays 0, so no extra room
    config.antCap = antCount;  // freeze population so hatching can't drift it past antCount
    colony.foodStored = 1e6;
    colony.queen.health = colony.queen.healthMax;
    colony.queen.hunger = colony.queen.hungerMax;
    // Lightweight ant stubs: only the fields colony.update() actually reads
    // (grid position, role/workFocus, alive flag) — avoids real Ant foraging
    // behavior from adding unrelated noise to this test.
    colony.ants = Array.from({ length: antCount }, () => (
      { alive: true, role: 'worker', workFocus: 'forage', x: 0, y: 0, update: () => {} }
    ));
    colony.setNestEntrances([]);
    colony.setSurfaceFoodPellets([]);

    const eggsBefore = colony.queen.eggsLaid;
    // nestCrowding ramps slowly (+0.002/tick, same rate as larvaeCrowding) so
    // it takes ~500 ticks to saturate — a short window wouldn't show the
    // full brake effect.
    for (let i = 0; i < 700; i += 1) {
      colony.update(config);
    }
    return colony.queen.eggsLaid - eggsBefore;
  }

  const underCapacityEggs = countEggsAtPopulation(5);
  const overCapacityEggs = countEggsAtPopulation(50);

  assert.ok(underCapacityEggs > 0, 'Queen under nest capacity should lay eggs');
  assert.ok(
    overCapacityEggs < underCapacityEggs * 0.5,
    `Crowded queen should lay markedly fewer eggs (under=${underCapacityEggs}, over=${overCapacityEggs})`,
  );
});

// --- Trophallaxis ---

// Walls in all 8 neighbors of (cx, cy) except for the one tile listed in `keepOpen`,
// so each ant pinned at the center can't move during its own update.
function pinAntsInPlace(world, cx, cy, keepOpen = []) {
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      if (dx === 0 && dy === 0) continue;
      const tx = cx + dx;
      const ty = cy + dy;
      if (keepOpen.some((p) => p.x === tx && p.y === ty)) continue;
      world.terrain[world.index(tx, ty)] = TERRAIN.WALL;
    }
  }
}

test('trophallaxis transfers hunger from a fed neighbor to a hungry one', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('trophallaxis');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.trophallaxisRate = 30;                       // amplified for a single-tick test
  config.trophallaxisDonorMinHungerFraction = 0.6;
  config.trophallaxisRecipientMaxHungerFraction = 0.4;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  // Pin two ants on adjacent tiles so trophallaxis sees a stable arrangement.
  pinAntsInPlace(world, 20, 20, [{ x: 21, y: 20 }]);
  pinAntsInPlace(world, 21, 20, [{ x: 20, y: 20 }]);

  colony.ants = [];
  const a = new Ant(20, 20, rng, 'worker');
  const b = new Ant(21, 20, rng, 'worker');
  a.hunger = 10;          // recipient
  b.hunger = 90;          // donor
  a.health = a.healthMax;
  b.health = b.healthMax;
  colony.ants.push(a, b);

  colony.update(config);

  assert.ok(a.hunger > 10, `Hungry ant should have received transfer (was 10, now ${a.hunger})`);
  assert.ok(b.hunger < 90, `Fed ant should have donated hunger (was 90, now ${b.hunger})`);
});

test('trophallaxis skips ants without an adjacent fed donor', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('trophallaxis-alone');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.trophallaxisRate = 30;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  pinAntsInPlace(world, 5, 5);

  colony.ants = [];
  const lonely = new Ant(5, 5, rng, 'worker');
  lonely.hunger = 10;
  lonely.health = lonely.healthMax;
  colony.ants.push(lonely);

  const before = lonely.hunger;
  colony.update(config);

  // Lonely ant might lose a sliver to natural drain, but should not gain hunger.
  assert.ok(lonely.hunger <= before, 'Lonely hungry ant should not gain hunger from nowhere');
});

test('laying an egg costs the queen health', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('lay-cost');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.queenEggTicks = 1;
  config.queenEggFoodCost = 0;
  config.queenEggHealthCost = 0.5;
  config.queenLayingMinHealth = 0;
  config.queenHungerDrain = 0;
  config.queenHealthDrainRate = 0;
  config.queenHealthRecoveryPerNutrition = 0;
  colony.foodStored = 100;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);
  colony.queen.health = colony.queen.healthMax;
  colony.queen.hunger = colony.queen.hungerMax;

  const healthBefore = colony.queen.health;
  colony.update(config);

  assert.ok(colony.queen.eggsLaid > 0, 'Queen should lay at least one egg this tick');
  assert.ok(
    colony.queen.health < healthBefore,
    `Queen health should drop after laying (before=${healthBefore}, after=${colony.queen.health})`,
  );
});

// --- Ant Spawning ---

test('colony spawns ants when food and brood are available', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('spawn-ants');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.broodGestationSeconds = 0.001;  // Fast gestation for testing

  colony.foodStored = 200;
  colony.queen.brood = 5;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  // Need multiple updates for larvae to progress through 4 stages
  for (let i = 0; i < 50; i += 1) colony.update(config);

  assert.ok(colony.ants.length > 0, 'Ants should be spawned from brood');
});

test('brood hatchling immediately replaces a dead queen', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('dead-queen-brood-hatch'), 0);
  const config = createTestConfig();
  config.broodFoodDrainRate = 3;
  config.broodGestationSeconds = 0.001;
  config.queenEggTicks = 1e6;
  config.queenSuccessionDelayTicks = 1000;
  config.queenSuccessionFoodCost = 1000;
  config.antCap = 0;
  colony.foodStored = 10;
  colony.queen.brood = 1;
  colony.larvae = [{ stage: 1, progress: 0, nutrition: 1 }];
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);
  killQueen(colony);

  const foodBefore = colony.foodStored;
  const eggsBefore = colony.queen.eggsLaid;
  for (let i = 0; i < 4; i += 1) colony.update(config);

  assert.equal(colony.queen.alive, true, 'the hatchling should replace the queen on its hatch tick');
  assert.equal(colony.queen.eggsLaid, eggsBefore, 'a dead queen must not reproduce');
  assert.equal(colony.foodStored, foodBefore, 'queenless brood feeds from its delivered ration');
  assert.equal(colony.larvae.length, 0, 'queenless brood should complete gestation');
  assert.equal(colony.ants.length, 0, 'the hatchling should become queen rather than enter the worker population');
  assert.equal(colony.births, 1, 'the royal hatchling should count as a birth');
  assert.equal(colony.queenSuccessions, 1);
});

test('brood keeps starving while the queen is dead', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('dead-queen-brood-starvation'), 0);
  const config = createTestConfig();
  config.broodFoodDrainRate = 10;
  config.broodGestationSeconds = 1000;
  config.broodStarvationTicks = 2;
  config.oophagyDelayTicks = 600;
  config.queenSuccessionDelayTicks = 1000;
  colony.foodStored = 0;
  colony.queen.brood = 1;
  colony.larvae = [{ stage: 2, progress: 0 }];
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);
  killQueen(colony);

  colony.update(config);
  assert.equal(colony.larvae[0].malnourishmentTicks, 1);

  colony.update(config);
  assert.equal(colony.larvae.length, 0, 'queenless brood should still die from sustained starvation');
  assert.equal(colony.queen.brood, 0);
});

test('colony respects antCap limit', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('cap-test');
  const colony = new Colony(world, rng, 10);
  const config = createTestConfig();
  config.antCap = 10;

  colony.foodStored = 10000;
  colony.queen.brood = 100;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  colony.update(config);

  assert.ok(colony.ants.length <= 10, 'Colony should not exceed antCap');
});

test('hatch-ready brood waits at antCap and emerges when capacity opens', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('brood-ant-cap-wait'), 0);
  const config = createTestConfig();
  config.antCap = 0;
  config.broodFoodDrainRate = 10;
  config.broodGestationSeconds = 0.001;
  config.queenEggTicks = 1e6;
  colony.foodStored = 100;
  colony.queen.brood = 1;
  colony.larvae = [{ stage: 4, progress: 0, nutrition: 1 }];
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  colony.update(config);
  const foodAtMaturity = colony.foodStored;

  assert.equal(colony.larvae.length, 1, 'mature brood must not be discarded at antCap');
  assert.equal(colony.larvae[0].stage, 5);
  assert.equal(colony.queen.brood, 1);
  assert.equal(colony.births, 0);

  colony.update(config);
  assert.equal(colony.foodStored, foodAtMaturity, 'hatch-ready brood should not keep consuming food');
  assert.equal(colony.larvae.length, 1);

  config.antCap = 1;
  colony.update(config);

  assert.equal(colony.larvae.length, 0);
  assert.equal(colony.queen.brood, 0);
  assert.equal(colony.ants.length, 1, 'waiting brood should emerge when capacity opens');
  assert.equal(colony.births, 1);
});

// --- Dead Ant Removal ---

// --- Cause-of-Death Telemetry ---

test('recordDeath increments both deaths and the matching cause bucket', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('death-cause-basic');
  const colony = new Colony(world, rng, 0);

  colony.recordDeath('starvation');
  colony.recordDeath('hazard');
  colony.recordDeath('oldAge');
  colony.recordDeath('mystery');  // unknown cause should fall through to other

  assert.equal(colony.deaths, 4);
  assert.equal(colony.deathsByCause.starvation, 1);
  assert.equal(colony.deathsByCause.hazard, 1);
  assert.equal(colony.deathsByCause.oldAge, 1);
  assert.equal(colony.deathsByCause.other, 1);
});

test('starving ants register as starvation deaths', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('starvation-cause');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);
  colony.foodStored = 0;

  const ant = new Ant(world.nestX, world.nestY - 5, rng, 'worker');
  ant.hunger = 0;
  ant.health = 0.01;
  ant.age = 100;             // well below senescence so cause is unambiguous
  colony.ants.push(ant);

  ant.update(world, colony, rng, config);

  assert.equal(ant.alive, false);
  assert.equal(colony.deathsByCause.starvation, 1, 'starving death should be bucketed as starvation');
});

test('dead ants are removed from colony during update', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('dead-removal');
  const colony = new Colony(world, rng, 5);
  const config = createTestConfig();
  config.antCap = 5;

  colony.foodStored = 0;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);

  // Kill two ants
  colony.ants[0].alive = false;
  colony.ants[2].alive = false;

  colony.update(config);

  assert.equal(colony.ants.length, 3, 'Dead ants should be removed');
  assert.ok(colony.ants.every((ant) => ant.alive), 'All remaining ants should be alive');
});

// --- Food Deposit ---

test('depositFoodFromAnt stores food and clears ant carrying', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('deposit-test');
  const colony = new Colony(world, rng, 1);

  const ant = colony.ants[0];
  ant.carrying = { type: 'food', pelletId: 'p1', pelletNutrition: 15 };
  ant.carryingType = 'food';

  const foodBefore = colony.foodStored;
  const hungerBefore = ant.hunger;
  const result = colony.depositFoodFromAnt(ant, null);

  assert.ok(result);
  assert.equal(ant.carrying, null);
  assert.equal(ant.carryingType, 'none');
  assert.equal((colony.foodStored - foodBefore) + (ant.hunger - hungerBefore), 15);
  assert.equal(colony.nestFoodPellets.length, 1);
});

test('depositFoodFromAnt returns false for ant not carrying food', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('no-deposit');
  const colony = new Colony(world, rng, 1);

  const ant = colony.ants[0];
  ant.carrying = null;

  const result = colony.depositFoodFromAnt(ant, null);
  assert.equal(result, false);
});

// --- Food Store ---

test('consumeFromStore reduces stored food correctly', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('consume-test');
  const colony = new Colony(world, rng, 0);
  colony.foodStored = 50;

  const consumed = colony.consumeFromStore(10);

  assert.equal(consumed, 10);
  assert.equal(colony.foodStored, 40);
});

test('consumeFromStore caps at available food', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('consume-cap');
  const colony = new Colony(world, rng, 0);
  colony.foodStored = 3;

  const consumed = colony.consumeFromStore(10);

  assert.equal(consumed, 3);
  assert.equal(colony.foodStored, 0);
});

test('consumeFromStore returns 0 for empty store', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('empty-store');
  const colony = new Colony(world, rng, 0);
  colony.foodStored = 0;

  assert.equal(colony.consumeFromStore(5), 0);
});

test('getTotalStoredFood returns the canonical foodStored, not the pellet ledger', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('food-ledger-total');
  const colony = new Colony(world, rng, 0);

  colony.foodStored = 10;
  colony.nestFoodPellets = [{ x: world.nestX, y: world.nestY + 2, amount: 6 }];
  assert.equal(colony.getTotalStoredFood(), 10, 'returns foodStored, not max');

  // foodStored is canonical even when the pellet ledger has drifted above it
  // (e.g. after egg-laying deducts from foodStored but not pellets). The getter
  // reports the true spendable total, not the inflated pellet sum.
  colony.foodStored = 4;
  colony.nestFoodPellets = [{ x: world.nestX, y: world.nestY + 2, amount: 7 }];
  assert.equal(colony.getTotalStoredFood(), 4, 'canonical foodStored wins over a drifted pellet ledger');
});

// --- Nearest Entrance ---

test('nearestEntrance returns closest entrance', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('entrance-test');
  const colony = new Colony(world, rng, 0);

  colony.setNestEntrances([
    { id: 'e1', x: 10, y: 10, radius: 2 },
    { id: 'e2', x: 50, y: 50, radius: 2 },
  ]);

  const nearest = colony.nearestEntrance(12, 12);
  assert.equal(nearest.id, 'e1');

  const nearest2 = colony.nearestEntrance(48, 48);
  assert.equal(nearest2.id, 'e2');
});

test('nearestEntrance returns null when no entrances', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('no-entrance');
  const colony = new Colony(world, rng, 0);
  colony.setNestEntrances([]);

  assert.equal(colony.nearestEntrance(5, 5), null);
});

// --- Pellet Search ---

test('findVisiblePellet finds nearest pellet within radius', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('vis-pellet');
  const colony = new Colony(world, rng, 0);

  colony.setSurfaceFoodPellets([
    { id: 'p1', x: 10, y: 10, nutrition: 25, takenByAntId: null },
    { id: 'p2', x: 12, y: 10, nutrition: 25, takenByAntId: null },
  ]);

  const found = colony.findVisiblePellet(11, 10, 5);
  assert.ok(found);
  // Should find nearest (distance 1 vs distance 1 — either is fine)
  assert.ok(found.id === 'p1' || found.id === 'p2');
});

test('findVisiblePellet ignores taken pellets', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('taken-pellet');
  const colony = new Colony(world, rng, 0);

  colony.setSurfaceFoodPellets([
    { id: 'p1', x: 10, y: 10, nutrition: 25, takenByAntId: 'ant-123' },
  ]);

  const found = colony.findVisiblePellet(10, 10, 5);
  assert.equal(found, null);
});

test('findVisiblePellet returns null when no pellets in range', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('no-pellet');
  const colony = new Colony(world, rng, 0);

  colony.setSurfaceFoodPellets([
    { id: 'p1', x: 50, y: 50, nutrition: 25, takenByAntId: null },
  ]);

  const found = colony.findVisiblePellet(10, 10, 5);
  assert.equal(found, null);
});

// --- Serialization ---

test('colony serializes and deserializes round-trip', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('serialize-test');
  const colony = new Colony(world, rng, 10);
  colony.foodStored = 42;
  colony.deaths = 3;

  const data = colony.serialize();
  const restored = Colony.fromSerialized(world, new SeededRng('other'), data);

  assert.equal(restored.foodStored, 42);
  assert.equal(restored.deaths, 3);
  assert.equal(restored.ants.length, 10);
  assert.ok(restored.queen.alive);
});

test('id-derived miss-threshold offset follows the restored id, not the constructor id', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('offset-restore');
  const colony = new Colony(world, rng, 5);

  const data = colony.serialize();
  // A different rng makes the throwaway constructor ids diverge from the saved
  // ones, so a stale (constructor-derived) offset would be caught here.
  const restored = Colony.fromSerialized(world, new SeededRng('other'), data);

  for (let i = 0; i < restored.ants.length; i += 1) {
    const ant = restored.ants[i];
    assert.equal(ant.id, colony.ants[i].id, 'restored ant keeps its saved id');
    assert.equal(
      ant.surfaceSearchMissThresholdOffsetTicks,
      Ant.missThresholdOffsetFromId(ant.id),
      `offset for ${ant.id} must derive from the restored id`,
    );
    assert.equal(
      ant.surfaceSearchMissThresholdOffsetTicks,
      colony.ants[i].surfaceSearchMissThresholdOffsetTicks,
      'reloaded ant behaves like the uninterrupted one',
    );
  }
});

test('crowding accumulators survive serialization round-trip', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('crowding-serialize');
  const colony = new Colony(world, rng, 5);

  colony.larvaeCrowding = 0.42;
  colony.nestCrowding = 0.73;

  const data = colony.serialize();
  const restored = Colony.fromSerialized(world, new SeededRng('other'), data);

  assert.equal(restored.larvaeCrowding, 0.42);
  assert.equal(restored.nestCrowding, 0.73);
});

test('crowding accumulators clamp to [0,1] and default to 0 on restore', () => {
  const world = new World(64, 64);
  const restored = Colony.fromSerialized(world, new SeededRng('other'), {
    larvaeCrowding: 5,      // out of range → clamped to 1
    nestCrowding: undefined, // missing → 0
    ants: [],
  });

  assert.equal(restored.larvaeCrowding, 1);
  assert.equal(restored.nestCrowding, 0);
});

test('stepCounter survives serialization round-trip', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('step-serialize');
  const colony = new Colony(world, rng, 3);

  colony.ants[0].stepCounter = 42;
  colony.ants[1].stepCounter = 100;

  const data = colony.serialize();
  const restored = Colony.fromSerialized(world, new SeededRng('other'), data);

  assert.equal(restored.ants[0].stepCounter, 42);
  assert.equal(restored.ants[1].stepCounter, 100);
});

test('removePelletById removes correct pellet', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('remove-pellet');
  const colony = new Colony(world, rng, 0);

  colony.setSurfaceFoodPellets([
    { id: 'p1', x: 5, y: 5 },
    { id: 'p2', x: 10, y: 10 },
    { id: 'p3', x: 15, y: 15 },
  ]);

  colony.removePelletById('p2');

  assert.equal(colony.surfaceFoodPellets.length, 2);
  assert.ok(colony.surfaceFoodPellets.every((p) => p.id !== 'p2'));
});

// --- Queen Position ---

test('queen position is always below nestY', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('queen-pos');
  const colony = new Colony(world, rng, 0);

  assert.ok(colony.queen.y > world.nestY, 'Queen should be below nest surface');
});

test('syncQueenPositionToNest repositions queen', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('queen-sync');
  const colony = new Colony(world, rng, 0);

  const oldY = colony.queen.y;
  world.setNest(20, 20);
  colony.syncQueenPositionToNest(20, 20);

  assert.ok(colony.queen.y > 20, 'Queen should be below new nestY');
});

// --- Spatial Hash Grid (countAntsAt) ---

test('countAntsAt returns 0 when no ants present', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('grid-empty');
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  colony.update(config);

  assert.equal(colony.countAntsAt(10, 10), 0);
});

test('countAntsAt returns correct count after grid rebuild', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('grid-count');
  const colony = new Colony(world, rng, 5);

  // Place all ants at the same position
  for (const ant of colony.ants) {
    ant.x = 20;
    ant.y = 20;
  }
  // Manually rebuild the grid (update() would move ants)
  colony.rebuildAntGridFromAnts();

  assert.equal(colony.countAntsAt(20, 20), 5);
  assert.equal(colony.countAntsAt(10, 10), 0);
});

test('countAntsAt excludes dead ants', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('grid-dead');
  const colony = new Colony(world, rng, 3);

  for (const ant of colony.ants) {
    ant.x = 15;
    ant.y = 15;
  }
  colony.ants[0].alive = false;
  // Manually rebuild the grid
  colony.rebuildAntGridFromAnts();

  assert.equal(colony.countAntsAt(15, 15), 2);
});

// --- Nest Food Tile Set ---

test('chamber storage caps the stack on each tile', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('storage-stack'), 0);
  const point = colony.findNestFoodDropPoint();
  for (let i = 0; i < 4; i += 1) assert.equal(colony.depositPellet(1, point.x, point.y), 1);
  assert.equal(colony.isFoodStorageAvailable(point.x, point.y), false);
  assert.equal(colony.depositPellet(1, point.x, point.y), 1);
  assert.equal(colony.nestFoodPellets.filter(pellet => pellet.x === point.x && pellet.y === point.y).length, 4);
  const restored = Colony.fromSerialized(world, new SeededRng('storage-reload'), structuredClone(colony.serialize()));
  assert.equal(restored.isFoodStorageAvailable(point.x, point.y), false);
});

function storageCarrier(colony, rng, id) {
  const ant = new Ant(colony.homeX, colony.homeY + 4, rng, 'worker');
  ant.id = id;
  ant.carrying = { type: 'food', pelletId: id, pelletNutrition: 10 };
  ant.carryingType = 'food';
  colony.ants.push(ant);
  return ant;
}

test('carriers claim drop slots instead of racing for one tile', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('drop-claims');
  const colony = new Colony(world, rng, 0);
  const carriers = [0, 1, 2, 3, 4, 5].map((i) => storageCarrier(colony, rng, `c${i}`));
  const points = carriers.map((ant) => colony.claimNestFoodDropPoint(ant));
  assert.ok(points.every(Boolean));
  const perTile = new Map();
  for (const p of points) perTile.set(`${p.x},${p.y}`, (perTile.get(`${p.x},${p.y}`) ?? 0) + 1);
  assert.equal(perTile.size, 2, 'the nearest tile is packed first, then the next');
  assert.equal(Math.max(...perTile.values()), 4, 'no tile gets more claims than its 4 slots');
  carriers.forEach((ant, i) => assert.deepEqual(ant.carrying.dropPoint, points[i]));
});

test('a drop claim stays valid for its carrier and blocks a full tile for others', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('drop-claim-room');
  const colony = new Colony(world, rng, 0);
  const owner = storageCarrier(colony, rng, 'owner');
  const other = storageCarrier(colony, rng, 'other');
  const point = colony.claimNestFoodDropPoint(owner);
  for (let i = 0; i < 3; i += 1) colony.depositPellet(1, point.x, point.y);

  assert.equal(colony.isDropTargetValid(owner, point), true, '3 pellets + own claim still fits');
  assert.equal(colony.isDropTargetValid(other, point), false, '3 pellets + another claim is full');
  const otherPoint = colony.claimNestFoodDropPoint(other);
  assert.notDeepEqual(otherPoint, point);

  // Delivering releases the claim, so the last slot opens up again.
  assert.equal(colony.depositFoodFromAnt(owner, null, point), false, 'owner is not on the tile yet');
  owner.x = point.x; owner.y = point.y;
  assert.equal(colony.depositFoodFromAnt(owner, null, point), true);
  assert.equal(colony.isFoodStorageAvailable(point.x, point.y), false, 'tile is now at the 4-pellet cap');
});

test('a drop claim is saved with the cargo', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('drop-claim-save');
  const colony = new Colony(world, rng, 0);
  const ant = storageCarrier(colony, rng, 'keeper');
  const point = colony.claimNestFoodDropPoint(ant);
  const restored = Colony.fromSerialized(world, new SeededRng('drop-claim-reload'),
    JSON.parse(JSON.stringify(colony.serialize())));
  const carrier = restored.ants.find((a) => a.id === 'keeper');
  assert.deepEqual(carrier.carrying.dropPoint, point);
  assert.equal(restored.isDropTargetValid(carrier, point), true);
});

// --- Queen Safe Tile Search ---

test('queen safe tile is within search radius of nest', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('queen-safe');
  const colony = new Colony(world, rng, 0);

  const qx = colony.queen.x;
  const qy = colony.queen.y;
  assert.ok(Math.abs(qx - world.nestX) <= 30, 'Queen X should be within search radius');
  assert.ok(qy > world.nestY, 'Queen Y should be below nest');
  assert.ok(qy - world.nestY <= 30, 'Queen Y should be within search radius');
});

// --- Food conservation ---

test('depositFoodFromAnt keeps the ant cargo when the drop point cannot be resolved', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('deposit-leak-guard');
  const colony = new Colony(world, rng, 0);

  const ant = new Ant(world.nestX, world.nestY + 4, rng, 'worker');
  ant.carrying = { type: 'food', pelletId: 'p1', pelletNutrition: 30, pickupDistance: 5 };
  ant.carryingType = 'food';
  const dropPoint = { x: ant.x, y: ant.y };
  const foodBefore = colony.foodStored;

  // Force depositPellet's internal drop-point resolution to fail, simulating a
  // fully congested nest food area. The ant must NOT lose its cargo.
  colony.findNestFoodDropPoint = () => null;

  const ok = colony.depositFoodFromAnt(ant, null, dropPoint);
  assert.equal(ok, false, 'deposit should report failure');
  assert.equal(colony.foodStored, foodBefore, 'no phantom food should be added on failure');
  assert.equal(ant.carryingType, 'food', 'ant must keep its cargo to retry next tick');
  assert.equal(ant.carrying?.pelletNutrition, 30, 'cargo nutrition must be preserved');
});

// --- Queen succession (S7) ---

function killQueen(colony) {
  colony.queen.alive = false;
  colony.queen.health = 0;
  colony.queenDeaths = 1;
  colony._queenDeathCounter = colony._updateCounter;
}

test('queen succession promotes a healthy heir after the delay, consuming an ant + food', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('succession'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 50;
  config.queenSuccessionFoodCost = 60;
  colony.foodStored = 500;
  killQueen(colony);

  const antsBefore = colony.ants.length;
  let revived = false;
  for (let t = 0; t < 200 && !revived; t += 1) {
    colony.update(config);
    if (colony.queen.alive) revived = true;
  }

  assert.ok(revived, 'queen should be reborn after the succession delay');
  assert.equal(colony.queenSuccessions, 1, 'one succession recorded');
  assert.ok(colony.ants.length < antsBefore, 'an heir was consumed into the royal role');
  assert.ok(colony.foodStored <= 500 - 60, 'royal-jelly cost was paid');
  assert.ok(colony.queen.health > 0 && colony.queen.health <= colony.queen.healthMax, 'reborn queen has partial health');
});

test('queen succession does not fire before the delay elapses', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('succession-delay'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 100;
  config.queenSuccessionFoodCost = 0;
  colony.foodStored = 500;
  killQueen(colony);

  for (let t = 0; t < 40; t += 1) colony.update(config);
  assert.equal(colony.queen.alive, false, 'no early promotion before the delay');
  assert.equal(colony.queenSuccessions, 0);
});

test('queen succession delay continues across serialization', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('succession-save'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 50;
  config.queenSuccessionFoodCost = 0;
  killQueen(colony);

  for (let t = 0; t < 20; t += 1) colony.update(config);
  const snapshot = JSON.parse(JSON.stringify(colony.serialize()));
  const restored = Colony.fromSerialized(world, new SeededRng('succession-save-restored'), snapshot);

  for (let t = 0; t < 29; t += 1) restored.update(config);
  assert.equal(restored.queen.alive, false, 'restored succession must retain the remaining delay');

  restored.update(config);
  assert.equal(restored.queen.alive, true, 'succession should fire after 50 total dead-queen ticks');
  assert.equal(restored.queenSuccessions, 1);
});

test('queen succession waits when food is insufficient', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('succession-poor'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 10;
  config.queenSuccessionFoodCost = 100000; // unaffordable
  colony.foodStored = 50;
  killQueen(colony);

  for (let t = 0; t < 100; t += 1) colony.update(config);
  assert.equal(colony.queen.alive, false, 'cannot afford the royal-jelly cost → no succession');
  assert.equal(colony.queenSuccessions, 0);
});

test('queen succession waits when there is no eligible heir', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('succession-noheir'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 5;
  config.queenSuccessionFoodCost = 0;
  config.queenSuccessionMinHealthFraction = 0.5;
  colony.foodStored = 500;
  // Make every ant too unhealthy to inherit.
  for (const ant of colony.ants) ant.health = colony.queen.healthMax * 0.1;
  killQueen(colony);

  for (let t = 0; t < 50; t += 1) {
    colony.update(config);
    // keep ants pinned unhealthy so none qualifies
    for (const ant of colony.ants) ant.health = Math.min(ant.health, colony.queen.healthMax * 0.1);
  }
  assert.equal(colony.queen.alive, false, 'no healthy heir → queen stays dead');
  assert.equal(colony.queenSuccessions, 0);
});

// --- Food accounting canonical model (KNOWN_ISSUES #2) ---

test('food accounting: getTotalStoredFood returns the canonical foodStored', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('food-canon'), 10);
  assert.equal(colony.getTotalStoredFood(), colony.foodStored);
});

test('food accounting: consumeFromStore keeps foodStored == virtual + pellet ledger', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('food-invariant'), 10);

  const drift = () => Math.abs(
    colony.foodStored - (
      colony._virtualFoodStored
      + colony.getNestPelletNutritionTotal()
      + colony._foodLedgerAdjustment
    ),
  );
  assert.ok(drift() < 1e-6, 'invariant holds at construction (all virtual)');

  // Deposit physical pellets — both foodStored and the pellet ledger grow.
  colony.depositPellet(100, 48, 54);
  colony.depositPellet(80, 50, 55);
  assert.ok(drift() < 1e-6, 'invariant holds after deposits');

  // Small consume drains the virtual (bootstrap) reserve first.
  colony.consumeFromStore(50);
  assert.ok(drift() < 1e-6, 'invariant holds after a small consume (virtual)');

  // Drain most of the store so consumption reaches the physical pellets.
  colony.consumeFromStore(colony.foodStored - 10);
  assert.ok(drift() < 1e-6, 'invariant holds after consuming into physical pellets');
});

test('egg costs balance the food ledger without changing physical nest markers', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('egg-ledger'), 0);
  const config = createTestConfig();
  config.queenEggTicks = 1;
  config.queenEggFoodCost = 2;
  config.queenHungerDrain = 0;
  config.queenLayingStoreRatio = 0; // a 10-nutrition store would otherwise slow laying

  colony.foodStored = 0;
  colony._virtualFoodStored = 0;
  colony.depositPellet(10, world.nestX, world.nestY + 6);
  const pelletsBefore = structuredClone(colony.nestFoodPellets);
  const tilesBefore = new Map(colony._nestFoodTiles);

  colony.update(config);

  assert.equal(colony.foodStored, 8);
  assert.equal(colony._foodLedgerAdjustment, -2);
  assert.deepEqual(colony.nestFoodPellets, pelletsBefore, 'egg cost must not alter marker amounts or placement');
  assert.deepEqual(colony._nestFoodTiles, tilesBefore, 'egg cost must not free a future drop tile');
  assert.equal(
    colony.foodStored,
    colony._virtualFoodStored + colony.getNestPelletNutritionTotal() + colony._foodLedgerAdjustment,
  );
});

test('surface food vision respects walls without shortening the radius', () => {
  const world = new World(64, 64);
  const colony = new Colony(world, new SeededRng('wall-sight'), 0);
  const pellet = { id: 'wall-pellet', x: 27, y: 10, nutrition: 12 };
  colony.setSurfaceFoodPellets([pellet]);
  assert.equal(colony.findVisiblePellet(10, 10, 18), pellet);
  world.setTerrain(world.index(15, 10), TERRAIN.WALL);
  assert.equal(colony.findVisiblePellet(10, 10, 18), null);
  assert.equal(colony.countVisiblePellets(10, 10, 18), 0);
});

// Nurse reversion: nursing is age-based, so a colony whose young cohort died
// out had no nurses and every new egg was culled. Older workers in the nest
// now revert to nursing when they sense underfed brood and the store has food.
function agedBroodColony(seed, reversionTicks) {
  const world = new World(256, 256);
  const colony = new Colony(world, new SeededRng(seed), 12);
  const config = sanitizeTickConfig({
    ...getDefaultConfig(), nurseReversionUnderfedTicks: reversionTicks, queenEggTicks: 100,
  });
  colony.syncQueenPositionToNest();
  const tile = colony.findChamberTile(colony.queen.x, colony.queen.y);
  const workers = colony.ants.filter((ant) => ant.role === 'worker');
  for (const ant of workers) {
    ant.age = ant.maxAge * 0.7;  // past the nurse window: age focus is forage
    ant.x = tile.x;
    ant.y = tile.y;
  }
  colony.foodStored = 200;
  colony.queen.brood = 1;
  const larva = { stage: 1, progress: 0, x: tile.x, y: tile.y, eggNutrition: 0.8 };
  colony.larvae = [larva];
  return { colony, config, workers, larva };
}

test('older workers revert to nursing when brood starves with food in the store', () => {
  const { colony, config, workers, larva } = agedBroodColony('nurse-reversion', 40);
  assert.ok(workers.every((ant) => colony.workerFocusFor(ant) !== 'nurse'));
  let reverted = 0;
  for (let i = 0; i < 300; i += 1) {
    colony.update(config);
    reverted = Math.max(reverted, workers.filter((ant) => ant.alive && ant.workFocus === 'nurse').length);
  }
  assert.ok(reverted > 0, 'some older worker should take up nursing');
  assert.ok(colony.larvae.includes(larva), 'the larva should be fed and survive past the oophagy delay');
});

test('nurse reversion is off at 0 and the unfed larva is culled', () => {
  const { colony, config, workers, larva } = agedBroodColony('nurse-reversion', 0);
  for (let i = 0; i < 300; i += 1) {
    colony.update(config);
    assert.ok(workers.every((ant) => !ant.alive || ant.workFocus !== 'nurse'));
  }
  assert.ok(!colony.larvae.includes(larva), 'without reversion nobody feeds the larva');
});

test('no nurse reversion without food in the store or without brood', () => {
  for (const variant of ['empty-store', 'no-brood']) {
    const { colony, config, workers } = agedBroodColony(`nurse-reversion-${variant}`, 40);
    config.queenEggTicks = 100;
    if (variant === 'empty-store') colony.foodStored = 0;
    else { colony.larvae = []; colony.queen.brood = 0; colony.queen.hunger = 0; }
    for (let i = 0; i < 90; i += 1) {
      if (variant === 'empty-store') colony.foodStored = 0;
      colony.update(config);
      assert.ok(workers.every((ant) => !ant.alive || ant.workFocus !== 'nurse'), variant);
    }
  }
});

test('a reverted nurse keeps its flag across a save round-trip', () => {
  const { colony, workers } = agedBroodColony('nurse-reversion-save', 40);
  workers[0]._broodReversion = true;
  const saved = JSON.parse(JSON.stringify(colony.serialize()));
  const restored = Colony.fromSerialized(new World(256, 256), new SeededRng('nurse-reversion-save'), saved);
  const ant = restored.ants.find((a) => a.id === workers[0].id);
  assert.equal(ant._broodReversion, true);
  assert.ok(restored.ants.filter((a) => a._broodReversion).length === 1);
});

test('a reverted nurse returns to its job once nearby brood is fed', () => {
  const { colony, config, workers, larva } = agedBroodColony('nurse-reversion-release', 40);
  const ant = workers[0];
  ant._broodReversion = true;
  larva.nutrition = 10;  // brood in range, but it has food to eat this tick
  colony.update(config);
  assert.equal(ant._broodReversion, false);
  assert.notEqual(ant.workFocus, 'nurse');
});

// Famine foraging: dig-focus workers used to keep digging while the store sat
// empty, because specialists only foraged when personally starving. Below
// diggerFamineStoreRatio × store target they now head out to forage.
function famineDiggerColony(seed, ratio, store) {
  const world = new World(256, 256);
  const colony = new Colony(world, new SeededRng(seed), 12);
  const config = sanitizeTickConfig({ ...getDefaultConfig(), diggerFamineStoreRatio: ratio });
  colony.syncQueenPositionToNest();
  const tile = colony.findChamberTile(colony.queen.x, colony.queen.y);
  const workers = colony.ants.filter((ant) => ant.role === 'worker');
  const probe = workers[0];
  let digAge = null;
  for (let f = 0; f <= 1 && digAge === null; f += 0.01) {
    probe.age = probe.maxAge * f;
    if (colony.workerFocusFor(probe) === 'dig') digAge = f;
  }
  assert.notEqual(digAge, null, 'some age should map to dig focus');
  for (const ant of workers) {
    ant.age = ant.maxAge * digAge;
    ant.workFocus = 'dig';
    ant.hunger = ant.hungerMax;
    ant.x = tile.x;
    ant.y = tile.y;
  }
  colony.foodStored = store;
  return { colony, config, workers };
}

function foragingDiggerTicks(seed, ratio, store) {
  const { colony, config, workers } = famineDiggerColony(seed, ratio, store);
  let foragingTicks = 0;
  for (let i = 0; i < 300; i += 1) {
    colony.update(config);
    for (const ant of workers) {
      if (ant.alive && ant.workFocus === 'dig' && ant.state.startsWith('FORAGE')) foragingTicks += 1;
    }
  }
  return foragingTicks;
}

test('fed diggers go out to forage while the store is empty', () => {
  assert.ok(foragingDiggerTicks('digger-famine', 0.25, 0) > 0, 'diggers should switch to foraging');
});

test('diggers keep digging at ratio 0 or with food in the store', () => {
  assert.equal(foragingDiggerTicks('digger-famine', 0, 0), 0, 'ratio 0 disables famine foraging');
  assert.equal(foragingDiggerTicks('digger-famine', 0.25, 10000), 0, 'a stocked store keeps diggers digging');
});

// --- Breeder lifecycle (v0.77.0) ---

function addBreeder(colony, x, y) {
  const breeder = new Ant(x, y, colony.rng, 'breeder');
  breeder.colonyId = colony.id;
  breeder.hunger = breeder.hungerMax;
  breeder.health = breeder.healthMax;
  colony.ants.push(breeder);
  colony.rebuildAntGridFromAnts();
  return breeder;
}

test('breeders stay in the nest, eat from the store and never work', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('breeder-resident'), 0);
  const config = createTestConfig();
  colony.foodStored = 2000;
  const breeder = addBreeder(colony, colony.queen.x, colony.queen.y);
  breeder.hunger = breeder.hungerMax * 0.3; // hungry enough to eat
  const storeBefore = colony.foodStored;

  for (let t = 0; t < 1500; t += 1) {
    colony.update(config);
    assert.equal(breeder.alive, true, `breeder died at tick ${t}`);
    assert.equal(world.isUndergroundTile(breeder.x, breeder.y), true, `breeder left the nest at tick ${t}`);
    assert.equal(breeder.carrying?.type ?? null, null, 'breeders never carry');
    assert.ok(['BREEDER_REST', 'BREEDER_RETURN'].includes(breeder.state), `unexpected state ${breeder.state}`);
  }
  // 1500 ticks of idle drain (~45 hunger) would starve her from 30% unfed.
  assert.ok(colony.foodStored < storeBefore, 'breeder fed from the nest store');
  assert.ok(breeder.hunger > breeder.hungerMax * 0.3, 'breeder stays fed');
  assert.ok(breeder.health > breeder.healthMax * 0.9, 'breeder pays no work health drain');
});

test('a fed breeder in the nest succeeds the queen before any worker', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('breeder-succession'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 150;
  config.queenSuccessionFoodCost = 60;
  config.queenSuccessionBreederDelayTicks = 30;
  config.queenSuccessionBreederFoodCost = 20;
  colony.foodStored = 500;
  const breeder = addBreeder(colony, colony.queen.x, colony.queen.y);
  killQueen(colony);

  let revivedAt = -1;
  for (let t = 0; t < 120 && revivedAt < 0; t += 1) {
    colony.update(config);
    if (colony.queen.alive) revivedAt = t;
  }

  assert.ok(revivedAt >= 0 && revivedAt < 150, `breeder heir revived the queen early (tick ${revivedAt})`);
  assert.equal(colony.queenSuccessions, 1);
  assert.equal(colony.breederSuccessions, 1);
  assert.equal(colony.ants.includes(breeder), false, 'the breeder became the queen');
  assert.equal(colony.ants.some((ant) => ant.role === 'breeder'), false);
  assert.ok(colony.queen.health >= colony.queen.healthMax * 0.9 - 1e-6, 'breeder heir arrives fitter than a worker heir');
});

test('a breeder heir arrives fully fed and lays on her first tick; a worker heir does not', () => {
  const run = (withBreeder) => {
    const world = new World(96, 96);
    world.setNest(48, 48);
    const colony = new Colony(world, new SeededRng('breeder-heir-edge'), 20);
    const config = createTestConfig();
    config.queenSuccessionDelayTicks = 40;
    config.queenSuccessionFoodCost = 20;
    config.queenSuccessionBreederDelayTicks = 10;
    config.queenSuccessionBreederFoodCost = 20;
    colony.foodStored = 500;
    if (withBreeder) addBreeder(colony, colony.queen.x, colony.queen.y);
    killQueen(colony);
    colony.larvae = [];
    colony.queen.brood = 0;
    for (let t = 0; t < 60; t += 1) {
      const eggsBefore = colony.queen.eggsLaid;
      colony.update(config);
      if (colony.queen.alive) {
        return { colony, eggsOnRevival: colony.queen.eggsLaid - eggsBefore };
      }
    }
    throw new Error('queen never revived');
  };

  const bred = run(true);
  assert.equal(bred.colony.breederSuccessions, 1);
  assert.equal(bred.eggsOnRevival, 1, 'breeder heir lays her first egg on the revival tick');
  assert.ok(bred.colony.queen.hunger >= bred.colony.queen.hungerMax * 0.99, 'breeder heir arrives fully fed');

  const worker = run(false);
  assert.equal(worker.colony.breederSuccessions, 0);
  assert.equal(worker.eggsOnRevival, 0, 'worker heir starts her egg cycle from zero');
  assert.ok(worker.colony.queen.hunger <= worker.colony.queen.hungerMax * 0.8 + 1e-6, 'worker restore stays at 0.8 hunger (v0.82.0)');
  assert.ok(worker.colony.queen.hunger < bred.colony.queen.hunger, 'worker heir arrives less fed than a breeder heir');
  assert.ok(Math.abs(worker.colony.queen.health - worker.colony.queen.healthMax * 0.9) < worker.colony.queen.healthMax * 0.02,
    'worker restore is 0.9 health (v0.82.0)');
});

test('worker succession remains the fallback when no breeder is available', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('breeder-fallback'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 60;
  config.queenSuccessionFoodCost = 0;
  config.queenSuccessionBreederDelayTicks = 5;
  colony.foodStored = 500;
  killQueen(colony);

  for (let t = 0; t < 59; t += 1) colony.update(config);
  assert.equal(colony.queen.alive, false, 'no breeder → wait for the worker delay');
  colony.update(config);
  assert.equal(colony.queen.alive, true);
  assert.equal(colony.breederSuccessions, 0);
});

// ── Queen mortality (v0.79.0): starvation and old age ────────────────────────

function isolatedQueenColony(seed) {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng(seed), 0);
  colony.ants = [];
  colony.rebuildAntGridFromAnts();
  colony.larvae = [];
  return colony;
}

test('an unfed queen starves to death at default config (~12,000 ticks of reserves)', () => {
  const colony = isolatedQueenColony('queen-starves');
  const config = sanitizeTickConfig(getDefaultConfig());
  colony.foodStored = 0; // no store, no workers → no couriers, no succession heir
  let diedAt = null;
  for (let t = 1; t <= 14000 && diedAt == null; t += 1) {
    colony.update(config);
    if (!colony.queen.alive) diedAt = t;
  }
  assert.ok(diedAt != null, 'queen must be able to die of hunger');
  // 100 hunger / (0.25/30 per tick) = 12,000 ticks, then 100 health / (7/30) ≈ 429.
  assert.ok(diedAt > 11000 && diedAt < 12600, `starved at tick ${diedAt}`);
  assert.equal(colony.queenDeaths, 1);
  assert.deepEqual(colony.queenDeathsByCause, { starvation: 1, oldAge: 0, other: 0 });
});

test('a well-fed queen dies of old age by queenLifespanTicks, and food cannot heal senescence', () => {
  const colony = isolatedQueenColony('queen-old-age');
  const config = sanitizeTickConfig({ ...getDefaultConfig(), queenLifespanTicks: 10000 });
  colony.foodStored = 1e6;
  colony.queen.age = 7900;
  assert.equal(colony.isQueenSenescent(config), false, 'not senescent before 80% of lifespan');
  let diedAge = null;
  for (let t = 0; t < 3000 && diedAge == null; t += 1) {
    colony.queen.hunger = colony.queen.hungerMax; // kept fully fed throughout
    colony.update(config);
    if (!colony.queen.alive) diedAge = colony.queen.age;
    if (colony.queen.alive && colony.queen.age === 9000) {
      assert.equal(colony.isQueenSenescent(config), true);
      const before = colony.queen.health;
      colony.feedQueen(50, config);
      assert.equal(colony.queen.health, before, 'feeding does not heal a senescent queen');
    }
  }
  assert.ok(diedAge != null, 'queen must be able to die of old age');
  assert.ok(diedAge > 9000 && diedAge <= 10000, `died of old age at ${diedAge}`);
  assert.deepEqual(colony.queenDeathsByCause, { starvation: 0, oldAge: 1, other: 0 });
});

test('a fed queen does not age out early: default lifespan is 30x a worker', () => {
  const config = sanitizeTickConfig(getDefaultConfig());
  assert.equal(config.queenLifespanTicks, 210000);
  const colony = isolatedQueenColony('queen-young');
  colony.queen.age = Math.floor(config.queenLifespanTicks * 0.8) - 1;
  assert.equal(colony.isQueenSenescent(config), false);
  colony.queen.age += 2;
  assert.equal(colony.isQueenSenescent(config), true);
  assert.equal(colony.isQueenSenescent({ ...config, queenLifespanTicks: 0 }), false, '0 = ageless');
});

test('an heir starts young, and queen age and death causes survive save/load', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('queen-age-heir'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 5;
  config.queenSuccessionFoodCost = 0;
  colony.foodStored = 500;
  colony.queen.age = 50000;
  killQueen(colony);
  colony.queenDeathsByCause.oldAge = 1;
  for (let t = 0; t < 10 && !colony.queen.alive; t += 1) colony.update(config);
  assert.equal(colony.queen.alive, true);
  assert.ok(colony.queen.age <= 1, `heir age ${colony.queen.age}`);

  colony.queen.age = 1234;
  const restored = Colony.fromSerialized(world, new SeededRng('queen-age-heir'), JSON.parse(JSON.stringify(colony.serialize())));
  assert.equal(restored.queen.age, 1234);
  assert.deepEqual(restored.queenDeathsByCause, { starvation: 0, oldAge: 1, other: 0 });
});

test('worker heir arrives at the configured restore fractions (v0.81.0)', () => {
  for (const [h, g] of [[0.7, 0.6], [0.9, 0.8]]) {
    const world = new World(96, 96);
    world.setNest(48, 48);
    const colony = new Colony(world, new SeededRng('heir-restore'), 20);
    const config = createTestConfig();
    config.queenSuccessionDelayTicks = 5;
    config.queenSuccessionFoodCost = 0;
    config.queenSuccessionHeirHealthFraction = h;
    config.queenSuccessionHeirHungerFraction = g;
    colony.foodStored = 500;
    colony.larvae = [];
    colony.queen.brood = 0;
    killQueen(colony);
    for (let t = 0; t < 20 && !colony.queen.alive; t += 1) colony.update(config);
    assert.equal(colony.queen.alive, true);
    assert.equal(colony.breederSuccessions, 0, 'a worker, not a breeder, succeeded');
    const hf = colony.queen.health / colony.queen.healthMax;
    const gf = colony.queen.hunger / colony.queen.hungerMax;
    assert.ok(Math.abs(hf - h) < 0.03, `health ${hf} near ${h}`);
    assert.ok(Math.abs(gf - g) < 0.03, `hunger ${gf} near ${g}`);
  }
});

test('default worker heir arrives at 0.9 health / 0.8 hunger (v0.82.0)', async () => {
  const { getDefaultConfig } = await import('../src/ui/params.js');
  const { sanitizeTickConfig } = await import('../src/sim/core/SimulationTypes.js');
  const d = getDefaultConfig();
  assert.equal(d.queenSuccessionHeirHealthFraction, 0.9);
  assert.equal(d.queenSuccessionHeirHungerFraction, 0.8);
  const s = sanitizeTickConfig({});
  assert.equal(s.queenSuccessionHeirHealthFraction, 0.9);
  assert.equal(s.queenSuccessionHeirHungerFraction, 0.8);
});

test('queen succession never promotes an ant locked in a duel', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('succession-duel'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 0;
  config.queenSuccessionFoodCost = 0;
  colony.ants = colony.ants.filter((ant) => ant.role === 'worker');
  for (const ant of colony.ants) ant.health = ant.healthMax;
  // Every worker but the last is fighting; only the last may succeed.
  for (const ant of colony.ants.slice(0, -1)) ant.inDuel = true;
  const free = colony.ants.at(-1);
  colony.foodStored = 500;
  killQueen(colony);

  // The free worker may need to walk to the chamber first (v0.91.0).
  for (let t = 0; t < 700 && !colony.queen.alive; t += 1) colony.update(config);

  assert.equal(colony.queen.alive, true, 'a free worker should still succeed');
  assert.equal(colony.ants.includes(free), false, 'the free worker became the queen');
  assert.ok(colony.ants.filter((ant) => ant.inDuel).length === colony.ants.length,
    'every dueling worker stays in the colony');
});

test('consumeFromStore keeps the food ledger identity when pellets run out', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('ledger-adjustment'), 4);
  const gap = () => colony.foodStored - colony._virtualFoodStored
    - colony.getNestPelletNutritionTotal() - colony._foodLedgerAdjustment;
  colony.consumeFromStore(colony._virtualFoodStored);
  // Non-pellet food (e.g. recycled nutrition) sits in the adjustment ledger.
  colony.foodStored += 30;
  colony._foodLedgerAdjustment += 30;
  assert.equal(gap(), 0);

  const consumed = colony.consumeFromStore(20);

  assert.equal(consumed, 20);
  assert.ok(Math.abs(gap()) < 1e-9, `ledger drifted by ${gap()}`);
});

test('discardNestFoodPellets keeps stored food and the ledger identity', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('discard-pellets'), 4);
  const point = colony.getNestFoodDropPoint();
  colony.depositPellet(12, point.x, point.y);
  colony.depositPellet(8, point.x, point.y);
  const stored = colony.foodStored;
  assert.ok(colony.nestFoodPellets.length > 0);

  colony.discardNestFoodPellets();

  assert.equal(colony.nestFoodPellets.length, 0);
  assert.equal(colony.getNestFoodStackCount?.(point.x, point.y) ?? 0, 0);
  assert.equal(colony.foodStored, stored, 'stored food is kept');
  const gap = colony.foodStored - colony._virtualFoodStored
    - colony.getNestPelletNutritionTotal() - colony._foodLedgerAdjustment;
  assert.ok(Math.abs(gap) < 1e-9, `ledger drifted by ${gap}`);
});

test('queen begging only recruits couriers within queenBeggingRadius (v0.90.0)', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('begging-radius'), 20);
  const config = createTestConfig();
  colony.queen.hunger = 0;
  colony.queen.health = colony.queen.healthMax * 0.4;
  colony.foodStored = 100;
  const workers = colony.ants.filter((a) => a.role === 'worker');
  assert.ok(workers.length >= 2);
  // All workers far from the queen: nobody is assigned.
  workers.forEach((a, i) => { a.x = colony.queen.x + 30 + i; a.y = colony.queen.y; });
  colony.update(config);
  assert.equal(colony.queen.foodCourierAntId, null, 'no worker inside the begging radius');
  // Move one worker next to the queen: it answers.
  workers[1].x = colony.queen.x + 3; workers[1].y = colony.queen.y;
  colony.update(config);
  assert.equal(colony.queen.foodCourierAntId, workers[1].id);
});

test('succession heir is the worker nearest the chamber by walking distance and walks there (v0.91.0)', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('heir-walk'), 20);
  const config = createTestConfig();
  config.queenSuccessionDelayTicks = 10;
  config.queenSuccessionFoodCost = 20;
  colony.foodStored = 500;
  for (let t = 0; t < 400; t += 1) colony.update(config); // let the nest settle
  const underground = colony.ants.filter((a) => a.role === 'worker' && world.isUndergroundTile(a.x, a.y) && !a.carrying);
  assert.ok(underground.length > 2);
  // Push one worker far from the chamber; the heir must not be it.
  killQueen(colony);
  const field = colony.getNestDestinationField(Math.round(colony.queen.x), Math.round(colony.queen.y));
  let expected = null;
  let best = Infinity;
  for (const a of underground) {
    const d = field.distanceAt(Math.round(a.x), Math.round(a.y));
    if (d >= 0 && d < best) { best = d; expected = a; }
  }
  assert.ok(expected, 'a reachable worker exists');
  let heirId = null;
  let revived = false;
  for (let t = 0; t < 700 && !revived; t += 1) {
    colony.update(config);
    if (heirId == null && colony.queenHeirId != null) heirId = colony.queenHeirId;
    revived = colony.queen.alive;
  }
  assert.ok(revived, 'the heir took the throne');
  assert.equal(colony.queenHeirId, null);
  assert.equal(colony.ants.some((a) => a.id === expected.id), false, 'nearest worker was consumed into the queen');
  if (heirId != null) assert.equal(heirId, expected.id, 'the nearest worker was chosen');
});

test('stray larvae wait for a nurse and only teleport after the timeout (v0.92.0)', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('stray-larva'), 20);
  const config = createTestConfig();
  config.strayLarvaTimeoutTicks = 10;
  config.broodGestationSeconds = 100000;
  colony.foodStored = 500;
  for (let t = 0; t < 50; t += 1) colony.update(config);
  let tunnel = null;
  for (let i = 0; i < world.size && !tunnel; i += 1) {
    const x = i % world.width;
    const y = Math.floor(i / world.width);
    if (world.terrain[i] === TERRAIN.TUNNEL && world.isUndergroundTile(x, y) && !colony.isChamberTile(x, y)) tunnel = { x, y };
  }
  assert.ok(tunnel, 'test world has an underground tunnel tile');
  colony.ants = colony.ants.filter((a) => a.role !== 'worker'); // nobody to carry
  const larva = { stage: 1, progress: 0, x: tunnel.x, y: tunnel.y };
  colony.larvae.push(larva);
  colony.queen.brood = colony.larvae.length;
  for (let t = 0; t < 6; t += 1) colony.update(config);
  assert.deepEqual([larva.x, larva.y], [tunnel.x, tunnel.y], 'larva stays put before the timeout');
  for (let t = 0; t < 8; t += 1) colony.update(config);
  assert.ok(colony.larvae.includes(larva), `larva alive: ${JSON.stringify(larva)}`);
  assert.ok(colony.isChamberTile(larva.x, larva.y), 'fallback teleports it into the chamber after the timeout');
});

test('a nurse carries a stray tunnel larva back to the chamber (v0.92.0)', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('stray-carry'), 30);
  const config = createTestConfig();
  config.strayLarvaTimeoutTicks = 100000; // no teleport fallback
  config.broodGestationSeconds = 100000;
  colony.foodStored = 500;
  for (let t = 0; t < 50; t += 1) colony.update(config);
  let tunnel = null;
  for (let i = 0; i < world.size && !tunnel; i += 1) {
    const x = i % world.width;
    const y = Math.floor(i / world.width);
    if (world.terrain[i] === TERRAIN.TUNNEL && world.isUndergroundTile(x, y) && !colony.isChamberTile(x, y)) tunnel = { x, y };
  }
  const larva = { stage: 1, progress: 0, x: tunnel.x, y: tunnel.y, nutrition: 50 };
  colony.larvae.push(larva);
  colony.queen.brood = colony.larvae.length;
  let home = false;
  for (let t = 0; t < 1500 && !home; t += 1) {
    colony.update(config);
    home = colony.isChamberTile(larva.x, larva.y) && larva.carriedBy == null;
  }
  assert.ok(home, 'larva was carried to the chamber by a nurse');
});

test('an alarm near the mouth sends a few nest workers out as defenders (v0.94.0)', () => {
  const world = new World(96, 96);
  world.setNest(48, 48);
  const colony = new Colony(world, new SeededRng('defenders'), 30);
  const config = createTestConfig();
  config.combatEngageChance = 0.25;
  config.combatDefenderChance = 1;
  colony.foodStored = 500;
  for (let t = 0; t < 100; t += 1) colony.update(config);
  colony.setNestEntrances([{ x: 48, y: world.nestY }]);
  const mouth = colony.nestEntrances[0];
  assert.ok(mouth, 'colony has an entrance');
  // Park three idle nest workers just under the mouth.
  const candidates = colony.ants.filter((a) => a.role === 'worker' && world.isUndergroundTile(a.x, a.y));
  assert.ok(candidates.length >= 5);
  const noAlarm = colony.ants.filter((a) => a._defenderUntil > a.stepCounter).length;
  assert.equal(noAlarm, 0);
  for (const a of candidates) { a.workFocus = 'nurse'; a.x = mouth.x; a.y = mouth.y + 2; a.health = a.healthMax; a.carrying = null; }
  world.depositCombatAlarm(mouth.x + 3, mouth.y - 2, 45);
  colony.update(config);
  const defending = colony.ants.filter((a) => a._defenderUntil > a.stepCounter);
  assert.equal(defending.length, 3, 'capped at combatDefenderMax');
  assert.ok(defending.every((a) => a.workFocus === 'forage'), 'defenders use the forager exit');
  // Far alarm: nobody new is called.
  const c2 = new Colony(world, new SeededRng('defenders2'), 30);
  world.combatAlarms.length = 0;
  world.depositCombatAlarm(mouth.x + 30, mouth.y, 45);
  for (const a of colony.ants) a._defenderUntil = 0;
  colony.update(config);
  assert.equal(colony.ants.filter((a) => a._defenderUntil > a.stepCounter).length, 0);
  assert.ok(c2);
});

function feedPair(y, seed, tunnel = true) {
  const world = new World(64, 64);
  const rng = new SeededRng(seed);
  const colony = new Colony(world, rng, 0);
  const config = createTestConfig();
  config.trophallaxisRate = 30;
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);
  pinAntsInPlace(world, 20, y, [{ x: 21, y }]);
  pinAntsInPlace(world, 21, y, [{ x: 20, y }]);
  if (tunnel) for (const x of [20, 21]) world.terrain[world.index(x, y)] = TERRAIN.TUNNEL;
  colony.ants = [];
  const recipient = new Ant(20, y, rng, 'worker');
  const donor = new Ant(21, y, rng, 'worker');
  recipient.hunger = 10;
  donor.hunger = 90;
  colony.ants.push(recipient, donor);
  return { world, colony, config, recipient, donor };
}

test('underground trophallaxis holds both ants face to face for 3-5 ticks, then a cooldown (v0.97.0)', () => {
  const probe = new World(64, 64);
  const y = probe.nestY + 12;
  const { world, colony, config, recipient, donor } = feedPair(y, 'feed-hold');
  assert.ok(world.isUndergroundTile(20, y));
  let held = 0;
  for (let t = 0; t < 12; t += 1) {
    colony.update(config);
    recipient.hunger = Math.min(recipient.hunger, 10); donor.hunger = Math.max(donor.hunger, 90);
    if (donor._feedHoldLeft > 0 && recipient._feedHoldLeft > 0) held += 1;
  }
  assert.ok(held >= 3 && held <= 5, `hold lasts 3-5 ticks (${held})`);
  assert.equal(donor._feedHoldLeft, 0);
  assert.ok(donor._feedCooldown > 0, 'cooldown follows the hold');
});

test('transfers continue during a hold; surface feeding never holds (v0.97.0)', () => {
  const probe = new World(64, 64);
  const under = feedPair(probe.nestY + 12, 'feed-flow');
  under.colony.update(under.config);
  assert.ok(under.recipient._feedHoldLeft > 0);
  const before = under.recipient.hunger;
  const { x, y } = under.recipient;
  under.colony.update(under.config);
  assert.ok(under.recipient.hunger > before, 'transfer continues while held');
  assert.deepEqual({ x: under.recipient.x, y: under.recipient.y }, { x, y }, 'held ant did not move');

  const surface = feedPair(probe.nestY - 6, 'feed-surface', false);
  for (let t = 0; t < 5; t += 1) surface.colony.update(surface.config);
  assert.ok(!(surface.recipient._feedHoldLeft > 0) && !(surface.donor._feedHoldLeft > 0));
});

test('exclusive food contacts allow a donor to serve one recipient and exclude locked ants', () => {
  const world = new World(64, 64);
  const rng = new SeededRng('exclusive-contact');
  const colony = new Colony(world, rng, 0);
  const config = { ...createTestConfig(), trophallaxisRate: 30, exclusiveFoodContacts: 1 };
  colony.setNestEntrances([]);
  colony.setSurfaceFoodPellets([]);
  pinAntsInPlace(world, 20, 20);
  const donor = new Ant(20, 20, rng, 'worker');
  const recipients = [new Ant(20, 20, rng, 'worker'), new Ant(20, 20, rng, 'worker')];
  donor.hunger = 90;
  for (const recipient of recipients) recipient.hunger = 10;
  colony.ants = [...recipients, donor];
  colony.update(config);
  assert.equal(recipients.filter(a => a.hunger > 10).length, 1);
  donor.inDuel = true;
  donor.hunger = 90;
  for (const recipient of recipients) recipient.hunger = 10;
  colony.update(config);
  assert.ok(recipients.every(a => a.hunger <= 10));
});
