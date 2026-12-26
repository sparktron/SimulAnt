import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { TERRAIN } from '../src/sim/world.js';
import { Ant } from '../src/sim/ant.js';
import { SeededRng } from '../src/sim/rng.js';
import { getDefaultConfig } from '../src/ui/params.js';

test('ant lions spawn deterministically on clear surface ground, with a hard cap of four', () => {
  const a = new SimulationCore('ant-lions');
  const b = new SimulationCore('ant-lions');
  assert.equal(a.world.antLions.length, 4);
  assert.deepEqual(a.antLionSystem.serialize(), b.antLionSystem.serialize());
  for (const lion of a.world.antLions) {
    assert.equal(a.world.terrain[a.world.index(lion.x, lion.y)], TERRAIN.GROUND);
    assert.ok(lion.y < a.world.nestY - 5);
  }
  for (let i = 0; i < 100; i += 1) a.antLionSystem.spawn();
  assert.equal(a.world.antLions.length, 4);
  assert.notDeepEqual(a.world.antLions, new SimulationCore('different').world.antLions);
});

test('unfed ant lions lose health after the grace period, die, and refill gradually', () => {
  const sim = new SimulationCore('starvation');
  const system = sim.antLionSystem;
  const config = { antLionStarvationTicks: 2, antLionStarvationDamage: 50, antLionSpawnInterval: 10 };
  system.update([], config);
  system.update([], config);
  assert.equal(system.lions[0].health, 100);
  system.update([], config);
  assert.equal(system.lions[0].health, 50);
  system.update([], config);
  assert.equal(system.lions.length, 0);
  for (let i = 0; i < 6; i += 1) system.update([], config);
  assert.equal(system.lions.length, 1);
});

// One-tick struggle with no escape, so tests can reason about kills directly.
const QUICK_TRAP = Object.freeze({
  antLionTrapMinTicks: 1, antLionTrapMaxTicks: 1, antLionEscapeChance: 0, antLionRescueEscapeChance: 0,
});

test('ant lions eat either colony, recover health, respect cooldown, and maintain occupancy', () => {
  const sim = new SimulationCore('feeding');
  const system = sim.antLionSystem;
  const lion = system.lions[0];
  lion.health = 20;
  lion.hungryTicks = 1000;
  const black = sim.colony.ants.find((ant) => ant.role !== 'queen');
  const red = sim.rivalColony.ants.find((ant) => ant.role !== 'queen');
  for (const ant of [black, red]) { ant.x = lion.x; ant.y = lion.y; }
  sim.colony.rebuildAntGridFromAnts();
  sim.rivalColony.rebuildAntGridFromAnts();
  system.update([sim.colony, sim.rivalColony], QUICK_TRAP);
  assert.equal(black.state, 'TRAPPED');
  system.update([sim.colony, sim.rivalColony], QUICK_TRAP);
  assert.equal(black.alive, false);
  assert.ok(!sim.colony.ants.includes(black));
  assert.equal(red.alive, true);
  assert.equal(lion.health, 100);
  assert.equal(lion.hungryTicks, 0);
  for (let i = 0; i < 30; i += 1) system.update([sim.colony, sim.rivalColony], QUICK_TRAP);
  assert.equal(red.alive, true);
  assert.equal(red.trappedBy, lion.id);
  system.update([sim.colony, sim.rivalColony], QUICK_TRAP);
  assert.equal(red.alive, false);
  assert.ok(!sim.rivalColony.ants.includes(red));
  const before = Array.from(sim.colony._antGrid);
  sim.colony.rebuildAntGridFromAnts();
  assert.deepEqual(Array.from(sim.colony._antGrid), before);
});

test('save/load preserves predators, hunger, cooldown and future seeded spawning; reset repopulates', () => {
  const sim = new SimulationCore('save-predators');
  sim.antLionSystem.update([]);
  sim.world.antLions[0].health = 35;
  sim.world.antLions[0].cooldown = 15;
  const saved = JSON.parse(JSON.stringify(sim.serialize({})));
  const restored = new SimulationCore('other');
  restored.loadFromSerialized(saved);
  assert.deepEqual(restored.antLionSystem.serialize(), sim.antLionSystem.serialize());
  sim.antLionSystem.clear();
  restored.antLionSystem.clear();
  for (let i = 0; i < 30; i += 1) {
    sim.antLionSystem.update([], { antLionSpawnInterval: 5 });
    restored.antLionSystem.update([], { antLionSpawnInterval: 5 });
  }
  assert.deepEqual(restored.antLionSystem.serialize(), sim.antLionSystem.serialize());
  assert.equal(restored.world.antLions.length, 4);
  restored.clearWorld();
  assert.equal(restored.world.antLions.length, 0);
  restored.reset('reset');
  assert.equal(restored.world.antLions.length, 4);
  delete saved.antLions;
  restored.loadFromSerialized(saved);
  assert.equal(restored.world.antLions.length, 4);
});

