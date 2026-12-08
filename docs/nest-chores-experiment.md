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
7. **Destination-field cache thrash (fixed in v0.83.2, below).** The
   per-target BFS cache held 24 entries and evicted first-in-first-out. With
   many distinct nest targets it evicted constantly. Runtime is unchanged in
   this A/B, but it capped how many distinct chore targets were cheap.
8. **Idle nurses wander onto the surface (fixed in v0.83.1, below).** A nurse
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

## v0.83.1: idle nurses and diggers stay inside; diggers keep their dig front

### Defects

1. **The idle fallback led out of the nest.** A nurse or digger with nothing
   to do fell through to `moveByPheromone(..., 'food', entrance)`, which
   follows the food trail, and the food trail leads out of the mouth.
2. **Idle ants piled on the queen's chamber.** The first fix rested them on
   nest ground (≥ 5 exit steps from the mouth). The queen's chamber is the
   first such ground in from the mouth, so idle ants stopped there, and clump
   share rose from 0.012 to 0.052.
3. **Dig-front flip-flop (pre-existing).** `getActiveDigFrontPosition` picks
   the straight-line nearest front every tick. Between two fronts whose
   walking routes lead opposite ways, a digger stepped toward one, became
   closer to the other, and turned back, forever. Seen on ab1 at
   (77,152)/(77,153) between fronts (82,155) and (76,158). Defect 1 had hidden
   this by sending idle diggers outside.

### Fixes

- `idleInNest` (decisions.js): an idle nurse or digger rests on nest ground.
  While its 3×3 holds ≥ 4 ants (itself included) it drifts to the least
  crowded neighbour every tick instead of resting.
- An idle nurse stays within half of `nurseBroodSensingRadius` (10 tiles) of
  the nearest uncarried larva, or of the queen when there is no brood.
- A digger keeps `ant.digFront` while `colony.getOpenDigFrontAt` still lists
  it as open and unclaimed by another digger. It drops the front when it has
  no route. `digFront` round-trips through save/load.

### A/B

Same setup as above. Old = v0.83.0 (`79ee191`), new = v0.83.1.

- *Nurses out*: share of nurse-focus ants above ground.
- *Diggers out*: share of dig-focus ants without dirt above ground.
- *Mouth band*: share of workers within 5 exit steps of the mouth.

| seed | nurses out | diggers out | mouth band | clump | ants | min store | sec |
|---|---|---|---|---|---|---|---|
| ab1 | 0.004 → 0.000 | 0.010 → 0.000 | 0.045 → 0.022 | 0.012 → 0.034 | 188 → 200 | 475 → 536 | 42.0 → 53.4 |
| ab2 | 0.001 → 0.000 | 0.006 → 0.003 | 0.043 → 0.026 | 0.013 → 0.037 | 191 → 190 | 659 → 882 | 38.0 → 51.7 |
| ab3 | 0.007 → 0.000 | 0.022 → 0.010 | 0.056 → 0.026 | 0.014 → 0.025 | 184 → 206 | 739 → 937 | 43.5 → 52.6 |
| ab4 | 0.003 → 0.000 | 0.006 → 0.012 | 0.046 → 0.029 | 0.013 → 0.027 | 187 → 188 | 1128 → 165 | 46.5 → 53.1 |
| ab5 | 0.002 → 0.000 | 0.066 → 0.000 | 0.050 → 0.030 | 0.016 → 0.024 | 183 → 167 | 89 → 506 | 46.2 → 49.6 |
| ab6 | 0.008 → 0.000 | 0.039 → 0.020 | 0.048 → 0.024 | 0.005 → 0.010 | 192 → 166 | 480 → 127 | 37.4 → 43.9 |
| **mean** | **0.004 → 0.000** | **0.025 → 0.007** | **0.048 → 0.026** | **0.012 → 0.026** | **187.5 → 186.2** | **595 → 526** | **42.3 → 50.7** |

- No nurse leaves the nest (6/6 seeds). Idle diggers outside fall by 70%.
- The crowd at the mouth halves (−0.022 ± 0.002, 6/6 seeds).
- Clump share doubles (+0.014 ± 0.003) but stays 12× below v0.82.1 (0.300).
  Nurses leashed to the brood next to the queen add to the crowd there. (An
  earlier version of this note blamed foragers in `REST_IN_NEST`. That count
  was of all deep ants, not clumped ones; see the follow-up investigation
  below.)
- Ants (−1.3 ± 7.2) and store minimum (−70 ± 207) show no significant change.
  The ledger drift is 0.
- ~~Wall time rises 20% (+8.5 ± 1.5 s per run).~~ **Wrong, corrected
  2026-12-04 (see "v0.83.3" below):** the two arms ran in separate batches
  under different load, and the v0.83.1 arm was an earlier draft. Run side by
  side, the committed v0.83.1 is **16% faster** than v0.83.0.

## Follow-up investigation: who is still clumped at v0.83.1 (not shipped)

### Who is clumped

Probe: `clump-who.mjs` (scratchpad), seed ab1, 6,000 ticks, sampled every 25
ticks over t 3,001–6,000. It counts ants ≥ 5 steps from the mouth, by role,
focus and state, and how many of those have ≥ 4 others in their 3×3.

| role / state | deep samples | clumped | clumped share |
|---|---|---|---|
| soldier / `PATROL` | 967 | 136 | 14% |
| forager / `REST_IN_NEST` | 2,677 | 66 | 2.5% |
| forager / `EXIT_NEST` | 210 | 56 | 27% |
| nurse (all brood states) | about 5,200 | 96 | 2% |
| digger (dig + store chores) | about 4,100 | 77 | 2% |
| **all** | **13,574** | **465** | **3.4%** |

- Resting foragers are *not* the clump: only 2.5% of them are crowded.
- The largest single group is patrolling soldiers: 29% of clumped samples,
  and crowded 6× as often as the average deep ant. Within `patrolRadius` of
  the entrance, `soldierPatrol` follows the home trail, which leads down the
  shaft. So 40% of soldiers stand deep in the nest at any time
  (`soldierDeep` 0.399), mostly around the queen's chamber, where the home
  trail is strongest.
- The rest of the clump is spread thinly over every role. No one group
  dominates, and the total is low (3.4% of deep ants on ab1, 0.026 on the
  6-seed mean).

### Attempts

All are 6 seeds × 6,000 ticks against v0.83.1 (the same probe as above, with
soldier, starvation and combat metrics added). Δ is the paired mean ± SE.

| variant | clump | soldierDeep | ants | combat deaths | min store |
|---|---|---|---|---|---|
| v0.83.1 baseline | 0.026 | 0.399 | 186.2 | 71.2 | 526 |
| S: soldiers patrol the surface only | 0.017 | 0.122 | −32 ± 11 | 108 | ab5 store emptied |
| A: crowd drift, 3×3 ≥ 4 | +0.002 ± 0.003 | 0.462 | +14 ± 9 | −7 ± 2 | −60 ± 245 |
| B: crowd drift, 5×5 ≥ 7 | −0.004 ± 0.002 | 0.504 | +7 ± 8 | −19 ± 4 | −113 ± 141 |
| C: crowd drift, 5×5 ≥ 4 | −0.008 ± 0.004 | 0.804 | +34 ± 8 | −41 ± 6 | −68 ± 150 (ab4 hit 0) |

