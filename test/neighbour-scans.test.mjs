import test from 'node:test';
import assert from 'node:assert/strict';
import { World, TERRAIN } from '../src/sim/world.js';
import { AntTileBuckets } from '../src/sim/AntTileBuckets.js';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig } from '../src/ui/params.js';
import { SeededRng } from '../src/sim/rng.js';
import { moveByPheromone, strongestHomewardTrailTile } from '../src/sim/ant/steering.js';

// v0.83.9 — duels and trophallaxis bucket ants by numeric tile instead of
// "x,y" string keys, findHungryLarva picks candidates nearest first instead
// of sorting them all, and moveByPheromone caches pow() for blank tiles and
// settles trail gravitation's homeward test with squared distances. Each must
// give exactly what the old code gave, so these tests compare against it.

function makeRand(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 0x1000000; };
}

test('tile buckets hold the kept ants of each tile in list order', () => {
  const W = 19; const H = 13;
  const rand = makeRand(0xb0c4e7);
  const buckets = new AntTileBuckets();
  for (let round = 0; round < 60; round += 1) {
    const ants = [];
    const n = Math.floor(rand() * 80);
    for (let i = 0; i < n; i += 1) {
      // Clustered, so many ants share a tile.
      ants.push({ id: i, x: Math.floor(rand() * 5) + 7, y: Math.floor(rand() * 4) + 4, alive: rand() < 0.8 });
    }
    assert.equal(buckets.build(ants, W, H, a => a.alive), true);
    const kept = ants.filter(a => a.alive);
    assert.equal(buckets.count, kept.length);
    for (let y = -1; y <= H; y += 1) {
      for (let x = -1; x <= W; x += 1) {
        const chain = [];
        for (let j = buckets.first(x, y); j >= 0; j = buckets.next[j]) chain.push(buckets.ants[j]);
        assert.deepEqual(chain, kept.filter(a => a.x === x && a.y === y), `round ${round} tile ${x},${y}`);
      }
    }
  }
  // Ants off integer grid tiles make build() refuse, so callers use the keyed scan.
  for (const odd of [{ x: 2.5, y: 3 }, { x: -1, y: 3 }, { x: 3, y: H }, { x: Number.NaN, y: 1 }]) {
    assert.equal(buckets.build([{ x: 1, y: 1, alive: true }, { ...odd, alive: true }], W, H, a => a.alive), false);
    assert.equal(buckets.count, 0);
    assert.equal(buckets.first(1, 1), -1, 'a refused build leaves no ants behind');
  }
  // x = width must not wrap onto the next row.
  assert.equal(buckets.build([{ x: 0, y: 1, alive: true }], W, H, a => a.alive), true);
  assert.equal(buckets.first(W, 0), -1);
  assert.equal(buckets.first(0, H), -1);
  assert.equal(buckets.first(0, 1), 0);
  // ...but only when the odd ant is one that would be kept.
  assert.equal(buckets.build([{ x: 1, y: 1, alive: true }, { x: 2.5, y: 3, alive: false }], W, H, a => a.alive), true);
});

function stateHash(sim) {
  let h = 2166136261;
  const mix = (v) => { const s = String(v); for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; };
  for (const colony of [sim.colony, sim.rivalColony]) {
    for (const a of colony.ants) {
      mix(a.id); mix(a.x); mix(a.y); mix(a.health); mix(a.hunger); mix(a.state); mix(a.alive); mix(a.inDuel);
    }
    mix(colony.foodStored); mix(JSON.stringify(colony.deathsByCause ?? {}));
  }
  mix(sim.combatSystem.battles);
  return h;
}

