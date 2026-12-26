/*
    Large predators: today one kind, the spider.

    - A spider sits still almost all the time. When an ant comes within sight it
      runs the ant down at several tiles per tick, bites it dead, and then
      pauses to eat.
    - Ants decide for themselves to fight (ant/decisions.js joinSpiderFight):
      only a crowd of nestmates near the spider will attack it. This system
      counts the crowd (`spider.crowd`) and the ants in contact, and applies the
      damage.
    - A dead spider becomes a corpse: large prey of kind 'spider' that the
      colony hauls home (LargePreySystem), a heavy one that needs many holders.
    - `spiderEnabled` gates natural spawning only; a dropped spider always
      lives. Its own seeded stream, so a run without spiders draws nothing.
*/

import { TERRAIN } from '../world.js';
import { SeededRng } from '../rng.js';

export const PREDATOR_DEFAULTS = Object.freeze({
  spiderEnabled: true,
  spiderIntervalTicks: 4000,
  spiderHealth: 120,
  spiderSightRadius: 8,
  spiderChaseSpeed: 2,
  spiderEatTicks: 150,
  spiderAlertRadius: 24,
  spiderQuorum: 5,
});

// Combat numbers that are not worth a panel slider.
// Eating after a kill is `spiderEatTicks` (no biting or chasing). A spider that
// is eating, or being fought, throws danger scent and sounds an alarm that
// soldiers within `spiderAlertRadius` answer.
const ALARM_TICKS = 40;
const SOLDIER_DAMAGE_MULT = 2; // a soldier's bite hurts a spider twice as much
const DANGER_RADIUS = 5;
const ANT_DAMAGE = 0.4; // per fighting ant per tick, so 8 ants fell a spider in ~40 ticks
const REGEN_PER_TICK = 0.1; // a spider left alone slowly heals
const WANDER_CHANCE = 0.004; // per tick, one tile; it "sits still most of the time"
const WANDER_LEASH = 6;
const GIVE_UP_TICKS = 40; // chase ends this long after losing sight of the target
const SPAWN_MIN_DISTANCE = 30;
const SPAWN_MAX_DISTANCE = 60;
const STATES = ['LURK', 'CHASE', 'EAT'];

export class PredatorSystem {
  /**
   * @param {object} world
   * @param {string} seed
   * @param {object[]} colonies
   * @param {(x: number, y: number, kind: string, config: object) => void} addCorpse
   *   hands a dead predator to the large-prey system to be hauled home
   */
  constructor(world, seed, colonies, addCorpse) {
    this.world = world;
    this.colonies = colonies;
    this.addCorpse = addCorpse;
    this.rng = new SeededRng(`${seed}:predators`);
    this.predators = [];
    this.spawnClock = 0;
    this.nextId = 1;
    // Ants and the renderer read the predators from the world, like ant lions.
    world.predators = this.predators;
  }

  update(config = {}) {
    const settings = { ...PREDATOR_DEFAULTS, ...config };
    const affected = new Set();
    for (let i = this.predators.length - 1; i >= 0; i -= 1) {
      const spider = this.predators[i];
      this.#updateSpider(spider, settings, affected);
      if (spider.health <= 0) {
        this.predators.splice(i, 1);
        this.addCorpse(spider.x, spider.y, 'spider', settings);
      }
    }
    for (const colony of affected) colony.removeDeadAnts();

    if (!settings.spiderEnabled || this.predators.length > 0) return;
    this.spawnClock += 1;
    if (this.spawnClock >= settings.spiderIntervalTicks) {
      this.spawnClock = 0;
      this.spawn(settings);
    }
  }

  /** Places a spider on open ground 30–60 tiles from a randomly chosen colony. */
  spawn(config = {}) {
    if (this.predators.length > 0 || this.colonies.length === 0) return null;
    const colony = this.colonies[this.rng.int(this.colonies.length)];
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const angle = this.rng.range(0, Math.PI * 2);
      const distance = this.rng.range(SPAWN_MIN_DISTANCE, SPAWN_MAX_DISTANCE);
      const entrance = colony.nearestEntrance(colony.homeX, colony.homeY);
      const x = Math.round((entrance?.x ?? colony.homeX) + Math.cos(angle) * distance);
      const y = Math.round((entrance?.y ?? colony.homeY) + Math.sin(angle) * distance);
      if (this.#isOpenGround(x, y)) return this.#add(x, y, config);
    }
    return null;
  }

