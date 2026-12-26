import { isRaining } from '../WorldClock.js';

/**
 * Tick scheduler contract:
 * 1) Macro update (strategic context)
 * 2) Micro update (sense -> decide/act -> resolve/apply)
 *
 * Stable order and monotonic tick progression are mandatory for determinism.
 */
export class TickScheduler {
  constructor({ macroEngine, microEngine }) {
    this.macroEngine = macroEngine;
    this.microEngine = microEngine;
  }

  runTick(context) {
    const {
      tick,
      config,
      foodPellets,
      nestEntrances,
      rivalNestEntrances,
      configIsSanitized = false,
    } = context;
    if (!Number.isInteger(tick) || tick <= 0) {
      throw new Error(`TickScheduler expected positive integer tick, received: ${tick}`);
    }

    // World clock (docs/day-night-temperature-design.md): a pure function of
    // the tick, set before either phase runs. Both phases move ants (the rival
    // colony updates in Macro), so setting it any later would let a loaded save
    // see a stale clock for one phase and replay differently.
    // Rain (docs/rain-design.md) follows from the tick and the run's seed.
    const { world } = this.microEngine;
    if (world) {
      world.clockTick = tick;
      world.raining = isRaining(tick, config, world.weatherSeed);
    }
    this.macroEngine.update({ tick, config });
    this.microEngine.setExternalState({ foodPellets, nestEntrances, rivalNestEntrances });
    this.microEngine.update({ tick, config, ...(configIsSanitized ? { configIsSanitized: true } : {}) });
  }
}
