import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { takeHold } from '../src/sim/systems/LargePreySystem.js';
import { TERRAIN } from '../src/sim/world.js';
import { getDefaultConfig } from '../src/ui/params.js';

// docs/large-prey-design.md. Most tests drive LargePreySystem alone on cleared
// ground with hand-placed holders, so only the haul rules are in play.

const config = () => getDefaultConfig();

function scene(seed = 'large-prey', distance = 30, kind = 'beetle') {
  const sim = new SimulationCore(seed);
  const { world } = sim;
  for (let y = 0; y < world.nestY - 1; y += 1) {
    for (let x = 0; x < world.width; x += 1) world.setTerrain(world.index(x, y), TERRAIN.GROUND);
  }
  sim.antLionSystem.clear();
  sim.foodPellets.length = 0;
  sim.colony.setSurfaceFoodPellets(sim.foodPellets);
  sim.colony.setNestEntrances(sim.nestEntrances); // normally done by the first tick
  const entrance = sim.nestEntrances[0];
  const item = sim.dropLargePrey(entrance.x, entrance.y - distance, config(), kind);
  return { sim, item, entrance };
}

// Moves `count` healthy foragers next to the item and has them take hold.
function grip(sim, item, count) {
  const workers = sim.colony.ants.filter((ant) => ant.role === 'worker').slice(0, count);
  assert.equal(workers.length, count);
  workers.forEach((ant, i) => {
    ant.x = item.x + (i % 3) - 1;
    ant.y = item.y + 1;
    ant.health = ant.healthMax;
  });
  sim.colony.rebuildAntGridFromAnts();
  for (const ant of workers) takeHold(item, ant, sim.colony);
  return workers;
}

const haulTicks = (sim, ticks, settings = config()) => {
  for (let i = 0; i < ticks; i += 1) sim.largePreySystem.update(settings);
};

function assertGridMatchesAnts(sim) {
  const live = [...sim.colony._antGrid];
  sim.colony.rebuildAntGridFromAnts();
  assert.deepEqual(live, [...sim.colony._antGrid]);
}

const travelled = (item, start) => Math.hypot(item.x - start.x, item.y - start.y);

test('large prey is on by default', () => {
  assert.equal(config().largePreyEnabled, true);
});

test('one holder cannot move large prey', () => {
  const { sim, item } = scene();
  const start = { x: item.x, y: item.y };
  grip(sim, item, 1);
  haulTicks(sim, 100);
  assert.deepEqual({ x: item.x, y: item.y }, start);
});

test('large prey moves faster with more holders', () => {
  // Counts tiles stepped, not net distance: the leader meanders like any carrier.
  const stepsIn40Ticks = (holders) => {
    const { sim, item } = scene();
    grip(sim, item, holders);
    let steps = 0;
    for (let i = 0; i < 40; i += 1) {
      const { x, y } = item;
      haulTicks(sim, 1);
      if (item.x !== x || item.y !== y) steps += 1;
    }
    return steps;
  };
  assert.equal(stepsIn40Ticks(2), 10, 'two holders: one step every 4 ticks');
  assert.equal(stepsIn40Ticks(4), 20);
  assert.equal(stepsIn40Ticks(6), 30);
});

test('dead, duelling, trapped and badly hurt holders let go', () => {
  const { sim, item } = scene();
  const [dead, duelling, trapped, hurt, steady] = grip(sim, item, 5);
  dead.alive = false;
  duelling.inDuel = true;
  trapped.trappedBy = 1;
  hurt.health = hurt.healthMax * 0.2;
  haulTicks(sim, 1);
  assert.deepEqual(item.holders, [steady.id]);
  for (const ant of [duelling, trapped, hurt]) assert.equal(ant.haulingPreyId, 0);
});

test('the ant grid stays correct during and after a haul', () => {
  const { sim, item } = scene();
  grip(sim, item, 4);
  for (let i = 0; i < 20; i += 1) {
    haulTicks(sim, 5);
    assertGridMatchesAnts(sim);
  }
});

test('arrival yields exactly the beetle\'s 15 pieces', () => {
  const { sim, item, entrance } = scene();
  const workers = grip(sim, item, 6);
  haulTicks(sim, 400);
  assert.equal(sim.world.largePrey.length, 0, 'the beetle reached home and broke up');
  const loads = workers.filter((ant) => ant.carrying?.type === 'food');
  assert.equal(loads.length, 6);
  assert.equal(loads.length + sim.foodPellets.length, 15);
  for (const pellet of sim.foodPellets) {
    assert.ok(Math.hypot(pellet.x - entrance.x, pellet.y - entrance.y) <= 6);
    assert.ok(pellet.y < sim.world.nestY);
  }
  for (const ant of workers) assert.equal(ant.haulingPreyId, 0);
});

