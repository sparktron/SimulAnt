// Brood: feeding, development, hatching, nest climate and nurse hauling.
import { TERRAIN } from '../world.js';
import { broodNestTemperature, broodDevelopmentFactor, broodStageOptimum } from '../WorldClock.js';
import { BASE_TICK_SECONDS, stepCrowding } from './constants.js';
import { reservedSlots, storageStack } from './food-store.js';
import { aroundSum, claimChoreTile, isQueenTile, larvaTileCounts } from './nest-tiles.js';
import { restoreQueenFromHeir } from './queen.js';
import { hatchBodySize, spawnNearNest } from './spawn.js';

const HUNGRY_LARVA_PICKS = 8;
// A larva with this many larvae on its 8 neighbours is part of a pile.
const BROOD_CLUSTER_LIMIT = 3;
// Brood and spread food stay this many tunnel steps clear of an entrance mouth.
const BROOD_MIN_MOUTH_DISTANCE = 5;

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
export function broodReversionFocus(colony, ant, config) {
  const triggerTicks = config.nurseReversionUnderfedTicks ?? 40;
  if (!(triggerTicks > 0) || colony.getAccessibleStoredFood(ant.x, ant.y) <= 0 || colony.larvae.length === 0
      || !colony.world.isUndergroundTile(ant.x, ant.y)) {
    ant._broodReversion = false;
    return null;
  }
  if (colony.workerFocusFor(ant) === 'nurse') {
    ant._broodReversion = false;
    return null;
  }
  const radius = config.nurseBroodSensingRadius ?? 20;
  if (ant._broodReversion) {
    ant._broodReversion = broodWithin(colony, ant.x, ant.y, radius, 1);
  } else if (colony.larvae.some((larva) => (larva.malnourishmentTicks ?? 0) >= triggerTicks)) {
    ant._broodReversion = broodWithin(colony, ant.x, ant.y, radius, triggerTicks);
  }
  return ant._broodReversion ? 'nurse' : null;
}

// Any developing larva within walking distance `radius`, optionally only
// ones underfed for at least `minUnderfedTicks`.
function broodWithin(colony, x, y, radius, minUnderfedTicks) {
  for (const larva of colony.larvae) {
    if (!broodFeeds(colony, larva) || (larva.malnourishmentTicks ?? 0) < minUnderfedTicks) continue;
    if (larva.carriedBy != null || !colony.isChamberTile(larva.x, larva.y)) continue;
    // Walking distance is never shorter than the straight line: skip far
    // larvae before building (and evicting) a destination field.
    if (Math.hypot(larva.x - x, larva.y - y) > radius) continue;
    const distance = colony.getNestDestinationField(larva.x, larva.y).distanceAt(x, y);
    if (distance >= 0 && distance <= radius) return true;
  }
  return false;
}

/*
    Updates existing brood independently of queen survival.

    Brood lifecycle:
    - Larvae consume food and progress through 4 stages
    - Stage 5 hatches into a live ant (respects antCap)
    - Hatch-ready brood waits without feeding while antCap is full
    - Starvation and oophagy continue after queen death

    Keeping colony phase independent lets surviving brood hatch into workers
    that may recover a queenless colony through succession.
*/
function broodFeeds(colony, larva) {
  return colony._larvalOnlyFeeding ? larva.stage === 2 || larva.stage === 3 : larva.stage <= 4;
}

