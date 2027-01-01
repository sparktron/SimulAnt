/*
  Ant role behaviors — extracted from ant.js (Phase 4 of the decomposition
  plan, see docs/ant-decomposition-plan.md).

  Per-role behavior loops dispatched from #decideAndMove: queen-food couriers,
  nurses (queen feeding + larval tending), and diggers (working dig fronts).
  These sit at the top of the dependency chain, calling steering + navigation
  primitives; nothing calls back into them except the dispatcher.

  Every behavior returns an explicit { moved, allowFallback } action result so
  completed local work cannot be mistaken for a failed movement attempt.
*/

import * as steering from './steering.js';
import * as navigation from './navigation.js';
import { movementAction, STAY_ACTION } from './action-result.js';
import { idleInNest, IDLE_CROWD_LIMIT } from './decisions.js';

// Nest chores (v0.83.0): idle nurses move misplaced brood to free, spaced
// tiles; idle diggers thin crowded food stacks. Ticks a chore may run before
// the ant gives up, and how long it then rests before looking again.
const CHORE_GIVE_UP_TICKS = 240;
const CHORE_REST_TICKS = 30;
const CARRY_GIVE_UP_TICKS = 200;
// A corpse carrier sets the body down wherever it is after this long.
const CORPSE_CARRY_GIVE_UP_TICKS = 400;
// How long a body lies on the surface refuse pile before it decays.
const MIDDEN_CORPSE_TICKS = 1800;
// Idle bouts (v0.84.0): a nurse resting by the brood with nothing to feed or
// tidy stays put this many ticks before it looks again, instead of searching
// for hungry and misplaced larvae every tick.
const NURSE_IDLE_BOUT_TICKS = 8;

export function isQueenFoodCourier(ant, colony) {
  return colony.isQueenFoodCourier(ant.id);
}

// A succession heir walks to the royal chamber before it takes the throne.
export function runHeirWalk(ant, world, colony, rng) {
  ant.state = 'HEIR_WALK';
  return movementAction(steering.moveTowardNest(ant, world, colony, colony.queen, rng));
}

export function runQueenCourierBehavior(ant, world, colony, rng, config, context) {
  const queen = colony.queen;
  if (!queen?.alive) {
    if (ant.carrying?.type === 'queen-food') ant.carrying.type = 'food';
    return STAY_ACTION;
  }

  if (ant.carrying?.type === 'queen-food') {
    const distanceToQueen = Math.hypot(ant.x - queen.x, ant.y - queen.y);
    if (distanceToQueen <= 1.5) {
      colony.feedQueen(ant.carrying.pelletNutrition, config);
      ant.carrying = null;
      ant.carryingType = 'none';
      ant.state = 'FEED_QUEEN';
      return STAY_ACTION;
    }

    ant.state = 'DELIVER_QUEEN_FOOD';
    return movementAction(steering.moveTowardNest(ant, world, colony, queen, rng));
  }

  if (context.inNest) {
    const pickupNutrition = colony.reserveQueenFoodRation(config.queenCourierPickupNutrition ?? config.queenEatNutrition ?? 6, config, ant.x, ant.y);
    if (pickupNutrition > 0) {
      ant.carrying = {
        type: 'queen-food',
        pelletId: null,
        pelletNutrition: pickupNutrition,
      };
      ant.carryingType = 'food';
      ant.state = 'PICKUP_QUEEN_FOOD';
      return STAY_ACTION;
    }

    ant.state = 'SEEK_QUEEN_FOOD';
    const visiblePellet = colony.findVisiblePellet(ant.x, ant.y, config.foodVisionRadius);
    if (visiblePellet) {
      return movementAction(steering.moveToward(ant, world, visiblePellet.x, visiblePellet.y, rng));
    }
    return movementAction(
      steering.moveByPheromone(ant, world, rng, config, 'food', context.entrance, colony),
    );
  }

  ant.state = 'RETURN_NEST_FOR_QUEEN_FOOD';
  if (context.entrance) {
    return movementAction(steering.moveThroughEntranceShaft(ant,
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant,world, context.entrance),
      rng,
    ));
  }
  return movementAction(
    steering.moveByPheromone(ant, world, rng, config, 'home', context.entrance, colony),
  );
}

/**
 * Nurse behavior: feed the queen, tend larvae, and maintain the nest.
 *
 * Priority order:
 * 1. If outside nest, return inside
 * 2. If carrying queen-food, deliver to queen
 * 3. If queen is hungry and food is available, pick up food for queen
 * 4. Spread overcrowded larvae
 * 5. Wander the nest
 */