- **S** sends a soldier that has walked into the nest straight back to the
  surface. It clears soldiers out of the nest, but the colony depends on that
  time below: raids start only from the surface (`!context.inNest`), so more
  soldiers raid and die. Population fell 32 ants. Rejected.
- **A–C**: a soldier in `PATROL` on nest ground (≥ 5 exit steps) that is in a
  crowd steps to the least crowded neighbour (`driftWhileHealing`), like idle
  workers (`idleInNest`), instead of following the home trail.
  - With the 3×3 test (A), the home trail pulls the soldier back to the
    crowd's edge after each step. Clump is unchanged.
  - The wider 5×5 test (B, C) works only by keeping soldiers below. The drift
    never takes a soldier closer than 5 steps to the mouth, and with a low
    threshold (C) it fires nearly everywhere in a busy nest. Soldiers then
    stay deep 80% of the time.
  - C's population gain (+34, 5/6 seeds) comes from fewer raids and combat
    deaths (−41), not from declumping. It turns the patrol into a garrison,
    a change to soldier behaviour, so it was not shipped as a clump fix.
  - Mouth crowding rises in every drift variant (+0.003 to +0.012).

**Do not retry:** a surface-only soldier patrol (S). It costs about 30 ants.

**Decided (user, 2026-12-02):** soldiers keep patrolling as they do now. A
soldier crowd near the queen is acceptable as long as foragers and workers do
not clump, and they don't (2–2.5% crowded, table above). Variant C was not
adopted.

## v0.83.2: destination-field cache (defect 7)

### Measured cost at v0.83.1

Probe: `cache-probe.mjs` (scratchpad), seed ab1, 6,000 ticks, one process.

- `getNestDestinationField` took **3.2 s of a 19.3 s run (16%)**.
- It was called 173,033 times for 2,265 distinct targets, about 15 distinct
  targets per tick.
- **13,175 fields were built from scratch** because the target was not cached.
  The cache evicted first-in-first-out, so a hit did not protect a target, and
  each new field allocated two world-sized `Int32Array`s (512 KB).
- **24,053 cached fields were rebuilt in full because the terrain changed.**
  Every dug tile bumps `terrainVersion`, which made every cached field stale.

### Fix

- **The cache is least-recently-used and holds 64 targets**
  (`NEST_DESTINATION_FIELD_CACHE_SIZE`). A hit moves the target to the back.
  An evicted field's array is reused for the new target.
- **Fields catch up on dug tiles instead of rebuilding.**
  - `World` keeps a ring log of the tile each `setTerrain` wrote (the last 256
    writes, `TERRAIN_LOG_SIZE`). `terrainChangeAt(version)` reads it. A bulk
    write (`markTerrainDirty`) logs -1.
  - `NestExitField.ensureCurrent` replays the writes since its version. An
    opened tile can only shorten paths, so each one is relaxed outward from
    its reached neighbours. Each queued tile first pulls the smallest of all
    its reached neighbours.
  - It rebuilds in full when:
    - the log does not cover the gap;
    - a write was a bulk write;
    - a mouth tile changed;
    - a reached tile was closed, since that can lengthen paths anywhere.
  - The result equals a rebuild exactly. It is checked against a fresh
    rebuild on every cached field of a 1,500-tick run, and by randomised dig
    tests. The replay hash is unchanged.
- One BFS queue is shared by all fields, so each field holds only its distance
  array (256 KB). 64 fields use 16 MB, against 12 MB for 24 fields before.
- Switching the exit field into lagged-scent mode now forces a rebuild if it
  ever returns to instant mode. Before, scent values could pass as instant
  distances until the next terrain change.

### A/B: wall time

Old = v0.83.1 (a worktree of `86b7fc0`), new = v0.83.2. Seeds ab1..ab6,
6,000 ticks each, two rounds. Both arms ran at the same time (12 processes
on 20 cores), so they shared the load equally.

| seed | old s (round 1 / round 2) | new s (round 1 / round 2) | change |
|---|---|---|---|
| ab1 | 41.2 / 42.2 | 37.2 / 40.2 | −7.2% |
| ab2 | 41.2 / 42.6 | 37.7 / 38.2 | −9.4% |
| ab3 | 41.1 / 41.7 | 39.1 / 38.4 | −6.4% |
| ab4 | 42.1 / 42.0 | 39.6 / 39.6 | −5.8% |
| ab5 | 40.5 / 40.8 | 36.3 / 38.5 | −8.0% |
| ab6 | 35.5 / 37.4 | 34.1 / 33.5 | −7.3% |
| **mean** | **40.7** | **37.7** | **−3.0 ± 0.2 s (−7.4%)** |

- All 6 seeds are faster. Every simulation metric is identical between the
  arms (ants, clump, store, soldiers, deaths), as expected for a pure cache
  change.
- In one process (cache-probe, ab1):
  - Destination-field time falls from **3.18 s to 0.52 s (−84%)**.
  - Fields built from scratch fall from 13,175 to 5,097.
  - The `findChamberTile` field falls from 126 ms to 4 ms.
  - The whole run falls from 19.3 s to 16.2 s (−16%).
- Under 12-way load the saving is smaller (−7.4%), as memory bandwidth, not
  the BFS, limits each process. (The +20% this section once attributed to
  v0.83.1 was a measuring error; see v0.83.3.)

## v0.83.3: what v0.83.1 cost, and the exit-scent step

### v0.83.1 did not slow the simulation

All three versions ran side by side: seeds ab1..ab6, 6,000 ticks, 18
processes on 20 cores, `tick-probe.mjs` (bare ticks, scratchpad).

| version | mean s | vs v0.83.0 |
|---|---|---|
| v0.83.0 (`79ee191`) | 84.9 | |
| v0.83.1 (`2ba03ef`) | 71.4 | −16% |
| v0.83.2 (`7e73109`) | 66.1 | −22% |

The "+20%" in the v0.83.1 A/B compared runs from separate batches under
different load, and its v0.83.1 arm was an uncommitted draft with different
ant counts.

v0.83.0 is slower because its idle nurses and diggers walked the food trail
out of the nest. The single-process profile on ab1:

- `NestExitField.#rebuild` took 8.0 s in v0.83.0 and 0.4 s in v0.83.2.
- `stepScent` took 2.5 s in v0.83.0 and 1.4 s in v0.83.2.

The code v0.83.1 added (`idleNurse`, `nearestBroodAnchor`, `idleInNest`,
`driftWhileHealing`, `restOnNestGround`) costs about **0.4 s of a 17 s run
(2–3%)**.

### Biggest remaining cost: the lagged exit scent

The v0.83.2 profile (ab1, single process, 17.1 s self time) puts the
pheromone diffusion first at 2.2 s. It already updates only active cells and
is tuned (`docs/pheromone-strategy.md`). Next is **`stepScent` at 1.4–1.7 s**
(both colonies, every tick). Each tick it:

- re-scanned all 65,536 tiles with `isUndergroundTile` and `isPassable` after
  every terrain change: 3,326 re-scans in 6,000 ticks;
