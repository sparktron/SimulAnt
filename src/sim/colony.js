/*
    Colony state machine: manages ants, queen, brood, food stores, and workforce allocation.

    Key systems:
    - Ant roster: alive[] array, dead ants are compacted each tick
    - Queen lifecycle: egg production, hunger/health, food request signals
    - Brood chamber: larvae, gestation progress, crowding-based slowdown
    - Food stores: virtual bootstrap + physical pellets, scaled by colony size
    - Workforce allocation: forage/dig/nurse ratios with dynamic switching
    - Spatial tracking: ant grid (x,y → count), nest food tiles, dig fronts

    Important invariants:
    - Food store target scales with colony size (ants.length * 5) to prevent starvation
    - Entrance pheromone deposits every 5 ticks (not every tick) to prevent saturation
    - Brood crowding reduces gestation speed by up to 40% when density is high
    - Queen food requests only trigger when health/hunger drop below thresholds

    This creates emergent behavior without explicit central planning.

    This file holds the state, the tick order and the public methods. The work is in
    colony/: brood, queen, food-store, feeding, nest-tiles, spawn and save. Those
    modules take the colony as their first argument and call its public methods
    through it, so a test can still replace one on the instance.
*/

import { NestExitField } from './behavior/NestExitField.js';
import { surfacePelletIndexFor } from './SurfacePelletIndex.js';
import { TERRAIN } from './world.js';
import { Ant } from './ant.js';
import * as broodCare from './colony/brood.js';
import * as feeding from './colony/feeding.js';
import * as foodStore from './colony/food-store.js';
import * as nestTiles from './colony/nest-tiles.js';
import * as queenLife from './colony/queen.js';
import * as spawn from './colony/spawn.js';
import { restoreColony, serializeColony } from './colony/save.js';

export { hatchBodySize } from './colony/spawn.js';

export const DEFAULT_WORK_ALLOCATION = Object.freeze({ forage: 55, dig: 20, nurse: 25 });

// Distinct nest targets (larva tiles, chore spots, storage tiles) whose
// walking-distance fields stay cached. Each field is one world-sized
// Int32Array (256 KB on 256×256).
export const NEST_DESTINATION_FIELD_CACHE_SIZE = 64;

