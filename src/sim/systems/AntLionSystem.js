import { TERRAIN } from '../world.js';
import { SeededRng } from '../rng.js';

export const ANT_LION_LIMIT = 4;
export const ANT_LION_DEFAULTS = Object.freeze({
  antLionStarvationTicks: 900,
  antLionStarvationDamage: 0.25,
  antLionSpawnInterval: 900,
  antLionFeedingCooldown: 30,
  // A caught ant struggles in the funnel before it is eaten (v0.87.0). Each
  // tick it may scramble free; a nestmate right beside the pit (rescue
  // behaviour seen in real ants) makes that likelier.
  antLionTrapMinTicks: 30,
  antLionTrapMaxTicks: 60,
  antLionEscapeChance: 0.012,
  antLionRescueEscapeChance: 0.04,
});

// The struggling ant slides one tile down the funnel this often.
const TRAP_PULL_INTERVAL = 8;

// A separate seeded stream keeps predator placement independent of ant AI.
export class AntLionSystem {
  constructor(world, seed, colonies = []) {
    this.colonies = colonies;
    this.world = world;
    this.rng = new SeededRng(`${seed}:ant-lions`);
    this.lions = [];
    this.spawnClock = 0;
    this.nextId = 1;
    world.antLions = this.lions;
  }

  populate() {
    while (this.lions.length < ANT_LION_LIMIT && this.spawn()) { /* bounded by cap */ }
  }