- cleared the whole 256 KB buffer;
- read 8 neighbours of about 1,900 domain tiles through `DIRS`, `inBounds`
  and `index` calls.

### Fix

- **The domain list follows World's terrain-write log** (from v0.83.2). Each
  logged tile joins or leaves the list: a member mask plus each tile's slot,
  so a tile that leaves is swap-removed. The list's order does not matter,
  since a step reads only the previous tick's buffer. It re-scans the terrain
  array directly only when the log does not cover the gap or holds a bulk
  write: 3 times in 6,000 ticks on ab1.
- **No full buffer clear.** Every domain tile is written each step. The other
  tiles are already UNREACHABLE except for:
  - tiles that left the domain, cleared once in each buffer;
  - former mouths.
  A full clear runs only for the 2 steps after a seed, load, rebuild or
  re-scan.
- **The neighbour loop works on flat offsets with edge checks.**
- The result equals the old full sweep exactly. A 600-step randomised test
  compares it with a copy of the old step. The test covers digs, closes,
  walls, bulk writes, log overflow, a second mouth coming and going, and
  save/load. Each part of the clearing is mutation-checked. The replay hash
  is unchanged.
- `stepScent` falls from **1.69 s to 0.65 s per run** (ab1, both colonies).

### A/B: wall time against v0.83.2

Seeds ab1..ab6, 6,000 ticks, two rounds, both arms side by side (12
processes per round).

| seed | v0.83.2 s (round 1 / round 2) | v0.83.3 s (round 1 / round 2) | change |
|---|---|---|---|
| ab1 | 45.0 / 48.7 | 44.4 / 46.8 | −2.6% |
| ab2 | 44.0 / 47.2 | 42.5 / 45.7 | −3.4% |
| ab3 | 44.8 / 47.9 | 43.4 / 47.5 | −2.0% |
| ab4 | 45.0 / 48.6 | 43.9 / 47.1 | −2.8% |
| ab5 | 42.8 / 46.8 | 41.6 / 45.1 | −3.2% |
| ab6 | 38.8 / 42.3 | 37.9 / 40.0 | −3.9% |
| **mean** | **45.2** | **43.8** | **−1.34 ± 0.10 s (−3.0%)** |

All 6 seeds are faster. Ants and food are identical per seed and round.

What remains in `stepScent` (0.65 s) is the neighbour loop itself. A further
cut would step only tiles next to a tile that changed last tick. A settled
nest changes almost nowhere, but the buffer bookkeeping is harder. (Tried in
v0.83.4, below.)

## v0.83.4: step only the exit-scent tiles that can change

### Measurement

On ab1 and ab4 (6,000 ticks, both colonies) the scent's domain holds about
1,900–2,100 tiles, but only **0.6 tiles change per step** on average. The
tiles that changed plus their 8 neighbours number only **3.5–3.7 per step**.
v0.83.3 still recomputed all ~2,000 domain tiles every tick.

### Fix

A tile's next value depends only on three things: its 8 neighbours' previous
values, its own terrain, and whether it is a mouth. So a step recomputes only:

- each tile that changed in the last step, with its 8 neighbours;
- each tile written since the last step (from the terrain-write log);
- the old and new mouths.

Every other tile keeps its value. The buffer being written (two ticks old)
already holds that value, because a tile that changed in the last step is
itself recomputed, which brings the older buffer up to date. A step records
which of its tiles changed, for the next step. A stamp array keeps the work
list free of duplicates.

A **full sweep** of the map recomputes every tile and lists every difference
from the previous buffer as a change. It runs after a seed, a load, a
rebuild, a bulk write or a log overflow: 2 steps in 6,000 ticks on ab1.

The domain list, membership mask and left-tile clearing from v0.83.3 are
gone. Membership is read straight from the terrain.

Correctness:

- The 600-step randomised test now also covers reloads into the same field
  object and bulk writes that close an open tile.
- A new test cuts the shaft to the chamber and runs 1,100 quiet ticks. The
  pocket climbs to the cap and fades with no terrain writes. Then it reopens
  the shaft. Every tick is compared with a full sweep.
- Seven deliberate code breaks are all caught:
  - no neighbours;
  - neighbours without the changed tile itself;
  - old mouths not queued;
  - written tiles not queued;
  - no full sweep on load;
  - no change list after a full sweep;
  - bulk writes ignored.
- The replay hash is unchanged.

`stepScent` on ab1 (single process, both colonies): **632 / 681 ms →
62 / 61 ms** (−90%).

### A/B: wall time against v0.83.3

Seeds ab1..ab6, 6,000 ticks, four rounds, both arms side by side (12
processes per round). Other work was running on the machine (load average
about 25 on 20 cores). Rounds 1 and 3 swung by ±5 s per run in both
directions, so they mostly show that noise.

| seed | v0.83.3 s (r1 / r2 / r3 / r4) | v0.83.4 s (r1 / r2 / r3 / r4) |
|---|---|---|
| ab1 | 59.6 / 49.2 / 53.9 / 47.9 | 61.7 / 48.5 / 56.7 / 47.2 |
| ab2 | 57.1 / 47.3 / 47.4 / 46.4 | 61.8 / 46.4 / 56.2 / 45.4 |
| ab3 | 59.6 / 48.7 / 55.0 / 47.7 | 52.3 / 48.5 / 53.7 / 46.8 |
| ab4 | 62.0 / 49.1 / 56.9 / 47.7 | 58.9 / 48.2 / 55.3 / 47.2 |
| ab5 | 60.4 / 46.9 / 55.5 / 45.6 | 61.9 / 46.6 / 52.8 / 45.2 |
| ab6 | 56.2 / 42.4 / 48.2 / 42.4 | 49.9 / 42.0 / 42.2 / 40.4 |

- All four rounds: 51.4 → 50.7 s, **−0.72 ± 0.69 s (−1.4%)**, 19 of 24
  pairs faster.
- Quiet rounds 2 and 4: 46.8 → 46.0 s, **−0.74 ± 0.14 s (−1.6%)**, 12 of 12
  pairs faster.
- Ants, food and every other metric are identical per seed and round.

The saving matches the ~0.6 s that `stepScent` lost per run. The exit scent
is now about 0.3% of a run and no longer worth optimising.

## v0.83.5: cheaper steering step (moveByPheromone)

### Measurement

Profile of v0.83.4 on ab1 (6,000 ticks, single process, ~22 s). Exit scent
is gone from the top of the list. The largest costs are the pheromone field
update (4.2 s inclusive, about two thirds of it `#updatePheromonesField`)
and `moveByPheromone` (2.3–2.4 s inclusive, about 11% of the run). The
user asked for the next cost after `stepScent`, so this release takes
`moveByPheromone`.

Inside `moveByPheromone`:

- **Crowding: 0.71–0.75 s.** For each of up to 8 candidate tiles,
  `getCrowdingPenalty` scanned the nest entrances (`nearestEntrance`) and
  then the 5×5 window round the candidate: about 200 `countAntsAt` calls
  per step.
- **Allocation.** Each step allocated 8 `{d, w, components: {...}}`
  objects. It also recomputed per candidate values that do not depend on the
  direction: the ant's distance to the entrance, its trail state, its noise
  scale, `cos`/`sin` of its heading, and about ten config lookups.

