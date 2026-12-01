# Nest chores: idle nurses spread brood, idle diggers spread food (v0.83.0, 2026-12-01)

Why: the user reported "clumping in the nest" and that "the food and larvae
aren't distributed evenly around the nest", and asked that this be a job for
nurses and diggers when they have nothing else to do.

## Defects found in review (code at `b821dd3`, v0.82.1)

1. **All brood sat on a single tile.** `#updateBrood` and egg laying put every
   larva on `findChamberTile(homeX+4, homeY+6)`, the same tile each time. No
   ant ever moved a larva, so the brood pile was one tile deep and grew.
2. **`spreadLarvae` was a no-op.** It was only called when the count was above
   `larvaeCrowdingThreshold`, and it re-picked the same chamber tile. It is
   now `relieveBroodCrowding`.
3. **All rations came from one tile.** Nurses fetched brood food from
   `getNestRationPoint()`, one fixed tile, whatever stack was nearest. Every
   nurse in the colony queued on that tile.
4. **No feeding claims.** Every nurse picked the *nearest* hungry larva. With
   all larvae on one tile, that meant every nurse converged on the same spot,
   the main source of the nest clumping.
5. **Food was stored in one blob next to the queen.** Forager drops filled the
   nearest free stack slots, so stores grew as a 3×3 block of 4-pellet stacks
   (density 36, the maximum). Some of those stacks sat on the brood tile.
6. **Carried cargo rendered wrong.** `carryingType` was not synced for food or
   larva cargo in every path (now centralised in `carryingTypeFor`).
7. **Destination-field LRU thrash (not fixed, follow-up).** The per-target BFS
   cache holds 24 entries. With many distinct nest targets it evicts
   constantly. Runtime is unchanged in this A/B, but it caps how many distinct
   chore targets are cheap.
8. **Idle nurses wander onto the surface (not fixed, follow-up).** A nurse
   with no hungry larva and no chore falls through to the generic wander and
   can leave the nest.

## What changed

- **Eggs are laid on the queen's tile** when she stands on a chamber tile.
- **Brood chore (nurses).** An idle nurse looks within `nestChoreRadius` (24)
  for a *misplaced* larva: on the queen's tile, on a stacked tile, with two or
  more larva neighbours, or too close to the mouth (< 5 exit steps). It picks
  the larva up (`larva.carriedBy`), carries it to the nearest *strict brood
  spot* (no larva on the tile, at most one larva neighbour, reachable, not the
  queen's tile, not a food tile, at least 5 steps from the mouth), and puts it
  down. Each move lowers the number of adjacent larva pairs, so the chore
  terminates. A larva whose carrier dies is put down where the carrier stood.
- **Store chore (diggers).** A digger with no dig target looks for a stored
  pellet on a 3×3 patch with density ≥ `storeSpreadMinDensity` (16) and moves
  it to a free chamber tile with a lower density, at least 4 steps from the
  mouth and off the brood. The pellet in transit (`stored-food` cargo) stays
  in `foodStored` through `_foodLedgerAdjustment`. The ledger stays exact on
  every tick (tested).
- **Feed claims.** A nurse fetching a ration claims its target larva tile.
  Other nurses skip a tile once its claims cover its hungry larvae.
- **Rations come from the nearest stack**, not one fixed tile
  (`findRationSource` / `consumeRationAt`). A short stack is topped up from
  the others.
- **Foragers do not drop food on brood tiles.**
- Claims and chore targets rebuild every tick from `ant.nestTask` (TTL 40), so
  no ant holds a stale claim. `nestTask` and `carriedBy` round-trip through
  save/load.
- Ants that finish a chore rest for 30 ticks. They give up a chore after 240
  ticks, or a carry after 200.

## A/B

Setup: production defaults, seeds ab1..ab6, 6,000 ticks each. Metrics are
sampled every 25 ticks over t 3,001–6,000. Old = `b821dd3` (a worktree of
HEAD), new = this change. The probe was `ab-probe.mjs` (scratchpad, not
committed).

- *Clump share*: underground ants ≥ 5 steps from the mouth with ≥ 4 other ants
  in their 3×3.
- *Larva pairs per larva*: adjacent (Chebyshev ≤ 1) larva pairs ÷ larvae.
- *Max food density*: the densest 3×3 patch of stored pellets.

| seed | clump old → new | larva pairs old → new | max food density old → new | ants old → new | min store old → new |
|---|---|---|---|---|---|
| ab1 | 0.325 → 0.012 | 4.90 → 0.38 | 34.9 → 16.6 | 196 → 188 | 0 → 475 |
| ab2 | 0.251 → 0.013 | 5.07 → 0.32 | 34.9 → 15.5 | 179 → 191 | 0 → 659 |
| ab3 | 0.309 → 0.014 | 5.19 → 0.25 | 36.0 → 17.2 | 205 → 184 | 443 → 739 |
| ab4 | 0.249 → 0.013 | 5.34 → 0.34 | 36.0 → 17.2 | 197 → 187 | 844 → 1128 |
| ab5 | 0.359 → 0.016 | 5.44 → 0.34 | 36.0 → 15.9 | 178 → 183 | 1122 → 89 |
| ab6 | 0.308 → 0.005 | 4.97 → 0.33 | 34.3 → 18.9 | 165 → 192 | 7 → 480 |
| **mean** | **0.300 → 0.012** | **5.15 → 0.33** | **35.4 → 16.9** | **186.7 → 187.5** | **403 → 595** |

- Nest clumping falls about 25× (6/6 seeds).
- Larvae no longer touch: 0.33 adjacent pairs per larva vs 5.15.
- The densest food patch halves, down to about the chore's threshold (16).
- Population is unchanged (+0.8 ants, paired differences −21 to +27, n.s.).
- The store's minimum is no worse. Old runs hit an empty or near-empty store
  in 3/6 seeds; new runs in none, though ab5 dipped to 89.
- The ledger drift is 0 in every run. Wall time is the same: 432 s total for
  each arm.

Caveat: 6 seeds × 6,000 ticks is a short run. It is enough for the
distribution metrics (huge, consistent effects) but not to claim a population
or survival gain.

## Config

- `nestChoreRadius` (default 24, 4–64): how far an idle nurse or digger looks
  for a chore.
- `storeSpreadMinDensity` (default 16, 4–36): the 3×3 pellet density at which
  a digger starts thinning a stack.

## Follow-ups

- Keep idle nurses inside the nest (defect 8).
- Enlarge or restructure the destination-field cache (defect 7).
- `larvaeCrowdingThreshold` is count-based and now mostly redundant with the
  brood chore. It could become spacing-based or be retired.
