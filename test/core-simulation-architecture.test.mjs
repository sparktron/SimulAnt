import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { TERRAIN } from '../src/sim/world.js';
import { Ant } from '../src/sim/ant.js';
import { Colony } from '../src/sim/colony.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig, parameterDefinitions } from '../src/ui/params.js';

function createConfig() {
  return {
    tickSeconds: 1 / 30,
    antCap: 400,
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
    queenHealthRecoveryPerNutrition: 0.25,
    queenFoodRequestHealthThreshold: 0.5,
    queenFoodRequestClearThreshold: 0.8,
    queenCourierPickupNutrition: 6,
    broodFoodDrainRate: 0.12,
    broodGestationSeconds: 8,
    workerEatNutrition: 25,
    starvationRecoveryHealth: 5,
    healthDrainRate: 10,
    healthRegenRate: 1,
    healthWorkIdleDrainRate: 0.2,
    healthWorkMoveDrainRate: 0.5,
    healthWorkCarryDrainRate: 0.3,
    healthWorkFightDrainRate: 1.2,
    healthEatRecoveryRate: 0.45,
    workerEmergencyEatNutrition: 35,
    carryingHungerDrainRate: 1.5,
    fightingHungerDrainRate: 3,
    soldierSpawnChance: 0.2,
    foodVisionRadius: 7,
    surfaceFoodSearchMaxMissTicks: 90,
    surfaceReturnToNestHungerThreshold: 0.65,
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
    homeScentBaseWeight: 0.35,
    homeScentSearchStateScale: 0.3,
    homeScentReturnStateScale: 1.15,
    homeScentFalloffStartDist: 10,
    homeScentFalloffEndDist: 80,
    homeScentMinFalloff: 0.2,
    homeScentMaxContributionPerStep: 1.2,
    homeTieBiasScale: 0.003,
    foodTieBiasScale: 0.01,
    debugSteeringContributions: false,
    debugSteeringLogIntervalTicks: 30,
    pheromoneMaxClamp: 10,
  };
}



test('deterministic regression: same seed + config yields identical snapshot', () => {
  const config = createConfig();
  const runA = new SimulationCore('determinism-seed');
  const runB = new SimulationCore('determinism-seed');

  for (let i = 0; i < 40; i += 1) {
    runA.update(config);
    runB.update(config);
  }

  const snapshotA = runA.serialize({});
  const snapshotB = runB.serialize({});

  assert.deepEqual(snapshotA, snapshotB);
});

test('patch-local model exposes typed terrain/pheromone/food state', () => {
  const sim = new SimulationCore('patch-model-seed');
  const x = sim.world.nestX;
  const y = sim.world.nestY;

  const patch = sim.getPatchState(x, y);
  assert.equal(patch.x, x);
  assert.equal(patch.y, y);
  assert.equal(typeof patch.terrain.kind, 'string');
  assert.equal(typeof patch.terrain.passable, 'boolean');
  assert.equal(typeof patch.pheromones.toFood, 'number');
  assert.equal(typeof patch.food.pellets, 'number');
});

test('macro/micro integration: scheduler advances deterministic tick and keeps territory state stable', () => {
  const sim = new SimulationCore('macro-micro-seed');
  const config = createConfig();
  const before = sim.macroEngine.serialize();

  sim.update(config);
  sim.update(config);

  assert.equal(sim.tick, 2);
  assert.deepEqual(sim.macroEngine.serialize(), before);
});

test('tick config sanitization prevents invalid diffusion cadence values', () => {
  const sim = new SimulationCore('sanitization-seed');
  const config = createConfig();
  config.diffIntervalTicks = 0;

  assert.doesNotThrow(() => sim.update(config));
  assert.equal(sim.tick, 1);
});

test('macro home territory follows nest tool relocation', () => {
  const sim = new SimulationCore('macro-home-sync-seed');
  const targetX = sim.world.nestX + 10;
  const targetY = sim.world.nestY + 2;

  sim.applyTool('nest', targetX, targetY, 2);

  const home = sim.macroEngine.serialize().territories.find((territory) => territory.id === 'territory-home');
  assert.ok(home);
  assert.equal(home.centerX, targetX);
  assert.equal(home.centerY, targetY);
});

test('nest relocation also repositions queen marker state away from entrance', () => {
  const sim = new SimulationCore('queen-marker-sync-seed');
  const targetX = sim.world.nestX - 8;
  const targetY = sim.world.nestY + 1;

  sim.applyTool('nest', targetX, targetY, 2);

  assert.ok(sim.colony.isChamberTile(sim.colony.queen.x, sim.colony.queen.y));
  assert.ok(Math.abs(sim.colony.queen.x - targetX) <= 6);
  assert.equal(sim.nestEntrances[0].x, targetX);
  assert.equal(sim.nestEntrances[0].y, targetY);
});

test('queen stays in her chamber even when a deeper tunnel is available', () => {
  const sim = new SimulationCore('queen-safety');
  const queen = sim.colony.queen;
  const start = { x: queen.x, y: queen.y };
  for (let y = queen.y + 1; y < queen.y + 18; y += 1) {
    sim.world.setTerrain(sim.world.index(queen.x, y), TERRAIN.TUNNEL);
  }
  // She may amble around the royal chamber (v0.89.0) but never steps into
  // the tunnel or wanders off.
  for (let i = 0; i < 400; i += 1) {
    sim.update(createConfig());
    assert.equal(sim.world.terrain[sim.world.index(queen.x, queen.y)], TERRAIN.CHAMBER);
    assert.ok(Math.max(Math.abs(queen.x - start.x), Math.abs(queen.y - start.y)) <= 4);
  }
});