export class Colony {
  constructor(world, rng, initialAnts = 300, options = {}) {
    this.world = world;
    this.rng = rng;
    this.id = options.id || 'black';
    this.homeX = Number.isFinite(options.homeX) ? Math.round(options.homeX) : world.nestX;
    this.homeY = Number.isFinite(options.homeY) ? Math.round(options.homeY) : world.nestY;
    this.workerColor = options.workerColor || null;
    this.soldierColor = options.soldierColor || null;
    this.breederColor = options.breederColor || null;
    this.ants = [];
    this.corpses = [];
    this.foodStored = 0;
    // Target scales with colony size so foragers keep working as ants grow.
    // Updated each tick in update().
    this.foodStoreTarget = 100;
    this.births = initialAnts;
    this.deaths = 0;
    this.spawnCost = 12;
    this.surfaceFoodPellets = [];
    this.nestEntrances = [];
    this.nestFoodPellets = [];
    // Signed non-pellet adjustments (egg investment and oophagy recycling).
    // Keeping these separate lets physical pellet markers remain stable for
    // deterministic drop placement while the aggregate food ledger balances.
    this._foodLedgerAdjustment = 0;

    this.workAllocation = { ...DEFAULT_WORK_ALLOCATION };
    // Soldiers patrol the entrance and eat from the store but never forage, so
    // in the default (combat-free) scenario they are a pure food sink. The old
    // 25% allocation starved the colony once bootstrap food ran out
    // (docs/starvation-collapse-rca-2026-06-02.md). 10% keeps a defensive caste
    // for variety/future combat without sinking the food economy.
    // Breeders (unmated gynes) are a fed, nest-resident caste whose role is
    // queen succession (v0.77.0). Default allocation stays 0 so the tuned
    // food economy is unchanged; the caste triangle raises it.
    this.casteAllocation = { workers: 90, soldiers: 10, breeders: 0 };
    // Cause-of-death breakdown so we can tell whether the colony is dying
    // from starvation (balance issue), old age (lifespan vs. birth rate),
    // hazards (terrain), or something else. Useful when tuning.
    this.deathsByCause = {
      starvation: 0,
      oldAge: 0,
      hazard: 0,
      combat: 0,
      predation: 0,
      other: 0,
    };
    // Queen succession telemetry. _queenDeathCounter holds the _updateCounter
    // value at which the queen died (null while she is alive), used to time the
    // succession delay; it is reset on a successful promotion.
    this.queenDeaths = 0;
    this.queenDeathsByCause = { starvation: 0, oldAge: 0, other: 0 };
    this.queenSuccessions = 0;
    // Worker heir id while it walks to the royal chamber (null otherwise).
    this.queenHeirId = null;
    // Subset of queenSuccessions in which a breeder took the throne.
    this.breederSuccessions = 0;
    this._queenDeathCounter = null;
    // Queen drift state (v0.89.0): walk target, or ticks left resting.
    this._queenTargetTile = null;
    this._queenTargetRecalcCounter = 0;

    this.queen = {
      alive: true,
      eggProgress: 0,
      eggsLaid: 0,
      brood: 0,  // kept for backwards compatibility with rendering/stats
      hunger: 100,
      hungerMax: 100,
      health: 100,
      healthMax: 100,
      x: this.homeX,
      y: Math.min(world.height - 1, this.homeY + 6),
      moveProgress: 0,
      broodGestationProgress: 0,
      foodCourierAntId: null,
      foodCourierAntId2: null,
      // 0–1: how strongly nurses fresh from late larvae have stimulated her.
      larvalCue: 0,
      // Ticks lived by the current queen (v0.79.0); reset when an heir takes over.
      age: 0,
    };

    this.larvae = [];  // array of { stage: 1-4, progress: 0-1 }
    this.larvaeCrowding = 0;  // 0–1; slows gestation when brood is dense and untended
    this.nestCrowding = 0;  // 0–1; throttles egg-laying when population outgrows dug nest space
    this.excavatedTiles = 0;
    this.onExcavate = null;
    this.onDepositDirt = null;
    this._updateCounter = 0;
    // Per-tile ant counts, indexed by world.index(x, y). A typed array instead
    // of a "x,y"-string Map: getCrowdingPenalty samples ~200 tiles per moving
    // ant per tick, so key allocation + hashing dominated the steering cost.
    this._antGrid = new Int16Array(world.size);
    this._digFronts = [];  // active dig front positions, set by DigSystem each tick
    this._nestFoodTiles = new Map();  // pellet count per storage tile
    // Storage slots claimed by carriers on their way (tile index -> count).
    // Derived from ants' carrying.dropPoint and rebuilt each update, so it is
    // never serialized and a reloaded game matches a live one.
    this._dropReservations = new Map();
    // Nest chore claims, rebuilt each update from carried targets and nestTask:
    // ration fetchers per larva tile, and the ant moving brood/food at a tile.
    this._feedClaims = new Map();
    this._taskClaims = new Map();
    this._nestDestinationFields = new Map();
    this._virtualFoodStored = 0;  // bootstrap food not backed by physical pellets
    this._aliveWorkerCount = 0;  // cache of alive worker count, updated each tick

    // Spawn initial ants with some soldiers for visual distinction.
    //
    // The founding cohort gets a randomized initial age spread across
    // [0, maxAge × 0.6] so they don't all hit senescence in the same
    // 800-tick window. v0.26.4 telemetry showed that without this, the
    // entire 40-ant founding cohort died of old age in lockstep around
    // tick 3000, crashing the colony just as it hit its peak. Births
    // from subsequent egg-hatching still start at age 0, so the spread
    // only protects the artificial founding cohort.
    const soldierCount = Math.round(initialAnts * 0.10);  // 10% soldiers (see casteAllocation)
    for (let i = 0; i < initialAnts; i += 1) {
      const role = i < soldierCount ? 'soldier' : 'worker';
      const ant = spawn.spawnNearNest(this, role);
      ant.age = Math.floor(rng.range(0, ant.maxAge * 0.6));
      ant.workFocus = this.workerFocusFor(ant);
      if (role === 'worker') ant.bodySize = spawn.MINIM_SIZE;
      this.ants.push(ant);
    }

    // Bootstrap colony with starter food so specialized work can begin
    // before foragers manage to find and deliver pellets.
    //
    // Sizing rationale (validated against the v0.25.0 telemetry log,
    // 40-ant default): max workerEatNutrition is 25, eat cooldown is 30
    // ticks (~1 sim sec). With 40 ants all hungry, peak consumption is
    // ~40 × 25/sec = 1000 nutrition/sec. A 500-nutrition bootstrap drains
    // in well under a sim minute — before any foraging trail has formed.
    // Bumping to max(2000, initialAnts × 25) gives the colony 30–60 sec
    // of guaranteed runway, which is enough for foragers to find the
    // pre-seeded clusters and start delivering.
    const bootstrapFood = Math.max(2000, initialAnts * 25);
    this.foodStored = bootstrapFood;
    this._virtualFoodStored = bootstrapFood;  // consumed before physical pellets so deposits accumulate visibly
    this._virtualFoodInitial = bootstrapFood; // baseline for HUD "bootstrap remaining" indicator

    this.syncQueenPositionToNest(this.homeX, this.homeY);
    this.rebuildAntGridFromAnts();
  }

  getAntBaseColor(role) {
    if (role === 'breeder') return this.breederColor || Ant.getDefaultBaseColor(role);
    if (role === 'soldier' && this.soldierColor) return this.soldierColor;
    if (role !== 'soldier' && this.workerColor) return this.workerColor;
    return Ant.getDefaultBaseColor(role);
  }

