import { broodNestTemperature } from '../sim/WorldClock.js';

/**
 * Nest temperature at the colony's brood depth, for the status line (v0.113.0).
 * Depth is the mean of resting brood (not being carried), in tiles below the
 * nest entrance row. Returns null when brood temperature (or day/night) is off,
 * or there is no resting brood.
 */
export function broodClimateReading(colony, nestY, tick, config) {
  if (!config?.broodTemperatureEnabled || !config.dayNightEnabled || !colony?.larvae) return null;
  let sum = 0;
  let n = 0;
  for (const larva of colony.larvae) {
    if (larva.carriedBy != null || !Number.isFinite(larva.y)) continue;
    sum += Math.max(0, larva.y - nestY);
    n += 1;
  }
  if (n === 0) return null;
  const depth = sum / n;
  return { depth, tempC: broodNestTemperature(tick, depth, config) };
}

/** Status-line clock text: " · season · time · surface °C · rain · brood °C @depth" (kept short so it fits narrow windows). */
export function formatClockStatus(clock) {
  if (!clock) return '';
  const season = clock.season ? ` · ${clock.season}` : '';
  const brood = clock.brood ? ` · brood ${Math.round(clock.brood.tempC)}° @${Math.round(clock.brood.depth)}` : '';
  const rain = clock.raining ? ' · rain' : '';
  return `${season} · ${clock.time} · ${Math.round(clock.tempC)}°C${rain}${brood}`;
}
