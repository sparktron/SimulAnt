// The queen: laying, larval cue, survival, succession, couriers and her walk.
import { stepCrowding } from './constants.js';

// Queens start senescing at the same fraction of life as workers (vitals.js).
const QUEEN_SENESCENCE_START_FRACTION = 0.8;
// Larval cue (P1, docs/larval-feedback-design.md): the last feeding stage before
// pupation gives it off, a nurse holds it this many ticks after feeding such a
// larva, and passes it on within this distance of the queen (as feedQueen).
const LARVAL_CUE_STAGE = 3;
const LARVAL_CUE_CARRY_TICKS = 200;
const LARVAL_CUE_CONTACT_DISTANCE = 1.5;

export function updateQueenReproduction(colony, config) {
  // Egg laying follows the queen's own condition (health, how well-fed she
  // is) and how well her attendants can provision her from the nest stores
  // (queenProvisioningFactor). Her own hunger drains far too slowly to
  // register a famine, so before v0.70.0 she kept laying at full rate until
  // the store was exactly empty.
  //
  // A colony-wide stock-ratio taper (foodStored/foodStoreTarget) was tried
  // here through v0.52.x (including a "growth brake" income-trend variant)
  // and A/B'd out: a 20-seed confirmation found no effect on population or
  // extinction (see docs/starvation-collapse-rca-2026-06-02.md).
  const healthFraction = colony.queen.healthMax > 0
    ? Math.max(0, Math.min(1, colony.queen.health / colony.queen.healthMax))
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
    + colony.excavatedTiles / Math.max(1, config.nestSpaceTilesPerAnt ?? 40);
  colony.nestCrowding = stepCrowding(colony.nestCrowding, colony.ants.length > nestCapacity);
  const nestCrowdingBrake = Math.max(0.05, 1 - colony.nestCrowding);

  const minLayHealthFraction = config.queenLayingMinHealth ?? 0.2;
  const canLay = healthFraction >= minLayHealthFraction
    && colony.getAccessibleStoredFood() >= config.queenEggFoodCost;

  if (canLay) {
    const fedFraction = colony.queen.hunger / colony.queen.hungerMax;
    colony.queen.eggProgress += healthFraction * Math.min(1, fedFraction / 0.65)
      * nestCrowdingBrake * queenProvisioningFactor(colony, config) * larvalLayingFactor(colony, config);
    if (colony.queen.eggProgress >= config.queenEggTicks) {
      colony.queen.eggProgress = 0;
      // Keep physical pellet markers stable: they drive _nestFoodTiles and
      // therefore deterministic drop placement. The signed adjustment records
      // this non-pellet egg investment so the full food ledger still balances.
      colony.foodStored -= config.queenEggFoodCost;
      colony._foodLedgerAdjustment -= config.queenEggFoodCost;
      colony.queen.eggsLaid += 1;
      colony.queen.brood += 1;
      const eggHealthCost = config.queenEggHealthCost ?? 0;
      colony.queen.health = Math.max(0, colony.queen.health - eggHealthCost);
      // Add new larva at stage 1
      // Laid where the queen sits; nurses carry it to a free brood tile.
      const egg = { stage: 1, progress: 0, eggNutrition: config.queenEggFoodCost };
      if (colony.isChamberTile(colony.queen.x, colony.queen.y)) {
        egg.x = colony.queen.x;
        egg.y = colony.queen.y;
      }
      colony.larvae.push(egg);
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
function queenProvisioningFactor(colony, config) {
  const fullRatio = config.queenLayingStoreRatio ?? 1;
  if (!(fullRatio > 0)) return 1;
  const target = Math.max(1, colony.foodStoreTarget);
  return Math.max(0, Math.min(1, colony.getAccessibleStoredFood() / (target * fullRatio)));
}

/**
 * Larval feedback (P1): laying speed runs from `queenLarvalFloor` with no cue
 * to 1 + `queenLarvalBoost` at full cue. 1 when the feedback is off.
 */
function larvalLayingFactor(colony, config) {
  if (!config.queenLarvalFeedback) return 1;
  const floor = config.queenLarvalFloor ?? 0.6;
  const top = 1 + (config.queenLarvalBoost ?? 0.2);
  return floor + (top - floor) * Math.max(0, Math.min(1, colony.queen.larvalCue ?? 0));
}

/** Called by a nurse that has just fed `larva`: a late larva marks her with the cue. */
export function takeLarvalCue(colony, ant, larva, config) {
  if (config.queenLarvalFeedback && larva.stage === LARVAL_CUE_STAGE) {
    ant._larvalCueTicks = LARVAL_CUE_CARRY_TICKS;
  }
}

// Nurses still carrying the cue pass it to the queen on contact, once per
// larva fed. Her response fades over about queenLarvalCueTicks. Nothing here
// counts brood: with no nurse visiting, the queen senses nothing.
export function relayLarvalCue(colony, config) {
  if (!config.queenLarvalFeedback) return;
  const queen = colony.queen;
  queen.larvalCue = (queen.larvalCue ?? 0) * (1 - 1 / Math.max(1, config.queenLarvalCueTicks ?? 200));
  for (const ant of colony.ants) {
    if (!(ant._larvalCueTicks > 0)) continue;
    ant._larvalCueTicks -= 1;
    if (!ant.alive || !queen.alive
        || Math.hypot(ant.x - queen.x, ant.y - queen.y) > LARVAL_CUE_CONTACT_DISTANCE) continue;
    queen.larvalCue = Math.min(1, queen.larvalCue + (config.queenLarvalCueDose ?? 0.1));
    ant._larvalCueTicks = 0;
  }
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
export function updateQueenSurvival(colony, config) {
  if (!colony.queen.alive) return;
  const dt = config.tickSeconds || 1 / 30;
  colony.queen.hunger = Math.max(0, colony.queen.hunger - config.queenHungerDrain * dt);
  colony.queen.age = (colony.queen.age || 0) + 1;

  if (colony.queen.hunger <= 0) {
    colony.queen.health = Math.max(0, colony.queen.health - config.queenHealthDrainRate * dt);
  }
  const lifespan = config.queenLifespanTicks ?? 210000;
  if (lifespan > 0 && colony.isQueenSenescent(config)) {
    const window = lifespan * (1 - QUEEN_SENESCENCE_START_FRACTION);
    const ageFactor = (colony.queen.age - lifespan * QUEEN_SENESCENCE_START_FRACTION) / window;
    // Integral of 2·ageFactor/window over the window = 1 → healthMax lost by lifespan.
    colony.queen.health = Math.max(0, colony.queen.health - colony.queen.healthMax * 2 * ageFactor / window);
  }
  if (colony.queen.health <= 0) {
    // Same cause buckets as vitals.js deathCause(); 'other' is laying exhaustion.
    const cause = colony.queen.hunger <= 0 ? 'starvation'
      : (colony.isQueenSenescent(config) ? 'oldAge' : 'other');
    colony.queen.alive = false;
    colony.queenDeaths += 1;
    colony.queenDeathsByCause[cause] += 1;
    colony._queenDeathCounter = colony._updateCounter;
  }
}

export function isQueenSenescent(colony, config) {
  const lifespan = config?.queenLifespanTicks ?? 210000;
  return lifespan > 0 && (colony.queen.age || 0) > lifespan * QUEEN_SENESCENCE_START_FRACTION;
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
export function updateQueenSuccession(colony, config) {
  if (colony.queen.alive) return;
  if (colony._queenDeathCounter == null) colony._queenDeathCounter = colony._updateCounter;
  const elapsed = colony._updateCounter - colony._queenDeathCounter;
  const minHealth = colony.queen.healthMax * (config.queenSuccessionMinHealthFraction ?? 0.5);

  const breederDelay = config.queenSuccessionBreederDelayTicks ?? 30;
  const breederCost = config.queenSuccessionBreederFoodCost ?? 20;
  if (elapsed >= breederDelay && colony.getAccessibleStoredFood() >= breederCost) {
    const heirIdx = colony.ants.findIndex((ant) => ant.alive && !ant.inDuel && !ant.trappedBy && !ant.haulingPreyId && ant.role === 'breeder'
      && ant.health >= minHealth && colony.world.isUndergroundTile(ant.x, ant.y));
    if (heirIdx !== -1) {
      colony.consumeFromStore(breederCost);
      colony.ants.splice(heirIdx, 1);
      restoreQueenFromHeir(colony, 'breeder', config);
      return;
    }
  }

  if (elapsed < (config.queenSuccessionDelayTicks ?? 150)) return;
  const cost = config.queenSuccessionFoodCost ?? 60;
  if (colony.getAccessibleStoredFood() < cost) return; // can't afford the royal-jelly investment yet

  // An ant locked in a duel is not eligible: CombatSystem still holds it, so
  // promoting it would leave a ghost duelist that is later counted as a
  // combat death of an ant no longer in the colony.
  // v0.91.0: the heir is the eligible worker nearest the royal chamber by
  // walking distance, and it walks there before it takes the throne.
  const minHealthOk = (ant) => ant.alive && !ant.inDuel && !ant.trappedBy && !ant.haulingPreyId && ant.role === 'worker'
    && ant.health >= minHealth;
  let heir = colony.queenHeirId == null ? null : colony.ants.find((ant) => ant.id === colony.queenHeirId);
  if (heir && !minHealthOk(heir)) heir = null;
  if (!heir) {
    colony.queenHeirId = null;
    colony._queenHeirSince = colony._updateCounter;
    heir = pickWalkingHeir(colony, minHealthOk);
    if (!heir) {
      // Nobody can walk to the chamber (all on the surface): old behaviour,
      // the first eligible ant in array order succeeds on the spot.
      const idx = colony.ants.findIndex(minHealthOk);
      if (idx === -1) return; // no eligible heir; keep waiting
      colony.consumeFromStore(cost);
      colony.ants.splice(idx, 1);
      restoreQueenFromHeir(colony, 'worker', config);
      return;
    }
    colony.queenHeirId = heir.id;
  }
  const arrived = Math.hypot(heir.x - colony.queen.x, heir.y - colony.queen.y) <= 1.5;
  const timedOut = colony._updateCounter - (colony._queenHeirSince ?? colony._updateCounter)
    > (config.queenHeirWalkTimeoutTicks ?? 600);
  if (!arrived && !timedOut) return; // still walking
  // Consume the heir and the royal-jelly cost, then revive the queen.
  colony.consumeFromStore(cost);
  colony.ants.splice(colony.ants.indexOf(heir), 1);
  colony.queenHeirId = null;
  restoreQueenFromHeir(colony, 'worker', config);
}

function pickWalkingHeir(colony, eligible) {
  const field = colony.getNestDestinationField(Math.round(colony.queen.x), Math.round(colony.queen.y));
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < colony.ants.length; i += 1) {
    const ant = colony.ants[i];
    if (!eligible(ant) || ant.carrying || !colony.world.isUndergroundTile(ant.x, ant.y)) continue;
    const d = field.distanceAt(Math.round(ant.x), Math.round(ant.y));
    if (d >= 0 && d < bestDist) { best = ant; bestDist = d; }
  }
  return best;
}

// heirRole: 'brood' (dead queen's own hatchling), 'worker', or 'breeder'.
// A breeder was raised for the role (v0.78.0): she arrives fitter, fully fed
// and laying-ready — eggProgress starts at queenEggTicks, so the
// updateQueenReproduction call later this tick lays her first egg at once
// (if the store covers queenEggFoodCost). Worker and brood heirs arrive at
// queenSuccessionHeirHealthFraction / queenSuccessionHeirHungerFraction
// (v0.81.0; default 0.9/0.8 since v0.82.0, docs/worker-heir-restore-experiment.md)
// and start their egg cycle from zero. Laying speed scales with
// health × fedness, so the fitter heir is worth about +20 ants after a
// queen loss (+20.6 worker heirs, +18.0 brood heirs, at v0.81.0).
export function restoreQueenFromHeir(colony, heirRole = 'worker', config = null) {
  const breeder = heirRole === 'breeder';
  colony.queen.alive = true;
  colony.queen.health = colony.queen.healthMax * (breeder ? 0.9 : (config?.queenSuccessionHeirHealthFraction ?? 0.9));
  colony.queen.hunger = colony.queen.hungerMax * (breeder ? 1 : (config?.queenSuccessionHeirHungerFraction ?? 0.8));
  colony.queen.eggProgress = breeder ? (config?.queenEggTicks ?? 0) : 0;
  colony.queen.age = 0;
  colony.queen.larvalCue = 0;
  colony._queenDeathCounter = null;
  colony.queenHeirId = null;
  colony.queenSuccessions += 1;
  if (breeder) colony.breederSuccessions += 1;
}

export function updateQueenFoodRequest(colony, config) {
  if (!colony.queen.alive) return;

  const requestHealthThreshold = colony.queen.healthMax * (config.queenFoodRequestHealthThreshold ?? 0.5);
  const criticalHealthThreshold = colony.queen.healthMax * 0.25;
  const clearThreshold = colony.queen.healthMax * (config.queenFoodRequestClearThreshold ?? 0.8);
  const hungerWarningThreshold = colony.queen.hungerMax * (config.queenFoodRequestHungerThreshold ?? 0.2);

  const assigned1 = colony.ants.find((ant) => ant.id === colony.queen.foodCourierAntId && ant.alive && colony.canReachQueen(ant.x, ant.y));
  const assigned2 = colony.ants.find((ant) => ant.id === colony.queen.foodCourierAntId2 && ant.alive && colony.canReachQueen(ant.x, ant.y));
  const assignedCourierIds = new Set();
  if (assigned1) assignedCourierIds.add(assigned1.id);
  if (assigned2) assignedCourierIds.add(assigned2.id);

  // Clear assignments once the queen is both healthy and well-fed.
  if (colony.queen.health >= clearThreshold && colony.queen.hunger >= hungerWarningThreshold) {
    colony.queen.foodCourierAntId = null;
    colony.queen.foodCourierAntId2 = null;
    return;
  }

  // The queen's begging signal only carries a few tiles: only underground
  // workers inside it can answer (no colony-wide dispatch, v0.90.0).
  const beggingRadius = config.queenBeggingRadius ?? 8;
  const needsCourier = colony.queen.health < requestHealthThreshold
    || colony.queen.hunger < hungerWarningThreshold;

  // Primary slot: assign if empty and queen needs help.
  if (!assigned1 && needsCourier) {
    const nearest = colony.findNearestWorkerTo(colony.queen.x, colony.queen.y, assignedCourierIds, beggingRadius);
    colony.queen.foodCourierAntId = nearest?.id || null;
    if (nearest) assignedCourierIds.add(nearest.id);
  }

  // Secondary slot: escalate to a second courier when health is critical.
  const criticallyIll = colony.queen.health < criticalHealthThreshold;
  if (criticallyIll && !assigned2) {
    const nearest = colony.findNearestWorkerTo(colony.queen.x, colony.queen.y, assignedCourierIds, beggingRadius);
    colony.queen.foodCourierAntId2 = nearest?.id || null;
  } else if (!criticallyIll) {
    colony.queen.foodCourierAntId2 = null;
  }
}

export function findNearestWorkerTo(colony, x, y, excludedAntIds = new Set(), maxDistance = Number.POSITIVE_INFINITY) {
  let nearest = null;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < colony.ants.length; i += 1) {
    const ant = colony.ants[i];
    if (!ant.alive || ant.role !== 'worker' || excludedAntIds.has(ant.id)) continue;
    const d = Math.hypot(ant.x - x, ant.y - y);
    if (d > maxDistance || !colony.canReachQueen(ant.x, ant.y)) continue;
    if (d < best) {
      best = d;
      nearest = ant;
    }
  }
  return nearest;
}

export function isQueenHeirWalking(colony, antId) {
  return colony.queenHeirId != null && colony.queenHeirId === antId && !colony.queen.alive;
}

export function isQueenFoodCourier(colony, antId) {
  return (colony.queen.foodCourierAntId != null && colony.queen.foodCourierAntId === antId)
    || (colony.queen.foodCourierAntId2 != null && colony.queen.foodCourierAntId2 === antId);
}

export function countQueenFoodCouriers(colony) {
  // Count unique living ants that are assigned or already carrying a ration.
  // Nurses reserve sequentially during one colony tick, so including in-flight
  // carriers prevents every nurse from passing the same slot-count guard.
  const courierIds = new Set();
  for (let i = 0; i < colony.ants.length; i += 1) {
    const ant = colony.ants[i];
    if (!ant.alive) continue;
    if (ant.id === colony.queen.foodCourierAntId
        || ant.id === colony.queen.foodCourierAntId2
        || ant.carrying?.type === 'queen-food') {
      courierIds.add(ant.id);
    }
  }
  return courierIds.size;
}

export function getQueenFoodInFlightNutrition(colony) {
  let nutrition = 0;
  for (let i = 0; i < colony.ants.length; i += 1) {
    const ant = colony.ants[i];
    if (!ant.alive || ant.carrying?.type !== 'queen-food') continue;
    nutrition += Math.max(0, Number.isFinite(ant.carrying.pelletNutrition)
      ? ant.carrying.pelletNutrition
      : 0);
  }
  return nutrition;
}

export function getQueenFoodNutritionDeficit(colony, config) {
  if (!colony.queen?.alive) return 0;

  // Reserve only enough nutrition to end the active food request. Nurse
  // thresholds are included because they can initiate delivery independently
  // of the dedicated courier signal.
  const healthTargetFraction = Math.max(config.queenFoodRequestClearThreshold ?? 0.8, 0.6);
  const hungerTargetFraction = Math.min(1, Math.max(config.queenFoodRequestHungerThreshold ?? 0.2, 0.25) + 0.2);
  const hungerDeficit = Math.max(
    0,
    colony.queen.hungerMax * hungerTargetFraction - colony.queen.hunger,
  );
  const recoveryPerNutrition = config.queenHealthRecoveryPerNutrition ?? 0;
  const healthDeficit = recoveryPerNutrition > 0
    ? Math.max(0, colony.queen.healthMax * healthTargetFraction - colony.queen.health)
      / recoveryPerNutrition
    : 0;
  return Math.max(hungerDeficit, healthDeficit);
}

export function reserveQueenFoodRation(colony, amount, config, x, y) {
  const requested = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const remainingDeficit = Math.max(
    0,
    colony.getQueenFoodNutritionDeficit(config) - colony.getQueenFoodInFlightNutrition(),
  );
  const consumed = colony.consumeFromStore(Math.min(requested, remainingDeficit), x, y);
  return Math.max(0, consumed);
}

export function feedQueen(colony, nutrition, config) {
  const safeNutrition = Math.max(0, nutrition || 0);
  if (safeNutrition <= 0 || !colony.queen.alive) return 0;
  colony.queen.hunger = Math.min(colony.queen.hungerMax, colony.queen.hunger + safeNutrition);
  // Senescence is irreversible, as for workers: food no longer heals an old queen.
  const healthGain = colony.isQueenSenescent(config) ? 0
    : safeNutrition * (config.queenHealthRecoveryPerNutrition ?? 0);
  colony.queen.health = Math.min(colony.queen.healthMax, colony.queen.health + healthGain);
  return safeNutrition;
}

export function updateQueenPosition(colony, config) {
  if (!colony.isChamberTile(colony.queen.x, colony.queen.y)) {
    // Her tile is gone (collapse, terrain edit): put her back in a chamber.
    const chamber = colony.findChamberTile(colony.homeX - 3, colony.homeY + 6);
    if (chamber) Object.assign(colony.queen, chamber);
    colony._queenTargetTile = null;
    colony.queen.moveProgress = 0;
    return;
  }
  driftQueen(colony, config);
}

// A real queen is not a statue (v0.89.0): between rests she ambles a few
// steps around the royal chamber. She picks a chamber tile within
// queenDriftRadius of her usual spot, walks there one tile every
// queenDriftStepTicks, then rests queenDriftRestMinTicks..MaxTicks.
// She stays on chamber tiles and never leaves the royal area.
function driftQueen(colony, config) {
  const queen = colony.queen;
  const stepTicks = Math.max(1, Math.round(config.queenDriftStepTicks ?? 10));
  const restMin = Math.max(1, Math.round(config.queenDriftRestMinTicks ?? 60));
  const restMax = Math.max(restMin, Math.round(config.queenDriftRestMaxTicks ?? 150));
  const radius = Math.max(0, Math.round(config.queenDriftRadius ?? 2));
  const rest = () => restMin + colony.rng.int(restMax - restMin + 1);

  if (!colony._queenTargetTile) {
    if (colony._queenTargetRecalcCounter > 0) {
      colony._queenTargetRecalcCounter -= 1;
      return;
    }
    const anchor = radius > 0 ? colony.findChamberTile(colony.homeX - 3, colony.homeY + 6) : null;
    const span = radius * 2 + 1;
    const target = anchor && colony.findChamberTile(
      anchor.x + colony.rng.int(span) - radius,
      anchor.y + colony.rng.int(span) - radius,
      (x, y) => Math.max(Math.abs(x - anchor.x), Math.abs(y - anchor.y)) <= radius,
    );
    if (!target || (target.x === queen.x && target.y === queen.y)) {
      colony._queenTargetRecalcCounter = rest();
      return;
    }
    colony._queenTargetTile = target;
    queen.moveProgress = 0;
    return;
  }

  queen.moveProgress += 1;
  if (queen.moveProgress < stepTicks) return;
  queen.moveProgress = 0;
  const target = colony._queenTargetTile;
  const dx = Math.sign(target.x - queen.x);
  const dy = Math.sign(target.y - queen.y);
  let moved = false;
  for (const [sx, sy] of [[dx, dy], [dx, 0], [0, dy]]) {
    if ((sx || sy) && colony.isChamberTile(queen.x + sx, queen.y + sy)) {
      queen.x += sx;
      queen.y += sy;
      moved = true;
      break;
    }
  }
  if (!moved || (queen.x === target.x && queen.y === target.y)) {
    colony._queenTargetTile = null;
    colony._queenTargetRecalcCounter = rest();
  }
}

export function canReachQueen(colony, x, y) {
  return !colony.trackIsolatedFood
    || colony.getNestDestinationField(Math.round(colony.queen.x), Math.round(colony.queen.y)).distanceAt(Math.round(x), Math.round(y)) >= 0;
}

export function syncQueenPositionToNest(colony, nestX = colony.homeX, nestY = colony.homeY) {
  const safeTile = colony.findChamberTile(nestX - 3, nestY + 6);
  if (safeTile) Object.assign(colony.queen, safeTile);
  colony.queen.moveProgress = 0;
  colony._queenTargetTile = null;
}