export function runNurseBehavior(ant, world, colony, rng, config, context) {
  ant.state = 'NURSE';

  // Enter the nest if outside
  if (!context.inNest && context.entrance) {
    ant.state = 'NURSE_ENTER_NEST';
    return movementAction(steering.moveThroughEntranceShaft(ant,
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant,world, context.entrance),
      rng,
    ));
  }

  if (ant.carrying?.type === 'larva') return carryLarva(ant, world, colony, rng);

  if (ant.carrying?.type === 'brood-food') {
    let larva = Number.isInteger(ant.carrying.targetX) && Number.isInteger(ant.carrying.targetY)
      ? colony.findHungryLarvaAt(ant.carrying.targetX, ant.carrying.targetY) : null;
    if (!larva) {
      // Target fed, moved or gone: carry the ration to another hungry larva
      // before giving up and storing it.
      larva = colony.findHungryLarva(ant.x, ant.y, config.nurseBroodSensingRadius, ant);
      if (larva) {
        ant.carrying.targetX = larva.x;
        ant.carrying.targetY = larva.y;
      }
    }
    const target = { x: ant.carrying.targetX, y: ant.carrying.targetY };
    if (!larva) {
      ant.carrying.type = 'food';
      delete ant.carrying.targetX;
      delete ant.carrying.targetY;
      return STAY_ACTION;
    }
    if (ant.x !== target.x || ant.y !== target.y) {
      ant.state = 'NURSE_TEND_BROOD';
      return movementAction(steering.moveTowardNest(ant, world, colony, target, rng));
    }
    larva.nutrition = (larva.nutrition ?? 0) + ant.carrying.pelletNutrition;
    colony.takeLarvalCue(ant, larva, config);
    ant.carrying = null;
    ant.carryingType = 'none';
    ant.state = 'NURSE_FEED_BROOD';
    colony.relieveBroodCrowding();
    return STAY_ACTION;
  }

  const queen = colony.queen;
  const queenNeedsFood = queen.alive
    && (queen.hunger < queen.hungerMax * (config.queenFoodRequestHungerThreshold ?? 0.2)
      || queen.health < queen.healthMax * 0.6);
  if (queenNeedsFood && colony.canReachQueen(ant.x, ant.y) && colony.getAccessibleStoredFood(ant.x, ant.y) > 0 && colony.countQueenFoodCouriers() < 2
      && Math.hypot(ant.x - queen.x, ant.y - queen.y) <= (config.queenBeggingRadius ?? 8)) {
    return runQueenCourierBehavior(ant, world, colony, rng, config, context);
  }

  if (ant._nurseIdleUntil > ant.stepCounter) {
    if (steering.localCrowd(colony, ant.x, ant.y) < IDLE_CROWD_LIMIT) {
      ant.state = 'NURSE';
      return STAY_ACTION;
    }
    ant._nurseIdleUntil = 0;  // crowded: end the bout and look around
  }

  const nearbyLarva = colony.getAccessibleStoredFood(ant.x, ant.y) > 0
    ? colony.findHungryLarva(ant.x, ant.y, config.nurseBroodSensingRadius, ant)
    : null;
  if (nearbyLarva) {
    // Claim the larva so other nurses feed different ones, and draw the
    // ration from the nearest food stack instead of one shared ration tile.
    colony.setNestTask(ant, 'feed', nearbyLarva.x, nearbyLarva.y);
    const source = colony.findRationSource(ant.x, ant.y);
    if (source && (ant.x !== source.x || ant.y !== source.y)) {
      ant.state = 'NURSE_PICKUP_BROOD_FOOD';
      return movementAction(steering.moveTowardNest(ant, world, colony, source, rng));
    }
    const ration = colony.consumeRationAt(config.nurseBroodRation ?? 4, ant.x, ant.y);
    if (ration > 0) {
      ant.carrying = {
        type: 'brood-food',
        pelletNutrition: ration,
        targetX: nearbyLarva.x,
        targetY: nearbyLarva.y,
      };
      ant.carryingType = 'food';
      ant.state = 'NURSE_PICKUP_BROOD_FOOD';
      return STAY_ACTION;
    }
  }

  const chore = runBroodChore(ant, world, colony, rng, config);
  if (chore) return chore;

  return idleNurse(ant, world, colony, rng, config);
}

/**
 * A nurse with no larva to feed or move stays inside, within half its brood
 * sensing radius of the nearest larva (or the queen, before there is any
 * brood), so it notices the next hungry larva. It rests on nest ground there.
 * (Before v0.83.1 the idle fallback followed the food trail, which leads out
 * through the mouth, so idle nurses shuttled in and out of the nest.)
 */
