/*
    Worker/soldier movement-decision handlers — the terminal branches of the
    #decideAndMove dispatcher, extracted from ant.js (decideAndMove split, see
    docs/ant-decomposition-plan.md).

    Each function is one self-contained behavior the dispatcher commits to:
    soldier patrol, dirt hauling, food return, nest exit, pellet pickup, and the
    default forage-search. #decideAndMove keeps the guard ladder and the two
    non-terminal (fall-through) blocks; everything terminal lives here.

    Every handler returns an explicit { moved, allowFallback } action result.
    Completed local actions suppress fallback; failed movement attempts permit it.
*/

import { TERRAIN } from '../world.js';
import * as steering from './steering.js';
import * as navigation from './navigation.js';
import * as vitals from './vitals.js';
import { movementAction, STAY_ACTION } from './action-result.js';
import { depositCarrierTrail } from './trail.js';
import { takeHold, LARGE_PREY_DEFAULTS } from '../systems/LargePreySystem.js';
import { PREDATOR_DEFAULTS } from '../systems/PredatorSystem.js';
import { isForagingWeather } from '../WorldClock.js';

// Per-tick chance (scaled by enemySeekBias) that a fit, patrolling soldier
// sets off on a raid toward the rival nest. At bias 0.5 that is 1%/tick, so a
// soldier patrols ~3 sim-seconds on average before raiding.
const SOLDIER_RAID_START_RATE = 0.02;
// Enemy contact (v0.96.0): a per-ant 0..1 value that jumps to 1 on meeting a
// rival ant, rises when the ant smells the rival's food trail, and decays each
// tick. It scales the raid start chance between a small base factor (never met
// the enemy) and a boost factor (just met them), so raids follow real contact.
const CONTACT_TRAIL_THRESHOLD = 0.05;
const CONTACT_TRAIL_GAIN = 0.25;

function rivalFoodTrailAt(world, colony, index) {
  if (colony.id === 'red') return world.toFood[index];
  return world._rivalTrails?.food.values[index] ?? 0;
}

function updateEnemyContact(ant, world, colony, config, context) {
  let contact = (ant._enemyContact ?? 0) * (config.enemyContactDecay ?? 0.99);
  if (contact < 0.001) contact = 0;
  if (!context.inNest && rivalFoodTrailAt(world, colony, world.index(ant.x, ant.y)) > CONTACT_TRAIL_THRESHOLD) {
    contact = Math.min(1, contact + CONTACT_TRAIL_GAIN);
  }
  ant._enemyContact = contact;
  return contact;
}

// Soldiers sense enemies further away than workers.
const SOLDIER_SENSE_SCALE = 1.5;

export function combatAggression(colony, config) {
  return colony?.id === 'red' ? (config.redAggressionMultiplier ?? 2) : 1;
}

/**
 * Enemy sensing radius for an ant. enemySeekBias widens it for everyone, and
 * soldiers see further than workers.
 */
export function combatSenseRadiusFor(ant, config) {
  const base = config.combatSenseRadius ?? 6;
  const bias = config.enemySeekBias ?? 0;
  const roleScale = ant.role === 'soldier' ? SOLDIER_SENSE_SCALE : 1;
  return Math.max(1, Math.round(base * (1 + bias) * roleScale));
}

// Workers fight only when at least half fed. Soldiers live hungrier (they
// hover near 50% between nest feedings), so enemySeekBias lowers their gate:
// 50% at bias 0, 35% at 0.5, 20% at 1.
export function fightHungerFloor(ant, config) {
  const bias = ant.role === 'soldier' ? (config.enemySeekBias ?? 0) : 0;
  return ant.hungerMax * (0.5 - 0.3 * bias);
}

function isFitToFight(ant, config) {
  return !vitals.isLowHealth(ant) && ant.hunger >= fightHungerFloor(ant, config);
}

// Nearest living opponent on a surface tile within `radius`. Scans the
// opponent's ant list (bounded by population) rather than every tile in the
// radius, which keeps wide soldier sensing cheap. Ties keep list order, so the
// pick is deterministic. During the colony's ant loop it reads the colony's
// snapshot of opponent positions (same ants, same order) instead of the ant
// objects (v0.83.8).
function findNearestEnemy(ant, world, opponent, radius, trackedId, snapshot = null) {
  if (snapshot) return findNearestEnemyInSnapshot(ant, world, snapshot, radius, trackedId);
  let target = null;
  let bestDistance = radius * radius + 1;
  for (const enemy of opponent.ants) {
    if (!enemy.alive) continue;
    const dx = enemy.x - ant.x;
    const dy = enemy.y - ant.y;
    const distance = dx * dx + dy * dy;
    if (distance > radius * radius) continue;
    if (enemy.y > world.nestY || world.isUndergroundTile(enemy.x, enemy.y)) continue;
    if (enemy.id === trackedId) return { target: enemy, distance };
    if (distance < bestDistance) {
      target = enemy;
      bestDistance = distance;
    }
  }
  return target ? { target, distance: bestDistance } : null;
}

function findNearestEnemyInSnapshot(ant, world, snapshot, radius, trackedId) {
  const { n, xs, ys, ants } = snapshot;
  const ax = ant.x;
  const ay = ant.y;
  const r2 = radius * radius;
  const nestY = world.nestY;
  let target = null;
  let bestDistance = r2 + 1;
  for (let i = 0; i < n; i += 1) {
    const ex = xs[i];
    const ey = ys[i];
    const dx = ex - ax;
    const dy = ey - ay;
    const distance = dx * dx + dy * dy;
    if (distance > r2) continue;
    if (ey > nestY || world.isUndergroundTile(ex, ey)) continue;
    const enemy = ants[i];
    if (enemy.id === trackedId) return { target: enemy, distance };
    if (distance < bestDistance) {
      target = enemy;
      bestDistance = distance;
    }
  }
  return target ? { target, distance: bestDistance } : null;
}

