// Shared by more than one colony module.
export const BASE_TICK_SECONDS = 1 / 30;

// Shared accumulate/decay shape for the [0,1] crowding accumulators
// (larvaeCrowding, nestCrowding): press toward 1 while over capacity, relax
// toward 0 otherwise. Pressure builds 2× faster than it releases so a colony
// oscillating around its capacity still feels sustained crowding.
const CROWDING_RISE_PER_TICK = 0.002;
const CROWDING_FALL_PER_TICK = 0.001;

export function stepCrowding(value, overCapacity) {
  return overCapacity
    ? Math.min(1, value + CROWDING_RISE_PER_TICK)
    : Math.max(0, value - CROWDING_FALL_PER_TICK);
}
