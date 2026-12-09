# Large prey with group transport (design, 2026-12-08)

Behavior review item 15. **v1 and v2 are built (v0.98.0). v3
(the A/B) passed on 2026-12-09; on by default since v0.99.0.** The numbers are starting values, not tuned ones.

## As built (v0.98.0)

"Drop beetle" (under "More actions", surface view) drops one at the last map
position. Where the code differs from, or adds to, the rules below:

- `largePreyEnabled` gates only natural spawning. A dropped beetle is always
  hauled.
- "Idle" means no new ground gained toward home, so it also ends a stuck haul.
  An unfound beetle breaks into pellets after the same 600 ticks.
- Dropping a second beetle replaces the first.
- The first holder lays the trail once per tile moved.
- The spawn interval is `largePreyIntervalTicks`.

Headless check, 12 seeds, dropped 30 tiles up from the black entrance after 600
ticks: all 12 reached it, in 122–456 ticks (median 193). This only shows the
haul works; it says nothing about the effect on the colony.

## What you would see

Now and then a dead beetle appears on the surface. A forager finds it, others
join, and once enough hold it they drag it slowly home. At the entrance they
cut it up and carry the pieces down.

## Drag it, or cut it up where it lies?

Cutting it up on the spot is much simpler, but it would look like the pellet
clusters the game already has. **Recommendation: drag it.** The shared haul is
the point of the feature.

## Rules (all local)

**The item.** One entity, not a `FoodPellet`: `{ id, x, y, pieces, colonyId,
holders, idleTicks }`. It has a one-tile footprint in the simulation and is
drawn larger.

**Spawning.** A new `LargePreySystem` with its own seeded stream
(`<seed>:large-prey`, as `AntLionSystem` does). At most one on the map, about
every 1,500 ticks, on open ground 30–60 tiles from a randomly chosen colony.
It is worth 15 pieces of 40 nutrition (600).

**Joining.** A surface forager that is empty-handed, not low on health and
within `foodVisionRadius` walks to the item in preference to pellets. When
adjacent it takes hold (`ant.haulingPreyId`, state `HAUL`). At most 6 holders,
all from the colony that took hold first.

**Hauling.** With 2 or more holders the item moves one tile every 8 / holders
ticks (2 holders: every 4 ticks). The step is chosen the way a food carrier
already steers home, from the first holder's position, so walls and entrances
need no new pathfinding. Holders move with it through `moveAntInGrid`.

**Trail.** Only the first holder lays the normal `toFood` deposit. No new
channel and no stronger trail: `docs/pheromone-strategy.md` shows that extra
recruitment and stickier trails both lose food.

**Letting go.** A holder drops out if it dies, is trapped, enters a duel or
becomes low on health. With fewer than 2 holders the item stops. After 600
idle ticks it breaks into ordinary pellets where it lies.

**Arrival.** Within 2 tiles of the entrance it breaks up. Each holder takes one
piece as a normal food load; the rest become surface pellets there. Nest
storage, nurses and the food ledger need no changes.

## Where the code goes

| Part | Change |
|---|---|
| `src/sim/systems/LargePreySystem.js` (new) | spawn, holders, movement, break-up, save/load |
| `src/sim/SimulationCore.js` | call it after `foodEconomySystem.update`; save, load, clear, eraser |
| `src/sim/ant.js`, `ant/decisions.js` | join; a hauling ant holds still like a duelling one |
| `src/render/SurfaceRenderer.js` | beetle sprite |
| `src/ui/params.js` | `largePreyEnabled`, interval, pieces, min and max holders, idle limit |

`TickScheduler` and its phase order do not change. Saves gain optional fields,
so old saves still load (MINOR version).

## Risks

- **Food economy.** One item (600) is small beside one ordinary food drop
  (about 98 pellets, 3,900). The bigger risk is the 6 foragers it ties up.
- **Chaotic comparisons.** A separate spawn stream keeps runs with the feature
  off identical to today, but any run with it on diverges, so compare means
  over many seeds.
- **Stuck hauls** behind walls or water. The idle limit bounds the damage.
- **Ant lions** on the route can take holders. That is acceptable.

## Build order

1. **v1:** spawn, render, save/load and break-up, off by default, plus a debug
   button that drops one at the cursor.
2. **v2:** joining and hauling. Check by eye in the browser.
3. **v3:** A/B, then turn it on by default if it passes.

Tests: no movement with one holder; speed rises with holders; a dead or
duelling holder lets go; the ant grid stays correct; arrival yields exactly 15
pieces; save/load mid-haul; same seed gives the same run; feature off matches
the replay baseline.

## Pass criteria for v3

24 seeds, 16,000 ticks, on against off:

- at least 60% of spawned items reach an entrance;
- ants and mean food store not worse by more than 2 SE;
- no queen deaths and starvation under 1 per colony;
- holder counts never exceed the cap.

## v3 result (2026-12-09, v0.98.0): passes

Harness `bench/large-prey-ab.mjs`, seeds `ab1`..`ab24`, 16,000 ticks, window
8,001–16,000, both colonies averaged per seed, ± SE over 24 seeds, paired
(on minus off). Raw rows: `bench/results/large-prey-ab-2026-12-09.csv`.
Not pre-registered beyond the criteria below; the harness was smoke-tested on
one non-experiment seed.

| measure | off | on | diff |
|---|---|---|---|
| window ants | 226.9 | 229.6 | +2.7 ± 2.5 |
| final ants | 215.5 | 213.1 | −2.4 ± 4.7 |
| window mean store | 1816 | 1814 | −2 ± 106 |
| window min store | 31 | 87 | +57 ± 46 |
| starvation deaths per colony | 0.33 | 0.31 | −0.02 ± 0.10 |

- 215 beetles spawned (about 9 per run). Of the 211 that finished, 201 (95%)
  reached an entrance and 10 broke up where they lay; 4 were still on the map.
- Holders never exceeded 6. No queen deaths in either arm.
- Every criterion holds; the effect on ants and food is within noise. One item
  is small beside the food economy, as predicted.
- "Reached an entrance" is judged by the last position seen (within 4 tiles of
  the owning colony's nearest entrance).

## Left out of v1

Live prey that fights back, a tug-of-war between colonies, soldiers guarding
the haul, and more than one item at a time.

## Decisions for you

1. Drag home (recommended) or cut up on the spot?
2. On by default once it passes (recommended), or a toggle that stays off?

## Caterpillar (v0.100.0)

A second kind of large prey. `item.kind` is `'beetle'` or `'caterpillar'`
(`PREY_KINDS` in `LargePreySystem.js`); saves without a kind load as beetles.

| | Beetle | Caterpillar |
|---|---|---|
| Pieces | 15 (`largePreyPieces`) | 8 (`largePreyCaterpillarPieces`) |
| Haul | 8 ticks per tile per holder | 5 ticks per tile per holder |
| Natural spawns | ~60% | ~40% (drawn from the system's own RNG after placement) |
| Button | Drop beetle | Drop caterpillar |

Re-run of the 24-seed A/B (16,000 ticks, same harness) with caterpillars in the
mix, on vs the original off arm: ants +1.8 ± 2.9, food +79 ± 107, starvation
deaths +0.04 ± 0.12, no queen deaths; 215 items spawned, 202 delivered, 11 broke
up, 2 still out at the end. Still no measurable effect. The 360-tick replay
baseline is unchanged (no spawn happens that early).
