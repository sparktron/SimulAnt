/**
 * Resolves local combat between ants from opposing colonies as timed duels.
 *
 * Engagement: two living, not-already-dueling opponents on the same tile get
 * one deterministic engagement roll per tick. A "hunter" (a soldier, or an ant
 * actively seeking a fight) also engages opponents on any of the 8 adjacent
 * tiles. Soldiers always commit; other pairs roll combatEngageChance (red
 * aggression multiplies it).
 *
 * Duel: both ants lock in place in the FIGHT state (rendered purple) for
 * combatDuelSeconds. Over the duel each ant loses its opponent's damage stat
 * (combatWorkerDamage / combatSoldierDamage) in even per-tick slices, on top of
 * the normal fighting hunger/health drain. When the timer runs out the ant
 * with more health usually wins and the other dies. Close fights give the
 * healthier ant combatCloseFightWinChance (default 60%) within
 * combatCloseFightMargin; an exact tie is a coin flip. The survivor also
 * takes a random finishing wound (combatWoundMin/MaxHealthFraction). If
 * either ant dies early (damage, starvation, a predator), the other is freed.
 */
import { AntTileBuckets, isGridTile } from '../AntTileBuckets.js';

const NEIGHBOR_OFFSETS = Object.freeze([
  [0, 0],
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
]);

function isFreeFighter(ant) {
  return ant.alive && !ant.inDuel && !ant.trappedBy;
}

export class CombatSystem {
  constructor(rng) {
    this.rng = rng;
    this.battles = 0;
    this.duels = [];
    this._redBuckets = new AntTileBuckets();
    this._deadInDuel = false;
  }

  resolve(blackColony, redColony, config) {
    this.reconcile();
    const finished = this.#advanceDuels(blackColony, redColony, config);
    const started = this.#startDuels(blackColony, redColony, config);
    this.#joinDuels(blackColony, redColony, config);
    if (finished > 0 || this._deadInDuel) {
      this._deadInDuel = false;
      blackColony.removeDeadAnts();
      redColony.removeDeadAnts();
    }
    return started;
  }

  // Deaths may occur outside combat (vitals, predators). Canonicalize
  // membership without damage, RNG or advancing the timer.
  reconcile() {
    this.duels = this.duels.filter(duel => {
      if (duel.black.alive && duel.red.alive
          && duel.blackExtras.every(m => m.ant.alive)
          && duel.redExtras.every(m => m.ant.alive)) return true;
      const living = side => [
        { ant: duel[side], resume: duel[side + 'Resume'] },
        ...duel[side + 'Extras'],
      ].filter(member => member.ant.alive);
      const black = living('black');
      const red = living('red');
      if (!black.length || !red.length) {
        this.#endDuel(duel);
        return false;
      }
      this.#reseat(duel, black, red);
      return true;
    });
  }

  /** Number of duels currently in progress. */
  get activeDuelCount() {
    return this.duels.length;
  }

  static duelTicks(config) {
    const seconds = Number.isFinite(config.combatDuelSeconds) ? config.combatDuelSeconds : 3;
    const tickSeconds = config.tickSeconds > 0 ? config.tickSeconds : 1 / 30;
    return Math.max(1, Math.round(seconds / tickSeconds));
  }

  #startDuels(blackColony, redColony, config) {
    if (!(config.combatEngageChance > 0)) return 0;
    const world = blackColony.world;
    const buckets = this._redBuckets;
    if (!world || !buckets.build(redColony.ants, world.width, world.height, isFreeFighter)) {
      return this.#startDuelsByKey(blackColony, redColony, config);
    }
    if (buckets.count === 0) return 0;
    for (const blackAnt of blackColony.ants) {
      if (isFreeFighter(blackAnt) && !isGridTile(blackAnt.x, blackAnt.y, world.width, world.height)) {
        return this.#startDuelsByKey(blackColony, redColony, config);
      }
    }

    const aggression = redColony.id === 'red' ? (config.redAggressionMultiplier ?? 2) : 1;
    const workerChance = Math.min(1, config.combatEngageChance * aggression);
    const totalTicks = CombatSystem.duelTicks(config);
    const reds = buckets.ants;
    const next = buckets.next;
    let started = 0;