export function updateBrood(colony, config) {
  const dt = config.tickSeconds || BASE_TICK_SECONDS;

  // Ensure larvae array matches brood count (for backwards compatibility with tests/saves)
  if (colony.larvae.length < colony.queen.brood) {
    const diff = colony.queen.brood - colony.larvae.length;
    for (let i = 0; i < diff; i += 1) {
      colony.larvae.push({ stage: 1, progress: 0 });
    }
  }

  if (colony.larvae.length === 0) return;

  const crowdingThreshold = config.larvaeCrowdingThreshold ?? 8;
  colony.larvaeCrowding = stepCrowding(colony.larvaeCrowding, colony.larvae.length > crowdingThreshold);
  const gestationSeconds = Math.max(dt, config.broodGestationSeconds ?? dt);
  const nutritionPerSecond = config.broodDevelopmentNutrition != null
    ? config.broodDevelopmentNutrition / gestationSeconds
    : (config.broodFoodDrainRate ?? 0);
  const stageSeconds = gestationSeconds / 4;

  const broodStarvationTicks = config.broodStarvationTicks ?? 600;
  const oophagyDelayTicks = config.oophagyDelayTicks ?? 120;
  // Capture the preceding tick's larval demand before mutating brood. In
  // stage-specific mode at most one nearby egg is recycled per tick.
  const hungryLarvae = colony._larvalOnlyFeeding
    ? colony.larvae.filter(l => broodFeeds(colony, l) && (l.malnourishmentTicks ?? 0) >= oophagyDelayTicks)
    : [];
  let recycledEgg = false;

  // Progress each larva through stages
  for (let i = colony.larvae.length - 1; i >= 0; i -= 1) {
    const larva = colony.larvae[i];

    // A mature hatchling can be retained while antCap is full. It no longer
    // feeds, starves, or develops; retry emergence every tick until capacity
    // opens or it can immediately replace a dead queen.
    if (larva.stage > 4) {
      tryHatchLarva(colony, i, config);
      continue;
    }

    if (larva.carriedBy == null && !colony.isChamberTile(larva.x, larva.y)) {
      // Off-chamber brood (fresh eggs of a queen in a tunnel, dropped or
      // loaded larvae) is a stray: nurses carry it back (findMisplacedLarva).
      // Only after strayLarvaTimeoutTicks with nobody carrying it does it
      // jump to a free brood tile, not one shared pile tile (v0.92.0).
      larva.strayTicks = (larva.strayTicks ?? 0) + 1;
      if (larva.x == null || larva.strayTicks > (config.strayLarvaTimeoutTicks ?? 300)) {
        const brood = colony.findBroodTile(colony.homeX + 4, colony.homeY + 6, null, true)
          ?? colony.findChamberTile(colony.homeX + 4, colony.homeY + 6);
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
    const climateFactor = colony._broodClimate && Number.isFinite(larva.y)
      ? broodDevelopmentFactor(colony.broodTempAt(larva.y), colony._broodClimate.config, broodStageOptimum(larva.stage, colony._broodClimate.config))
      : 1;
    const requestedProgress = Math.min(stageSeconds - larva.progress, dt * (1 - colony.larvaeCrowding * 0.4) * climateFactor);
    const requested = broodFeeds(colony, larva)
      ? Math.max(0, requestedProgress * nutritionPerSecond * (colony._larvalOnlyFeeding ? 2 : 1)) : 0;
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
    const recycle = colony._larvalOnlyFeeding
      ? !recycledEgg && hungryLarvae.some(l => Math.hypot(l.x - larva.x, l.y - larva.y) <= (config.nurseBroodSensingRadius ?? 20))
      : severelyUnderfed && larva.malnourishmentTicks >= oophagyDelayTicks;
    if (larva.stage === 1 && recycle) {
      recycledEgg = true;
      colony.larvae.splice(i, 1);
      colony.queen.brood -= 1;
      const invested = (larva.eggNutrition ?? 0) + (larva.nutritionEaten ?? 0) + (larva.nutrition ?? 0);
      const recycledNutrition = Math.min(config.oophagyRecycleNutrition ?? 5, invested);
      colony.foodStored += recycledNutrition;
      colony._foodLedgerAdjustment += recycledNutrition;
      continue;
    }

    // Starving larva dies — remove it and release the brood slot.
    if (larva.malnourishmentTicks >= broodStarvationTicks) {
      colony.larvae.splice(i, 1);
      colony.queen.brood -= 1;
      continue;
    }

    larva.progress += requestedProgress * feedRatio;

    if (larva.progress >= stageSeconds - 1e-9) {
      larva.progress -= stageSeconds;
      larva.stage += 1;
      if (colony._larvalOnlyFeeding && larva.stage === 4 && larva.nutrition > 0) {
        colony.foodStored += larva.nutrition;
        colony._foodLedgerAdjustment += larva.nutrition;
        larva.nutrition = 0;
      }

      // Stage 5 means time to hatch. If antCap is full, retain this mature
      // non-feeding hatchling and retry on later ticks.
      if (larva.stage > 4) {
        tryHatchLarva(colony, i, config);
      }
    }
  }
}

function tryHatchLarva(colony, index, config) {
  if (colony.queen.alive && colony.ants.length >= config.antCap) return false;

  const [larva] = colony.larvae.splice(index, 1);
  colony.queen.brood -= 1;
  colony.births += 1;

  if (!colony.queen.alive) {
    // A hatchling from the dead queen's own brood succeeds her immediately.
    // Unlike promotion of an existing worker, this does not require nest
    // capacity, a delay, or a royal-jelly payment.
    restoreQueenFromHeir(colony, 'brood', config);
  } else {
    const role = colony.selectHatchRole(config);
    const ant = spawnNearNest(colony, role);
    ant.bodySize = hatchBodySize(role, colony.births);
    if (colony.isChamberTile(larva.x, larva.y)) {
      ant.x = larva.x;
      ant.y = larva.y;
    }
    colony.ants.push(ant);
  }
  return true;
}

/**
 * A nurse's tending pass: relieves the crowding slowdown on brood growth.
 * (larvaeCrowding is count-based; the physical spreading of larvae is the
 * nurses' brood chore, see findMisplacedLarva / findBroodTile.)
 */
export function relieveBroodCrowding(colony) {
  if (colony.larvae.length <= 4) return;
  // Each nurse tending pass reduces crowding, accelerating brood development.
  colony.larvaeCrowding = Math.max(0, colony.larvaeCrowding - 0.05);
}

/**
 * Nearest hungry larva by walking distance (straight line from the surface).
 * With `ant`, larvae whose tile already has a ration on its way for every
 * hungry larva there are skipped, so nurses spread over the brood instead
 * of all fetching for the same nearest larva.
 */
export function findHungryLarva(colony, x, y, radius = 20, ant = null) {
  const underground = colony.world.isUndergroundTile(x, y);
  // Candidates in parallel arrays, visited nearest first with ties in larva
  // order: the order the old stable sort gave. Most calls stop after a few
  // candidates, so they are picked one at a time, and the rest are sorted
  // only if the walk goes past HUNGRY_LARVA_PICKS (v0.83.9).
  const candLarva = colony._larvaCandLarva ??= [];
  const candStraight = colony._larvaCandStraight ??= [];
  const candOrder = colony._larvaCandOrder ??= [];
  let n = 0;
  for (const larva of colony.larvae) {
    if (!broodFeeds(colony, larva) || (larva.nutrition ?? 0) >= 1 || larva.carriedBy != null
        || !colony.isChamberTile(larva.x, larva.y)) continue;
    const straight = Math.hypot(x - larva.x, y - larva.y);
    if (straight <= radius) {
      candLarva[n] = larva;
      candStraight[n] = straight;
      candOrder[n] = n;
      n += 1;
    }
  }
  let hungryPerTile = null;
  const own = ant ? ownFeedTarget(colony, ant) : -1;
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
      const idx = colony.world.index(larva.x, larva.y);
      const claims = (colony._feedClaims.get(idx) ?? 0) - (idx === own ? 1 : 0);
      if (claims > 0) {
        if (!hungryPerTile) {
          hungryPerTile = new Map();
          for (const other of colony.larvae) {
            if (!broodFeeds(colony, other) || (other.nutrition ?? 0) >= 1 || other.carriedBy != null
                || !colony.isChamberTile(other.x, other.y)) continue;
            const key = colony.world.index(other.x, other.y);
            hungryPerTile.set(key, (hungryPerTile.get(key) ?? 0) + 1);
          }
        }
        if (claims >= (hungryPerTile.get(idx) ?? 0)) continue;
      }
    }
    const distance = underground
      ? colony.getNestDestinationField(larva.x, larva.y).distanceAt(x, y)
      : straight;
    if (distance < 0 || distance > radius || distance >= best) continue;
    best = distance;
    target = larva;
  }
  return target;
}

