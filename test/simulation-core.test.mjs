import { foragerExitNest } from '../src/sim/ant/decisions.js';
import { tryEatFromNest } from '../src/sim/ant/vitals.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore, SAVE_SCHEMA_VERSION } from '../src/sim/SimulationCore.js';
import { TERRAIN } from '../src/sim/world.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';

function createConfig() {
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

// --- Initialization ---

test('SimulationCore initializes with default seed', () => {
  const sim = new SimulationCore();

  assert.equal(sim.tick, 0);
  assert.ok(sim.world);
  assert.ok(sim.colony);
  assert.ok(sim.rivalColony);
  assert.ok(sim.digSystem);
  assert.equal(sim.nestEntrances.length, 1);
  assert.equal(sim.rivalNestEntrances.length, 1);
  assert.ok(sim.colony.homeX < sim.world.width / 2);
  assert.ok(sim.rivalColony.homeX > sim.world.width / 2);
  assert.equal(sim.rivalColony.ants.every((ant) => ant.colonyId === 'red'), true);
  assert.equal(sim.rivalColony.ants.every((ant) => ant.baseColor.startsWith('#')), true);
  assert.ok(sim.foodPellets.length > 0, 'Should have initial food clusters');
});

test('SimulationCore initializes with custom seed', () => {
  const sim = new SimulationCore('custom-seed');
  assert.equal(sim.seed, 'custom-seed');
});

// --- Update / Tick ---

test('update increments tick counter', () => {
  const sim = new SimulationCore('tick-test');
  const config = createConfig();

  sim.update(config);
  assert.equal(sim.tick, 1);

  sim.update(config);
  assert.equal(sim.tick, 2);
});

test('simulation runs 100 ticks without crashing', () => {
  const sim = new SimulationCore('stability-test');
  const config = createConfig();

  assert.doesNotThrow(() => {
    for (let i = 0; i < 100; i += 1) {
      sim.update(config);
    }
  });
});

// --- Food Management ---

test('spawnFoodCluster adds food pellets', () => {
  const sim = new SimulationCore('food-spawn');
  const before = sim.foodPellets.length;

  sim.spawnFoodCluster(sim.world.nestX + 20, sim.world.nestY - 10, 5, 10);

  assert.ok(sim.foodPellets.length > before, 'Food pellets should increase');
});

test('addFoodToStore increases colony food', () => {
  const sim = new SimulationCore('food-store');
  const before = sim.colony.foodStored;

  sim.addFoodToStore(50);

  assert.equal(sim.colony.foodStored, before + 50);
});

// --- Ant Finding ---

test('findAntNear returns an ant within distance', () => {
  const sim = new SimulationCore('find-ant');

  // Get an ant's position
  const ant = sim.colony.ants[0];
  const found = sim.findAntNear(ant.x, ant.y, 1);

  assert.ok(found, 'Should find an ant near the position');
  const dist = Math.hypot(found.x - ant.x, found.y - ant.y);
  assert.ok(dist <= 1, 'Found ant should be within distance');
});

test('findAntNear returns null when no ant nearby', () => {
  const sim = new SimulationCore('no-ant');
  const found = sim.findAntNear(-100, -100, 1);

  assert.equal(found, null);
});

test('findAntById returns correct ant', () => {
  const sim = new SimulationCore('find-by-id');
  const ant = sim.colony.ants[5];

  const found = sim.findAntById(ant.id);
  assert.ok(found);
  assert.equal(found.id, ant.id);
});

test('findAntById returns null for unknown id', () => {
  const sim = new SimulationCore('unknown-id');
  assert.equal(sim.findAntById('nonexistent'), null);
});

// --- Tool Application ---

test('applyTool food creates food pellets', () => {
  const sim = new SimulationCore('tool-food');
  const before = sim.foodPellets.length;

  sim.applyTool('food', sim.world.nestX + 20, sim.world.nestY - 10, 3);

  assert.ok(sim.foodPellets.length > before);
});

test('applyTool wall places wall terrain', () => {
  const sim = new SimulationCore('tool-wall');
  const x = sim.world.nestX + 15;
  const y = sim.world.nestY - 15;

  sim.applyTool('wall', x, y, 2);

  assert.equal(sim.world.terrain[sim.world.index(x, y)], TERRAIN.WALL);
});

test('applyTool water places water terrain', () => {
  const sim = new SimulationCore('tool-water');
  const x = sim.world.nestX - 15;
  const y = sim.world.nestY - 15;

  sim.applyTool('water', x, y, 2);

  assert.equal(sim.world.terrain[sim.world.index(x, y)], TERRAIN.WATER);
});

test('applyTool hazard places hazard terrain', () => {
  const sim = new SimulationCore('tool-hazard');
  const x = sim.world.nestX + 10;
  const y = sim.world.nestY - 10;

  sim.applyTool('hazard', x, y, 2);

  assert.equal(sim.world.terrain[sim.world.index(x, y)], TERRAIN.HAZARD);
});

test('applyTool erase clears terrain and pheromones', () => {
  const sim = new SimulationCore('tool-erase');
  const x = sim.world.nestX + 10;
  const y = sim.world.nestY - 10;

  // Place some stuff first
  sim.applyTool('wall', x, y, 2);
  const idx = sim.world.index(x, y);
  sim.world.toFood[idx] = 5.0;
  sim.world.toHome[idx] = 4.0;
  sim.world.depositToFood(idx, 5.0, Infinity, 'red');
  sim.world.depositToHome(idx, 4.0, Infinity, 'red');

  sim.applyTool('erase', x, y, 2);

  assert.equal(sim.world.terrain[sim.world.index(x, y)], TERRAIN.GROUND);
  assert.equal(sim.world.toFood[idx], 0);
  assert.equal(sim.world.toHome[idx], 0);
  assert.equal(sim.world.getTrail('food', 'red')[idx], 0);
  assert.equal(sim.world.getTrail('home', 'red')[idx], 0);
});

test('applyTool erase removes food pellets in area', () => {
  const sim = new SimulationCore('tool-erase-pellets');
  const x = sim.world.nestX + 30;
  const y = sim.world.nestY - 10;

  sim.spawnFoodCluster(x, y, 2, 5);
  const before = sim.foodPellets.length;
  assert.ok(before > 0);

  sim.applyTool('erase', x, y, 5);

  assert.ok(sim.foodPellets.length < before, 'Erase should remove pellets');
});

test('applyTool nest relocates nest entrance', () => {
  const sim = new SimulationCore('tool-nest');
  const newX = sim.world.nestX + 20;
  const newY = sim.world.nestY + 5;

  sim.applyTool('nest', newX, newY, 2);

  assert.equal(sim.nestEntrances[0].x, newX);
  assert.equal(sim.nestEntrances[0].y, newY);
  assert.equal(sim.world.nestX, newX);
  assert.equal(sim.world.nestY, newY);
});

test('applyTool dig carves tunnels in underground area', () => {
  const sim = new SimulationCore('tool-dig');
  // Find a soil cell to test digging
  const y = sim.world.nestY + 10;
  let testX = sim.world.nestX + 25;
  let idx = sim.world.index(testX, y);

  // Make sure we're testing on soil (skip if it's already a tunnel)
  if (sim.world.terrain[idx] === TERRAIN.TUNNEL) {
    sim.applyTool('dig', testX, y, 2);
    assert.equal(sim.world.terrain[idx], TERRAIN.TUNNEL, 'Digging should carve through');
  } else if (sim.world.terrain[idx] === TERRAIN.SOIL) {
    sim.applyTool('dig', testX, y, 2);
    assert.equal(sim.world.terrain[idx], TERRAIN.TUNNEL, 'Digging soil should create tunnel');
  }
});

test('applyTool fill seals tunnels in underground area', () => {
  const sim = new SimulationCore('tool-fill');
  const x = sim.world.nestX + 25;
  const y = sim.world.nestY + 10;
  const idx = sim.world.index(x, y);

  // First dig a tunnel if it's not already one
  if (sim.world.terrain[idx] !== TERRAIN.TUNNEL) {
    sim.applyTool('dig', x, y, 2);
  }

  // Verify it's a tunnel before trying to fill
  if (sim.world.terrain[idx] === TERRAIN.TUNNEL) {
    sim.world.toFood[idx] = 3;
    sim.world.toHome[idx] = 4;
    sim.world.depositToFood(idx, 5, Infinity, 'red');
    sim.world.depositToHome(idx, 6, Infinity, 'red');
    sim.applyTool('fill', x, y, 2);
    assert.equal(sim.world.terrain[idx], TERRAIN.SOIL, 'Should be soil after filling');
    assert.equal(sim.world.toFood[idx], 0);
    assert.equal(sim.world.toHome[idx], 0);
    assert.equal(sim.world.getTrail('food', 'red')[idx], 0);
    assert.equal(sim.world.getTrail('home', 'red')[idx], 0);
  }
});

// --- Serialization ---

test('serialize and loadFromSerialized round-trip preserves state', () => {
  const sim = new SimulationCore('serial-test');
  const config = createConfig();

  for (let i = 0; i < 20; i += 1) sim.update(config);

  const serialized = sim.serialize({});
  const sim2 = new SimulationCore('other');
  sim2.loadFromSerialized(serialized);

  assert.equal(sim2.tick, sim.tick);
  assert.equal(sim2.seed, sim.seed);
  assert.equal(sim2.colony.ants.length, sim.colony.ants.length);
  assert.equal(sim2.nestEntrances.length, sim.nestEntrances.length);
  assert.equal(sim2.foodPellets.length, sim.foodPellets.length);
});

test('mid-return save/load preserves adaptive recruitment deposits', () => {
  const config = {
    ...createConfig(),
    adaptiveTrail: true,
    recruitDecayPerStep: 0.97,
    enablePheromones: true,
  };
  const sim = new SimulationCore('mid-return-recruitment');
  const entrance = sim.nestEntrances[0];
  const carrier = sim.colony.ants.find((ant) => ant.role === 'worker');
  carrier.x = entrance.x + 20;
  carrier.y = entrance.y - 10;
  carrier.state = 'RETURN_HOME';
  carrier.carrying = { type: 'food', pelletId: 'mid-return-food', pelletNutrition: 5 };
  carrier.carryingType = 'food';
  carrier.hunger = carrier.hungerMax;
  carrier.health = carrier.healthMax;
  carrier._recruitBudget = 1.6;
  sim.world.terrain[sim.world.index(carrier.x, carrier.y)] = TERRAIN.GROUND;
  sim.colony.rebuildAntGridFromAnts();

  const snapshot = JSON.parse(JSON.stringify(sim.serialize({})));
  const restored = new SimulationCore('different-restore-seed');
  restored.loadFromSerialized(snapshot);
  const restoredCarrier = restored.findAntById(carrier.id);
  const depositIdx = sim.world.index(carrier.x, carrier.y);
  const beforeDeposit = sim.world.toFood[depositIdx];

  assert.equal(restoredCarrier._recruitBudget, 1.6);

  sim.update(config);
  restored.update(config);

  assert.equal(carrier._recruitBudget, 1.6 * 0.97);
  assert.equal(restoredCarrier._recruitBudget, carrier._recruitBudget);
  assert.ok(sim.world.toFood[depositIdx] > beforeDeposit);
  assert.equal(restored.world.toFood[depositIdx], sim.world.toFood[depositIdx]);
  assert.deepEqual(restored.serialize({}), sim.serialize({}));
});

test('save/load preserves the rival colony and combat telemetry', () => {
  const sim = new SimulationCore('rival-save');
  sim.combatSystem.battles = 7;
  const redAntId = sim.rivalColony.ants[0].id;

  const restored = new SimulationCore('other');
  restored.loadFromSerialized(sim.serialize({}));

  assert.equal(restored.rivalColony.homeX, sim.rivalColony.homeX);
  assert.equal(restored.rivalColony.ants.length, sim.rivalColony.ants.length);
  assert.equal(restored.findAntById(redAntId)?.colonyId, 'red');
  assert.equal(restored.combatSystem.battles, 7);
});

test('load preserves breeder ants, breeder allocation and breeder successions', () => {
  const sim = new SimulationCore('breeder-save');
  const serialized = sim.serialize({});
  serialized.colony.ants[0].role = 'breeder';
  serialized.colony.casteAllocation = { workers: 85, soldiers: 10, breeders: 5 };
  serialized.colony.breederSuccessions = 2;

  const restored = new SimulationCore('breeder-restore');
  restored.loadFromSerialized(serialized);

  assert.equal(restored.colony.ants[0].role, 'breeder');
  assert.equal(restored.colony.casteAllocation.breeders, 5);
  assert.equal(restored.colony.breederSuccessions, 2);
});

test('food accounting invariant holds across many ticks (foodStored == all ledger parts)', () => {
  const config = createConfig();
  const sim = new SimulationCore('food-conservation');
  const c = sim.colony;

  // foodStored is the canonical total; it must always equal the bootstrap
  // (virtual) reserve plus the sum of physical nest pellets. Any drift would be
  // silently masked by getTotalStoredFood()'s Math.max, so assert it directly.
  for (let t = 0; t < 300; t += 1) {
    sim.update(config);
    const reconstructed = c._virtualFoodStored
      + c.getNestPelletNutritionTotal()
      + c._foodLedgerAdjustment;
    assert.ok(
      Math.abs(c.foodStored - reconstructed) < 1e-6,
      `tick ${t}: foodStored ${c.foodStored} drifted from the reconstructed ledger ${reconstructed}`,
    );
  }
});

test('save/load preserves the RNG cursor so future ticks stay deterministic', () => {
  const config = createConfig();
  const sim = new SimulationCore('rng-continuity');
  for (let i = 0; i < 15; i += 1) sim.update(config);

  // Reload a mid-run snapshot into a sim seeded differently, to prove the
  // restored cursor (not the seed) is what drives subsequent draws.
  const snapshot = sim.serialize({});
  const reloaded = new SimulationCore('a-totally-different-seed');
  reloaded.loadFromSerialized(snapshot);

  // Advance both from the same restored point; their full state must stay
  // identical. Without RNG-cursor restore, the reloaded run restarts its
  // sequence and diverges within a few ticks.
  for (let i = 0; i < 15; i += 1) {
    sim.update(config);
    reloaded.update(config);
  }
  assert.deepEqual(reloaded.serialize({}), sim.serialize({}));
});

test('serialize stamps the current save schema version', () => {
  const sim = new SimulationCore('schema-stamp');
  assert.equal(sim.serialize({}).schemaVersion, SAVE_SCHEMA_VERSION);
});

test('loadFromSerialized treats a versionless save as legacy (0) and still loads', () => {
  const sim = new SimulationCore('schema-legacy');
  const snap = sim.serialize({});
  delete snap.schemaVersion; // a pre-versioning save
  delete snap.world.nestRadius;

  const restored = new SimulationCore('other');
  restored.loadFromSerialized(snap);

  assert.equal(restored.loadedSchemaVersion, 0);
  assert.equal(restored.migratedSchemaVersion, SAVE_SCHEMA_VERSION);
  assert.equal(restored.colony.ants.length, sim.colony.ants.length);
  assert.ok(restored.world.nestRadius > 0, 'legacy save keeps the constructor default nest radius');
});

test('loadFromSerialized migrates v1 saves to v2 without mutating the source snapshot', () => {
  const sim = new SimulationCore('schema-v1');
  const v1Save = sim.serialize({ casteTargets: { workers: 80, soldiers: 20 } });
  v1Save.schemaVersion = 1;
  const original = JSON.stringify(v1Save);

  const restored = new SimulationCore('other');
  restored.loadFromSerialized(v1Save);

  assert.equal(restored.loadedSchemaVersion, 1);
  assert.equal(restored.migratedSchemaVersion, SAVE_SCHEMA_VERSION);
  assert.equal(restored.serialize({}).schemaVersion, SAVE_SCHEMA_VERSION);
  assert.equal(JSON.stringify(v1Save), original, 'migration must not mutate the caller-owned snapshot');
});

test('loadFromSerialized migrates v2 food-ledger drift into the v3 adjustment', () => {
  const sim = new SimulationCore('schema-v2-ledger');
  const v2Save = sim.serialize({});
  v2Save.schemaVersion = 2;
  v2Save.colony.virtualFoodStored = 0;
  v2Save.colony.foodStored = 8;
  v2Save.colony.nestFoodPellets = [{ x: 128, y: 134, amount: 10 }];
  delete v2Save.colony.foodLedgerAdjustment;

  const restored = new SimulationCore('other');
  restored.loadFromSerialized(v2Save);

  assert.equal(restored.migratedSchemaVersion, SAVE_SCHEMA_VERSION);
  assert.equal(restored.colony._foodLedgerAdjustment, -2);
  assert.equal(
    restored.colony.foodStored,
    restored.colony._virtualFoodStored
      + restored.colony.getNestPelletNutritionTotal()
      + restored.colony._foodLedgerAdjustment,
  );
});

test('loadFromSerialized rejects malformed snapshots without mutating live state', () => {
  const sim = new SimulationCore('malformed-save');
  const before = sim.serialize({});
  const malformed = structuredClone(before);
  malformed.world.toFood.pop();

  assert.throws(
    () => sim.loadFromSerialized(malformed),
    /toFood.*invalid length/,
  );
  assert.deepEqual(sim.serialize({}), before, 'failed restore must leave the active simulation intact');
});

test('loadFromSerialized rejects missing world or malformed ant state', () => {
  const sim = new SimulationCore('malformed-save-shape');
  assert.throws(() => sim.loadFromSerialized({}), /missing world or colony state/);

  const malformed = sim.serialize({});
  malformed.colony.ants[0] = null;
  assert.throws(() => sim.loadFromSerialized(malformed), /invalid ant list/);
});

test('loadFromSerialized rejects invalid nest coordinates before replacing live state', () => {
  const sim = new SimulationCore('malformed-save-nest');
  const before = sim.serialize({});
  const malformed = structuredClone(before);
  malformed.world.nestX = -1;

  assert.throws(() => sim.loadFromSerialized(malformed), /invalid nest coordinates/);
  assert.deepEqual(sim.serialize({}), before);
});

test('loadFromSerialized flags a newer-than-supported save but still loads', () => {
  const sim = new SimulationCore('schema-future');
  const snap = sim.serialize({});
  snap.schemaVersion = SAVE_SCHEMA_VERSION + 5;

  const restored = new SimulationCore('other');
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    restored.loadFromSerialized(snap);
  } finally {
    console.warn = origWarn;
  }

  assert.equal(restored.loadedSchemaVersion, SAVE_SCHEMA_VERSION + 5);
  assert.ok(
    warnings.some((w) => w.includes('newer than this build')),
    'should emit a forward-compatibility diagnostic',
  );
});