// Ants interrupt ordinary work only for locally sensed opponents. Cargo,
// couriers, nest work, and recovery keep their existing priorities. Soldiers
// always commit to a sensed enemy; foragers roll the engage chance.
export function seekFight(ant, world, colony, rng, config, context) {
  const opponent = colony.opponentColony;
  if (!opponent || context.inNest
      || ant.carrying?.type || colony.isQueenFoodCourier(ant.id)
      || (ant.role !== 'soldier' && (ant.role !== 'worker' || ant.workFocus !== 'forage'))
      || !isFitToFight(ant, config)
      || !(config.combatEngageChance > 0)) {
    ant.pursuit = null;
    return null;
  }

  const found = findNearestEnemy(ant, world, opponent, combatSenseRadiusFor(ant, config), ant.pursuit?.targetId,
    colony.opponentSnapshot?.() ?? null);
  if (!found) {
    ant.pursuit = null;
    return null;
  }

  ant._enemyContact = 1;
  const now = ant.stepCounter;
  if (ant.pursuit?.targetId !== found.target.id || now >= (ant.pursuit.retryAt ?? Infinity)) {
    const committed = ant.role === 'soldier' || rng.chance(Math.min(1,
      config.combatEngageChance * combatAggression(colony, config)));
    const until = now + (config.combatPursuitTicks ?? 30);
    ant.pursuit = {
      targetId: found.target.id,
      until: committed ? until : now,
      retryAt: committed ? until + (config.combatPursuitCooldownTicks ?? 30) : null,
    };
  }
  if (now >= ant.pursuit.until) return null;

  ant.state = 'SEEK_FIGHT';
  // Stay on an opponent's tile so collision resolution can engage this pair.
  if (found.distance === 0) return STAY_ACTION;
  const moved = steering.moveToward(ant, world, found.target.x, found.target.y, rng);
  return { moved, allowFallback: false };
}

/**
 * Workers near a fresh fight bolt away for a few ticks (v0.93.0): two quick
 * steps away from the alarm, then a cooldown so the same alarm cannot pin the
 * ant. Soldiers answer alarms instead; ants in the nest never panic.
 */
export function panicDash(ant, world, rng, config, context) {
  if (ant.role !== 'worker' || context.inNest || config.enablePheromones === false) return null;
  const radius = config.combatPanicRadius ?? 3;
  if (!(radius > 0)) return null;
  if (ant._panicUntil > ant.stepCounter) {
    const from = ant._panicFrom;
    if (!from) return null;
    const dx = ant.x - from.x;
    const dy = ant.y - from.y;
    const ux = dx === 0 && dy === 0 ? 1 : Math.sign(dx);
    const uy = dx === 0 && dy === 0 ? 0 : Math.sign(dy);
    const tx = Math.max(0, Math.min(world.width - 1, ant.x + ux * 6));
    const ty = Math.max(0, Math.min(world.height - 1, ant.y + uy * 6));
    ant.state = 'PANIC';
    let moved = steering.moveToward(ant, world, tx, ty, rng);
    if (moved) moved = steering.moveToward(ant, world, tx, ty, rng) || moved;
    return { moved, allowFallback: false };
  }
  if (!world.combatAlarms.length || ant._panicCooldownUntil > ant.stepCounter) return null;
  let nearest = null;
  let best = radius;
  for (const signal of world.combatAlarms) {
    const d = Math.hypot(ant.x - signal.x, ant.y - signal.y);
    if (d < best) { best = d; nearest = signal; }
  }
  if (!nearest) return null;
  ant._panicFrom = { x: nearest.x, y: nearest.y };
  ant._panicUntil = ant.stepCounter + (config.combatPanicTicks ?? 4);
  ant._panicCooldownUntil = ant._panicUntil + (config.combatPanicCooldownTicks ?? 20);
  return panicDash(ant, world, rng, config, context);
}

/**
 * Soldier behavior when no enemy is in sight: patrol home, or — driven by
 * enemySeekBias — march on the rival nest to hunt there. A raid lasts until
 * the soldier gets hungry or hurt, then it returns to patrol (which walks it
 * home to eat).
 */
export function soldierDuty(ant, world, colony, rng, config, context) {
  const opponent = colony.opponentColony;
  if (!context.inNest && config.enablePheromones !== false
      && config.combatEngageChance > 0 && isFitToFight(ant, config)) {
    let alarm = null;
    let bestDistance = combatSenseRadiusFor(ant, config) * 1.5;
    for (const signal of world.combatAlarms) {
      const distance = Math.hypot(ant.x - signal.x, ant.y - signal.y);
      if (distance >= bestDistance) continue;
      bestDistance = distance;
      alarm = signal;
    }
    if (alarm) {
      ant.state = 'RESPOND_ALARM';
      return bestDistance > 0
        ? movementAction(steering.moveToward(ant, world, alarm.x, alarm.y, rng))
        : STAY_ACTION;
    }
  }
  const bias = config.enemySeekBias ?? 0;
  const contact = updateEnemyContact(ant, world, colony, config, context);
  if (!opponent || bias <= 0 || config.combatEngageChance <= 0 || !isFitToFight(ant, config)) {
    ant.raiding = false;
    return soldierPatrol(ant, world, colony, rng, config, context);
  }
  const base = config.combatRaidBaseFactor ?? 0.1;
  const boost = config.combatRaidContactBoost ?? 3;
  const contactFactor = base + (boost - base) * contact;
  if (!ant.raiding && !context.inNest && rng.chance(Math.min(1, bias * SOLDIER_RAID_START_RATE * contactFactor))) {
    ant.raiding = true;
  }
  if (!ant.raiding) return soldierPatrol(ant, world, colony, rng, config, context);
  return soldierRaid(ant, world, colony, rng, config, context, opponent);
}