test('macro load sanitizes malformed saved territories and restores home territory', () => {
  const sim = new SimulationCore('macro-sanitize-seed');
  sim.macroEngine.loadFromSerialized({
    territories: [{ id: null }, { id: 'enemy', centerX: Infinity, centerY: NaN, owner: 123 }],
  });

  const territories = sim.macroEngine.serialize().territories;
  const home = territories.find((territory) => territory.id === 'territory-home');
  const enemy = territories.find((territory) => territory.id === 'enemy');

  assert.ok(home);
  assert.equal(home.centerX, sim.world.nestX);
  assert.equal(home.centerY, sim.world.nestY);
  assert.equal(enemy.owner, '123');
  assert.equal(enemy.centerX, sim.world.nestX);
  assert.equal(enemy.centerY, sim.world.nestY);
});


test('tick config sanitization clamps ant and colony safety-critical knobs', () => {
  const unsafe = {
    tickSeconds: -1,
    antCap: -5,
    diffIntervalTicks: 0,
    homeDepositIntervalTicks: 0,
    hazardDeathChance: 5,
    walkRho: 2,
    walkSigma: Number.NaN,
    walkMaxTurnRate: -2,
    meanderAmplitude: Number.POSITIVE_INFINITY,
    pTurnSignFlip: -1,
    headingBias: 5,
    obstacleLookahead: 0,
    obstacleTurnGain: 3,
    dangerTurnLookahead: -3,
    dangerTurnGain: Number.POSITIVE_INFINITY,
    queenEggTicks: 0,
    workerEatNutrition: -12,
    healthDrainRate: -1,
    soldierSpawnChance: 2,
    foodVisionRadius: 0,
    homeScentMinFalloff: 2,
    homeScentMaxContributionPerStep: -3,
    foodTrailDistanceScale: Number.NaN,
    maxFoodTrailScale: Number.NaN,
    debugSteeringLogIntervalTicks: 0,
  };

  const safe = sanitizeTickConfig(unsafe);

  assert.equal(safe.tickSeconds, 1 / 30);
  assert.equal(safe.antCap, 2000);
  assert.equal(safe.diffIntervalTicks, 1);
  assert.equal(safe.homeDepositIntervalTicks, 1);
  assert.equal(safe.hazardDeathChance, 1);
  assert.equal(safe.walkRho, 1);
  assert.equal(safe.walkSigma, 0.05);
  assert.equal(safe.walkMaxTurnRate, 0.45);
  assert.equal(safe.meanderAmplitude, 0.05);
  assert.equal(safe.pTurnSignFlip, 0.85);
  assert.equal(safe.headingBias, 1);
  assert.equal(safe.obstacleLookahead, 1);
  assert.equal(safe.obstacleTurnGain, 1);
  assert.equal(safe.dangerTurnLookahead, 2);
  assert.equal(safe.dangerTurnGain, 0.40);
  assert.equal(safe.queenEggTicks, 1);
  assert.equal(safe.queenFoodRequestHealthThreshold, 0.5);
  assert.equal(safe.workerEatNutrition, 0);
  assert.equal(safe.healthDrainRate, 0);
  assert.equal(safe.soldierSpawnChance, 1);
  assert.equal(safe.foodVisionRadius, 1);
  assert.equal(safe.homeScentMinFalloff, 1);
  assert.equal(safe.homeScentMaxContributionPerStep, 1);
  assert.equal(safe.foodTrailDistanceScale, 1.0);
  assert.equal(safe.maxFoodTrailScale, 4.0);
  assert.equal(safe.debugSteeringLogIntervalTicks, 1);
});

test('tick config sanitization keeps malformed numeric editor parameters in range', () => {
  const unsafe = { ...getDefaultConfig() };
  for (const key of Object.keys(parameterDefinitions)) {
    unsafe[key] = Number.NaN;
  }

  const safe = sanitizeTickConfig(unsafe);

  for (const key of Object.keys(parameterDefinitions)) {
    assert.equal(Number.isFinite(safe[key]), true, `${key} should sanitize to a finite number`);
    assert.equal(safe[key] >= parameterDefinitions[key].min, true, `${key} should not fall below editor min`);
    assert.equal(safe[key] <= parameterDefinitions[key].max, true, `${key} should not exceed editor max`);
  }
});

test('deterministic regression survives unsafe external config inputs via sanitizer', () => {
  const unsafeConfig = createConfig();
  unsafeConfig.diffIntervalTicks = 0;
  unsafeConfig.homeDepositIntervalTicks = 0;
  unsafeConfig.hazardDeathChance = 9;
  unsafeConfig.soldierSpawnChance = 7;

  const runA = new SimulationCore('determinism-unsafe-seed');
  const runB = new SimulationCore('determinism-unsafe-seed');

  for (let i = 0; i < 30; i += 1) {
    runA.update(unsafeConfig);
    runB.update(unsafeConfig);
  }

  assert.deepEqual(runA.serialize({}), runB.serialize({}));
});


