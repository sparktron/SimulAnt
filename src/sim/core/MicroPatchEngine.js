import { getPatchCellState, sanitizeTickConfig } from './SimulationTypes.js';

/*
    Local-rules simulation: encapsulates three deterministic phases.

    Responsibilities:
    - Accepts world/colony/dig system references
    - Receives external state (food pellets, nest entrances) each tick
    - Enforces strict phase ordering for determinism
    - Validates config before each phase

    Phase order (FIXED, DO NOT REORDER):
    1. Colony updates + local combat: both colonies act, then collisions resolve
    2. DigSystem.update: tunneling fronts advance, dirt carriers assigned
    3. World.updatePheromones: evaporation + diffusion of all three fields

    This order ensures:
    - Ants move/deposit before their pheromones spread (prevents lookahead)
    - Digging creates passages for next tick's ant movement
    - Pheromone diffusion only happens after all deposits are complete

    Changing phase order will break emergent behavior (even if the code still runs).
*/
export class MicroPatchEngine {
  constructor(world, colony, digSystem, rivalColony = null, combatSystem = null, rivalDigSystem = null) {
    this.world = world;
    this.colony = colony;
    this.digSystem = digSystem;
    this.rivalColony = rivalColony;
    this.combatSystem = combatSystem;
    this.rivalDigSystem = rivalDigSystem;
    this.colony.opponentColony = rivalColony;
    if (rivalColony) rivalColony.opponentColony = colony;
  }

  setExternalState({ foodPellets, nestEntrances, rivalNestEntrances = [] }) {
    this.colony.setSurfaceFoodPellets(foodPellets);
    this.colony.setNestEntrances(nestEntrances);
    if (this.rivalColony) {
      this.rivalColony.setSurfaceFoodPellets(foodPellets);
      this.rivalColony.setNestEntrances(rivalNestEntrances);
    }
  }

  update({ tick, config }) {
    const safeConfig = sanitizeTickConfig(config);
    // The world clock is an environment value ants read locally
    // (docs/day-night-temperature-design.md); set before any ant decides.
    this.world.clockTick = tick;

    // Phase 1: per-ant sensing/decisions + local interactions.
    this.colony.update(safeConfig);
    if (this.rivalColony) this.rivalColony.update(safeConfig);
    if (this.rivalColony && this.combatSystem) {
      this.combatSystem.resolve(this.colony, this.rivalColony, safeConfig);
    }

    // Phase 2: underground excavation front progression.
    this.digSystem.update(safeConfig);
    if (this.rivalDigSystem) this.rivalDigSystem.update(safeConfig);

    // Phase 3: global field transforms from local diffusion/evaporation rules.
    this.world.updatePheromones(safeConfig, tick);
  }

  getPatchState(x, y, foodPellets) {
    return getPatchCellState(this.world, foodPellets, x, y);
  }
}