function soldierRaid(ant, world, colony, rng, config, context, opponent) {
  ant.state = 'RAID';
  const rivalEntrance = opponent.nearestEntrance(ant.x, ant.y);
  const targetX = rivalEntrance?.x ?? opponent.homeX ?? ant.x;
  // Aim just above the rival mouth so raiders stay on the surface.
  const targetY = Math.max(0, (rivalEntrance?.y ?? world.nestY) - 2);
  const holdRadius = (config.nearEntranceScatterRadius ?? 6) + 5;
  let didMove = false;
  if (Math.hypot(ant.x - targetX, ant.y - targetY) > holdRadius) {
    didMove = steering.moveToward(ant, world, targetX, targetY, rng);
  }
  if (!didMove) {
    // Loiter around the rival nest, wandering until enemies come into view.
    steering.updateWanderHeading(ant, rng, world, config);
    didMove = steering.moveByPheromone(ant, world, rng, config, 'food', context.entrance, colony);
  }
  return movementAction(didMove);
}

export function soldierPatrol(ant, world, colony, rng, config, context) {
  let didMove = false;
  ant.state = 'PATROL';
  // Soldiers patrol the nest perimeter, depositing home pheromone near hazards
  if (context.entrance) {
    const distToNest = Math.hypot(ant.x - context.entrance.x, ant.y - context.entrance.y);
    const patrolRadius = config.nearEntranceScatterRadius + 5;
    if (distToNest > patrolRadius) {
      didMove = steering.moveToward(ant, world, context.entrance.x, context.entrance.y, rng);
    } else {
      didMove = steering.moveByPheromone(ant, world, rng, config, 'home', context.entrance, colony);
    }
  }
  if (!didMove) {
    // Phase 3: soldier food-channel fallback is a wandering context.
    // Advance theta so headingContrib in #moveByPheromone steers it
    // with the same smoothness as worker FORAGE_SEARCH.
    steering.updateWanderHeading(ant, rng, world, config);
    didMove = steering.moveByPheromone(ant, world, rng, config, 'food', context.entrance, colony);
  }
  // Soldiers deposit home pheromone while patrolling
  if (didMove && ant.stepCounter % config.homeDepositIntervalTicks === 0 && config.enablePheromones !== false) {
    world.depositToHome(context.idx, config.depositHome * 0.5, config.pheromoneMaxClamp, colony.id);
  }
  return movementAction(didMove);
}

// A dirt hauler that cannot reach its rim spot drops the load where it is.
const DIRT_DROP_GIVE_UP_TICKS = 12;

/**
 * A surface tile on the mound's rim, 2–4 tiles up and out from the mouth,
 * where a hauler drops its load. Seeded, so the loads ring the hole the way
 * real ants build a crater mound. Null when no rim tile is open ground.
 */
function pickDirtDropTile(ant, world, entrance, rng) {
  const radius = Math.max(1, entrance.radius ?? 1);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // Upper half circle: from just above the left edge to just above the right.
    const angle = Math.PI * (1.08 + rng.range(0, 0.84));
    const distance = radius + 1 + rng.int(3);
    const x = Math.round(entrance.x + Math.cos(angle) * distance);
    const y = Math.round(entrance.y + Math.sin(angle) * distance);
    if (y >= entrance.y || !world.inBounds(x, y)) continue;
    if (world.terrain[world.index(x, y)] !== TERRAIN.GROUND) continue;
    return { x, y };
  }
  return null;
}

export function haulDirt(ant, world, colony, rng, config, context) {
  let didMove = false;
  ant.state = 'HAUL_DIRT';
  const cargo = ant.carrying;
  // Out of the hole: walk to a spot on the mound's rim and drop the load there.
  if (Number.isInteger(cargo.dropX) && ant.y <= cargo.mouthY) {
    cargo.dropTicks = (cargo.dropTicks ?? 0) + 1;
    const atDrop = Math.max(Math.abs(ant.x - cargo.dropX), Math.abs(ant.y - cargo.dropY)) <= 0;
    if (atDrop || cargo.dropTicks > DIRT_DROP_GIVE_UP_TICKS
        || !steering.moveToward(ant, world, cargo.dropX, cargo.dropY, rng)) {
      colony.recordDirtDeposit(cargo.amount ?? 1, cargo.mouthX, cargo.mouthY);
      ant.carrying = null;
      ant.carryingType = 'none';
      return STAY_ACTION;
    }
    return movementAction(true);
  }
  if (context.entrance) {
    const entranceRadius = Math.max(1, context.entrance.radius ?? 1);
    const nearEntranceX = Math.abs(ant.x - context.entrance.x) <= entranceRadius + 1;
    const reachedSurface = ant.y <= context.entrance.y;

    if (reachedSurface && nearEntranceX) {
      const drop = pickDirtDropTile(ant, world, context.entrance, rng);
      if (!drop) {
        colony.recordDirtDeposit(cargo.amount ?? 1, context.entrance.x, context.entrance.y);
        ant.carrying = null;
        ant.carryingType = 'none';
        return STAY_ACTION;
      }
      cargo.dropX = drop.x;
      cargo.dropY = drop.y;
      cargo.mouthX = context.entrance.x;
      cargo.mouthY = context.entrance.y;
      cargo.dropTicks = 0;
      return movementAction(steering.moveToward(ant, world, drop.x, drop.y, rng));
    }

    const targetY = context.inNest ? context.entrance.y - 1 : Math.min(ant.y, context.entrance.y - 1);
    if (world.isPassable(context.entrance.x, targetY)) {
      didMove = steering.moveThroughEntranceShaft(ant, world, context.entrance, targetY, rng);
    }
    if (!didMove) didMove = steering.moveThroughEntranceShaft(ant, world, context.entrance, context.entrance.y, rng);
    if (!didMove) didMove = steering.moveByPheromone(ant, world, rng, config, 'home', context.entrance);
    return movementAction(didMove);
  }

  return movementAction(steering.moveByPheromone(ant, world, rng, config, 'home', context.entrance));
}