  spawn() {
    if (this.lions.length >= ANT_LION_LIMIT) return false;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const x = 4 + Math.floor(this.rng.next() * (this.world.width - 8));
      const y = 4 + Math.floor(this.rng.next() * (this.world.nestY - 12));
      // Keep funnels off walls, water, nest mouths, and other funnels.
      if (!this.isGround(x, y)) continue;
      if (this.lions.some((lion) => Math.hypot(lion.x - x, lion.y - y) < 10)) continue;
      this.lions.push({ id: this.nextId++, x, y, health: 100, hungryTicks: 0, cooldown: 0, prey: null });
      return true;
    }
    return false;
  }

  isGround(x, y) {
    if (!Number.isInteger(x) || !Number.isInteger(y)
      || x < 3 || x >= this.world.width - 3 || y < 3 || y >= this.world.nestY - 5) return false;
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        if (this.world.terrain[(y + dy) * this.world.width + x + dx] !== TERRAIN.GROUND) return false;
      }
    }
    return true;
  }

  update(colonies, config = {}) {
    const settings = { ...ANT_LION_DEFAULTS, ...config };
    const affected = new Set();
    for (const lion of this.lions) {
      lion.hungryTicks += 1;
      lion.cooldown = Math.max(0, lion.cooldown - 1);
      if (!this.isGround(lion.x, lion.y)) {
        this.#releasePrey(lion, colonies);
        lion.health = 0;
        continue;
      }
      if (lion.prey) {
        if (this.#updatePrey(lion, colonies, settings, affected)) continue;
      } else if (lion.cooldown === 0) {
        let nearest = null;
        let nearestColony = null;
        let nearestDistance = Infinity;
        for (const colony of colonies) {
          for (const ant of colony.ants) {
            if (!ant.alive || ant.trappedBy || ant.inDuel
              || Math.abs(ant.x - lion.x) > 2 || Math.abs(ant.y - lion.y) > 2) continue;
            const distance = (ant.x - lion.x) ** 2 + (ant.y - lion.y) ** 2;
            if (distance > 2.5 ** 2 || distance >= nearestDistance) continue;
            if (this.world.terrain[this.world.index(ant.x, ant.y)] !== TERRAIN.GROUND) continue;
            nearest = ant;
            nearestColony = colony;
            nearestDistance = distance;
          }
        }
        if (nearest) {
          this.#trap(lion, nearest, nearestColony, settings);
          continue;
        }
      }
      if (lion.hungryTicks > settings.antLionStarvationTicks) {
        lion.health = Math.max(0, lion.health - settings.antLionStarvationDamage);
      }
    }
    for (const colony of affected) colony.removeDeadAnts();
    // Mutate in place: renderers retain the world array across updates.
    for (let i = this.lions.length - 1; i >= 0; i -= 1) {
      if (this.lions[i].health <= 0) this.lions.splice(i, 1);
    }
    this.spawnClock += 1;
    if (this.spawnClock >= settings.antLionSpawnInterval) {
      this.spawnClock = 0;
      this.spawn();
    }
  }

  #trap(lion, ant, colony, settings) {
    const min = Math.max(1, Math.floor(settings.antLionTrapMinTicks));
    const max = Math.max(min, Math.floor(settings.antLionTrapMaxTicks));
    lion.prey = {
      colonyId: colony.id,
      antId: ant.id,
      ticks: 0,
      duration: min + this.rng.int(max - min + 1),
      resume: ant.state === 'TRAPPED' ? 'FORAGE_SEARCH' : ant.state,
    };
    ant.trappedBy = lion.id;
    ant.state = 'TRAPPED';
    // Struggling ants release alarm scent at once, so others steer clear
    // while the pit is busy.
    this.#markPitDanger(lion, settings);
  }

  // Returns true while the lion is busy with (or has just eaten) its prey.
  #updatePrey(lion, colonies, settings, affected) {
    const prey = lion.prey;
    const colony = colonies.find((candidate) => candidate.id === prey.colonyId);
    const ant = colony?.ants.find((candidate) => candidate.id === prey.antId);
    if (!ant || !ant.alive || ant.trappedBy !== lion.id) {
      lion.prey = null;
      return false;
    }
    prey.ticks += 1;
    if (prey.ticks % TRAP_PULL_INTERVAL === 0 && (ant.x !== lion.x || ant.y !== lion.y)) {
      const nx = ant.x + Math.sign(lion.x - ant.x);
      const ny = ant.y + Math.sign(lion.y - ant.y);
      colony.moveAntInGrid(ant.x, ant.y, nx, ny);
      ant.x = nx;
      ant.y = ny;
    }
    const helped = colony.ants.some((other) => other !== ant && other.alive && !other.trappedBy
      && Math.abs(other.x - ant.x) <= 1 && Math.abs(other.y - ant.y) <= 1);
    const chance = helped ? settings.antLionRescueEscapeChance : settings.antLionEscapeChance;
    if (this.rng.chance(chance)) {
      ant.trappedBy = 0;
      ant.state = prey.resume || 'FORAGE_SEARCH';
      lion.prey = null;
      // A lost meal still leaves the lion reset before it can strike again.
      lion.cooldown = settings.antLionFeedingCooldown;
      return true;
    }
    if (prey.ticks < prey.duration) return true;
    ant.trappedBy = 0;
    ant.health = 0;
    ant.alive = false;
    colony.recordDeath('predation');
    affected.add(colony);
    lion.prey = null;
    lion.hungryTicks = 0;
    lion.health = 100;
    lion.cooldown = settings.antLionFeedingCooldown;
    return true;
  }

  #markPitDanger(lion, config) {
    if (config.enablePheromones === false) return;
    const radius = 4;
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const distance = Math.hypot(dx, dy);
        if (distance > radius || !this.isGround(lion.x + dx, lion.y + dy)) continue;
        const amount = (config.dangerDeposit ?? 0.3) * (radius + 1 - distance);
        this.world.depositDanger(this.world.index(lion.x + dx, lion.y + dy), amount, config.pheromoneMaxClamp);
      }
    }
  }

  // Terrain edits may remove an occupied pit between struggle ticks.
  #releasePrey(lion, colonies) {
    const prey = lion.prey;
    if (!prey) return;
    const colony = colonies.find(candidate => candidate.id === prey.colonyId);
    const ant = colony?.ants.find(candidate => candidate.id === prey.antId);
    if (ant?.trappedBy === lion.id) {
      ant.trappedBy = 0;
      if (ant.state === 'TRAPPED') ant.state = prey.resume || 'FORAGE_SEARCH';
    }
    lion.prey = null;
  }

  clear() {
    for (const lion of this.lions) this.#releasePrey(lion, this.colonies);
    this.lions.length = 0;
    this.spawnClock = 0;
  }

  serialize() {
    return {
      lions: this.lions.map((lion) => ({ ...lion, prey: lion.prey ? { ...lion.prey } : null })),
      spawnClock: this.spawnClock,
      nextId: this.nextId,
      rng: this.rng.snapshot(),
    };
  }

  load(data) {
    this.clear();
    for (const lion of Array.isArray(data.lions) ? data.lions : []) {
      if (this.lions.length >= ANT_LION_LIMIT) break;
      if (!this.isGround(lion?.x, lion?.y)
        || !Number.isFinite(lion.health) || lion.health <= 0) continue;
      this.lions.push({
        id: this.nextId++, x: lion.x, y: lion.y,
        health: Math.min(100, lion.health),
        hungryTicks: Number.isFinite(lion.hungryTicks) ? Math.max(0, lion.hungryTicks) : 0,
        cooldown: Number.isFinite(lion.cooldown) ? Math.max(0, lion.cooldown) : 0,
        prey: validPrey(lion.prey),
      });
      this.lions[this.lions.length - 1].id = Number.isInteger(lion.id) ? lion.id : this.nextId - 1;
    }
    this.nextId = Math.max(this.nextId, ...this.lions.map((lion) => lion.id + 1),
      Number.isInteger(data.nextId) ? data.nextId : 1);
    this.spawnClock = Number.isFinite(data.spawnClock) ? Math.max(0, data.spawnClock) : 0;
    if (data.rng) this.rng.restore(data.rng);
  }

  /**
   * Re-marks the ants that were struggling in a pit when the game was saved.
   * Called after the colonies load; prey whose ant is gone is dropped.
   */
  relinkPrey(colonies) {
    for (const lion of this.lions) {
      if (!lion.prey) continue;
      const colony = colonies.find((candidate) => candidate?.id === lion.prey.colonyId);
      const ant = colony?.ants.find((candidate) => candidate.id === lion.prey.antId);
      if (!ant || !ant.alive || ant.trappedBy || ant.inDuel) {
        lion.prey = null;
        continue;
      }
      ant.trappedBy = lion.id;
      ant.state = 'TRAPPED';
    }
    // An ant saved mid-struggle whose pit is gone walks free.
    for (const colony of colonies) {
      for (const ant of colony?.ants ?? []) {
        if (ant.state === 'TRAPPED' && !ant.trappedBy) ant.state = 'FORAGE_SEARCH';
      }
    }
  }
}

function validPrey(prey) {
  if (!prey || typeof prey.colonyId !== 'string' || prey.antId === undefined) return null;
  const duration = Math.max(1, Math.floor(prey.duration) || 1);
  return {
    colonyId: prey.colonyId,
    antId: prey.antId,
    ticks: Math.max(0, Math.min(duration, Math.floor(prey.ticks) || 0)),
    duration,
    resume: typeof prey.resume === 'string' ? prey.resume : 'FORAGE_SEARCH',
  };
}