test('workers deposit carried food into persistent nestFoodPellets at nest entrance', () => {
  const sim = new SimulationCore('nest-food-deposit-seed');
  const config = createConfig();
  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;
  const entrance = sim.nestEntrances[0];

  sim.colony.foodStored = 0;
  sim.colony.nestFoodPellets = [];

  ant.role = 'worker';
  ant.x = entrance.x;
  ant.y = entrance.y;
  ant.hunger = ant.hungerMax;
  ant.health = ant.healthMax;
  ant.originalBaseColor = Ant.getDefaultBaseColor('worker');
  ant.baseColor = '#d93828';
  ant.carrying = { type: 'food', pelletId: 'test-pellet', pelletNutrition: 3 };
  ant.carryingType = 'food';

  sim.colony.setSurfaceFoodPellets([]);
  sim.colony.setNestEntrances(sim.nestEntrances);

  for (let i = 0; i < 80 && ant.carrying; i += 1) {
    ant.update(sim.world, sim.colony, sim.rng, config);
  }

  assert.equal(sim.colony.nestFoodPellets.length > 0, true);
  assert.ok(sim.colony.foodStored >= 3 * 0.85);
  assert.equal(ant.carrying, null);
  assert.ok(ant.carryingType === 'none' || ant.carryingType === 'dirt');
  assert.equal(ant.baseColor, ant.originalBaseColor);
});

test('worker inside nest transitions out through entrance to surface without disappearing', () => {
  const sim = new SimulationCore('nest-exit-transition-seed');
  const config = createConfig();
  const entrance = sim.nestEntrances[0];
  sim.colony.ants = sim.colony.ants.slice(0, 1);
  const ant = sim.colony.ants[0];

  ant.x = entrance.x;
  ant.y = entrance.y + 6;
  ant.hunger = ant.hungerMax;
  ant.health = ant.healthMax;
  ant.carrying = null;
  ant.carryingType = 'none';

  let reachedSurface = false;
  for (let i = 0; i < 60; i += 1) {
    sim.update(config);
    if (ant.y <= entrance.y) {
      reachedSurface = true;
      break;
    }
  }

  assert.ok(reachedSurface);
  assert.ok(sim.colony.ants.some((a) => a.id === ant.id));
  assert.ok(ant.alive);
});

test('nestFoodPellets survive serialization/load', () => {
  const sim = new SimulationCore('nest-food-persist-seed');
  sim.colony.depositPellet(2.5, sim.world.nestX, sim.world.nestY + 3, sim.nestEntrances[0]);

  const serialized = sim.serialize({});
  const restored = new SimulationCore('other-seed');
  restored.loadFromSerialized(serialized);

  assert.equal(restored.colony.nestFoodPellets.length, 1);
  assert.equal(restored.colony.nestFoodPellets[0].amount, 2.5);
});

test('single starving ant health decreases deterministically across ticks', () => {
  const sim = new SimulationCore('health-decay-seed');
  const config = createConfig();
  sim.colony.ants = sim.colony.ants.slice(0, 1);
  sim.colony.foodStored = 0;
  sim.colony.nestFoodPellets = [];
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;

  const ant = sim.colony.ants[0];
  ant.role = 'worker';  // Ensure worker (soldiers skip hunger drain)
  ant.hunger = 0;
  ant.health = 100;

  for (let i = 0; i < 30; i += 1) {
    sim.update(config);
  }

  assert.ok(ant.health < 100);
});

test('feeding a starving ant increases health deterministically', () => {
  const sim = new SimulationCore('health-feed-seed');
  const config = createConfig();
  sim.colony.ants = sim.colony.ants.slice(0, 1);

  const ant = sim.colony.ants[0];
  ant.role = 'worker';
  ant.x = sim.world.nestX;
  ant.y = sim.world.nestY + 2;
  ant.hunger = 0;
  ant.health = 59;
  sim.colony.foodStored = 100;

  sim.update(config);

  assert.ok(ant.health > 59);
});


test('low-health ant eats from pellet then carries the remainder home', () => {
  // A foraging worker that finds a pellet at low (but not critical) health
  // must eat enough to keep going and deliver the rest. Previously they
  // consumed the entire workerEatNutrition ration (25) — which equals the
  // default pellet — and arrived home empty. The cap leaves at least half
  // of every found pellet for the colony.
  const sim = new SimulationCore('health-nearby-pellet-seed');
  const config = createConfig();
  sim.colony.ants = sim.colony.ants.slice(0, 1);

  const ant = sim.colony.ants[0];
  ant.health = 45;  // low but above the 40% critical floor
  ant.hunger = 45;

  const pellet = sim.foodPellets[0];
  ant.x = pellet.x;
  ant.y = pellet.y;
  const pelletNutritionBefore = pellet.nutrition;
  const healthBefore = ant.health;

  sim.update(config);

  assert.ok(ant.health > healthBefore, 'Forager should heal from the partial meal');
  assert.equal(ant.carrying?.type, 'food', 'Forager must carry the remainder home, not consume the whole pellet');
  assert.ok(
    ant.carrying.pelletNutrition >= pelletNutritionBefore / 2 - 0.0001,
    `Forager should leave at least half the pellet for the colony (left ${ant.carrying.pelletNutrition} of ${pelletNutritionBefore})`,
  );
  assert.equal(sim.foodPellets.some((p) => p.id === pellet.id), false, 'Surface pellet should be picked up');
});



test('queen signals nearest worker for food when below 50% health', () => {
  const sim = new SimulationCore('queen-food-signal-seed');
  const config = createConfig();

  sim.colony.queen.health = 45;
  sim.colony.queen.hunger = 10;
  sim.colony.foodStored = 80;

  const nearest = sim.colony.findNearestWorkerTo(sim.colony.queen.x, sim.colony.queen.y);
  assert.ok(nearest);

  sim.update(config);

  assert.equal(sim.colony.queen.foodCourierAntId, nearest.id);
});