export function carryFood(ant, world, colony, rng, config, context) {
  let didMove = false;
  ant.failedSurfaceFoodSearchTicks = 0;

  if (vitals.isLowHealth(ant)) {
    vitals.consumeCarriedFoodForHealth(ant, config);
    if (!ant.carrying?.type) {
      ant.state = 'EAT';
      return STAY_ACTION;
    }
  }

  ant.state = 'RETURN_HOME';
  if (context.inNest) {
    // Keep one claimed drop tile for the whole trip; pick (and claim) a new
    // one only when the old tile has no room left or can no longer be reached.
    let dropPoint = ant.carrying.dropPoint;
    if (!dropPoint || !colony.isDropTargetValid(ant, dropPoint)
        || colony.getNestDestinationField(dropPoint.x, dropPoint.y).distanceAt(ant.x, ant.y) < 0) {
      dropPoint = colony.claimNestFoodDropPoint(ant, context.entrance);
    }
    if (dropPoint) {
      if (ant.x === dropPoint.x && ant.y === dropPoint.y) {
        const deposited = colony.depositFoodFromAnt(ant, context.entrance, dropPoint);
        if (!deposited) {
          ant.state = 'STORE_FOOD_IN_NEST';
          return movementAction(false);
        }
        // Immediately transition to EXIT_NEST so the ant doesn't get pulled
        // back by home pheromone fallback logic. Stagger nest departures:
        // small random delay so ants don't all rush the entrance on the same
        // tick. The previous 5-20 tick window was long enough that hungry
        // waves serialized through the eat → idle → exit pipeline and clogged
        // the entrance.
        ant.state = 'EXIT_NEST';
        ant._nestDepartureDelay = 2 + rng.int(4);
        return STAY_ACTION;
      }

      ant.state = 'STORE_FOOD_IN_NEST';
      return { moved: steering.moveTowardNest(ant, world, colony, dropPoint, rng), allowFallback: false };
    }

    // Wait below the mouth with the cargo until a chamber slot opens.
    ant.state = 'STORE_FOOD_IN_NEST';
    return STAY_ACTION;
  }

  const distToNest = context.entrance ? Math.hypot(ant.x - context.entrance.x, ant.y - context.entrance.y) : 0;
  depositCarrierTrail(ant, world, colony, config, context.idx, distToNest, context.inNest);

  // Follow the existing food trail back to the nest so all returners share
  // a single corridor instead of cutting their own diagonal shortcuts.
  // Only switch to direct shaft entry when right at the entrance mouth.
  const entranceShaftRadius = (context.entrance?.radius ?? 1) + 2;
  if (distToNest < entranceShaftRadius && context.entrance) {
    didMove = steering.moveThroughEntranceShaft(ant, 
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant,world, context.entrance),
      rng,
    );
  } else {
    didMove = steering.moveByPheromone(ant, world, rng, config, 'home', context.entrance, colony, world.getTrail('food', colony.id));
    if (!didMove && context.entrance) {
      didMove = steering.moveThroughEntranceShaft(ant, world, context.entrance, context.entrance.y, rng);
    }
  }
  return movementAction(didMove);
}

// Hurt foragers heal inside the nest instead of bouncing at the mouth.
// foragerExitNest used to send a hurt, fed forager straight out, where the
// surface low-health rule sent it straight back in. Healing is passive regen
// (hunger above 50%), so the ant only has to stay fed and underground.
// Hysteresis: start below isLowHealth (50%), resume foraging at 75%, so an ant
// healed just past the threshold doesn't flip straight back out.
const NEST_HEAL_RESUME_FRACTION = 0.75;
// Healers drift one tile every few ticks: slow enough to read as resting, but
// never standing still long enough to pile up. (Standing rest was tried in
// v0.62.1 and produced visible idle clumps.)
const NEST_HEAL_STEP_INTERVAL_TICKS = 4;
// Resting ground starts this many walking steps from the nearest mouth, which
// keeps healers out of the entrance shaft that every forager passes through.
const NEST_HEAL_MIN_MOUTH_DISTANCE = 5;
// An idle nest worker keeps moving while its 3×3 holds this many ants
// (itself included), so idle workers spread instead of resting in a pile.
export const IDLE_CROWD_LIMIT = 4;

// Recovery intent lives in its own flag, not in ant.state: eating from the
// store mid-recovery overwrites state with EAT, which used to drop the
// hysteresis and send a 50-75% ant back out after a single meal.
export function shouldHealInNest(ant, colony) {
  const recovering = !vitals.isSenescent(ant) && (vitals.isLowHealth(ant)
    || (ant._recoveringInNest && ant.health < ant.healthMax * NEST_HEAL_RESUME_FRACTION));
  // A hungry ant with nothing in the store cannot regen here; it forages.
  const canHeal = ant.hunger > ant.hungerMax * 0.5 || colony.getAccessibleStoredFood(ant.x, ant.y) > 0;
  ant._recoveringInNest = recovering && canHeal;
  return ant._recoveringInNest;
}

/**
 * Breeder (gyne) lifecycle, v0.77.0. Breeders never forage, dig, nurse or
 * fight: they stay in the nest, eat from the store (vitals.tryEatFromNest),
 * and wait as preferred heirs for queen succession (Colony#updateQueenSuccession).
 * Outside the nest they walk home through the entrance shaft; inside they rest
 * on nest ground away from the mouth, like a healing ant.
 */
export function breederResidence(ant, world, colony, rng, context) {
  if (!context.inNest && context.entrance) {
    ant.state = 'BREEDER_RETURN';
    return movementAction(steering.moveThroughEntranceShaft(
      ant,
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant, world, context.entrance),
      rng,
    ));
  }
  ant.state = 'BREEDER_REST';
  return restOnNestGround(ant, world, colony, rng, 'BREEDER_REST') ?? STAY_ACTION;
}

export function healInNest(ant, world, colony, rng) {
  return restOnNestGround(ant, world, colony, rng, 'HEAL_IN_NEST');
}

/**
 * An idle nest worker (a nurse or digger with nothing to do) rests on nest
 * ground away from the mouth, like a healing ant. Returns null when no
 * resting ground is reachable from here.
 */
