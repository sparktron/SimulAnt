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
*/

import { Ant, RETIRED_SOLDIER_COLORS } from './ant.js';
import { TERRAIN } from './world.js';
import { NestExitField } from './behavior/NestExitField.js';
import { surfacePelletIndexFor } from './SurfacePelletIndex.js';
import { AntTileBuckets } from './AntTileBuckets.js';
import { broodNestTemperature, broodDevelopmentFactor, broodStageOptimum } from './WorldClock.js';

const BASE_TICK_SECONDS = 1 / 30;

const HUNGRY_LARVA_PICKS = 8;

function isAlive(ant) {
  return ant.alive;
}
const DEBUG_NEST_FOOD_LOGS = false;

// Shared accumulate/decay shape for the [0,1] crowding accumulators
// (larvaeCrowding, nestCrowding): press toward 1 while over capacity, relax
// toward 0 otherwise. Pressure builds 2× faster than it releases so a colony
// oscillating around its capacity still feels sustained crowding.
const CROWDING_RISE_PER_TICK = 0.002;
const CROWDING_FALL_PER_TICK = 0.001;
// Queens start senescing at the same fraction of life as workers (vitals.js).
const QUEEN_SENESCENCE_START_FRACTION = 0.8;
// Nest chores (v0.83.0). A nest task claim lapses this many ticks after its ant
// last refreshed it.
const NEST_TASK_TTL = 40;
// A larva with this many larvae on its 8 neighbours is part of a pile.
const BROOD_CLUSTER_LIMIT = 3;
// Larval cue (P1, docs/larval-feedback-design.md): the last feeding stage before
// pupation gives it off, a nurse holds it this many ticks after feeding such a
// larva, and passes it on within this distance of the queen (as feedQueen).
const LARVAL_CUE_STAGE = 3;
const LARVAL_CUE_CARRY_TICKS = 200;
const LARVAL_CUE_CONTACT_DISTANCE = 1.5;
// Brood and spread food stay this many tunnel steps clear of an entrance mouth.
const BROOD_MIN_MOUTH_DISTANCE = 5;
const FOOD_MIN_MOUTH_DISTANCE = 4;

function stepCrowding(value, overCapacity) {
  return overCapacity
    ? Math.min(1, value + CROWDING_RISE_PER_TICK)
    : Math.max(0, value - CROWDING_FALL_PER_TICK);
}

export const DEFAULT_WORK_ALLOCATION = Object.freeze({ forage: 55, dig: 20, nurse: 25 });

// Distinct nest targets (larva tiles, chore spots, storage tiles) whose
// walking-distance fields stay cached. Each field is one world-sized
// Int32Array (256 KB on 256×256).
export const NEST_DESTINATION_FIELD_CACHE_SIZE = 64;

// Minim workers (v0.119.0, docs/minim-workers-design.md): a colony's first
// workers are small, and later ones hatch larger until they are full size.
const MINIM_SIZE = 0.75;
const MINIM_BIRTHS = 40;       // births up to here are minims
const MINIM_RAMP_BIRTHS = 40;  // and size grows evenly to 1 over this many more

