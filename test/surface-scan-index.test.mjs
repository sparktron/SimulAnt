import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN } from '../src/sim/world.js';
import { FoodPellet } from '../src/sim/Food.js';
import { SurfacePelletIndex, surfacePelletIndexFor } from '../src/sim/SurfacePelletIndex.js';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig } from '../src/ui/params.js';

// v0.83.8 — surface pellet queries go through a spatial index, and enemy
// scans read a per-update snapshot of opponent positions. Both must return
// exactly what the old linear scans returned (same pellet / ant, same
// tie-breaks), so these tests compare against the linear scans directly.

// The pre-v0.83.8 Colony.findVisiblePellet / findAvailablePelletAt.
function linearVisible(world, pellets, x, y, radius = 6) {
  const r2 = radius * radius;
  let best = null;
  let bestD2 = Number.POSITIVE_INFINITY;
  for (let i = 0; i < pellets.length; i += 1) {
    const pellet = pellets[i];
    if (pellet.takenByAntId != null) continue;
    const dx = pellet.x - x;
    const dy = pellet.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 > r2 || d2 >= bestD2 || !world.hasClearFoodSight(x, y, pellet.x, pellet.y)) continue;
    bestD2 = d2;
    best = pellet;
  }
  return best;
}

function linearAvailableAt(pellets, x, y) {
  for (let i = 0; i < pellets.length; i += 1) {
    const pellet = pellets[i];
    if (pellet.takenByAntId != null) continue;
    if (pellet.x === x && pellet.y === y) return pellet;
  }
  return null;
}

function makeRand(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 0x1000000; };
}

test('pellet index matches the linear scans under random edits and queries', () => {
  const W = 45; const H = 37; // not multiples of the 8-tile bucket
  const world = new World(W, H);
  world.terrain.fill(TERRAIN.GROUND);
  const rand = makeRand(0x9e11e7);
  for (let i = 0; i < world.size; i += 1) if (rand() < 0.12) world.setTerrain(i, TERRAIN.WALL);

  const pellets = [];
  const index = new SurfacePelletIndex(pellets);
  let nextId = 0;
  const randomCoord = (max) => {
    const r = rand();
    if (r < 0.03) return -1 - Math.floor(rand() * 4);          // off the grid, low
    if (r < 0.06) return max + Math.floor(rand() * 4);         // off the grid, high
    if (r < 0.08) return Math.floor(rand() * max) + 0.5;       // non-integer
    if (r < 0.09) return Number.NaN;                           // never visible
    return Math.floor(rand() * max);
  };
  const addPellet = () => {
    // Clustered, so many pellets share tiles and distances tie.
    const cx = Math.floor(rand() * W); const cy = Math.floor(rand() * H);
    const x = rand() < 0.7 ? Math.min(W - 1, Math.max(0, cx + Math.floor(rand() * 3) - 1)) : randomCoord(W);
    const y = rand() < 0.7 ? Math.min(H - 1, Math.max(0, cy + Math.floor(rand() * 3) - 1)) : randomCoord(H);
    pellets.push(new FoodPellet(`p${nextId++}`, x, y));
  };
  for (let i = 0; i < 160; i += 1) addPellet();

  let queries = 0; let hits = 0; let tieQueries = 0;
  for (let round = 0; round < 400; round += 1) {
    const op = rand();
    if (op < 0.35 && pellets.length) {
      // Pickup path: splice, then tell the index (as Colony.removePelletById does).
      const at = Math.floor(rand() * pellets.length);
      const [removed] = pellets.splice(at, 1);
      index.remove(removed);
    } else if (op < 0.5) {
      addPellet(); // external push: caught by the length check
    } else if (op < 0.6 && pellets.length) {
      const p = pellets[Math.floor(rand() * pellets.length)];
      p.takenByAntId = p.takenByAntId == null ? 'ant-x' : null; // claims are read live
    } else if (op < 0.66 && pellets.length) {
      // In-place move paired with a push+splice (same length): needs markDirty,
      // which Colony.setSurfaceFoodPellets does every tick.
      pellets[Math.floor(rand() * pellets.length)].x = randomCoord(W);
      addPellet();
      pellets.splice(Math.floor(rand() * pellets.length), 1);
      index.markDirty();
    } else if (op < 0.7) {
      const i = Math.floor(rand() * world.size);
      world.setTerrain(i, world.terrain[i] === TERRAIN.WALL ? TERRAIN.GROUND : TERRAIN.WALL);
    }
    index.ensureCurrent(W, H);

    for (let q = 0; q < 12; q += 1) {
      const x = rand() < 0.05 ? -2 + Math.floor(rand() * 3) : Math.floor(rand() * W);
      const y = rand() < 0.05 ? H - 1 + Math.floor(rand() * 3) : Math.floor(rand() * H);
      const radius = [6, 6, 6, 3, 9, 0, -5, 2.5, 60, Infinity][Math.floor(rand() * 10)];
      const expected = linearVisible(world, pellets, x, y, radius);
      assert.equal(index.findVisible(world, x, y, radius), expected,
        `round ${round}: findVisible(${x}, ${y}, ${radius})`);
      queries += 1;
      if (expected) {
        hits += 1;
        const d2 = (expected.x - x) ** 2 + (expected.y - y) ** 2;
        if (pellets.some(p => p !== expected && p.takenByAntId == null && (p.x - x) ** 2 + (p.y - y) ** 2 === d2)) tieQueries += 1;
      }
      const p = pellets.length && rand() < 0.6 ? pellets[Math.floor(rand() * pellets.length)] : null;
      const ax = p ? p.x : x; const ay = p ? p.y : y;
      assert.equal(index.findAvailableAt(ax, ay), linearAvailableAt(pellets, ax, ay),
        `round ${round}: findAvailableAt(${ax}, ${ay})`);
    }
  }
  assert.ok(hits > queries / 4, `queries found pellets (${hits}/${queries})`);
  assert.ok(tieQueries > 50, `distance ties were exercised (${tieQueries})`);
});