test('default courier threshold keeps a healthy queen at the 0.65 laying knee', () => {
  // v0.80.0: default raised 0.45 -> 0.65 (docs/queen-courier-threshold-experiment.md).
  const config = sanitizeTickConfig(getDefaultConfig());
  assert.equal(config.queenFoodRequestHungerThreshold, 0.65);

  const sim = new SimulationCore('queen-courier-knee-seed');
  sim.colony.queen.health = sim.colony.queen.healthMax;
  sim.colony.queen.hunger = sim.colony.queen.hungerMax * 0.6;
  sim.colony.foodStored = 100;
  const nearest = sim.colony.findNearestWorkerTo(sim.colony.queen.x, sim.colony.queen.y);
  assert.ok(nearest);

  sim.update(config);

  // At 0.6 fedness (below the knee, above the old 0.45) she now asks for food.
  assert.equal(sim.colony.queen.foodCourierAntId, nearest.id);
});

test('critical queen assigns distinct primary and secondary couriers', () => {
  const sim = new SimulationCore('queen-secondary-courier-seed');
  const config = createConfig();
  const workers = sim.colony.ants.filter((ant) => ant.role === 'worker').slice(0, 2);
  sim.colony.ants = workers;
  sim.colony.queen.health = 20;
  sim.colony.queen.hunger = sim.colony.queen.hungerMax;
  sim.colony.foodStored = 100;
  workers[0].x = sim.colony.queen.x;
  workers[0].y = sim.colony.queen.y;
  workers[1].x = sim.colony.queen.x + 4;
  workers[1].y = sim.colony.queen.y;

  sim.update(config);

  assert.equal(sim.colony.queen.foodCourierAntId, workers[0].id);
  assert.equal(sim.colony.queen.foodCourierAntId2, workers[1].id);
  assert.notEqual(sim.colony.queen.foodCourierAntId2, sim.colony.queen.foodCourierAntId);
});

test('assigned queen courier feeds queen from nest store', () => {
  const sim = new SimulationCore('queen-courier-feed-seed');
  const config = createConfig();

  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  ant.role = 'worker';
  ant.x = sim.colony.queen.x;
  ant.y = sim.colony.queen.y;
  sim.colony.queen.health = 40;
  sim.colony.queen.hunger = 0;
  sim.colony.foodStored = 100;

  const hungerBefore = sim.colony.queen.hunger;
  sim.update(config);
  sim.update(config);

  assert.ok(sim.colony.queen.hunger > hungerBefore);
  assert.ok(sim.colony.foodStored < 100);
});

test('queen courier assignment preserves food already in transit', () => {
  const sim = new SimulationCore('queen-courier-cargo-seed');
  const config = createConfig();

  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  ant.x = sim.world.nestX;
  ant.y = sim.world.nestY - 5;
  ant.role = 'worker';
  ant.health = ant.healthMax;
  sim.colony.setNestEntrances(sim.nestEntrances);
  ant.carrying = { type: 'food', pelletId: 'surface-food', pelletNutrition: 12 };
  ant.carryingType = 'food';
  sim.colony.queen.foodCourierAntId = ant.id;
  sim.colony.foodStored = 100;

  ant.update(sim.world, sim.colony, sim.rng, config);

  assert.equal(ant.carrying?.type, 'food', 'courier assignment must not replace surface cargo');
  assert.equal(ant.carrying?.pelletNutrition, 12, 'surface nutrition must remain intact in transit');
  assert.equal(sim.colony.foodStored, 100, 'courier assignment must not withdraw a ration while cargo is occupied');
});

test('nurse queen-food reservations respect the two-delivery limit', () => {
  const sim = new SimulationCore('nurse-queen-food-limit-seed');
  const config = createConfig();
  const nurses = sim.colony.ants.filter((ant) => ant.role === 'worker').slice(0, 4);
  sim.colony.ants = nurses;
  sim.colony.queen.health = 59;
  sim.colony.queen.hunger = sim.colony.queen.hungerMax;
  sim.colony.queen.foodCourierAntId = null;
  sim.colony.queen.foodCourierAntId2 = null;
  sim.colony.foodStored = 100;

  for (const nurse of nurses) {
    nurse.x = sim.world.nestX;
    nurse.y = sim.world.nestY + 4;
    nurse.workFocus = 'nurse';
    nurse.health = nurse.healthMax;
    nurse.hunger = nurse.hungerMax;
    nurse.carrying = null;
    nurse.carryingType = 'none';
    nurse.update(sim.world, sim.colony, sim.rng, config);
  }

  const carriers = nurses.filter((ant) => ant.carrying?.type === 'queen-food');
  assert.equal(carriers.length, 2, 'only two nurses may reserve queen food concurrently');
  assert.equal(sim.colony.getQueenFoodInFlightNutrition(), 12);
  assert.equal(sim.colony.foodStored, 88, 'only the two in-flight rations should leave storage');
});

test('queen-food reservation subtracts in-flight nutrition from the actual deficit', () => {
  const sim = new SimulationCore('queen-food-deficit-cap-seed');
  const config = createConfig();
  const [carrier, courier] = sim.colony.ants.filter((ant) => ant.role === 'worker');
  sim.colony.ants = [carrier, courier];
  sim.colony.queen.health = 79.5;
  sim.colony.queen.hunger = sim.colony.queen.hungerMax;
  sim.colony.foodStored = 100;
  carrier.carrying = { type: 'queen-food', pelletId: null, pelletNutrition: 1.5 };
  carrier.carryingType = 'food';
  courier.x = sim.world.nestX;
  courier.y = sim.world.nestY + 4;
  sim.colony.queen.foodCourierAntId = courier.id;

  courier.update(sim.world, sim.colony, sim.rng, config);

  assert.equal(courier.carrying?.type, 'queen-food');
  assert.equal(courier.carrying?.pelletNutrition, 0.5, 'new ration should fill only the unreserved deficit');
  assert.equal(sim.colony.getQueenFoodInFlightNutrition(), 2);
  assert.equal(sim.colony.foodStored, 99.5);
});