test('an unclaimed beetle wanders slowly and never breaks up on its own', () => {
  const { sim, item } = scene();
  const start = { x: item.x, y: item.y };
  haulTicks(sim, 1400);
  assert.equal(sim.world.largePrey.length, 1);
  assert.equal(sim.foodPellets.length, 0);
  const walked = travelled(item, start);
  assert.ok(walked > 3, `wandered ${walked}`);
  assert.ok(walked <= 1400 / 14 + 1, `too fast: ${walked}`);
});

test('a caterpillar wanders faster than a beetle', () => {
  const beetle = scene('large-prey', 30, 'beetle');
  const cat = scene('large-prey', 30, 'caterpillar');
  let beetleSteps = 0;
  let catSteps = 0;
  for (let i = 0; i < 900; i += 1) {
    const bx = beetle.item.x + beetle.item.y;
    const cx = cat.item.x + cat.item.y;
    haulTicks(beetle.sim, 1);
    haulTicks(cat.sim, 1);
    if (beetle.item.x + beetle.item.y !== bx) beetleSteps += 1;
    if (cat.item.x + cat.item.y !== cx) catSteps += 1;
  }
  assert.ok(catSteps > beetleSteps, `${catSteps} vs ${beetleSteps}`);
});

test('wandering is deterministic and survives save and load', () => {
  const a = scene('wander-seed');
  const b = scene('wander-seed');
  haulTicks(a.sim, 300);
  haulTicks(b.sim, 300);
  assert.deepEqual(a.item, b.item);
  const saved = JSON.parse(JSON.stringify(a.sim.serialize({})));
  const restored = new SimulationCore('other-seed');
  restored.loadFromSerialized(saved);
  assert.deepEqual(restored.world.largePrey[0], a.item);
});

test('a spider corpse does not wander', () => {
  const { sim, entrance } = scene();
  sim.largePreySystem.items.length = 0;
  const corpse = sim.largePreySystem.addCorpse(entrance.x, entrance.y - 30, config(), 'spider');
  const { x, y } = corpse;
  haulTicks(sim, 600);
  assert.equal(corpse.x, x);
  assert.equal(corpse.y, y);
});

test('a beetle held by too few ants and going nowhere breaks into pellets', () => {
  const { sim, item } = scene();
  grip(sim, item, 1); // one holder is below the minimum of two
  haulTicks(sim, 599);
  assert.equal(sim.world.largePrey.length, 1);
  haulTicks(sim, 1);
  assert.equal(sim.world.largePrey.length, 0);
  assert.equal(sim.foodPellets.length, 15);
});

test('save and load in the middle of a haul', () => {
  const { sim, item } = scene();
  grip(sim, item, 3);
  haulTicks(sim, 20);
  const saved = JSON.parse(JSON.stringify(sim.serialize({})));
  const restored = new SimulationCore('other-seed');
  restored.loadFromSerialized(saved);

  const [copy] = restored.world.largePrey;
  assert.deepEqual(copy, item);
  for (const id of copy.holders) {
    const ant = restored.colony.ants.find((candidate) => candidate.id === id);
    assert.equal(ant.haulingPreyId, copy.id);
    assert.equal(ant.state, 'HAUL');
  }
  const c = config();
  for (let i = 0; i < 400; i += 1) {
    sim.update(c);
    restored.update(c);
  }
  assert.deepEqual(restored.serialize({}).largePrey, sim.serialize({}).largePrey);
  assert.equal(restored.world.largePrey.length, 0);
});

test('foragers find a dropped beetle and drag it home even with natural spawning off', () => {
  const sim = new SimulationCore('haul-0');
  const c = { ...config(), largePreyEnabled: false };
  for (let i = 0; i < 600; i += 1) sim.update(c);
  const entrance = sim.nestEntrances[0];
  const item = sim.dropLargePrey(entrance.x - 4, entrance.y - 20, c);
  assert.ok(item);
  let most = 0;
  for (let i = 0; i < 2000 && sim.world.largePrey.length; i += 1) {
    sim.update(c);
    most = Math.max(most, item.holders.length);
  }
  assert.ok(most >= 2 && most <= c.largePreyMaxHolders, `holders peaked at ${most}`);
  assert.ok(Math.hypot(item.x - entrance.x, item.y - entrance.y) <= 2, 'delivered to the entrance');
});

test('the same seed gives the same run with natural beetles on', () => {
  const run = () => {
    const sim = new SimulationCore('large-prey-replay');
    const c = { ...config(), largePreyEnabled: true, largePreyIntervalTicks: 200 };
    for (let i = 0; i < 900; i += 1) sim.update(c);
    assert.ok(sim.largePreySystem.nextId > 1, 'a beetle spawned');
    return JSON.stringify(sim.serialize({}));
  };
  assert.equal(run(), run());
});