test('both colonies share one pellet index and stay exact through each other\'s pickups', () => {
  const sim = new SimulationCore('pellet-index-share');
  const black = sim.colony; const red = sim.rivalColony;
  sim.spawnFoodCluster(60, 20, 6, 40);
  sim.spawnFoodCluster(64, 22, 4, 30);
  sim.microEngine.setExternalState({ foodPellets: sim.foodPellets, nestEntrances: sim.nestEntrances, rivalNestEntrances: sim.rivalNestEntrances });
  assert.equal(surfacePelletIndexFor(black.surfaceFoodPellets), surfacePelletIndexFor(red.surfaceFoodPellets));

  const rand = makeRand(0x5a1e);
  const check = (label) => {
    for (let q = 0; q < 40; q += 1) {
      const x = 52 + Math.floor(rand() * 20); const y = 12 + Math.floor(rand() * 18);
      for (const colony of [black, red]) {
        assert.equal(colony.findVisiblePellet(x, y, 6), linearVisible(sim.world, sim.foodPellets, x, y, 6), `${label} visible`);
        assert.equal(colony.findAvailablePelletAt(x, y), linearAvailableAt(sim.foodPellets, x, y), `${label} at`);
      }
    }
  };
  check('start');
  for (let k = 0; k < 30 && sim.foodPellets.length; k += 1) {
    const remover = k % 2 ? red : black;
    const pellet = sim.foodPellets[Math.floor(rand() * sim.foodPellets.length)];
    remover.removePelletById(pellet.id);
    check(`after removal ${k}`);
  }
  // Between ticks, edits in place that keep the length (a moved pellet, a
  // push paired with a splice) are picked up because setSurfaceFoodPellets
  // marks the index dirty every tick.
  for (let k = 0; k < 10; k += 1) {
    const moved = sim.foodPellets[Math.floor(rand() * sim.foodPellets.length)];
    moved.x = 52 + Math.floor(rand() * 20);
    moved.y = 12 + Math.floor(rand() * 18);
    sim.foodPellets.push(new FoodPellet(`extra-${k}`, 52 + Math.floor(rand() * 20), 12 + Math.floor(rand() * 18)));
    sim.foodPellets.splice(Math.floor(rand() * (sim.foodPellets.length - 1)), 1);
    sim.microEngine.setExternalState({ foodPellets: sim.foodPellets, nestEntrances: sim.nestEntrances, rivalNestEntrances: sim.rivalNestEntrances });
    check(`after in-place edit ${k}`);
  }
  // A new array (e.g. after an erase) gets its own index.
  sim.foodPellets = sim.foodPellets.filter((_, i) => i % 3 !== 0);
  sim.microEngine.setExternalState({ foodPellets: sim.foodPellets, nestEntrances: sim.nestEntrances, rivalNestEntrances: sim.rivalNestEntrances });
  check('after filter');
});

test('opponent snapshot exists only during the ant loop and lists living opponents in order', () => {
  const sim = new SimulationCore('opponent-snapshot');
  const black = sim.colony; const red = sim.rivalColony;
  assert.equal(black.opponentSnapshot(), null, 'no snapshot outside colony.update');
  red.ants[1].alive = false;

  let seen = null;
  const probe = black.ants[0];
  const original = probe.update;
  probe.update = function (...args) {
    seen = black.opponentSnapshot();
    seen = { n: seen.n, xs: [...seen.xs.slice(0, seen.n)], ys: [...seen.ys.slice(0, seen.n)], ants: [...seen.ants] };
    return original.apply(this, args);
  };
  const config = sanitizeTickConfig({ ...getDefaultConfig() });
  black.update(config);
  assert.equal(black.opponentSnapshot(), null, 'cleared after the ant loop');
  const living = red.ants.filter(a => a.alive);
  assert.equal(seen.n, living.length);
  assert.deepEqual(seen.ants, living);
  assert.deepEqual(seen.xs, living.map(a => a.x));
  assert.deepEqual(seen.ys, living.map(a => a.y));
});