test('brood develops after a nurse carries a ration to its chamber', () => {
  const sim = new SimulationCore('brood-nurse-delivery');
  const config = { ...createConfig(), broodDevelopmentNutrition: 24, broodGestationSeconds: 8 };
  const colony = sim.colony;
  const nurse = colony.ants.find(ant => ant.role === 'worker');
  nurse.age = 0;
  colony.ants = [nurse];
  colony.queen.brood = 1;
  colony.queen.broodGestationProgress = 0;
  colony.foodStored = 50;
  config.queenEggTicks = 10000;
  sim.update(config);
  assert.equal(colony.larvae[0].progress, 0);
  let hauled = nurse.carrying?.type === 'brood-food';
  for (let i = 0; i < 40 && !colony.larvae[0].progress; i += 1) {
    sim.update(config);
    hauled ||= nurse.carrying?.type === 'brood-food';
  }
  assert.ok(hauled);
  assert.ok(colony.larvae[0].progress > 0);
  assert.ok(colony.isChamberTile(colony.larvae[0].x, colony.larvae[0].y));
  assert.ok(colony.foodStored < 50);
});


test('hungry worker with no surface food returns to nest to eat and resumes foraging', () => {
  const sim = new SimulationCore('return-nest-eat-resume-seed');
  const config = createConfig();

  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  sim.foodPellets = [];
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;

  const entrance = sim.nestEntrances[0];
  ant.role = 'worker';
  ant.workFocus = 'forage';
  ant.age = ant.maxAge * 0.65;
  ant.x = entrance.x + 24;
  ant.y = Math.max(0, entrance.y - 6);
  ant.hunger = 20;
  ant.health = 55;  // Below 60% so ant will eat from nest store

  sim.colony.foodStored = 0;
  sim.colony.nestFoodPellets = [];
  sim.colony.depositPellet(40, entrance.x, entrance.y + 3, entrance);

  // Seed home pheromone near entrance so ant can navigate home
  sim.world.paintCircle(entrance.x, entrance.y, 8, (idx) => {
    sim.world.toHome[idx] = Math.min(config.pheromoneMaxClamp, sim.world.toHome[idx] + 3);
  });

  let enteredNest = false;
  let ateInNest = false;
  for (let i = 0; i < 120; i += 1) {
    sim.update(config);
    if (ant.y >= sim.world.nestY) enteredNest = true;
    if (ant.hunger > 20) ateInNest = true;
  }

  assert.ok(enteredNest);
  assert.ok(ateInNest);

  let returnedToSurface = false;
  for (let i = 0; i < 60; i += 1) {
    sim.update(config);
    if (ant.y < sim.world.nestY) {
      returnedToSurface = true;
      break;
    }
  }

  assert.ok(returnedToSurface);
});



test('low-health worker with full hunger still returns to nest for recovery behavior', () => {
  const sim = new SimulationCore('low-health-full-hunger-nest-heal-seed');
  const config = createConfig();

  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  sim.foodPellets = [];
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;

  const entrance = sim.nestEntrances[0];
  ant.x = entrance.x + 10;
  ant.y = Math.max(0, entrance.y - 2);
  ant.hunger = ant.hungerMax;
  ant.health = 45;

  sim.colony.depositPellet(60, entrance.x, entrance.y + 3, entrance);
  const foodBefore = sim.colony.foodStored;

  let nearestDist = Math.hypot(ant.x - entrance.x, ant.y - entrance.y);
  for (let i = 0; i < 140; i += 1) {
    sim.update(config);
    const dist = Math.hypot(ant.x - entrance.x, ant.y - entrance.y);
    if (dist < nearestDist) nearestDist = dist;
  }

  assert.ok(nearestDist < 2, 'Low-health ant should navigate back to the entrance vicinity');
  assert.ok(sim.colony.foodStored <= foodBefore);
});



test('worker that repeatedly fails to find surface food falls back to nest storage', () => {
  const sim = new SimulationCore('surface-miss-fallback-seed');
  const config = createConfig();
  config.surfaceFoodSearchMaxMissTicks = 20;
  config.surfaceReturnToNestHungerThreshold = 0.7;
  // Isolate the ant-behavior test from the demand-tracking food respawn, which
  // would otherwise drop reachable surface food near the nest and let the ant
  // find food instead of falling back to nest storage.
  sim.foodEconomySystem.reservePerAnt = 0;
  sim.foodEconomySystem.minReserve = 0;

  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  sim.foodPellets = [];
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;

  const entrance = sim.nestEntrances[0];
  ant.role = 'worker';
  ant.workFocus = 'forage';
  ant.x = entrance.x + 18;
  ant.y = Math.max(0, entrance.y - 4);
  ant.hunger = 20;
  ant.health = 30;  // Below 40% critical threshold so eat cooldown is bypassed when ant arrives

  sim.colony.foodStored = 0;
  sim.colony.nestFoodPellets = [];
  sim.colony.depositPellet(50, entrance.x, entrance.y + 3, entrance);
  const foodBefore = sim.colony.foodStored;

  // Seed home pheromone near entrance so ant can navigate home
  sim.world.paintCircle(entrance.x, entrance.y, 8, (idx) => {
    sim.world.toHome[idx] = Math.min(config.pheromoneMaxClamp, sim.world.toHome[idx] + 3);
  });

  let reachedNest = false;
  let consumedStoredFood = false;

  for (let i = 0; i < 140; i += 1) {
    sim.update(config);
    if (ant.y >= sim.world.nestY) reachedNest = true;
    if (sim.colony.foodStored < foodBefore) {
      consumedStoredFood = true;
      break;
    }
  }

  assert.ok(reachedNest);
  assert.ok(consumedStoredFood);
});