function ownFeedTarget(colony, ant) {
  const cargo = ant.carrying;
  if (cargo?.type === 'brood-food' && Number.isInteger(cargo.targetX) && colony.world.inBounds(cargo.targetX, cargo.targetY)) {
    return colony.world.index(cargo.targetX, cargo.targetY);
  }
  const task = ant.nestTask;
  if (task?.kind === 'feed' && colony.world.inBounds(task.x, task.y)) return colony.world.index(task.x, task.y);
  return -1;
}

export function findHungryLarvaAt(colony, x, y) {
  return colony.larvae.find((larva) => larva.x === x
    && larva.y === y
    && larva.carriedBy == null
    && broodFeeds(colony, larva)
    && (larva.nutrition ?? 0) < 1
    && colony.isChamberTile(larva.x, larva.y)) ?? null;
}

// A larva a nurse should move: it shares its tile, lies on stored food or
// under the queen, sits by a mouth, or has BROOD_CLUSTER_LIMIT+ neighbours.
function isMisplacedLarva(colony, larva, counts, exitField) {
  const idx = colony.world.index(larva.x, larva.y);
  if ((counts.get(idx) ?? 0) > 1) return true;
  if (storageStack(colony, larva.x, larva.y) > 0 || isQueenTile(colony, larva.x, larva.y)) return true;
  const mouth = exitField.distanceAt(larva.x, larva.y);
  if (mouth >= 0 && mouth < BROOD_MIN_MOUTH_DISTANCE) return true;
  if (aroundSum(colony, larva.x, larva.y, i => counts.get(i) ?? 0) >= BROOD_CLUSTER_LIMIT) return true;
  return colony._broodClimate?.ownTrips === true && colony.isBroodTooHotOrCold(larva);
}