test('loadFromSerialized preserves pellet reservation state', () => {
  const sim = new SimulationCore('serial-food-pellets');
  const firstPellet = sim.foodPellets[0];
  assert.ok(firstPellet, 'Expected an initial food pellet');

  firstPellet.takenByAntId = 'ant-locked';

  const serialized = sim.serialize({});
  const sim2 = new SimulationCore('other');
  sim2.loadFromSerialized(serialized);

  const restored = sim2.foodPellets.find((pellet) => pellet.id === firstPellet.id);
  assert.ok(restored, 'Expected pellet to be restored by id');
  assert.equal(restored.takenByAntId, 'ant-locked');
});

test('loadFromSerialized handles missing nestEntrances gracefully', () => {
  const sim = new SimulationCore('missing-entrances');
  const config = createConfig();
  sim.update(config);

  const serialized = sim.serialize({});
  delete serialized.nestEntrances;

  const sim2 = new SimulationCore('other');
  sim2.loadFromSerialized(serialized);

  assert.equal(sim2.nestEntrances.length, 1, 'Should create default entrance');
});

// --- Engine lifecycle wiring ---

test('dig-system entrance callback stays wired across nest tool and clearWorld', () => {
  const sim = new SimulationCore('lifecycle-callback');
  assert.equal(typeof sim.digSystem.onNewEntrance, 'function', 'reset should wire onNewEntrance');

  // Moving the nest and clearing the world both rebuild the dig system; the
  // entrance-registration callback must survive both, or surfacing tunnels
  // would silently stop registering entrances after those actions.
  sim.applyTool('nest', sim.world.nestX, sim.world.nestY, 4);
  assert.equal(typeof sim.digSystem.onNewEntrance, 'function', 'nest tool must rewire onNewEntrance');

  sim.clearWorld();
  assert.equal(typeof sim.digSystem.onNewEntrance, 'function', 'clearWorld must rewire onNewEntrance');
});