test('edited terrain removes invalid pits and loading cannot exceed the cap', () => {
  const sim = new SimulationCore('terrain');
  const lion = sim.world.antLions[0];
  sim.world.setTerrain(sim.world.index(lion.x, lion.y), TERRAIN.WATER);
  sim.antLionSystem.update([]);
  assert.equal(sim.world.antLions.length, 3);
  const saved = sim.antLionSystem.serialize();
  saved.lions = Array.from({ length: 12 }, () => ({ ...saved.lions[0] }));
  sim.antLionSystem.load(saved);
  assert.equal(sim.world.antLions.length, 4);
});

test('a pit eats the nearest ant across colonies and marks local danger', () => {
  const sim = new SimulationCore('closest-prey');
  const [lion] = sim.world.antLions;
  const [black] = sim.colony.ants;
  const [red] = sim.rivalColony.ants;
  Object.assign(black, { x: lion.x + 2, y: lion.y });
  Object.assign(red, { x: lion.x, y: lion.y });
  sim.world.setTerrain(sim.world.index(black.x, black.y), TERRAIN.GROUND);
  sim.antLionSystem.update([sim.colony, sim.rivalColony], QUICK_TRAP);
  assert.equal(red.trappedBy, lion.id);
  assert.ok(sim.world.danger[sim.world.index(lion.x, lion.y)] > 0, 'alarm scent goes down when the trap springs');
  sim.antLionSystem.update([sim.colony, sim.rivalColony], QUICK_TRAP);
  assert.equal(black.alive, true);
  assert.equal(red.alive, false);
  assert.equal(sim.rivalColony.deathsByCause.predation, 1);
  assert.equal(sim.rivalColony.deathsByCause.other, 0);
  assert.ok(sim.world.danger[sim.world.index(lion.x, lion.y)] > 0);
  assert.ok(sim.world.danger[sim.world.index(black.x, black.y)] > 0);
  const restored = new SimulationCore('restored-predation');
  restored.loadFromSerialized(structuredClone(sim.serialize({})));
  assert.equal(restored.rivalColony.deathsByCause.predation, 1);
});

test('danger left by three kills reduces entries into the pit', () => {
  const sim = new SimulationCore('pit-avoidance-check');
  const [lion] = sim.world.antLions;
  const { world, colony } = sim;
  const config = { ...getDefaultConfig(), ...QUICK_TRAP, antLionFeedingCooldown: 1 };
  colony.setSurfaceFoodPellets([]);
  colony.setNestEntrances([]);
  colony.opponentColony = null;

  function entries() {
    let entered = 0;
    for (let i = 0; i < 30; i += 1) {
      const rng = new SeededRng(`pit-pair-${i}`);
      const ant = new Ant(lion.x - 3, lion.y, rng);
      Object.assign(ant, { hunger: ant.hungerMax, health: ant.healthMax, theta: 0, dir: 0, _hasInitiallyScattered: true });
      colony.ants = [ant];
      colony.rebuildAntGridFromAnts();
      ant.update(world, colony, rng, config);
      if (Math.hypot(ant.x - lion.x, ant.y - lion.y) <= 2.5) entered += 1;
    }
    return entered;
  }

  const before = entries();
  const preyRng = new SeededRng('predation');
  for (let i = 0; i < 3; i += 1) {
    colony.ants = [new Ant(lion.x, lion.y, preyRng)];
    sim.antLionSystem.update([colony], config);
    sim.antLionSystem.update([colony], config);
  }
  assert.equal(colony.deathsByCause.predation, 3);
  assert.ok(entries() < before);
});

// Puts one worker two tiles from a pit with nobody else around.
function setupTrap(seed) {
  const sim = new SimulationCore(seed);
  const [lion] = sim.world.antLions;
  const prey = sim.colony.ants.find((ant) => ant.role !== 'queen');
  for (const ant of [...sim.colony.ants, ...sim.rivalColony.ants]) {
    if (ant !== prey) { ant.x = 2; ant.y = sim.world.height - 3; }
  }
  Object.assign(prey, { x: lion.x + 2, y: lion.y, state: 'FORAGE_SEARCH' });
  sim.colony.rebuildAntGridFromAnts();
  sim.rivalColony.rebuildAntGridFromAnts();
  return { sim, lion, prey };
}