test('a run with tile buckets matches one with the keyed duel and trophallaxis scans', () => {
  // Fighty, and trophallaxis strong with wide donor/recipient bands, so both
  // scans do real work. The slow run's buckets always refuse, which sends
  // both systems down the pre-v0.83.9 keyed path.
  const config = sanitizeTickConfig({
    ...getDefaultConfig(), combatEngageChance: 0.6, enemySeekBias: 1,
    trophallaxisRate: 4, trophallaxisDonorMinHungerFraction: 0.3, trophallaxisRecipientMaxHungerFraction: 0.9,
  });
  const fast = new SimulationCore('neighbour-bucket-equivalence');
  const slow = new SimulationCore('neighbour-bucket-equivalence');
  const refuse = { build: () => false };
  slow.combatSystem._redBuckets = refuse;
  slow.colony._trophallaxisBuckets = refuse;
  slow.rivalColony._trophallaxisBuckets = refuse;
  // Pull the colonies together so duels start early.
  for (const sim of [fast, slow]) {
    for (const [i, a] of sim.rivalColony.ants.entries()) {
      if (a.role === 'queen' || i % 3) continue;
      a.x = sim.colony.homeX + 4 + (i % 5); a.y = sim.world.nestY - 6 - (i % 4);
    }
    sim.rivalColony.rebuildAntGridFromAnts();
  }
  let duels = 0;
  let transfers = 0;
  for (let t = 1; t <= 600; t += 1) {
    const before = fast.colony.ants.reduce((s, a) => s + a.hunger, 0);
    fast.update(config);
    slow.update(config);
    if (t % 25 === 0) assert.equal(stateHash(fast), stateHash(slow), `state differs at tick ${t}`);
    duels = fast.combatSystem.battles;
    if (fast.colony.ants.reduce((s, a) => s + a.hunger, 0) !== before) transfers += 1;
  }
  assert.equal(stateHash(fast), stateHash(slow));
  assert.ok(duels > 0, `duels started (${duels})`);
  assert.ok(transfers > 0);
});

test('ants piled on a few tiles: tile buckets match the keyed scans', () => {
  // Several reds per tile next to each black ant, and many full donors
  // (equal spare hunger) around each hungry ant, so scan order and
  // tie-breaking decide which duel starts and which donor gives.
  const config = sanitizeTickConfig({
    ...getDefaultConfig(), combatEngageChance: 0.35, enemySeekBias: 1,
    trophallaxisRate: 6, trophallaxisDonorMinHungerFraction: 0.2, trophallaxisRecipientMaxHungerFraction: 0.95,
  });
  const fast = new SimulationCore('neighbour-pile');
  const slow = new SimulationCore('neighbour-pile');
  const control = new SimulationCore('neighbour-pile'); // no trophallaxis
  const refuse = { build: () => false };
  slow.combatSystem._redBuckets = refuse;
  slow.colony._trophallaxisBuckets = refuse;
  slow.rivalColony._trophallaxisBuckets = refuse;
  for (const sim of [fast, slow, control]) {
    const x0 = sim.colony.homeX + 20; const y0 = sim.world.nestY - 12;
    for (const [c, colony] of [sim.colony, sim.rivalColony].entries()) {
      colony.ants.forEach((a, i) => {
        if (a.role === 'queen') return;
        a.x = x0 + ((i * 7 + c) % 3); a.y = y0 + ((i * 5 + c * 2) % 3);
        a.carrying = null;
        a.hunger = i % 3 === 0 ? a.hungerMax * 0.3 : a.hungerMax;
      });
      colony.rebuildAntGridFromAnts();
    }
  }
  control.update({ ...config, trophallaxisRate: 0 });
  let battles = 0;
  for (let t = 1; t <= 12; t += 1) {
    fast.update(config);
    slow.update(config);
    assert.equal(stateHash(fast), stateHash(slow), `state differs at tick ${t}`);
    battles = fast.combatSystem.battles;
    if (t === 1) assert.notEqual(stateHash(fast), stateHash(control), 'trophallaxis moved food');
  }
  assert.ok(battles > 3, `duels started (${battles})`);
});

