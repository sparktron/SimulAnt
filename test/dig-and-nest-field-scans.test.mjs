// v0.83.10 performance rewrites: NestExitField's rebuild BFS reads terrain
// directly, and DigSystem builds its fit-to-dig worker list once per update
// instead of re-testing every ant for every front. Both must give exactly what
// the old code gave; these tests compare them with copies of the old code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN } from '../src/sim/world.js';
import { Colony } from '../src/sim/colony.js';
import { DigSystem } from '../src/sim/DigSystem.js';
import { Ant } from '../src/sim/ant.js';
import { SeededRng } from '../src/sim/rng.js';
import { DIRS } from '../src/sim/ant/constants.js';
import { UNREACHABLE, NestExitField } from '../src/sim/behavior/NestExitField.js';
import { isFamineForagingDigger } from '../src/sim/ant/vitals.js';

// --- NestExitField rebuild ---

// The pre-v0.83.10 rebuild, verbatim apart from returning a fresh array.
function referenceField(world, entrances) {
  const distance = new Int32Array(world.size).fill(UNREACHABLE);
  const queue = new Int32Array(world.size);
  const { width } = world;
  let head = 0;
  let tail = 0;
  for (const entrance of entrances) {
    if (!entrance || !world.inBounds(entrance.x, entrance.y)) continue;
    if (!world.isPassable(entrance.x, entrance.y)) continue;
    const idx = world.index(entrance.x, entrance.y);
    if (distance[idx] !== UNREACHABLE) continue;
    distance[idx] = 0;
    queue[tail++] = idx;
  }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;
    const next = distance[idx] + 1;
    for (let i = 0; i < DIRS.length; i += 1) {
      const nx = x + DIRS[i][0];
      const ny = y + DIRS[i][1];
      if (!world.inBounds(nx, ny)) continue;
      const nIdx = world.index(nx, ny);
      if (distance[nIdx] !== UNREACHABLE) continue;
      if (!world.isUndergroundTile(nx, ny) || !world.isPassable(nx, ny)) continue;
      distance[nIdx] = next;
      queue[tail++] = nIdx;
    }
  }
  return distance;
}

const ALL_TERRAIN = Object.values(TERRAIN);

function randomWorld(rng, width, height) {
  const world = new World(width, height);
  // Mostly tunnel and chamber so the BFS spreads far; every terrain kind
  // appears, including the edges, so the bounds and domain tests both bite.
  for (let i = 0; i < world.size; i += 1) {
    const r = rng.range(0, 1);
    world.terrain[i] = r < 0.45 ? TERRAIN.TUNNEL
      : r < 0.65 ? TERRAIN.CHAMBER
        : ALL_TERRAIN[rng.int(ALL_TERRAIN.length)];
  }
  world.markTerrainDirty();
  return world;
}

function randomEntrances(rng, world) {
  const entrances = [];
  const count = 1 + rng.int(5);
  for (let i = 0; i < count; i += 1) {
    const kind = rng.int(6);
    let x = rng.int(world.width);
    let y = rng.int(world.height);
    if (kind === 0) { x = -1 - rng.int(3); }                       // off the grid
    else if (kind === 1) { y = world.height + rng.int(3); }          // off the grid
    else if (kind === 2) { x = 0; y = rng.int(world.height); }       // left edge
    else if (kind === 3) { x = world.width - 1; y = world.height - 1; } // corner
    entrances.push({ id: `e${i}`, x, y, radius: 2 });
    if (rng.chance(0.2)) entrances.push({ id: `dup${i}`, x, y, radius: 2 }); // duplicate mouth
  }
  return entrances;
}

test('nest exit field rebuild matches the old neighbour-call BFS on random worlds', () => {
  const rng = new SeededRng('nest-field-rebuild');
  let reached = 0;
  for (let round = 0; round < 150; round += 1) {
    const width = 6 + rng.int(40);
    const height = 6 + rng.int(40);
    const world = randomWorld(rng, width, height);
    const entrances = randomEntrances(rng, world);
    const field = new NestExitField(world);
    field.ensureCurrent(entrances);
    const expected = referenceField(world, entrances);
    assert.deepEqual(Array.from(field.distance), Array.from(expected), `round ${round}`);
    for (const d of expected) if (d > 0) reached += 1;

    // A forced rebuild over changed terrain reuses the shared queue and the
    // same distance array; it must not leak anything from the first build.
    for (let k = 0; k < 20; k += 1) world.terrain[rng.int(world.size)] = ALL_TERRAIN[rng.int(ALL_TERRAIN.length)];
    world.markTerrainDirty();
    field.invalidate();
    field.ensureCurrent(entrances);
    assert.deepEqual(Array.from(field.distance), Array.from(referenceField(world, entrances)), `round ${round} rebuild`);
  }
  assert.ok(reached > 10000, `the BFS should spread through many tiles (${reached})`);
});

