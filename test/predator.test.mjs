import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { takeHold } from '../src/sim/systems/LargePreySystem.js';
import { TERRAIN } from '../src/sim/world.js';
import { getDefaultConfig } from '../src/ui/params.js';

// The spider: sits still, runs prey down, bites, and is felled by a crowd of
// ants whose corpse is then hauled home as large prey.

const config = (extra = {}) => ({ ...getDefaultConfig(), largePreyEnabled: false, ...extra });

function scene(seed = 'spider', distance = 30) {
  const sim = new SimulationCore(seed);
  const { world } = sim;
  for (let y = 0; y < world.nestY - 1; y += 1) {
    for (let x = 0; x < world.width; x += 1) world.setTerrain(world.index(x, y), TERRAIN.GROUND);
  }
  sim.antLionSystem.clear();
  sim.foodPellets.length = 0;
  sim.colony.setSurfaceFoodPellets(sim.foodPellets);
  sim.colony.setNestEntrances(sim.nestEntrances);
  const entrance = sim.nestEntrances[0];
  const spider = sim.dropSpider(entrance.x, entrance.y - distance, config());
  return { sim, spider, entrance };
}

// Moves `count` healthy foragers into a ring `radius` tiles from (x, y).
function place(sim, x, y, count, radius, offset = 0) {
  const workers = sim.colony.ants.filter((ant) => ant.role === 'worker').slice(offset, offset + count);
  assert.equal(workers.length, count);
  workers.forEach((ant, i) => {
    const angle = (i / count) * Math.PI * 2;
    ant.x = Math.round(x + Math.cos(angle) * radius);
    ant.y = Math.round(y + Math.sin(angle) * radius);
    ant.health = ant.healthMax;
    ant.workFocus = 'forage';
    ant.state = 'FORAGE_SEARCH';
  });
  sim.colony.rebuildAntGridFromAnts();
  return workers;
}

const spiderTicks = (sim, ticks, settings = config()) => {
  for (let i = 0; i < ticks; i += 1) sim.predatorSystem.update(settings);
};

test('spiders are on by default (v0.102.0); with spiderEnabled false none spawn on their own', () => {
  assert.equal(getDefaultConfig().spiderEnabled, true);
  const sim = new SimulationCore('spider-off');
  const cfg = config({ spiderEnabled: false, spiderIntervalTicks: 10 });
  for (let i = 0; i < 100; i += 1) sim.update(cfg);
  assert.equal(sim.world.predators.length, 0);
});

test('a spider with nothing in sight sits still', () => {
  const { sim, spider } = scene();
  const start = { x: spider.x, y: spider.y };
  let moves = 0;
  for (let i = 0; i < 500; i += 1) {
    const { x, y } = spider;
    spiderTicks(sim, 1);
    if (spider.x !== x || spider.y !== y) moves += 1;
  }
  assert.ok(moves <= 10, `moved ${moves} times in 500 ticks`);
  assert.ok(Math.hypot(spider.x - start.x, spider.y - start.y) <= 6);
  assert.equal(spider.state, 'LURK');
});

test('a spider runs down an ant in sight at about two tiles per tick, then bites', () => {
  const { sim, spider } = scene();
  const [ant] = place(sim, spider.x, spider.y, 1, 7);
  const before = sim.colony.ants.length;
  spiderTicks(sim, 1);
  assert.equal(spider.state, 'CHASE');
  const gap = Math.hypot(ant.x - spider.x, ant.y - spider.y);
  assert.ok(gap <= 5.5 && gap >= 3.5, `gap after one tick: ${gap}`);
  spiderTicks(sim, 4);
  assert.equal(ant.alive, false);
  assert.equal(sim.colony.ants.length, before - 1);
  assert.equal(spider.state, 'EAT');
});

test('after a kill the spider eats for spiderEatTicks (150): no biting meanwhile', () => {
  const { sim, spider } = scene();
  const [a, b] = place(sim, spider.x, spider.y, 2, 1);
  a.x = spider.x + 1; a.y = spider.y;
  b.x = spider.x - 1; b.y = spider.y;
  sim.colony.rebuildAntGridFromAnts();
  spiderTicks(sim, 1);
  assert.equal([a, b].filter((ant) => !ant.alive).length, 1);
  spiderTicks(sim, 149);
  assert.equal([a, b].filter((ant) => !ant.alive).length, 1, 'still eating');
  spiderTicks(sim, 2);
  assert.equal([a, b].filter((ant) => !ant.alive).length, 2);
});

function placeSoldiers(sim, x, y, count, radius) {
  const soldiers = sim.colony.ants.filter((ant) => ant.role === 'soldier').slice(0, count);
  assert.equal(soldiers.length, count);
  soldiers.forEach((ant, i) => {
    const angle = (i / count) * Math.PI * 2;
    ant.x = Math.round(x + Math.cos(angle) * radius);
    ant.y = Math.round(y + Math.sin(angle) * radius);
    ant.health = ant.healthMax;
    ant.raiding = false;
  });
  sim.colony.rebuildAntGridFromAnts();
  return soldiers;
}