export function idleInNest(ant, world, colony, rng, state) {
  // The first resting ground in from the mouth is usually the queen's
  // chamber, so idle ants arriving there would pile up while drifting only
  // every few ticks. While its 3×3 is crowded, an idle ant steps toward the
  // emptiest neighbour every tick.
  if (steering.localCrowd(colony, ant.x, ant.y) >= IDLE_CROWD_LIMIT) {
    const drift = steering.driftWhileHealing(ant, world, colony, rng, NEST_HEAL_MIN_MOUTH_DISTANCE);
    if (drift !== null) {
      ant.state = state;
      return drift ? movementAction(true) : STAY_ACTION;
    }
  }
  return restOnNestGround(ant, world, colony, rng, state);
}

// Numeric id suffix, cached per ant. Keyed on the id itself, since
// Colony.fromSerialized (and tests) can reassign ids after construction.
function restPhase(ant) {
  if (ant._restPhaseId !== ant.id) {
    ant._restPhaseId = ant.id;
    ant._restPhase = Number.parseInt(String(ant.id ?? '').slice(4), 10) || 0;
  }
  return ant._restPhase;
}

// Slow drift on resting ground away from the mouth. Returns null when no
// resting ground is reachable from here.
function restOnNestGround(ant, world, colony, rng, state) {
  // Stagger the cadence per ant so a group of resters doesn't step in unison.
  const phase = restPhase(ant);
  const field = colony.getNestExitField?.();
  const here = field ? field.distanceAt(ant.x, ant.y) : -1;
  const onRestingGround = here >= NEST_HEAL_MIN_MOUTH_DISTANCE;
  if (onRestingGround && (ant.stepCounter + phase) % NEST_HEAL_STEP_INTERVAL_TICKS !== 0) {
    ant.state = state;
    return STAY_ACTION;
  }
  const drift = steering.driftWhileHealing(ant, world, colony, rng, NEST_HEAL_MIN_MOUTH_DISTANCE);
  if (drift === null) return null;
  ant.state = state;
  return drift ? movementAction(true) : STAY_ACTION;
}

/**
 * Forager restraint when the nest is full (v0.71.0, review "store saturation").
 *
 * Real foragers slow down when returning loads are hard to unload: nest
 * workers with full crops stop accepting food, so a forager inside a well
 * stocked nest stays in. Here an unladen forager in the nest interior rests
 * while foodStored ≥ foragerRestStoreRatio × foodStoreTarget. Each tick a
 * resting forager leaves with chance foragerScoutChance, so a trickle of
 * scouts keeps finding food. Once it heads out (EXIT_NEST) it is committed and
 * does not roll again. Ratio 0 disables the rule.
 */
export function shouldRestForFullStore(ant, colony, rng, config) {
  const ratio = config.foragerRestStoreRatio ?? 3;
  if (!(ratio > 0)) return false;
  if (ant.carrying?.type) return false;
  if (ant.state === 'EXIT_NEST') return false;
  const target = Math.max(1, colony.foodStoreTarget);
  if (colony.getAccessibleStoredFood(ant.x, ant.y) < target * ratio) return false;
  if (ant.state === 'REST_IN_NEST' && rng.chance(config.foragerScoutChance ?? 0.001)) return false;
  return true;
}

/**
 * Foraging temperature band (docs/day-night-temperature-design.md) and rain
 * (docs/rain-design.md). True when the day/night cycle is on and the surface is
 * too cold, too hot or too wet for an unladen forager to be out. Reads only the
 * world clock and weather, no RNG.
 */
export function isOutOfForagingBand(ant, world, config) {
  if (!config.dayNightEnabled) return false;
  if (ant.carrying?.type) return false;
  return !isForagingWeather(world.clockTick ?? 0, config, world.raining);
}

/** An unladen surface forager outside the band walks home. */
export function returnFromWeather(ant, world, rng, config, context) {
  ant.state = 'RETURN_NEST_COLD';
  if (context.entrance) {
    return movementAction(steering.moveThroughEntranceShaft(
      ant,
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant, world, context.entrance),
      rng,
    ));
  }
  return movementAction(steering.moveByPheromone(ant, world, rng, config, 'home', context.entrance));
}

export function foragerExitNest(ant, world, colony, rng, config, context) {
  const returnHungerThreshold = vitals.nestMealFraction(config);
  const shouldContinueIntoNestForFood = !context.inNestInterior
    && colony.getAccessibleStoredFood(ant.x, ant.y) > 0
    && ant.hunger < ant.hungerMax * returnHungerThreshold;
  if (shouldContinueIntoNestForFood) {
    ant.state = 'RETURN_NEST_TO_EAT';
    return movementAction(steering.moveThroughEntranceShaft(ant,
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant,world, context.entrance),
      rng,
    ));
  }

  if (context.inNestInterior && ant.state === 'RETURN_NEST_TO_EAT'
      && colony.getAccessibleStoredFood(ant.x, ant.y) > 0 && (config.workerEatNutrition ?? 0) > 0
      && ant.hunger < ant.hungerMax * returnHungerThreshold) return STAY_ACTION;

  if (shouldHealInNest(ant, colony)) {
    const healAction = healInNest(ant, world, colony, rng);
    if (healAction) return healAction;
    ant._recoveringInNest = false; // no resting ground reachable from here
  }

  if (context.inNestInterior && shouldRestForFullStore(ant, colony, rng, config)) {
    const restAction = restOnNestGround(ant, world, colony, rng, 'REST_IN_NEST');
    if (restAction) return restAction;
  }

  if (isOutOfForagingBand(ant, world, config)) {
    // In the shaft, keep going down so an ant sent home at dusk does not
    // turn round at the mouth and walk straight back out.
    if (!context.inNestInterior) return returnFromWeather(ant, world, rng, config, context);
    const restAction = restOnNestGround(ant, world, colony, rng, 'REST_IN_NEST');
    if (restAction) return restAction;
  }

  // Stagger departures: after eating, wait a random delay before leaving
  // so ants don't all rush the entrance at once.
  ant.state = 'EXIT_NEST';
  if (ant._nestDepartureDelay > 0) {
    ant._nestDepartureDelay -= 1;
    return STAY_ACTION;
  }
  const exitTargetY = context.entrance.y - 1;
  // Scatter exits along a wider band so foragers fan out instead of
  // clustering at the same few tiles.  Uses double the entrance radius
  // plus padding so ants emerge across an 8-10 tile front.
  // Only fan out from the top of the shaft: aiming at an offset surface tile
  // from deeper down points through solid soil beside narrow dug shafts and
  // pins ants against the ceiling. Deeper ants climb the tunnel field first.
  const atShaftTop = ant.y <= context.entrance.y + 1;
  const radius = Math.max(1, (context.entrance.radius ?? 1) * 2 + 2);
  const scatter = navigation.entranceColumnOffset(ant, radius);
  const scatteredX = context.entrance.x + scatter;
  if (atShaftTop && world.isPassable(scatteredX, exitTargetY)) {
    return movementAction(steering.moveToward(ant, world, scatteredX, exitTargetY, rng));
  }
  if (world.isPassable(context.entrance.x, exitTargetY)) {
    return movementAction(
      steering.moveThroughEntranceShaft(ant, world, context.entrance, exitTargetY, rng),
    );
  }
  return movementAction(
    steering.moveThroughEntranceShaft(ant, world, context.entrance, context.entrance.y, rng),
  );
}

