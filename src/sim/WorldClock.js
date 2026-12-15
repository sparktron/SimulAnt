/*
    World clock: time of day, season and surface temperature
    (docs/day-night-temperature-design.md).

    Pure functions of the tick and the config. No state, no RNG, nothing to
    save: the clock is fully determined by SimulationCore.tick. Ants read it as
    an environment value (like a pheromone), not as a colony-level order.
*/

const TWO_PI = Math.PI * 2;

function dayLength(config) {
  const length = Math.floor(config?.dayLengthTicks ?? 1000);
  return length >= 1 ? length : 3000;
}

/** Fraction of the day in [0, 1): 0 is midnight, 0.5 is noon. */
export function dayPhase(tick, config) {
  const length = dayLength(config);
  const t = Number.isFinite(tick) ? Math.floor(tick) : 0;
  return (((t % length) + length) % length) / length;
}

function yearLength(config) {
  const days = Math.floor(config?.yearLengthDays ?? 8);
  return dayLength(config) * (days >= 1 ? days : 8);
}

/**
 * Fraction of the year in [0, 1). 0 is the spring equinox (no seasonal
 * offset, warming), 0.25 midsummer, 0.5 autumn, 0.75 midwinter.
 */
export function yearPhase(tick, config) {
  const length = yearLength(config);
  const t = Number.isFinite(tick) ? Math.floor(tick) : 0;
  return (((t % length) + length) % length) / length;
}

/** Seasonal shift of the daily mean in °C; 0 when seasons are off. */
export function seasonalOffsetC(tick, config) {
  if (!config?.seasonsEnabled) return 0;
  const amplitude = config.seasonAmplitudeC ?? 8;
  return amplitude * Math.sin(TWO_PI * yearPhase(tick, config));
}

/** Season name, each centred on its temperature extreme or equinox. */
export function seasonLabel(tick, config) {
  const phase = yearPhase(tick, config);
  if (phase >= 0.125 && phase < 0.375) return 'summer';
  if (phase >= 0.375 && phase < 0.625) return 'autumn';
  if (phase >= 0.625 && phase < 0.875) return 'winter';
  return 'spring';
}

/**
 * Surface temperature in °C: coldest at midnight, warmest at noon. With
 * seasons on, the daily mean rides a slower yearly wave on top.
 */
export function surfaceTemperature(tick, config) {
  const mean = (config?.surfaceTempMeanC ?? 22) + seasonalOffsetC(tick, config);
  const amplitude = config?.surfaceTempAmplitudeC ?? 10;
  return mean - amplitude * Math.cos(TWO_PI * dayPhase(tick, config));
}

/**
 * True while foragers may be outside. Always true when the day/night cycle
 * is off, so callers can gate on this alone.
 */
export function isForagingWeather(tick, config) {
  if (!config?.dayNightEnabled) return true;
  const temp = surfaceTemperature(tick, config);
  return temp >= (config.forageMinTempC ?? 13) && temp <= (config.forageMaxTempC ?? 35);
}

/** Light level in [0, 1] for rendering: 1 at noon, 0 at midnight. */
export function daylight(tick, config) {
  return 0.5 - 0.5 * Math.cos(TWO_PI * dayPhase(tick, config));
}

/** "HH:MM" clock string for the HUD. */
export function clockLabel(tick, config) {
  const minutes = Math.floor(dayPhase(tick, config) * 24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}
