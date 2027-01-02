// Nest chore claims and the per-tile counts that brood and food placement share.

// ---- Nest chores: idle nurses spread brood, idle diggers spread food ----
//
// Before v0.83.0 every egg and every stray larva landed on one chamber tile
// and foragers packed the store into one blob around the queen, so the whole
// nursing cohort worked one spot. Chores are claimed per tile (one ant per
// source or destination tile) so the ants doing them do not converge either.

// Nest chores (v0.83.0). A nest task claim lapses this many ticks after its ant
// last refreshed it.
const NEST_TASK_TTL = 40;

export function rebuildNestChoreClaims(colony) {
  colony._feedClaims.clear();
  colony._taskClaims.clear();
  for (const ant of colony.ants) {
    if (!ant.alive) continue;
    const cargo = ant.carrying;
    if (cargo && Number.isInteger(cargo.targetX) && Number.isInteger(cargo.targetY)) {
      if (cargo.type === 'brood-food') addFeedClaim(colony, cargo.targetX, cargo.targetY);
      else if (cargo.type === 'larva' || cargo.type === 'stored-food') {
        claimChoreTile(colony, ant, cargo.targetX, cargo.targetY);
      }
    }
    const task = ant.nestTask;
    if (!task) continue;
    if (!(task.until > colony._updateCounter)) {
      ant.nestTask = null;
      continue;
    }
    if (task.kind === 'feed') addFeedClaim(colony, task.x, task.y);
    else if (task.kind === 'larva' || task.kind === 'food') claimChoreTile(colony, ant, task.x, task.y);
  }
}

function addFeedClaim(colony, x, y) {
  if (!colony.world.inBounds(x, y)) return;
  const idx = colony.world.index(x, y);
  colony._feedClaims.set(idx, (colony._feedClaims.get(idx) ?? 0) + 1);
}

export function claimChoreTile(colony, ant, x, y) {
  if (!colony.world.inBounds(x, y)) return;
  const idx = colony.world.index(x, y);
  if (!colony._taskClaims.has(idx)) colony._taskClaims.set(idx, ant.id);
}

export function isChoreTileClaimed(colony, x, y, ant = null) {
  if (!colony.world.inBounds(x, y)) return false;
  const by = colony._taskClaims.get(colony.world.index(x, y));
  return by !== undefined && by !== ant?.id;
}

/**
 * Sets (or refreshes) an ant's nest chore. kind is 'feed' (fetching a ration
 * for the larva at x, y), 'larva' / 'food' (walking to move brood / a pellet
 * from x, y), or 'rest' (found nothing to do; skip searching for a while).
 * Tasks expire unless refreshed, so a job change or death frees the claim.
 */
export function setNestTask(colony, ant, kind, x, y, ttl = NEST_TASK_TTL) {
  const task = ant.nestTask;
  const same = task?.kind === kind && task.x === x && task.y === y;
  const since = same && Number.isFinite(task.since) ? task.since : colony._updateCounter;
  ant.nestTask = { kind, x, y, until: colony._updateCounter + ttl, since };
  if (same) return;
  if (kind === 'feed') addFeedClaim(colony, x, y);
  else if (kind === 'larva' || kind === 'food') claimChoreTile(colony, ant, x, y);
}

export function hasNestTask(colony, ant, kind) {
  return ant.nestTask?.kind === kind && ant.nestTask.until > colony._updateCounter;
}

/** Ticks the ant has pursued its current nest task (same kind and tile). */
export function nestTaskAge(colony, ant) {
  return Number.isFinite(ant.nestTask?.since) ? colony._updateCounter - ant.nestTask.since : 0;
}

export function larvaTileCounts(colony) {
  const counts = new Map();
  for (const larva of colony.larvae) {
    if (larva.carriedBy != null || !Number.isInteger(larva.x) || !Number.isInteger(larva.y)
        || !colony.world.inBounds(larva.x, larva.y)) continue;
    const idx = colony.world.index(larva.x, larva.y);
    counts.set(idx, (counts.get(idx) ?? 0) + 1);
  }
  return counts;
}

// Sum of `valueAt` over the 8 neighbours of (x, y).
export function aroundSum(colony, x, y, valueAt) {
  let sum = 0;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if ((dx === 0 && dy === 0) || !colony.world.inBounds(x + dx, y + dy)) continue;
      sum += valueAt(colony.world.index(x + dx, y + dy));
    }
  }
  return sum;
}

export function isQueenTile(colony, x, y) {
  return colony.queen.alive && colony.queen.x === x && colony.queen.y === y;
}