/*
    Shared on-tile pellet handling: eat it for health when the ant needs food,
    otherwise claim it and fire every pickup side effect (recruit-budget seed,
    depletion-reactive harvest paint, recruitment burst, dead-source repulsion).

    Extracted from the two pickup entry points, whose near-identical bodies had
    already drifted: only the visible-pellet path painted harvest, so the
    depletion-reactive corridor protection silently depended on which branch
    found the pellet. One body means the side-effect set cannot fork again.
    No rng.* calls here, so the per-tick draw order is unchanged.
*/
function eatOrClaimPelletAtTile(ant, world, colony, config, pellet) {
  // In an abundant food source with health below 60%, eat a pellet
  // for personal health before picking up one to carry home.  This
  // keeps foragers alive on long trips and doesn't waste food since
  // the source is plentiful.
  const abundantFood = colony.countVisiblePellets(ant.x, ant.y, config.foodVisionRadius) >= 3;
  const needsPersonalFood = ant.health < ant.healthMax * 0.6;
  if (vitals.isLowHealth(ant)) {
    vitals.consumePelletForHealthThenCarry(ant, colony, pellet, config);
    ant.state = 'EAT';
    return;
  }
  if (abundantFood && needsPersonalFood) {
    // Eat this pellet outright for health, then next tick pick up another to carry
    vitals.consumePelletForHealth(ant, colony, pellet, config);
    ant.state = 'EAT';
    return;
  }

  claimPellet(ant, world, colony, config, pellet, abundantFood);
}

function claimPellet(ant, world, colony, config, pellet, abundantFood) {
  pellet.takenByAntId = ant.id;
  ant.carrying = {
    type: 'food',
    pelletId: pellet.id,
    pelletNutrition: pellet.nutrition,
    pickupDistance: navigation.distanceToEntrance(ant, colony),
  };
  ant.carryingType = 'food';
  // Seed adaptive recruitment budget: rich sources recruit harder.
  if (config.adaptiveTrail) {
    ant._recruitBudget = abundantFood ? (config.recruitRichBudget ?? 1.6) : 1;
  }
  colony.removePelletById(pellet.id);
  // Depletion-reactive decay: mark a live foraging zone at the pickup so the
  // corridor leading here stays protected from the extra toFood evaporation
  // (ON by default since v0.47.0). See world.#applyDepletionDecay. Fallbacks
  // match the shipped getDefaultConfig() values (Phase 0: no silent drift).
  if (config.depletionReactive) {
    world.paintHarvest(
      pellet.x, pellet.y,
      config.harvestRadius ?? 10,
      config.harvestDeposit ?? 1.0,
      config.harvestMaxClamp ?? 2.0,
    );
  }
  depositRecruitmentBurst(world, config, pellet.x, pellet.y, abundantFood);
  depositDepletionRepulsion(world, colony, config, pellet.x, pellet.y);
  ant.state = 'PICKUP';
  navigation.aimThetaAtEntrance(ant, colony);
}

export function recoverAtSurfaceFood(ant, world, colony, rng, config, context) {
  if (!ant.fieldMeal && !vitals.isCriticalHealth(ant) && ant.hunger >= ant.hungerMax * 0.4) {
    return null;
  }
  if (ant.fieldMeal !== 'pickup' && vitals.fieldRecoveryRate(ant, config) === 0
      && ant.hunger >= ant.hungerMax * 0.4) {
    ant.fieldMeal = null;
    return null;
  }
  const pellet = colony.findAvailablePelletAt(ant.x, ant.y)
    ?? colony.findVisiblePellet(ant.x, ant.y, config.foodVisionRadius);
  if (!pellet) return null;
  if (ant.x !== pellet.x || ant.y !== pellet.y) {
    ant.state = 'SEEK_FOOD_HEAL';
    return movementAction(steering.moveToward(ant, world, pellet.x, pellet.y, rng));
  }
  ant.failedSurfaceFoodSearchTicks = 0;
  if (ant.fieldMeal !== 'pickup') {
    vitals.consumeRecoveryMeal(ant, colony, pellet, config);
    ant.state = 'EAT';
  } else {
    const abundantFood = colony.countVisiblePellets(ant.x, ant.y, config.foodVisionRadius) >= 3;
    claimPellet(ant, world, colony, config, pellet, abundantFood);
    ant.fieldMeal = null;
  }
  return STAY_ACTION;
}

export function pickUpVisiblePellet(ant, world, colony, rng, config, context, pellet) {
  ant.failedSurfaceFoodSearchTicks = 0;
  if (ant.x === pellet.x && ant.y === pellet.y) {
    eatOrClaimPelletAtTile(ant, world, colony, config, pellet);
    return STAY_ACTION;
  }

  ant.state = vitals.isLowHealth(ant) ? 'SEEK_FOOD_HEAL' : 'GO_TO_FOOD';
  return movementAction(steering.moveToward(ant, world, pellet.x, pellet.y, rng));
}