  /**
   * Advances colony-level simulation by one tick.
   *
   * Called from micro simulation engine. Updates queen survival/reproduction,
   * ticks each ant, compacts dead ants, and hatches brood into ant instances.
   */
  update(config) {
    this._updateCounter += 1;
    broodCare.setBroodClimate(this, config);
    this._larvalOnlyFeeding = config.larvalOnlyFeeding === 1 || config.larvalOnlyFeeding === true;
    if (this.corpses.length > 0) this.corpses = this.corpses.filter(corpse => corpse.expiresAt > this._updateCounter);
    // Scale food store target with colony size: ~5 nutrition per ant as a
    // rolling buffer. Foragers work until the store reaches 90% of this,
    // so a larger colony keeps more reserves without over-hoarding.
    this.foodStoreTarget = Math.max(100, this.ants.length * 5);
    foodStore.rebuildDropReservations(this);
    nestTiles.rebuildNestChoreClaims(this);
    // Lagged exit scent (default on since v0.74.0; see NestExitField.stepScent).
    this._exitScentMode = config?.exitScentField !== false;
    if (this._exitScentMode) this.#nestExitFieldInstance().stepScent(this.nestEntrances);
    // Deposit entrance pheromone every 5 ticks to prevent saturation flooding
    if (this._updateCounter % 5 === 0) this.#depositEntrancePheromone(config);
    queenLife.updateQueenSurvival(this, config);
    if (!this.queen.alive) {
      queenLife.updateQueenSuccession(this, config);
    }
    queenLife.updateQueenFoodRequest(this, config);
    if (this.queen.alive) {
      queenLife.updateQueenReproduction(this, config);
    }
    broodCare.updateBrood(this, config);

    this.#rebuildAntGrid();
    foodStore.rebuildNestFoodTiles(this);

    this.#callNestDefenders(config);

    this._antLoopOpen = true;
    this._opponentSnapFresh = false;
    try {
      for (let i = 0; i < this.ants.length; i += 1) {
        const ant = this.ants[i];
        if (ant.alive && ant.role === 'worker' && ant._defenderUntil > ant.stepCounter) {
          ant.workFocus = 'forage'; // defenders go out through the forager exit
        } else if (ant.alive && ant.role === 'worker' && !ant.carrying?.type
            && (this.world.isUndergroundTile(ant.x, ant.y) || ant.workFocus !== 'forage')) {
          ant.workFocus = broodCare.broodReversionFocus(this, ant, config) ?? this.workerFocusFor(ant);
        }
        ant.update(this.world, this, this.rng, config);
      }
    } finally {
      this._antLoopOpen = false;
    }

    feeding.runTrophallaxis(this, config);
    queenLife.relayLarvalCue(this, config);

    this.removeDeadAnts();
    broodCare.syncCarriedLarvae(this);

    if (this.queen.alive) {
      queenLife.updateQueenPosition(this, config);
    }

    // Disable instant brood spawning; let queen lay eggs naturally via eggProgress
    // if (this.queen.alive) {
    //   while (this.foodStored >= this.spawnCost && this.ants.length < config.antCap) {
    //     this.foodStored -= this.spawnCost;
    //     this.queen.brood += 1;
    //   }
    // }

  }

  /**
   * Positions of the opponent's living ants, in list order, for enemy scans
   * (v0.83.8, performance only). Only available while this colony's ant loop
   * runs: the colonies update one after the other and nothing in a colony's
   * own update moves, kills or adds opponent ants (CombatSystem runs after
   * both), so one copy per update stays exact. Returns null otherwise, and
   * callers scan the ant list directly.
   */
  opponentSnapshot() {
    const opponent = this.opponentColony;
    if (!this._antLoopOpen || !opponent) return null;
    let snap = this._opponentSnap;
    if (!snap) {
      snap = { n: 0, xs: new Float64Array(64), ys: new Float64Array(64), ants: [] };
      this._opponentSnap = snap;
    }
    if (this._opponentSnapFresh) return snap;
    const list = opponent.ants;
    if (snap.xs.length < list.length) {
      const cap = Math.max(list.length, snap.xs.length * 2);
      snap.xs = new Float64Array(cap);
      snap.ys = new Float64Array(cap);
    }
    let n = 0;
    for (let i = 0; i < list.length; i += 1) {
      const enemy = list[i];
      if (!enemy.alive) continue;
      snap.xs[n] = enemy.x;
      snap.ys[n] = enemy.y;
      snap.ants[n] = enemy;
      n += 1;
    }
    snap.ants.length = n;
    snap.n = n;
    this._opponentSnapFresh = true;
    return snap;
  }

  removeDeadAnts() {
    let write = 0;
    this._aliveWorkerCount = 0;
    for (let read = 0; read < this.ants.length; read += 1) {
      if (!this.ants[read].alive) {
        const ant = this.ants[read];
        this.corpses.push({ id: ant.id, x: ant.x, y: ant.y, expiresAt: this._updateCounter + 900 });
        continue;
      }
      this.ants[write] = this.ants[read];
      if (this.ants[write].role === 'worker') this._aliveWorkerCount += 1;
      write += 1;
    }
    this.ants.length = write;
    this.rebuildAntGridFromAnts();
  }

