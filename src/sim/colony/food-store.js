// The nest food store: reachable rations, pellet storage, drop claims and the food ledger.
import { TERRAIN } from '../world.js';
import { aroundSum, claimChoreTile, isQueenTile, larvaTileCounts } from './nest-tiles.js';

const DEBUG_NEST_FOOD_LOGS = false;
const FOOD_MIN_MOUTH_DISTANCE = 4;

export function getNestRationPoint(colony) {
  return colony.findChamberTile(colony.homeX - 4, colony.homeY + 7);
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
function foodReach(colony, x = colony.queen.x, y = colony.queen.y) {
  if (!colony.trackIsolatedFood) return null;
  const tx = Math.round(x);
  const ty = Math.round(y);
  const queenField = colony.getNestDestinationField(Math.round(colony.queen.x), Math.round(colony.queen.y));
  if (queenField.distanceAt(tx, ty) >= 0) return { field: queenField, loose: true };
  if (!colony.world.isUndergroundTile(tx, ty)) {
    const mouth = colony.nearestEntrance(tx, ty);
    return { field: mouth ? colony.getNestDestinationField(mouth.x, mouth.y) : queenField, loose: true };
  }
  for (const mouth of colony.nestEntrances) {
    const field = colony.getNestDestinationField(mouth.x, mouth.y);
    if (field.distanceAt(tx, ty) >= 0) return { field, loose: true };
  }
  return { field: colony.getNestDestinationField(tx, ty), loose: false };
}

/** Stored food an ant at (x, y) can walk to; the queen's share by default. */
export function getAccessibleStoredFood(colony, x, y) {
  return accessibleFood(colony, foodReach(colony, x, y));
}

function accessibleFood(colony, reach) {
  if (!reach) return colony.foodStored;
  let reached = 0;
  let isolated = 0;
  for (const pellet of colony.nestFoodPellets) {
    if (reach.field.distanceAt(Math.round(pellet.x), Math.round(pellet.y)) < 0) isolated += pellet.amount;
    else reached += pellet.amount;
  }
  return Math.max(0, reach.loose ? colony.foodStored - isolated : Math.min(colony.foodStored, reached));
}

/**
 * Nearest storage tile to (x, y) a nurse can draw a ration from, by
 * straight line (stacks are only placed on mouth-reachable chamber tiles,
 * see findChamberTile). Falls back to the
 * legacy ration point while bootstrap (virtual) food remains or the store
 * holds no pellets; null when a fill has cut that point off from (x, y).
 */
export function findRationSource(colony, x, y) {
  const reach = foodReach(colony, x, y);
  const field = reach?.field;
  const fallback = () => {
    const point = colony.getNestRationPoint();
    return !field || (point && field.distanceAt(point.x, point.y) >= 0) ? point : null;
  };
  if ((colony._virtualFoodStored > 0 && reach?.loose !== false) || colony._nestFoodTiles.size === 0) return fallback();
  const width = colony.world.width;
  let best = null;
  let bestDistance = Infinity;
  for (const idx of colony._nestFoodTiles.keys()) {
    const tx = idx % width;
    const ty = (idx - tx) / width;
    const distance = (tx - x) ** 2 + (ty - y) ** 2;
    if (distance >= bestDistance || colony.world.terrain[idx] !== TERRAIN.CHAMBER || (field && field.distanceAt(tx, ty) < 0)) continue;
    best = { x: tx, y: ty };
    bestDistance = distance;
  }
  return best ?? fallback();
}

/**
 * consumeFromStore, but drawing the pellets from storage tile (x, y) first,
 * so a nurse's ration comes out of the stack it is standing at.
 */
export function consumeRationAt(colony, amount, x, y) {
  if (colony._virtualFoodStored > 0 || !colony.isChamberTile(x, y) || storageStack(colony, x, y) === 0) {
    return colony.consumeFromStore(amount, x, y);
  }
  if (amount <= 0 || colony.foodStored <= 0) return 0;
  const reach = foodReach(colony, x, y);
  const consumed = Math.min(amount, accessibleFood(colony, reach));
  colony.foodStored -= consumed;
  let fromPellets = consumeNestFoodPellets(colony, consumed, reach, x, y);
  if (fromPellets < consumed) fromPellets += consumeNestFoodPellets(colony, consumed - fromPellets, reach);
  colony._foodLedgerAdjustment -= consumed - fromPellets;
  return consumed;
}

/** Eats from the food an ant at (x, y) can reach; the queen's share by default. */
export function consumeFromStore(colony, amount, x, y) {
  if (amount <= 0 || colony.foodStored <= 0) return 0;
  const reach = foodReach(colony, x, y);
  const consumed = Math.min(amount, accessibleFood(colony, reach));
  colony.foodStored -= consumed;

  // Drain virtual (bootstrap) food reserve first so that physical pellets deposited
  // by foragers accumulate visibly rather than being immediately consumed.
  const virtualDrain = reach?.loose === false ? 0 : Math.min(consumed, colony._virtualFoodStored);
  colony._virtualFoodStored -= virtualDrain;
  const physicalDrain = consumed - virtualDrain;
  if (physicalDrain > 0) {
    // Whatever the pellets cannot cover was held in the non-pellet
    // adjustment ledger (recycled nutrition, or food kept when pellets were
    // discarded), so debit it there to keep the ledger identity exact.
    const fromPellets = consumeNestFoodPellets(colony, physicalDrain, reach);
    colony._foodLedgerAdjustment -= physicalDrain - fromPellets;
  }

  return consumed;
}

export function getNestPelletNutritionTotal(colony) {
  return colony.nestFoodPellets.reduce((sum, pellet) => sum + (pellet.amount || 0), 0);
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
export function getTotalStoredFood(colony) {
  return colony.foodStored;
}

/**
 * Deposits nutrition into nest storage and records a visual pellet marker.
 *
 * Called when workers return food. Side effects update aggregate stored food,
 * nest pellet list, and per-cell `world.nestFood` cache.
 */
export function depositPellet(colony, nutrition, x, y, entrance = null) {
  if (nutrition <= 0) return 0;
  const before = colony.nestFoodPellets.length;
  const point = colony.findNestFoodDropPoint(entrance, x, y);
  if (!point) return 0;
  const pelletX = point.x;
  const pelletY = point.y;
  colony.foodStored += nutrition;
  colony.nestFoodPellets.push({
    x: pelletX,
    y: pelletY,
    amount: nutrition,
  });
  changeStorageStack(colony, pelletX, pelletY, 1);
  applyNestCellFoodDelta(colony, nutrition, pelletX, pelletY);
  if (DEBUG_NEST_FOOD_LOGS && colony.nestFoodPellets.length !== before) {
    console.log(`[SimAnt][nest-food] nest food pellet count is now ${colony.nestFoodPellets.length}`);
  }
  return nutrition;
}

export function getNestFoodDropPoint(colony, entrance = null) {
  return colony.findNestFoodDropPoint(entrance) || {
    x: Math.max(0, Math.min(colony.world.width - 1, Math.round(entrance ? entrance.x : colony.homeX))),
    y: Math.max(
      colony.homeY + 1,
      Math.min(colony.world.height - 1, Math.round(entrance ? entrance.y + 3 : colony.homeY + 3)),
    ),
  };
}

export function isFoodStorageAvailable(colony, x, y) {
  return colony.isChamberTile(x, y) && storageStack(colony, x, y) < 4;
}

export function storageStack(colony, x, y) {
  return colony._nestFoodTiles.get(colony.world.index(x, y)) ?? 0;
}

function changeStorageStack(colony, x, y, amount) {
  const index = colony.world.index(x, y);
  const count = storageStack(colony, x, y) + amount;
  if (count > 0) colony._nestFoodTiles.set(index, count);
  else colony._nestFoodTiles.delete(index);
}

export function reservedSlots(colony, x, y) {
  return colony._dropReservations.get(colony.world.index(x, y)) ?? 0;
}

function changeDropReservation(colony, point, amount) {
  if (!point || !Number.isInteger(point.x) || !Number.isInteger(point.y)
      || !colony.world.inBounds(point.x, point.y)) return;
  const index = colony.world.index(point.x, point.y);
  const count = (colony._dropReservations.get(index) ?? 0) + amount;
  if (count > 0) colony._dropReservations.set(index, count);
  else colony._dropReservations.delete(index);
}

export function rebuildDropReservations(colony) {
  colony._dropReservations.clear();
  for (const ant of colony.ants) {
    if (ant.alive && ant.carrying?.type === 'food') changeDropReservation(colony, ant.carrying.dropPoint, 1);
  }
}

/**
 * Slots still free at a storage tile once pellets already there and other
 * carriers' claims are counted. A carrier's own claim does not count against it.
 */
function freeDropSlots(colony, x, y, ant = null) {
  if (!colony.isChamberTile(x, y)) return 0;
  const own = ant?.carrying?.dropPoint;
  const mine = own && own.x === x && own.y === y ? 1 : 0;
  return 4 - storageStack(colony, x, y) - reservedSlots(colony, x, y) + mine;
}

/**
 * Whether a carrier should keep heading for its claimed drop tile: true while
 * the pellets there plus other carriers' claims leave room for its load.
 */
export function isDropTargetValid(colony, ant, point) {
  return !!point && freeDropSlots(colony, point.x, point.y, ant) > 0;
}

/**
 * Picks a drop tile for a carrier and claims one slot on it, releasing the
 * carrier's previous claim. Claims stop several carriers from heading for
 * the same nearest tile and finding it full on arrival.
 */
export function claimNestFoodDropPoint(colony, ant, entrance = null) {
  const previous = ant?.carrying?.dropPoint ?? null;
  const point = colony.findNestFoodDropPoint(entrance, null, null, ant);
  changeDropReservation(colony, previous, -1);
  changeDropReservation(colony, point, 1);
  if (ant?.carrying) ant.carrying.dropPoint = point;
  return point;
}

export function findNestFoodDropPoint(colony, entrance = null, preferredX = null, preferredY = null, from = null) {
  if (colony.isFoodStorageAvailable(preferredX, preferredY)
      && (!entrance || Math.hypot(preferredX - entrance.x, preferredY - entrance.y) >= Math.max(4, (entrance.radius ?? 2) + 3))) {
    return { x: preferredX, y: preferredY };
  }
  const x = colony.homeX - 4;
  const y = colony.homeY + 7;
  const ant = from?.carrying ? from : null;
  // Foragers do not stack food on brood tiles (nurses would have to move it).
  const brood = larvaTileCounts(colony);
  const offBrood = (tx, ty) => !brood.has(colony.world.index(tx, ty));
  if (ant) {
    // A claiming carrier packs the nearest tile with room (claims included).
    // Spreading carriers one per empty tile made the store drain much faster
    // (24-seed A/B: 3 seeds collapsed in famine).
    return colony.findChamberTile(x, y, (tx, ty) => freeDropSlots(colony, tx, ty, ant) > 0 && offBrood(tx, ty), entrance, from)
      ?? colony.findChamberTile(x, y, (tx, ty) => freeDropSlots(colony, tx, ty, ant) > 0, entrance, from);
  }
  return colony.findChamberTile(x, y, (tx, ty) => freeDropSlots(colony, tx, ty) === 4 && offBrood(tx, ty), entrance, from)
    ?? colony.findChamberTile(x, y, (tx, ty) => freeDropSlots(colony, tx, ty) > 0 && offBrood(tx, ty), entrance, from)
    ?? colony.findChamberTile(x, y, (tx, ty) => freeDropSlots(colony, tx, ty) > 0, entrance, from);
}

export function depositFoodFromAnt(colony, ant, entrance = null, dropPoint = null) {
  if (!ant?.carrying || ant.carrying.type !== 'food') return false;

  const nutrition = ant.carrying.pelletNutrition || 0;
  const targetDropPoint = dropPoint || colony.findNestFoodDropPoint(entrance, ant.x, ant.y);
  if (!targetDropPoint) return false;
  if (dropPoint && (ant.x !== targetDropPoint.x || ant.y !== targetDropPoint.y
      || !colony.isFoodStorageAvailable(targetDropPoint.x, targetDropPoint.y))) return false;

  // depositPellet re-resolves the drop point internally and returns 0 if it
  // can't place the pellet (e.g. the nest food area is fully congested). Only
  // release the ant's cargo once the food is actually stored — otherwise the
  // carried nutrition would be destroyed without ever entering foodStored,
  // leaking food. On failure the ant keeps its cargo and retries next tick.
  const snack = Math.max(0, Math.min(nutrition * 0.15, ant.hungerMax - ant.hunger));
  const deposited = colony.depositPellet(nutrition - snack, targetDropPoint.x, targetDropPoint.y, entrance);
  if (deposited <= 0) return false;
  changeDropReservation(colony, ant.carrying.dropPoint, -1);
  ant.carrying = null;
  ant.carryingType = 'none';
  ant.baseColor = ant.originalBaseColor || ant.baseColor;
  ant.state = 'FORAGE_SEARCH';
  ant.hunger += snack;

  if (colony.world.isPassable(targetDropPoint.x, targetDropPoint.y)) {
    colony.moveAntInGrid(ant.x, ant.y, targetDropPoint.x, targetDropPoint.y);
    ant.x = targetDropPoint.x;
    ant.y = targetDropPoint.y;
  }

  if (DEBUG_NEST_FOOD_LOGS) {
    console.log(`[SimAnt][ant] ${ant.id} deposited food at nest entrance (${entrance?.x ?? colony.homeX}, ${entrance?.y ?? colony.homeY})`);
  }
  return true;
}

function applyNestCellFoodDelta(colony, delta, x, y) {
  const dropPoint = Number.isFinite(x) && Number.isFinite(y) ? null : colony.getNestFoodDropPoint();
  const tx = Number.isFinite(x) ? Math.round(x) : dropPoint.x;
  const ty = Number.isFinite(y) ? Math.round(y) : dropPoint.y;
  const clampedX = Math.max(0, Math.min(colony.world.width - 1, tx));
  const clampedY = Math.max(colony.world.nestY + 1, Math.min(colony.world.height - 1, ty));
  const idx = colony.world.index(clampedX, clampedY);
  colony.world.nestFood[idx] = Math.max(0, colony.world.nestFood[idx] + delta);
}

// Returns the nutrition actually taken from pellets (≤ amount).
// With a reach (foodReach), only pellets in it; with a tile, only that tile's.
function consumeNestFoodPellets(colony, amount, reach, tileX = null, tileY = null) {
  if (amount <= 0 || colony.nestFoodPellets.length === 0) return 0;
  const before = colony.nestFoodPellets.length;
  let remaining = amount;
  const field = reach?.field;

  for (let i = colony.nestFoodPellets.length - 1; i >= 0 && remaining > 0; i -= 1) {
    const pellet = colony.nestFoodPellets[i];
    if (field && field.distanceAt(Math.round(pellet.x), Math.round(pellet.y)) < 0) continue;
    if (tileX !== null && (Math.round(pellet.x) !== tileX || Math.round(pellet.y) !== tileY)) continue;
    const consumed = Math.min(remaining, pellet.amount);
    pellet.amount -= consumed;
    remaining -= consumed;
    applyNestCellFoodDelta(colony, -consumed, pellet.x, pellet.y);
    if (pellet.amount <= 0.0001) {
      changeStorageStack(colony, Math.round(pellet.x), Math.round(pellet.y), -1);
      colony.nestFoodPellets.splice(i, 1);
    }
  }

  if (DEBUG_NEST_FOOD_LOGS && colony.nestFoodPellets.length !== before) {
    console.log(`[SimAnt][nest-food] nest food pellet count is now ${colony.nestFoodPellets.length}`);
  }
  return amount - remaining;
}

function foodDensity(colony, x, y) {
  return storageStack(colony, x, y) + aroundSum(colony, x, y, i => colony._nestFoodTiles.get(i) ?? 0);
}

/**
 * Nearest storage tile within `radius` whose 3×3 pellet count is at least
 * `minDensity` and that no other ant is already thinning. Returns
 * { x, y, density } or null.
 */
export function findCrowdedFoodTile(colony, x, y, radius, minDensity, ant = null) {
  const width = colony.world.width;
  let best = null;
  let bestDistance = radius * radius;
  for (const idx of colony._nestFoodTiles.keys()) {
    const tx = idx % width;
    const ty = (idx - tx) / width;
    const distance = (tx - x) ** 2 + (ty - y) ** 2;
    if (distance > bestDistance || (best && distance === bestDistance)) continue;
    if (colony.isChoreTileClaimed(tx, ty, ant)) continue;
    const density = foodDensity(colony, tx, ty);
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
export function findFoodSpreadTile(colony, x, y, sourceDensity, ant = null) {
  const counts = larvaTileCounts(colony);
  const exitField = colony.getNestExitField();
  const maxDensity = Math.floor(sourceDensity / 2);
  const from = ant && colony.world.isUndergroundTile(ant.x, ant.y) ? ant : null;
  return colony.findChamberTile(x, y, (tx, ty) => {
    if (storageStack(colony, tx, ty) > 0 || reservedSlots(colony, tx, ty) > 0) return false;
    if (counts.has(colony.world.index(tx, ty)) || isQueenTile(colony, tx, ty)) return false;
    if (colony.isChoreTileClaimed(tx, ty, ant)) return false;
    const mouth = exitField.distanceAt(tx, ty);
    if (mouth >= 0 && mouth < FOOD_MIN_MOUTH_DISTANCE) return false;
    return foodDensity(colony, tx, ty) <= maxDensity;
  }, null, from);
}

export function storageStackAt(colony, x, y) {
  return colony.world.inBounds(x, y) ? storageStack(colony, x, y) : 0;
}

export function foodDensityAt(colony, x, y) {
  return colony.world.inBounds(x, y) ? foodDensity(colony, x, y) : 0;
}

/**
 * Lifts the newest pellet off storage tile (x, y) for a store-keeper. The
 * food stays in foodStored while carried (held in the non-pellet ledger), so
 * moving it never looks like a store dip. Returns the nutrition lifted.
 */
export function takeStoredPellet(colony, ant, x, y, destination) {
  for (let i = colony.nestFoodPellets.length - 1; i >= 0; i -= 1) {
    const pellet = colony.nestFoodPellets[i];
    if (Math.round(pellet.x) !== x || Math.round(pellet.y) !== y) continue;
    colony.nestFoodPellets.splice(i, 1);
    changeStorageStack(colony, x, y, -1);
    applyNestCellFoodDelta(colony, -pellet.amount, x, y);
    colony._foodLedgerAdjustment += pellet.amount;
    ant.carrying = {
      type: 'stored-food', pelletNutrition: pellet.amount, targetX: destination.x, targetY: destination.y, ticks: 0,
    };
    ant.carryingType = 'food';
    ant.nestTask = null;
    claimChoreTile(colony, ant, destination.x, destination.y);
    return pellet.amount;
  }
  return 0;
}

/** Sets a store-keeper's carried pellet down on storage tile (x, y). */
export function placeStoredPellet(colony, ant, x, y) {
  const amount = ant.carrying?.type === 'stored-food' ? ant.carrying.pelletNutrition : 0;
  if (!(amount > 0)) {
    ant.carrying = null;
    ant.carryingType = 'none';
    return true;
  }
  if (!colony.isFoodStorageAvailable(x, y)) return false;
  colony.nestFoodPellets.push({ x, y, amount });
  changeStorageStack(colony, x, y, 1);
  applyNestCellFoodDelta(colony, amount, x, y);
  colony._foodLedgerAdjustment -= amount;
  ant.carrying = null;
  ant.carryingType = 'none';
  return true;
}

/** Any storage tile with room near (x, y), off the brood: a carried pellet's fallback home. */
export function findStoredPelletFallback(colony, x, y, ant = null) {
  const counts = larvaTileCounts(colony);
  const from = ant && colony.world.isUndergroundTile(ant.x, ant.y) ? ant : null;
  return colony.findChamberTile(x, y, (tx, ty) => freeDropSlots(colony, tx, ty) > 0
    && !counts.has(colony.world.index(tx, ty)) && !colony.isChoreTileClaimed(tx, ty, ant), null, from);
}

/**
 * Removes every physical nest pellet (their tiles are being wiped, e.g. by
 * Clear World) while keeping the colony's stored food: the pellets'
 * nutrition moves into the non-pellet adjustment ledger, so
 * foodStored = virtual + pellet total + adjustment still holds.
 */
export function discardNestFoodPellets(colony) {
  colony._foodLedgerAdjustment += colony.getNestPelletNutritionTotal();
  colony.nestFoodPellets = [];
  colony._nestFoodTiles.clear();
}

export function storeFood(colony, amount) {
  const dropPoint = colony.getNestFoodDropPoint();
  colony.depositPellet(amount, dropPoint.x, dropPoint.y);
}

export function rebuildNestFoodTiles(colony) {
  colony._nestFoodTiles.clear();
  for (let i = 0; i < colony.nestFoodPellets.length; i += 1) {
    const pellet = colony.nestFoodPellets[i];
    if (pellet.amount > 0.0001) {
      changeStorageStack(colony, Math.round(pellet.x), Math.round(pellet.y), 1);
    }
  }
}