// --- Reset ---

test('reset clears tick and reinitializes state', () => {
  const sim = new SimulationCore('reset-test');
  const config = createConfig();

  for (let i = 0; i < 50; i += 1) sim.update(config);
  assert.ok(sim.tick > 0);

  sim.reset('new-seed');

  assert.equal(sim.tick, 0);
  assert.equal(sim.seed, 'new-seed');
  assert.ok(sim.colony.ants.length > 0);
});

// --- Clear World ---

test('clearWorld resets terrain but preserves colony', () => {
  const sim = new SimulationCore('clear-test');
  const config = createConfig();

  for (let i = 0; i < 10; i += 1) sim.update(config);
  const antCount = sim.colony.ants.length;

  sim.clearWorld();

  assert.equal(sim.colony.ants.length, antCount, 'Colony should survive clear');
  assert.equal(sim.foodPellets.length, 0, 'Food pellets should be cleared');
  assert.equal(sim.world.toFood[sim.world.index(5, 5)], 0, 'Pheromones should be cleared');
});

// --- Excavation Callback ---

test('excavation tracks totals and only hauled dirt grows the mound', () => {
  const sim = new SimulationCore('excavation-test');
  const entrance = sim.nestEntrances[0];
  const soilBefore = entrance.soilOnSurface;

  sim.onExcavate(5, sim.world.nestX, sim.world.nestY + 10);
  assert.ok(entrance.excavatedSoilTotal > 0);
  assert.equal(entrance.soilOnSurface, soilBefore, 'digging alone does not grow the mound');

  sim.onDepositDirt(5, sim.world.nestX, sim.world.nestY);
  assert.ok(entrance.soilOnSurface > soilBefore, 'a deposit at the rim grows the mound');
});