  setWorkAllocation(allocation = {}) {
    const forage = Number.isFinite(allocation.forage) ? allocation.forage : this.workAllocation.forage;
    const dig = Number.isFinite(allocation.dig) ? allocation.dig : this.workAllocation.dig;
    const nurse = Number.isFinite(allocation.nurse) ? allocation.nurse : this.workAllocation.nurse;
    const total = Math.max(1, forage + dig + nurse);
    this.workAllocation = {
      forage: Math.max(0, (forage * 100) / total),
      dig: Math.max(0, (dig * 100) / total),
      nurse: Math.max(0, (nurse * 100) / total),
    };
  }

  setCasteAllocation(allocation = {}) {
    const pick = (key) => Math.max(0, Number.isFinite(allocation[key]) ? allocation[key] : this.casteAllocation[key]);
    const workers = pick('workers');
    const soldiers = pick('soldiers');
    const breeders = pick('breeders');
    const total = workers + soldiers + breeders;
    this.casteAllocation = total > 0
      ? { workers: (workers / total) * 100, soldiers: (soldiers / total) * 100, breeders: (breeders / total) * 100 }
      : { workers: 100, soldiers: 0, breeders: 0 };
  }

  workerFocusFor(ant) {
    if (ant.role !== 'worker') return ant.workFocus;
    // Stable per-ant variation spreads job changes across cohorts. The
    // allocation weights set the fraction of working life in each job.
    const workLife = 0.8 + ant.surfaceSearchMissThresholdOffsetTicks / 150;
    const agePercent = ant.age / (ant.maxAge * workLife) * 100;
    if (agePercent < this.workAllocation.nurse) return 'nurse';
    if (agePercent < this.workAllocation.nurse + this.workAllocation.dig) return 'dig';
    return 'forage';
  }