test('critical-health ant returns to nest and recovers from stored food', () => {
  const sim = new SimulationCore('health-critical-return-seed');
  const config = createConfig();
  sim.colony.ants = sim.colony.ants.slice(0, 1);

  const ant = sim.colony.ants[0];
  ant.x = sim.world.nestX;
  ant.y = sim.world.nestY - 3;
  ant.health = 20;
  ant.hunger = 10;
  sim.colony.foodStored = 200;

  const startDist = Math.hypot(ant.x - sim.world.nestX, ant.y - sim.nestEntrances[0].y);
  let nearestDist = startDist;
  for (let i = 0; i < 120; i += 1) {
    sim.update(config);
    const dist = Math.hypot(ant.x - sim.world.nestX, ant.y - sim.nestEntrances[0].y);
    if (dist < nearestDist) nearestDist = dist;
  }

  assert.ok(nearestDist < startDist, 'Critical-health ant should move toward the nest');
  assert.ok(ant.alive, 'Critical-health ant should remain alive during the short recovery window');
});

test('nest food drops skip dirt and occupied tiles with varied placement', () => {
  const sim = new SimulationCore('nest-drop-clear-tile-seed');
  const entrance = sim.nestEntrances[0];
  const minDistanceFromEntrance = Math.max(4, (entrance.radius ?? 2) + 3);

  for (let i = 0; i < 12; i += 1) {
    const deposited = sim.colony.depositPellet(2, entrance.x, entrance.y + 2, entrance);
    assert.equal(deposited, 2);
  }

  const positions = new Set();
  const uniqueX = new Set();
  const uniqueY = new Set();

  for (const pellet of sim.colony.nestFoodPellets) {
    positions.add(`${pellet.x},${pellet.y}`);
    uniqueX.add(pellet.x);
    uniqueY.add(pellet.y);

    const idx = sim.world.index(pellet.x, pellet.y);
    const terrain = sim.world.terrain[idx];
    assert.ok(terrain === TERRAIN.TUNNEL || terrain === TERRAIN.CHAMBER);
    assert.ok(Math.hypot(pellet.x - entrance.x, pellet.y - entrance.y) >= minDistanceFromEntrance);
  }

  assert.equal(positions.size, sim.colony.nestFoodPellets.length);
  assert.ok(positions.size >= 4);
  assert.ok(uniqueX.size >= 2);
  assert.ok(uniqueY.size >= 2);
});


test('nest food storage rejects a tunnel and an unreachable chamber', () => {
  const sim = new SimulationCore('nest-food-chambers');
  const entrance = sim.nestEntrances[0];
  const x = entrance.x;
  const y = entrance.y + 40;
  sim.world.setTerrain(sim.world.index(x, y), TERRAIN.CHAMBER);
  const point = sim.colony.findNestFoodDropPoint(entrance, x, entrance.y + 8);
  assert.ok(sim.colony.isChamberTile(point.x, point.y));
  assert.notEqual(point.y, y);
});


test('returning ant can still reach nest entrance from mid-range distance', () => {
  const sim = new SimulationCore('return-home-reliability-seed');
  const config = createConfig();
  const entrance = sim.nestEntrances[0];
  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;
  sim.colony.foodStored = 0;
  sim.colony.nestFoodPellets = [];

  ant.x = entrance.x + 26;
  ant.y = entrance.y - 9;
  ant.carrying = { type: 'food', pelletId: 'carried-food', pelletNutrition: 3 };
  ant.carryingType = 'food';
  ant.role = 'worker';
  ant.hunger = ant.hungerMax;
  ant.health = ant.healthMax;

  // Seed home pheromone near entrance so ant can navigate home
  sim.world.paintCircle(entrance.x, entrance.y, 8, (idx) => {
    sim.world.toHome[idx] = Math.min(config.pheromoneMaxClamp, sim.world.toHome[idx] + 3);
  });

  let delivered = false;
  for (let i = 0; i < 220; i += 1) {
    sim.update(config);
    if (!ant.carrying) {
      delivered = true;
      break;
    }
  }

  assert.equal(delivered, true);
});

test('searching ants spend most time exploring instead of hugging nest gradient', () => {
  const sim = new SimulationCore('search-exploration-balance-seed');
  const config = createConfig();
  const entrance = sim.nestEntrances[0];
  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];
  sim.foodPellets = [];
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;
  sim.colony.foodStored = 0;  // Force foraging behavior

  ant.x = entrance.x + 12;
  ant.y = entrance.y - 2;
  ant.carrying = null;
  ant.carryingType = 'none';
  ant.role = 'worker';
  ant.hunger = 90;
  ant.workFocus = 'forage';

  sim.colony.setSurfaceFoodPellets([]);
  sim.colony.setNestEntrances(sim.nestEntrances);

  const totalSteps = 160;
  let exploringSteps = 0;
  for (let i = 0; i < totalSteps; i += 1) {
    ant.update(sim.world, sim.colony, sim.rng, config);
    const distance = Math.hypot(ant.x - entrance.x, ant.y - entrance.y);
    if (distance > 15) exploringSteps += 1;
  }

  assert.ok(exploringSteps > totalSteps * 0.35);
});