    // Same scan as #startDuelsByKey: tiles in NEIGHBOR_OFFSETS order, each
    // tile's red ants in list order, rng drawn at the same points.
    for (const blackAnt of blackColony.ants) {
      if (!blackAnt.alive || blackAnt.inDuel || blackAnt.trappedBy) continue;
      const blackHunts = isHunter(blackAnt);
      let engaged = false;

      for (let o = 0; o < NEIGHBOR_OFFSETS.length; o += 1) {
        const dx = NEIGHBOR_OFFSETS[o][0];
        const dy = NEIGHBOR_OFFSETS[o][1];
        const adjacent = dx !== 0 || dy !== 0;
        for (let j = buckets.first(blackAnt.x + dx, blackAnt.y + dy); j >= 0; j = next[j]) {
          const redAnt = reds[j];
          if (!redAnt.alive || redAnt.inDuel || redAnt.trappedBy) continue;
          if (adjacent && !blackHunts && !isHunter(redAnt)) continue;
          const soldierInvolved = blackAnt.role === 'soldier' || redAnt.role === 'soldier';
          if (!soldierInvolved && this.rng.next() >= workerChance) continue;

          this.#beginDuel(blackAnt, redAnt, totalTicks);
          if (config.enablePheromones !== false) {
            world.depositCombatAlarm(blackAnt.x, blackAnt.y, Math.min(totalTicks, 45));
            markDuelDanger(world, blackAnt.x, blackAnt.y, config);
          }
          started += 1;
          engaged = true;
          break;
        }
        if (engaged) break;
      }
    }
    return started;
  }

  // The pre-v0.83.9 scan, kept for ants off integer grid tiles.
  #startDuelsByKey(blackColony, redColony, config) {
    const redByTile = new Map();
    for (const ant of redColony.ants) {
      if (!ant.alive || ant.inDuel || ant.trappedBy) continue;
      const key = `${ant.x},${ant.y}`;
      const occupants = redByTile.get(key);
      if (occupants) occupants.push(ant);
      else redByTile.set(key, [ant]);
    }
    if (redByTile.size === 0) return 0;

    const aggression = redColony.id === 'red' ? (config.redAggressionMultiplier ?? 2) : 1;
    const workerChance = Math.min(1, config.combatEngageChance * aggression);
    const totalTicks = CombatSystem.duelTicks(config);
    let started = 0;

    for (const blackAnt of blackColony.ants) {
      if (!blackAnt.alive || blackAnt.inDuel || blackAnt.trappedBy) continue;
      const blackHunts = isHunter(blackAnt);
      let engaged = false;

      for (const [dx, dy] of NEIGHBOR_OFFSETS) {
        const adjacent = dx !== 0 || dy !== 0;
        const opponents = redByTile.get(`${blackAnt.x + dx},${blackAnt.y + dy}`);
        if (!opponents) continue;

        for (const redAnt of opponents) {
          if (!redAnt.alive || redAnt.inDuel || redAnt.trappedBy) continue;
          if (adjacent && !blackHunts && !isHunter(redAnt)) continue;
          const soldierInvolved = blackAnt.role === 'soldier' || redAnt.role === 'soldier';
          if (!soldierInvolved && this.rng.next() >= workerChance) continue;

          this.#beginDuel(blackAnt, redAnt, totalTicks);
          if (config.enablePheromones !== false) {
            blackColony.world.depositCombatAlarm(blackAnt.x, blackAnt.y, Math.min(totalTicks, 45));
            markDuelDanger(blackColony.world, blackAnt.x, blackAnt.y, config);
          }
          started += 1;
          engaged = true;
          break;
        }
        if (engaged) break;
      }
    }
    return started;
  }

  #beginDuel(blackAnt, redAnt, totalTicks) {
    this.duels.push({
      black: blackAnt,
      red: redAnt,
      ticksLeft: totalTicks,
      totalTicks,
      blackResume: resumeStateFor(blackAnt),
      redResume: resumeStateFor(redAnt),
      blackExtras: [],
      redExtras: [],
    });
    for (const ant of [blackAnt, redAnt]) {
      ant.inDuel = true;
      ant.state = 'FIGHT';
    }
    this.battles += 1;
  }

  // v0.95.0: a free hunter next to a duelling enemy joins that duel (each side
  // caps at combatJoinMax attackers in total). Damage on a side is the sum of
  // the opposing side's damage, split evenly among the side's members.
  #joinDuels(blackColony, redColony, config) {
    if (this.duels.length === 0) return;
    const maxSide = Math.max(1, Math.floor(config.combatJoinMax ?? 3));
    if (maxSide <= 1) return;
    for (const duel of this.duels) {
      for (const [colony, side, foes] of [
        [blackColony, 'black', duel.red],
        [redColony, 'red', duel.black],
      ]) {
        const extras = side === 'black' ? duel.blackExtras : duel.redExtras;
        if (extras.length + 1 >= maxSide) continue;
        const foeSide = side === 'black'
          ? [duel.red, ...duel.redExtras.map((e) => e.ant)]
          : [duel.black, ...duel.blackExtras.map((e) => e.ant)];
        for (const ant of colony.ants) {
          if (extras.length + 1 >= maxSide) break;
          if (!isFreeFighter(ant) || !isHunter(ant)) continue;
          if (!foeSide.some((f) => f.alive && Math.abs(f.x - ant.x) <= 1 && Math.abs(f.y - ant.y) <= 1)) continue;
          extras.push({ ant, resume: resumeStateFor(ant) });
          ant.inDuel = true;
          ant.state = 'FIGHT';
          if (config.enablePheromones !== false) colony.world.depositCombatAlarm(ant.x, ant.y, Math.min(duel.totalTicks, 45));
        }
        void foes;
      }
    }
  }

  #advanceDuels(blackColony, redColony, config) {
    if (this.duels.length === 0) return 0;
    let finished = 0;
    let write = 0;
    for (const duel of this.duels) {
      if (this.#stepDuel(duel, blackColony, redColony, config)) {
        finished += 1;
      } else {
        this.duels[write++] = duel;
      }
    }
    this.duels.length = write;
    return finished;
  }

  // Returns true when the duel is over.
  #stepDuel(duel, blackColony, redColony, config) {
    const blackSide = [{ ant: duel.black, resume: duel.blackResume }, ...duel.blackExtras].filter((m) => m.ant.alive);
    const redSide = [{ ant: duel.red, resume: duel.redResume }, ...duel.redExtras].filter((m) => m.ant.alive);
    if (blackSide.length === 0 || redSide.length === 0) {
      this.#endDuel(duel);
      return true;
    }

    const onBlack = redSide.reduce((sum, m) => sum + damageFor(m.ant, config), 0) / blackSide.length;
    const onRed = blackSide.reduce((sum, m) => sum + damageFor(m.ant, config), 0) / redSide.length;
    for (const m of blackSide) m.ant.health = Math.max(0, m.ant.health - onBlack / duel.totalTicks);
    for (const m of redSide) m.ant.health = Math.max(0, m.ant.health - onRed / duel.totalTicks);
    duel.ticksLeft -= 1;

    let anyDied = false;
    for (const m of blackSide) if (m.ant.health <= 0) { kill(m.ant, blackColony); anyDied = true; }
    for (const m of redSide) if (m.ant.health <= 0) { kill(m.ant, redColony); anyDied = true; }
    if (anyDied) {
      const blackLeft = blackSide.filter((m) => m.ant.alive);
      const redLeft = redSide.filter((m) => m.ant.alive);
      if (blackLeft.length === 0 || redLeft.length === 0) {
        this.#endDuel(duel);
        return true;
      }
      // A side lost a member but fights on: drop the dead, promote a survivor.
      this.#reseat(duel, blackLeft, redLeft);
      this._deadInDuel = true;
      if (duel.ticksLeft <= 0) {
        this.#endDuel(duel);
        return true;
      }
      return false;
    }
    if (duel.ticksLeft > 0) return false;

    const blackHealth = blackSide.reduce((sum, m) => sum + m.ant.health, 0);
    const redHealth = redSide.reduce((sum, m) => sum + m.ant.health, 0);
    let blackLoses;
    const healthGap = Math.abs(blackHealth - redHealth);
    const healthierIsBlack = blackHealth > redHealth;
    if (healthGap === 0) blackLoses = this.rng.next() < 0.5;
    else if (healthGap <= Math.max(blackHealth, redHealth) * config.combatCloseFightMargin) {
      const healthierWins = this.rng.next() < config.combatCloseFightWinChance;
      blackLoses = healthierWins !== healthierIsBlack;
    } else blackLoses = !healthierIsBlack;
    const winners = blackLoses ? redSide : blackSide;
    const losers = blackLoses ? blackSide : redSide;
    const { combatWoundMinHealthFraction: woundMin, combatWoundMaxHealthFraction: woundMax } = config;
    const wound = woundMax - this.rng.next() * (woundMax - woundMin);
    for (const m of winners) m.ant.health *= wound;
    // The weakest member of the losing side dies (the lone defender in 1v1).
    let doomed = losers[0];
    for (const m of losers) if (m.ant.health < doomed.ant.health) doomed = m;
    kill(doomed.ant, blackLoses ? blackColony : redColony);
    this.#endDuel(duel);
    return true;
  }

  #reseat(duel, blackLeft, redLeft) {
    duel.black = blackLeft[0].ant;
    duel.blackResume = blackLeft[0].resume;
    duel.blackExtras = blackLeft.slice(1);
    duel.red = redLeft[0].ant;
    duel.redResume = redLeft[0].resume;
    duel.redExtras = redLeft.slice(1);
  }

  #endDuel(duel) {
    release(duel.black, duel.blackResume);
    release(duel.red, duel.redResume);
    for (const m of duel.blackExtras) release(m.ant, m.resume);
    for (const m of duel.redExtras) release(m.ant, m.resume);
  }

  serialize() {
    return {
      battles: this.battles,
      duels: this.duels.map((duel) => ({
        blackId: duel.black.id,
        redId: duel.red.id,
        ticksLeft: duel.ticksLeft,
        totalTicks: duel.totalTicks,
        blackResume: duel.blackResume,
        redResume: duel.redResume,
        blackExtras: duel.blackExtras.map((m) => ({ id: m.ant.id, resume: m.resume })),
        redExtras: duel.redExtras.map((m) => ({ id: m.ant.id, resume: m.resume })),
      })),
    };
  }

  /**
   * Restores counters and relinks in-progress duels to the restored ants.
   * Duels whose ants are missing (legacy or trimmed saves) are dropped.
   */
  loadFromSerialized(data, blackColony = null, redColony = null) {
    this.battles = Number.isFinite(data?.battles) ? Math.max(0, Math.floor(data.battles)) : 0;
    this.duels = [];
    if (!Array.isArray(data?.duels) || !blackColony || !redColony) return;
    const blackById = new Map(blackColony.ants.map((ant) => [ant.id, ant]));
    const redById = new Map(redColony.ants.map((ant) => [ant.id, ant]));
    for (const saved of data.duels) {
      const members = (lead, resume, extras, byId) => {
        const seen = new Set();
        return [{ id: lead, resume }, ...(Array.isArray(extras) ? extras : [])]
          .flatMap(entry => {
            const ant = byId.get(entry?.id);
            if (!ant?.alive || ant.inDuel || seen.has(ant.id)) return [];
            seen.add(ant.id);
            return [{ ant, resume: typeof entry.resume === 'string' ? entry.resume : resumeStateFor(ant) }];
          });
      };
      const black = members(saved?.blackId, saved?.blackResume, saved?.blackExtras, blackById);
      const red = members(saved?.redId, saved?.redResume, saved?.redExtras, redById);
      if (!black.length || !red.length) {
        for (const m of [...black, ...red]) release(m.ant, m.resume);
        continue;
      }
      const totalTicks = Math.max(1, Math.floor(saved.totalTicks) || 1);
      const duel = { ticksLeft: Math.max(1, Math.min(totalTicks, Math.floor(saved.ticksLeft) || 1)), totalTicks };
      this.#reseat(duel, black, red);
      this.duels.push(duel);
      for (const { ant } of [...black, ...red]) {
        ant.inDuel = true;
        ant.state = 'FIGHT';
      }
    }

  }
}