  selectHatchRole(_config) {
    const roleCounts = {
      worker: 0,
      soldier: 0,
      breeder: 0,
    };

    for (let i = 0; i < this.ants.length; i += 1) {
      const ant = this.ants[i];
      if (!ant.alive) continue;
      if (ant.role === 'soldier') {
        roleCounts.soldier += 1;
      } else if (ant.role === 'worker') {
        roleCounts.worker += 1;
      } else if (ant.role === 'breeder') {
        roleCounts.breeder += 1;
      }
    }

    // Breeder is listed last so, at 0% allocation, ties never select it and
    // default hatch outcomes match the two-caste era exactly.
    return this.#chooseWeightedDeficit(
      {
        worker: this.casteAllocation.workers,
        soldier: this.casteAllocation.soldiers,
        breeder: this.casteAllocation.breeders,
      },
      roleCounts,
    );
  }

  /*
      Chooses role/focus for next spawned ant to minimize allocation deficit.

      Algorithm:
      1. Compute what each role should have at (totalCount + 1)
      2. Calculate gap = targetCount - currentCount for each role
      3. Return the role with the largest deficit

      Why this works:
      - As colony grows, roles stay roughly balanced
      - Avoids needing central planner or rebalancing logic
      - Each spawn decision is local (only compare gaps once)
      - Naturally handles dynamic ratio changes

      Example: if target is 60% forage, 30% dig, 10% nurse, and we have
      100 ants with 50 forage / 35 dig / 15 nurse, the next spawn goes
      to forage (target 61 vs current 50 = gap +11).
  */
  #chooseWeightedDeficit(targetWeights, currentCounts) {
    const keys = Object.keys(targetWeights);
    const totalCount = keys.reduce((sum, key) => sum + (currentCounts[key] || 0), 0);
    const nextTotal = totalCount + 1;

    let bestKey = keys[0];
    let bestGap = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const targetShare = Math.max(0, Number(targetWeights[key]) || 0) / 100;
      const targetCount = targetShare * nextTotal;
      const currentCount = currentCounts[key] || 0;
      const gap = targetCount - currentCount;
      if (gap > bestGap) {
        bestGap = gap;
        bestKey = key;
      }
    }

    return bestKey;
  }

  takeLarvalCue(ant, larva, config) {
    return queenLife.takeLarvalCue(this, ant, larva, config);
  }

  isQueenSenescent(config) {
    return queenLife.isQueenSenescent(this, config);
  }

  /*
    "Kick the nest" response (v0.94.0): when a fight breaks out within
    combatDefenderAlarmRadius of one of this colony's mouths, a few idle-focus
    workers resting underground near that mouth (within combatDefenderMouthRadius)
    go out as defenders for combatDefenderTicks. Each ant only senses the alarm
    near its own entrance; at most combatDefenderMax defend at once.
  */
  #callNestDefenders(config) {
    const world = this.world;
    if (!world.combatAlarms.length || config.enablePheromones === false) return;
    const maxDefenders = config.combatDefenderMax ?? 3;
    if (!(maxDefenders > 0) || !(config.combatEngageChance > 0)) return;
    const alarmRadius = config.combatDefenderAlarmRadius ?? 6;
    const mouthRadius = config.combatDefenderMouthRadius ?? 5;
    let defenders = 0;
    for (const ant of this.ants) if (ant._defenderUntil > ant.stepCounter) defenders += 1;
    if (defenders >= maxDefenders) return;
    for (const entrance of this.nestEntrances) {
      let alarmed = false;
      for (const alarm of world.combatAlarms) {
        if (Math.hypot(alarm.x - entrance.x, alarm.y - entrance.y) <= alarmRadius) { alarmed = true; break; }
      }
      if (!alarmed) continue;
      for (const ant of this.ants) {
        if (defenders >= maxDefenders) return;
        if (!ant.alive || ant.role !== 'worker' || ant.inDuel || ant.trappedBy || ant.haulingPreyId || ant.carrying?.type
            || ant.workFocus === 'forage' || ant._defenderUntil > ant.stepCounter
            || !world.isUndergroundTile(ant.x, ant.y)
            || Math.hypot(ant.x - entrance.x, ant.y - entrance.y) > mouthRadius
            || ant.health < ant.healthMax * 0.6) continue;
        if (!this.rng.chance(config.combatDefenderChance ?? 0.2)) continue;
        ant._defenderUntil = ant.stepCounter + (config.combatDefenderTicks ?? 120);
        defenders += 1;
      }
    }
  }

  findNearestWorkerTo(x, y, excludedAntIds, maxDistance) {
    return queenLife.findNearestWorkerTo(this, x, y, excludedAntIds, maxDistance);
  }

  isQueenHeirWalking(antId) {
    return queenLife.isQueenHeirWalking(this, antId);
  }

  isQueenFoodCourier(antId) {
    return queenLife.isQueenFoodCourier(this, antId);
  }

  countQueenFoodCouriers() {
    return queenLife.countQueenFoodCouriers(this);
  }

  getQueenFoodInFlightNutrition() {
    return queenLife.getQueenFoodInFlightNutrition(this);
  }

  getQueenFoodNutritionDeficit(config) {
    return queenLife.getQueenFoodNutritionDeficit(this, config);
  }

  reserveQueenFoodRation(amount, config, x, y) {
    return queenLife.reserveQueenFoodRation(this, amount, config, x, y);
  }

  feedQueen(nutrition, config) {
    return queenLife.feedQueen(this, nutrition, config);
  }

  /**
   * Records an ant death with its dominant cause.
   *
   * Cause buckets are starvation, oldAge, hazard, other. Unknown causes
   * fall through to other so totals always match the incremented deaths
   * counter.
   */
  recordDeath(cause) {
    this.deaths += 1;
    if (Object.prototype.hasOwnProperty.call(this.deathsByCause, cause)) {
      this.deathsByCause[cause] += 1;
    } else {
      this.deathsByCause.other += 1;
    }
  }

  relieveBroodCrowding() {
    return broodCare.relieveBroodCrowding(this);
  }

  /**
   * Returns the position of the nearest dig front an ant can work, if any.
   * Used by dig-focus workers to navigate toward excavation sites.
   *
   * When `antId` is given, fronts DigSystem is not staffing this tick, and
   * fronts already dug by another ant, are skipped: only one ant digs a front,
   * so queueing behind a busy digger is idle time. Fronts published without
   * staffing info (e.g. right after load) count as open.
   */
  getActiveDigFrontPosition(antX, antY, radius = Infinity, antId = null) {
    if (!this._digFronts || this._digFronts.length === 0) return null;
    let nearest = null;
    let bestDist = radius;
    for (let i = 0; i < this._digFronts.length; i += 1) {
      const front = this._digFronts[i];
      if (antId !== null) {
        if (front.staffed === false) continue;
        if (front.diggerId != null && front.diggerId !== antId) continue;
      }
      const d = Math.hypot(front.x - antX, front.y - antY);
      if (d <= bestDist && (!nearest || d < bestDist)) {
        bestDist = d;
        nearest = front;
      }
    }
    return nearest;
  }

  /**
   * The front at (x, y) if it is still listed and open to this ant (same
   * filter as getActiveDigFrontPosition), else null. Lets a digger keep the
   * front it chose instead of re-picking the straight-line nearest each tick.
   */
  getOpenDigFrontAt(x, y, antId) {
    if (!this._digFronts) return null;
    for (let i = 0; i < this._digFronts.length; i += 1) {
      const front = this._digFronts[i];
      if (front.x !== x || front.y !== y) continue;
      if (front.staffed === false) return null;
      if (front.diggerId != null && front.diggerId !== antId) return null;
      return front;
    }
    return null;
  }

  /**
   * Called by DigSystem each tick to expose active front positions to colony.
   */
  setDigFronts(fronts) {
    this._digFronts = fronts;
  }

  /**
   * The colony's surface refuse pile (midden): where workers carry the dead,
   * as real ants do (necrophoresis). One open ground tile 10–16 tiles from
   * the main entrance, up and away from the map centre. The choice is kept
   * until the tile stops being open ground (a wall painted over it), so the
   * pile does not wander as the nest is dug. Null when no surface spot fits.
   */
  getMiddenTile() {
    const kept = this._midden;
    if (kept && this.#isOpenGround(kept.x, kept.y)) return kept;
    const key = this.world.terrainVersion;
    if (!kept && this._middenMissKey === key) return null;
    this._midden = this.#findMiddenTile();
    this._middenMissKey = this._midden ? null : key;
    return this._midden;
  }

  #isOpenGround(x, y) {
    const world = this.world;
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (!world.inBounds(x + dx, y + dy)) return false;
        if (world.terrain[world.index(x + dx, y + dy)] !== TERRAIN.GROUND) return false;
      }
    }
    return true;
  }

  #findMiddenTile() {
    const world = this.world;
    const mouth = this.nestEntrances[0] ?? { x: this.homeX, y: this.homeY };
    const outward = mouth.x < world.width / 2 ? -1 : 1;
    // Degrees from straight up, positive = away from the map centre.
    const angles = [50, 35, 65, 20, 80, 5, -20, -35, -50];
    const distances = [13, 11, 15, 10, 16];
    for (const angle of angles) {
      const rad = (angle * Math.PI) / 180;
      for (const d of distances) {
        const x = Math.round(mouth.x + outward * Math.sin(rad) * d);
        const y = Math.round(mouth.y - Math.cos(rad) * d);
        if (y >= world.nestY - 2) continue;
        if (this.#isOpenGround(x, y)) return { x, y };
      }
    }
    return null;
  }

  isChamberTile(x, y) {
    return Number.isInteger(x) && Number.isInteger(y) && this.world.inBounds(x, y)
      && this.world.terrain[this.world.index(x, y)] === TERRAIN.CHAMBER;
  }

  findChamberTile(targetX, targetY, eligible = () => true, entrance = null, from = null) {
    const world = this.world;
    const exits = this.nestEntrances.length > 0 ? this.nestEntrances : [{ x: this.homeX, y: this.homeY }];
    if (!this._chamberField) this._chamberField = new NestExitField(world);
    const field = this._chamberField;
    const cacheKey = `${world.terrainVersion}:${exits.map(exit => world.index(exit.x, exit.y)).join(",")}`;
    if (this._chamberCacheKey !== cacheKey) {
      field.ensureCurrent(exits);
      this._chamberCacheKey = cacheKey;
      this._chamberTiles = [];
      for (let i = (world.nestY + 1) * world.width; i < world.size; i += 1) {
        if (world.terrain[i] === TERRAIN.CHAMBER && field.distance[i] >= 0) {
          this._chamberTiles.push({ x: i % world.width, y: Math.floor(i / world.width) });
        }
      }
    }
    const minMouthDistance = entrance ? Math.max(4, (entrance.radius ?? 2) + 3) : 0;
    const reachable = from && this.world.isUndergroundTile(from.x, from.y)
      ? this.getNestDestinationField(from.x, from.y) : null;
    let best = null;
    let bestDistance = Infinity;
    for (const point of this._chamberTiles) {
      const distance = (point.x - targetX) ** 2 + (point.y - targetY) ** 2;
      if (distance >= bestDistance || !eligible(point.x, point.y)) continue;
      if (entrance && Math.hypot(point.x - entrance.x, point.y - entrance.y) < minMouthDistance) continue;
      if (reachable && reachable.distanceAt(point.x, point.y) < 0) continue;
      best = point;
      bestDistance = distance;
    }
    return best ? { ...best } : null;
  }

  /**
   * Walking-distance field to one nest tile, cached per target. The cache is
   * least-recently-used (a hit moves the target to the back of the Map), and
   * an evicted field's arrays are reused for the new target. Stale fields
   * catch up on dug tiles incrementally (NestExitField.ensureCurrent).
   */
  getNestDestinationField(x, y) {
    const fields = this._nestDestinationFields;
    const key = this.world.index(x, y);
    let field = fields.get(key);
    if (field && field.world !== this.world) {
      fields.clear();
      field = undefined;
    }
    if (field) {
      fields.delete(key);
    } else if (fields.size >= NEST_DESTINATION_FIELD_CACHE_SIZE) {
      const oldest = fields.keys().next().value;
      field = fields.get(oldest);
      fields.delete(oldest);
      if (field.world === this.world) field.invalidate();
      else field = undefined;
    }
    field ??= new NestExitField(this.world);
    fields.set(key, field);
    field.ensureCurrent([{ x, y }]);
    return field;
  }

  findHungryLarva(x, y, radius, ant) {
    return broodCare.findHungryLarva(this, x, y, radius, ant);
  }

  findHungryLarvaAt(x, y) {
    return broodCare.findHungryLarvaAt(this, x, y);
  }

  getNestRationPoint() {
    return foodStore.getNestRationPoint(this);
  }

  canReachQueen(x, y) {
    return queenLife.canReachQueen(this, x, y);
  }

  getAccessibleStoredFood(x, y) {
    return foodStore.getAccessibleStoredFood(this, x, y);
  }

  findRationSource(x, y) {
    return foodStore.findRationSource(this, x, y);
  }

  consumeRationAt(amount, x, y) {
    return foodStore.consumeRationAt(this, amount, x, y);
  }

  consumeFromStore(amount, x, y) {
    return foodStore.consumeFromStore(this, amount, x, y);
  }

  getNestPelletNutritionTotal() {
    return foodStore.getNestPelletNutritionTotal(this);
  }

  getTotalStoredFood() {
    return foodStore.getTotalStoredFood(this);
  }

  depositPellet(nutrition, x, y, entrance) {
    return foodStore.depositPellet(this, nutrition, x, y, entrance);
  }

  getNestFoodDropPoint(entrance) {
    return foodStore.getNestFoodDropPoint(this, entrance);
  }

  isFoodStorageAvailable(x, y) {
    return foodStore.isFoodStorageAvailable(this, x, y);
  }

  isDropTargetValid(ant, point) {
    return foodStore.isDropTargetValid(this, ant, point);
  }

  claimNestFoodDropPoint(ant, entrance) {
    return foodStore.claimNestFoodDropPoint(this, ant, entrance);
  }

  findNestFoodDropPoint(entrance, preferredX, preferredY, from) {
    return foodStore.findNestFoodDropPoint(this, entrance, preferredX, preferredY, from);
  }

  depositFoodFromAnt(ant, entrance, dropPoint) {
    return foodStore.depositFoodFromAnt(this, ant, entrance, dropPoint);
  }

  isChoreTileClaimed(x, y, ant) {
    return nestTiles.isChoreTileClaimed(this, x, y, ant);
  }

  setNestTask(ant, kind, x, y, ttl) {
    return nestTiles.setNestTask(this, ant, kind, x, y, ttl);
  }

  hasNestTask(ant, kind) {
    return nestTiles.hasNestTask(this, ant, kind);
  }

  nestTaskAge(ant) {
    return nestTiles.nestTaskAge(this, ant);
  }

  broodTempAt(y) {
    return broodCare.broodTempAt(this, y);
  }

  broodTempGap(y, stage) {
    return broodCare.broodTempGap(this, y, stage);
  }

  isBroodTooHotOrCold(larva) {
    return broodCare.isBroodTooHotOrCold(this, larva);
  }

  broodMoveGapLimit(larva) {
    return broodCare.broodMoveGapLimit(this, larva);
  }

  broodMoveFallbackGapLimit(larva) {
    return broodCare.broodMoveFallbackGapLimit(this, larva);
  }

  findBroodTile(nearX, nearY, ant, relaxed, maxTempGap, stage) {
    return broodCare.findBroodTile(this, nearX, nearY, ant, relaxed, maxTempGap, stage);
  }

  isBroodTileFree(x, y, ant, relaxed) {
    return broodCare.isBroodTileFree(this, x, y, ant, relaxed);
  }

  findMisplacedLarva(x, y, radius, ant) {
    return broodCare.findMisplacedLarva(this, x, y, radius, ant);
  }

  findLarvaToMoveAt(x, y) {
    return broodCare.findLarvaToMoveAt(this, x, y);
  }

  findCarriedLarva(ant) {
    return broodCare.findCarriedLarva(this, ant);
  }

  pickUpLarva(ant, larva, destination, maxTempGap) {
    return broodCare.pickUpLarva(this, ant, larva, destination, maxTempGap);
  }

  putDownLarva(ant, larva) {
    return broodCare.putDownLarva(this, ant, larva);
  }

  findCrowdedFoodTile(x, y, radius, minDensity, ant) {
    return foodStore.findCrowdedFoodTile(this, x, y, radius, minDensity, ant);
  }

  findFoodSpreadTile(x, y, sourceDensity, ant) {
    return foodStore.findFoodSpreadTile(this, x, y, sourceDensity, ant);
  }

  storageStackAt(x, y) {
    return foodStore.storageStackAt(this, x, y);
  }

  foodDensityAt(x, y) {
    return foodStore.foodDensityAt(this, x, y);
  }

  takeStoredPellet(ant, x, y, destination) {
    return foodStore.takeStoredPellet(this, ant, x, y, destination);
  }

  placeStoredPellet(ant, x, y) {
    return foodStore.placeStoredPellet(this, ant, x, y);
  }

  findStoredPelletFallback(x, y, ant) {
    return foodStore.findStoredPelletFallback(this, x, y, ant);
  }

  discardNestFoodPellets() {
    return foodStore.discardNestFoodPellets(this);
  }

  relocateEntombedAnts() {
    return spawn.relocateEntombedAnts(this);
  }

  storeFood(amount) {
    return foodStore.storeFood(this, amount);
  }

  setSurfaceFoodPellets(pellets) {
    this.surfaceFoodPellets = pellets;
    // Called once per tick: rebuild the pellet index on next use, in case the
    // list was edited in place since the last tick.
    surfacePelletIndexFor(pellets).markDirty();
  }

  setNestEntrances(nestEntrances) {
    this.nestEntrances = nestEntrances;
  }

  /**
   * Tunnel walking-distance field to this colony's nearest entrance mouth.
   * Instant mode rebuilds lazily when terrain or entrances change; scent mode
   * steps once per tick and is saved with the colony.
   */
  getNestExitField() {
    const field = this.#nestExitFieldInstance();
    if (this._exitScentMode) {
      if (!field.scentSeeded) field.stepScent(this.nestEntrances);
      return field;
    }
    field.ensureCurrent(this.nestEntrances);
    return field;
  }

  #nestExitFieldInstance() {
    if (!this._nestExitField || this._nestExitField.world !== this.world) {
      this._nestExitField = new NestExitField(this.world);
    }
    return this._nestExitField;
  }

  #depositEntrancePheromone(config) {
    for (const entrance of this.nestEntrances) {
      const radius = (entrance.radius ?? 1) + 3;
      this.world.paintCircle(entrance.x, entrance.y, radius, (idx) => {
        this.world.depositToHome(idx, config.depositHome * 0.8, config.pheromoneMaxClamp, this.id);
      });
    }
  }

  syncQueenPositionToNest(nestX, nestY) {
    return queenLife.syncQueenPositionToNest(this, nestX, nestY);
  }

  nearestEntrance(x, y) {
    if (this.nestEntrances.length === 0) return null;
    let nearest = this.nestEntrances[0];
    let best = Math.hypot(nearest.x - x, nearest.y - y);
    for (let i = 1; i < this.nestEntrances.length; i += 1) {
      const entry = this.nestEntrances[i];
      const d = Math.hypot(entry.x - x, entry.y - y);
      if (d < best) {
        best = d;
        nearest = entry;
      }
    }
    return nearest;
  }

  // Surface pellet queries go through a spatial index shared with the rival
  // colony (same pellet array); results match a linear scan of the list.
  #surfacePelletIndex() {
    const index = surfacePelletIndexFor(this.surfaceFoodPellets);
    index.ensureCurrent(this.world.width, this.world.height);
    return index;
  }

  findVisiblePellet(x, y, radius = 6) {
    return this.#surfacePelletIndex().findVisible(this.world, x, y, radius);
  }

  countVisiblePellets(x, y, radius = 6) {
    const r2 = radius * radius;
    let count = 0;
    for (let i = 0; i < this.surfaceFoodPellets.length; i += 1) {
      const pellet = this.surfaceFoodPellets[i];
      if (pellet.takenByAntId != null) continue;
      const dx = pellet.x - x;
      const dy = pellet.y - y;
      if (dx * dx + dy * dy <= r2 && this.world.hasClearFoodSight(x, y, pellet.x, pellet.y)) count += 1;
    }
    return count;
  }

  findAvailablePelletAt(x, y) {
    return this.#surfacePelletIndex().findAvailableAt(x, y);
  }

  countAntsAt(x, y) {
    // Callers probe neighborhoods that can extend past the world edge
    // (e.g. getCrowdingPenalty's 5×5 sweep) — treat out-of-bounds as empty,
    // matching the old Map's miss behavior.
    if (!this.world.inBounds(x, y)) return 0;
    return this._antGrid[this.world.index(x, y)];
  }

  // Live-updates the ant grid when an ant moves within a tick. Without this,
  // the grid reflects only tick-start positions, so many ants see zero crowd
  // at their exit target and all stack onto the same tile before the next rebuild.
  moveAntInGrid(fromX, fromY, toX, toY) {
    const fromIdx = this.world.index(fromX, fromY);
    if (this._antGrid[fromIdx] > 0) this._antGrid[fromIdx] -= 1;
    this._antGrid[this.world.index(toX, toY)] += 1;
  }

  #rebuildAntGrid() {
    this.rebuildAntGridFromAnts();
  }

  // Public so tests can rebuild the grid after manually repositioning ants
  // without depending on the grid's storage representation.
  rebuildAntGridFromAnts() {
    this._antGrid.fill(0);
    for (let i = 0; i < this.ants.length; i += 1) {
      const ant = this.ants[i];
      if (!ant.alive) continue;
      if (!this.world.inBounds(ant.x, ant.y)) continue;
      this._antGrid[this.world.index(ant.x, ant.y)] += 1;
    }
  }

  removePelletById(pelletId) {
    const pellets = this.surfaceFoodPellets;
    const index = pellets.findIndex((pellet) => pellet.id === pelletId);
    if (index < 0) return;
    const [removed] = pellets.splice(index, 1);
    surfacePelletIndexFor(pellets).remove(removed);
  }

  recordExcavation(volume, worldX, depthY) {
    this.excavatedTiles += volume;
    if (this.onExcavate) this.onExcavate(volume, worldX, depthY);
  }

  recordDirtDeposit(volume, worldX, depthY) {
    if (this.onDepositDirt) this.onDepositDirt(volume, worldX, depthY);
  }

  serialize() {
    return serializeColony(this);
  }

  static fromSerialized(world, rng, data) {
    const colony = new Colony(world, rng, 0, {
      id: data.id,
      homeX: data.homeX,
      homeY: data.homeY,
      workerColor: data.workerColor,
      soldierColor: data.soldierColor,
    });
    restoreColony(colony, world, rng, data);
    // Lagged exit scent carries history, so restore it rather than re-seeding
    // the steady state; older saves (or malformed data) re-seed on first step.
    if (data.exitScent !== undefined && colony.#nestExitFieldInstance().loadScent(data.exitScent)) {
      colony._exitScentMode = true;
    }
    colony.rebuildAntGridFromAnts();
    return colony;
  }
}
