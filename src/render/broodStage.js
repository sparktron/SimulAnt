// Brood stage names for drawing (v0.110.0). The sim keeps all brood in
// colony.larvae as stages 1–4 (5 = a hatchling waiting for room); WorldClock
// broodStageOptimum uses the same split for temperature.
export function broodKind(stage) {
  if (!(stage > 1)) return 'egg';
  if (stage >= 4) return 'pupa';
  return 'larva';
}