// --- DigSystem digger choice ---

// The pre-v0.83.10 staffing count and per-front search, verbatim.
const RADIUS2 = 2; // DIGGER_ASSIGNMENT_RADIUS2
function referenceDiggers(dig, colony, config) {
  const ants = colony.ants;
  const workerCount = colony._aliveWorkerCount || 0;
  const activeWorkers = dig.autoDig ? Math.max(workerCount, 30) : workerCount;
  const digWorkersPerFront = Math.max(1, config.digWorkersPerFront ?? 4);
  let digFocusAvailable = 0;
  for (const ant of ants) {
    if (ant.alive && ant.role === 'worker' && ant.workFocus === 'dig' && !ant.carrying?.type
      && ant.health >= ant.healthMax * 0.35 && ant.hunger >= ant.hungerMax * 0.25
      && !isFamineForagingDigger(ant, colony, config)) {
      digFocusAvailable += 1;
    }
  }
  const baselineFronts = Math.max(1, Math.floor(activeWorkers / 24));
  const supplyFronts = Math.ceil(digFocusAvailable / digWorkersPerFront);
  const assignedFronts = Math.min(dig.fronts.length, Math.max(baselineFronts, supplyFronts));
  const unavailable = new Set();
  const chosen = new Map();
  for (let f = 0; f < assignedFronts; f += 1) {
    const front = dig.fronts[f];
    let nearestDigger = null;
    let nearestDiggerDist2 = RADIUS2 + 1;
    let nearestAny = null;
    let nearestAnyDist2 = RADIUS2 + 1;
    for (const ant of ants) {
      if (!ant.alive || ant.role !== 'worker') continue;
      if (ant.carrying?.type) continue;
      if (ant.health < ant.healthMax * 0.35 || ant.hunger < ant.hungerMax * 0.25) continue;
      if (unavailable.has(ant.id)) continue;
      if (isFamineForagingDigger(ant, colony, config)) continue;
      const dx = ant.x - front.x;
      const dy = ant.y - front.y;
      const d2 = dx * dx + dy * dy;
      if (ant.workFocus === 'dig') {
        if (d2 < nearestDiggerDist2) { nearestDiggerDist2 = d2; nearestDigger = ant; }
      } else if (d2 <= 2 && d2 < nearestAnyDist2) {
        nearestAnyDist2 = d2;
        nearestAny = ant;
      }
    }
    const digger = nearestDigger || nearestAny;
    if (digger) { unavailable.add(digger.id); chosen.set(front, digger.id); }
  }
  return { assignedFronts, chosen };
}

const VITALS = [100, 90, 40, 36, 35, 34.9, 30, 26, 25, 24.9, 10, 0, Number.NaN];

function randomAnt(rng, world, fronts, i) {
  const front = fronts[rng.int(fronts.length)];
  const near = rng.chance(0.7);
  const x = near ? front.x + rng.int(5) - 2 : rng.int(world.width);
  const y = near ? front.y + rng.int(5) - 2 : rng.int(world.height);
  const role = rng.chance(0.85) ? 'worker' : rng.chance(0.5) ? 'soldier' : 'queen';
  const ant = new Ant(x, y, rng, role);
  ant.id = `ant-${i}`;
  ant.workFocus = rng.chance(0.5) ? 'dig' : rng.chance(0.5) ? 'forage' : 'nurse';
  ant.health = VITALS[rng.int(VITALS.length)];
  ant.hunger = VITALS[rng.int(VITALS.length)];
  ant.alive = rng.chance(0.92);
  ant.carrying = rng.chance(0.2) ? { type: rng.chance(0.5) ? 'food' : 'dirt', amount: 1 }
    : rng.chance(0.2) ? { type: null } : null;
  ant.carryingType = 'none';
  return ant;
}