test('food pickup overrides stale dirt carryingType so renderer markers stay correct', () => {
  const sim = new SimulationCore('carry-type-food-override-seed');
  const config = createConfig();
  const ant = sim.colony.ants[0];
  sim.colony.ants = [ant];

  ant.role = 'worker';
  ant.carrying = null;
  ant.carryingType = 'dirt';
  ant.health = ant.healthMax;
  ant.hunger = 50;
  ant.workFocus = 'forage';
  sim.colony.foodStored = 0;  // Force colony into critical food shortage
  sim.colony.queen.alive = false;
  sim.colony.queen.brood = 0;

  const pellet = sim.foodPellets[0];
  ant.x = pellet.x;
  ant.y = pellet.y;

  // Run individual ant update to isolate behavior
  sim.colony.setSurfaceFoodPellets(sim.foodPellets);
  sim.colony.setNestEntrances(sim.nestEntrances);
  ant.update(sim.world, sim.colony, sim.rng, config);

  assert.equal(ant.carrying?.type, 'food');
  assert.equal(ant.carryingType, 'food');
});

test('100% worker caste allocation hatches only worker-colored ants', () => {
  const sim = new SimulationCore('worker-only-hatch-seed');
  const config = createConfig();

  config.queenEggTicks = 1;
  config.queenEggFoodCost = 0;
  config.broodFoodDrainRate = 0;
  config.broodGestationSeconds = 0.05;
  sim.colony.setCasteAllocation({ workers: 100, soldiers: 0, breeders: 0 });

  sim.colony.foodStored = 200;
  const beforeCount = sim.colony.ants.length;
  for (let i = 0; i < 12; i += 1) sim.update(config);

  const hatched = sim.colony.ants.slice(beforeCount);
  assert.ok(hatched.length > 0);
  assert.equal(hatched.every((ant) => ant.role === 'worker'), true);
  assert.equal(hatched.every((ant) => ant.baseColor === '#1a1208'), true);
});

test('100% soldier caste allocation hatches soldier ants with non-worker color', () => {
  const sim = new SimulationCore('soldier-color-seed');
  const config = createConfig();

  config.queenEggTicks = 1;
  config.queenEggFoodCost = 0;
  config.broodFoodDrainRate = 0;
  config.broodGestationSeconds = 0.05;
  sim.colony.setCasteAllocation({ workers: 0, soldiers: 100, breeders: 0 });

  sim.colony.foodStored = 200;
  const beforeCount = sim.colony.ants.length;
  for (let i = 0; i < 12; i += 1) sim.update(config);

  const hatched = sim.colony.ants.slice(beforeCount);
  assert.ok(hatched.length > 0);
  assert.equal(hatched.every((ant) => ant.role === 'soldier'), true);
  assert.equal(hatched.every((ant) => ant.baseColor !== '#d93828'), true);
});

test('brood hatching follows breeder allocation alongside workers and soldiers', () => {
  const sim = new SimulationCore('caste-allocation-hatch-seed');
  const config = createConfig();
  config.broodFoodDrainRate = 0;
  config.broodGestationSeconds = 0.001;

  sim.colony.ants = [];
  sim.colony.foodStored = 0;
  sim.colony.queen.brood = 60;
  sim.colony.setCasteAllocation({ workers: 60, soldiers: 25, breeders: 15 });

  for (let i = 0; i < 120; i += 1) sim.update(config);

  const workers = sim.colony.ants.filter((ant) => ant.role === 'worker').length;
  const soldiers = sim.colony.ants.filter((ant) => ant.role === 'soldier').length;
  const breeders = sim.colony.ants.filter((ant) => ant.role === 'breeder').length;

  assert.ok(sim.colony.ants.length >= 60);
  const total = sim.colony.ants.length;
  assert.ok(breeders > 0, 'breeder allocation must hatch breeders');
  assert.equal(sim.colony.casteAllocation.breeders, 15);
  assert.ok(Math.abs((workers / total) - 0.60) <= 0.1);
  assert.ok(Math.abs((soldiers / total) - 0.25) <= 0.1);
  assert.ok(Math.abs((breeders / total) - 0.15) <= 0.1);
});

test('a worker progresses from nursing to digging to foraging as it ages', () => {
  const sim = new SimulationCore('age-based-work-focus');
  const colony = sim.colony;
  const ant = colony.ants.find(worker => worker.role === 'worker');
  colony.setWorkAllocation({ forage: 40, dig: 35, nurse: 25 });
  ant.age = 0;
  assert.equal(colony.workerFocusFor(ant), 'nurse');
  ant.age = ant.maxAge * 0.3;
  assert.equal(colony.workerFocusFor(ant), 'dig');
  ant.age = ant.maxAge * 0.6;
  assert.equal(colony.workerFocusFor(ant), 'forage');
  colony.setWorkAllocation({ forage: 0, dig: 0, nurse: 100 });
  assert.equal(colony.workerFocusFor(ant), 'nurse');
});


test('serialization preserves worker workFocus and alive flags for HUD/job accounting', () => {
  const sim = new SimulationCore('workfocus-serialize-seed');
  const worker = sim.colony.ants.find((ant) => ant.role === 'worker');
  assert.ok(worker);

  worker.workFocus = 'dig';
  worker.alive = false;

  const restored = new SimulationCore('workfocus-serialize-seed-2');
  restored.loadFromSerialized(sim.serialize({}));

  const restoredWorker = restored.colony.ants.find((ant) => ant.id === worker.id);
  assert.ok(restoredWorker);
  assert.equal(restoredWorker.workFocus, 'dig');
  assert.equal(restoredWorker.alive, false);
});


