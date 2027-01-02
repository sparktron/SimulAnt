// Saved games: a colony's plain-object snapshot and the restore that reads it.
import { Ant, RETIRED_SOLDIER_COLORS } from '../ant.js';
import { rebuildNestFoodTiles } from './food-store.js';

export function serializeColony(colony) {
  return {
    id: colony.id,
    homeX: colony.homeX,
    homeY: colony.homeY,
    workerColor: colony.workerColor,
    soldierColor: colony.soldierColor,
    foodStored: colony.foodStored,
    virtualFoodStored: colony._virtualFoodStored,
    virtualFoodInitial: colony._virtualFoodInitial,
    foodLedgerAdjustment: colony._foodLedgerAdjustment,
    births: colony.births,
    deaths: colony.deaths,
    deathsByCause: { ...colony.deathsByCause },
    queenDeaths: colony.queenDeaths,
    queenDeathsByCause: { ...colony.queenDeathsByCause },
    queenSuccessions: colony.queenSuccessions,
    queenHeirId: colony.queenHeirId,
    breederSuccessions: colony.breederSuccessions,
    updateCounter: colony._updateCounter,
    // Queen drift (v0.89.0): her walk target and rest countdown.
    ...(colony._queenTargetTile ? {
      queenTargetTile: { x: colony._queenTargetTile.x, y: colony._queenTargetTile.y },
    } : {}),
    queenTargetRecalcCounter: colony._queenTargetRecalcCounter || 0,
    ...(!colony.queen.alive && colony._queenDeathCounter != null
      ? { queenSuccessionElapsedTicks: Math.max(0, colony._updateCounter - colony._queenDeathCounter) }
      : {}),
    // A zero larval cue is left out, so saves without the feedback keep their shape.
    queen: colony.queen.larvalCue > 0 ? colony.queen : { ...colony.queen, larvalCue: undefined },
    larvae: colony.larvae,
    // Crowding accumulators are behavioral substate carried across ticks (see
    // the ant-substate note below): both ramp slowly (+0.002/tick) and gate
    // population growth, so a reload that reset them to 0 would let a mature,
    // capacity-throttled colony lay at full rate for ~500 ticks — silently
    // undoing the nest-space cap (v0.54.0) and the brood-crowding brake.
    larvaeCrowding: colony.larvaeCrowding,
    nestCrowding: colony.nestCrowding,
    excavatedTiles: colony.excavatedTiles,
    nestFoodPellets: colony.nestFoodPellets,
    ...(colony.trackIsolatedFood ? { trackIsolatedFood: true } : {}),
    ...(colony.corpses.length ? { corpses: colony.corpses.map(corpse => ({ ...corpse })) } : {}),
    ...(colony._midden ? { midden: { x: colony._midden.x, y: colony._midden.y } } : {}),
    ...(colony._exitScentMode && colony._nestExitField?.scentSeeded
      ? { exitScent: colony._nestExitField.serializeScent() } : {}),
    workAllocation: colony.workAllocation,
    casteAllocation: colony.casteAllocation,
    ants: colony.ants.map((ant) => ({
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

/**
 * Fill a new, empty colony from saved data. Colony.fromSerialized finishes the
 * job by restoring the exit scent and the ant grid.
 */
export function restoreColony(colony, world, rng, data) {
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
  rebuildNestFoodTiles(colony);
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
}