// Defensive path: reachable only if a pellet underfoot is somehow missed by
// findVisiblePellet (which already wins at distance 0 for any vision radius).
export function pickUpPelletHere(ant, world, colony, rng, config, context, pellet) {
  ant.failedSurfaceFoodSearchTicks = 0;
  eatOrClaimPelletAtTile(ant, world, colony, config, pellet);
  return STAY_ACTION;
}

// Two-pheromone recruitment (config.dualPheromone, default off): a fresh pickup
// bursts short-lived recruitment scent at the find so nearby searchers are pulled
// toward this LIVE source — without polluting the long-lived toFood corridor field.
// Inert in single mode. See docs/pheromone-strategy.md future-direction #3.
//
// `abundant` = the source had ≥3 pellets visible at pickup. With
// config.recruitRichOnly (default on) only abundant sources recruit — recruiting
// to a single-crumb pickup just points searchers at a now-empty tile (the Phase 2
// "stronger recruitment is a trap" failure, reproduced via the recruit channel in
// the v0.49.0 A/B). Real ants likewise recruit hard only to rich finds.
function depositRecruitmentBurst(world, config, x, y, abundant) {
  if (!config.dualPheromone) return;
  if (config.recruitRichOnly && !abundant) return;
  world.depositRecruit(world.index(x, y), config.depositRecruit ?? 2.0, config.pheromoneMaxClamp ?? 150);
}

// Dead-source repulsion (config.explorationField, role C): when a pickup leaves the
// local area exhausted (no pellets left within depletedRepulseRadius), paint a
// repulsion disk into the explored field so searchers stop re-checking the dead
// cluster and disperse to fresh ground. The searcher-side complement to
// depletion-reactive decay, which only retracts the ROUTE. Inert in single mode.
// See docs/exploration-field-design.md (increment 1 redirected the plan B→C).
function depositDepletionRepulsion(world, colony, config, x, y) {
  if (!config.explorationField) return;
  const radius = config.depletedRepulseRadius ?? 6;
  // Fire when this pickup leaves the area THINNING — at or below the threshold of
  // remaining pellets (default 2, i.e. no longer "abundant", which is >=3). Waiting
  // for a literal 0 almost never coincides with a pickup: ants abandon a dying
  // cluster before its last pellet is taken, so the trigger must catch the thinning
  // moment while ants are still actively picking. A still-rich spot stays
  // attractive (no repulsion).
  if (colony.countVisiblePellets(x, y, radius) > (config.depletedRepulseThreshold ?? 2)) return;
  const amount = config.depletedRepulseDeposit ?? 2.0;
  const clamp = config.pheromoneMaxClamp ?? 150;
  world.paintCircle(x, y, radius, (idx) => world.depositExplored(idx, amount, clamp));
}

export function forageSearch(ant, world, colony, rng, config, context) {
  let didMove = false;
  ant.state = 'FORAGE_SEARCH';
  // Advance the persistent heading (ant.theta) via correlated random walk.
  // Skip the update when the ant is on a strong food trail — its theta
  // shouldn't keep drifting against pheromone steering, otherwise the
  // headingBias term injects sporadic course changes on a clear trail.
  const trailAtAnt = world.getTrail('food', colony.id)[context.idx] ?? 0;
  const onClearTrail = trailAtAnt > (config.trailLockThreshold ?? 1.0);
  if (!onClearTrail) {
    steering.updateWanderHeading(ant, rng, world, config);
  }
  // Home pheromone is meant to be a *gradient toward the entrance*, not a
  // uniform background. If searching ants paint it everywhere they wander,
  // diffusion saturates the foraging area and the gradient flattens — which
  // (a) makes returning ants drift instead of commute, and (b) elevates the
  // food trail's contrast vs noise. Restrict deposition to a band around
  // the entrance so the field stays peaked there.
  const distToEntranceForDeposit = context.entrance
    ? Math.hypot(ant.x - context.entrance.x, ant.y - context.entrance.y)
    : 0;
  // Home deposit scales INVERSELY with distance from the entrance: full
  // strength at the mouth, zero at homeDepositMinDistance. Without the fade,
  // foragers walking the consolidated food corridor outward dump uniform
  // home pheromone along it, creating a ridge that PEAKS away from the
  // entrance — returners then climb that ridge backwards into the corridor.
  // The fade guarantees a strict gradient pointing toward the entrance.
  const homeFadeRadius = config.homeDepositMinDistance ?? 20;
  const homeDepositFraction = Math.max(0, 1 - distToEntranceForDeposit / homeFadeRadius);
  if (ant.stepCounter % config.homeDepositIntervalTicks === 0 && homeDepositFraction > 0.01 && config.enablePheromones !== false) {
    world.depositToHome(
      context.idx,
      config.depositHome * homeDepositFraction,
      config.pheromoneMaxClamp,
      colony.id,
    );
  }

  // Exploration coverage (config.explorationField, role B): a searcher marks its
  // current tile in the repulsion field so OTHER searchers disperse off
  // recently-swept ground — and, via the slow evapExplored, off recently-DEPLETED
  // clusters too (a rich cluster is heavily trafficked → accumulates repulsion that
  // lingers as it empties → emergent dead-source repulsion, since the pickup-event
  // trigger can't fire: ants pick in abundance, not scarcity). Inert when off.
  if (config.explorationField && (config.depositExplored ?? 0) > 0 && !context.inNest) {
    world.depositExplored(context.idx, config.depositExplored, config.pheromoneMaxClamp ?? 150);
  }

  const distFromEntrance = context.entrance
    ? Math.hypot(ant.x - context.entrance.x, ant.y - context.entrance.y)
    : 0;
  const innerScatterRadius = config.innerScatterRadius ?? 20;

  // Scatter push on every exit — needed to push ants past the entrance-local
  // food pheromone peak deposited by returners. The radius is kept small
  // (config default 6) so the push is only 1–2 steps and never causes the
  // long diagonal march the larger radius produced.
  const onFoodTrail = world.getTrail('food', colony.id)[context.idx] > 0.5;
  const nearEntranceScatter = !context.inNest && context.entrance
    && (
      distFromEntrance < innerScatterRadius
      || (!onFoodTrail && distFromEntrance < (config.nearEntranceScatterRadius ?? 8))
    );
  if (nearEntranceScatter && context.entrance) {
    const awayX = ant.x - context.entrance.x;
    const awayY = ant.y - context.entrance.y;
    const awayLen = Math.max(1, Math.hypot(awayX, awayY));
    const pushDistance = 10 + rng.int(7);
    const jitterX = rng.int(5) - 2;
    const jitterY = rng.int(5) - 2;
    const ax = ant.x + Math.round((awayX / awayLen) * pushDistance) + jitterX;
    const ay = ant.y + Math.round((awayY / awayLen) * pushDistance) + jitterY;
    didMove = steering.moveToward(ant, world, ax, ay, rng);
  }
  if (!didMove) didMove = steering.moveByPheromone(ant, world, rng, config, 'food', context.entrance);
  return movementAction(didMove);
}