function idleNurse(ant, world, colony, rng, config) {
  ant.state = 'NURSE';
  const anchor = nearestBroodAnchor(ant, colony);
  const leash = Math.max(2, (config.nurseBroodSensingRadius ?? 20) * 0.5);
  if (anchor && Math.hypot(anchor.x - ant.x, anchor.y - ant.y) > leash) {
    return movementAction(steering.moveTowardNest(ant, world, colony, anchor, rng));
  }
  // By the brood with nothing to do: rest a bout before looking again.
  ant._nurseIdleUntil = ant.stepCounter + NURSE_IDLE_BOUT_TICKS;
  return idleInNest(ant, world, colony, rng, 'NURSE') ?? STAY_ACTION;
}

function nearestBroodAnchor(ant, colony) {
  let best = null;
  let bestDistance = Infinity;
  for (const larva of colony.larvae) {
    if (larva.carriedBy != null || !Number.isInteger(larva.x) || !Number.isInteger(larva.y)) continue;
    const distance = (larva.x - ant.x) ** 2 + (larva.y - ant.y) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = larva;
    }
  }
  if (best) return { x: best.x, y: best.y };
  const queen = colony.queen;
  return queen?.alive && colony.isChamberTile(queen.x, queen.y) ? { x: queen.x, y: queen.y } : null;
}

/**
 * Digger behavior: actively seek and work at dig fronts.
 *
 * Priority order:
 * 1. If outside nest, return inside
 * 2. If carrying dirt, haul it to the surface (handled by carrying check above)
 * 3. Move toward the nearest active dig front
 * 4. Deposit home pheromone to help others navigate
 */
export function runDiggerBehavior(ant, world, colony, rng, config, context) {
  ant.state = 'DIG';

  // Enter the nest if outside
  if (!context.inNest && context.entrance) {
    ant.state = 'DIG_ENTER_NEST';
    return movementAction(steering.moveThroughEntranceShaft(ant,
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant,world, context.entrance),
      rng,
    ));
  }

  // Deposit home pheromone to help navigation
  const idx = world.index(ant.x, ant.y);
  if (config.enablePheromones !== false) {
    world.depositToHome(idx, config.depositHome * 1.4, config.pheromoneMaxClamp, colony.id);
  }

  // Keep the front chosen earlier while it stays open; otherwise take the
  // nearest active one. Re-picking the straight-line nearest every tick made
  // a digger between two fronts whose walking routes lead opposite ways step
  // back and forth on two tiles forever (v0.83.1).
  const kept = ant.digFront ? colony.getOpenDigFrontAt(ant.digFront.x, ant.digFront.y, ant.id) : null;
  const digTarget = kept
    ?? colony.getActiveDigFrontPosition(ant.x, ant.y, config.digRecruitRadius ?? 16, ant.id);
  ant.digFront = digTarget ? { x: digTarget.x, y: digTarget.y } : null;
  if (digTarget) {
    const distToFront = Math.hypot(ant.x - digTarget.x, ant.y - digTarget.y);
    if (distToFront > Math.SQRT2) {
      ant.state = 'DIG_MOVE_TO_FRONT';
      const moved = steering.moveTowardNest(ant, world, colony, digTarget, rng);
      if (!moved) ant.digFront = null;  // no route from here: re-pick next tick
      return movementAction(moved);
    }
    // At the front — wander nearby so DigSystem can assign us
    ant.state = 'DIG_AT_FRONT';
    return STAY_ACTION;
  }

  const chore = runStoreChore(ant, world, colony, rng, config);
  if (chore) return chore;

  // Nothing to dig or tidy: rest on nest ground away from the mouth (before
  // v0.83.1 this followed the food trail out of the nest).
  return idleInNest(ant, world, colony, rng, 'DIG') ?? STAY_ACTION;
}

function restFromChores(ant, colony) {
  colony.setNestTask(ant, 'rest', ant.x, ant.y, CHORE_REST_TICKS);
  return null;
}

/**
 * Idle-nurse brood chore: walk to the nearest misplaced larva (sharing a
 * tile, piled, on food, under the queen or by a mouth) and pick it up for
 * carryLarva to set down on a free, spaced brood tile. Returns null when
 * there is nothing to do.
 */