// --- Auto Dig ---

test('toggleAutoDig returns new state', () => {
  const sim = new SimulationCore('autodig-test');

  const enabled = sim.toggleAutoDig();
  assert.equal(enabled, true);

  const disabled = sim.toggleAutoDig();
  assert.equal(disabled, false);
});

// --- Determinism ---

test('same seed produces identical results after many ticks', () => {
  const config = createConfig();

  const simA = new SimulationCore('determinism-deep');
  const simB = new SimulationCore('determinism-deep');

  for (let i = 0; i < 60; i += 1) {
    simA.update(config);
    simB.update(config);
  }

  const snapA = simA.serialize({});
  const snapB = simB.serialize({});

  assert.deepEqual(snapA, snapB, 'Same seed should produce identical state');
});

function hashString(value) {
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash << 5) + hash) ^ value.charCodeAt(i);
  }
  return hash >>> 0;
}

test('deterministic replay hash remains stable for fixed seed + ticks', () => {
  const config = createConfig();
  const ticks = 90;

  const simA = new SimulationCore('replay-hash-seed');
  const simB = new SimulationCore('replay-hash-seed');
  const simC = new SimulationCore('replay-hash-seed-alt');

  for (let i = 0; i < ticks; i += 1) {
    simA.update(config);
    simB.update(config);
    simC.update(config);
  }

  const hashA = hashString(JSON.stringify(simA.serialize({})));
  const hashB = hashString(JSON.stringify(simB.serialize({})));
  const hashC = hashString(JSON.stringify(simC.serialize({})));

  assert.equal(hashA, hashB, 'Replay hash should match for identical seed and tick count');
  assert.notEqual(hashA, hashC, 'Replay hash should differ for a different seed');
});

test('ant sense choose apply phases preserve the captured replay baseline', () => {
  // Captured immediately before extracting Ant.update into explicit phases.
  // Update this only alongside an intentional simulation behavior change.
  // Re-captured for v0.57.0: the second colony, contested food layout, and
  // deterministic collision combat intentionally change the replay.
  // Re-captured for v0.57.3: completed local actions no longer trigger fallback
  // movement or consume its steering RNG draws.
  // Re-captured for v0.57.5: disabled breeder hatching reallocates the former
  // breeder share between the active worker and soldier castes.
  // Re-captured for v0.57.6: returning carriers persist their adaptive
  // recruitment budgets in the serialized ant substate.
  // Re-captured for v0.57.9: chamber branches now use distinct shuffled
  // directions and begin on carved chamber-edge tiles.
  // Re-captured for v0.57.11: widening excavation is fully counted and dirt
  // cargo preserves the exact removed-soil volume.
  // Baseline captured before day/night; pinned off so it stays a guard on ant phases.
  const config = sanitizeTickConfig({ ...getDefaultConfig(), dayNightEnabled: false });
  const sim = new SimulationCore('ant-phase-baseline');

  for (let i = 0; i < 360; i += 1) sim.update(config);

  // The new rival telemetry counters do not participate in simulation decisions.
  const replayHash = hashString(JSON.stringify(sim.serialize({}), (key, value) => key === 'rivalStats' ? undefined : value));
  // v0.60.0: rival work parity, excavation, and aggression from master,
  // plus seeded ant-lion predation and persisted predator lifecycle.
  // v0.62.0: timed duels, both colonies hunting, enemySeekBias soldier raids.
  // v0.62.1: tunnel-field nest exits, fed foragers keep searching, no
  // ownerless centre nest, dig branches confined to each colony's side.
  // v0.63.0: seeded close-fight outcomes and survivor wounds.
  // v0.66.0: vitals, pursuit, predation and shared work allocation.
  // v0.67.0: nurse-fed brood, chamber routes, age-based jobs and colony trails.
  // v0.68.0: nurses only respond to hungry brood inside their sensing radius.
  // v0.69.0: diggers skip fronts another ant is digging (no queueing).
  // v0.77.0: save gains colony.breederSuccessions. Behaviour is unchanged at
  // the default 0% breeder allocation: without that field the hash is still
  // 3764991731.
  // v0.79.0: save gains queen.age and colony.queenDeathsByCause (queen aging).
  // Behaviour is unchanged over this window: with those fields stripped the
  // hash is still 104933363.
  // v0.83.0: nest chores (idle nurses spread brood, idle diggers spread food
  // stacks), nurse feed claims, rations drawn from the nearest stack, eggs laid
  // at the queen's tile, and the save gains ant.nestTask / larva.carriedBy.
  // v0.83.1: idle nurses and diggers rest inside the nest instead of
  // following the food trail out of the mouth, idle ants in a crowd keep
  // drifting, and a digger keeps the dig front it chose while it stays open
  // (the save gains ant.digFront).
  // v0.85.0: corpses are carried out to a surface midden.
  // v0.86.0: haulers drop dirt on the mound rim and only deposits grow the
  // mound (the save copies cargo instead of aliasing it).
  // v0.87.0: ant-lion pits hold an ant for a seeded struggle it may escape.
  // v0.89.0: the queen ambles around her royal chamber (seeded rests and
  // targets drawn from the colony rng).
  // v0.91.0: serialized colony state gains queenHeirId (heir walk).
  // v0.93.0: duels leave danger scent and workers near an alarm panic-dash.
  // v0.95.0: free hunters join adjacent duels (summed/split damage; duel
  // save entries gain blackExtras/redExtras).
  // v0.96.0: raid starts scale with a decaying enemy-contact value (saved as
  // ant.enemyContact).
  // v0.97.0: underground feeders hold face to face 3-5 ticks (save gains
  // ant feedHold/feedCooldown).
  // v0.98.0: save gains largePrey. Behaviour is unchanged with no beetle on the
  // map: without that field the hash is still 4040702376.
  // v0.99.0: large prey is on by default, so a beetle spawns in the first 360
  // ticks. With largePreyEnabled false the hash is still 994974984.
  // v0.101.0: save gains predators (the spider system). Spiders are off by
  // default, so behaviour is unchanged: without that field the hash is still
  // 1999598669.
  // v0.102.0: spiders on by default. No spider spawns inside this 360-tick
  // window; the hash changes only because the saved predators.spawnClock now
  // counts up (24-seed x 16000-tick A/B showed no harm).
  // v0.118.0: larval feedback on by default changes the queen's laying speed.
  // With queenLarvalFeedback false the hash is still 4090300210.
  // v0.119.0: workers gain a drawn bodySize (minims). Behaviour is unchanged:
  // with that field stripped from the save the hash is still 319630137.
  const withoutSize = JSON.stringify(sim.serialize({}), (key, value) => (key === 'bodySize' || key === 'rivalStats' ? undefined : value));
  assert.equal(hashString(withoutSize), 319630137);
  assert.equal(replayHash, 1595433375);
});

