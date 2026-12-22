/*
    World clock: time of day, season and surface temperature
    (docs/day-night-temperature-design.md), and rain (docs/rain-design.md).

    Pure functions of the tick and the config (rain also reads the run's seed).
    No state, nothing drawn from the simulation's RNG, nothing to save: the
    clock is fully determined by SimulationCore.tick. Ants read it as
    an environment value (like a pheromone), not as a colony-level order.
*/

import { SeededRng } from './rng.js';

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
  const amplitude = config.seasonAmplitudeC ?? 6;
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
 * First tick of the rain on `day`, or -1 for a dry day. Each day draws from its
 * own generator, so the schedule never touches the simulation's RNG stream. A
 * rain always ends on the day it starts, and day 0 is always dry.
 */
export function rainStartTick(day, config, seed) {
  if (!config?.rainEnabled || !config.dayNightEnabled || day < 1) return -1;
  const rng = new SeededRng(`${seed}:weather:${day}`);
  if (rng.next() >= (config.rainChancePerDay ?? 0.33)) return -1;
  const length = dayLength(config);
  return day * length + rng.int(Math.max(1, length - rainLength(config) + 1));
}

function rainLength(config) {
  return Math.min(dayLength(config), Math.max(1, Math.floor(config.rainLengthTicks ?? 150)));
}

/** True while it rains. Like seasons, rain needs the day/night cycle on. */
export function isRaining(tick, config, seed) {
  if (!config?.rainEnabled || !Number.isFinite(tick)) return false;
  const start = rainStartTick(Math.floor(tick / dayLength(config)), config, seed);
  return start >= 0 && tick >= start && tick < start + rainLength(config);
}

/**
 * True while foragers may be outside: dry and inside the temperature band.
 * Always true when the day/night cycle is off, so callers can gate on this
 * alone.
 */
export function isForagingWeather(tick, config, raining = false) {
  if (!config?.dayNightEnabled) return true;
  if (raining) return false;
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

/**
 * Nest temperature in °C at `depth` tiles below the surface (P4, v0.107.0).
 * Each surface wave (daily, and seasonal when on) is damped and delayed with
 * depth like heat soaking into soil: amplitude × e^(−d/D), lagged d/D
 * radians. D is `nestTempDampingDepth` for the day; a slower wave reaches
 * deeper, by √(period), so the year uses D·√yearLengthDays. Depth 0 matches
 * surfaceTemperature; deep tunnels settle at the mean. `includeSeasonal`
 * false leaves the yearly wave out (see broodNestTemperature).
 */
export function nestTemperature(tick, depth, config, includeSeasonal = true) {
  const d = Math.max(0, Number.isFinite(depth) ? depth : 0);
  const mean = config?.surfaceTempMeanC ?? 22;
  const dayDamping = Math.max(0.1, config?.nestTempDampingDepth ?? 10);
  const amplitude = config?.surfaceTempAmplitudeC ?? 10;
  const dayLag = d / dayDamping;
  const daily = -amplitude * Math.exp(-dayLag) * Math.cos(TWO_PI * dayPhase(tick, config) - dayLag);
  let seasonal = 0;
  if (includeSeasonal && config?.seasonsEnabled) {
    const days = Math.max(1, Math.floor(config.yearLengthDays ?? 8));
    const yearLag = d / (dayDamping * Math.sqrt(days));
    seasonal = (config.seasonAmplitudeC ?? 6) * Math.exp(-yearLag) * Math.sin(TWO_PI * yearPhase(tick, config) - yearLag);
  }
  return mean + seasonal + daily;
}

/**
 * Nest temperature that brood reads (v0.115.0). Unless `broodSeasonalTemp`
 * is true (off by default since v0.116.0) the yearly wave is left out, as if the colony buffers its brood
 * against the seasons; the daily wave still applies. Most of the cost of
 * seasons came from brood reading the seasonal offset
 * (docs/day-night-temperature-design.md, "nestflat" diagnostic).
 */
export function broodNestTemperature(tick, depth, config) {
  return nestTemperature(tick, depth, config, config?.broodSeasonalTemp === true);
}

/**
 * Brood development speed multiplier at `tempC` (P4). 1 at the mean surface
 * temperature (where deep brood sits); Q10 scaling up to the optimum, then a
 * linear fall to a floor of 0.1 at broodMaxTempC.
 */
export function broodDevelopmentFactor(tempC, config, optimum = config?.broodOptimalTempC ?? 27) {
  const ref = config?.surfaceTempMeanC ?? 22;
  const max = config?.broodMaxTempC ?? 38;
  const q10 = config?.broodTempQ10 ?? 2;
  const FLOOR = 0.1;
  const atOptimum = q10 ** ((optimum - ref) / 10);
  if (tempC <= optimum) return Math.max(FLOOR, q10 ** ((tempC - ref) / 10));
  if (tempC >= max) return FLOOR;
  return Math.max(FLOOR, atOptimum - (atOptimum - FLOOR) * ((tempC - optimum) / (max - optimum)));
}

/**
 * Temperature optimum for a brood stage (v0.109.0). Stage 1 is the egg,
 * stages 2–3 the larva, stage 4 (and a stage-5 hatchling waiting for room)
 * the pupa. Eggs and larvae default to cooler optima than pupae, so nurses
 * sort brood by depth.
 */
export function broodStageOptimum(stage, config) {
  if (stage <= 1) return config?.broodEggOptimalTempC ?? 25;
  if (stage >= 4) return config?.broodPupaOptimalTempC ?? 30;
  return config?.broodOptimalTempC ?? 27;
}