### Fix

The result stays bit-identical:

- **One 7×7 count window per step.** It holds the ant counts round the
  stepping ant and is filled on first use (49 `countAntsAt` calls). Every
  candidate's 5×5 sweep lies inside it. Each candidate's on-tile count and
  24-neighbour sum are read from it. The counts are integers, so the sums
  are exact in any order.
- **One entrance check per step.** A candidate is exempt from crowding when
  the nearest entrance is under 4 tiles away, which is the same as any
  entrance being under 4 away. A candidate is at most √2 from the ant. So
  if every entrance is at least 6 from the ant, no candidate can be exempt
  and the per-candidate `nearestEntrance` scan is skipped. It still runs
  near the nest.
- **No per-candidate objects.** Weights and debug components live in
  module-level typed arrays. `lastSteeringDebug.components` is built only
  for the chosen direction, as before.
- **Hoisted constants.** Values that do not depend on the direction are
  computed once per step. Step lengths and unit vectors are precomputed per
  direction from the same `Math.hypot` and division as before. Every
  floating-point expression keeps its operands and order, and rng draws stay
  in the same order: one noise draw per open candidate, then the pick.

Correctness:

- The replay-baseline test is unchanged and passes, along with the other
  544 tests.
- New `test/steering-crowd-window.test.mjs`:
  - 19,200 candidates in random crowds, with two entrances and the map
    corner, all equal to `getCrowdingPenalty`;
  - an alternating far/near sequence that fails if the window or the
    entrance check carries over from the previous ant.
- Deliberate code breaks all caught:
  - centre tile counted as a neighbour;
  - window axes swapped;
  - no entrance exemption;
  - window centred on the candidate;
  - entrance check never treating an entrance as near;
  - threshold 5 (below 4 + √2);
  - entrance check computed once;
  - window filled once;
  - test hook not advancing.
- `moveByPheromone` not advancing its call counter (stale window across
  ants) is caught by the replay baseline.

Profile, ab1, both arms side by side:

| | v0.83.4 | v0.83.5 |
|---|---|---|
| `moveByPheromone` inclusive | 2.25 s | 1.52 s (−33%) |
| crowding (`getCrowdingPenalty` → window path) | 0.71 s | 0.31 s + 0.10 s fill |
| `nearestEntrance` | 0.22 s | 0.12 s |

### A/B: wall time against v0.83.4

Seeds ab1..ab6, 6,000 ticks, both arms side by side (12 processes per
round). Outside load average 12–27 on 20 cores.

Final version (window + entrance check), rounds 5–7:

| seed | v0.83.4 s (r5 / r6 / r7) | v0.83.5 s (r5 / r6 / r7) |
|---|---|---|
| ab1 | 40.4 / 39.6 / 38.9 | 39.0 / 38.5 / 39.1 |
| ab2 | 38.6 / 37.7 / 38.4 | 37.6 / 37.1 / 37.2 |
| ab3 | 40.3 / 39.5 / 39.5 | 38.7 / 37.8 / 38.2 |
| ab4 | 40.1 / 39.1 / 38.7 | 38.6 / 38.1 / 37.6 |
| ab5 | 37.9 / 37.6 / 37.6 | 36.6 / 36.6 / 36.3 |
| ab6 | 34.5 / 34.7 / 34.4 | 33.5 / 32.1 / 32.1 |

- Mean 38.2 → 36.9 s, **−1.27 ± 0.14 s (−3.3%)**, 17 of 18 pairs faster.
- Every outcome field (ants, food, clump and nurse metrics) is identical per
  seed and round.

The window without the entrance check (rounds 1–4) gave −1.5% to −2.1% in
the three quiet rounds. Outcomes were also identical.

### What is left

- `#updatePheromonesField` (3.1 s self) and `#updateRivalTrail` (1.6 s) are
  now the largest single costs.
- After them come `forageSearch` / `findVisiblePellet` (0.8 s self),
  `seekFight` (0.7 s), `#runTrophallaxis` (0.6 s) and `#startDuels`
  (0.6 s).
- Inside `moveByPheromone` itself, the remaining cost is the
  per-candidate `Math.pow(field + ε, followAlpha)` and one rng draw per
  candidate. Neither can be removed without changing outcomes.

## v0.83.6: cheaper pheromone field update

### Measurement

After v0.83.5 the pheromone update was the largest single cost. In a
6,000-tick ab1 run, `World.updatePheromones` took 5.4 s of a 26 s run (about
20%). `#updatePheromonesField` accounted for 4.1 s, and 2.3 s of that was the
two rival-colony trail fields, which share the same updater. Average active
cells per tick:

| field | active cells |
|---|---|
| toFood | 2,815 |
| toHome | 3,765 |
| danger | 585 |
| rival food | 3,469 |
| rival home | 4,036 |

The default `diffIntervalTicks` is 2, so half of all ticks only evaporate
(diffusion rate 0). Those ticks still did all the work of a diffusing tick:

- built the candidate set (the active cells plus their four neighbours, about
  three times as many cells);
- summed neighbours for every candidate.

Every tick also allocated a fresh array for each of the seven active lists
and grew it from empty.

### Fix (`src/sim/world.js`, `#updatePheromonesField`)

- **Evaporation-only fast path.** When D is 0, a zero cell stays zero, so only
  the cells already in the active list can be non-zero. The fast path walks
  that list once, using the existing marks to skip duplicate entries (each
  deposit appends its cell, so a cell can appear several times). It skips
  impassable cells and cells below the 1e-4 threshold, and writes
  `max(0, min(clamp, max(0, 1 - λ) · center))`, cut to 0 below 1e-5. This is
  the general formula with D = 0:
  - `localDecay = max(0, 1 − λ − 0 · passable)`
  - `newValue = localDecay · center + 0 · neighborSum`, where `0 · neighborSum`
    is +0 for any finite sum, and every field is clamped to 150.
- **Reused list arrays.** The new active list is written by index into the
  stale list's array; its entries were consumed when the stale cells were
  cleared. The live and scratch lists are always separate array objects
  (constructor, `#rebuildActiveLists`, rival-trail `createField`), so the
  swap stays correct.
- **No redundant zero writes.** After the stale cells are cleared the whole
  destination buffer reads 0, so candidates that end at 0 are not written.
  The `D === 0` branch inside the candidate loop could no longer run, so it
  was removed.

The fast path visits cells in active-list order rather than candidate order,
so the new active list is ordered differently. Nothing observes that order:

- field values do not depend on it;
- `#applyExtraFoodDecay` acts per cell on a list without duplicates;
- `serialize` sorts;
- the tests compare the lists as sets.

### Correctness

- Field hash after 6,000 ticks (toFood, toHome, danger, both rival trails) is
  unchanged: ab1 `f4d8f013`, ab4 `1ff81f0`, identical to v0.83.5.