test('an eating spider throws danger scent and raises an alarm', () => {
  const { sim, spider } = scene();
  const [a] = place(sim, spider.x, spider.y, 1, 1);
  a.x = spider.x + 1; a.y = spider.y;
  sim.colony.rebuildAntGridFromAnts();
  const here = sim.world.index(spider.x, spider.y);
  const before = sim.world.danger[here];
  spiderTicks(sim, 5);
  assert.equal(spider.state, 'EAT');
  assert.ok(spider.alarm > 0);
  assert.ok(sim.world.danger[here] > before);
});

test('soldiers run to an eating spider and attack it, no quorum needed', () => {
  const { sim, spider } = scene();
  const [victim] = place(sim, spider.x, spider.y, 1, 1);
  victim.x = spider.x + 1; victim.y = spider.y;
  const soldiers = placeSoldiers(sim, spider.x, spider.y, 4, 12);
  sim.colony.rebuildAntGridFromAnts();
  const cfg = config();
  let engaged = false;
  for (let i = 0; i < 60; i += 1) {
    sim.update(cfg);
    if (soldiers.some((ant) => ant.state === 'ATTACK')) engaged = true;
  }
  assert.ok(engaged, 'soldiers engaged the eating spider');
  assert.ok(spider.health < spider.maxHealth || sim.world.predators.length === 0, 'soldiers hurt it');
});

test('a soldier out of the alarm radius ignores the spider', () => {
  const { sim, spider } = scene();
  const [victim] = place(sim, spider.x, spider.y, 1, 1);
  victim.x = spider.x + 1; victim.y = spider.y;
  const [far] = placeSoldiers(sim, spider.x, spider.y, 1, 40);
  const start = { x: far.x, y: far.y };
  const cfg = config();
  for (let i = 0; i < 10; i += 1) sim.update(cfg);
  assert.ok(Math.hypot(far.x - spider.x, far.y - spider.y) > 24, 'stays out of it');
  assert.notEqual(far.state, 'RESPOND_ALARM');
  assert.ok(start);
});

test('workers near an alarmed spider without a crowd back away', () => {
  const { sim, spider } = scene();
  const [victim, w] = place(sim, spider.x, spider.y, 2, 1);
  victim.x = spider.x + 1; victim.y = spider.y;
  w.x = spider.x - 5; w.y = spider.y;
  sim.colony.rebuildAntGridFromAnts();
  const cfg = config();
  const before = Math.hypot(w.x - spider.x, w.y - spider.y);
  for (let i = 0; i < 6; i += 1) sim.update(cfg);
  assert.ok(Math.hypot(w.x - spider.x, w.y - spider.y) > before, 'moved away');
});

test('a few ants lose to a spider; it takes a crowd', () => {
  const { sim, spider } = scene();
  place(sim, spider.x, spider.y, 3, 4);
  const cfg = config();
  for (let i = 0; i < 200; i += 1) sim.update(cfg);
  assert.equal(sim.world.predators.length, 1, 'spider survived');
  assert.equal(sim.largePreySystem.items.some((item) => item.kind === 'spider'), false);
});

test('a crowd of ants kills the spider and its body becomes large prey', () => {
  const { sim, spider } = scene();
  const crowd = place(sim, spider.x, spider.y, 14, 4);
  const cfg = config();
  let ticks = 0;
  while (sim.world.predators.length > 0 && ticks < 400) { sim.update(cfg); ticks += 1; }
  assert.equal(sim.world.predators.length, 0, `spider alive after ${ticks} ticks`);
  const corpse = sim.largePreySystem.items.find((item) => item.kind === 'spider');
  assert.ok(corpse, 'a spider corpse exists');
  assert.equal(corpse.pieces, 30);
  assert.deepEqual({ x: corpse.x, y: corpse.y }, { x: spider.x, y: spider.y }, 'it lies where it fell');
  const lost = crowd.filter((ant) => !ant.alive).length;
  assert.ok(lost >= 1 && lost < 14, `lost ${lost} of 14`);
});

test('a spider corpse needs three holders and breaks into 30 pieces at home', () => {
  const { sim, entrance } = scene();
  sim.predatorSystem.clear();
  const corpse = sim.largePreySystem.addCorpse(entrance.x, entrance.y - 30, config(), 'spider');
  const grip = (count, offset = 0) => {
    const workers = place(sim, corpse.x, corpse.y + 1, count, 1, offset);
    for (const ant of workers) takeHold(corpse, ant, sim.colony);
    return workers;
  };
  const start = { x: corpse.x, y: corpse.y };
  const two = grip(2);
  for (let i = 0; i < 200; i += 1) sim.largePreySystem.update(config());
  assert.deepEqual({ x: corpse.x, y: corpse.y }, start, 'two holders cannot move it');
  grip(4, 2);
  for (let i = 0; i < 1500 && sim.largePreySystem.items.length; i += 1) sim.largePreySystem.update(config());
  assert.equal(sim.largePreySystem.items.length, 0);
  const loads = sim.colony.ants.filter((ant) => ant.carrying?.type === 'food').length;
  assert.equal(loads + sim.foodPellets.length, 30);
  assert.ok(two.length === 2);
});

