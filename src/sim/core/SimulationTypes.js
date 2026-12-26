/*
    Type definitions and config sanitization for the tick simulation.

    Purpose:
    - PATCH_TERRAIN_KIND: Semantic labels for terrain types (surface vs underground)
    - sanitizeTickConfig: Guards against invalid/undefined config values that would
      break determinism or crash the simulation
    - getPatchCellState: Snapshots a single tile for rendering/inspection

    Critical: sanitizeTickConfig is called before EVERY tick to ensure:
    - All numeric values are finite and in valid ranges
    - Diffusion coefficients don't exceed stability threshold (4D < 1)
    - Probabilities are clamped to [0, 1]
    - Rates have sensible defaults when missing

    This prevents user-provided bad configs from corrupting the simulation state,
    especially when loading from localStorage or accepting UI slider input.
*/

import { TERRAIN } from '../world.js';

/**
 * Canonical terrain bucket names used by the micro patch engine.
 */
export const PATCH_TERRAIN_KIND = Object.freeze({
  SURFACE_GROUND: 'surface-ground',
  SURFACE_WALL: 'surface-wall',
  SURFACE_WATER: 'surface-water',
  SURFACE_HAZARD: 'surface-hazard',
  SUBTERRANEAN_SOIL: 'subterranean-soil',
  SUBTERRANEAN_TUNNEL: 'subterranean-tunnel',
  SUBTERRANEAN_CHAMBER: 'subterranean-chamber',
});

const TERRAIN_TO_KIND = Object.freeze({
  [TERRAIN.GROUND]: PATCH_TERRAIN_KIND.SURFACE_GROUND,
  [TERRAIN.WALL]: PATCH_TERRAIN_KIND.SURFACE_WALL,
  [TERRAIN.WATER]: PATCH_TERRAIN_KIND.SURFACE_WATER,
  [TERRAIN.HAZARD]: PATCH_TERRAIN_KIND.SURFACE_HAZARD,
  [TERRAIN.SOIL]: PATCH_TERRAIN_KIND.SUBTERRANEAN_SOIL,
  [TERRAIN.TUNNEL]: PATCH_TERRAIN_KIND.SUBTERRANEAN_TUNNEL,
  [TERRAIN.CHAMBER]: PATCH_TERRAIN_KIND.SUBTERRANEAN_CHAMBER,
});