// Survival regression: with the PRODUCTION defaults, the black colony used to peak
// ~129 ants then starve to zero by ~tick 6000 (132 starvation deaths, ~215
// pellets left uncollected). The throughput lift (foodVisionRadius), soldier-
// caste cut, and demand-tracking food respawn (v0.33.0–v0.36.0) fixed it.
// Global need-aware respawning (v0.57.4) must sustain the rival colony too.
// This test fails if either colony regresses into collapse.
// See docs/starvation-collapse-rca-2026-06-02.md.
test('both colonies survive long-run on production defaults (no starvation collapse)', () => {
  // 6000 ticks is past the original collapse point (the unfixed colony reached
  // zero ants by ~tick 6000). Kept here rather than higher to bound test
  // runtime; bench/starvation-trace.mjs covers the longer horizon.
  const config = sanitizeTickConfig(getDefaultConfig());
  const sim = new SimulationCore('tick-profile');
  for (let i = 0; i < 6000; i += 1) sim.update(config);

  const colonies = [
    ['black', sim.colony],
    ['red', sim.rivalColony],
  ];
  for (const [label, colony] of colonies) {
    const ants = colony.ants.length;
    const dc = colony.deathsByCause;
    assert.ok(
      colony.queen.alive,
      `${label} queen should survive to tick 6000 (deathsByCause=${JSON.stringify(dc)})`,
    );
    assert.ok(
      ants > 50,
      `${label} colony should sustain a healthy population, not collapse — got ${ants} ants `
      + `at tick 6000 (deathsByCause=${JSON.stringify(dc)})`,
    );
  }
});


test('surface food cap pauses real drops and resumes after an ant collects food', () => {
  const sim = new SimulationCore('surface-cap-real-ticks');
  sim.clearWorld();
  for (const colony of [sim.colony, sim.rivalColony]) {
    for (const ant of colony.ants) {
      ant.hunger = ant.hungerMax;
      ant.health = ant.healthMax;
    }
  }
  const config = {
    ...getDefaultConfig(),
    maxSurfacePellets: 10,
    minSurfacePellets: 0,
    // Keep the hunger trigger active; only the cap can suppress replenishment.
    foodMinReserve: 1_000_000,
    foodRespawnCooldownTicks: 0,
    foodDropDistanceMin: 10,
    foodDropDistanceRange: 0,
  };
  const freeCount = () => sim.foodPellets.filter((p) => p.takenByAntId == null).length;

  // Run the entire tick pipeline and the real spawnFoodCluster callback.
  sim.update(config);
  assert.equal(freeCount(), 10, 'first drop fits the capacity instead of spawning a full cluster');
  const initialPellets = [...sim.foodPellets];
  const nextIdAtCapacity = sim.nextPelletId;
  let pausedTicks = 0;
  let collectedPellet;
  for (let i = 0; i < 100; i += 1) {
    sim.update(config);
    assert.equal(freeCount(), 10, 'every tick respects the free-food cap');
    collectedPellet = initialPellets.find((p) => p.takenByAntId != null);
    if (collectedPellet) break;
    assert.equal(sim.nextPelletId, nextIdAtCapacity, 'no new pellets while at capacity');
    pausedTicks += 1;
  }

  assert.ok(pausedTicks > 0, 'replenishment stays paused across real ticks');
  assert.ok(collectedPellet, 'a real ant must collect an original pellet within 100 ticks');
  assert.ok(sim.findAntById(collectedPellet.takenByAntId), 'the collector is a living simulation ant');
  assert.ok(sim.nextPelletId > nextIdAtCapacity, 'collection allows the real spawning path to resume');
  assert.ok(sim.foodPellets.some((p) => !initialPellets.includes(p)), 'replenishment adds a new pellet');
});

test('active foraging fields survive a midgame JSON save and replay', () => {
  const sim = new SimulationCore('review-reload-midgame');
  const config = getDefaultConfig();
  for (let i = 0; i < 700; i += 1) sim.update(config);
  const snapshot = JSON.parse(JSON.stringify(sim.serialize({})));
  assert.ok(snapshot.world.sparseFields?.harvest.length > 0);
  assert.ok(snapshot.world.redTrails);
  const restored = new SimulationCore('midgame-reload');
  restored.loadFromSerialized(snapshot);
  for (let i = 0; i < 25; i += 1) {
    sim.update(config);
    restored.update(config);
  }
  assert.equal(JSON.stringify(restored.serialize({})), JSON.stringify(sim.serialize({})));
});

// --- Breeder lifecycle (v0.77.0) ---