- The replay-baseline test and all 549 tests pass.
- New `test/pheromone-evap-fastpath.test.mjs` compares all five updated fields
  cell by cell against a full-grid sweep and checks every active list (same
  set as the non-zero cells, no duplicates) every tick. Three scenarios cover
  cadences 2 and 3, a decay fast enough to cross the 1e-4 and 1e-5 cut-offs,
  and a rate with λ > 1 (keep = 0). Each scenario also includes:
  - repeated deposits on one cell;
  - sub-threshold deposits;
  - scented cells turning into walls, and walls opening;
  - grid edges.
  The test also passes against v0.83.5.
- Mutation check: all 8 mutations fail the tests (5 in the fast path, both
  list truncations, and the stale clear): dropping deduplication, the mask
  check, the threshold check, the mark reset, either list truncation or the
  stale clear, or perturbing the decay factor.

### Profile (ab1, 6,000 ticks, inclusive ms)

| function | v0.83.5 | v0.83.6 |
|---|---|---|
| `updatePheromones` | 5,419 | 3,783 |
| `#updatePheromonesField` (all 7 fields) | 4,084 | 2,797 |
| `#updateRivalTrail` | 2,285 | 1,439 |

`pherMs` (time inside `updatePheromones`, two seeds run side by side) fell
from 5.5–6.0 s to 4.0–4.1 s.

### A/B vs v0.83.5

Seeds ab1..ab6, 6,000 ticks, both arms side by side (12 processes per
round). Load average 13–29 on 20 cores.

| seed | v0.83.5 s (r1 / r2 / r3) | v0.83.6 s (r1 / r2 / r3) |
|---|---|---|
| ab1 | 49.4 / 48.1 / 53.5 | 46.3 / 46.8 / 51.5 |
| ab2 | 50.3 / 46.6 / 51.0 | 46.8 / 44.1 / 47.5 |
| ab3 | 49.4 / 50.9 / 53.8 | 48.5 / 45.5 / 51.1 |
| ab4 | 49.7 / 47.5 / 55.0 | 49.3 / 45.8 / 51.7 |
| ab5 | 46.7 / 46.4 / 52.4 | 47.0 / 46.2 / 48.6 |
| ab6 | 44.5 / 44.9 / 46.2 | 42.3 / 39.6 / 41.7 |

- Mean 49.2 → 46.7 s, **−2.56 ± 0.39 s (−5.2%)**, 17 of 18 pairs faster.
- Per round: −3.4%, −5.8%, −6.3%.
- Every outcome field is identical per seed and round.

### What is left

- `#updatePheromonesField` is still the largest self cost (2.8 s). The
  diffusing ticks now hold most of it; the candidate build visits each
  active cell's four neighbours.
- After it come `colony.update` (1.6 s self), `moveByPheromone` (1.5 s),
  `findVisiblePellet` (1.0 s), `seekFight` (1.0 s), `#startDuels` (0.9 s)
  and `#runTrophallaxis` (0.9 s).

## v0.83.7: neighbour-passability table for diffusing ticks

### Measurement

After v0.83.6 the diffusing ticks (every other tick at `diffIntervalTicks` 2)
held most of `#updatePheromonesField`. For each candidate cell they worked out
x and y, then checked the grid edge and the passability mask four times, once
in the candidate build and again in the neighbour sum. The passability mask
was rebuilt from the whole grid whenever terrain changed, which happened on
1,067 of 3,000 ticks in an ab1 run.

### Fix

- `World._nbrPassBits` (Uint8Array, one byte per cell) records which
  4-neighbours are inside the grid and passable: bit 1 left, 2 right,
  4 up, 8 down.
- `#computePassabilityMask` now reads the terrain-write log. When every write
  since the last build is a logged single-tile write, it updates only those
  tiles' mask entries and the bits of each tile and its in-grid neighbours.
  A bulk write (`markTerrainDirty`) or a log overrun falls back to the full
  rebuild.
- The diffusing path skips impassable source cells in the candidate build
  and reads one byte per cell instead of the coordinates and four mask
  lookups. The sums keep the same order (left, right, up, down), so the
  results are bit-identical.
- The evaporation-only path from v0.83.6 is unchanged.

### Correctness

- The field hash after 6,000 ticks is unchanged (ab1 `f4d8f013`, ab3
  `1a7e6d21`, ab4 `1ff81f0`), and the replay baseline passes.
- `test/pheromone-evap-fastpath.test.mjs` adds a full-sweep comparison at
  cadence 1 on a map that is a quarter walls, with four cells beside scent
  changing kind every tick.
- New `test/passability-nbr-bits.test.mjs` compares the mask and bits with a
  reference rebuilt from terrain after:
  - bulk writes;
  - log overruns;
  - bulk and single-tile writes mixed;
  - repeated writes to one tile;
  - batches of 255 and 256 writes.
- Mutation check: all 10 mutations fail the tests:
  - dropping the left or down neighbour refresh;
  - always rebuilding the bits incrementally;
  - ignoring a bulk write in the log;
  - skipping the last logged write;
  - letting the right bit wrap a row;
  - not skipping impassable cells;
  - swapping the left bit;
  - swapping the up bit in the sub-threshold branch;
  - dropping the down neighbour from the candidate build.
- Browser: after 1,500 ticks the home active list equals the non-zero cells
  (1,907, no duplicates), the bits match a rebuild, and there are no console
  errors.

### Profile (ab1, 6,000 ticks, inclusive ms)

| function | v0.83.6 | v0.83.7 |
|---|---|---|
| `updatePheromones` | 2,108 | 1,707 (−19%) |
| `#updatePheromonesField` | 1,537 | 1,336 |
| `#updateRivalTrail` | 780 | 701 |
| `#applyDepletionDecay` | 288 | 250 |
| `#computePassabilityMask` | 170 | below the listing |

(Quieter machine than the v0.83.6 profile; total `update` was 13,899 →
13,219 ms.) `pherMs` with both arms side by side: ab1 2,497 → 2,126 ms,
ab4 2,670 → 2,295 ms.

### A/B vs v0.83.6

Seeds ab1..ab6, 6,000 ticks, both arms side by side (12 processes per
round). Load average 9–20.

| seed | v0.83.6 s (r1 / r2 / r3) | v0.83.7 s (r1 / r2 / r3) |
|---|---|---|
| ab1 | 38.9 / 31.9 / 39.1 | 38.4 / 31.9 / 38.9 |
| ab2 | 37.1 / 31.0 / 37.6 | 36.4 / 30.4 / 37.0 |
| ab3 | 38.9 / 31.7 / 38.7 | 38.2 / 31.3 / 38.8 |
| ab4 | 38.3 / 31.2 / 38.4 | 38.3 / 30.9 / 38.5 |
| ab5 | 36.3 / 30.6 / 37.1 | 36.4 / 29.8 / 37.0 |
| ab6 | 32.7 / 27.0 / 33.6 | 32.7 / 27.0 / 33.3 |

- Mean 35.0 → 34.7 s, **−0.27 ± 0.07 s (−0.8%)**, 11 of 18 pairs faster.
- Per round: −0.8%, −1.1%, −0.4%.
- Every outcome field is identical per seed and round.
- The pheromone update is now about 13% of a run, so a 19% cut in it shows
  as under 1% of wall time.

### Tried and dropped: fused visit-and-compute