test('a spider survives save and load mid-chase', () => {
  const { sim, spider } = scene();
  place(sim, spider.x, spider.y, 1, 7);
  spiderTicks(sim, 1);
  const saved = JSON.parse(JSON.stringify(sim.serialize({})));
  const restored = new SimulationCore('other-seed');
  restored.loadFromSerialized(saved);
  assert.equal(restored.world.predators.length, 1);
  const copy = restored.world.predators[0];
  assert.deepEqual({ ...copy }, { ...spider });

  delete saved.predators;
  const older = new SimulationCore('other-seed');
  older.loadFromSerialized(saved);
  assert.equal(older.world.predators.length, 0);
});

test('same seed, same run with natural spiders on', () => {
  const run = () => {
    const sim = new SimulationCore('spider-det');
    const cfg = config({ spiderEnabled: true, spiderIntervalTicks: 50 });
    for (let i = 0; i < 1500; i += 1) sim.update(cfg);
    return JSON.stringify(sim.serialize({}));
  };
  assert.equal(run(), run());
});

test('natural spawning puts one spider 30-60 tiles out; a drop replaces it; erase and clear remove it', () => {
  const sim = new SimulationCore('spider-spawn');
  const cfg = config({ spiderEnabled: true, spiderIntervalTicks: 5 });
  for (let i = 0; i < 6; i += 1) sim.predatorSystem.update(cfg);
  assert.equal(sim.world.predators.length, 1);
  const [natural] = sim.world.predators;
  sim.predatorSystem.update(cfg);
  assert.equal(sim.world.predators.length, 1, 'only one at a time');
  const dropped = sim.dropSpider(natural.x + 3, natural.y, cfg);
  assert.ok(dropped && sim.world.predators.length === 1 && sim.world.predators[0] === dropped);
  sim.predatorSystem.clear();
  assert.equal(sim.world.predators.length, 0);
});

test('a blocked spider gives up and cannot bank chase steps behind water', () => {
  const { sim, spider } = scene('blocked-spider');
  const { x, y } = spider;
  place(sim, x, y, 1, 7);
  sim.world.setTerrain(sim.world.index(x + 1, y), TERRAIN.WATER);
  spiderTicks(sim, 41);
  assert.equal(spider.state, 'LURK');
  assert.equal(spider.targetId, null);
  sim.world.setTerrain(sim.world.index(x + 1, y), TERRAIN.GROUND);
  spiderTicks(sim, 1);
  assert.equal(spider.x, x + 2);
});

test('a spider resumes at its configured speed when a barrier opens mid-chase', () => {
  const { sim, spider } = scene('spider-speed');
  const { x, y } = spider;
  place(sim, x, y, 1, 7);
  const barrier = sim.world.index(x + 1, y);
  sim.world.setTerrain(barrier, TERRAIN.WATER);
  spiderTicks(sim, 10);
  sim.world.setTerrain(barrier, TERRAIN.GROUND);
  const cfg = config({ spiderChaseSpeed: 1.5 });
  spiderTicks(sim, 1, cfg);
  assert.equal(spider.x, x + 1);
  spiderTicks(sim, 1, cfg);
  assert.equal(spider.x, x + 3);
  assert.equal(spider.lostTicks, 0);
});

test('a spider loses sight of its current target behind a new wall', () => {
  const { sim, spider } = scene('spider-sight');
  const { x, y } = spider;
  place(sim, x, y, 1, 7);
  spiderTicks(sim, 1);
  sim.world.setTerrain(sim.world.index(x + 5, y), TERRAIN.WALL);
  spiderTicks(sim, 1);
  assert.equal(spider.x, x + 2);
  assert.equal(spider.lostTicks, 1);
});

test('two foragers answer a wounded spider alarm by joining the fight', () => {
  const { sim, spider } = scene('wounded-spider');
  const workers = place(sim, spider.x, spider.y, 2, 1);
  spider.health /= 2;
  spider.cooldown = 10;
  const cfg = config({ dayNightEnabled: false });
  spiderTicks(sim, 1, cfg);
  assert.equal(spider.crowd[sim.colony.id], 2);
  const hp = spider.health;
  sim.update(cfg);
  assert.ok(workers.every(ant => ant.state === 'ATTACK'));
  assert.ok(spider.health < hp);
});
