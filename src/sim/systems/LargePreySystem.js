/*
    Large prey: a live beetle or caterpillar (it wanders slowly) or a spider corpse that several foragers drag home together.
    See docs/large-prey-design.md.

    - The item is not a FoodPellet. It covers one tile and breaks into ordinary
      pellets (at the entrance, or where it lies if a haul stalls).
    - Ants decide for themselves to take hold (ant/decisions.js); this system
      owns the holder list, moves item and holders, and lets ants go.
    - `largePreyEnabled` gates natural spawning only. An item that exists
      (e.g. dropped with the button) is always hauled.
    - Its own seeded stream, so a run without any item draws nothing extra.
*/

import { TERRAIN } from '../world.js';
import { SeededRng } from '../rng.js';
import { DEFAULT_PELLET_NUTRITION } from '../Food.js';
import * as navigation from '../ant/navigation.js';
import * as steering from '../ant/steering.js';
import * as vitals from '../ant/vitals.js';
import { depositCarrierTrail } from '../ant/trail.js';

export const LARGE_PREY_DEFAULTS = Object.freeze({
  largePreyEnabled: true,
  largePreyIntervalTicks: 1500,
  largePreyPieces: 15,
  largePreyCaterpillarPieces: 8,
  spiderPieces: 30,
  largePreyMinHolders: 2,
  largePreyMaxHolders: 6,
  largePreyIdleTicks: 600,
});

// Ticks per tile for a single pair of hands: n holders move it every
// ticksPerTile / n ticks. A caterpillar is lighter than a beetle. `pieces` names
// the config key that sets how many pieces it breaks into.
export const PREY_KINDS = Object.freeze({
  // A beetle or caterpillar is alive: left alone it wanders slowly (one tile
  // per `wanderTicks`). It is only "killed" when ants drag it home.
  beetle: { ticksPerTile: 8, piecesKey: 'largePreyPieces', wanderTicks: 14 },
  caterpillar: { ticksPerTile: 5, piecesKey: 'largePreyCaterpillarPieces', wanderTicks: 9 },
  // A dead spider: heavy, and it takes at least three ants to shift it.
  spider: { ticksPerTile: 14, piecesKey: 'spiderPieces', minHolders: 3 },
});
// Share of natural spawns that are caterpillars.
const CATERPILLAR_CHANCE = 0.4;
// A wandering creature turns about this often (per step it takes).
const WANDER_TURN_CHANCE = 0.2;
// The item breaks up once it is this close to an entrance.
const ARRIVAL_DISTANCE = 2;
// A beetle or caterpillar plus a spider corpse can be out together.
const MAX_ITEMS = 4;
const SPAWN_MIN_DISTANCE = 30;
const SPAWN_MAX_DISTANCE = 60;

// Where the pieces of a broken-up item land, nearest first.
const SCATTER_OFFSETS = [];
for (let dy = -2; dy <= 2; dy += 1) {
  for (let dx = -2; dx <= 2; dx += 1) SCATTER_OFFSETS.push([dx, dy]);
}
SCATTER_OFFSETS.sort((a, b) => (a[0] ** 2 + a[1] ** 2) - (b[0] ** 2 + b[1] ** 2));

/** Puts `ant` on the item. The caller has already checked it may join. */
export function takeHold(item, ant, colony) {
  item.colonyId = colony.id;
  item.holders.push(ant.id);
  ant.haulingPreyId = item.id;
  ant.state = 'HAUL';
  // The first holder steers, so it stands on the item itself.
  if (item.holders.length === 1) {
    moveAnt(colony, ant, item.x, item.y);
    ant._recruitBudget = 1;
    navigation.aimThetaAtEntrance(ant, colony);
  }
}

export class LargePreySystem {
  /**
   * @param {object} world
   * @param {string} seed
   * @param {object[]} colonies
   * @param {(x: number, y: number) => void} addPellet drops one surface pellet
   */
  constructor(world, seed, colonies, addPellet) {
    this.world = world;
    this.colonies = colonies;
    this.addPellet = addPellet;
    this.rng = new SeededRng(`${seed}:large-prey`);
    this.items = [];
    this.spawnClock = 0;
    this.nextId = 1;
    // Ants and the renderer read the items from the world, like ant lions.
    world.largePrey = this.items;
  }