Computing each cell the first time it is visited, with Uint32 generation
stamps instead of a mark array and no candidate list, was slower than the
two-pass version. `pherMs` (ab1 / ab3) was 2,842 / 2,843 ms against 2,521 /
2,475 ms for the two-pass version and 2,874 / 2,802 ms for v0.83.6. The
mixed visit order seems to cost more than the list saves. Do not retry it.

### What is left

- Self time now: `#updatePheromonesField` 1.3 s, `moveByPheromone` 0.9 s,
  `MicroPatchEngine.update` 0.7 s, `colony.update` 0.7 s, `seekFight` 0.6 s,
  `findVisiblePellet` 0.6 s, `#runTrophallaxis` 0.4 s, `#decideAndMove`
  0.4 s, `#startDuels` 0.4 s.
- The pheromone update has had its easy wins. The remaining cost is spread
  across the ant and combat code.

## v0.83.8: pellet index and enemy snapshot

### Measurement

Profiling v0.83.7 (ab1, 6,000 ticks) found four linear scans costing more
than `moveByPheromone`. Each one ran once per ant per step:

- `findVisiblePellet` walked every surface pellet (often 400–500) and ran a
  line-of-sight check on each candidate that was nearer than the best so far.
- `findAvailablePelletAt` and `recoverAtSurfaceFood` walked the same list.
- `seekFight` → `findNearestEnemy` walked the whole opponent ant list, using
  property loads on each ant.

### Fix

- New `src/sim/SurfacePelletIndex.js`:
  - One index per pellet array, held in a WeakMap. Both colonies read
    `SimulationCore.foodPellets`, so they share one index, and a pickup by
    either colony keeps it current for both.
  - 8×8-tile buckets. Each bucket is a singly linked chain of list ordinals in
    ascending order, stored in typed arrays, so a rebuild allocates nothing.
    Off-grid pellets go on an overflow chain that every query checks.
  - `findVisible` collects the untaken pellets within the radius from the
    bucket window. It then tries them nearest first, with ties going to the
    lower ordinal (list order), and returns the first with clear sight. That
    is the same pellet the linear scan keeps.
  - `takenByAntId` is read at query time. `removePelletById` unlinks the
    pellet. Any other edit is caught by a length check, or by `markDirty()`,
    which `setSurfaceFoodPellets` calls once per tick.
- `Colony.opponentSnapshot()`:
  - Built lazily, at most once per ant loop, and only while `colony.update`
    is running its ant loop.
  - Holds Float64Array x/y and the ant list of the opponent's living ants.
  - The opponent cannot move during this colony's loop: the colonies update
    in turn, and combat resolves after both.
  - `findNearestEnemyInSnapshot` uses the same distance, nest-line and
    tracked-id tests, in the same order. `isUndergroundTile` is still read
    live, because digging can change terrain during the loop.

### Correctness

- All 18 A/B outcomes are identical to v0.83.7, and the replay baseline
  passes.
- New `test/surface-scan-index.test.mjs`:
  - Randomized index-versus-linear comparison: walls, clustered pellets,
    off-grid / non-integer / NaN coordinates, claims toggled, in-place
    edits, terrain flips, radii from −5 to Infinity, and more than 50
    distance-tie queries.
  - Shared index across both colonies through alternating pickups,
    same-length in-place edits between ticks, and a filtered (new) array.
  - Snapshot contents and lifetime.
  - A nearer opponent on a TUNNEL tile is skipped by both paths.
  - A 900-tick fighty run matches a run with the linear scans.
- Mutation check: all 13 mutations fail the tests:
  - forward chain order;
  - no ordinal tie-break;
  - no unlink;
  - no length check;
  - skip overflow;
  - narrow reach;
  - findAvailableAt ignores claims;
  - no `markDirty`;
  - dead ants in the snapshot;
  - snapshot never refreshed;
  - loop flag not cleared;
  - no tracked-id early return;
  - no underground check.
- Browser, after 1,500 ticks: 240 probes around live pellets match the
  linear scan, with no console errors.

### Profile (ab1, 6,000 ticks, self ms, both arms side by side)

| function | v0.83.7 | v0.83.8 |
|---|---|---|
| `findVisiblePellet` | 940 | 79 + `findVisible` 200 |
| `seekFight` | 942 | 138 + snapshot scan 66 + `opponentSnapshot` 60 |
| `recoverAtSurfaceFood` | 469 | 31 |
| `findAvailablePelletAt` | 343 | 77 |
| total | 25,818 | 24,248 (−6%) |

### A/B vs v0.83.7

Seeds ab1..ab6, 6,000 ticks, both arms side by side (12 processes per
round). Load average 9–19.

| seed | v0.83.7 s (r1 / r2 / r3) | v0.83.8 s (r1 / r2 / r3) |
|---|---|---|
| ab1 | 38.8 / 35.4 / 35.4 | 37.9 / 34.6 / 34.5 |
| ab2 | 37.8 / 34.2 / 34.2 | 35.9 / 33.2 / 32.6 |
| ab3 | 38.6 / 35.5 / 35.6 | 37.2 / 34.0 / 34.3 |
| ab4 | 38.9 / 35.2 / 35.2 | 36.9 / 34.5 / 33.7 |
| ab5 | 37.5 / 33.8 / 33.5 | 35.8 / 32.1 / 32.3 |
| ab6 | 33.7 / 30.8 / 30.7 | 31.4 / 28.8 / 28.6 |

- Mean 35.3 → 33.8 s, **−1.47 ± 0.11 s (−4.2%)**, 18 of 18 pairs faster.
- Per round: −4.5%, −3.8%, −4.2%.
- Every outcome field is identical per seed and round.

### Tried and dropped: Map buckets

The first index used a `Map` of per-bucket arrays. Rebuilding it, which
happens about every tick because `setSurfaceFoodPellets` marks it dirty,
cost about 176 ms per run, eating much of the gain. The typed-array linked
chains made the rebuild negligible. Do not go back to Map/array buckets.

### What is left

- `moveByPheromone` (about 0.9 s self).
- `#startDuels` and `#runTrophallaxis` (about 0.4 s each).
- `findHungryLarva`.
- `countVisiblePellets` still scans linearly, but it runs only about 0.2
  times per tick.

## v0.83.9: numeric tile buckets and cheaper scans

Performance only; simulation outcomes are bit-identical to v0.83.8.

- **Profile (v0.83.8, 6,000 ticks):** after the pheromone field update, the
  biggest self-time costs were `moveByPheromone` (`Math.pow` per direction
  and a hypot per tile in trail gravitation), `#startDuels` and
  `#runTrophallaxis` (both built a `Map<"x,y", Ant[]>` every tick), and
  `findHungryLarva` (sorted every candidate larva on every call).