// A fight leaves danger scent (v0.93.0), like an ant-lion pit but smaller:
// foragers already steer away from danger, so they route around battles.
function markDuelDanger(world, x, y, config) {
  const radius = 2;
  const base = (config.dangerDeposit ?? 0.3) * (config.combatDangerScale ?? 0.5);
  if (!(base > 0) || !Number.isInteger(x) || !Number.isInteger(y)) return;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const distance = Math.hypot(dx, dy);
      if (distance > radius || !world.isPassable(x + dx, y + dy)) continue;
      world.depositDanger(world.index(x + dx, y + dy), base * (radius + 1 - distance), config.pheromoneMaxClamp);
    }
  }
}

function isHunter(ant) {
  return ant.role === 'soldier' || ant.state === 'SEEK_FIGHT' || ant.state === 'RAID';
}

function damageFor(ant, config) {
  return ant.role === 'soldier' ? config.combatSoldierDamage : config.combatWorkerDamage;
}

// State a winner resumes after the duel. Pursuit states resume as the role's
// default so the next decision pass re-evaluates targets from scratch.
function resumeStateFor(ant) {
  const state = ant.state;
  if (!state || state === 'FIGHT' || state === 'SEEK_FIGHT') {
    return ant.role === 'soldier' ? 'PATROL' : 'FORAGE_SEARCH';
  }
  return state;
}

function release(ant, resumeState) {
  ant.inDuel = false;
  if (ant.alive) ant.state = resumeState;
}

function kill(ant, colony) {
  if (!ant.alive) return;
  ant.health = 0;
  ant.alive = false;
  colony.recordDeath('combat');
}