test('legacy nestFoodPellets nutrition field migrates to amount on load', () => {
  const sim = new SimulationCore('legacy-food-migration-seed');
  const serialized = sim.serialize({});

  serialized.colony.foodStored = 0;
  serialized.colony.nestFoodPellets = [
    { x: sim.world.nestX, y: sim.world.nestY + 2, nutrition: 4.5 },
  ];

  const restored = new SimulationCore('legacy-food-migration-seed-2');
  restored.loadFromSerialized(serialized);

  assert.equal(restored.colony.nestFoodPellets.length, 1);
  assert.equal(restored.colony.nestFoodPellets[0].amount, 4.5);
});

test('newly spawned workers receive workFocus assignments from work allocation', () => {
  const sim = new SimulationCore('spawn-workfocus-seed');

  sim.colony.ants = [];
  sim.colony.setWorkAllocation({ forage: 0, dig: 0, nurse: 100 });

  // Prime brood so update performs worker hatches.
  sim.colony.queen.brood = 12;
  const config = createConfig();
  config.antCap = 50;
  config.broodFoodDrainRate = 0;
  config.broodGestationSeconds = 0.001;

  for (let i = 0; i < 60; i += 1) sim.update(config);

  const workers = sim.colony.ants.filter((ant) => ant.role === 'worker');
  assert.ok(workers.length > 0);
  assert.equal(workers.every((ant) => ant.workFocus === 'nurse'), true);
});

test('carriers use a connected tunnel and keep their chamber target around a bend', () => {
  const sim = new SimulationCore('storage-around-bend');
  const { colony, world, rng } = sim;
  const { x, y } = sim.nestEntrances[0];
  const route = [[x + 1, y + 13], [x + 2, y + 14], [x + 3, y + 15],
    [x + 4, y + 15], [x + 5, y + 15], [x + 6, y + 14], [x + 6, y + 13],
    [x + 6, y + 12], [x + 6, y + 11]];
  for (const [tx, ty] of route) world.setTerrain(world.index(tx, ty), TERRAIN.TUNNEL);
  const point = { x: x + 6, y: y + 11 };
  world.setTerrain(world.index(point.x, point.y), TERRAIN.CHAMBER);
  const carrier = new Ant(x + 1, y + 13, rng);
  carrier.hunger = carrier.hungerMax;
  carrier.health = carrier.healthMax;
  carrier.carrying = { type: 'food', pelletNutrition: 8, dropPoint: point };
  colony.ants = [carrier];
  colony.rebuildAntGridFromAnts();
  for (let i = 0; i < route.length + 2 && carrier.carrying; i += 1) {
    carrier.update(world, colony, rng, createConfig());
    if (carrier.carrying) assert.deepEqual(carrier.carrying.dropPoint, point);
  }
  assert.equal(carrier.carrying, null);
  assert.ok(colony.nestFoodPellets.some(pellet => pellet.x === point.x && pellet.y === point.y));
});

test('a nurse carries a dead ant out to the surface midden', () => {
  const sim = new SimulationCore('corpse-midden');
  const { colony, world, rng } = sim;
  colony.setNestEntrances(sim.nestEntrances);
  const midden = colony.getMiddenTile();
  assert.ok(midden, 'the starter map has a surface midden tile');
  assert.ok(midden.y < world.nestY, 'the midden is on the surface');
  const mouth = sim.nestEntrances[0];
  const fromMouth = Math.hypot(midden.x - mouth.x, midden.y - mouth.y);
  assert.ok(fromMouth >= 9 && fromMouth <= 17, `midden ${fromMouth.toFixed(1)} tiles from the mouth`);

  const { x, y } = colony.queen;
  const nurse = new Ant(x, y, rng);
  nurse.workFocus = 'nurse';
  nurse.hunger = nurse.hungerMax;
  nurse.health = nurse.healthMax;
  const dead = new Ant(x, y, rng);
  dead.alive = false;
  colony.ants = [nurse, dead];
  colony.removeDeadAnts();
  nurse.update(world, colony, rng, createConfig());
  assert.equal(nurse.carrying?.type, 'corpse');
  for (let i = 0; i < 300 && nurse.carrying; i += 1) nurse.update(world, colony, rng, createConfig());
  assert.equal(nurse.carrying, null);
  const body = colony.corpses.find(corpse => corpse.id === dead.id);
  assert.ok(body?.midden, 'the body lies on the refuse pile');
  assert.ok(Math.max(Math.abs(body.x - midden.x), Math.abs(body.y - midden.y)) <= 1);

  // A body already laid out as refuse is never picked back up, even beside a
  // nest worker.
  const worker = new Ant(x, y, rng);
  worker.workFocus = 'nurse';
  worker.hunger = worker.hungerMax;
  worker.health = worker.healthMax;
  colony.ants = [worker];
  colony.rebuildAntGridFromAnts();
  colony.corpses = [{ id: 'old', x, y, midden: true, expiresAt: colony._updateCounter + 100 }];
  worker.update(world, colony, rng, createConfig());
  assert.notEqual(worker.carrying?.type, 'corpse');
});

test('the midden tile survives a save and load', () => {
  const sim = new SimulationCore('midden-save');
  sim.colony.setNestEntrances(sim.nestEntrances);
  const midden = sim.colony.getMiddenTile();
  const restored = Colony.fromSerialized(sim.world, sim.rng, JSON.parse(JSON.stringify(sim.colony.serialize())));
  assert.deepEqual(restored.getMiddenTile(), midden);
});