test('a breeder caught on the surface walks home into the nest', () => {
  const sim = new SimulationCore('breeder-return');
  const config = sanitizeTickConfig(getDefaultConfig());
  const colony = sim.colony;
  const entrance = sim.nestEntrances[0];
  let start = null;
  for (let dy = 3; dy < 15 && !start; dy += 1) {
    const x = entrance.x + 3;
    const y = entrance.y - dy;
    if (!sim.world.isUndergroundTile(x, y) && sim.world.isPassable(x, y)) start = { x, y };
  }
  assert.ok(start, 'found a passable surface tile above the entrance');
  const breeder = colony.ants.find((ant) => ant.role === 'worker');
  breeder.role = 'breeder';
  breeder.state = 'BREEDER_RETURN';
  breeder.carrying = null;
  breeder.x = start.x;
  breeder.y = start.y;
  breeder.health = breeder.healthMax;
  breeder.hunger = breeder.hungerMax;
  colony.rebuildAntGridFromAnts();

  let home = false;
  for (let t = 0; t < 600 && !home && breeder.alive; t += 1) {
    sim.update(config);
    home = sim.world.isUndergroundTile(breeder.x, breeder.y) && breeder.y > entrance.y;
  }
  assert.ok(home, 'breeder returned underground');
});

test('breeder allocation raises a fed, nest-resident breeder caste in a full run', () => {
  const sim = new SimulationCore('breeder-full-run');
  const config = sanitizeTickConfig(getDefaultConfig());
  sim.colony.setCasteAllocation({ workers: 85, soldiers: 10, breeders: 5 });

  for (let t = 0; t < 3000; t += 1) sim.update(config);

  const breeders = sim.colony.ants.filter((ant) => ant.role === 'breeder');
  assert.ok(breeders.length > 0, 'breeders hatched');
  for (const breeder of breeders) {
    assert.equal(sim.world.isUndergroundTile(breeder.x, breeder.y), true, 'breeders live in the nest');
    assert.ok(breeder.hunger > 0, 'breeders are fed');
  }
  assert.equal(sim.colony.queen.alive, true);
});

test('clearWorld drops dug entrances, nest pellets of both colonies, and entombed ants', () => {
  const sim = new SimulationCore('clear-dug-world');
  const { world } = sim;
  // Simulate a dug side entrance for each colony.
  sim.digSystem.onNewEntrance(sim.world.nestX - 30, world.entranceY);
  sim.rivalDigSystem.onNewEntrance(sim.rivalColony.homeX + 25, world.entranceY);
  assert.equal(sim.nestEntrances.length, 2);
  assert.equal(sim.rivalNestEntrances.length, 2);
  // Food stored as pellets in both nests.
  for (const colony of [sim.colony, sim.rivalColony]) {
    const point = colony.getNestFoodDropPoint();
    colony.depositPellet(10, point.x, point.y);
  }
  const storedBefore = [sim.colony.foodStored, sim.rivalColony.foodStored];
  // An ant deep in a tunnel that the clear will fill back in.
  const tunnelX = sim.world.nestX - 20;
  const tunnelY = world.nestY + 30;
  world.setTerrain(world.index(tunnelX, tunnelY), TERRAIN.TUNNEL);
  const buried = sim.colony.ants[0];
  buried.x = tunnelX;
  buried.y = tunnelY;
  world.harvest[world.index(10, 10)] = 1;

  sim.clearWorld();

  assert.deepEqual(sim.nestEntrances.map((e) => e.id), ['entrance-main']);
  assert.deepEqual(sim.rivalNestEntrances.map((e) => e.id), ['entrance-red']);
  for (const [i, colony] of [sim.colony, sim.rivalColony].entries()) {
    assert.equal(colony.nestFoodPellets.length, 0, `${colony.id} nest pellets cleared`);
    assert.equal(colony.foodStored, storedBefore[i], `${colony.id} keeps its stored food`);
    const gap = colony.foodStored - colony._virtualFoodStored
      - colony.getNestPelletNutritionTotal() - colony._foodLedgerAdjustment;
    assert.ok(Math.abs(gap) < 1e-9, `${colony.id} ledger drifted by ${gap}`);
    for (const ant of colony.ants) {
      assert.ok(world.isPassable(ant.x, ant.y), `${colony.id} ant ${ant.id} entombed at ${ant.x},${ant.y}`);
    }
  }
  assert.equal(world.harvest[world.index(10, 10)], 0, 'harvest field cleared');
});

test('food clusters skip impassable water but still allow passable hazards', () => {
  const sim = new SimulationCore('food-in-water');
  const before = sim.foodPellets.length;
  sim.applyTool('water', 20, 20, 2);
  sim.spawnFoodCluster(20, 20, 0, 3);
  assert.equal(sim.foodPellets.length, before);
  sim.applyTool('hazard', 20, 20, 2);
  sim.spawnFoodCluster(20, 20, 0, 3);
  assert.equal(sim.foodPellets.length, before + 3);
});

for (const tool of ['erase', 'fill']) {
  test(`${tool} clears local signals and allows fresh harvest without double decay`, () => {
    const sim = new SimulationCore('tool-signals');
    const { world } = sim;
    const x = world.nestX;
    const y = tool === 'fill' ? world.nestY + 3 : world.nestY - 10;
    const idx = world.index(x, y);
    const other = world.index(x + 5, y);
    for (const tx of [x, x + 5]) {
      world.depositRecruit(world.index(tx, y), 1);
      world.depositExplored(world.index(tx, y), 1);
      world.paintHarvest(tx, y, 0, 1, 2);
      world.depositCombatAlarm(tx, y, 10);
    }
    sim.applyTool(tool, x, y, 1);
    for (const field of [world.recruit, world.explored, world.harvest]) {
      assert.equal(field[idx], 0);
      assert.equal(field[other], 1);
    }
    assert.deepEqual(world.combatAlarms.map(a => a.x), [x + 5]);
    world.paintHarvest(x, y, 0, 1, 2);
    world.updatePheromones(getDefaultConfig(), 1);
    assert.ok(world.harvest[other] < 1 && world.harvest[other] > 0);
    assert.equal(world.harvest[idx], world.harvest[other]);
  });
}

test('surface brush edges leave the underground shaft and its scent intact', () => {
  for (const tool of ['wall', 'water', 'hazard', 'erase']) {
    const sim = new SimulationCore('brush-edge');
    const { world } = sim;
    const idx = world.index(world.nestX, world.nestY + 1);
    assert.equal(world.terrain[idx], TERRAIN.TUNNEL);
    world.depositToHome(idx, 1);
    sim.applyTool(tool, world.nestX, world.nestY - 1, 6);
    assert.equal(world.terrain[idx], TERRAIN.TUNNEL, tool);
    assert.equal(world.toHome[idx], 1, tool);
  }
});