  /** Debug/player drop. There is one spider at a time, so a second replaces the first. */
  dropAt(x, y, config = {}) {
    const tx = Math.round(x);
    const ty = Math.min(this.world.nestY - 1, Math.round(y));
    if (!this.#isGroundTile(tx, ty)) return null;
    this.clear();
    return this.#add(tx, ty, config);
  }

  removeWhere(predicate) {
    for (let i = this.predators.length - 1; i >= 0; i -= 1) {
      if (predicate(this.predators[i])) this.predators.splice(i, 1);
    }
  }

  clear() {
    this.predators.length = 0;
    this.spawnClock = 0;
  }

  serialize() {
    return {
      predators: this.predators.map((spider) => ({ ...spider, crowd: { ...spider.crowd } })),
      spawnClock: this.spawnClock,
      nextId: this.nextId,
      rng: this.rng.snapshot(),
    };
  }

  load(data) {
    this.predators.length = 0;
    for (const p of Array.isArray(data?.predators) ? data.predators : []) {
      if (this.predators.length >= 1) break;
      if (!this.#isGroundTile(p?.x, p?.y) || !(p.health > 0) || !Number.isInteger(p.id)) continue;
      const maxHealth = finiteOr(p.maxHealth, PREDATOR_DEFAULTS.spiderHealth);
      this.predators.push({
        id: p.id,
        kind: 'spider',
        x: p.x,
        y: p.y,
        homeX: finiteOr(p.homeX, p.x),
        homeY: finiteOr(p.homeY, p.y),
        health: Math.min(maxHealth, p.health),
        maxHealth,
        state: STATES.includes(p.state) ? p.state : 'LURK',
        targetColonyId: typeof p.targetColonyId === 'string' ? p.targetColonyId : null,
        targetId: p.targetId ?? null,
        cooldown: Math.max(0, finiteOr(p.cooldown, 0)),
        lostTicks: Math.max(0, finiteOr(p.lostTicks, 0)),
        moveProgress: Math.max(0, finiteOr(p.moveProgress, 0)),
        crowd: p.crowd && typeof p.crowd === 'object' ? { ...p.crowd } : {},
        alarm: Math.max(0, finiteOr(p.alarm, 0)),
      });
    }
    this.spawnClock = finiteOr(data?.spawnClock, 0);
    this.nextId = Math.max(1, finiteOr(data?.nextId, 1), ...this.predators.map((p) => p.id + 1));
    if (data?.rng) this.rng.restore(data.rng);
  }

  #add(x, y, config) {
    const health = Math.max(1, finiteOr(config.spiderHealth, PREDATOR_DEFAULTS.spiderHealth));
    const spider = {
      id: this.nextId++,
      kind: 'spider',
      x,
      y,
      homeX: x,
      homeY: y,
      health,
      maxHealth: health,
      state: 'LURK',
      targetColonyId: null,
      targetId: null,
      cooldown: 0,
      lostTicks: 0,
      moveProgress: 0,
      crowd: {},
      alarm: 0,
    };
    this.predators.push(spider);
    return spider;
  }

  #updateSpider(spider, settings, affected) {
    const sight = settings.spiderSightRadius;
    // One pass over the surface ants: who is in sight, who is in contact.
    spider.crowd = {};
    let nearest = null;
    let nearestColony = null;
    let nearestDistance = Infinity;
    let target = null;
    let targetColony = null;
    const fighters = [];
    const adjacent = [];
    for (const colony of this.colonies) {
      for (const ant of colony.ants) {
        if (!ant.alive || !this.#onSurface(ant)) continue;
        const dx = ant.x - spider.x;
        const dy = ant.y - spider.y;
        if (Math.abs(dx) > sight || Math.abs(dy) > sight) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 > sight * sight) continue;
        spider.crowd[colony.id] = (spider.crowd[colony.id] ?? 0) + 1;
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
          adjacent.push([ant, colony]);
          if (ant.state === 'ATTACK') fighters.push(ant);
        }
        const tracked = ant.id === spider.targetId && colony.id === spider.targetColonyId;
        if (ant.trappedBy || ant.inDuel || (!tracked && d2 >= nearestDistance)) continue;
        if (!this.world.hasClearFoodSight(spider.x, spider.y, ant.x, ant.y)) continue;
        if (tracked) {
          target = ant;
          targetColony = colony;
        }
        if (d2 >= nearestDistance) continue;
        nearest = ant;
        nearestColony = colony;
        nearestDistance = d2;
      }
    }

    // The fight: every ant in contact that has chosen to attack.
    if (fighters.length > 0) {
      const power = fighters.reduce((sum, ant) => sum + (ant.role === 'soldier' ? SOLDIER_DAMAGE_MULT : 1), 0);
      spider.health -= power * ANT_DAMAGE;
    }
    else spider.health = Math.min(spider.maxHealth, spider.health + REGEN_PER_TICK);
    if (spider.health <= 0) return;

    // Eating, or under attack: scent the ground and raise the alarm.
    if (spider.cooldown > 0 || fighters.length > 0) {
      spider.alarm = ALARM_TICKS;
      this.#markDanger(spider, settings);
    } else if (spider.alarm > 0) {
      spider.alarm -= 1;
    }

    if (spider.cooldown > 0) {
      spider.cooldown -= 1;
      spider.state = 'EAT';
      return;
    }