// ---- Brood temperature (P4, v0.107.0; docs/nest-temperature-design.md) ----
// A per-tick snapshot of the nest climate, or null when the feature is off.
// Temperature depends only on depth and the world clock, so it is cached
// per row for the tick.
export function setBroodClimate(colony, config) {
  if (!config?.broodTemperatureEnabled || !config.dayNightEnabled) {
    colony._broodClimate = null;
    return;
  }
  colony._broodClimate = {
    config,
    tick: colony.world.clockTick ?? 0,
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
export function broodTempAt(colony, y) {
  const climate = colony._broodClimate;
  let temp = climate.temps.get(y);
  if (temp === undefined) {
    temp = broodNestTemperature(climate.tick, y - colony.world.nestY, climate.config);
    climate.temps.set(y, temp);
  }
  return temp;
}

/** °C between row y and the optimum for a brood stage (egg, larva or pupa); 0 when the feature is off. */
export function broodTempGap(colony, y, stage = 2) {
  if (!colony._broodClimate) return 0;
  return Math.abs(colony.broodTempAt(y) - broodStageOptimum(stage, colony._broodClimate.config));
}

// Rows holding chamber tiles, rebuilt when the terrain changes.
function chamberRows(colony) {
  const version = colony.world.terrainVersion;
  if (colony._chamberRowsVersion === version && colony._chamberRows) return colony._chamberRows;
  const rows = [];
  const { width, height } = colony.world;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (colony.world.terrain[colony.world.index(x, y)] === TERRAIN.CHAMBER) { rows.push(y); break; }
    }
  }
  colony._chamberRows = rows;
  colony._chamberRowsVersion = version;
  return rows;
}

/**
 * True when nurses should carry this larva for warmth or cool: a chamber
 * row within the chore radius is closer to the brood optimum by at least
 * the hysteresis. False when the feature or the moving is off.
 */
export function isBroodTooHotOrCold(colony, larva) {
  const climate = colony._broodClimate;
  if (!climate?.move || !Number.isFinite(larva.y)) return false;
  const limit = colony.broodTempGap(larva.y, larva.stage) - climate.hysteresis;
  if (limit < 0) return false;
  for (const row of chamberRows(colony)) {
    if (Math.abs(row - larva.y) <= climate.radius && colony.broodTempGap(row, larva.stage) <= limit) return true;
  }
  return false;
}

/**
 * The worst temperature gap a destination for this larva may have:
 * a move for warmth must gain the hysteresis; any other move (crowding)
 * may not lose more than it. Infinity when the feature is off.
 */
export function broodMoveGapLimit(colony, larva) {
  const climate = colony._broodClimate;
  if (!climate?.move || !Number.isFinite(larva.y)) return Infinity;
  const gap = colony.broodTempGap(larva.y, larva.stage);
  return colony.isBroodTooHotOrCold(larva) ? gap - climate.hysteresis : gap + climate.hysteresis;
}

/**
 * Gap limit to fall back on when no tile meets broodMoveGapLimit. Only
 * without own trips: there the larva is being moved for crowding, which
 * must still happen, so it may go anywhere no more than the hysteresis
 * worse. With own trips, null (a warmth move that finds no better row
 * does not happen).
 */
export function broodMoveFallbackGapLimit(colony, larva) {
  const climate = colony._broodClimate;
  if (!climate?.move || climate.ownTrips || !Number.isFinite(larva.y)) return null;
  const relaxed = colony.broodTempGap(larva.y, larva.stage) + climate.hysteresis;
  return relaxed > colony.broodMoveGapLimit(larva) ? relaxed : null;
}