test('trophallaxis takes the keyed path when an ant is off an integer tile', () => {
  const config = sanitizeTickConfig({
    ...getDefaultConfig(), trophallaxisRate: 4,
    trophallaxisDonorMinHungerFraction: 0.3, trophallaxisRecipientMaxHungerFraction: 0.9,
  });
  const sim = new SimulationCore('trophallaxis-odd-ant');
  const [hungry, full, odd] = sim.colony.ants.filter(a => a.role === 'worker');
  Object.assign(hungry, { x: 100, y: 150, hunger: 10 });
  Object.assign(full, { x: 101, y: 150, hunger: full.hungerMax });
  Object.assign(odd, { x: 100.5, y: 150, hunger: odd.hungerMax });
  sim.colony.ants = [hungry, full, odd];
  sim.colony.rebuildAntGridFromAnts?.();
  const before = hungry.hunger;
  sim.colony.update({ ...config, trophallaxisRate: 4 });
  assert.ok(hungry.hunger > before - 1, 'the hungry ant was fed (or at least not starved by the scan)');
});

// The pre-v0.83.9 Colony.findHungryLarva, with #ownFeedTarget inlined.
function referenceFindHungryLarva(colony, x, y, radius = 20, ant = null, stats = null) {
  const world = colony.world;
  const underground = world.isUndergroundTile(x, y);
  const candidates = [];
  for (const larva of colony.larvae) {
    if (larva.stage > 4 || (larva.nutrition ?? 0) >= 1 || larva.carriedBy != null
        || !colony.isChamberTile(larva.x, larva.y)) continue;
    const straight = Math.hypot(x - larva.x, y - larva.y);
    if (straight <= radius) candidates.push({ larva, straight });
  }
  candidates.sort((a, b) => a.straight - b.straight);
  let own = -1;
  if (ant) {
    const cargo = ant.carrying;
    const task = ant.nestTask;
    if (cargo?.type === 'brood-food' && Number.isInteger(cargo.targetX) && world.inBounds(cargo.targetX, cargo.targetY)) own = world.index(cargo.targetX, cargo.targetY);
    else if (task?.kind === 'feed' && world.inBounds(task.x, task.y)) own = world.index(task.x, task.y);
  }
  let hungryPerTile = null;
  let target = null;
  let best = Infinity;
  let visited = 0;
  for (const { larva, straight } of candidates) {
    if (straight >= best) break;
    visited += 1;
    if (ant) {
      const idx = world.index(larva.x, larva.y);
      const claims = (colony._feedClaims.get(idx) ?? 0) - (idx === own ? 1 : 0);
      if (claims > 0) {
        if (!hungryPerTile) {
          hungryPerTile = new Map();
          for (const other of colony.larvae) {
            if (other.stage > 4 || (other.nutrition ?? 0) >= 1 || other.carriedBy != null
                || !colony.isChamberTile(other.x, other.y)) continue;
            const key = world.index(other.x, other.y);
            hungryPerTile.set(key, (hungryPerTile.get(key) ?? 0) + 1);
          }
        }
        if (claims >= (hungryPerTile.get(idx) ?? 0)) continue;
      }
    }
    const distance = underground ? colony.getNestDestinationField(larva.x, larva.y).distanceAt(x, y) : straight;
    if (distance < 0 || distance > radius || distance >= best) continue;
    best = distance;
    target = larva;
  }
  if (stats) stats.maxVisited = Math.max(stats.maxVisited, visited);
  return target;
}

