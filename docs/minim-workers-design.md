# Minim workers in the first generation (P2)

**Status:** v1 (looks only) built in v0.119.0; v2 not started. The founding
measurements below are from v0.117.0.

## Idea

A real colony's first workers, the minims, are small. They forage, dig and nurse
so the queen only has to lay, and later workers grow to full size
(`docs/original-simant-notes.md`, "Colony life cycle").

## How often does a run start from a founding queen?

Never. `SimulationCore` builds both colonies as `new Colony(world, rng, 40, …)`:
a queen, 36 workers and 4 soldiers of mixed ages, and 2,000 stored food. There
is no other start mode. When a queen dies, an heir takes over the existing
colony, so succession is not a founding either.

Measured at default settings on seeds m1 and m2, both colonies: 8,000 ticks for
the first row, 6,000 for the others. Those had the starting ants cut down at
tick 0 and kept the 2,000 food.

| start | first hatch | 40th hatch | ants at 6,000 |
|---|---|---|---|
| 40 ants (the real start) | tick 340–360 | about 1,170 | 197–236 |
| 10 workers | tick 360 | about 1,170 | 169–187 |
| 4 workers | tick 360 | about 1,170 | 173–201 |
| queen alone | none | none | 0 |

- The population never fell below 38 from the normal start, so
  colonies do not shrink back to a founding stage either.
- The starting ants are a clear first generation. Half are gone by tick
  3,800–5,100 and nearly all by 8,000. They are about a third of the colony at
  tick 2,000.
- A queen alone raises nothing: brood is fed only by nurses. A true founding
  start would need new rules for a queen rearing brood from her reserves.

## Proposal

Treat the starting workers as the minims. Every player then sees them, from the
first tick, in both colonies.

**v1, looks only:**

- Each ant gets `bodySize`, default 1. The 36 starting workers get 0.75.
- The next 40 worker hatchlings ramp evenly from 0.75 to 1, which ends around
  tick 1,200. The size is fixed at hatching, from the colony's birth count.
- Soldiers and breeders stay at 1. (Real first broods have no majors; removing
  the 4 starting soldiers would change combat, so v1 leaves them.)
- Both views draw the ant at that size, in all five skins. The inspector shows
  "minim".
- No RNG draws, and nothing in the simulation reads `bodySize`.
- Saves store `bodySize` only when it is not 1. Old saves load at 1.

**v2, only if wanted:** let size affect upkeep, carrying, health and fight
damage, behind a switch that is off by default. Smaller loads and weaker
fighters fall exactly on the early game, when the food store is being built, so
this needs an A/B on early food and population as well as the late window.

**Not in scope:** a queen-only start. It is a separate feature (a start option
plus queen-fed first brood), worth its own backlog item if a founding phase is
wanted for play.

## As built (v0.119.0)

- `hatchBodySize(role, birthNumber)` in `src/sim/colony.js` sets the size: 0.75
  up to birth 40, then evenly up to 1 at birth 80. `drawAntAtSize` in
  `src/render/antLook.js` scales the skin's drawing about the ant's tile centre,
  so cargo and the selection ring shrink with the ant.
- One difference from the proposal: the ramp counts all births, not only
  workers. A soldier or breeder that hatches in it uses up a step.
- The inspector says "minim" below 0.875, so for the starting workers and about
  the first half of the ramp.
- Browser check: 0.75 is clearly smaller in all five skins at zoom 5 and up, and
  reads separately from the callow tint, so it stays. At zoom 2 the difference
  is hard to see. The retro sprite loses some leg pixels but still reads as an
  ant, so no separate small sprite was drawn.

## Tests for v1

In `test/minim-workers.test.mjs`, plus the replay baseline.

- The 36 starting workers have 0.75; starting soldiers have 1.
- Hatchlings ramp to 1 and stay there; the queen's heir is unaffected.
- `bodySize` survives save and load, and an old save loads at 1.
- A run matches v0.118.0 once `bodySize` is removed from the save. The captured
  replay hash in `test/simulation-core.test.mjs` changed for that field
  alone.

## Risks

- At low zoom a 25% smaller ant may be hard to notice, and the pixel-art skins
  may need a drawn small sprite, not a scaled one. Check in the browser before
  settling on 0.75.
- Young ants already have a lighter "callow" tint, so size must read as a
  separate cue.