// Strict spots have at most one larva around them, so a placed larva is
// never itself misplaced and every move lowers the number of adjacent larva
// pairs (moves cannot cycle). The relaxed fallback only needs an empty tile.
function isBroodSpot(colony, x, y, counts, exitField, ant, strict) {
  if (counts.has(colony.world.index(x, y)) || storageStack(colony, x, y) > 0 || reservedSlots(colony, x, y) > 0) return false;
  if (isQueenTile(colony, x, y) || colony.isChoreTileClaimed(x, y, ant)) return false;
  const mouth = exitField.distanceAt(x, y);
  if (mouth >= 0 && mouth < (strict ? BROOD_MIN_MOUTH_DISTANCE : 3)) return false;
  return !strict || aroundSum(colony, x, y, i => counts.get(i) ?? 0) <= 1;
}

/**
 * Nearest free brood tile to (nearX, nearY), reachable from `ant` when given:
 * a well-spaced tile, or with `relaxed` (homing stray brood) any empty tile
 * off the food when no well-spaced one is left. The brood chore stays
 * strict so a moved larva is never itself misplaced.
 */
export function findBroodTile(colony, nearX, nearY, ant = null, relaxed = false, maxTempGap = Infinity, stage = 2) {
  const counts = larvaTileCounts(colony);
  const exitField = colony.getNestExitField();
  const from = ant && colony.world.isUndergroundTile(ant.x, ant.y) ? ant : null;
  const warmEnough = Number.isFinite(maxTempGap) ? (y) => colony.broodTempGap(y, stage) <= maxTempGap : () => true;
  const strict = colony.findChamberTile(nearX, nearY, (x, y) => warmEnough(y) && isBroodSpot(colony, x, y, counts, exitField, ant, true), null, from);
  if (strict || !relaxed) return strict;
  return colony.findChamberTile(nearX, nearY, (x, y) => isBroodSpot(colony, x, y, counts, exitField, ant, false), null, from);
}

export function isBroodTileFree(colony, x, y, ant = null, relaxed = false) {
  return colony.isChamberTile(x, y)
    && isBroodSpot(colony, x, y, larvaTileCounts(colony), colony.getNestExitField(), ant, !relaxed);
}

/** Nearest (straight-line) misplaced larva within `radius` not claimed by another nurse. */
export function findMisplacedLarva(colony, x, y, radius, ant = null) {
  const counts = larvaTileCounts(colony);
  const exitField = colony.getNestExitField();
  let best = null;
  let bestDistance = Infinity;
  for (const larva of colony.larvae) {
    if (larva.carriedBy != null) continue;
    const stray = !colony.isChamberTile(larva.x, larva.y);
    if (stray && !colony.world.isUndergroundTile(larva.x, larva.y)) continue;
    const distance = Math.hypot(larva.x - x, larva.y - y);
    if (distance > radius || distance >= bestDistance) continue;
    if (colony.isChoreTileClaimed(larva.x, larva.y, ant) || (!stray && !isMisplacedLarva(colony, larva, counts, exitField))) continue;
    best = larva;
    bestDistance = distance;
  }
  return best;
}

export function findLarvaToMoveAt(colony, x, y) {
  if (!colony.isChamberTile(x, y)) {
    // A stray larva lying in a tunnel is always worth carrying home.
    return colony.larvae.find(larva => larva.carriedBy == null && larva.x === x && larva.y === y
      && colony.world.isUndergroundTile(x, y)) ?? null;
  }
  const counts = larvaTileCounts(colony);
  const exitField = colony.getNestExitField();
  return colony.larvae.find(larva => larva.carriedBy == null && larva.x === x && larva.y === y
    && isMisplacedLarva(colony, larva, counts, exitField)) ?? null;
}

export function findCarriedLarva(colony, ant) {
  return colony.larvae.find(larva => larva.carriedBy === ant.id) ?? null;
}

export function pickUpLarva(colony, ant, larva, destination, maxTempGap = Infinity) {
  larva.carriedBy = ant.id;
  larva.x = ant.x;
  larva.y = ant.y;
  ant.carrying = { type: 'larva', targetX: destination.x, targetY: destination.y, ticks: 0 };
  if (Number.isFinite(maxTempGap)) ant.carrying.maxTempGap = maxTempGap;
  ant.carryingType = 'larva';
  ant.nestTask = null;
  claimChoreTile(colony, ant, destination.x, destination.y);
}

export function putDownLarva(colony, ant, larva) {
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
export function syncCarriedLarvae(colony) {
  let carriers = null;
  for (const larva of colony.larvae) {
    if (larva.carriedBy == null) continue;
    if (!carriers) {
      carriers = new Map();
      for (const ant of colony.ants) {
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