- **Changes:**
  - New `src/sim/AntTileBuckets.js`: per-tile chains of ants in typed arrays,
    each chain in list order, so scans meet ants exactly as they met the Map
    bucket. A build only resets the tiles the previous build used.
    `build()` refuses when a kept ant is off an integer in-grid tile, and the
    caller then runs its original keyed scan (kept as `#startDuelsByKey` and
    `#runTrophallaxisByKey`).
  - Trophallaxis builds its buckets at the first hungry recipient. Positions
    and `alive` do not change inside the loop, so a late build is exact.
  - `findHungryLarva` picks the nearest candidate (ties in larva order) one at
    a time for the first 8 steps and sorts the rest only if the walk goes
    further. That is the order the old stable sort gave, and most calls stop
    within a few candidates.
  - `moveByPheromone` caches `pow(epsilon, followAlpha)` for blank tiles,
    refreshed whenever `followAlpha` changes.
  - Trail gravitation's scan moved to `strongestHomewardTrailTile`. On integer
    ant and entrance tiles, squared distances settle the homeward test, with
    hypot only for equal squares. Square roots of different integers differ
    by far more than rounding, so the same tiles pass.
- **Tests:** `test/neighbour-scans.test.mjs` covers:
  - bucket contents and row wrap;
  - bucket runs against forced keyed runs, both spread out and with ants
    piled on a few tiles;
  - `findHungryLarva` against the old sorted scan, including tie-heavy long
    walks;
  - gravitation against the old hypot scan;
  - the pow cache across `followAlpha` changes.

  Mutation check: 19 of 20 mutants caught. The survivor (keyed fallback
  restarting at index 0) behaves the same, because the ants it re-reads were
  already skipped.
- **A/B (3 rounds × ab1–ab6 × 6,000 ticks, against v0.83.8):** outcomes
  identical in 18/18 runs. Wall time −3.0% (SE 0.5); 17/18 faster, 1 tie;
  rounds −3.8%, −2.8%, −2.4%.

## v0.83.10: direct-terrain nest-field BFS and one fit-worker pass for digging

Profile of v0.83.9 (6,000 ticks): NestExitField `#rebuild` was 506 ms self
(called through the per-colony destination-field LRU), and DigSystem.update
416 ms, mostly from re-testing every ant for every staffed front.

- `NestExitField.#rebuild` reads `world.terrain` and bounds directly instead
  of calling `inBounds` / `isUndergroundTile` / `isPassable` per neighbour.
  The domain test is TUNNEL or CHAMBER (underground tiles are always
  passable), so it visits the same tiles in the same order.
- `DigSystem.update` builds the list of fit-to-dig workers once
  (`isFitToDig`, written as "not below" so a NaN vital passes exactly as it did
  in the old search) and searches that list per front. Inside the front loop
  only the chosen digger's cargo changes, and a chosen digger is already
  excluded, so every front picks the same digger. The staffing count keeps its
  own `>=` vitals test, so NaN vitals still count as before.

Checks: `test/dig-and-nest-field-scans.test.mjs` compares both with copies of
the old code (150 random worlds with odd/duplicate/off-grid mouths; 200 random
workforces, with NaN vitals, cargo, famine and stacked fronts, two updates
each). Mutation check: 13 of 15 mutants caught. The two survivors
(dropping the `ny >= height` bound, since an out-of-range typed-array read is
`undefined` and skips anyway, and `distance <= next` in place of "visited")
behave the same as the original.

A/B against v0.83.9, 3 rounds × ab1–ab6 × 6,000 ticks: identical outcomes in
all 18 runs; wall time −0.6% (SE 1.2%, 11/18 faster), within noise. The two
spots were only about 5% of the profile, so this is a small, safe cleanup
rather than a measurable win.

## v0.83.11: in-place evaporation-only ticks

Profile of v0.83.10 (6,000 ticks): `#updatePheromonesField` was 2,416 ms self
of 25,054. Its hottest line was the loop that clears the scratch buffer at its
stale cells before every write; the D = 0 (evaporation-only) path came next.

- On a D = 0 tick each channel (and both rival trails) now evaporates **in
  place** (`World.#evaporateInPlace`, routed by `#stepChannel`). Each new value
  depends only on the same cell's old value, so the live buffer is updated where
  it is and its list compacted in place, in list order. A Uint32 stamp/epoch
  dedupes cells deposited more than once. The scratch buffer and its list are
  not touched and stay valid for the next diffusing tick, which still writes the
  scratch buffer and swaps it in. This skips both the stale clear and the writes
  to the cold buffer on half of all ticks.
- Exactness rests on one invariant: every non-zero cell of a live buffer is on
  its list. Deposits append; the only other writes (Erase/clear tools,
  `clearPheromones`, loads that rebuild the lists) set cells to zero.

Tried first and dropped: fusing candidate building and processing into one
diffusion loop (a `_candStamp` epoch in place of the mark array, with a switch
over the five neighbours). It was identical but about 8% slower on the
pheromone micro-benchmark than the two tight loops. Using `dst !== 0` as the
D = 0 dedupe was only 1–5% faster.

Checks: identical summaries against v0.83.10 on ab1/ab3/ab5 at 3,000 ticks;
`test/pheromone-inplace.test.mjs` (all seven channels against a full-grid
kernel with repeated deposits, Erase-style zero writes and mask flips; buffer
identity per tick kind; scratch left alone; epoch wrap; the clamp and 1e-5
floor on this path). Mutation check: 14 of 14 mutants caught. Micro-benchmark
(4 `updatePheromones` calls from a 2,500-tick snapshot): median 2–8% faster.

A/B against v0.83.10, 3 rounds × ab1–ab6 × 6,000 ticks: identical outcomes in
all 18 runs; wall time +1.5% (SE 1.4%, 7/18 faster), within noise. The
pheromone update is about a tenth of a tick, so a 2–8% gain there is below
what the end-to-end A/B can resolve on this machine. Kept because it is exact,
covered by tests, and consistently faster on the micro-benchmark.

## Nurse idle rest bouts (v0.84.0, behaviour change)

Profile (v0.83.11): `runNurseBehavior` was 1,587 ms of 11,156 ms. Idle nurses
ran `findHungryLarva` and the brood-chore scan every tick even when nothing had
changed. Change: when `idleNurse` reaches its rest branch it starts an
`NURSE_IDLE_BOUT_TICKS` (8) bout. During the bout `runNurseBehavior` returns
STAY after the queen-courier check, unless the 3×3 holds `IDLE_CROWD_LIMIT`
(4) or more ants, which ends the bout. `_nurseIdleUntil` is serialized.

Wall time, 3 rounds × ab1–ab6 × 6,000 ticks: −5.6% (SE 0.9%, 17/18 faster).

Outcomes, paired over 24 seeds (ab1–ab6, w7–w24), v0.83.11 → variant (Δ ± SE):

| Metric | v0.83.11 | A: stay 8 ticks (kept) | B: drift, 4 ticks |
|---|---|---|---|
| Wall time | — | −5.6% ±0.9 | −0.3% ±1.4 |
| Ants | 186.5 | −3.5 ±3.5 | −0.4 ±4.9 |
| Eggs laid | 258.8 | −1.0 ±2.7 | −0.7 ±3.8 |
| Avg larvae | 11.07 | +0.04 ±0.13 | +0.01 ±0.13 |
| Hungry-larva share | 0.168 | +0.014 ±0.004 | +0.021 ±0.003 |
| Clump | 0.031 | +0.010 ±0.005 | −0.005 ±0.004 |
| Larva starvations | 0.04 | 0.00 ±0.06 | −0.04 ±0.04 |
| Combat deaths | 65.6 | −0.7 ±2.4 | −2.3 ±2.0 |