/**
 * A surface forager that can see large prey goes to it in preference to
 * pellets, and takes hold once adjacent. Null when there is none to join.
 */
export function joinLargePrey(ant, world, colony, rng, config, context) {
  if (context.inNest || ant.workFocus !== 'forage' || vitals.isLowHealth(ant)) return null;
  const maxHolders = config.largePreyMaxHolders ?? LARGE_PREY_DEFAULTS.largePreyMaxHolders;
  const radius = config.foodVisionRadius;
  for (const item of world.largePrey ?? []) {
    if (item.holders.length >= maxHolders) continue;
    if (item.colonyId && item.colonyId !== colony.id) continue;
    const dx = item.x - ant.x;
    const dy = item.y - ant.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    if (!world.hasClearFoodSight(ant.x, ant.y, item.x, item.y)) continue;
    ant.failedSurfaceFoodSearchTicks = 0;
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
      takeHold(item, ant, colony);
      return STAY_ACTION;
    }
    ant.state = 'FORAGE_SEARCH';
    return movementAction(steering.moveToward(ant, world, item.x, item.y, rng));
  }
  return null;
}

// Alarm flight and attack must agree on the smaller group needed once hurt.
function spiderQuorum(spider, config) {
  const quorum = config.spiderQuorum ?? PREDATOR_DEFAULTS.spiderQuorum;
  return spider.health < spider.maxHealth ? Math.min(quorum, 2) : quorum;
}

/**
 * A surface forager that can see a spider joins the fight only when enough of
 * its nestmates are around it (PredatorSystem counts them in `spider.crowd`);
 * a lone ant keeps clear. Ants already in contact keep fighting. Null when
 * there is no fight to join.
 */
export function joinSpiderFight(ant, world, colony, rng, config, context) {
  if (context.inNest || ant.workFocus !== 'forage' || vitals.isLowHealth(ant)) return null;
  const radius = config.spiderSightRadius ?? PREDATOR_DEFAULTS.spiderSightRadius;
  for (const spider of world.predators ?? []) {
    const dx = spider.x - ant.x;
    const dy = spider.y - ant.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    const inContact = Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
    const needed = spiderQuorum(spider, config);
    if (!(inContact && ant.state === 'ATTACK') && (spider.crowd[colony.id] ?? 0) < needed) continue;
    if (!world.hasClearFoodSight(ant.x, ant.y, spider.x, spider.y)) continue;
    ant.failedSurfaceFoodSearchTicks = 0;
    if (inContact) {
      ant.state = 'ATTACK';
      return STAY_ACTION;
    }
    ant.state = 'FORAGE_SEARCH';
    return movementAction(steering.moveToward(ant, world, spider.x, spider.y, rng));
  }
  return null;
}

/**
 * A soldier that senses a spider's alarm (it is eating, or being fought) runs
 * to it and attacks, with no quorum needed: the spider cannot bite while it
 * eats. Workers near an alarmed spider that is not yet being beaten bolt away
 * from the danger scent instead of wandering in. Null when no spider alarm
 * applies to this ant.
 */
export function answerSpiderAlarm(ant, world, colony, rng, config, context) {
  if (context.inNest || ant.carrying?.type) return null;
  for (const spider of world.predators ?? []) {
    if (!(spider.alarm > 0)) continue;
    const dx = spider.x - ant.x;
    const dy = spider.y - ant.y;
    const distance2 = dx * dx + dy * dy;
    if (ant.role === 'soldier') {
      const radius = config.spiderAlertRadius ?? PREDATOR_DEFAULTS.spiderAlertRadius;
      if (distance2 > radius * radius || vitals.isLowHealth(ant)) continue;
      ant.raiding = false;
      if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
        ant.state = 'ATTACK';
        return STAY_ACTION;
      }
      ant.state = 'RESPOND_ALARM';
      return movementAction(steering.moveToward(ant, world, spider.x, spider.y, rng));
    }
    if (ant.role !== 'worker' || ant.workFocus !== 'forage') continue;
    const sight = config.spiderSightRadius ?? PREDATOR_DEFAULTS.spiderSightRadius;
    const quorum = spiderQuorum(spider, config);
    if (distance2 > sight * sight || (spider.crowd[colony.id] ?? 0) >= quorum) continue;
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && ant.state === 'ATTACK') continue;
    // Away from the spider, a few steps at a time.
    const tx = Math.max(0, Math.min(world.width - 1, ant.x - Math.sign(dx) * 6));
    const ty = Math.max(0, Math.min(world.height - 1, ant.y - Math.sign(dy) * 6));
    ant.state = 'PANIC';
    return movementAction(steering.moveToward(ant, world, tx, ty, rng));
  }
  return null;
}