function runBroodChore(ant, world, colony, rng, config) {
  if (colony.hasNestTask(ant, 'rest')) return null;
  const task = colony.hasNestTask(ant, 'larva') ? ant.nestTask : null;
  if (task && colony.nestTaskAge(ant) > CHORE_GIVE_UP_TICKS) return restFromChores(ant, colony);
  const larva = (task && colony.findLarvaToMoveAt(task.x, task.y))
    || colony.findMisplacedLarva(ant.x, ant.y, config.nestChoreRadius ?? 24, ant);
  if (!larva) return restFromChores(ant, colony);
  if (ant.x !== larva.x || ant.y !== larva.y) {
    colony.setNestTask(ant, 'larva', larva.x, larva.y);
    ant.state = 'NURSE_FETCH_BROOD';
    return movementAction(steering.moveTowardNest(ant, world, colony, { x: larva.x, y: larva.y }, rng));
  }
  // Brood temperature (P4): a move for warmth must reach a better row.
  let maxTempGap = colony.broodMoveGapLimit(larva);
  let destination = colony.findBroodTile(larva.x, larva.y, ant, false, maxTempGap, larva.stage);
  const fallback = destination ? null : colony.broodMoveFallbackGapLimit(larva);
  if (fallback != null) {
    maxTempGap = fallback;
    destination = colony.findBroodTile(larva.x, larva.y, ant, false, maxTempGap, larva.stage);
  }
  if (!destination) return restFromChores(ant, colony);
  colony.pickUpLarva(ant, larva, destination, maxTempGap);
  ant.state = 'NURSE_CARRY_BROOD';
  return STAY_ACTION;
}

function carryLarva(ant, world, colony, rng) {
  const larva = colony.findCarriedLarva(ant);
  if (!larva) {
    ant.carrying = null;
    ant.carryingType = 'none';
    return STAY_ACTION;
  }
  const cargo = ant.carrying;
  cargo.ticks = (cargo.ticks ?? 0) + 1;
  const here = colony.isChamberTile(ant.x, ant.y);
  if (cargo.ticks > CARRY_GIVE_UP_TICKS && here) {
    colony.putDownLarva(ant, larva);
    ant.state = 'NURSE_PLACE_BROOD';
    return STAY_ACTION;
  }
  if (!colony.isBroodTileFree(cargo.targetX, cargo.targetY, ant)) {
    const destination = colony.findBroodTile(ant.x, ant.y, ant, false, cargo.maxTempGap ?? Infinity, larva.stage)
      ?? colony.findBroodTile(ant.x, ant.y, ant, true);
    if (!destination) {
      if (here) {
        colony.putDownLarva(ant, larva);
        ant.state = 'NURSE_PLACE_BROOD';
        return STAY_ACTION;
      }
      ant.state = 'NURSE_CARRY_BROOD';
      return STAY_ACTION;
    }
    cargo.targetX = destination.x;
    cargo.targetY = destination.y;
  }
  if (ant.x === cargo.targetX && ant.y === cargo.targetY) {
    colony.putDownLarva(ant, larva);
    ant.state = 'NURSE_PLACE_BROOD';
    return STAY_ACTION;
  }
  ant.state = 'NURSE_CARRY_BROOD';
  return movementAction(steering.moveTowardNest(ant, world, colony, { x: cargo.targetX, y: cargo.targetY }, rng));
}

/**
 * Idle-digger store chore: walk to the nearest crowded food stack and lift a
 * pellet for runStoreKeeperCarry to set down on an emptier storage tile.
 * Returns null when there is nothing to do.
 */
function runStoreChore(ant, world, colony, rng, config) {
  if (colony.hasNestTask(ant, 'rest')) return null;
  const minDensity = config.storeSpreadMinDensity ?? 16;
  const task = colony.hasNestTask(ant, 'food') ? ant.nestTask : null;
  if (task && colony.nestTaskAge(ant) > CHORE_GIVE_UP_TICKS) return restFromChores(ant, colony);
  let source = null;
  if (task && colony.storageStackAt(task.x, task.y) > 0) {
    const density = colony.foodDensityAt(task.x, task.y);
    if (density >= minDensity) source = { x: task.x, y: task.y, density };
  }
  source ??= colony.findCrowdedFoodTile(ant.x, ant.y, config.nestChoreRadius ?? 24, minDensity, ant);
  if (!source) return restFromChores(ant, colony);
  if (ant.x !== source.x || ant.y !== source.y) {
    colony.setNestTask(ant, 'food', source.x, source.y);
    ant.state = 'STORE_FETCH_FOOD';
    return movementAction(steering.moveTowardNest(ant, world, colony, source, rng));
  }
  const destination = colony.findFoodSpreadTile(source.x, source.y, source.density, ant);
  if (!destination || colony.takeStoredPellet(ant, source.x, source.y, destination) <= 0) {
    return restFromChores(ant, colony);
  }
  ant.state = 'STORE_CARRY_FOOD';
  return STAY_ACTION;
}