test('enemy scans in the ant loop skip opponents on tunnel tiles above the nest line', () => {
  // A nearer opponent standing on a TUNNEL tile (the entrance mouth, y <=
  // nestY) is skipped, so the red ant targets the farther one on open ground,
  // exactly as the list scan does.
  const config = sanitizeTickConfig({ ...getDefaultConfig(), combatEngageChance: 1 });
  const run = (useSnapshot) => {
    const sim = new SimulationCore('snapshot-tunnel-skip');
    const red = sim.rivalColony.ants.find(a => a.role === 'worker');
    const [near, far] = sim.colony.ants.filter(a => a.role === 'worker');
    Object.assign(red, { x: 120, y: 40, health: 100, hunger: 100, carrying: null, workFocus: 'forage', pursuit: null });
    Object.assign(near, { x: 122, y: 40, health: 100, hunger: 100, carrying: null });
    Object.assign(far, { x: 124, y: 40, health: 100, hunger: 100, carrying: null });
    sim.rivalColony.ants = [red];
    sim.colony.ants = [near, far];
    sim.colony.rebuildAntGridFromAnts();
    sim.rivalColony.rebuildAntGridFromAnts();
    sim.microEngine.setExternalState({ foodPellets: [], nestEntrances: sim.nestEntrances, rivalNestEntrances: sim.rivalNestEntrances });
    sim.world.setTerrain(sim.world.index(near.x, near.y), TERRAIN.TUNNEL);
    let snapshots = 0;
    const original = sim.rivalColony.opponentSnapshot;
    sim.rivalColony.opponentSnapshot = function () {
      if (!useSnapshot) return null;
      const snap = original.call(this);
      if (snap) snapshots += 1;
      return snap;
    };
    sim.rivalColony.update(config);
    return { targetId: red.pursuit?.targetId, farId: far.id, snapshots };
  };
  const fast = run(true);
  const slow = run(false);
  assert.ok(fast.snapshots > 0, 'the snapshot path was taken');
  assert.equal(slow.targetId, slow.farId, 'list scan skips the tunnel-tile opponent');
  assert.equal(fast.targetId, fast.farId, 'snapshot scan skips it too');
});

function stateHash(sim) {
  let h = 2166136261;
  const mix = (v) => { const s = String(v); for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; };
  for (const colony of [sim.colony, sim.rivalColony]) {
    for (const a of colony.ants) {
      mix(a.id); mix(a.x); mix(a.y); mix(a.health); mix(a.hunger); mix(a.state); mix(a.alive);
      mix(a.carrying?.type); mix(a.carrying?.pelletId); mix(a.pursuit?.targetId); mix(a.pursuit?.until);
    }
    mix(colony.foodStored); mix(JSON.stringify(colony.deathsByCause ?? {}));
  }
  for (const p of sim.foodPellets) { mix(p.id); mix(p.takenByAntId); }
  return h;
}

test('a run with the pellet index and opponent snapshot matches one with the linear scans', () => {
  // Fighty settings so enemy scans find targets early.
  const config = sanitizeTickConfig({ ...getDefaultConfig(), combatEngageChance: 1, enemySeekBias: 1 });
  const fast = new SimulationCore('scan-equivalence');
  const slow = new SimulationCore('scan-equivalence');
  for (const colony of [slow.colony, slow.rivalColony]) {
    colony.opponentSnapshot = () => null;
    colony.findVisiblePellet = function (x, y, radius = 6) { return linearVisible(this.world, this.surfaceFoodPellets, x, y, radius); };
    colony.findAvailablePelletAt = function (x, y) { return linearAvailableAt(this.surfaceFoodPellets, x, y); };
  }
  for (const sim of [fast, slow]) {
    sim.spawnFoodCluster(fast.colony.homeX + 18, fast.world.nestY - 10, 6, 40);
    sim.spawnFoodCluster(fast.rivalColony.homeX - 18, fast.world.nestY - 10, 6, 40);
  }
  let pursuits = 0; let pickups = 0;
  const startPellets = fast.foodPellets.length;
  for (let t = 1; t <= 900; t += 1) {
    fast.update(config);
    slow.update(config);
    if (t % 50 === 0) assert.equal(stateHash(fast), stateHash(slow), `state differs at tick ${t}`);
    for (const colony of [fast.colony, fast.rivalColony]) for (const a of colony.ants) if (a.pursuit?.until > a.stepCounter) pursuits += 1;
  }
  pickups = startPellets - fast.foodPellets.length;
  assert.equal(stateHash(fast), stateHash(slow));
  assert.ok(pursuits > 0, 'enemy scans committed to targets');
  assert.ok(pickups > 0, `pellets were picked up (${pickups})`);
});