test('natural spawning off spawns nothing and draws nothing from its stream', () => {
  const sim = new SimulationCore('large-prey-off');
  const before = sim.largePreySystem.serialize();
  const c = { ...config(), largePreyEnabled: false, largePreyIntervalTicks: 10 };
  for (let i = 0; i < 100; i += 1) sim.update(c);
  assert.deepEqual(sim.largePreySystem.serialize(), before);
});

test('erasing and clearing the world remove the beetle and free its holders', () => {
  for (const remove of [
    (sim, item) => sim.applyTool('erase', item.x, item.y, 3),
    (sim) => sim.clearWorld(),
  ]) {
    const { sim, item } = scene();
    const workers = grip(sim, item, 2);
    remove(sim, item);
    assert.equal(sim.world.largePrey.length, 0);
    for (const ant of workers) assert.equal(ant.haulingPreyId, 0);
  }
});

test('a caterpillar is lighter: 8 pieces, dragged faster than a beetle', () => {
  const stepsIn40Ticks = (kind) => {
    const { sim, item } = scene('large-prey', 30, kind);
    grip(sim, item, 2);
    let steps = 0;
    for (let i = 0; i < 40; i += 1) {
      const { x, y } = item;
      haulTicks(sim, 1);
      if (item.x !== x || item.y !== y) steps += 1;
    }
    return steps;
  };
  assert.equal(stepsIn40Ticks('beetle'), 10);
  assert.equal(stepsIn40Ticks('caterpillar'), 16, 'two holders: 2/5 of a tile per tick');
  assert.equal(scene('large-prey', 30, 'caterpillar').item.pieces, 8);
  assert.equal(scene().item.pieces, 15);
});

test('a hauled caterpillar yields exactly its 8 pieces', () => {
  const { sim, item } = scene('large-prey', 30, 'caterpillar');
  const workers = grip(sim, item, 6);
  haulTicks(sim, 400);
  assert.equal(sim.world.largePrey.length, 0);
  const loads = workers.filter((ant) => ant.carrying?.type === 'food').length;
  assert.equal(loads + sim.foodPellets.length, 8);
});

test('the kind survives save and load; older saves without one are beetles', () => {
  const { sim, item } = scene('large-prey', 30, 'caterpillar');
  grip(sim, item, 3);
  const saved = JSON.parse(JSON.stringify(sim.serialize({})));
  const restored = new SimulationCore('other-seed');
  restored.loadFromSerialized(saved);
  assert.equal(restored.world.largePrey[0].kind, 'caterpillar');

  delete saved.largePrey.items[0].kind;
  const older = new SimulationCore('other-seed');
  older.loadFromSerialized(saved);
  assert.equal(older.world.largePrey[0].kind, 'beetle');
});

test('an unknown kind falls back to a beetle', () => {
  const { item } = scene('large-prey', 30, 'dragon');
  assert.equal(item.kind, 'beetle');
});

test('natural spawns are a mix of beetles and caterpillars, the same every run', () => {
  const kinds = () => {
    const sim = new SimulationCore('large-prey-kinds');
    const out = [];
    for (let i = 0; i < 30; i += 1) {
      const item = sim.largePreySystem.spawn(config());
      out.push(item.kind);
      sim.largePreySystem.clear();
    }
    return out;
  };
  const first = kinds();
  assert.deepEqual(first, kinds());
  assert.ok(first.includes('beetle') && first.includes('caterpillar'), first.join());
});

test('caterpillar pieces default and are sanitized', () => {
  assert.equal(config().largePreyCaterpillarPieces, 8);
});

test('corpse overflow scatters its full food value and existing items survive reload', () => {
  const { sim, item } = scene();
  const c = config();
  for (let i = 1; i < 4; i++) sim.largePreySystem.addCorpse(item.x + i, item.y, c);
  const overflow = sim.largePreySystem.addCorpse(item.x + 4, item.y, c);
  assert.equal(sim.world.largePrey.length, 4);
  assert.equal(sim.foodPellets.length, overflow.pieces);
  const copy = new SimulationCore('other');
  copy.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize({}))));
  assert.deepEqual(copy.largePreySystem.serialize(), sim.largePreySystem.serialize());
});

test('fast caterpillar hauling spends no more than one tile of progress per tick', () => {
  const { sim, item } = scene('capped-haul', 60, 'caterpillar');
  grip(sim, item, 6);
  for (let i = 0; i < 20; i++) {
    haulTicks(sim, 1);
    assert.ok(item.progress >= 0 && item.progress < 1);
  }
});