function clampNonNegativeNumber(value, fallback) {
  if (!Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function clamp01(value, fallback) {
  return Math.max(0, Math.min(1, clampNonNegativeNumber(value, fallback)));
}

function clampPositiveInt(value, fallback, min = 1) {
  return Math.max(min, Math.floor(clampNonNegativeNumber(value, fallback)));
}

function clampRangeNumber(value, fallback, min, max) {
  return Math.max(min, Math.min(max, clampNonNegativeNumber(value, fallback)));
}

function clampFiniteRangeNumber(value, fallback, min, max) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/**
 * Deterministic tick config sanitizer.
 * Invalid values are clamped or replaced so simulation steps never run with undefined behavior.
 */
export function sanitizeTickConfig(config = {}) {
  const combatWorkerDamage = clampFiniteRangeNumber(config.combatWorkerDamage, 8, 1, 49);
  const combatWoundMinHealthFraction = clampFiniteRangeNumber(config.combatWoundMinHealthFraction, 0.6, 0.05, 1);
  const combatWoundMaxHealthFraction = Math.max(
    combatWoundMinHealthFraction,
    clampFiniteRangeNumber(config.combatWoundMaxHealthFraction, 0.75, 0.05, 1),
  );
  const combatSoldierDamage = Math.max(
    combatWorkerDamage + 1,
    clampFiniteRangeNumber(config.combatSoldierDamage, 16, 2, 50),
  );

  return {
    ...config,
    tickSeconds: clampNonNegativeNumber(config.tickSeconds, 1 / 30),
    antCap: clampPositiveInt(config.antCap, 2000),
    nurseBroodSensingRadius: clampFiniteRangeNumber(config.nurseBroodSensingRadius, 20, 4, 32),

    diffIntervalTicks: clampPositiveInt(config.diffIntervalTicks, 1),
    homeDepositIntervalTicks: clampPositiveInt(config.homeDepositIntervalTicks, 1),

    pheromoneMaxClamp: clampFiniteRangeNumber(config.pheromoneMaxClamp, 150, 1, 500),

    evapFood: clampNonNegativeNumber(config.evapFood, 0),
    evapHome: clampNonNegativeNumber(config.evapHome, 0),
    evapDanger: clampNonNegativeNumber(config.evapDanger, 0),
    diffFood: clamp01(config.diffFood, 0),
    diffHome: clamp01(config.diffHome, 0),
    diffDanger: clamp01(config.diffDanger, 0),

    depositFood: clampNonNegativeNumber(config.depositFood, 0),
    depositHome: clampNonNegativeNumber(config.depositHome, 0),
    // Home-pheromone boost applied when a tunnel is carved. Read directly as
    // `world.toHome[idx] += config.digHomeBoost` in DigSystem, so an undefined
    // value injects NaN into the toHome field and diffusion then spreads it
    // across the whole grid. Guard it at the boundary like every other knob.
    digHomeBoost: clampNonNegativeNumber(config.digHomeBoost, 0),
    dangerDeposit: clampNonNegativeNumber(config.dangerDeposit, 0),
    hazardDeathChance: clamp01(config.hazardDeathChance, 0),

    // Digging: dig-focus recruitment radius (tiles) and how many available
    // dig-focus workers map to one staffed front (lower = more aggressive).
    digRecruitRadius: clampFiniteRangeNumber(config.digRecruitRadius, 16, 4, 32),
    digWorkersPerFront: Math.floor(clampFiniteRangeNumber(config.digWorkersPerFront, 4, 1, 24)),

    wanderNoise: clampNonNegativeNumber(config.wanderNoise, 0),
    walkRho: clamp01(config.walkRho, 0.75),
    walkSigma: clampRangeNumber(config.walkSigma, 0.05, 0, 0.2),
    walkMaxTurnRate: clampRangeNumber(config.walkMaxTurnRate, 0.45, 0.1, 1),
    meanderAmplitude: clampRangeNumber(config.meanderAmplitude, 0.05, 0, 0.2),
    pTurnSignFlip: clamp01(config.pTurnSignFlip, 0.85),
    headingBias: clamp01(config.headingBias, 0.40),
    obstacleLookahead: clampRangeNumber(config.obstacleLookahead, 2, 1, 5),
    obstacleTurnGain: clamp01(config.obstacleTurnGain, 0.30),
    dangerTurnLookahead: clampRangeNumber(config.dangerTurnLookahead, 2, 1, 5),
    dangerTurnGain: clamp01(config.dangerTurnGain, 0.40),

    queenEggTicks: Math.floor(clampFiniteRangeNumber(config.queenEggTicks, 20, 1, 100)),
    queenEggFoodCost: clampNonNegativeNumber(config.queenEggFoodCost, 0),
    queenEggHealthCost: clampNonNegativeNumber(config.queenEggHealthCost, 0),
    queenLayingMinHealth: clamp01(config.queenLayingMinHealth, 0.2),
    queenLayingStoreRatio: clampFiniteRangeNumber(config.queenLayingStoreRatio, 1, 0, 10),
    queenLarvalFeedback: config.queenLarvalFeedback === true,
    queenLarvalBoost: clampFiniteRangeNumber(config.queenLarvalBoost, 0.2, 0, 2),
    queenLarvalFloor: clamp01(config.queenLarvalFloor, 0.6),
    queenLarvalCueTicks: Math.floor(clampFiniteRangeNumber(config.queenLarvalCueTicks, 200, 1, 5000)),
    queenLarvalCueDose: clamp01(config.queenLarvalCueDose, 0.1),
    foragerRestStoreRatio: clampFiniteRangeNumber(config.foragerRestStoreRatio, 2, 0, 20),
    nurseReversionUnderfedTicks: Math.floor(clampFiniteRangeNumber(config.nurseReversionUnderfedTicks, 40, 0, 600)),
    diggerFamineStoreRatio: clampFiniteRangeNumber(config.diggerFamineStoreRatio, 0.25, 0, 5),
    foragerScoutChance: clampFiniteRangeNumber(config.foragerScoutChance, 0.001, 0, 1),
    largePreyEnabled: Boolean(config.largePreyEnabled),
    largePreyIntervalTicks: Math.floor(clampFiniteRangeNumber(config.largePreyIntervalTicks, 1500, 1, 1000000)),
    largePreyPieces: Math.floor(clampFiniteRangeNumber(config.largePreyPieces, 15, 1, 100)),
    largePreyCaterpillarPieces: Math.floor(clampFiniteRangeNumber(config.largePreyCaterpillarPieces, 8, 1, 100)),
    largePreyMinHolders: Math.floor(clampFiniteRangeNumber(config.largePreyMinHolders, 2, 1, 8)),
    largePreyMaxHolders: Math.max(Math.floor(clampFiniteRangeNumber(config.largePreyMinHolders, 2, 1, 8)), Math.floor(clampFiniteRangeNumber(config.largePreyMaxHolders, 6, 1, 8))),
    largePreyIdleTicks: Math.floor(clampFiniteRangeNumber(config.largePreyIdleTicks, 600, 1, 1000000)),
    spiderEnabled: Boolean(config.spiderEnabled),
    spiderIntervalTicks: Math.floor(clampFiniteRangeNumber(config.spiderIntervalTicks, 4000, 1, 1000000)),
    spiderHealth: clampFiniteRangeNumber(config.spiderHealth, 120, 1, 2000),
    spiderSightRadius: clampFiniteRangeNumber(config.spiderSightRadius, 8, 2, 30),
    spiderChaseSpeed: clampFiniteRangeNumber(config.spiderChaseSpeed, 2, 0.25, 6),
    spiderEatTicks: Math.floor(clampFiniteRangeNumber(config.spiderEatTicks, 150, 1, 2000)),
    spiderAlertRadius: clampFiniteRangeNumber(config.spiderAlertRadius, 24, 2, 80),
    spiderQuorum: Math.floor(clampFiniteRangeNumber(config.spiderQuorum, 5, 1, 30)),
    spiderPieces: Math.floor(clampFiniteRangeNumber(config.spiderPieces, 30, 1, 200)),
    dayNightEnabled: Boolean(config.dayNightEnabled),
    dayLengthTicks: Math.floor(clampFiniteRangeNumber(config.dayLengthTicks, 1000, 1, 1000000)),
    surfaceTempMeanC: clampFiniteRangeNumber(config.surfaceTempMeanC, 22, -50, 80),
    surfaceTempAmplitudeC: clampFiniteRangeNumber(config.surfaceTempAmplitudeC, 10, 0, 60),
    forageMinTempC: clampFiniteRangeNumber(config.forageMinTempC, 13, -50, 80),
    forageMaxTempC: Math.max(clampFiniteRangeNumber(config.forageMinTempC, 13, -50, 80), clampFiniteRangeNumber(config.forageMaxTempC, 35, -50, 80)),
    seasonsEnabled: Boolean(config.seasonsEnabled),
    yearLengthDays: Math.floor(clampFiniteRangeNumber(config.yearLengthDays, 8, 1, 1000)),
    seasonAmplitudeC: clampFiniteRangeNumber(config.seasonAmplitudeC, 6, 0, 40),
    rainEnabled: Boolean(config.rainEnabled),
    rainChancePerDay: clamp01(config.rainChancePerDay, 0.33),
    rainLengthTicks: Math.floor(clampFiniteRangeNumber(config.rainLengthTicks, 150, 1, 1000000)),
    rainScentKeep: clamp01(config.rainScentKeep, 0.95),
    broodTemperatureEnabled: Boolean(config.broodTemperatureEnabled),
    broodMoveByTemperature: config.broodMoveByTemperature !== false,
    nestTempDampingDepth: clampFiniteRangeNumber(config.nestTempDampingDepth, 10, 0.1, 1000),
    broodOptimalTempC: clampFiniteRangeNumber(config.broodOptimalTempC, 27, -50, 80),
    broodEggOptimalTempC: clampFiniteRangeNumber(config.broodEggOptimalTempC, 25, -50, 80),
    broodPupaOptimalTempC: clampFiniteRangeNumber(config.broodPupaOptimalTempC, 30, -50, 80),
    broodMaxTempC: clampFiniteRangeNumber(config.broodMaxTempC, 38, -50, 90),
    broodTempQ10: clampFiniteRangeNumber(config.broodTempQ10, 2, 1, 5),
    broodTempHysteresisC: clampFiniteRangeNumber(config.broodTempHysteresisC, 4, 0, 20),
    broodTempOwnTrips: config.broodTempOwnTrips !== false,
    broodSeasonalTemp: config.broodSeasonalTemp === true,
    oophagyDelayTicks: Math.floor(clampFiniteRangeNumber(config.oophagyDelayTicks, 120, 1, 600)),
    oophagyRecycleNutrition: clampNonNegativeNumber(config.oophagyRecycleNutrition, 5),
    nestSpaceBaseCapacity: clampNonNegativeNumber(config.nestSpaceBaseCapacity, 300),
    nestSpaceTilesPerAnt: clampRangeNumber(config.nestSpaceTilesPerAnt, 40, 0.1, 200),
    trophallaxisRate: clampNonNegativeNumber(config.trophallaxisRate, 0),
    trophallaxisDonorMinHungerFraction: clamp01(config.trophallaxisDonorMinHungerFraction, 0.6),
    trophallaxisRecipientMaxHungerFraction: clamp01(config.trophallaxisRecipientMaxHungerFraction, 0.4),
    queenHungerDrain: clampNonNegativeNumber(config.queenHungerDrain, 0),
    queenEatNutrition: clampFiniteRangeNumber(config.queenEatNutrition, 5, 0, 20),
    queenHealthDrainRate: clampFiniteRangeNumber(config.queenHealthDrainRate, 7, 0, 20),
    queenLifespanTicks: Math.floor(clampFiniteRangeNumber(config.queenLifespanTicks, 210000, 0, 10000000)),
    queenHealthRecoveryPerNutrition: clampNonNegativeNumber(config.queenHealthRecoveryPerNutrition, 0),
    queenFoodRequestHealthThreshold: clamp01(config.queenFoodRequestHealthThreshold, 0.5),
    queenFoodRequestClearThreshold: clamp01(config.queenFoodRequestClearThreshold, 0.8),
    queenCourierPickupNutrition: clampNonNegativeNumber(config.queenCourierPickupNutrition, clampNonNegativeNumber(config.queenEatNutrition, 5)),
    // Queen succession: when the queen dies, after a delay a healthy worker
    // can be promoted (consuming a royal-jelly food cost) so the colony recovers
    // instead of ending permanently. Set delay to 0 and cost to 0 for instant,
    // free succession; raise the min-health fraction to require fitter heirs.
    queenSuccessionDelayTicks: clampPositiveInt(config.queenSuccessionDelayTicks, 150, 0),
    queenSuccessionFoodCost: clampNonNegativeNumber(config.queenSuccessionFoodCost, 60),
    queenSuccessionMinHealthFraction: clamp01(config.queenSuccessionMinHealthFraction, 0.5),
    // Vitality a worker or brood heir arrives with (fractions of max).
    queenSuccessionHeirHealthFraction: clamp01(config.queenSuccessionHeirHealthFraction, 0.9),
    queenSuccessionHeirHungerFraction: clamp01(config.queenSuccessionHeirHungerFraction, 0.8),
    // Breeders are preferred heirs: shorter wait, cheaper royal jelly.
    queenSuccessionBreederDelayTicks: clampPositiveInt(config.queenSuccessionBreederDelayTicks, 30, 0),
    queenSuccessionBreederFoodCost: clampNonNegativeNumber(config.queenSuccessionBreederFoodCost, 20),
    // Food respawn (FoodEconomySystem, v0.50.0 dual-trigger): drop fresh food when
    // EITHER free surface pellets fall below minSurfacePellets OR any colony's
    // larder falls below max(foodMinReserve, ants*foodReservePerAnt). A
    // cooldown bounds the rate (hunger trigger isn't self-limiting). Fixes the
    // RCA cause #2 — see docs/starvation-collapse-rca-2026-06-02.md.
    minSurfacePellets: clampPositiveInt(config.minSurfacePellets, 200, 0),
    maxSurfacePellets: clampPositiveInt(config.maxSurfacePellets, 500, 0),
    foodReservePerAnt: clampNonNegativeNumber(config.foodReservePerAnt, 12),
    foodMinReserve: clampNonNegativeNumber(config.foodMinReserve, 150),
    exclusiveFoodContacts: config.exclusiveFoodContacts === 1 || config.exclusiveFoodContacts === true ? 1 : 0,
    larvalOnlyFeeding: config.larvalOnlyFeeding === 1 || config.larvalOnlyFeeding === true ? 1 : 0,
    foodSupplyMode: Math.floor(clampFiniteRangeNumber(config.foodSupplyMode, 0, 0, 2)),
    foodRespawnCooldownTicks: clampPositiveInt(config.foodRespawnCooldownTicks, 60, 0),
    foodDropDistanceMin: clampNonNegativeNumber(config.foodDropDistanceMin, 30),
    foodDropDistanceRange: clampNonNegativeNumber(config.foodDropDistanceRange, 30),
    broodDevelopmentNutrition: config.broodDevelopmentNutrition == null
      ? undefined : clampNonNegativeNumber(config.broodDevelopmentNutrition, 24),
    nurseBroodRation: clampNonNegativeNumber(config.nurseBroodRation, 4),
    broodFoodDrainRate: clampNonNegativeNumber(config.broodFoodDrainRate, 0),
    broodGestationSeconds: clampNonNegativeNumber(config.broodGestationSeconds, 1),
    larvaeCrowdingThreshold: Math.floor(clampFiniteRangeNumber(config.larvaeCrowdingThreshold, 8, 0, 100)),
    nestChoreRadius: clampFiniteRangeNumber(config.nestChoreRadius, 24, 4, 64),
    storeSpreadMinDensity: clampFiniteRangeNumber(config.storeSpreadMinDensity, 16, 4, 36),

    workerEatNutrition: clampFiniteRangeNumber(config.workerEatNutrition, 25, 0, 100),
    starvationRecoveryHealth: clampNonNegativeNumber(config.starvationRecoveryHealth, 0),
    healthDrainRate: clampNonNegativeNumber(config.healthDrainRate, 0),
    healthRegenRate: clampNonNegativeNumber(config.healthRegenRate, 0),
    healthWorkIdleDrainRate: clampNonNegativeNumber(config.healthWorkIdleDrainRate, 0),
    healthWorkMoveDrainRate: clampNonNegativeNumber(config.healthWorkMoveDrainRate, 0),
    healthWorkCarryDrainRate: clampNonNegativeNumber(config.healthWorkCarryDrainRate, 0),
    healthWorkFightDrainRate: clampNonNegativeNumber(config.healthWorkFightDrainRate, 0),
    combatEngageChance: clamp01(config.combatEngageChance, 0.25),
    redAggressionMultiplier: clampFiniteRangeNumber(config.redAggressionMultiplier, 2, 1, 4),
    combatPursuitTicks: clampPositiveInt(config.combatPursuitTicks, 30),
    combatPursuitCooldownTicks: clampPositiveInt(config.combatPursuitCooldownTicks, 30),
    combatSenseRadius: Math.floor(clampFiniteRangeNumber(config.combatSenseRadius, 6, 1, 12)),
    enemySeekBias: clamp01(config.enemySeekBias, 0.5),
    combatDuelSeconds: clampFiniteRangeNumber(config.combatDuelSeconds, 3, 0.5, 10),
    combatWorkerDamage,
    combatSoldierDamage,
    combatCloseFightMargin: clamp01(config.combatCloseFightMargin, 0.2),
    combatCloseFightWinChance: clampFiniteRangeNumber(config.combatCloseFightWinChance, 0.6, 0.5, 1),
    combatWoundMinHealthFraction,
    combatWoundMaxHealthFraction,
    healthEatRecoveryRate: clampNonNegativeNumber(config.healthEatRecoveryRate, 0),
    workerEmergencyEatNutrition: clampNonNegativeNumber(config.workerEmergencyEatNutrition, 0),
    carryingHungerDrainRate: clampNonNegativeNumber(config.carryingHungerDrainRate, 0),
    fightingHungerDrainRate: clampNonNegativeNumber(config.fightingHungerDrainRate, 0),

    soldierSpawnChance: clamp01(config.soldierSpawnChance, 0),
    foodVisionRadius: clampPositiveInt(config.foodVisionRadius, 1),
    surfaceFoodSearchMaxMissTicks: clampPositiveInt(config.surfaceFoodSearchMaxMissTicks, 90),
    surfaceReturnToNestHungerThreshold: clamp01(config.surfaceReturnToNestHungerThreshold, 0.25),
    homeDepositMinDistance: clampFiniteRangeNumber(config.homeDepositMinDistance, 20, 0, 100),
    nearEntranceScatterRadius: clampNonNegativeNumber(config.nearEntranceScatterRadius, 0),
    foodTrailDistanceScale: clampNonNegativeNumber(config.foodTrailDistanceScale, 1.0),
    foodDepositMinDistance: clampFiniteRangeNumber(config.foodDepositMinDistance, 8, 0, 200),
    maxFoodTrailScale: Math.max(1, clampNonNegativeNumber(config.maxFoodTrailScale, 4.0)),
    homeScentBaseWeight: clampNonNegativeNumber(config.homeScentBaseWeight, 1),
    homeScentSearchStateScale: clampNonNegativeNumber(config.homeScentSearchStateScale, 1),
    homeScentReturnStateScale: clampNonNegativeNumber(config.homeScentReturnStateScale, 1),
    homeScentFalloffStartDist: clampNonNegativeNumber(config.homeScentFalloffStartDist, 0),
    homeScentFalloffEndDist: clampNonNegativeNumber(config.homeScentFalloffEndDist, 1),
    homeScentMinFalloff: clamp01(config.homeScentMinFalloff, 0),
    homeScentMaxContributionPerStep: clampNonNegativeNumber(config.homeScentMaxContributionPerStep, 1),
    homeTieBiasScale: clampNonNegativeNumber(config.homeTieBiasScale, 0.01),
    foodTieBiasScale: clampNonNegativeNumber(config.foodTieBiasScale, 0.01),
    debugSteeringContributions: Boolean(config.debugSteeringContributions),
    debugSteeringLogIntervalTicks: clampPositiveInt(config.debugSteeringLogIntervalTicks, 1),

    followAlpha: clampNonNegativeNumber(config.followAlpha, 0),
    followBeta: clampNonNegativeNumber(config.followBeta, 0),
    momentumBias: clampNonNegativeNumber(config.momentumBias, 0),
    reversePenalty: clampNonNegativeNumber(config.reversePenalty, 0),
    // dangerAvoidanceWeight multiplies danger pheromone into every per-step
    // steering weight; an undefined value from a partial config would NaN-poison
    // movement, so guard it at the boundary (fallback mirrors steering.js).
    dangerAvoidanceWeight: clampNonNegativeNumber(config.dangerAvoidanceWeight, 1.25),
    dangerSteerScale: clampFiniteRangeNumber(config.dangerSteerScale, 5, 0, 50),
    nestEatCooldownTicks: clampPositiveInt(config.nestEatCooldownTicks, 30),
    trailGravitationGain: clampNonNegativeNumber(config.trailGravitationGain, 0.4),
    trailGravitationRadius: clampNonNegativeNumber(config.trailGravitationRadius, 3),
    trailGravitationMinTrail: clampNonNegativeNumber(config.trailGravitationMinTrail, 0.5),
    trailGravitationMax: clampNonNegativeNumber(config.trailGravitationMax, 4.0),

    // Adaptive recruitment decay (adaptiveTrail): a NaN in either knob makes
    // ant._recruitBudget NaN in decisions.js, and `recruitFactor > 0` then
    // fails forever — every food-trail deposit silently stops. Guard both at
    // the boundary (fallbacks match getDefaultConfig, Phase 0 rule).
    recruitDecayPerStep: clamp01(config.recruitDecayPerStep, 0.97),
    recruitRichBudget: clampNonNegativeNumber(config.recruitRichBudget, 1.6),

    // Depletion-reactive decay (ON by default since v0.47.0). depletionReactive is
    // a plain flag; the rest are guarded so a partial config can't NaN-poison the
    // harvest field or the extra-evaporation multiplier. Fallbacks match the
    // shipped getDefaultConfig() values (Phase 0 rule: no silent physics drift).
    depletionReactive: config.depletionReactive === undefined ? true : Boolean(config.depletionReactive),
    harvestRadius: clampFiniteRangeNumber(config.harvestRadius, 10, 0, 64),
    harvestDeposit: clampNonNegativeNumber(config.harvestDeposit, 1.0),
    harvestMaxClamp: Math.max(1e-6, clampNonNegativeNumber(config.harvestMaxClamp, 2.0)),
    evapHarvest: clampNonNegativeNumber(config.evapHarvest, 0.5),
    harvestProtectRef: Math.max(1e-6, clampNonNegativeNumber(config.harvestProtectRef, 0.2)),
    depletionDecayBoost: clampNonNegativeNumber(config.depletionDecayBoost, 0.3),
    // Two-pheromone recruitment (config.dualPheromone, default off). A plain flag;
    // the channel params mirror the toFood evap/diff clamps. Fallbacks match
    // getDefaultConfig() (Phase 0 rule: no silent physics drift).
    dualPheromone: Boolean(config.dualPheromone),
    // Experimental lagged nest-exit scent (default off = instant exit field).
    exitScentField: config.exitScentField !== false,
    evapRecruit: clampNonNegativeNumber(config.evapRecruit, 0.6),
    diffRecruit: clamp01(config.diffRecruit, 0.08),
    depositRecruit: clampNonNegativeNumber(config.depositRecruit, 2.0),
    recruitFollowWeight: clampNonNegativeNumber(config.recruitFollowWeight, 1.0),
    recruitRichOnly: config.recruitRichOnly === undefined ? true : Boolean(config.recruitRichOnly),
    // Exploration / dispersion field physics (config.explorationField). Repulsive
    // marker: slow evap, no diffusion. Fallbacks match getDefaultConfig().
    evapExplored: clampNonNegativeNumber(config.evapExplored, 0.1),
    diffExplored: clamp01(config.diffExplored, 0.0),
    explorationField: Boolean(config.explorationField),
    exploreAvoidWeight: clampNonNegativeNumber(config.exploreAvoidWeight, 1.0),
    depositExplored: clampNonNegativeNumber(config.depositExplored, 0.5),
    depletedRepulseDeposit: clampNonNegativeNumber(config.depletedRepulseDeposit, 2.0),
    depletedRepulseRadius: clampFiniteRangeNumber(config.depletedRepulseRadius, 6, 0, 64),
    depletedRepulseThreshold: clampFiniteRangeNumber(config.depletedRepulseThreshold, 2, 0, 50),
  };
}

/**
 * Snapshot a single tile as a typed patch-state object.
 */
export function getPatchCellState(world, foodPellets, x, y) {
  if (!world.inBounds(x, y)) return null;
  const idx = world.index(x, y);
  const pelletCount = foodPellets.reduce((count, pellet) => {
    if (pellet.x !== x || pellet.y !== y) return count;
    if (pellet.takenByAntId != null) return count;
    return count + 1;
  }, 0);

  return {
    x,
    y,
    terrain: {
      code: world.terrain[idx],
      kind: TERRAIN_TO_KIND[world.terrain[idx]] || PATCH_TERRAIN_KIND.SURFACE_GROUND,
      passable: world.isPassable(x, y),
      underground: world.isBelowSurface(x, y),
    },
    food: {
      groundUnits: world.food[idx],
      pellets: pelletCount,
    },
    pheromones: {
      toFood: world.toFood[idx],
      toHome: world.toHome[idx],
      danger: world.danger[idx],
    },
    hazard: world.terrain[idx] === TERRAIN.HAZARD,
  };
}