test('both colonies report occupancy before the first tick of a fresh or restored game', () => {
  const sim = new SimulationCore('initial-occupancy');
  const restored = new SimulationCore('copy');
  restored.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  for (const run of [sim, restored]) {
    for (const colony of [run.colony, run.rivalColony]) {
      for (const { x, y } of colony.ants) {
        const expected = colony.ants.filter(ant => ant.alive && ant.x === x && ant.y === y).length;
        assert.equal(colony.countAntsAt(x, y), expected);
      }
    }
  }
});

test('wall and water brushes skip food, live prey and the entrance', () => {
  const sim = new SimulationCore('occupied-brush');
  sim.clearWorld();
  const c = getDefaultConfig();
  sim.spawnFoodCluster(20, 20, 0, 1);
  sim.dropLargePrey(20, 20, c);
  sim.dropSpider(20, 20, c);
  assert.ok(sim.applyTool('water', 20, 20, 2).skipped);
  assert.equal(sim.world.terrain[sim.world.index(20, 20)], TERRAIN.GROUND);
  const e = sim.nestEntrances[0];
  assert.ok(sim.applyTool('wall', e.x, e.y, 2).skipped);
  assert.ok(sim.world.isPassable(e.x, e.y));
  const copy = new SimulationCore('other');
  copy.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  assert.equal(copy.foodPellets.length, sim.foodPellets.length);
  assert.equal(copy.world.largePrey.length, 1);
  assert.equal(copy.world.predators.length, 1);
});

test('post-fill sealed food is retained and cannot be consumed until reconnected', () => {
  const sim = new SimulationCore('sealed-pantry');
  const c = sim.colony;
  c.consumeFromStore(c.foodStored);
  assert.equal(c.depositPellet(40, c.homeX - 4, c.homeY + 7), 40);
  const pellet = c.nestFoodPellets[0];
  const { x, y } = pellet;
  // Keep the pantry tile but sever every adjacent walking edge.
  c.ants = [];
  c.rebuildAntGridFromAnts();
  c.queen.x = x + 3;
  c.queen.y = y;
  assert.ok(sim.world.isPassable(c.queen.x, c.queen.y));
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      sim.applyTool('fill', x + dx, y + dy, 0);
    }
  }
  assert.equal(c.getAccessibleStoredFood(), 0);
  assert.equal(c.consumeFromStore(40), 0);
  assert.equal(c.foodStored, 40);
  const copy = new SimulationCore('other');
  copy.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  assert.equal(copy.colony.consumeFromStore(40), 0);
  sim.applyTool('dig', x, y, 2);
  assert.equal(c.getAccessibleStoredFood(), 40);
  assert.equal(c.consumeFromStore(40), 40);
  assert.equal(c.foodStored, 0);
});

test('a hungry forager leaves the nest when all stored food is sealed off', () => {
  const sim = new SimulationCore('sealed-forager');
  const c = sim.colony;
  const config = { ...getDefaultConfig(), dayNightEnabled: false };
  c.consumeFromStore(c.foodStored);
  c.depositPellet(40, c.homeX - 4, c.homeY + 7);
  const { x, y } = c.nestFoodPellets[0];
  const ant = c.ants.find((a) => a.role === 'worker');
  c.ants = [ant];
  Object.assign(ant, { x: x + 3, y, workFocus: 'forage', hunger: ant.hungerMax * 0.2, state: 'RETURN_NEST_TO_EAT' });
  Object.assign(c.queen, { x: x + 3, y });
  c.rebuildAntGridFromAnts();
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) if (dx || dy) sim.applyTool('fill', x + dx, y + dy, 0);
  }
  assert.equal(c.getAccessibleStoredFood(), 0);
  const entrance = sim.nestEntrances[0];
  const context = { inNest: true, inNestInterior: true, entrance };
  foragerExitNest(ant, sim.world, c, sim.rng, config, context);
  assert.equal(ant.state, 'EXIT_NEST');
});

// One pellet on a pantry tile with every neighbour filled, the queen outside it.
function sealedPantry(seed) {
  const sim = new SimulationCore(seed);
  const c = sim.colony;
  c.consumeFromStore(c.foodStored);
  c.depositPellet(40, c.homeX - 4, c.homeY + 7);
  const { x, y } = c.nestFoodPellets[0];
  const [inside, outside] = c.ants.filter((a) => a.role === 'worker');
  c.ants = [inside, outside];
  Object.assign(inside, { x, y });
  Object.assign(outside, { x: x + 3, y });
  Object.assign(c.queen, { x: x + 3, y });
  c.rebuildAntGridFromAnts();
  // Fill skips occupied tiles, so the pantry and both ants keep theirs.
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) if (dx || dy) sim.applyTool('fill', x + dx, y + dy, 0);
  }
  return { sim, c, x, y, inside, outside };
}
const ledgerGap = (c) => c.foodStored - c._virtualFoodStored
  - c.getNestPelletNutritionTotal() - c._foodLedgerAdjustment;

test('each ant eats only the stored food it can reach', () => {
  const { sim, c, x, y, inside, outside } = sealedPantry('ant-reach');
  const config = getDefaultConfig();
  for (const ant of [inside, outside]) {
    Object.assign(ant, { hunger: ant.hungerMax * 0.05, _lastNestEatTick: -1e6 });
  }
  assert.equal(c.getAccessibleStoredFood(), 0, 'the queen is cut off from the pantry');
  assert.equal(c.getAccessibleStoredFood(outside.x, outside.y), 0);
  assert.equal(c.getAccessibleStoredFood(c.homeX, 5), 0, 'so is an ant out on the surface');
  assert.equal(c.getAccessibleStoredFood(inside.x, inside.y), 40);
  assert.equal(tryEatFromNest(outside, c, true, config), false);
  assert.equal(tryEatFromNest(inside, c, true, config), true);
  assert.ok(c.foodStored < 40);
  assert.ok(Math.abs(ledgerGap(c)) < 1e-9);

  sim.applyTool('dig', x, y, 2);
  assert.equal(c.getAccessibleStoredFood(outside.x, outside.y), c.foodStored, 'reopened');
  assert.equal(tryEatFromNest(outside, c, true, config), true);
});

test('an ant sealed in a pocket cannot eat the starting ration or answer the queen', () => {
  const { c, inside, outside } = sealedPantry('ant-pocket');
  c.foodStored += 100;
  c._virtualFoodStored += 100;
  assert.equal(c.getAccessibleStoredFood(inside.x, inside.y), 40);
  assert.equal(c.getAccessibleStoredFood(outside.x, outside.y), 100);
  assert.deepEqual(c.findRationSource(inside.x, inside.y), { x: inside.x, y: inside.y });
  assert.equal(c.consumeRationAt(60, inside.x, inside.y), 40);
  assert.equal(c.consumeFromStore(60, inside.x, inside.y), 0);
  assert.equal(c._virtualFoodStored, 100);
  assert.ok(Math.abs(ledgerGap(c)) < 1e-9);
  assert.equal(c.findNearestWorkerTo(inside.x, inside.y), outside, 'the walled-off worker is no courier');
});