/**
 * Store-keeper carrying a nest pellet ('stored-food') to a sparser storage
 * tile. Retargets when the tile fills up, and after CARRY_GIVE_UP_TICKS sets
 * the pellet down on the nearest tile with room.
 */
export function runStoreKeeperCarry(ant, world, colony, rng, config, context) {
  ant.state = 'STORE_CARRY_FOOD';
  if (!context.inNest && context.entrance) {
    return movementAction(steering.moveThroughEntranceShaft(ant,
      world,
      context.entrance,
      navigation.getNestEntryTargetY(ant, world, context.entrance),
      rng,
    ));
  }
  const cargo = ant.carrying;
  cargo.ticks = (cargo.ticks ?? 0) + 1;
  if (cargo.ticks > CARRY_GIVE_UP_TICKS && colony.isFoodStorageAvailable(ant.x, ant.y)
      && colony.placeStoredPellet(ant, ant.x, ant.y)) {
    ant.state = 'STORE_PLACE_FOOD';
    return STAY_ACTION;
  }
  const targetValid = Number.isInteger(cargo.targetX) && Number.isInteger(cargo.targetY)
    && colony.isFoodStorageAvailable(cargo.targetX, cargo.targetY)
    && !colony.isChoreTileClaimed(cargo.targetX, cargo.targetY, ant);
  if (!targetValid || cargo.ticks > CARRY_GIVE_UP_TICKS) {
    const destination = colony.findStoredPelletFallback(ant.x, ant.y, ant);
    if (!destination) return STAY_ACTION;
    cargo.targetX = destination.x;
    cargo.targetY = destination.y;
  }
  if (ant.x === cargo.targetX && ant.y === cargo.targetY) {
    if (colony.placeStoredPellet(ant, ant.x, ant.y)) ant.state = 'STORE_PLACE_FOOD';
    else delete cargo.targetX;
    return STAY_ACTION;
  }
  return movementAction(steering.moveTowardNest(ant, world, colony, { x: cargo.targetX, y: cargo.targetY }, rng));
}

/**
 * Corpse carrier (necrophoresis): climbs out of the nest and drops the body on
 * the colony's surface midden, where it lies on the refuse pile until it
 * decays. A carrier that cannot get there within CORPSE_CARRY_GIVE_UP_TICKS
 * sets the body down where it stands. Colonies with no surface midden tile
 * fall back to burying the dead in a chamber.
 */
export function haulCorpse(ant, world, colony, rng, context) {
  ant.state = 'HAUL_CORPSE';
  const midden = colony.getMiddenTile();
  if (!midden) return buryCorpseInChamber(ant, world, colony, rng, context);
  const cargo = ant.carrying;
  cargo.ticks = (cargo.ticks ?? 0) + 1;
  const atPile = Math.max(Math.abs(ant.x - midden.x), Math.abs(ant.y - midden.y)) <= 1
    && !context.inNest;
  if (atPile || cargo.ticks > CORPSE_CARRY_GIVE_UP_TICKS) {
    colony.corpses.push({
      id: cargo.id,
      x: ant.x,
      y: ant.y,
      midden: true,
      expiresAt: colony._updateCounter + MIDDEN_CORPSE_TICKS,
    });
    ant.carrying = null;
    ant.carryingType = 'none';
    return STAY_ACTION;
  }
  if (context.inNest && context.entrance) {
    return movementAction(steering.moveThroughEntranceShaft(ant, world, context.entrance,
      context.entrance.y - 1, rng));
  }
  return movementAction(steering.moveToward(ant, world, midden.x, midden.y, rng));
}

function buryCorpseInChamber(ant, world, colony, rng, context) {
  if (!context.inNest && context.entrance) {
    const targetY = navigation.getNestEntryTargetY(ant, world, context.entrance);
    return movementAction(steering.moveThroughEntranceShaft(ant, world, context.entrance, targetY, rng));
  }
  const midden = colony.findChamberTile(colony.homeX + 5, colony.homeY + 8);
  if (midden && (ant.x !== midden.x || ant.y !== midden.y)) {
    return { moved: steering.moveTowardNest(ant, world, colony, midden, rng), allowFallback: false };
  }
  colony.corpses.push({
    id: ant.carrying.id,
    x: ant.x,
    y: ant.y,
    buried: Boolean(midden),
    expiresAt: colony._updateCounter + 900,
  });
  ant.carrying = null;
  ant.carryingType = 'none';
  return STAY_ACTION;
}