The queen survived and the ledger drift was 0 in every run. With 6 seeds, A
looked like −3% ants and B like +11%. At 24 seeds both are noise, so read
6-seed population results with care. The real costs are a slightly higher share
of hungry larvae, which feeding still catches (no extra starvation), and a
little more clumping from nurses that no longer drift while resting. B (keep
drifting via `idleInNest` during the bout, skip only the searches) removed
the clumping but also the speedup.

## Cached rest phase (v0.84.1)

`restOnNestGround` parsed the ant id suffix on every call. It is now cached on
the ant, keyed on the id so a reassigned id (`Colony.fromSerialized`)
recomputes it. Identical outcomes in all 18 A/B runs against v0.84.0; wall time
−0.1% (SE 0.6%), within noise. The 237 ms "self" figure from the v0.83.11
profile included inlined callees. A CPU profile at 4,000 ticks puts
`restOnNestGround` self time at 50 ms → 36 ms of about 6,700 ms (~0.2%).
Kept because it is exact and tested (`test/rest-phase-cache.test.mjs`).

## Cutting the rest-bout clumping (null result, 2026-12-06)

Goal: remove v0.84.0's +0.010 nest clumping without losing its ~6% speedup.
All variants were A/B'd against v0.84.1. Outcomes are paired over 24 seeds
(ab1–ab6, w7–w24, 6,000 ticks). Wall time is 3 rounds × ab1–ab6 (12–16
parallel runs, so SE is about 1.5–3%). v0.84.1 is −5.9 to −6.7% against
v0.83.11 in the same batches.

**Diagnosis.** Resting nurses are about 39% of nest ants, but they are rarely
in clumps themselves (0.5%), because the crowd exit already handles them. The
extra clumped ants are passers-by near the brood (83% of clumped ants within 2
tiles of a larva): patrolling and resting foragers, nurses carrying brood-food,
and diggers. Resting nurses on tunnel tiles rose from 2.7% (v0.83.11) to 9.8%.

| Variant | Clump Δ | Hungry-larva Δ | Wall vs v0.84.1 |
|---|---|---|---|
| C: 8-tick bout, normal rest drift during it | −0.014 ±0.004 | +0.023 ±0.003 | +7.0% ±2.4 (all speedup lost) |
| D: drift on phase tick if any neighbour | −0.007 ±0.004 | +0.014 ±0.003 | +4.7% ±2.2 |
| E: as D, 2+ neighbours | −0.003 ±0.005 | +0.008 ±0.004 | — |
| F: cheap repulsion step on phase tick | −0.005 ±0.007 | +0.013 ±0.003 | — (pushed resting nurses onto tunnels: 29%) |
| G: repulsion every bout tick | −0.006 ±0.006 | +0.023 ±0.003 | — |
| H: no bouts on tunnel tiles | +0.004 ±0.004 | +0.003 ±0.004 | — |
| I: H + only start a bout with ≤1 neighbour | −0.005 ±0.005 | −0.007 ±0.003 | — |
| J: one forced drift step at bout start | −0.008 ±0.004 | +0.011 ±0.003 | +3.9% ±1.8 |
| L: J only with a neighbour | −0.005 ±0.005 | +0.003 ±0.002 | +2.7% ±2.5 |
| M: J only ≥1.5 tiles inside the leash | −0.009 ±0.005 | +0.005 ±0.003 | +3.8% ±3.1 |

Ants, eggs, larvae, starvation and combat stayed within noise for every
variant. Queen alive and ledger drift 0 in all runs.

**Conclusion.** Clumping falls only when resting nurses move, and every way of
moving them gave back most of the speedup. Under the profiler the drift calls
themselves are cheap (about 58 ms per 5,000 ticks). The extra cost comes
downstream: drifted nurses leave the brood leash, and `moveTowardNest` and
`getNestDestinationField` pay to bring them back. M (leash-aware) is the best
balance, with about 90% of the clumping removed at about two-thirds of the
speedup, but it is still a trade-off, not a fix. Tunnel gating (H) shows that
tunnel occupancy is not the main cause. Repulsion (F/G) is counterproductive.
v0.84.1 is unchanged.

## Variant M re-run on v0.97.1 (pre-registered 2026-12-08)

v0.85.0–v0.97.1 changed brood, queen, predation and combat behavior, so the M
numbers above may not carry over. Arms, all from the v0.97.1 source:

- `base`: unchanged.
- `m`: after starting a bout, a nurse at least 1.5 tiles inside the brood leash
  takes one `driftWhileHealing` step (the original M patch).
- `nobout`: `NURSE_IDLE_BOUT_TICKS` 0, to see what the bouts still do.

Probe `bench/rest-bout-ab.mjs`, 6,000 ticks, black colony, sampled every 25
ticks over t 3,001–6,000. Outcomes: 48 seeds (ab1–ab6, w7–w48), paired. Wall
time: 3 rounds × ab1–ab6, arms interleaved, 4 runs at a time.

Adopt M only if all hold:

1. The bouts still cost clumping: `base − nobout` clump > 2 SE above 0.
2. M removes at least half of it, and `m − base` clump is > 2 SE below 0.
3. M keeps at least half of the bout speedup (`m` wall time vs `nobout`).
4. No harm: queen alive and ledger drift 0 everywhere; ants and hungry-larva
   share not worse than `base` by more than 2 SE.

### Observed (v0.97.1)

Raw rows: `bench/results/rest-bout-m-2026-12-08.csv`. Δ ± SE, paired.

| metric | base | m | nobout | base − nobout | m − base |
|---|---|---|---|---|---|
| clump share | 0.051 | 0.045 | 0.041 | +0.0096 ± 0.0036 | −0.0062 ± 0.0029 |
| hungry-larva share | 0.200 | 0.207 | 0.189 | +0.0110 ± 0.0025 | +0.0072 ± 0.0025 |
| ants | 216.6 | 217.7 | 218.2 | −1.6 ± 2.7 | +1.1 ± 2.7 |
| eggs | 258.5 | 257.2 | 255.6 | +2.9 ± 2.7 | −1.3 ± 2.5 |
| wall time | | | | −6.9% ± 1.9 | −2.5% ± 3.1 |

1. **Pass.** The bouts still add clumping (about 2.7 SE).
2. **Pass, barely.** M removes 65% of it (2.1 SE).
3. **Pass.** M is no slower than `base` within noise. (It measured slower than
   the bouts alone at v0.84.1, so do not read the −2.5% as a gain.)
4. **Fail.** Hungry-larva share is 0.0072 worse than `base` (2.9 SE). Queen
   alive everywhere, no extra starvation, ants unchanged. One `m` seed (ab6)
   showed ledger drift 0.000094; *inference:* that is the discarded remainder
   of a nearly empty pellet (`amount <= 0.0001`), not a leak.

**Recommendation: do not adopt M.** It fails the no-harm test, and the gain is
small: clumped ants go from 5.1% to 4.5% of deep ants. The default stays.

## Follow-ups



- `larvaeCrowdingThreshold` is count-based and now mostly redundant with the
  brood chore. It could become spacing-based or be retired.