/** Drawn body size of the colony's nth-born ant. Looks only. */
export function hatchBodySize(role, birthNumber) {
  if (role !== 'worker') return 1;
  const grown = Math.max(0, Math.min(1, (birthNumber - MINIM_BIRTHS) / MINIM_RAMP_BIRTHS));
  return MINIM_SIZE + (1 - MINIM_SIZE) * grown;
}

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
    // Updated each tick via #updateFoodStoreTarget().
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
      const ant = this.#spawnNearNest(role);
      ant.age = Math.floor(rng.range(0, ant.maxAge * 0.6));
      ant.workFocus = this.workerFocusFor(ant);
      if (role === 'worker') ant.bodySize = MINIM_SIZE;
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

  #spawnNearNest(role) {
    const { x: spawnX, y: spawnY } = this.#findSpawnPoint();
    const ant = new Ant(spawnX, spawnY, this.rng, role);

    if (role === 'worker') {
      ant.workFocus = this.workerFocusFor(ant);
    }
    ant.colonyId = this.id;
    ant.originalBaseColor = this.getAntBaseColor(role);
    ant.baseColor = ant.originalBaseColor;

    return ant;
  }

  // A passable tile in the starter nest below home, clamped to the world.
  #findSpawnPoint() {
    // Spawn in the tunnel/chamber, not in surrounding soil
    let spawnX = this.homeX;
    let spawnY = this.homeY + (this.rng.int(6) + 2);  // 2-8 tiles below nest center

    // Try to find a passable location near the nest with wider search
    let found = false;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const tryX = this.homeX + this.rng.int(5) - 2;  // -2 to +2
      const tryY = this.homeY + this.rng.int(6) + 2;  // +2 to +7
      if (this.world.isPassable(tryX, tryY)) {
        spawnX = tryX;
        spawnY = tryY;
        found = true;
        break;
      }
    }

    // Fallback: scan immediate area around nest center
    if (!found) {
      for (let dy = 2; dy <= 8; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          if (this.world.isPassable(this.homeX + dx, this.homeY + dy)) {
            spawnX = this.homeX + dx;
            spawnY = this.homeY + dy;
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }

    return {
      x: Math.max(0, Math.min(this.world.width - 1, spawnX)),
      y: Math.max(0, Math.min(this.world.height - 1, spawnY)),
    };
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
    this.#setBroodClimate(config);
    this._larvalOnlyFeeding = config.larvalOnlyFeeding === 1 || config.larvalOnlyFeeding === true;
    if (this.corpses.length > 0) this.corpses = this.corpses.filter(corpse => corpse.expiresAt > this._updateCounter);
    // Scale food store target with colony size: ~5 nutrition per ant as a
    // rolling buffer. Foragers work until the store reaches 90% of this,
    // so a larger colony keeps more reserves without over-hoarding.
    this.foodStoreTarget = Math.max(100, this.ants.length * 5);
    this.#rebuildDropReservations();
    this.#rebuildNestChoreClaims();
    // Lagged exit scent (default on since v0.74.0; see NestExitField.stepScent).
    this._exitScentMode = config?.exitScentField !== false;
    if (this._exitScentMode) this.#nestExitFieldInstance().stepScent(this.nestEntrances);
    // Deposit entrance pheromone every 5 ticks to prevent saturation flooding
    if (this._updateCounter % 5 === 0) this.#depositEntrancePheromone(config);
    this.#updateQueenSurvival(config);
    if (!this.queen.alive) {
      this.#updateQueenSuccession(config);
    }
    this.#updateQueenFoodRequest(config);
    if (this.queen.alive) {
      this.#updateQueenReproduction(config);
    }
    this.#updateBrood(config);

    this.#rebuildAntGrid();
    this.#rebuildNestFoodTiles();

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
          ant.workFocus = this.#broodReversionFocus(ant, config) ?? this.workerFocusFor(ant);
        }
        ant.update(this.world, this, this.rng, config);
      }
    } finally {
      this._antLoopOpen = false;
    }

    this.#runTrophallaxis(config);
    this.#relayLarvalCue(config);

    this.removeDeadAnts();
    this.#syncCarriedLarvae();

    if (this.queen.alive) {
      this.#updateQueenPosition(config);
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

  /**
   * Behavioral reversion (real ants: older foragers revert to brood care when
   * the nurse cohort is lost). Nursing is otherwise purely age-based, so a
   * famine that killed all brood left no young workers, no nurses, and every
   * new egg culled by oophagy: the colony aged out with a full store.
   *
   * Local trigger: a worker underground senses a larva within its brood
   * sensing radius that has gone nurseReversionUnderfedTicks underfed, and the
   * store has food. It keeps nursing only while some larva within that radius
   * is still underfed, then returns to its age-based job. (Releasing only when
   * no brood at all was in range kept reverted workers nursing for good in a
   * healthy nest, pulling 20-30 ants off foraging until the store drained.)
   * Returns 'nurse' while reverted, or null to use the age-based focus.
   */
  #broodReversionFocus(ant, config) {
    const triggerTicks = config.nurseReversionUnderfedTicks ?? 40;
    if (!(triggerTicks > 0) || this.getAccessibleStoredFood(ant.x, ant.y) <= 0 || this.larvae.length === 0
        || !this.world.isUndergroundTile(ant.x, ant.y)) {
      ant._broodReversion = false;
      return null;
    }
    if (this.workerFocusFor(ant) === 'nurse') {
      ant._broodReversion = false;
      return null;
    }
    const radius = config.nurseBroodSensingRadius ?? 20;
    if (ant._broodReversion) {
      ant._broodReversion = this.#broodWithin(ant.x, ant.y, radius, 1);
    } else if (this.larvae.some((larva) => (larva.malnourishmentTicks ?? 0) >= triggerTicks)) {
      ant._broodReversion = this.#broodWithin(ant.x, ant.y, radius, triggerTicks);
    }
    return ant._broodReversion ? 'nurse' : null;
  }

  // Any developing larva within walking distance `radius`, optionally only
  // ones underfed for at least `minUnderfedTicks`.
  #broodWithin(x, y, radius, minUnderfedTicks) {
    for (const larva of this.larvae) {
      if (!this.#broodFeeds(larva) || (larva.malnourishmentTicks ?? 0) < minUnderfedTicks) continue;
      if (larva.carriedBy != null || !this.isChamberTile(larva.x, larva.y)) continue;
      // Walking distance is never shorter than the straight line: skip far
      // larvae before building (and evicting) a destination field.
      if (Math.hypot(larva.x - x, larva.y - y) > radius) continue;
      const distance = this.getNestDestinationField(larva.x, larva.y).distanceAt(x, y);
      if (distance >= 0 && distance <= radius) return true;
    }
    return false;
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

  /*
      Trophallaxis: well-fed ant feeds an adjacent hungry ant.

      Each tick, every sufficiently-hungry ant looks at the 8 neighboring tiles
      for a donor whose hunger sits above trophallaxisDonorMinHungerFraction.
      A small amount of hunger transfers from donor to recipient (capped per
      tick). Recipients drive the search so the ant array iteration order is
      the only ordering decision and the result is deterministic.

      The goal is a survival-pressure release, not a primary feeding channel:
      transfer rates are small relative to nest-store eating. Real colonies
      use trophallaxis heavily; here it keeps soldiers, brood-area nurses, and
      stuck foragers alive across short food-access gaps.
  */
  #runTrophallaxis(config) {
    const transferRate = config.trophallaxisRate ?? 0;
    if (transferRate <= 0) return;
    const dt = config.tickSeconds || BASE_TICK_SECONDS;
    const maxTransferThisTick = transferRate * dt;
    const used = config.exclusiveFoodContacts ? new Set() : null;
    const donorMinFraction = Math.max(0, Math.min(1, config.trophallaxisDonorMinHungerFraction ?? 0.6));
    const recipientMaxFraction = Math.max(0, Math.min(1, config.trophallaxisRecipientMaxHungerFraction ?? 0.4));
    const holdMin = Math.max(0, Math.floor(config.trophallaxisHoldMinTicks ?? 3));
    const holdMax = Math.max(holdMin, Math.floor(config.trophallaxisHoldMaxTicks ?? 5));

    // Tile buckets are built on the first recipient: positions and `alive`
    // do not change in this loop, so a late build holds what an early one
    // would (v0.83.9). Ants off integer tiles fall back to the keyed scan.
    const buckets = this._trophallaxisBuckets ??= new AntTileBuckets();
    let built = false;
    for (let i = 0; i < this.ants.length; i += 1) {
      const recipient = this.ants[i];
      if (!recipient.alive || (used && !this.#foodContactAvailable(recipient, used))) continue;
      const recipientThreshold = recipient.hungerMax * recipientMaxFraction;
      if (recipient.hunger >= recipientThreshold) continue;
      if (!built) {
        if (!buckets.build(this.ants, this.world.width, this.world.height, isAlive)) {
          this.#runTrophallaxisByKey(i, maxTransferThisTick, donorMinFraction, recipientMaxFraction, holdMin, holdMax, used);
          return;
        }
        built = true;
      }

      const members = buckets.ants;
      const next = buckets.next;
      let bestDonor = null;
      let bestSpare = 0;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let j = buckets.first(recipient.x + dx, recipient.y + dy); j >= 0; j = next[j]) {
            const candidate = members[j];
            if (candidate === recipient || !candidate.alive || (used && !this.#foodContactAvailable(candidate, used))) continue;
            const donorThreshold = candidate.hungerMax * donorMinFraction;
            if (candidate.hunger <= donorThreshold) continue;
            const spare = candidate.hunger - donorThreshold;
            if (spare > bestSpare) {
              bestSpare = spare;
              bestDonor = candidate;
            }
          }
        }
      }

      if (!bestDonor) continue;
      const capacity = recipient.hungerMax - recipient.hunger;
      const transfer = Math.min(maxTransferThisTick, bestSpare, capacity);
      if (transfer <= 0) continue;
      bestDonor.hunger -= transfer;
      recipient.hunger += transfer;
      if (used) { used.add(bestDonor); used.add(recipient); }
      this.#beginFeedHold(bestDonor, recipient, holdMin, holdMax);
    }
  }

  #foodContactAvailable(ant, used) {
    return !used.has(ant) && !ant.inDuel && !ant.trappedBy && !ant.haulingPreyId
      && !(ant._feedHoldLeft > 0) && !(ant._feedCooldown > 0);
  }

  // v0.97.0: underground feeders stop face to face for a few ticks (the
  // transfer itself is unchanged). A cooldown after each hold keeps tunnels
  // from jamming: no ant can be held twice within TROPHALLAXIS_COOLDOWN_TICKS.
  #beginFeedHold(donor, recipient, holdMin, holdMax) {
    if (holdMax <= 0 || donor._feedHoldLeft > 0 || recipient._feedHoldLeft > 0
        || donor._feedCooldown > 0 || recipient._feedCooldown > 0) return;
    if (!this.world.isUndergroundTile(recipient.x, recipient.y) || !this.world.isUndergroundTile(donor.x, donor.y)) return;
    for (const ant of [donor, recipient]) if (ant.inDuel || ant.trappedBy || ant.haulingPreyId) return;
    const ticks = holdMin + this.rng.int(holdMax - holdMin + 1);
    if (ticks <= 0) return;
    for (const [ant, other] of [[donor, recipient], [recipient, donor]]) {
      ant._feedHoldLeft = ticks;
      ant._feedPartnerX = other.x;
      ant._feedPartnerY = other.y;
      if (other.x !== ant.x || other.y !== ant.y) ant.theta = Math.atan2(other.y - ant.y, other.x - ant.x);
    }
  }

  // The pre-v0.83.9 keyed scan, from recipient index `start` on.
  #runTrophallaxisByKey(start, maxTransferThisTick, donorMinFraction, recipientMaxFraction, holdMin = 0, holdMax = 0, used = null) {
    const locMap = new Map();
    for (let i = 0; i < this.ants.length; i += 1) {
      const ant = this.ants[i];
      if (!ant.alive) continue;
      const key = `${ant.x},${ant.y}`;
      let bucket = locMap.get(key);
      if (!bucket) {
        bucket = [];
        locMap.set(key, bucket);
      }
      bucket.push(ant);
    }

    for (let i = start; i < this.ants.length; i += 1) {
      const recipient = this.ants[i];
      if (!recipient.alive || (used && !this.#foodContactAvailable(recipient, used))) continue;
      const recipientThreshold = recipient.hungerMax * recipientMaxFraction;
      if (recipient.hunger >= recipientThreshold) continue;

      let bestDonor = null;
      let bestSpare = 0;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const bucket = locMap.get(`${recipient.x + dx},${recipient.y + dy}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b += 1) {
            const candidate = bucket[b];
            if (candidate === recipient || !candidate.alive || (used && !this.#foodContactAvailable(candidate, used))) continue;
            const donorThreshold = candidate.hungerMax * donorMinFraction;
            if (candidate.hunger <= donorThreshold) continue;
            const spare = candidate.hunger - donorThreshold;
            if (spare > bestSpare) {
              bestSpare = spare;
              bestDonor = candidate;
            }
          }
        }
      }

      if (!bestDonor) continue;
      const capacity = recipient.hungerMax - recipient.hunger;
      const transfer = Math.min(maxTransferThisTick, bestSpare, capacity);
      if (transfer <= 0) continue;
      bestDonor.hunger -= transfer;
      recipient.hunger += transfer;
      if (used) { used.add(bestDonor); used.add(recipient); }
      this.#beginFeedHold(bestDonor, recipient, holdMin, holdMax);
    }
  }

  #updateQueenReproduction(config) {
    // Egg laying follows the queen's own condition (health, how well-fed she
    // is) and how well her attendants can provision her from the nest stores
    // (#queenProvisioningFactor). Her own hunger drains far too slowly to
    // register a famine, so before v0.70.0 she kept laying at full rate until
    // the store was exactly empty.
    //
    // A colony-wide stock-ratio taper (foodStored/foodStoreTarget) was tried
    // here through v0.52.x (including a "growth brake" income-trend variant)
    // and A/B'd out: a 20-seed confirmation found no effect on population or
    // extinction (see docs/starvation-collapse-rca-2026-06-02.md).
    const healthFraction = this.queen.healthMax > 0
      ? Math.max(0, Math.min(1, this.queen.health / this.queen.healthMax))
      : 0;

    // Nest-space crowding: real ant/termite colonies are capacity-bound by
    // physically dug nest volume — growth beyond what's been excavated is a
    // literal physical constraint (nowhere to put new brood/workers), not an
    // accounting abstraction. Shares stepCrowding with larvaeCrowding below,
    // but measures population against excavatedTiles instead of brood density
    // against nurse attention. This is the peak-flattening
    // lever: unlike health-only laying (which reacts to the queen's own fed
    // condition), this caps growth directly at whatever size the colony has
    // actually dug room for.
    const nestCapacity = (config.nestSpaceBaseCapacity ?? 300)
      + this.excavatedTiles / Math.max(1, config.nestSpaceTilesPerAnt ?? 40);
    this.nestCrowding = stepCrowding(this.nestCrowding, this.ants.length > nestCapacity);
    const nestCrowdingBrake = Math.max(0.05, 1 - this.nestCrowding);

    const minLayHealthFraction = config.queenLayingMinHealth ?? 0.2;
    const canLay = healthFraction >= minLayHealthFraction
      && this.getAccessibleStoredFood() >= config.queenEggFoodCost;

    if (canLay) {
      const fedFraction = this.queen.hunger / this.queen.hungerMax;
      this.queen.eggProgress += healthFraction * Math.min(1, fedFraction / 0.65)
        * nestCrowdingBrake * this.#queenProvisioningFactor(config) * this.#larvalLayingFactor(config);
      if (this.queen.eggProgress >= config.queenEggTicks) {
        this.queen.eggProgress = 0;
        // Keep physical pellet markers stable: they drive _nestFoodTiles and
        // therefore deterministic drop placement. The signed adjustment records
        // this non-pellet egg investment so the full food ledger still balances.
        this.foodStored -= config.queenEggFoodCost;
        this._foodLedgerAdjustment -= config.queenEggFoodCost;
        this.queen.eggsLaid += 1;
        this.queen.brood += 1;
        const eggHealthCost = config.queenEggHealthCost ?? 0;
        this.queen.health = Math.max(0, this.queen.health - eggHealthCost);
        // Add new larva at stage 1
        // Laid where the queen sits; nurses carry it to a free brood tile.
        const egg = { stage: 1, progress: 0, eggNutrition: config.queenEggFoodCost };
        if (this.isChamberTile(this.queen.x, this.queen.y)) {
          egg.x = this.queen.x;
          egg.y = this.queen.y;
        }
        this.larvae.push(egg);
      }
    }
  }

  /**
   * Attendant provisioning of the queen, 0–1. Her attendants work beside the
   * nest stores and feed her the protein-rich secretions that drive egg
   * production, so their provisioning tracks what they can reach: full while
   * the store is at least `queenLayingStoreRatio` × foodStoreTarget, falling
   * linearly to 0 at an empty store. Without it the queen laid at her full rate
   * until the store hit exactly zero, then stopped dead (review item 10).
   * `queenLayingStoreRatio` 0 disables the factor.
   *
   * Note: a colony-wide stock taper was retired in v0.53.0 after a 20-seed A/B
   * found no population or extinction effect. This one exists for a different
   * goal — laying should slow as a famine sets in — and was re-evaluated in
   * v0.70.0 (see docs/starvation-collapse-rca-2026-06-02.md).
   */
  #queenProvisioningFactor(config) {
    const fullRatio = config.queenLayingStoreRatio ?? 1;
    if (!(fullRatio > 0)) return 1;
    const target = Math.max(1, this.foodStoreTarget);
    return Math.max(0, Math.min(1, this.getAccessibleStoredFood() / (target * fullRatio)));
  }

  /**
   * Larval feedback (P1): laying speed runs from `queenLarvalFloor` with no cue
   * to 1 + `queenLarvalBoost` at full cue. 1 when the feedback is off.
   */
  #larvalLayingFactor(config) {
    if (!config.queenLarvalFeedback) return 1;
    const floor = config.queenLarvalFloor ?? 0.6;
    const top = 1 + (config.queenLarvalBoost ?? 0.2);
    return floor + (top - floor) * Math.max(0, Math.min(1, this.queen.larvalCue ?? 0));
  }

  /** Called by a nurse that has just fed `larva`: a late larva marks her with the cue. */
  takeLarvalCue(ant, larva, config) {
    if (config.queenLarvalFeedback && larva.stage === LARVAL_CUE_STAGE) {
      ant._larvalCueTicks = LARVAL_CUE_CARRY_TICKS;
    }
  }

  // Nurses still carrying the cue pass it to the queen on contact, once per
  // larva fed. Her response fades over about queenLarvalCueTicks. Nothing here
  // counts brood: with no nurse visiting, the queen senses nothing.
  #relayLarvalCue(config) {
    if (!config.queenLarvalFeedback) return;
    const queen = this.queen;
    queen.larvalCue = (queen.larvalCue ?? 0) * (1 - 1 / Math.max(1, config.queenLarvalCueTicks ?? 200));
    for (const ant of this.ants) {
      if (!(ant._larvalCueTicks > 0)) continue;
      ant._larvalCueTicks -= 1;
      if (!ant.alive || !queen.alive
          || Math.hypot(ant.x - queen.x, ant.y - queen.y) > LARVAL_CUE_CONTACT_DISTANCE) continue;
      queen.larvalCue = Math.min(1, queen.larvalCue + (config.queenLarvalCueDose ?? 0.1));
      ant._larvalCueTicks = 0;
    }
  }

  /*
      Updates existing brood independently of queen survival.

      Brood lifecycle:
      - Larvae consume food and progress through 4 stages
      - Stage 5 hatches into a live ant (respects antCap)
      - Hatch-ready brood waits without feeding while antCap is full
      - Starvation and oophagy continue after queen death

      Keeping this phase independent lets surviving brood hatch into workers
      that may recover a queenless colony through succession.
  */
  #broodFeeds(larva) {
    return this._larvalOnlyFeeding ? larva.stage === 2 || larva.stage === 3 : larva.stage <= 4;
  }

  #updateBrood(config) {
    const dt = config.tickSeconds || BASE_TICK_SECONDS;

    // Ensure larvae array matches brood count (for backwards compatibility with tests/saves)
    if (this.larvae.length < this.queen.brood) {
      const diff = this.queen.brood - this.larvae.length;
      for (let i = 0; i < diff; i += 1) {
        this.larvae.push({ stage: 1, progress: 0 });
      }
    }

    if (this.larvae.length === 0) return;

    const crowdingThreshold = config.larvaeCrowdingThreshold ?? 8;
    this.larvaeCrowding = stepCrowding(this.larvaeCrowding, this.larvae.length > crowdingThreshold);
    const gestationSeconds = Math.max(dt, config.broodGestationSeconds ?? dt);
    const nutritionPerSecond = config.broodDevelopmentNutrition != null
      ? config.broodDevelopmentNutrition / gestationSeconds
      : (config.broodFoodDrainRate ?? 0);
    const stageSeconds = gestationSeconds / 4;

    const broodStarvationTicks = config.broodStarvationTicks ?? 600;
    const oophagyDelayTicks = config.oophagyDelayTicks ?? 120;
    // Capture the preceding tick's larval demand before mutating brood. In
    // stage-specific mode at most one nearby egg is recycled per tick.
    const hungryLarvae = this._larvalOnlyFeeding
      ? this.larvae.filter(l => this.#broodFeeds(l) && (l.malnourishmentTicks ?? 0) >= oophagyDelayTicks)
      : [];
    let recycledEgg = false;

    // Progress each larva through stages
    for (let i = this.larvae.length - 1; i >= 0; i -= 1) {
      const larva = this.larvae[i];

      // A mature hatchling can be retained while antCap is full. It no longer
      // feeds, starves, or develops; retry emergence every tick until capacity
      // opens or it can immediately replace a dead queen.
      if (larva.stage > 4) {
        this.#tryHatchLarva(i, config);
        continue;
      }

      if (larva.carriedBy == null && !this.isChamberTile(larva.x, larva.y)) {
        // Off-chamber brood (fresh eggs of a queen in a tunnel, dropped or
        // loaded larvae) is a stray: nurses carry it back (findMisplacedLarva).
        // Only after strayLarvaTimeoutTicks with nobody carrying it does it
        // jump to a free brood tile, not one shared pile tile (v0.92.0).
        larva.strayTicks = (larva.strayTicks ?? 0) + 1;
        if (larva.x == null || larva.strayTicks > (config.strayLarvaTimeoutTicks ?? 300)) {
          const brood = this.findBroodTile(this.homeX + 4, this.homeY + 6, null, true)
            ?? this.findChamberTile(this.homeX + 4, this.homeY + 6);
          if (brood) {
            larva.x = brood.x;
            larva.y = brood.y;
          }
          larva.strayTicks = 0;
        }
      } else if (larva.strayTicks) {
        larva.strayTicks = 0;
      }
      // Brood temperature (P4): warmer brood develops faster, up to the
      // optimum. Total nutrition per larva is unchanged (it is per progress).
      const climateFactor = this._broodClimate && Number.isFinite(larva.y)
        ? broodDevelopmentFactor(this.broodTempAt(larva.y), this._broodClimate.config, broodStageOptimum(larva.stage, this._broodClimate.config))
        : 1;
      const requestedProgress = Math.min(stageSeconds - larva.progress, dt * (1 - this.larvaeCrowding * 0.4) * climateFactor);
      const requested = this.#broodFeeds(larva)
        ? Math.max(0, requestedProgress * nutritionPerSecond * (this._larvalOnlyFeeding ? 2 : 1)) : 0;
      const eaten = Math.min(requested, larva.nutrition ?? 0);
      if (eaten > 0) {
        larva.nutrition -= eaten;
        larva.nutritionEaten = (larva.nutritionEaten ?? 0) + eaten;
      }
      const feedRatio = requested > 0 ? eaten / requested : 1;
      const severelyUnderfed = feedRatio < 0.3;

      // Accumulate or reset malnourishment counter.
      if (severelyUnderfed) {
        larva.malnourishmentTicks = (larva.malnourishmentTicks || 0) + 1;
      } else {
        larva.malnourishmentTicks = 0;
      }

      // Oophagy: real ant/wasp/bee colonies actively cull their least-invested
      // brood — freshly laid eggs/stage-1 larvae — to reclaim nutrients when
      // nurses can't keep the chamber fed, rather than losing that investment
      // to a slow starved corpse. Reacts to broodFeedRatio, the chamber's ACTUAL
      // delivery this tick — a local signal, not a colony-wide stockpile read.
      // Later-stage larvae (more sunk cost) are left to the slower starvation
      // path below, matching the real-world preference to protect more mature
      // brood first.
      const recycle = this._larvalOnlyFeeding
        ? !recycledEgg && hungryLarvae.some(l => Math.hypot(l.x - larva.x, l.y - larva.y) <= (config.nurseBroodSensingRadius ?? 20))
        : severelyUnderfed && larva.malnourishmentTicks >= oophagyDelayTicks;
      if (larva.stage === 1 && recycle) {
        recycledEgg = true;
        this.larvae.splice(i, 1);
        this.queen.brood -= 1;
        const invested = (larva.eggNutrition ?? 0) + (larva.nutritionEaten ?? 0) + (larva.nutrition ?? 0);
        const recycledNutrition = Math.min(config.oophagyRecycleNutrition ?? 5, invested);
        this.foodStored += recycledNutrition;
        this._foodLedgerAdjustment += recycledNutrition;
        continue;
      }

      // Starving larva dies — remove it and release the brood slot.
      if (larva.malnourishmentTicks >= broodStarvationTicks) {
        this.larvae.splice(i, 1);
        this.queen.brood -= 1;
        continue;
      }

      larva.progress += requestedProgress * feedRatio;

      if (larva.progress >= stageSeconds - 1e-9) {
        larva.progress -= stageSeconds;
        larva.stage += 1;
        if (this._larvalOnlyFeeding && larva.stage === 4 && larva.nutrition > 0) {
          this.foodStored += larva.nutrition;
          this._foodLedgerAdjustment += larva.nutrition;
          larva.nutrition = 0;
        }

        // Stage 5 means time to hatch. If antCap is full, retain this mature
        // non-feeding hatchling and retry on later ticks.
        if (larva.stage > 4) {
          this.#tryHatchLarva(i, config);
        }
      }
    }
  }

  #tryHatchLarva(index, config) {
    if (this.queen.alive && this.ants.length >= config.antCap) return false;

    const [larva] = this.larvae.splice(index, 1);
    this.queen.brood -= 1;
    this.births += 1;

    if (!this.queen.alive) {
      // A hatchling from the dead queen's own brood succeeds her immediately.
      // Unlike promotion of an existing worker, this does not require nest
      // capacity, a delay, or a royal-jelly payment.
      this.#restoreQueenFromHeir('brood', config);
    } else {
      const role = this.selectHatchRole(config);
      const ant = this.#spawnNearNest(role);
      ant.bodySize = hatchBodySize(role, this.births);
      if (this.isChamberTile(larva.x, larva.y)) {
        ant.x = larva.x;
        ant.y = larva.y;
      }
      this.ants.push(ant);
    }
    return true;
  }

  /*
      Queen survival follows the worker rules; she dies when health hits 0
      for any reason (src/sim/ant/vitals.js):
      - Starvation: hunger drains every tick; at hunger 0 health drains at
        queenHealthDrainRate. She has big fat reserves, so a full queen lasts
        ~12,000 unfed ticks before starving starts, then ~430 more.
      - Old age (v0.79.0): she ages one tick per tick. In the last 20% of
        queenLifespanTicks she is senescent: health drains on a ramp that
        empties a full-health queen exactly at queenLifespanTicks, and feeding
        no longer heals her. Real queens outlive their workers 10-30x
        (Lasius niger: workers 1-2 years, queens 15-29); the default
        210,000 ticks is 30x the mean worker lifespan (~7,000).
      No RNG, so the tick's rng sequence is unchanged.
  */
  #updateQueenSurvival(config) {
    if (!this.queen.alive) return;
    const dt = config.tickSeconds || 1 / 30;
    this.queen.hunger = Math.max(0, this.queen.hunger - config.queenHungerDrain * dt);
    this.queen.age = (this.queen.age || 0) + 1;

    if (this.queen.hunger <= 0) {
      this.queen.health = Math.max(0, this.queen.health - config.queenHealthDrainRate * dt);
    }
    const lifespan = config.queenLifespanTicks ?? 210000;
    if (lifespan > 0 && this.isQueenSenescent(config)) {
      const window = lifespan * (1 - QUEEN_SENESCENCE_START_FRACTION);
      const ageFactor = (this.queen.age - lifespan * QUEEN_SENESCENCE_START_FRACTION) / window;
      // Integral of 2·ageFactor/window over the window = 1 → healthMax lost by lifespan.
      this.queen.health = Math.max(0, this.queen.health - this.queen.healthMax * 2 * ageFactor / window);
    }
    if (this.queen.health <= 0) {
      // Same cause buckets as vitals.js deathCause(); 'other' is laying exhaustion.
      const cause = this.queen.hunger <= 0 ? 'starvation'
        : (this.isQueenSenescent(config) ? 'oldAge' : 'other');
      this.queen.alive = false;
      this.queenDeaths += 1;
      this.queenDeathsByCause[cause] += 1;
      this._queenDeathCounter = this._updateCounter;
    }
  }

  isQueenSenescent(config) {
    const lifespan = config?.queenLifespanTicks ?? 210000;
    return lifespan > 0 && (this.queen.age || 0) > lifespan * QUEEN_SENESCENCE_START_FRACTION;
  }

  /*
      Queen succession: a colony used to die permanently the moment the queen
      died (S7 in the health-system review). After a delay, a healthy heir is
      promoted into the royal role for a "royal jelly" food cost; the heir is
      removed from the population and the queen is reborn in the chamber.

      Breeders are the preferred heirs (v0.77.0): a fed, healthy breeder that is
      inside the nest succeeds after the shorter queenSuccessionBreederDelayTicks
      for the cheaper queenSuccessionBreederFoodCost — the colony already paid
      for her through her upkeep — and the reborn queen keeps more vitality.
      A worker is the fallback heir on the original delay and cost. If no heir
      qualifies or food is short, succession waits and retries each tick.
      Deterministic: the worker heir is the eligible worker nearest the chamber
      by walking distance (ties: array order), and walks there first.
  */
  #updateQueenSuccession(config) {
    if (this.queen.alive) return;
    if (this._queenDeathCounter == null) this._queenDeathCounter = this._updateCounter;
    const elapsed = this._updateCounter - this._queenDeathCounter;
    const minHealth = this.queen.healthMax * (config.queenSuccessionMinHealthFraction ?? 0.5);

    const breederDelay = config.queenSuccessionBreederDelayTicks ?? 30;
    const breederCost = config.queenSuccessionBreederFoodCost ?? 20;
    if (elapsed >= breederDelay && this.getAccessibleStoredFood() >= breederCost) {
      const heirIdx = this.ants.findIndex((ant) => ant.alive && !ant.inDuel && !ant.trappedBy && !ant.haulingPreyId && ant.role === 'breeder'
        && ant.health >= minHealth && this.world.isUndergroundTile(ant.x, ant.y));
      if (heirIdx !== -1) {
        this.consumeFromStore(breederCost);
        this.ants.splice(heirIdx, 1);
        this.#restoreQueenFromHeir('breeder', config);
        return;
      }
    }

    if (elapsed < (config.queenSuccessionDelayTicks ?? 150)) return;
    const cost = config.queenSuccessionFoodCost ?? 60;
    if (this.getAccessibleStoredFood() < cost) return; // can't afford the royal-jelly investment yet

    // An ant locked in a duel is not eligible: CombatSystem still holds it, so
    // promoting it would leave a ghost duelist that is later counted as a
    // combat death of an ant no longer in the colony.
    // v0.91.0: the heir is the eligible worker nearest the royal chamber by
    // walking distance, and it walks there before it takes the throne.
    const minHealthOk = (ant) => ant.alive && !ant.inDuel && !ant.trappedBy && !ant.haulingPreyId && ant.role === 'worker'
      && ant.health >= minHealth;
    let heir = this.queenHeirId == null ? null : this.ants.find((ant) => ant.id === this.queenHeirId);
    if (heir && !minHealthOk(heir)) heir = null;
    if (!heir) {
      this.queenHeirId = null;
      this._queenHeirSince = this._updateCounter;
      heir = this.#pickWalkingHeir(minHealthOk);
      if (!heir) {
        // Nobody can walk to the chamber (all on the surface): old behaviour,
        // the first eligible ant in array order succeeds on the spot.
        const idx = this.ants.findIndex(minHealthOk);
        if (idx === -1) return; // no eligible heir; keep waiting
        this.consumeFromStore(cost);
        this.ants.splice(idx, 1);
        this.#restoreQueenFromHeir('worker', config);
        return;
      }
      this.queenHeirId = heir.id;
    }
    const arrived = Math.hypot(heir.x - this.queen.x, heir.y - this.queen.y) <= 1.5;
    const timedOut = this._updateCounter - (this._queenHeirSince ?? this._updateCounter)
      > (config.queenHeirWalkTimeoutTicks ?? 600);
    if (!arrived && !timedOut) return; // still walking
    // Consume the heir and the royal-jelly cost, then revive the queen.
    this.consumeFromStore(cost);
    this.ants.splice(this.ants.indexOf(heir), 1);
    this.queenHeirId = null;
    this.#restoreQueenFromHeir('worker', config);
  }

  #pickWalkingHeir(eligible) {
    const field = this.getNestDestinationField(Math.round(this.queen.x), Math.round(this.queen.y));
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.ants.length; i += 1) {
      const ant = this.ants[i];
      if (!eligible(ant) || ant.carrying || !this.world.isUndergroundTile(ant.x, ant.y)) continue;
      const d = field.distanceAt(Math.round(ant.x), Math.round(ant.y));
      if (d >= 0 && d < bestDist) { best = ant; bestDist = d; }
    }
    return best;
  }

  // heirRole: 'brood' (dead queen's own hatchling), 'worker', or 'breeder'.
  // A breeder was raised for the role (v0.78.0): she arrives fitter, fully fed
  // and laying-ready — eggProgress starts at queenEggTicks, so the
  // #updateQueenReproduction call later this tick lays her first egg at once
  // (if the store covers queenEggFoodCost). Worker and brood heirs arrive at
  // queenSuccessionHeirHealthFraction / queenSuccessionHeirHungerFraction
  // (v0.81.0; default 0.9/0.8 since v0.82.0, docs/worker-heir-restore-experiment.md)
  // and start their egg cycle from zero. Laying speed scales with
  // health × fedness, so the fitter heir is worth about +20 ants after a
  // queen loss (+20.6 worker heirs, +18.0 brood heirs, at v0.81.0).
  #restoreQueenFromHeir(heirRole = 'worker', config = null) {
    const breeder = heirRole === 'breeder';
    this.queen.alive = true;
    this.queen.health = this.queen.healthMax * (breeder ? 0.9 : (config?.queenSuccessionHeirHealthFraction ?? 0.9));
    this.queen.hunger = this.queen.hungerMax * (breeder ? 1 : (config?.queenSuccessionHeirHungerFraction ?? 0.8));
    this.queen.eggProgress = breeder ? (config?.queenEggTicks ?? 0) : 0;
    this.queen.age = 0;
    this.queen.larvalCue = 0;
    this._queenDeathCounter = null;
    this.queenHeirId = null;
    this.queenSuccessions += 1;
    if (breeder) this.breederSuccessions += 1;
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

  #updateQueenFoodRequest(config) {
    if (!this.queen.alive) return;

    const requestHealthThreshold = this.queen.healthMax * (config.queenFoodRequestHealthThreshold ?? 0.5);
    const criticalHealthThreshold = this.queen.healthMax * 0.25;
    const clearThreshold = this.queen.healthMax * (config.queenFoodRequestClearThreshold ?? 0.8);
    const hungerWarningThreshold = this.queen.hungerMax * (config.queenFoodRequestHungerThreshold ?? 0.2);

    const assigned1 = this.ants.find((ant) => ant.id === this.queen.foodCourierAntId && ant.alive && this.canReachQueen(ant.x, ant.y));
    const assigned2 = this.ants.find((ant) => ant.id === this.queen.foodCourierAntId2 && ant.alive && this.canReachQueen(ant.x, ant.y));
    const assignedCourierIds = new Set();
    if (assigned1) assignedCourierIds.add(assigned1.id);
    if (assigned2) assignedCourierIds.add(assigned2.id);

    // Clear assignments once the queen is both healthy and well-fed.
    if (this.queen.health >= clearThreshold && this.queen.hunger >= hungerWarningThreshold) {
      this.queen.foodCourierAntId = null;
      this.queen.foodCourierAntId2 = null;
      return;
    }

    // The queen's begging signal only carries a few tiles: only underground
    // workers inside it can answer (no colony-wide dispatch, v0.90.0).
    const beggingRadius = config.queenBeggingRadius ?? 8;
    const needsCourier = this.queen.health < requestHealthThreshold
      || this.queen.hunger < hungerWarningThreshold;

    // Primary slot: assign if empty and queen needs help.
    if (!assigned1 && needsCourier) {
      const nearest = this.findNearestWorkerTo(this.queen.x, this.queen.y, assignedCourierIds, beggingRadius);
      this.queen.foodCourierAntId = nearest?.id || null;
      if (nearest) assignedCourierIds.add(nearest.id);
    }

    // Secondary slot: escalate to a second courier when health is critical.
    const criticallyIll = this.queen.health < criticalHealthThreshold;
    if (criticallyIll && !assigned2) {
      const nearest = this.findNearestWorkerTo(this.queen.x, this.queen.y, assignedCourierIds, beggingRadius);
      this.queen.foodCourierAntId2 = nearest?.id || null;
    } else if (!criticallyIll) {
      this.queen.foodCourierAntId2 = null;
    }
  }

  findNearestWorkerTo(x, y, excludedAntIds = new Set(), maxDistance = Number.POSITIVE_INFINITY) {
    let nearest = null;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.ants.length; i += 1) {
      const ant = this.ants[i];
      if (!ant.alive || ant.role !== 'worker' || excludedAntIds.has(ant.id)) continue;
      const d = Math.hypot(ant.x - x, ant.y - y);
      if (d > maxDistance || !this.canReachQueen(ant.x, ant.y)) continue;
      if (d < best) {
        best = d;
        nearest = ant;
      }
    }
    return nearest;
  }

  isQueenHeirWalking(antId) {
    return this.queenHeirId != null && this.queenHeirId === antId && !this.queen.alive;
  }

  isQueenFoodCourier(antId) {
    return (this.queen.foodCourierAntId != null && this.queen.foodCourierAntId === antId)
      || (this.queen.foodCourierAntId2 != null && this.queen.foodCourierAntId2 === antId);
  }

  countQueenFoodCouriers() {
    // Count unique living ants that are assigned or already carrying a ration.
    // Nurses reserve sequentially during one colony tick, so including in-flight
    // carriers prevents every nurse from passing the same slot-count guard.
    const courierIds = new Set();
    for (let i = 0; i < this.ants.length; i += 1) {
      const ant = this.ants[i];
      if (!ant.alive) continue;
      if (ant.id === this.queen.foodCourierAntId
          || ant.id === this.queen.foodCourierAntId2
          || ant.carrying?.type === 'queen-food') {
        courierIds.add(ant.id);
      }
    }
    return courierIds.size;
  }

  getQueenFoodInFlightNutrition() {
    let nutrition = 0;
    for (let i = 0; i < this.ants.length; i += 1) {
      const ant = this.ants[i];
      if (!ant.alive || ant.carrying?.type !== 'queen-food') continue;
      nutrition += Math.max(0, Number.isFinite(ant.carrying.pelletNutrition)
        ? ant.carrying.pelletNutrition
        : 0);
    }
    return nutrition;
  }

  getQueenFoodNutritionDeficit(config) {
    if (!this.queen?.alive) return 0;

    // Reserve only enough nutrition to end the active food request. Nurse
    // thresholds are included because they can initiate delivery independently
    // of the dedicated courier signal.
    const healthTargetFraction = Math.max(config.queenFoodRequestClearThreshold ?? 0.8, 0.6);
    const hungerTargetFraction = Math.min(1, Math.max(config.queenFoodRequestHungerThreshold ?? 0.2, 0.25) + 0.2);
    const hungerDeficit = Math.max(
      0,
      this.queen.hungerMax * hungerTargetFraction - this.queen.hunger,
    );
    const recoveryPerNutrition = config.queenHealthRecoveryPerNutrition ?? 0;
    const healthDeficit = recoveryPerNutrition > 0
      ? Math.max(0, this.queen.healthMax * healthTargetFraction - this.queen.health)
        / recoveryPerNutrition
      : 0;
    return Math.max(hungerDeficit, healthDeficit);
  }

  reserveQueenFoodRation(amount, config, x, y) {
    const requested = Number.isFinite(amount) ? Math.max(0, amount) : 0;
    const remainingDeficit = Math.max(
      0,
      this.getQueenFoodNutritionDeficit(config) - this.getQueenFoodInFlightNutrition(),
    );
    const consumed = this.consumeFromStore(Math.min(requested, remainingDeficit), x, y);
    return Math.max(0, consumed);
  }

  feedQueen(nutrition, config) {
    const safeNutrition = Math.max(0, nutrition || 0);
    if (safeNutrition <= 0 || !this.queen.alive) return 0;
    this.queen.hunger = Math.min(this.queen.hungerMax, this.queen.hunger + safeNutrition);
    // Senescence is irreversible, as for workers: food no longer heals an old queen.
    const healthGain = this.isQueenSenescent(config) ? 0
      : safeNutrition * (config.queenHealthRecoveryPerNutrition ?? 0);
    this.queen.health = Math.min(this.queen.healthMax, this.queen.health + healthGain);
    return safeNutrition;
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

  /**
   * A nurse's tending pass: relieves the crowding slowdown on brood growth.
   * (larvaeCrowding is count-based; the physical spreading of larvae is the
   * nurses' brood chore, see findMisplacedLarva / findBroodTile.)
   */
  relieveBroodCrowding() {
    if (this.larvae.length <= 4) return;
    // Each nurse tending pass reduces crowding, accelerating brood development.
    this.larvaeCrowding = Math.max(0, this.larvaeCrowding - 0.05);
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

  #updateQueenPosition(config) {
    if (!this.isChamberTile(this.queen.x, this.queen.y)) {
      // Her tile is gone (collapse, terrain edit): put her back in a chamber.
      const chamber = this.findChamberTile(this.homeX - 3, this.homeY + 6);
      if (chamber) Object.assign(this.queen, chamber);
      this._queenTargetTile = null;
      this.queen.moveProgress = 0;
      return;
    }
    this.#driftQueen(config);
  }

  // A real queen is not a statue (v0.89.0): between rests she ambles a few
  // steps around the royal chamber. She picks a chamber tile within
  // queenDriftRadius of her usual spot, walks there one tile every
  // queenDriftStepTicks, then rests queenDriftRestMinTicks..MaxTicks.
  // She stays on chamber tiles and never leaves the royal area.
  #driftQueen(config) {
    const queen = this.queen;
    const stepTicks = Math.max(1, Math.round(config.queenDriftStepTicks ?? 10));
    const restMin = Math.max(1, Math.round(config.queenDriftRestMinTicks ?? 60));
    const restMax = Math.max(restMin, Math.round(config.queenDriftRestMaxTicks ?? 150));
    const radius = Math.max(0, Math.round(config.queenDriftRadius ?? 2));
    const rest = () => restMin + this.rng.int(restMax - restMin + 1);

    if (!this._queenTargetTile) {
      if (this._queenTargetRecalcCounter > 0) {
        this._queenTargetRecalcCounter -= 1;
        return;
      }
      const anchor = radius > 0 ? this.findChamberTile(this.homeX - 3, this.homeY + 6) : null;
      const span = radius * 2 + 1;
      const target = anchor && this.findChamberTile(
        anchor.x + this.rng.int(span) - radius,
        anchor.y + this.rng.int(span) - radius,
        (x, y) => Math.max(Math.abs(x - anchor.x), Math.abs(y - anchor.y)) <= radius,
      );
      if (!target || (target.x === queen.x && target.y === queen.y)) {
        this._queenTargetRecalcCounter = rest();
        return;
      }
      this._queenTargetTile = target;
      queen.moveProgress = 0;
      return;
    }

    queen.moveProgress += 1;
    if (queen.moveProgress < stepTicks) return;
    queen.moveProgress = 0;
    const target = this._queenTargetTile;
    const dx = Math.sign(target.x - queen.x);
    const dy = Math.sign(target.y - queen.y);
    let moved = false;
    for (const [sx, sy] of [[dx, dy], [dx, 0], [0, dy]]) {
      if ((sx || sy) && this.isChamberTile(queen.x + sx, queen.y + sy)) {
        queen.x += sx;
        queen.y += sy;
        moved = true;
        break;
      }
    }
    if (!moved || (queen.x === target.x && queen.y === target.y)) {
      this._queenTargetTile = null;
      this._queenTargetRecalcCounter = rest();
    }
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

  /**
   * Nearest hungry larva by walking distance (straight line from the surface).
   * With `ant`, larvae whose tile already has a ration on its way for every
   * hungry larva there are skipped, so nurses spread over the brood instead
   * of all fetching for the same nearest larva.
   */
  findHungryLarva(x, y, radius = 20, ant = null) {
    const underground = this.world.isUndergroundTile(x, y);
    // Candidates in parallel arrays, visited nearest first with ties in larva
    // order: the order the old stable sort gave. Most calls stop after a few
    // candidates, so they are picked one at a time, and the rest are sorted
    // only if the walk goes past HUNGRY_LARVA_PICKS (v0.83.9).
    const candLarva = this._larvaCandLarva ??= [];
    const candStraight = this._larvaCandStraight ??= [];
    const candOrder = this._larvaCandOrder ??= [];
    let n = 0;
    for (const larva of this.larvae) {
      if (!this.#broodFeeds(larva) || (larva.nutrition ?? 0) >= 1 || larva.carriedBy != null
          || !this.isChamberTile(larva.x, larva.y)) continue;
      const straight = Math.hypot(x - larva.x, y - larva.y);
      if (straight <= radius) {
        candLarva[n] = larva;
        candStraight[n] = straight;
        candOrder[n] = n;
        n += 1;
      }
    }
    let hungryPerTile = null;
    const own = ant ? this.#ownFeedTarget(ant) : -1;
    let target = null;
    let best = Infinity;
    let remaining = n;
    let sorted = null;
    for (let step = 0; step < n; step += 1) {
      let larva;
      let straight;
      if (step < HUNGRY_LARVA_PICKS) {
        let pick = 0;
        for (let k = 1; k < remaining; k += 1) {
          if (candStraight[k] < candStraight[pick]
              || (candStraight[k] === candStraight[pick] && candOrder[k] < candOrder[pick])) pick = k;
        }
        larva = candLarva[pick];
        straight = candStraight[pick];
        remaining -= 1;
        candLarva[pick] = candLarva[remaining];
        candStraight[pick] = candStraight[remaining];
        candOrder[pick] = candOrder[remaining];
      } else {
        if (!sorted) {
          sorted = [];
          for (let k = 0; k < remaining; k += 1) sorted.push(k);
          sorted.sort((a, b) => (candStraight[a] - candStraight[b]) || (candOrder[a] - candOrder[b]));
        }
        const k = sorted[step - HUNGRY_LARVA_PICKS];
        larva = candLarva[k];
        straight = candStraight[k];
      }
      if (straight >= best) break;
      if (ant) {
        const idx = this.world.index(larva.x, larva.y);
        const claims = (this._feedClaims.get(idx) ?? 0) - (idx === own ? 1 : 0);
        if (claims > 0) {
          if (!hungryPerTile) {
            hungryPerTile = new Map();
            for (const other of this.larvae) {
              if (!this.#broodFeeds(other) || (other.nutrition ?? 0) >= 1 || other.carriedBy != null
                  || !this.isChamberTile(other.x, other.y)) continue;
              const key = this.world.index(other.x, other.y);
              hungryPerTile.set(key, (hungryPerTile.get(key) ?? 0) + 1);
            }
          }
          if (claims >= (hungryPerTile.get(idx) ?? 0)) continue;
        }
      }
      const distance = underground
        ? this.getNestDestinationField(larva.x, larva.y).distanceAt(x, y)
        : straight;
      if (distance < 0 || distance > radius || distance >= best) continue;
      best = distance;
      target = larva;
    }
    return target;
  }

  #ownFeedTarget(ant) {
    const cargo = ant.carrying;
    if (cargo?.type === 'brood-food' && Number.isInteger(cargo.targetX) && this.world.inBounds(cargo.targetX, cargo.targetY)) {
      return this.world.index(cargo.targetX, cargo.targetY);
    }
    const task = ant.nestTask;
    if (task?.kind === 'feed' && this.world.inBounds(task.x, task.y)) return this.world.index(task.x, task.y);
    return -1;
  }

  findHungryLarvaAt(x, y) {
    return this.larvae.find((larva) => larva.x === x
      && larva.y === y
      && larva.carriedBy == null
      && this.#broodFeeds(larva)
      && (larva.nutrition ?? 0) < 1
      && this.isChamberTile(larva.x, larva.y)) ?? null;
  }

  getNestRationPoint() {
    return this.findChamberTile(this.homeX - 4, this.homeY + 7);
  }

  /**
   * What an ant at (x, y) can walk to, or the queen when no position is given.
   * Null until a fill edit can have cut the nest up: everything is reachable.
   * `field` covers the pocket: the queen's, one under a nest mouth, or the
   * ant's own. Off the nest tiles it is the pocket under the nearest mouth.
   * `loose` is whether food held on no tile (the starting ration, recycled
   * eggs) counts: everywhere except pockets with neither the queen nor a mouth.
   * Uses instant topology, not the lagging scent map. The shared fields come
   * first so ants do not each build, and evict, a field of their own.
   */
  #foodReach(x = this.queen.x, y = this.queen.y) {
    if (!this.trackIsolatedFood) return null;
    const tx = Math.round(x);
    const ty = Math.round(y);
    const queenField = this.getNestDestinationField(Math.round(this.queen.x), Math.round(this.queen.y));
    if (queenField.distanceAt(tx, ty) >= 0) return { field: queenField, loose: true };
    if (!this.world.isUndergroundTile(tx, ty)) {
      const mouth = this.nearestEntrance(tx, ty);
      return { field: mouth ? this.getNestDestinationField(mouth.x, mouth.y) : queenField, loose: true };
    }
    for (const mouth of this.nestEntrances) {
      const field = this.getNestDestinationField(mouth.x, mouth.y);
      if (field.distanceAt(tx, ty) >= 0) return { field, loose: true };
    }
    return { field: this.getNestDestinationField(tx, ty), loose: false };
  }

  canReachQueen(x, y) {
    return !this.trackIsolatedFood
      || this.getNestDestinationField(Math.round(this.queen.x), Math.round(this.queen.y)).distanceAt(Math.round(x), Math.round(y)) >= 0;
  }

  /** Stored food an ant at (x, y) can walk to; the queen's share by default. */
  getAccessibleStoredFood(x, y) {
    return this.#accessibleFood(this.#foodReach(x, y));
  }

  #accessibleFood(reach) {
    if (!reach) return this.foodStored;
    let reached = 0;
    let isolated = 0;
    for (const pellet of this.nestFoodPellets) {
      if (reach.field.distanceAt(Math.round(pellet.x), Math.round(pellet.y)) < 0) isolated += pellet.amount;
      else reached += pellet.amount;
    }
    return Math.max(0, reach.loose ? this.foodStored - isolated : Math.min(this.foodStored, reached));
  }

  /**
   * Nearest storage tile to (x, y) a nurse can draw a ration from, by
   * straight line (stacks are only placed on mouth-reachable chamber tiles,
   * see findChamberTile). Falls back to the
   * legacy ration point while bootstrap (virtual) food remains or the store
   * holds no pellets; null when a fill has cut that point off from (x, y).
   */
  findRationSource(x, y) {
    const reach = this.#foodReach(x, y);
    const field = reach?.field;
    const fallback = () => {
      const point = this.getNestRationPoint();
      return !field || (point && field.distanceAt(point.x, point.y) >= 0) ? point : null;
    };
    if ((this._virtualFoodStored > 0 && reach?.loose !== false) || this._nestFoodTiles.size === 0) return fallback();
    const width = this.world.width;
    let best = null;
    let bestDistance = Infinity;
    for (const idx of this._nestFoodTiles.keys()) {
      const tx = idx % width;
      const ty = (idx - tx) / width;
      const distance = (tx - x) ** 2 + (ty - y) ** 2;
      if (distance >= bestDistance || this.world.terrain[idx] !== TERRAIN.CHAMBER || (field && field.distanceAt(tx, ty) < 0)) continue;
      best = { x: tx, y: ty };
      bestDistance = distance;
    }
    return best ?? fallback();
  }

  /**
   * consumeFromStore, but drawing the pellets from storage tile (x, y) first,
   * so a nurse's ration comes out of the stack it is standing at.
   */
  consumeRationAt(amount, x, y) {
    if (this._virtualFoodStored > 0 || !this.isChamberTile(x, y) || this.#storageStack(x, y) === 0) {
      return this.consumeFromStore(amount, x, y);
    }
    if (amount <= 0 || this.foodStored <= 0) return 0;
    const reach = this.#foodReach(x, y);
    const consumed = Math.min(amount, this.#accessibleFood(reach));
    this.foodStored -= consumed;
    let fromPellets = this.#consumeNestFoodPellets(consumed, reach, x, y);
    if (fromPellets < consumed) fromPellets += this.#consumeNestFoodPellets(consumed - fromPellets, reach);
    this._foodLedgerAdjustment -= consumed - fromPellets;
    return consumed;
  }

  /** Eats from the food an ant at (x, y) can reach; the queen's share by default. */
  consumeFromStore(amount, x, y) {
    if (amount <= 0 || this.foodStored <= 0) return 0;
    const reach = this.#foodReach(x, y);
    const consumed = Math.min(amount, this.#accessibleFood(reach));
    this.foodStored -= consumed;

    // Drain virtual (bootstrap) food reserve first so that physical pellets deposited
    // by foragers accumulate visibly rather than being immediately consumed.
    const virtualDrain = reach?.loose === false ? 0 : Math.min(consumed, this._virtualFoodStored);
    this._virtualFoodStored -= virtualDrain;
    const physicalDrain = consumed - virtualDrain;
    if (physicalDrain > 0) {
      // Whatever the pellets cannot cover was held in the non-pellet
      // adjustment ledger (recycled nutrition, or food kept when pellets were
      // discarded), so debit it there to keep the ledger identity exact.
      const fromPellets = this.#consumeNestFoodPellets(physicalDrain, reach);
      this._foodLedgerAdjustment -= physicalDrain - fromPellets;
    }

    return consumed;
  }

  getNestPelletNutritionTotal() {
    return this.nestFoodPellets.reduce((sum, pellet) => sum + (pellet.amount || 0), 0);
  }

  // foodStored is the SINGLE CANONICAL nest-food total — the spendable amount.
  // It has three sub-ledgers:
  //   - _virtualFoodStored: the bootstrap ration, not backed by a physical pellet
  //   - nestFoodPellets:    physical markers (also feed _nestFoodTiles, which
  //                         findNestFoodDropPoint reads to place deposits)
  //   - _foodLedgerAdjustment: signed non-pellet egg/recycling adjustments
  // consumeFromStore drains virtual first, then pellets, keeping
  //   foodStored = _virtualFoodStored + pellet total + adjustment.
  // This getter returns the canonical foodStored directly.
  getTotalStoredFood() {
    return this.foodStored;
  }

  /**
   * Deposits nutrition into nest storage and records a visual pellet marker.
   *
   * Called when workers return food. Side effects update aggregate stored food,
   * nest pellet list, and per-cell `world.nestFood` cache.
   */
  depositPellet(nutrition, x, y, entrance = null) {
    if (nutrition <= 0) return 0;
    const before = this.nestFoodPellets.length;
    const point = this.findNestFoodDropPoint(entrance, x, y);
    if (!point) return 0;
    const pelletX = point.x;
    const pelletY = point.y;
    this.foodStored += nutrition;
    this.nestFoodPellets.push({
      x: pelletX,
      y: pelletY,
      amount: nutrition,
    });
    this.#changeStorageStack(pelletX, pelletY, 1);
    this.#applyNestCellFoodDelta(nutrition, pelletX, pelletY);
    if (DEBUG_NEST_FOOD_LOGS && this.nestFoodPellets.length !== before) {
      console.log(`[SimAnt][nest-food] nest food pellet count is now ${this.nestFoodPellets.length}`);
    }
    return nutrition;
  }

  getNestFoodDropPoint(entrance = null) {
    return this.findNestFoodDropPoint(entrance) || {
      x: Math.max(0, Math.min(this.world.width - 1, Math.round(entrance ? entrance.x : this.homeX))),
      y: Math.max(
        this.homeY + 1,
        Math.min(this.world.height - 1, Math.round(entrance ? entrance.y + 3 : this.homeY + 3)),
      ),
    };
  }

  isFoodStorageAvailable(x, y) {
    return this.isChamberTile(x, y) && this.#storageStack(x, y) < 4;
  }

  #storageStack(x, y) {
    return this._nestFoodTiles.get(this.world.index(x, y)) ?? 0;
  }

  #changeStorageStack(x, y, amount) {
    const index = this.world.index(x, y);
    const count = this.#storageStack(x, y) + amount;
    if (count > 0) this._nestFoodTiles.set(index, count);
    else this._nestFoodTiles.delete(index);
  }

  #reservedSlots(x, y) {
    return this._dropReservations.get(this.world.index(x, y)) ?? 0;
  }

  #changeDropReservation(point, amount) {
    if (!point || !Number.isInteger(point.x) || !Number.isInteger(point.y)
        || !this.world.inBounds(point.x, point.y)) return;
    const index = this.world.index(point.x, point.y);
    const count = (this._dropReservations.get(index) ?? 0) + amount;
    if (count > 0) this._dropReservations.set(index, count);
    else this._dropReservations.delete(index);
  }

  #rebuildDropReservations() {
    this._dropReservations.clear();
    for (const ant of this.ants) {
      if (ant.alive && ant.carrying?.type === 'food') this.#changeDropReservation(ant.carrying.dropPoint, 1);
    }
  }

  /**
   * Slots still free at a storage tile once pellets already there and other
   * carriers' claims are counted. A carrier's own claim does not count against it.
   */
  #freeDropSlots(x, y, ant = null) {
    if (!this.isChamberTile(x, y)) return 0;
    const own = ant?.carrying?.dropPoint;
    const mine = own && own.x === x && own.y === y ? 1 : 0;
    return 4 - this.#storageStack(x, y) - this.#reservedSlots(x, y) + mine;
  }

  /**
   * Whether a carrier should keep heading for its claimed drop tile: true while
   * the pellets there plus other carriers' claims leave room for its load.
   */
  isDropTargetValid(ant, point) {
    return !!point && this.#freeDropSlots(point.x, point.y, ant) > 0;
  }

  /**
   * Picks a drop tile for a carrier and claims one slot on it, releasing the
   * carrier's previous claim. Claims stop several carriers from heading for
   * the same nearest tile and finding it full on arrival.
   */
  claimNestFoodDropPoint(ant, entrance = null) {
    const previous = ant?.carrying?.dropPoint ?? null;
    const point = this.findNestFoodDropPoint(entrance, null, null, ant);
    this.#changeDropReservation(previous, -1);
    this.#changeDropReservation(point, 1);
    if (ant?.carrying) ant.carrying.dropPoint = point;
    return point;
  }

  findNestFoodDropPoint(entrance = null, preferredX = null, preferredY = null, from = null) {
    if (this.isFoodStorageAvailable(preferredX, preferredY)
        && (!entrance || Math.hypot(preferredX - entrance.x, preferredY - entrance.y) >= Math.max(4, (entrance.radius ?? 2) + 3))) {
      return { x: preferredX, y: preferredY };
    }
    const x = this.homeX - 4;
    const y = this.homeY + 7;
    const ant = from?.carrying ? from : null;
    // Foragers do not stack food on brood tiles (nurses would have to move it).
    const brood = this.#larvaTileCounts();
    const offBrood = (tx, ty) => !brood.has(this.world.index(tx, ty));
    if (ant) {
      // A claiming carrier packs the nearest tile with room (claims included).
      // Spreading carriers one per empty tile made the store drain much faster
      // (24-seed A/B: 3 seeds collapsed in famine).
      return this.findChamberTile(x, y, (tx, ty) => this.#freeDropSlots(tx, ty, ant) > 0 && offBrood(tx, ty), entrance, from)
        ?? this.findChamberTile(x, y, (tx, ty) => this.#freeDropSlots(tx, ty, ant) > 0, entrance, from);
    }
    return this.findChamberTile(x, y, (tx, ty) => this.#freeDropSlots(tx, ty) === 4 && offBrood(tx, ty), entrance, from)
      ?? this.findChamberTile(x, y, (tx, ty) => this.#freeDropSlots(tx, ty) > 0 && offBrood(tx, ty), entrance, from)
      ?? this.findChamberTile(x, y, (tx, ty) => this.#freeDropSlots(tx, ty) > 0, entrance, from);
  }

  depositFoodFromAnt(ant, entrance = null, dropPoint = null) {
    if (!ant?.carrying || ant.carrying.type !== 'food') return false;

    const nutrition = ant.carrying.pelletNutrition || 0;
    const targetDropPoint = dropPoint || this.findNestFoodDropPoint(entrance, ant.x, ant.y);
    if (!targetDropPoint) return false;
    if (dropPoint && (ant.x !== targetDropPoint.x || ant.y !== targetDropPoint.y
        || !this.isFoodStorageAvailable(targetDropPoint.x, targetDropPoint.y))) return false;

    // depositPellet re-resolves the drop point internally and returns 0 if it
    // can't place the pellet (e.g. the nest food area is fully congested). Only
    // release the ant's cargo once the food is actually stored — otherwise the
    // carried nutrition would be destroyed without ever entering foodStored,
    // leaking food. On failure the ant keeps its cargo and retries next tick.
    const snack = Math.max(0, Math.min(nutrition * 0.15, ant.hungerMax - ant.hunger));
    const deposited = this.depositPellet(nutrition - snack, targetDropPoint.x, targetDropPoint.y, entrance);
    if (deposited <= 0) return false;
    this.#changeDropReservation(ant.carrying.dropPoint, -1);
    ant.carrying = null;
    ant.carryingType = 'none';
    ant.baseColor = ant.originalBaseColor || ant.baseColor;
    ant.state = 'FORAGE_SEARCH';
    ant.hunger += snack;

    if (this.world.isPassable(targetDropPoint.x, targetDropPoint.y)) {
      this.moveAntInGrid(ant.x, ant.y, targetDropPoint.x, targetDropPoint.y);
      ant.x = targetDropPoint.x;
      ant.y = targetDropPoint.y;
    }

    if (DEBUG_NEST_FOOD_LOGS) {
      console.log(`[SimAnt][ant] ${ant.id} deposited food at nest entrance (${entrance?.x ?? this.homeX}, ${entrance?.y ?? this.homeY})`);
    }
    return true;
  }

  #applyNestCellFoodDelta(delta, x, y) {
    const dropPoint = Number.isFinite(x) && Number.isFinite(y) ? null : this.getNestFoodDropPoint();
    const tx = Number.isFinite(x) ? Math.round(x) : dropPoint.x;
    const ty = Number.isFinite(y) ? Math.round(y) : dropPoint.y;
    const clampedX = Math.max(0, Math.min(this.world.width - 1, tx));
    const clampedY = Math.max(this.world.nestY + 1, Math.min(this.world.height - 1, ty));
    const idx = this.world.index(clampedX, clampedY);
    this.world.nestFood[idx] = Math.max(0, this.world.nestFood[idx] + delta);
  }

  // Returns the nutrition actually taken from pellets (≤ amount).
  // With a reach (#foodReach), only pellets in it; with a tile, only that tile's.
  #consumeNestFoodPellets(amount, reach, tileX = null, tileY = null) {
    if (amount <= 0 || this.nestFoodPellets.length === 0) return 0;
    const before = this.nestFoodPellets.length;
    let remaining = amount;
    const field = reach?.field;

    for (let i = this.nestFoodPellets.length - 1; i >= 0 && remaining > 0; i -= 1) {
      const pellet = this.nestFoodPellets[i];
      if (field && field.distanceAt(Math.round(pellet.x), Math.round(pellet.y)) < 0) continue;
      if (tileX !== null && (Math.round(pellet.x) !== tileX || Math.round(pellet.y) !== tileY)) continue;
      const consumed = Math.min(remaining, pellet.amount);
      pellet.amount -= consumed;
      remaining -= consumed;
      this.#applyNestCellFoodDelta(-consumed, pellet.x, pellet.y);
      if (pellet.amount <= 0.0001) {
        this.#changeStorageStack(Math.round(pellet.x), Math.round(pellet.y), -1);
        this.nestFoodPellets.splice(i, 1);
      }
    }

    if (DEBUG_NEST_FOOD_LOGS && this.nestFoodPellets.length !== before) {
      console.log(`[SimAnt][nest-food] nest food pellet count is now ${this.nestFoodPellets.length}`);
    }
    return amount - remaining;
  }

  // ---- Nest chores: idle nurses spread brood, idle diggers spread food ----
  //
  // Before v0.83.0 every egg and every stray larva landed on one chamber tile
  // and foragers packed the store into one blob around the queen, so the whole
  // nursing cohort worked one spot. Chores are claimed per tile (one ant per
  // source or destination tile) so the ants doing them do not converge either.

  #rebuildNestChoreClaims() {
    this._feedClaims.clear();
    this._taskClaims.clear();
    for (const ant of this.ants) {
      if (!ant.alive) continue;
      const cargo = ant.carrying;
      if (cargo && Number.isInteger(cargo.targetX) && Number.isInteger(cargo.targetY)) {
        if (cargo.type === 'brood-food') this.#addFeedClaim(cargo.targetX, cargo.targetY);
        else if (cargo.type === 'larva' || cargo.type === 'stored-food') {
          this.#claimChoreTile(ant, cargo.targetX, cargo.targetY);
        }
      }
      const task = ant.nestTask;
      if (!task) continue;
      if (!(task.until > this._updateCounter)) {
        ant.nestTask = null;
        continue;
      }
      if (task.kind === 'feed') this.#addFeedClaim(task.x, task.y);
      else if (task.kind === 'larva' || task.kind === 'food') this.#claimChoreTile(ant, task.x, task.y);
    }
  }

  #addFeedClaim(x, y) {
    if (!this.world.inBounds(x, y)) return;
    const idx = this.world.index(x, y);
    this._feedClaims.set(idx, (this._feedClaims.get(idx) ?? 0) + 1);
  }

  #claimChoreTile(ant, x, y) {
    if (!this.world.inBounds(x, y)) return;
    const idx = this.world.index(x, y);
    if (!this._taskClaims.has(idx)) this._taskClaims.set(idx, ant.id);
  }

  isChoreTileClaimed(x, y, ant = null) {
    if (!this.world.inBounds(x, y)) return false;
    const by = this._taskClaims.get(this.world.index(x, y));
    return by !== undefined && by !== ant?.id;
  }

  /**
   * Sets (or refreshes) an ant's nest chore. kind is 'feed' (fetching a ration
   * for the larva at x, y), 'larva' / 'food' (walking to move brood / a pellet
   * from x, y), or 'rest' (found nothing to do; skip searching for a while).
   * Tasks expire unless refreshed, so a job change or death frees the claim.
   */
  setNestTask(ant, kind, x, y, ttl = NEST_TASK_TTL) {
    const task = ant.nestTask;
    const same = task?.kind === kind && task.x === x && task.y === y;
    const since = same && Number.isFinite(task.since) ? task.since : this._updateCounter;
    ant.nestTask = { kind, x, y, until: this._updateCounter + ttl, since };
    if (same) return;
    if (kind === 'feed') this.#addFeedClaim(x, y);
    else if (kind === 'larva' || kind === 'food') this.#claimChoreTile(ant, x, y);
  }

  hasNestTask(ant, kind) {
    return ant.nestTask?.kind === kind && ant.nestTask.until > this._updateCounter;
  }

  /** Ticks the ant has pursued its current nest task (same kind and tile). */
  nestTaskAge(ant) {
    return Number.isFinite(ant.nestTask?.since) ? this._updateCounter - ant.nestTask.since : 0;
  }

  #larvaTileCounts() {
    const counts = new Map();
    for (const larva of this.larvae) {
      if (larva.carriedBy != null || !Number.isInteger(larva.x) || !Number.isInteger(larva.y)
          || !this.world.inBounds(larva.x, larva.y)) continue;
      const idx = this.world.index(larva.x, larva.y);
      counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
    return counts;
  }

  // Sum of `valueAt` over the 8 neighbours of (x, y).
  #aroundSum(x, y, valueAt) {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if ((dx === 0 && dy === 0) || !this.world.inBounds(x + dx, y + dy)) continue;
        sum += valueAt(this.world.index(x + dx, y + dy));
      }
    }
    return sum;
  }

  #isQueenTile(x, y) {
    return this.queen.alive && this.queen.x === x && this.queen.y === y;
  }

  // A larva a nurse should move: it shares its tile, lies on stored food or
  // under the queen, sits by a mouth, or has BROOD_CLUSTER_LIMIT+ neighbours.
  #isMisplacedLarva(larva, counts, exitField) {
    const idx = this.world.index(larva.x, larva.y);
    if ((counts.get(idx) ?? 0) > 1) return true;
    if (this.#storageStack(larva.x, larva.y) > 0 || this.#isQueenTile(larva.x, larva.y)) return true;
    const mouth = exitField.distanceAt(larva.x, larva.y);
    if (mouth >= 0 && mouth < BROOD_MIN_MOUTH_DISTANCE) return true;
    if (this.#aroundSum(larva.x, larva.y, i => counts.get(i) ?? 0) >= BROOD_CLUSTER_LIMIT) return true;
    return this._broodClimate?.ownTrips === true && this.isBroodTooHotOrCold(larva);
  }

  // ---- Brood temperature (P4, v0.107.0; docs/nest-temperature-design.md) ----
  // A per-tick snapshot of the nest climate, or null when the feature is off.
  // Temperature depends only on depth and the world clock, so it is cached
  // per row for the tick.
  #setBroodClimate(config) {
    if (!config?.broodTemperatureEnabled || !config.dayNightEnabled) {
      this._broodClimate = null;
      return;
    }
    this._broodClimate = {
      config,
      tick: this.world.clockTick ?? 0,
      move: config.broodMoveByTemperature !== false,
      // v0.108.0: false = nurses only steer larvae they carry anyway.
      // v0.111.0: on unless set false, so trips are the default.
      ownTrips: config.broodTempOwnTrips !== false,
      hysteresis: config.broodTempHysteresisC ?? 4,  // v0.111.0: 4 (was 2)
      radius: config.nestChoreRadius ?? 24,
      temps: new Map(),
    };
  }

  /** Nest temperature at row y this tick (needs the climate snapshot). */
  broodTempAt(y) {
    const climate = this._broodClimate;
    let temp = climate.temps.get(y);
    if (temp === undefined) {
      temp = broodNestTemperature(climate.tick, y - this.world.nestY, climate.config);
      climate.temps.set(y, temp);
    }
    return temp;
  }

  /** °C between row y and the optimum for a brood stage (egg, larva or pupa); 0 when the feature is off. */
  broodTempGap(y, stage = 2) {
    if (!this._broodClimate) return 0;
    return Math.abs(this.broodTempAt(y) - broodStageOptimum(stage, this._broodClimate.config));
  }

  // Rows holding chamber tiles, rebuilt when the terrain changes.
  #chamberRows() {
    const version = this.world.terrainVersion;
    if (this._chamberRowsVersion === version && this._chamberRows) return this._chamberRows;
    const rows = [];
    const { width, height } = this.world;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (this.world.terrain[this.world.index(x, y)] === TERRAIN.CHAMBER) { rows.push(y); break; }
      }
    }
    this._chamberRows = rows;
    this._chamberRowsVersion = version;
    return rows;
  }

  /**
   * True when nurses should carry this larva for warmth or cool: a chamber
   * row within the chore radius is closer to the brood optimum by at least
   * the hysteresis. False when the feature or the moving is off.
   */
  isBroodTooHotOrCold(larva) {
    const climate = this._broodClimate;
    if (!climate?.move || !Number.isFinite(larva.y)) return false;
    const limit = this.broodTempGap(larva.y, larva.stage) - climate.hysteresis;
    if (limit < 0) return false;
    for (const row of this.#chamberRows()) {
      if (Math.abs(row - larva.y) <= climate.radius && this.broodTempGap(row, larva.stage) <= limit) return true;
    }
    return false;
  }

  /**
   * The worst temperature gap a destination for this larva may have:
   * a move for warmth must gain the hysteresis; any other move (crowding)
   * may not lose more than it. Infinity when the feature is off.
   */
  broodMoveGapLimit(larva) {
    const climate = this._broodClimate;
    if (!climate?.move || !Number.isFinite(larva.y)) return Infinity;
    const gap = this.broodTempGap(larva.y, larva.stage);
    return this.isBroodTooHotOrCold(larva) ? gap - climate.hysteresis : gap + climate.hysteresis;
  }

  /**
   * Gap limit to fall back on when no tile meets broodMoveGapLimit. Only
   * without own trips: there the larva is being moved for crowding, which
   * must still happen, so it may go anywhere no more than the hysteresis
   * worse. With own trips, null (a warmth move that finds no better row
   * does not happen).
   */
  broodMoveFallbackGapLimit(larva) {
    const climate = this._broodClimate;
    if (!climate?.move || climate.ownTrips || !Number.isFinite(larva.y)) return null;
    const relaxed = this.broodTempGap(larva.y, larva.stage) + climate.hysteresis;
    return relaxed > this.broodMoveGapLimit(larva) ? relaxed : null;
  }

  // Strict spots have at most one larva around them, so a placed larva is
  // never itself misplaced and every move lowers the number of adjacent larva
  // pairs (moves cannot cycle). The relaxed fallback only needs an empty tile.
  #isBroodSpot(x, y, counts, exitField, ant, strict) {
    if (counts.has(this.world.index(x, y)) || this.#storageStack(x, y) > 0 || this.#reservedSlots(x, y) > 0) return false;
    if (this.#isQueenTile(x, y) || this.isChoreTileClaimed(x, y, ant)) return false;
    const mouth = exitField.distanceAt(x, y);
    if (mouth >= 0 && mouth < (strict ? BROOD_MIN_MOUTH_DISTANCE : 3)) return false;
    return !strict || this.#aroundSum(x, y, i => counts.get(i) ?? 0) <= 1;
  }

  /**
   * Nearest free brood tile to (nearX, nearY), reachable from `ant` when given:
   * a well-spaced tile, or with `relaxed` (homing stray brood) any empty tile
   * off the food when no well-spaced one is left. The brood chore stays
   * strict so a moved larva is never itself misplaced.
   */
  findBroodTile(nearX, nearY, ant = null, relaxed = false, maxTempGap = Infinity, stage = 2) {
    const counts = this.#larvaTileCounts();
    const exitField = this.getNestExitField();
    const from = ant && this.world.isUndergroundTile(ant.x, ant.y) ? ant : null;
    const warmEnough = Number.isFinite(maxTempGap) ? (y) => this.broodTempGap(y, stage) <= maxTempGap : () => true;
    const strict = this.findChamberTile(nearX, nearY, (x, y) => warmEnough(y) && this.#isBroodSpot(x, y, counts, exitField, ant, true), null, from);
    if (strict || !relaxed) return strict;
    return this.findChamberTile(nearX, nearY, (x, y) => this.#isBroodSpot(x, y, counts, exitField, ant, false), null, from);
  }

  isBroodTileFree(x, y, ant = null, relaxed = false) {
    return this.isChamberTile(x, y)
      && this.#isBroodSpot(x, y, this.#larvaTileCounts(), this.getNestExitField(), ant, !relaxed);
  }

  /** Nearest (straight-line) misplaced larva within `radius` not claimed by another nurse. */
  findMisplacedLarva(x, y, radius, ant = null) {
    const counts = this.#larvaTileCounts();
    const exitField = this.getNestExitField();
    let best = null;
    let bestDistance = Infinity;
    for (const larva of this.larvae) {
      if (larva.carriedBy != null) continue;
      const stray = !this.isChamberTile(larva.x, larva.y);
      if (stray && !this.world.isUndergroundTile(larva.x, larva.y)) continue;
      const distance = Math.hypot(larva.x - x, larva.y - y);
      if (distance > radius || distance >= bestDistance) continue;
      if (this.isChoreTileClaimed(larva.x, larva.y, ant) || (!stray && !this.#isMisplacedLarva(larva, counts, exitField))) continue;
      best = larva;
      bestDistance = distance;
    }
    return best;
  }

  findLarvaToMoveAt(x, y) {
    if (!this.isChamberTile(x, y)) {
      // A stray larva lying in a tunnel is always worth carrying home.
      return this.larvae.find(larva => larva.carriedBy == null && larva.x === x && larva.y === y
        && this.world.isUndergroundTile(x, y)) ?? null;
    }
    const counts = this.#larvaTileCounts();
    const exitField = this.getNestExitField();
    return this.larvae.find(larva => larva.carriedBy == null && larva.x === x && larva.y === y
      && this.#isMisplacedLarva(larva, counts, exitField)) ?? null;
  }

  findCarriedLarva(ant) {
    return this.larvae.find(larva => larva.carriedBy === ant.id) ?? null;
  }

  pickUpLarva(ant, larva, destination, maxTempGap = Infinity) {
    larva.carriedBy = ant.id;
    larva.x = ant.x;
    larva.y = ant.y;
    ant.carrying = { type: 'larva', targetX: destination.x, targetY: destination.y, ticks: 0 };
    if (Number.isFinite(maxTempGap)) ant.carrying.maxTempGap = maxTempGap;
    ant.carryingType = 'larva';
    ant.nestTask = null;
    this.#claimChoreTile(ant, destination.x, destination.y);
  }

  putDownLarva(ant, larva) {
    if (larva) {
      delete larva.carriedBy;
      larva.x = ant.x;
      larva.y = ant.y;
    }
    ant.carrying = null;
    ant.carryingType = 'none';
  }

  // Carried larvae ride with their nurse; a larva whose carrier died or
  // dropped it stays where it was (the brood update re-homes it if that is
  // not a chamber tile).
  #syncCarriedLarvae() {
    let carriers = null;
    for (const larva of this.larvae) {
      if (larva.carriedBy == null) continue;
      if (!carriers) {
        carriers = new Map();
        for (const ant of this.ants) {
          if (ant.alive && ant.carrying?.type === 'larva') carriers.set(ant.id, ant);
        }
      }
      const carrier = carriers.get(larva.carriedBy);
      if (!carrier) {
        delete larva.carriedBy;
        continue;
      }
      larva.x = carrier.x;
      larva.y = carrier.y;
    }
  }

  #foodDensity(x, y) {
    return this.#storageStack(x, y) + this.#aroundSum(x, y, i => this._nestFoodTiles.get(i) ?? 0);
  }

  /**
   * Nearest storage tile within `radius` whose 3×3 pellet count is at least
   * `minDensity` and that no other ant is already thinning. Returns
   * { x, y, density } or null.
   */
  findCrowdedFoodTile(x, y, radius, minDensity, ant = null) {
    const width = this.world.width;
    let best = null;
    let bestDistance = radius * radius;
    for (const idx of this._nestFoodTiles.keys()) {
      const tx = idx % width;
      const ty = (idx - tx) / width;
      const distance = (tx - x) ** 2 + (ty - y) ** 2;
      if (distance > bestDistance || (best && distance === bestDistance)) continue;
      if (this.isChoreTileClaimed(tx, ty, ant)) continue;
      const density = this.#foodDensity(tx, ty);
      if (density < minDensity) continue;
      best = { x: tx, y: ty, density };
      bestDistance = distance;
    }
    return best;
  }

  /**
   * Nearest empty storage tile to (x, y) whose 3×3 pellet count is at most
   * half of `sourceDensity`, off the brood, the queen and the mouths.
   * Reachable from `ant` when given.
   */
  findFoodSpreadTile(x, y, sourceDensity, ant = null) {
    const counts = this.#larvaTileCounts();
    const exitField = this.getNestExitField();
    const maxDensity = Math.floor(sourceDensity / 2);
    const from = ant && this.world.isUndergroundTile(ant.x, ant.y) ? ant : null;
    return this.findChamberTile(x, y, (tx, ty) => {
      if (this.#storageStack(tx, ty) > 0 || this.#reservedSlots(tx, ty) > 0) return false;
      if (counts.has(this.world.index(tx, ty)) || this.#isQueenTile(tx, ty)) return false;
      if (this.isChoreTileClaimed(tx, ty, ant)) return false;
      const mouth = exitField.distanceAt(tx, ty);
      if (mouth >= 0 && mouth < FOOD_MIN_MOUTH_DISTANCE) return false;
      return this.#foodDensity(tx, ty) <= maxDensity;
    }, null, from);
  }

  storageStackAt(x, y) {
    return this.world.inBounds(x, y) ? this.#storageStack(x, y) : 0;
  }

  foodDensityAt(x, y) {
    return this.world.inBounds(x, y) ? this.#foodDensity(x, y) : 0;
  }

  /**
   * Lifts the newest pellet off storage tile (x, y) for a store-keeper. The
   * food stays in foodStored while carried (held in the non-pellet ledger), so
   * moving it never looks like a store dip. Returns the nutrition lifted.
   */
  takeStoredPellet(ant, x, y, destination) {
    for (let i = this.nestFoodPellets.length - 1; i >= 0; i -= 1) {
      const pellet = this.nestFoodPellets[i];
      if (Math.round(pellet.x) !== x || Math.round(pellet.y) !== y) continue;
      this.nestFoodPellets.splice(i, 1);
      this.#changeStorageStack(x, y, -1);
      this.#applyNestCellFoodDelta(-pellet.amount, x, y);
      this._foodLedgerAdjustment += pellet.amount;
      ant.carrying = {
        type: 'stored-food', pelletNutrition: pellet.amount, targetX: destination.x, targetY: destination.y, ticks: 0,
      };
      ant.carryingType = 'food';
      ant.nestTask = null;
      this.#claimChoreTile(ant, destination.x, destination.y);
      return pellet.amount;
    }
    return 0;
  }

  /** Sets a store-keeper's carried pellet down on storage tile (x, y). */
  placeStoredPellet(ant, x, y) {
    const amount = ant.carrying?.type === 'stored-food' ? ant.carrying.pelletNutrition : 0;
    if (!(amount > 0)) {
      ant.carrying = null;
      ant.carryingType = 'none';
      return true;
    }
    if (!this.isFoodStorageAvailable(x, y)) return false;
    this.nestFoodPellets.push({ x, y, amount });
    this.#changeStorageStack(x, y, 1);
    this.#applyNestCellFoodDelta(amount, x, y);
    this._foodLedgerAdjustment -= amount;
    ant.carrying = null;
    ant.carryingType = 'none';
    return true;
  }

  /** Any storage tile with room near (x, y), off the brood: a carried pellet's fallback home. */
  findStoredPelletFallback(x, y, ant = null) {
    const counts = this.#larvaTileCounts();
    const from = ant && this.world.isUndergroundTile(ant.x, ant.y) ? ant : null;
    return this.findChamberTile(x, y, (tx, ty) => this.#freeDropSlots(tx, ty) > 0
      && !counts.has(this.world.index(tx, ty)) && !this.isChoreTileClaimed(tx, ty, ant), null, from);
  }

  /**
   * Removes every physical nest pellet (their tiles are being wiped, e.g. by
   * Clear World) while keeping the colony's stored food: the pellets'
   * nutrition moves into the non-pellet adjustment ledger, so
   * foodStored = virtual + pellet total + adjustment still holds.
   */
  discardNestFoodPellets() {
    this._foodLedgerAdjustment += this.getNestPelletNutritionTotal();
    this.nestFoodPellets = [];
    this._nestFoodTiles.clear();
  }

  /**
   * Moves every ant standing on an impassable tile (e.g. a tunnel that Clear
   * World filled back in) to a free spot in the starter nest. Returns the
   * number of ants moved.
   */
  relocateEntombedAnts() {
    let moved = 0;
    for (const ant of this.ants) {
      if (!ant.alive || this.world.isPassable(ant.x, ant.y)) continue;
      const point = this.#findSpawnPoint();
      ant.x = point.x;
      ant.y = point.y;
      moved += 1;
    }
    if (moved > 0) this.rebuildAntGridFromAnts();
    return moved;
  }


  storeFood(amount) {
    const dropPoint = this.getNestFoodDropPoint();
    this.depositPellet(amount, dropPoint.x, dropPoint.y);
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

  syncQueenPositionToNest(nestX = this.homeX, nestY = this.homeY) {
    const safeTile = this.findChamberTile(nestX - 3, nestY + 6);
    if (safeTile) Object.assign(this.queen, safeTile);
    this.queen.moveProgress = 0;
    this._queenTargetTile = null;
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

  #rebuildNestFoodTiles() {
    this._nestFoodTiles.clear();
    for (let i = 0; i < this.nestFoodPellets.length; i += 1) {
      const pellet = this.nestFoodPellets[i];
      if (pellet.amount > 0.0001) {
        this.#changeStorageStack(Math.round(pellet.x), Math.round(pellet.y), 1);
      }
    }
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
    return {
      id: this.id,
      homeX: this.homeX,
      homeY: this.homeY,
      workerColor: this.workerColor,
      soldierColor: this.soldierColor,
      foodStored: this.foodStored,
      virtualFoodStored: this._virtualFoodStored,
      virtualFoodInitial: this._virtualFoodInitial,
      foodLedgerAdjustment: this._foodLedgerAdjustment,
      births: this.births,
      deaths: this.deaths,
      deathsByCause: { ...this.deathsByCause },
      queenDeaths: this.queenDeaths,
      queenDeathsByCause: { ...this.queenDeathsByCause },
      queenSuccessions: this.queenSuccessions,
      queenHeirId: this.queenHeirId,
      breederSuccessions: this.breederSuccessions,
      updateCounter: this._updateCounter,
      // Queen drift (v0.89.0): her walk target and rest countdown.
      ...(this._queenTargetTile ? {
        queenTargetTile: { x: this._queenTargetTile.x, y: this._queenTargetTile.y },
      } : {}),
      queenTargetRecalcCounter: this._queenTargetRecalcCounter || 0,
      ...(!this.queen.alive && this._queenDeathCounter != null
        ? { queenSuccessionElapsedTicks: Math.max(0, this._updateCounter - this._queenDeathCounter) }
        : {}),
      // A zero larval cue is left out, so saves without the feedback keep their shape.
      queen: this.queen.larvalCue > 0 ? this.queen : { ...this.queen, larvalCue: undefined },
      larvae: this.larvae,
      // Crowding accumulators are behavioral substate carried across ticks (see
      // the ant-substate note below): both ramp slowly (+0.002/tick) and gate
      // population growth, so a reload that reset them to 0 would let a mature,
      // capacity-throttled colony lay at full rate for ~500 ticks — silently
      // undoing the nest-space cap (v0.54.0) and the brood-crowding brake.
      larvaeCrowding: this.larvaeCrowding,
      nestCrowding: this.nestCrowding,
      excavatedTiles: this.excavatedTiles,
      nestFoodPellets: this.nestFoodPellets,
      ...(this.trackIsolatedFood ? { trackIsolatedFood: true } : {}),
      ...(this.corpses.length ? { corpses: this.corpses.map(corpse => ({ ...corpse })) } : {}),
      ...(this._midden ? { midden: { x: this._midden.x, y: this._midden.y } } : {}),
      ...(this._exitScentMode && this._nestExitField?.scentSeeded
        ? { exitScent: this._nestExitField.serializeScent() } : {}),
      workAllocation: this.workAllocation,
      casteAllocation: this.casteAllocation,
      ants: this.ants.map((ant) => ({
        id: ant.id,
        colonyId: ant.colonyId,
        x: ant.x,
        y: ant.y,
        dir: ant.dir,
        hunger: ant.hunger,
        health: ant.health,
        // A copy: cargo is mutated in place (drop points, haul timers), and a
        // snapshot that shared it with the live ant would change after saving.
        carrying: ant.carrying ? structuredClone(ant.carrying) : ant.carrying,
        carryingType: ant.carryingType,
        baseColor: ant.baseColor,
        originalBaseColor: ant.originalBaseColor,
        role: ant.role,
        state: ant.state,
        stepCounter: ant.stepCounter,
        nurseIdleUntil: ant._nurseIdleUntil,
        // Drafted-defender deadline (combat alarm); lost on load, a restored
        // run drafted different defenders than the run it came from.
        defenderUntil: ant._defenderUntil,
        age: ant.age,
        maxAge: ant.maxAge,
        agingRate: ant.agingRate,
        alive: ant.alive,
        workFocus: ant.workFocus,
        // Behavioral substate that update() carries across ticks. Required for
        // deterministic save/load: without it, reloaded ants resume from
        // constructor defaults (fresh random heading, re-scatter, etc.) and the
        // colony's future silently diverges from an uninterrupted run.
        // Note: _ticksSinceOnTrail/_lastNestEatTick are ±Infinity sentinels that
        // JSON coerces to null; fromSerialized restores the defaults for those.
        theta: ant.theta,
        prevTurn: ant.prevTurn,
        turnSign: ant.turnSign,
        lastTrailDir: ant._lastTrailDir,
        ticksSinceOnTrail: ant._ticksSinceOnTrail,
        nestDepartureDelay: ant._nestDepartureDelay,
        hasInitiallyScattered: ant._hasInitiallyScattered,
        failedSurfaceFoodSearchTicks: ant.failedSurfaceFoodSearchTicks,
        lastNestEatTick: ant._lastNestEatTick,
        ...(ant.bodySize !== 1 ? { bodySize: ant.bodySize } : {}),
        ...(ant.raiding ? { raiding: true } : {}),
        ...(ant._recoveringInNest ? { recoveringInNest: true } : {}),
        ...(ant._broodReversion ? { broodReversion: true } : {}),
        ...(ant.fieldMeal ? { fieldMeal: ant.fieldMeal } : {}),
        ...(ant.pursuit ? { pursuit: { ...ant.pursuit } } : {}),
        ...(ant._feedHoldLeft > 0 ? { feedHold: [ant._feedHoldLeft, ant._feedPartnerX, ant._feedPartnerY] } : {}),
        ...(ant._feedCooldown > 0 ? { feedCooldown: ant._feedCooldown } : {}),
        ...(ant._larvalCueTicks > 0 ? { larvalCueTicks: ant._larvalCueTicks } : {}),
        ...(ant._enemyContact > 0 ? { enemyContact: ant._enemyContact } : {}),
        ...(Number.isFinite(ant._recruitBudget) ? { recruitBudget: ant._recruitBudget } : {}),
        ...(ant.nestTask ? { nestTask: { ...ant.nestTask } } : {}),
        ...(ant.digFront ? { digFront: { x: ant.digFront.x, y: ant.digFront.y } } : {}),
      })),
    };
  }

  static fromSerialized(world, rng, data) {
    const colony = new Colony(world, rng, 0, {
      id: data.id,
      homeX: data.homeX,
      homeY: data.homeY,
      workerColor: data.workerColor,
      soldierColor: data.soldierColor,
    });
    colony.foodStored = data.foodStored;
    colony._virtualFoodStored = Number.isFinite(data.virtualFoodStored) ? data.virtualFoodStored : 0;
    colony._virtualFoodInitial = Number.isFinite(data.virtualFoodInitial)
      ? data.virtualFoodInitial
      : colony._virtualFoodStored;
    colony.births = data.births;
    colony.deaths = data.deaths;
    if (data.deathsByCause) {
      colony.deathsByCause.starvation = data.deathsByCause.starvation || 0;
      colony.deathsByCause.oldAge = data.deathsByCause.oldAge || 0;
      colony.deathsByCause.hazard = data.deathsByCause.hazard || 0;
      colony.deathsByCause.combat = data.deathsByCause.combat || 0;
      colony.deathsByCause.predation = data.deathsByCause.predation || 0;
      colony.deathsByCause.other = data.deathsByCause.other || 0;
    }
    colony.queenDeaths = data.queenDeaths || 0;
    colony.queenSuccessions = data.queenSuccessions || 0;
    colony.queenHeirId = typeof data.queenHeirId === 'string' ? data.queenHeirId : null;
    colony.breederSuccessions = data.breederSuccessions || 0;
    colony.queenDeathsByCause = {
      starvation: data.queenDeathsByCause?.starvation || 0,
      oldAge: data.queenDeathsByCause?.oldAge || 0,
      other: data.queenDeathsByCause?.other || 0,
    };
    colony.queen = { ...colony.queen, ...(data.queen || {}) };
    if (!Number.isFinite(colony.queen.age) || colony.queen.age < 0) colony.queen.age = 0;
    const successionElapsedTicks = Number.isFinite(data.queenSuccessionElapsedTicks)
      ? Math.max(0, Math.floor(data.queenSuccessionElapsedTicks))
      : null;
    // The update counter phases periodic work (entrance pheromone every 5
    // ticks); restoring it keeps a reloaded run in step with an uninterrupted one.
    colony._updateCounter = Number.isInteger(data.updateCounter) && data.updateCounter >= 0
      ? data.updateCounter
      : 0;
    colony._queenTargetTile = Number.isInteger(data.queenTargetTile?.x) && Number.isInteger(data.queenTargetTile?.y)
      ? { x: data.queenTargetTile.x, y: data.queenTargetTile.y }
      : null;
    colony._queenTargetRecalcCounter = Number.isInteger(data.queenTargetRecalcCounter) && data.queenTargetRecalcCounter >= 0
      ? data.queenTargetRecalcCounter
      : 0;
    colony._queenDeathCounter = !colony.queen.alive && successionElapsedTicks != null
      ? colony._updateCounter - successionElapsedTicks
      : null;
    if (!Number.isFinite(colony.queen.x) || !Number.isFinite(colony.queen.y)) {
      colony.syncQueenPositionToNest(colony.homeX, colony.homeY);
    }
    if (!Number.isFinite(colony.queen.moveProgress)) colony.queen.moveProgress = 0;
    if (!Number.isFinite(colony.queen.larvalCue)) colony.queen.larvalCue = 0;
    if (!Number.isFinite(colony.queen.broodGestationProgress)) colony.queen.broodGestationProgress = 0;
    if (typeof colony.queen.foodCourierAntId !== 'string') colony.queen.foodCourierAntId = null;
    if (typeof colony.queen.foodCourierAntId2 !== 'string') colony.queen.foodCourierAntId2 = null;
    colony.larvae = Array.isArray(data.larvae)
      ? data.larvae.filter((larva) => larva && Number.isFinite(larva.stage) && Number.isFinite(larva.progress))
      : [];
    colony.excavatedTiles = data.excavatedTiles || 0;
    colony.corpses = Array.isArray(data.corpses) ? data.corpses.filter(corpse => corpse
      && typeof corpse.id === 'string' && Number.isFinite(corpse.expiresAt)
      && Number.isInteger(corpse.x) && Number.isInteger(corpse.y) && world.inBounds(corpse.x, corpse.y)) : [];
    if (Number.isInteger(data.midden?.x) && Number.isInteger(data.midden?.y)) {
      colony._midden = { x: data.midden.x, y: data.midden.y };
    }
    // Restore the crowding accumulators (clamped to [0,1]); missing/invalid → 0,
    // matching a fresh colony. See the serialize() note.
    colony.larvaeCrowding = Number.isFinite(data.larvaeCrowding)
      ? Math.max(0, Math.min(1, data.larvaeCrowding)) : 0;
    colony.nestCrowding = Number.isFinite(data.nestCrowding)
      ? Math.max(0, Math.min(1, data.nestCrowding)) : 0;
    colony.trackIsolatedFood = data.trackIsolatedFood === true;
    colony.nestFoodPellets = Array.isArray(data.nestFoodPellets)
      ? data.nestFoodPellets
        .map((pellet) => {
          const amount = Number.isFinite(pellet?.amount)
            ? pellet.amount
            : (Number.isFinite(pellet?.nutrition) ? pellet.nutrition : NaN);
          return { x: pellet?.x, y: pellet?.y, amount };
        })
        .filter((pellet) => Number.isFinite(pellet.x) && Number.isFinite(pellet.y) && Number.isFinite(pellet.amount) && pellet.amount > 0)
      : [];
    colony._foodLedgerAdjustment = Number.isFinite(data.foodLedgerAdjustment)
      ? data.foodLedgerAdjustment
      : colony.foodStored - colony._virtualFoodStored - colony.getNestPelletNutritionTotal();
    colony.#rebuildNestFoodTiles();
    colony.setWorkAllocation(data.workAllocation || colony.workAllocation);
    colony.setCasteAllocation(data.casteAllocation || colony.casteAllocation);
    colony.ants = (Array.isArray(data.ants) ? data.ants : []).map((a) => {
      const ant = new Ant(a.x, a.y, rng, a.role || 'worker');
      ant.id = a.id || ant.id;
      ant.colonyId = a.colonyId || colony.id;
      // The constructor derived this from its own throwaway random id; the
      // restored id must drive it or a reloaded run diverges from an
      // uninterrupted one (each ant returns to the nest on a different tick).
      ant.surfaceSearchMissThresholdOffsetTicks = Ant.missThresholdOffsetFromId(ant.id);
      ant.dir = a.dir;
      ant.hunger = a.hunger ?? ant.hunger;
      ant.health = a.health ?? ant.health;
      ant.carrying = a.carrying;
      ant.carryingType = a.carryingType || (a.carrying?.type === 'food' ? 'food' : 'none');
      const defaultBaseColor = colony.getAntBaseColor(ant.role);
      const soldierBaseColor = Ant.getLegacySoldierBaseColor();
      const serializedBaseColor = typeof a.baseColor === 'string' ? a.baseColor : null;
      const serializedOriginalBaseColor = typeof a.originalBaseColor === 'string' ? a.originalBaseColor : null;

      ant.originalBaseColor = serializedOriginalBaseColor || defaultBaseColor;
      ant.baseColor = serializedBaseColor || ant.originalBaseColor;

      // Migration guard: older saves could persist legacy soldier-red despite canonical colony color.
      if (colony.id === 'black' && ant.originalBaseColor === soldierBaseColor) {
        ant.originalBaseColor = defaultBaseColor;
      }
      if (colony.id === 'black' && ant.baseColor === soldierBaseColor) {
        ant.baseColor = ant.originalBaseColor;
      }
      // Migration guard: soldiers were purple / light red before v0.62.0.
      if (RETIRED_SOLDIER_COLORS.includes(ant.originalBaseColor)) ant.originalBaseColor = defaultBaseColor;
      if (RETIRED_SOLDIER_COLORS.includes(ant.baseColor)) ant.baseColor = ant.originalBaseColor;

      ant.state = a.state || ant.state;
      // Saves from before v0.119.0 have no size and load at 1.
      if (Number.isFinite(a.bodySize) && a.bodySize > 0 && a.bodySize <= 1) ant.bodySize = a.bodySize;
      ant.raiding = a.raiding === true;
      ant._recoveringInNest = a.recoveringInNest === true;
      ant.digFront = Number.isInteger(a.digFront?.x) && Number.isInteger(a.digFront?.y)
        ? { x: a.digFront.x, y: a.digFront.y } : null;
      ant._broodReversion = a.broodReversion === true;
      ant.fieldMeal = a.fieldMeal === 'recover' || a.fieldMeal === 'pickup' ? a.fieldMeal : null;
      if (typeof a.pursuit?.targetId === 'string' && Number.isFinite(a.pursuit.until)) {
        ant.pursuit = { ...a.pursuit };
      }
      if (Array.isArray(a.feedHold) && Number.isFinite(a.feedHold[0]) && a.feedHold[0] > 0) {
        [ant._feedHoldLeft, ant._feedPartnerX, ant._feedPartnerY] = a.feedHold;
      }
      if (Number.isFinite(a.feedCooldown) && a.feedCooldown > 0) ant._feedCooldown = a.feedCooldown;
      ant._larvalCueTicks = Number.isInteger(a.larvalCueTicks) && a.larvalCueTicks > 0 ? a.larvalCueTicks : 0;
      ant._enemyContact = Number.isFinite(a.enemyContact) ? Math.max(0, Math.min(1, a.enemyContact)) : 0;
      ant.stepCounter = a.stepCounter || 0;
      ant._nurseIdleUntil = Number.isFinite(a.nurseIdleUntil) ? a.nurseIdleUntil : 0;
      if (Number.isFinite(a.defenderUntil)) ant._defenderUntil = a.defenderUntil;
      ant.age = a.age || 0;
      if (a.maxAge) ant.maxAge = a.maxAge;
      if (Number.isFinite(a.agingRate) && a.agingRate > 0) ant.agingRate = a.agingRate;
      ant.alive = typeof a.alive === 'boolean' ? a.alive : ant.alive;
      ant.workFocus = (a.workFocus === 'dig' || a.workFocus === 'nurse' || a.workFocus === 'forage')
        ? a.workFocus
        : ant.workFocus;

      // Restore behavioral substate (see serialize()). Each guard falls back to
      // the constructor default for legacy saves that predate the field. The
      // two Infinity sentinels arrive as null after a JSON round-trip, so they
      // resolve to their defaults (which are exactly those sentinels).
      if (Number.isFinite(a.theta)) ant.theta = a.theta;
      if (Number.isFinite(a.prevTurn)) ant.prevTurn = a.prevTurn;
      if (a.turnSign === 1 || a.turnSign === -1) ant.turnSign = a.turnSign;
      if (Number.isInteger(a.lastTrailDir)) ant._lastTrailDir = a.lastTrailDir;
      ant._ticksSinceOnTrail = Number.isFinite(a.ticksSinceOnTrail) ? a.ticksSinceOnTrail : Infinity;
      if (Number.isFinite(a.nestDepartureDelay)) ant._nestDepartureDelay = a.nestDepartureDelay;
      if (typeof a.hasInitiallyScattered === 'boolean') ant._hasInitiallyScattered = a.hasInitiallyScattered;
      if (Number.isFinite(a.failedSurfaceFoodSearchTicks)) {
        ant.failedSurfaceFoodSearchTicks = a.failedSurfaceFoodSearchTicks;
      }
      ant._lastNestEatTick = Number.isFinite(a.lastNestEatTick) ? a.lastNestEatTick : -Infinity;
      if (Number.isFinite(a.recruitBudget)) ant._recruitBudget = a.recruitBudget;
      const task = a.nestTask;
      if (task && ['feed', 'larva', 'food', 'rest'].includes(task.kind) && Number.isInteger(task.x)
          && Number.isInteger(task.y) && Number.isFinite(task.until)) {
        ant.nestTask = { kind: task.kind, x: task.x, y: task.y, until: task.until };
        if (Number.isFinite(task.since)) ant.nestTask.since = task.since;
      }
      return ant;
    });
    // Lagged exit scent carries history, so restore it rather than re-seeding
    // the steady state; older saves (or malformed data) re-seed on first step.
    if (data.exitScent !== undefined && colony.#nestExitFieldInstance().loadScent(data.exitScent)) {
      colony._exitScentMode = true;
    }
    colony.rebuildAntGridFromAnts();
    return colony;
  }
}