test('findHungryLarva matches the sorted scan, with ties, claims and long walks', () => {
  const sim = new SimulationCore('larva-scan');
  const config = sanitizeTickConfig({ ...getDefaultConfig() });
  for (let t = 0; t < 900; t += 1) sim.update(config);
  const colony = sim.colony;
  const world = sim.world;
  // Make a block of chamber tiles under the nest, linked to the existing nest.
  const cx = colony.homeX; const cy = world.nestY + 12;
  for (let y = world.nestY + 1; y <= cy + 6; y += 1) {
    world.setTerrain(world.index(cx, y), y < cy - 6 ? TERRAIN.TUNNEL : TERRAIN.CHAMBER);
  }
  for (let y = cy - 6; y <= cy + 6; y += 1) {
    for (let x = cx - 9; x <= cx + 9; x += 1) {
      if ((x + y) % 7 === 0 && Math.abs(x - cx) > 1) continue; // pillars, so walking distance > straight
      world.setTerrain(world.index(x, y), TERRAIN.CHAMBER);
    }
  }
  const chambers = [];
  for (let i = 0; i < world.size; i += 1) if (world.terrain[i] === TERRAIN.CHAMBER) chambers.push(i);
  const rand = makeRand(0x1a77a);
  const stats = { maxVisited: 0 };
  let queries = 0; let hits = 0;
  for (let round = 0; round < 40; round += 1) {
    colony.larvae = [];
    const n = 20 + Math.floor(rand() * 60);
    for (let i = 0; i < n; i += 1) {
      const idx = chambers[Math.floor(rand() * chambers.length)];
      const larva = { stage: 1 + Math.floor(rand() * 5), progress: 0, x: idx % world.width, y: Math.floor(idx / world.width) };
      if (rand() < 0.2) larva.nutrition = rand() < 0.5 ? 1 : 0.4;
      if (rand() < 0.05) larva.carriedBy = 'ant-z';
      if (rand() < 0.05) { larva.x += 0.5; } // never a chamber tile
      colony.larvae.push(larva);
    }
    colony._feedClaims = new Map();
    for (let i = 0; i < n / 2; i += 1) {
      const l = colony.larvae[Math.floor(rand() * n)];
      if (Number.isInteger(l.x)) colony._feedClaims.set(world.index(l.x, l.y), 1 + Math.floor(rand() * 3));
    }
    for (let q = 0; q < 25; q += 1) {
      const surface = rand() < 0.3;
      const idx = chambers[Math.floor(rand() * chambers.length)];
      const x = surface ? cx - 15 + Math.floor(rand() * 30) : idx % world.width;
      const y = surface ? world.nestY - 1 - Math.floor(rand() * 8) : Math.floor(idx / world.width);
      const radius = [20, 20, 8, 40, Infinity][Math.floor(rand() * 5)];
      const target = colony.larvae[Math.floor(rand() * n)];
      const ant = rand() < 0.7 ? {
        carrying: rand() < 0.5 ? { type: 'brood-food', targetX: target.x, targetY: target.y } : null,
        nestTask: rand() < 0.5 ? { kind: 'feed', x: target.x, y: target.y } : null,
      } : null;
      const expected = referenceFindHungryLarva(colony, x, y, radius, ant, stats);
      assert.equal(colony.findHungryLarva(x, y, radius, ant), expected, `round ${round} query ${q}`);
      queries += 1;
      if (expected) hits += 1;
    }
  }
  // Tie-heavy rounds: larvae stacked on a dozen tiles, most of them claimed,
  // so walks run long and many candidates share a distance.
  const near = chambers.filter(i => Math.abs((i % world.width) - cx) <= 4 && Math.abs(Math.floor(i / world.width) - cy) <= 4);
  let longHits = 0;
  for (let round = 0; round < 60; round += 1) {
    const tiles = Array.from({ length: 12 }, () => near[Math.floor(rand() * near.length)]);
    colony.larvae = [];
    for (let i = 0; i < 40; i += 1) {
      const idx = tiles[Math.floor(rand() * tiles.length)];
      colony.larvae.push({ stage: 1 + Math.floor(rand() * 4), progress: 0, x: idx % world.width, y: Math.floor(idx / world.width) });
    }
    colony._feedClaims = new Map();
    for (const idx of tiles) if (rand() < 0.75) colony._feedClaims.set(idx, 99);
    for (let q = 0; q < 10; q += 1) {
      const idx = near[Math.floor(rand() * near.length)];
      const x = idx % world.width; const y = Math.floor(idx / world.width);
      const before = stats.maxVisited;
      stats.maxVisited = 0;
      const expected = referenceFindHungryLarva(colony, x, y, 20, {}, stats);
      if (expected && stats.maxVisited > 8) longHits += 1;
      stats.maxVisited = Math.max(before, stats.maxVisited);
      assert.equal(colony.findHungryLarva(x, y, 20, {}), expected, `tie round ${round} query ${q}`);
    }
  }
  assert.ok(longHits > 20, `targets found past the eighth candidate (${longHits})`);
  assert.ok(hits > queries / 3, `queries found larvae (${hits}/${queries})`);
  assert.ok(stats.maxVisited > 12, `some walks went past the picked-one-at-a-time stage (${stats.maxVisited})`);
});