test('a caught ant struggles, is pulled down the funnel and dies when the struggle ends', () => {
  const { sim, lion, prey } = setupTrap('struggle');
  const config = { ...getDefaultConfig(), antLionTrapMinTicks: 40, antLionTrapMaxTicks: 40, antLionEscapeChance: 0, antLionRescueEscapeChance: 0 };
  sim.antLionSystem.update([sim.colony], config);
  assert.equal(prey.alive, true);
  assert.equal(prey.trappedBy, lion.id);
  assert.equal(lion.prey.duration, 40);
  // The ant makes no moves of its own while it is held.
  const rng = new SeededRng('held');
  prey.update(sim.world, sim.colony, rng, config);
  assert.equal(prey.state, 'TRAPPED');
  assert.deepEqual([prey.x, prey.y], [lion.x + 2, lion.y]);
  for (let i = 0; i < 39; i += 1) sim.antLionSystem.update([sim.colony], config);
  assert.equal(prey.alive, true);
  assert.deepEqual([prey.x, prey.y], [lion.x, lion.y], 'pulled to the bottom of the pit');
  assert.equal(sim.colony._antGrid[sim.world.index(lion.x, lion.y)], 1);
  sim.antLionSystem.update([sim.colony], config);
  assert.equal(prey.alive, false);
  assert.equal(sim.colony.deathsByCause.predation, 1);
  assert.equal(lion.prey, null);
});

test('an ant can scramble free, and a nestmate beside it helps', () => {
  const free = setupTrap('escape');
  const config = { antLionTrapMinTicks: 60, antLionTrapMaxTicks: 60, antLionEscapeChance: 1, antLionRescueEscapeChance: 1 };
  free.sim.antLionSystem.update([free.sim.colony], config);
  free.sim.antLionSystem.update([free.sim.colony], config);
  assert.equal(free.prey.alive, true);
  assert.equal(free.prey.trappedBy, 0);
  assert.equal(free.prey.state, 'FORAGE_SEARCH');
  assert.equal(free.lion.prey, null);
  assert.equal(free.lion.cooldown, 30, 'the lion must reset before striking again');

  // Rescue only: alone the ant stays held, a nestmate beside it frees it.
  const rescue = { ...config, antLionEscapeChance: 0 };
  const alone = setupTrap('rescue');
  alone.sim.antLionSystem.update([alone.sim.colony], rescue);
  for (let i = 0; i < 5; i += 1) alone.sim.antLionSystem.update([alone.sim.colony], rescue);
  assert.equal(alone.prey.trappedBy, alone.lion.id);
  const helper = alone.sim.colony.ants.find((ant) => ant !== alone.prey && ant.role !== 'queen');
  Object.assign(helper, { x: alone.prey.x, y: alone.prey.y + 1 });
  alone.sim.colony.rebuildAntGridFromAnts();
  alone.sim.antLionSystem.update([alone.sim.colony], rescue);
  assert.equal(alone.prey.trappedBy, 0);
  assert.equal(alone.prey.alive, true);
});

test('escape odds are seeded and a struggle survives save and load', () => {
  const outcomes = (seed) => {
    const { sim, prey } = setupTrap(seed);
    const config = getDefaultConfig();
    let ticks = 0;
    sim.antLionSystem.update([sim.colony], config);
    while (prey.trappedBy && ticks < 100) { sim.antLionSystem.update([sim.colony], config); ticks += 1; }
    return [prey.alive, ticks];
  };
  assert.deepEqual(outcomes('odds'), outcomes('odds'));

  const { sim, lion, prey } = setupTrap('mid-struggle');
  const config = { ...getDefaultConfig(), antLionEscapeChance: 0.05 };
  sim.antLionSystem.update([sim.colony], config);
  for (let i = 0; i < 5; i += 1) sim.antLionSystem.update([sim.colony], config);
  assert.equal(prey.trappedBy, lion.id);
  const restored = new SimulationCore('other');
  restored.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  const restoredPrey = restored.colony.ants.find((ant) => ant.id === prey.id);
  assert.equal(restoredPrey.trappedBy, lion.id);
  assert.equal(restoredPrey.state, 'TRAPPED');
  assert.deepEqual(restored.antLionSystem.serialize(), sim.antLionSystem.serialize());
  for (let i = 0; i < 70; i += 1) {
    sim.antLionSystem.update([sim.colony], config);
    restored.antLionSystem.update([restored.colony], config);
  }
  assert.equal(restoredPrey.alive, prey.alive);
  assert.deepEqual(restored.antLionSystem.serialize(), sim.antLionSystem.serialize());
});

for (const action of ['water', 'clear']) {
  test(`${action} releases an ant when its pit disappears, including after reload`, () => {
    const { sim, prey, lion } = setupTrap('removed-pit');
    sim.antLionSystem.update([sim.colony], QUICK_TRAP);
    assert.equal(prey.trappedBy, lion.id);
    const restored = new SimulationCore('copy');
    restored.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
    for (const run of [sim, restored]) {
      const victim = run.colony.ants.find(ant => ant.id === prey.id);
      if (action === 'water') {
        run.applyTool('water', lion.x, lion.y, 2);
        run.antLionSystem.update([run.colony, run.rivalColony], QUICK_TRAP);
      } else {
        run.clearWorld();
      }
      assert.ok(!run.world.antLions.some(pit => pit.id === lion.id));
      assert.equal(victim.alive, true);
      assert.equal(victim.trappedBy, 0);
      assert.equal(victim.state, 'FORAGE_SEARCH');
      assert.equal(run.colony.countAntsAt(victim.x, victim.y), 1);
    }
  });
}
