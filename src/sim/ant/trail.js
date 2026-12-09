/*
    The food trail a laden ant lays on its way home. Shared by single food
    carriers (decisions.carryFood) and the leader of a large-prey haul.
*/

/**
 * Lays one tile of toFood trail at `idx`, `distToNest` tiles from home.
 * May decay `ant._recruitBudget` (config.adaptiveTrail).
 */
export function depositCarrierTrail(ant, world, colony, config, idx, distToNest, inNest = false) {
  // Deposit scales up with distance from the nest so the gradient points
  // outward: strong near the food source, weak near the entrance.
  // Foragers following the gradient are naturally pulled toward food.
  const trailScale = Math.min(
    config.maxFoodTrailScale ?? 4.0,
    1 + distToNest * (config.foodTrailDistanceScale ?? 1.0) * 0.05,
  );
  // Fade IN the deposit over the first foodDepositMinDistance tiles, so
  // carriers don't build a pheromone hotspot at the entrance. Without
  // this, all returning ants funnel through the same few entrance tiles
  // and stack deposits there — creating a local maximum that pulls
  // searchers BACK to the nest instead of out to the food source.
  const foodFadeRadius = config.foodDepositMinDistance ?? 8;
  const entranceFadeFraction = foodFadeRadius > 0
    ? Math.min(1, Math.max(0, distToNest / foodFadeRadius))
    : 1;
  // Adaptive recruitment decay (config.adaptiveTrail): a carrier's trail-laying
  // strength starts high at pickup (seeded in pickUpPellet*, richer sources →
  // higher budget) and decays each tick on the way home. Ants that march
  // straight back from a rich live cluster lay a strong corridor; ants that
  // wander, or returned from a marginal/depleting source, lay almost nothing —
  // so trails to dead sources fade fast and the field consolidates onto the
  // clusters ants are actually still harvesting. Default off = identity factor.
  let recruitFactor = 1;
  if (config.adaptiveTrail) {
    ant._recruitBudget = (ant._recruitBudget ?? 0) * (config.recruitDecayPerStep ?? 0.97);
    recruitFactor = ant._recruitBudget;
  }
  // Never lay a food trail on an in-nest/underground tile (review bug #7): if a
  // carrier reaches here via the nest fall-through (no drop point + blocked
  // shaft), depositing here paints a ghost corridor in the tunnels that pulls
  // searchers at a spot no food was ever found. Food trails are a surface signal.
  if (config.enablePheromones !== false && !inNest && entranceFadeFraction > 0 && recruitFactor > 0) {
    world.depositToFood(
      idx,
      config.depositFood * trailScale * entranceFadeFraction * recruitFactor,
      config.pheromoneMaxClamp,
      colony.id,
    );
  }
}
