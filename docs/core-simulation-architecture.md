# Core Simulation Architecture (Deterministic)

## Update plan (incremental)

1. Separate the simulation into explicit boundaries: macro strategy, micro patch simulation, and tick scheduler.
2. Keep existing gameplay behavior by preserving existing per-tick phase order.
3. Add typed patch-state models for terrain/food/pheromones/hazards for testability and UI reads.
4. Validate/sanitize tick config at the simulation boundary to avoid undefined state transitions.
5. Add deterministic and locality-focused tests before expanding macro behavior.

## Module boundaries

- `TickScheduler`: deterministic orchestration only.
- `MacroEngine`: strategic territory layer boundary (currently stable/no-op state transitions).
- `MicroPatchEngine`: deterministic local rules for ants, digging, and pheromone fields.
- `CombatSystem`: deterministic contact, timed duels and group combat.
- `SimulationTypes`: typed patch-state snapshot + config sanitization.

## Deterministic tick contract

The scheduler first sets the tick and seeded rain state. The simulation then runs in this order.

1. **Macro phase** (`MacroEngine.update`)  
   - Strategic state only. No randomness outside supplied seeded RNG systems.
2. **Micro phase** (`MicroPatchEngine.update`)  
   1. Black colony update (`colony.update`): local sensing, movement, resource
      interactions, vitals, and hazards.
   2. Red colony update (`rivalColony.update`) using the same local rules and
      shared surface food field.
   3. Combat resolution (`combatSystem.resolve`): advance fights, start new
      engagements, admit nearby joiners, then remove casualties.
   4. Dig updates (`digSystem.update`, then `rivalDigSystem.update`): deterministic front iteration with seeded randomness and bounded safety loops.
   5. Pheromone update (`world.updatePheromones`): evaporation every tick, diffusion on `tick % diffIntervalTicks === 0`.
3. **Global food-economy phase** (`FoodEconomySystem.update`)
   - Monitors surface supply plus both colonies' population-scaled reserves.
   - Selects the greatest normalized reserve shortfall and places the seeded
     random drop in the configured distance band around that colony's home.

4. **Large prey** moves items and holders, resolves deliveries and spawns prey.
5. **Antlions** update occupied pits, attacks and spawning.
6. **Predators** update spiders, bites and spider corpses.
7. **Stats** sample the black colony and world every 30 ticks.

Steps 3–7 run in `SimulationCore.update` after the scheduler returns.
Both colonies update in Micro. Macro currently performs no ant movement.

### Conflict-resolution rules

- **Movement arbitration**: ants are updated in stable array order; earlier ants claim opportunities first (e.g., pellets).
- **Food pickup conflict**: first ant to mark a pellet (`takenByAntId`) owns it; pellet is removed once claimed.
- **Rival collision conflict**: opposing pairs are visited in stable colony and
  ant-array order. Each ant can enter at most one battle per tick.
- **Combat** uses same-tile contact or adjacency when either opponent hunts.
  With engagement enabled, a soldier commits on contact. Other pairs roll
  the aggression-adjusted chance. Nearby free hunters can join. Each side
  splits incoming damage over living members. At timeout the losing side
  loses its weakest participant and the winning side takes wounds.
- **Ant actions**: behavior branches return `{ moved, allowFallback }`. Completed
  local work and intentional waiting suppress fallback movement; failed movement
  attempts may request one pheromone-guided fallback step.
- **Hazard effects**: hazard kill checks are local to the ant tile. The initial
  tile is checked before decisions and a changed tile is checked after the final
  movement, including fallback, so ordinary movement resolves hazard entry in the same tick.
  Later movement by large prey is outside this check.
- **Pheromone decay/spread** combines evaporation with diffusion on diffusion ticks. Depletion decay and rain washing follow the field updates.
- **Dig conflicts**: front progress is bounded and sanitized; invalid saved values are clamped before update.

## Why this supports emergence without a director

The scheduler only enforces deterministic sequencing; it does not author outcomes. Colony growth, trail networks, digging topology, and risk patterns continue to emerge from local rules and seeded randomness in ants/dig fronts rather than central orchestration.