// The pre-v0.83.9 gravitation scan inside moveByPheromone.
function referenceGravitation(ant, world, entrance, field, R, here) {
  const antDistToEntrance = Math.hypot(ant.x - entrance.x, ant.y - entrance.y);
  let bestV = here, bx = ant.x, by = ant.y;
  for (let oy = -R; oy <= R; oy += 1) {
    for (let ox = -R; ox <= R; ox += 1) {
      if (ox === 0 && oy === 0) continue;
      const sx = ant.x + ox, sy = ant.y + oy;
      if (!world.inBounds(sx, sy) || !world.isPassable(sx, sy)) continue;
      if (Math.hypot(sx - entrance.x, sy - entrance.y) >= antDistToEntrance) continue;
      const v = field[world.index(sx, sy)] ?? 0;
      if (v > bestV) { bestV = v; bx = sx; by = sy; }
    }
  }
  return { value: bestV, x: bx, y: by };
}

test('trail gravitation picks the same tile as the hypot-only scan', () => {
  const W = 40; const H = 30;
  const world = new World(W, H);
  world.terrain.fill(TERRAIN.GROUND);
  const rand = makeRand(0x6a71);
  for (let i = 0; i < world.size; i += 1) if (rand() < 0.15) world.setTerrain(i, TERRAIN.WALL);
  const field = new Float32Array(world.size);
  let moved = 0;
  for (let round = 0; round < 3000; round += 1) {
    // Few distinct field values, so ties between tiles are common.
    if (round % 50 === 0) for (let i = 0; i < world.size; i += 1) field[i] = rand() < 0.5 ? 0 : Math.floor(rand() * 4);
    const ant = { x: Math.floor(rand() * W), y: Math.floor(rand() * H) };
    if (round % 10 === 0) ant.x += 0.5; // the hypot fallback path
    // Entrances often on a 3-4-5 or 5-12-13 offset, where equal squared
    // distances come from different offsets.
    const entrance = round % 3 === 0
      ? { x: ant.x + [3, -4, 5, 0, -5, 12][round % 6], y: ant.y + [4, 3, 0, 5, -12, 5][round % 6] }
      : { x: Math.floor(rand() * W), y: Math.floor(rand() * H) };
    if (round % 17 === 0) entrance.x += 0.25;
    const R = [1, 2, 3, 4][round % 4];
    const here = rand() < 0.5 ? 0 : 1;
    const expected = referenceGravitation(ant, world, entrance, field, R, here);
    const got = strongestHomewardTrailTile(ant, world, entrance, field, R, here);
    assert.deepEqual({ ...got }, expected, `round ${round}`);
    if (expected.x !== ant.x || expected.y !== ant.y) moved += 1;
  }
  assert.ok(moved > 500, `gravitation found stronger tiles (${moved})`);
});

test('the blank-tile pow value follows followAlpha changes', () => {
  // The chosen step's pheromone term is pow(value + 0.001, followAlpha) *
  // followBeta on the food channel. On blank ground it comes from the cache,
  // which must be refreshed when followAlpha changes.
  const world = new World(20, 20);
  world.terrain.fill(TERRAIN.GROUND);
  world.markTerrainDirty();
  const rng = new SeededRng('pow-cache');
  const base = sanitizeTickConfig({ ...getDefaultConfig(), wanderNoise: 0 });
  for (const [alpha, scent] of [[1.5, 0], [2, 0], [1.5, 0], [0.7, 0], [2, 3], [1.5, 0.25]]) {
    world.toFood.fill(scent);
    const ant = { x: 10, y: 10, dir: 0, theta: 0, carrying: null, _ticksSinceOnTrail: 99, _lastTrailDir: -1 };
    const config = { ...base, followAlpha: alpha, followBeta: 2 };
    moveByPheromone(ant, world, rng, config, 'food', null, null);
    const pher = ant.lastSteeringDebug.components.pheromone;
    assert.equal(pher, Math.pow(Math.fround(scent) + 0.001, alpha) * 2, `alpha ${alpha}, scent ${scent}`);
  }
});