    // Bite: an ant in contact dies. Fighters are bitten before the chase target.
    if (adjacent.length > 0) {
      const [ant, colony] = adjacent.find(([a]) => a.state === 'ATTACK')
        ?? adjacent.find(([a]) => a === target)
        ?? adjacent[0];
      this.#kill(ant, colony, affected);
      spider.cooldown = settings.spiderEatTicks;
      spider.state = 'EAT';
      spider.targetId = null;
      spider.targetColonyId = null;
      return;
    }

    if (!target && nearest) {
      target = nearest;
      targetColony = nearestColony;
      spider.lostTicks = 0;
      spider.targetId = target.id;
      spider.targetColonyId = targetColony.id;
    }
    if (!target) {
      spider.lostTicks += 1;
      if (spider.state === 'CHASE' && spider.lostTicks > GIVE_UP_TICKS) this.#standDown(spider);
      if (spider.state === 'CHASE') return;
      this.#maybeWander(spider);
      return;
    }
    spider.state = 'CHASE';
    // Keep fractional speed, but discard unused whole steps on contact or
    // obstruction. Older saves may already have banked whole steps.
    const budget = (spider.moveProgress % 1) + settings.spiderChaseSpeed;
    spider.moveProgress = budget % 1;
    for (let step = 0; step < Math.floor(budget); step += 1) {
      if (Math.abs(target.x - spider.x) <= 1 && Math.abs(target.y - spider.y) <= 1) break;
      if (!this.#stepToward(spider, target.x, target.y)) {
        spider.lostTicks += 1;
        if (spider.lostTicks > GIVE_UP_TICKS) this.#standDown(spider);
        break;
      }
      spider.lostTicks = 0;
    }
  }

  // Danger scent around the spider: workers steer away from it (as from any
  // danger), and it marks the spot for the soldiers' alarm.
  #markDanger(spider, config) {
    if (config.enablePheromones === false) return;
    for (let dy = -DANGER_RADIUS; dy <= DANGER_RADIUS; dy += 1) {
      for (let dx = -DANGER_RADIUS; dx <= DANGER_RADIUS; dx += 1) {
        const distance = Math.hypot(dx, dy);
        if (distance > DANGER_RADIUS || !this.world.inBounds(spider.x + dx, spider.y + dy)) continue;
        if (!this.#isGroundTile(spider.x + dx, spider.y + dy)) continue;
        const amount = (config.dangerDeposit ?? 0.3) * (DANGER_RADIUS + 1 - distance);
        this.world.depositDanger(this.world.index(spider.x + dx, spider.y + dy), amount, config.pheromoneMaxClamp);
      }
    }
  }

  #standDown(spider) {
    spider.state = 'LURK';
    spider.targetId = null;
    spider.targetColonyId = null;
    spider.lostTicks = 0;
    spider.moveProgress = 0;
  }

  #maybeWander(spider) {
    spider.state = 'LURK';
    if (!this.rng.chance(WANDER_CHANCE)) return;
    const dx = this.rng.int(3) - 1;
    const dy = this.rng.int(3) - 1;
    const x = spider.x + dx;
    const y = spider.y + dy;
    if ((dx || dy) && Math.hypot(x - spider.homeX, y - spider.homeY) <= WANDER_LEASH
      && this.#isSpiderGround(x, y)) {
      spider.x = x;
      spider.y = y;
    }
  }

  // One tile toward (tx, ty): diagonal, else along the longer axis, else the other.
  #stepToward(spider, tx, ty) {
    const sx = Math.sign(tx - spider.x);
    const sy = Math.sign(ty - spider.y);
    const tries = Math.abs(tx - spider.x) >= Math.abs(ty - spider.y)
      ? [[sx, sy], [sx, 0], [0, sy]]
      : [[sx, sy], [0, sy], [sx, 0]];
    for (const [dx, dy] of tries) {
      if ((dx || dy) && this.#isSpiderGround(spider.x + dx, spider.y + dy)) {
        spider.x += dx;
        spider.y += dy;
        return true;
      }
    }
    return false;
  }

  #kill(ant, colony, affected) {
    ant.trappedBy = 0;
    ant.haulingPreyId = 0;
    ant.health = 0;
    ant.alive = false;
    colony.recordDeath('predation');
    affected.add(colony);
  }

  #onSurface(ant) {
    return ant.y < this.world.nestY - 2
      && this.world.terrain[this.world.index(ant.x, ant.y)] === TERRAIN.GROUND;
  }

  // Spiders keep to open ground, away from the nest mouths and the horizon.
  #isSpiderGround(x, y) {
    return this.world.inBounds(x, y) && y < this.world.nestY - 3
      && this.world.terrain[this.world.index(x, y)] === TERRAIN.GROUND;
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
    return y < this.world.nestY - 3;
  }
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}