test('digger choice matches the old per-front search over random workforces', () => {
  const rng = new SeededRng('dig-fit-list');
  let staffed = 0;
  let viaFallback = 0;
  for (let round = 0; round < 200; round += 1) {
    const world = new World(64, 64);
    const colony = new Colony(world, new SeededRng(`dig-fit-${round}`), 0);
    const dig = new DigSystem(world, colony, new SeededRng(`dig-fit-rng-${round}`));
    dig.autoDig = rng.chance(0.5);
    dig.fronts = [];
    const frontCount = 1 + rng.int(8);
    for (let f = 0; f < frontCount; f += 1) {
      dig.fronts.push({
        x: 8 + rng.int(48), y: world.nestY + 2 + rng.int(28), dir: 1,
        progress: rng.range(0, 0.4), age: 0, stepsSinceChamber: 0, lastAdvanceTick: 0,
      });
    }
    // Some rounds put fronts on top of each other so ants compete.
    if (rng.chance(0.3)) for (const f of dig.fronts) { f.x = dig.fronts[0].x; f.y = dig.fronts[0].y; }
    const antCount = rng.int(100);
    for (let i = 0; i < antCount; i += 1) colony.ants.push(randomAnt(rng, world, dig.fronts, i));
    colony._aliveWorkerCount = colony.ants.filter((a) => a.alive && a.role === 'worker').length;
    colony.foodStored = rng.int(200);
    colony.foodStoreTarget = 100;
    const config = {
      digWorkersPerFront: 1 + rng.int(5),
      diggerFamineStoreRatio: rng.chance(0.5) ? rng.range(0.2, 1.5) : 0,
    };

    // Two updates per round: the second sees the first's diggers carrying
    // dirt and reuses the system's worker list.
    for (let pass = 0; pass < 2; pass += 1) {
      const fronts = dig.fronts.slice();
      const { chosen } = referenceDiggers(dig, colony, config);
      dig.update(config);
      if (!dig.autoDig && colony._aliveWorkerCount === 0) break; // returns before staffing
      // update() re-sorts dig.fronts; compare by front object.
      for (const front of fronts) {
        const expected = chosen.get(front) ?? null;
        assert.equal(front.diggerId, expected, `round ${round} pass ${pass}`);
        if (expected) {
          staffed += 1;
          if (colony.ants.find((a) => a.id === expected).workFocus !== 'dig') viaFallback += 1;
        }
      }
    }
  }
  assert.ok(staffed > 250, `many fronts should be staffed (${staffed})`);
  assert.ok(viaFallback > 50, `some fronts should fall back to an adjacent non-digger (${viaFallback})`);
});

test('staffed-front count matches the old count, NaN vitals included', () => {
  const rng = new SeededRng('dig-fit-count');
  let multi = 0;
  for (let round = 0; round < 200; round += 1) {
    const world = new World(64, 64);
    const colony = new Colony(world, new SeededRng(`dig-count-${round}`), 0);
    const dig = new DigSystem(world, colony, new SeededRng(`dig-count-rng-${round}`));
    dig.fronts = [];
    for (let f = 0; f < 10; f += 1) {
      dig.fronts.push({ x: 4 + f * 5, y: world.nestY + 10, dir: 1, progress: 0, age: 0, stepsSinceChamber: 0, lastAdvanceTick: 0 });
    }
    const antCount = 1 + rng.int(40);
    for (let i = 0; i < antCount; i += 1) colony.ants.push(randomAnt(rng, world, dig.fronts, i));
    colony._aliveWorkerCount = colony.ants.filter((a) => a.alive && a.role === 'worker').length;
    colony.foodStored = rng.int(200);
    colony.foodStoreTarget = 100;
    const config = { digWorkersPerFront: 1, diggerFamineStoreRatio: rng.chance(0.5) ? 0.8 : 0 };
    const { assignedFronts } = referenceDiggers(dig, colony, config);
    dig.update(config);
    if (colony._aliveWorkerCount === 0) continue; // update returns before staffing
    const actual = dig.fronts.filter((f) => f.staffed).length;
    assert.equal(actual, assignedFronts, `round ${round}`);
    if (assignedFronts > 1) multi += 1;
  }
  assert.ok(multi > 50, `the dig-focus count should drive staffing often (${multi})`);
});