  update(config = {}) {
    const settings = { ...LARGE_PREY_DEFAULTS, ...config };
    for (let i = this.items.length - 1; i >= 0; i -= 1) this.#updateItem(this.items[i], settings);

    if (!settings.largePreyEnabled || this.items.length > 0) return;
    this.spawnClock += 1;
    if (this.spawnClock >= settings.largePreyIntervalTicks) {
      this.spawnClock = 0;
      this.spawn(settings);
    }
  }

  /** Places an item on open ground 30–60 tiles from a randomly chosen colony. */
  spawn(config = {}) {
    if (this.items.length > 0 || this.colonies.length === 0) return null;
    const colony = this.colonies[this.rng.int(this.colonies.length)];
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const angle = this.rng.range(0, Math.PI * 2);
      const distance = this.rng.range(SPAWN_MIN_DISTANCE, SPAWN_MAX_DISTANCE);
      const entrance = colony.nearestEntrance(colony.homeX, colony.homeY);
      const x = Math.round((entrance?.x ?? colony.homeX) + Math.cos(angle) * distance);
      const y = Math.round((entrance?.y ?? colony.homeY) + Math.sin(angle) * distance);
      if (this.#isOpenGround(x, y)) {
        return this.#add(x, y, config, this.rng.chance(CATERPILLAR_CHANCE) ? 'caterpillar' : 'beetle');
      }
    }
    return null;
  }

  /**
   * Debug/player drop at a chosen tile. There is only ever one item, so a
   * second drop replaces the first. Returns null on blocked ground.
   */
  dropAt(x, y, config = {}, kind = 'beetle') {
    const tx = Math.round(x);
    const ty = Math.min(this.world.nestY - 1, Math.round(y));
    if (!this.#isGroundTile(tx, ty)) return null;
    this.clear();
    return this.#add(tx, ty, config, kind);
  }

  /**
   * A dead predator's body, where it fell. Unlike dropAt this leaves any
   * other item alone; only natural spawning waits until the map is clear.
   */
  addCorpse(x, y, config = {}, kind = 'spider') {
    const item = this.#add(x, y, config, kind);
    if (this.items.length > MAX_ITEMS) this.#breakUp(item, item.pieces);
    return item;
  }

  /** Removes items on erased tiles without leaving food behind. */
  removeWhere(predicate) {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      if (predicate(this.items[i])) this.#remove(this.items[i]);
    }
  }

  clear() {
    this.removeWhere(() => true);
    this.spawnClock = 0;
  }

  serialize() {
    return {
      items: this.items.map((item) => ({ ...item, holders: [...item.holders] })),
      spawnClock: this.spawnClock,
      nextId: this.nextId,
      rng: this.rng.snapshot(),
    };
  }

  load(data) {
    this.items.length = 0;
    for (const item of Array.isArray(data?.items) ? data.items : []) {
      // Older saves could contain more than MAX_ITEMS; retain their food.
      if (!Number.isInteger(item?.x) || !Number.isInteger(item?.y) || !this.world.isPassable(item.x, item.y) || !(item.pieces > 0) || !Number.isInteger(item.id)) continue;
      this.items.push({
        id: item.id,
        kind: item.kind in PREY_KINDS ? item.kind : 'beetle',
        x: item.x,
        y: item.y,
        pieces: Math.floor(item.pieces),
        colonyId: typeof item.colonyId === 'string' ? item.colonyId : null,
        holders: Array.isArray(item.holders) ? [...item.holders] : [],
        idleTicks: finiteOr(item.idleTicks, 0),
        progress: finiteOr(item.progress, 0),
        bestDistance: finiteOr(item.bestDistance, null),
        heading: Math.max(0, Math.min(7, Math.floor(finiteOr(item.heading, 0)))),
        wanderClock: Math.max(0, finiteOr(item.wanderClock, 0)),
      });
    }
    this.spawnClock = finiteOr(data?.spawnClock, 0);
    this.nextId = Math.max(1, finiteOr(data?.nextId, 1), ...this.items.map((item) => item.id + 1));
    if (data?.rng) this.rng.restore(data.rng);
  }

  /** After a load: reattaches holders to their ants and frees stragglers. */
  relinkHolders() {
    for (const colony of this.colonies) {
      for (const ant of colony.ants) ant.haulingPreyId = 0;
    }
    for (const item of this.items) {
      const colony = this.#colonyOf(item);
      item.holders = item.holders.filter((antId) => {
        const ant = colony?.ants.find((candidate) => candidate.id === antId);
        if (!ant?.alive || ant.inDuel || ant.trappedBy || ant.haulingPreyId) return false;
        ant.haulingPreyId = item.id;
        ant.state = 'HAUL';
        return true;
      });
      if (item.holders.length === 0) item.colonyId = null;
    }
    for (const colony of this.colonies) {
      for (const ant of colony.ants) {
        if (ant.state === 'HAUL' && !ant.haulingPreyId) ant.state = 'FORAGE_SEARCH';
      }
    }
  }

  reconcileHolders() {
    for (const item of this.items) this.#dropOutHolders(item, this.#colonyOf(item), false);
  }

  #add(x, y, config, kind = 'beetle') {
    if (!(kind in PREY_KINDS)) kind = 'beetle';
    const piecesKey = PREY_KINDS[kind].piecesKey;
    const item = {
      id: this.nextId++,
      kind,
      x,
      y,
      pieces: Math.max(1, Math.floor(config[piecesKey] ?? LARGE_PREY_DEFAULTS[piecesKey])),
      colonyId: null,
      holders: [],
      idleTicks: 0,
      progress: 0,
      bestDistance: null,
      heading: this.rng.int(8),
      wanderClock: 0,
    };
    this.items.push(item);
    return item;
  }

  #updateItem(item, settings) {
    const colony = this.#colonyOf(item);
    const holders = this.#dropOutHolders(item, colony);

    // Idle = no new ground gained toward home: too few hands, or stuck.
    item.idleTicks += 1;
    const minHolders = Math.max(settings.largePreyMinHolders, PREY_KINDS[item.kind].minHolders ?? 0);
    if (holders.length >= minHolders) this.#haul(item, colony, holders, settings);
    else item.progress = 0;
    // A live creature nobody has hold of wanders off, and is not "stuck".
    if (holders.length === 0 && PREY_KINDS[item.kind].wanderTicks) {
      item.idleTicks = 0;
      this.#wander(item);
    }

    // #haul may have delivered the item.
    if (this.items.includes(item) && item.idleTicks >= settings.largePreyIdleTicks) {
      this.#breakUp(item, item.pieces);
    }
  }

  // One slow step along a gently turning heading; bumps pick a new heading.
  #wander(item) {
    item.wanderClock += 1;
    if (item.wanderClock < PREY_KINDS[item.kind].wanderTicks) return;
    item.wanderClock = 0;
    if (this.rng.chance(WANDER_TURN_CHANCE)) item.heading = (item.heading + (this.rng.chance(0.5) ? 1 : 7)) % 8;
    const [dx, dy] = HEADINGS[item.heading];
    if (this.#isGroundTile(item.x + dx, item.y + dy)) {
      item.x += dx;
      item.y += dy;
    } else {
      item.heading = this.rng.int(8);
    }
  }

  // Dead, trapped, duelling and badly hurt ants let go. Returns the rest.
  #dropOutHolders(item, colony, checkHealth = true) {
    const holders = [];
    item.holders = item.holders.filter((antId) => {
      const ant = colony?.ants.find((candidate) => candidate.id === antId);
      if (!ant?.alive || ant.haulingPreyId !== item.id) return false;
      if (ant.trappedBy || ant.inDuel || (checkHealth && vitals.isLowHealth(ant))) {
        release(ant);
        return false;
      }
      holders.push(ant);
      return true;
    });
    if (item.holders.length === 0) item.colonyId = null;
    return holders;
  }

  #haul(item, colony, holders, settings) {
    item.progress = (item.progress % 1) + Math.min(1, holders.length / PREY_KINDS[item.kind].ticksPerTile);
    if (item.progress < 1) return;
    item.progress -= 1;

    const entrance = colony.nearestEntrance(item.x, item.y);
    if (!entrance) return;
    if (this.#hasArrived(item, entrance)) {
      this.#deliver(item, colony, holders);
      return;
    }

    const [leader] = holders;
    const fromX = item.x;
    const fromY = item.y;
    // The grips are measured before the leader moves; a new leader (the old
    // one let go) first steps onto the item.
    const positions = holders.map(ant => [ant.x, ant.y]);
    const grips = holders.map((ant) => [Math.sign(ant.x - fromX), Math.sign(ant.y - fromY)]);
    moveAnt(colony, leader, fromX, fromY);
    this.#stepLeader(leader, colony, entrance, settings);
    item.x = leader.x;
    item.y = leader.y;
    for (let i = 1; i < holders.length; i += 1) {
      let x = item.x + grips[i][0];
      let y = item.y + grips[i][1];
      if (y > this.world.nestY || !this.world.isPassable(x, y)) { x = item.x; y = item.y; }
      moveAnt(colony, holders[i], x, y);
    }

    let casualties = false;
    holders.forEach((ant, i) => {
      const [x, y] = positions[i];
      if (x === ant.x && y === ant.y) return;
      if (ant.resolveHazard(this.world, colony, this.rng, settings, this.world.index(ant.x, ant.y))) {
        ant.haulingPreyId = 0;
        casualties = true;
      } else {
        vitals.chargeHaulMovement(ant, colony, settings);
        if (!ant.alive) casualties = true;
      }
    });
    if (casualties) {
      colony.removeDeadAnts();
      holders = this.#dropOutHolders(item, colony);
    }

    const distance = Math.hypot(item.x - entrance.x, item.y - entrance.y);
    if (item.bestDistance === null || distance < item.bestDistance - 0.5) {
      item.bestDistance = distance;
      item.idleTicks = 0;
    }
    if (this.#hasArrived(item, entrance)) this.#deliver(item, colony, holders);
  }

  // One tile of the way a food carrier walks home, laying the carrier's trail.
  #stepLeader(leader, colony, entrance, config) {
    const { world } = this;
    const distToNest = Math.hypot(leader.x - entrance.x, leader.y - entrance.y);
    depositCarrierTrail(leader, world, colony, config, world.index(leader.x, leader.y), distToNest);

    leader._currentColony = colony;
    leader.state = 'RETURN_HOME';
    const targetY = entrance.y;
    if (distToNest < (entrance.radius ?? 1) + 2) {
      steering.moveThroughEntranceShaft(leader, world, entrance, targetY, this.rng);
    } else if (!steering.moveByPheromone(
      leader, world, this.rng, config, 'home', entrance, colony, world.getTrail('food', colony.id),
    )) {
      steering.moveThroughEntranceShaft(leader, world, entrance, entrance.y, this.rng);
    }
    leader.state = 'HAUL';
  }

  #hasArrived(item, entrance) {
    return Math.hypot(item.x - entrance.x, item.y - entrance.y) <= ARRIVAL_DISTANCE;
  }

  // At home: each holder takes one piece as an ordinary load, the rest drop.
  #deliver(item, colony, holders) {
    let pieces = item.pieces;
    for (const ant of holders) {
      if (pieces === 0) break;
      ant.carrying = {
        type: 'food',
        pelletId: `prey-${item.id}-${pieces}`,
        pelletNutrition: DEFAULT_PELLET_NUTRITION,
        pickupDistance: navigation.distanceToEntrance(ant, colony),
      };
      ant.carryingType = 'food';
      pieces -= 1;
    }
    this.#breakUp(item, pieces);
  }

  #breakUp(item, pieces) {
    const tiles = [];
    for (const [dx, dy] of SCATTER_OFFSETS) {
      const x = item.x + dx;
      const y = item.y + dy;
      if (y < this.world.nestY && this.#isGroundTile(x, y)) tiles.push([x, y]);
    }
    if (tiles.length === 0) tiles.push([item.x, Math.min(item.y, this.world.nestY - 1)]);
    for (let i = 0; i < pieces; i += 1) this.addPellet(...tiles[i % tiles.length]);
    this.#remove(item);
  }

  #remove(item) {
    const colony = this.#colonyOf(item);
    for (const ant of colony?.ants ?? []) {
      if (ant.haulingPreyId === item.id) release(ant);
    }
    const index = this.items.indexOf(item);
    if (index >= 0) this.items.splice(index, 1);
  }

  #colonyOf(item) {
    return this.colonies.find((colony) => colony.id === item.colonyId);
  }

  #isGroundTile(x, y) {
    return Number.isInteger(x) && Number.isInteger(y) && this.world.inBounds(x, y)
      && y < this.world.nestY && this.world.terrain[this.world.index(x, y)] === TERRAIN.GROUND;
  }

  #isOpenGround(x, y) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (!this.#isGroundTile(x + dx, y + dy)) return false;
      }
    }
    return true;
  }
}

const HEADINGS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

function release(ant) {
  ant.haulingPreyId = 0;
  // A duel or a pit sets its own state; leave that one alone.
  if (ant.state === 'HAUL') ant.state = 'FORAGE_SEARCH';
}

function moveAnt(colony, ant, x, y) {
  if (ant.x === x && ant.y === y) return;
  colony.moveAntInGrid(ant.x, ant.y, x, y);
  ant.x = x;
  ant.y = y;
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}