test('a run with sealed food in both colonies continues identically after save and load', () => {
  const config = sanitizeTickConfig(getDefaultConfig());
  const sim = new SimulationCore('sealed-reload');
  const pockets = [sim.colony, sim.rivalColony].map((c) => {
    c.depositPellet(40, c.homeX - 4, c.homeY + 7);
    const { x, y } = c.nestFoodPellets[0];
    // Clear the 5x5 block, because fill skips occupied tiles; shut one hungry
    // worker in with the pellet.
    Object.assign(c.queen, { x: x + 3, y });
    for (const ant of c.ants) {
      if (Math.max(Math.abs(ant.x - x), Math.abs(ant.y - y)) <= 2) Object.assign(ant, { x: x + 3, y });
    }
    const shut = c.ants.find((ant) => ant.role === 'worker');
    Object.assign(shut, { x, y, hunger: shut.hungerMax * 0.1 });
    c.rebuildAntGridFromAnts();
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === 2) sim.applyTool('fill', x + dx, y + dy, 0);
      }
    }
    return { c, x, y };
  });
  // Save while both pockets are shut: diggers soon tunnel back in.
  for (let t = 0; t < 4; t += 1) sim.update(config);
  for (const { c, x, y } of pockets) {
    const left = c.nestFoodPellets.filter((p) => Math.abs(p.x - x) < 2 && Math.abs(p.y - y) < 2)
      .reduce((sum, p) => sum + p.amount, 0);
    assert.ok(left > 0 && left < 40, `the shut-in ant ate from its own pellet (${left} left)`);
    assert.equal(c.getAccessibleStoredFood(x, y), left, 'the pocket is still sealed');
    assert.ok(c.getAccessibleStoredFood() <= c.foodStored - left + 1e-9);
  }
  const copy = new SimulationCore('other');
  copy.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  for (let t = 0; t < 400; t += 1) { sim.update(config); copy.update(config); }
  assert.deepEqual(JSON.parse(JSON.stringify(copy.serialize({}))), JSON.parse(JSON.stringify(sim.serialize({}))));
  for (const c of [sim.colony, sim.rivalColony]) assert.ok(Math.abs(ledgerGap(c)) < 1e-6);
});

test('finite pellet supply makes no automatic drops and seasonal supply uses its own seeded stream', () => {
  const a = new SimulationCore('habitat'), b = new SimulationCore('habitat');
  a.clearWorld(); b.clearWorld();
  const base = { ...getDefaultConfig(), foodRespawnCooldownTicks: 10 };
  a.foodEconomySystem.update({ tick: 10, config: { ...base, foodSupplyMode: 1 }, foodPellets: a.foodPellets });
  assert.equal(a.foodPellets.length, 0);
  const before = a.rng.snapshot();
  b.colony.foodStored = 10000;
  b.rivalColony.foodStored = 10000;
  for (const sim of [a, b]) {
    sim.foodEconomySystem.update({ tick: 10, config: { ...base, foodSupplyMode: 2 }, foodPellets: sim.foodPellets });
  }
  assert.ok(a.foodPellets.length > 0);
  assert.deepEqual(a.foodPellets, b.foodPellets);
  assert.deepEqual(a.rng.snapshot(), before);
});

test('external casualty promotes a surviving combatant and retains timer across load', () => {
  const sim = new SimulationCore('duel-reconcile');
  sim.clearWorld();
  const c = getDefaultConfig();
  const [lead, joiner] = sim.colony.ants.filter(a => a.role === 'soldier');
  const [opponent] = sim.rivalColony.ants.filter(a => a.role === 'soldier');
  assert.ok(lead && joiner && opponent);
  sim.colony.ants = [lead, joiner];
  sim.rivalColony.ants = [opponent];
  for (const [ant, x] of [[lead, 20], [joiner, 22], [opponent, 21]]) { ant.x = x; ant.y = 20; }
  sim.colony.rebuildAntGridFromAnts(); sim.rivalColony.rebuildAntGridFromAnts();
  sim.combatSystem.resolve(sim.colony, sim.rivalColony, c);
  assert.equal(sim.combatSystem.activeDuelCount, 1);
  const duel = sim.combatSystem.duels[0];
  assert.equal(duel.blackExtras.length, 1);
  const previous = duel.ticksLeft;
  duel.black.alive = false;
  sim.colony.removeDeadAnts();
  // A legacy snapshot had the stale lead ID.
  const legacy = JSON.parse(JSON.stringify(sim.serialize({})));
  sim.combatSystem.reconcile();
  const copy = new SimulationCore('other');
  copy.loadFromSerialized(legacy);
  assert.deepEqual(copy.combatSystem.serialize(), sim.combatSystem.serialize());
  assert.equal(copy.combatSystem.duels[0].ticksLeft, previous);
  const canonical = new SimulationCore('canonical');
  canonical.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  for (let i = 0; i < 200; i++) { canonical.update(c); copy.update(c); }
  assert.deepEqual(copy.serialize({}), canonical.serialize({}));
});

test('experimental larval-only feeding reserves nutrition consumption for stages 2 and 3', () => {
  const sim = new SimulationCore('feeding-stages');
  const c = sim.colony;
  const x = c.queen.x, y = c.queen.y;
  c.larvae = [1, 2, 3, 4].map(stage => ({ stage, progress: 0, x, y, nutrition: 2 }));
  c.queen.brood = 4;
  const config = { ...getDefaultConfig(), larvalOnlyFeeding: 1, broodTemperatureEnabled: false,
    queenLayingMinHealth: 1, queenEggTicks: 100, broodDevelopmentNutrition: 24 };
  sim.update(config);
  assert.equal(c.larvae[0].nutrition, 2);
  assert.equal(c.larvae[3].nutrition, 2);
  assert.ok(c.larvae[1].nutrition < 2 && c.larvae[2].nutrition < 2);
  assert.ok(c.larvae.every(l => l.progress > 0));
  c.larvae[0].nutrition = 0;
  c.larvae[3].nutrition = 0;
  assert.equal(c.findHungryLarvaAt(x, y), null);
  c.larvae[1].nutrition = 0;
  assert.equal(c.findHungryLarvaAt(x, y), c.larvae[1]);
});

test('both colonies produce rolling telemetry and preserve their aggregate counters on reload', () => {
  const sim = new SimulationCore('dual-telemetry');
  const config = getDefaultConfig();
  for (let i = 0; i < 30; i++) sim.update(config);
  assert.equal(sim.stats.getLatest().tick, 30);
  assert.equal(sim.rivalStats.getLatest().tick, 30);
  assert.equal(sim.rivalStats.getLatest().population, sim.rivalColony.ants.length);
  const copy = new SimulationCore('other');
  copy.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  assert.deepEqual(copy.rivalStats.serialize(), sim.rivalStats.serialize());
});
