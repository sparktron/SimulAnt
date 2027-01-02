# Current Status

**Updated:** 2027-01-02 · **Branch:** `master` · **Release:** `v0.123.3` · **Commit:** see `git log`

## Active work and next steps — 2026-12-23

- **P1 done: larval feedback is on by default** (v0.118.0, `queenLarvalFeedback`,
  docs/larval-feedback-design.md). Nurses fresh from feeding late larvae
  stimulate the queen on contact; laying runs from 0.6× with no cue to 1.2× at
  full cue. A/B on 24 seeds: +4.4 ± 3.0 window ants, store +4 ± 4%, and winter
  stores still empty in 26/48 colonies, the same as without it. The stronger
  `raise` arm (+30 ants) failed on empty stores.
- **P2 v1 done: minim workers, looks only** (v0.119.0,
  docs/minim-workers-design.md). Starting workers are drawn at 0.75 size and the
  next 40 hatchlings grow to full size; the simulation never reads the size.
  `node --test test/*.mjs` → 675 pass, 0 fail. v2 (size affects upkeep, carrying,
  health, fighting) is optional and needs an A/B.
- **P3 done: rain is on by default** (v0.121.0, `rainEnabled`,
  docs/rain-design.md). On about one day in three a 150-tick rain keeps unladen
  foragers in and washes surface scent for both colonies. A/B on 24 seeds:
  +1.5 ± 3.7 window ants, store +9 ± 3%, starvation not up, no queen deaths, and
  stores empty in 28/48 colonies with or without it.
  `node --test test/*.mjs` → 684 pass, 0 fail.
- **Mechanics review (v0.121.1–2).** Spider pursuit and attack thresholds,
  brush boundaries and scent removal, food placement, pit release, and
  pre-tick occupancy now have 11 regression cases. All 63 test files passed.
- **v0.122.0:** see [implementation report](2026-12-25-mechanics-implementation.md) for the implemented changes, open items, and validation. Original [mechanics review](2026-12-23-mechanics-review.md).
- **v0.122.0 balance check:** no detectable harm against v0.121.0 behaviour
  (v0.120.0 code with rain on), 24 paired seeds × 16,000 ticks, SE by seed:
  window ants +0.7 ± 4.2, final ants +3.1 ± 6.4, store −127 ± 115 (−5%),
  starvation deaths 22 vs 17 in total, predation +2.4 ± 3.1 per colony, no queen
  deaths. Stores emptied at some point in 31/48 colonies vs 28/48. Run on
  v0.122.0; v0.122.1 only differs after a manual Fill in the nest.
- **v0.122.1:** ants now decide by the food they can reach, not the whole store
  (healing, resting, famine, nursing, courier and return-to-eat checks). Before,
  a hungry forager waited in the nest for food that Fill had sealed off. The
  checkpoint, restore and occupied-tile brush controls were checked in the
  browser.
- **v0.123.0: foragers stock up longer** (`foragerRestStoreRatio` 2 → 3,
  [empty-store trace](empty-store-trace.md)). They used to rest at 10 food per
  ant, less than a winter night uses. 24 seeds: colonies with an empty store in
  the window 75% → 42%, window ants +1.0 ± 2.5, starvation and predation not
  significantly changed. Early empty stores (ticks 1,000–3,000) remain in 88%.
- **v0.123.1: each ant counts only the food it can reach from where it is.**
  After a Fill in the nest, every ant used the queen's share, so an ant shut in
  with a stack starved beside it and one shut in without food could still eat.
  Cut-off ants are also no longer picked as queen food couriers. Runs without a
  Fill in the nest are unchanged (identical saved state after 4,000 ticks on
  3 seeds). A new test saves and reloads with food sealed off in both colonies
  and checks that the run continues identically.
- **v0.123.2: full colonies no longer freeze the page at high speed.** One
  frame now spends at most about 40 ms on ticks (it finishes the tick it is on)
  and drops the rest, so the simulation runs slower instead. At 2,000 ants per
  colony and speed 10, a typical frame went from 625 to 55 ms, for 37 instead
  of 46 ticks per second. Ticks are also ~11% cheaper there, with identical
  saved state. Figures: [performance profile](perf-profile-2026-06-02.md).
- **Larvae-only feeding and exclusive food contacts stay off**
  ([feeding-rules A/B](feeding-rules-ab.md), 24 seeds). Combat deaths rose by
  21.5 ± 6.5 and 17.3 ± 7.1 per colony and the store fell 10% and 12%; exclusive
  contacts also cost 6.1 ± 2.3 window ants. No queen deaths. No code change.
- **v0.123.3: `colony.js` is split into modules, with no change in play.** Brood,
  queen, food store, feeding, nest chores, spawning and saving moved to
  `src/sim/colony/`; `colony.js` went from 2,958 to about 1,030 lines and keeps
  the tick order and public methods. Saved state is identical to v0.123.2 on 3
  seeds × 9,000 ticks, 2 seeds with Fill in the nest × 5,000 and 5 variants ×
  6,000 (queen death with and without brood, breeders, no food, feeding switches).
- **Tests pin seasons off** in `test/day-night.test.mjs` and
  `test/nest-temperature.test.mjs` (`BASE`) unless a test is about seasons. The
  second also pins larval feedback off.
- **Open questions:** washing surface scent in rain raises the store by about 9%, reason
  untested; seasons cost is not monotone in amplitude (±2 costs −15,
  ±6 costs −2 with `broodSeasonalTemp` off; untested guess: summer-noon heat
  closures cut predation). Predation deaths rise by 6.9 ± 3.1 per colony with
  larval feedback, unexplained.
- **Watch out:** the shell's default `node` is v12 and cannot run the benches
  or tests; use `~/.nvm/versions/node/v24.16.0/bin/node`. Don't pass JSON
  overrides through `xargs` (it strips the quotes).

## Day/night cycle and foraging temperature band — v0.104.0, on by default since v0.105.0 (see docs/day-night-temperature-design.md)

- `src/sim/WorldClock.js` is a pure function of the tick: day phase, surface temperature (22 ± 10 °C, coldest at midnight, 1,000-tick day), daylight, and a clock label. It adds no save state and draws no RNG.
- With `dayNightEnabled` on, unladen foragers rest in the nest, or walk home in the `RETURN_NEST_COLD` state, while the surface is outside 13–35 °C (about 14% of each day). Ants carrying food, holding prey or fighting spiders carry on.
- The surface view darkens at night, and the status line under the map shows the time and temperature. The toggle is More actions → Day/night; the tuning params are under Environment.
- v0.104.0 defaults (3,000-tick day, 15 °C) cost −33 ± 3 ants. The v0.105.0 sweep found short nights are what matter: a 1,000-tick day with a 13 °C minimum gives +31 ± 4 final ants and +755 ± 86 food on fresh seeds at 16,000 ticks, so it is now on by default.
- v0.106.0 adds seasons, off by default (More actions → Seasons). The daily mean rides ±8 °C over an 8-day year, starting at the spring equinox, and the status line shows the season. A/B on 24 seeds: −7 ± 4 ants, and winter stores run empty in most colonies, with no rise in starvation. **On by default since v0.116.0** at ±6 °C with `broodSeasonalTemp` false.
- v0.107.0 adds nest temperature by depth (P4), on by default since v0.112.0 (More actions → Brood temp; docs/nest-temperature-design.md). Brood develops faster near 27 °C, and nurses carry larvae deeper at night and shallower by day. A/B on 24 seeds: development alone is neutral, but moving brood costs −11 ± 3 ants, because nurse time goes to hauling. v0.108.0: by default nurses only steer larvae they move anyway (`broodTempOwnTrips` false). That is neutral against off (−3 ± 4 ants) but gives no faster development either. v0.109.0: eggs, larvae and pupae have their own optima (25/27/30 °C), so with nurse trips on, pupae sit shallower than eggs on warm afternoons. A/B: within noise of one shared optimum. v0.110.0: the nest view draws eggs as small white ovals, larvae as the usual grubs and pupae as amber cocoons, in every skin, so the depth sorting by stage is visible. v0.111.0: with Brood temp on, nurses make their own trips by default and the move margin is 4 °C (was 2). A/B: −3.0 ± 2.1 ants against off (2 °C cost −8.4), and pupae still sit above eggs on warm afternoons in 48/48 colonies; 6 °C loses the sorting. v0.112.0: brood temperature is on by default (rerun against off: −3.0 ± 2.1 ants, identical to v0.111.0), and the status line under the map shows the nest temperature at brood depth ("brood 26° @6"); the footer keeps that line on one line in narrow windows, shrinking the pan/zoom hint instead. Seasons rerun with brood temp on: −18.2 ± 2.8 ants (was −5.9 without), so seasons stay off (docs/day-night-temperature-design.md).
- v0.105.0 also fixes two save/load gaps: the clock is set at the start of each tick, and `_defenderUntil` is saved.

## Spider, a large predator — v0.101.0, on by default since v0.102.0; eating alarm and soldiers v0.103.0 (see docs/large-prey-design.md); beetles and caterpillars wander

- `src/sim/systems/PredatorSystem.js` (`world.predators`, own RNG stream
  `<seed>:predators`). A spider LURKs (moves one tile about once per 250 ticks,
  within 6 of where it started), CHASEs any ant it can see within
  `spiderSightRadius` at `spiderChaseSpeed` tiles per tick, bites an adjacent ant
  dead (predation death) and EATs for 20 ticks.
- Ants fight by their own decision (`joinSpiderFight` in `ant/decisions.js`):
  foragers attack only when `spiderQuorum` (5) nestmates are within sight of the
  spider (it publishes the count in `spider.crowd`), or 2 once it is hurt. Each
  ant in contact (state `ATTACK`) does 0.4 damage per tick; the spider bites one
  ant per 20 ticks. Measured: 3–5 ants lose, 6 win narrowly, 12 win losing 2.
- A dead spider becomes large prey of kind `spider` (30 pieces,
  `spiderPieces`; 14 ticks per tile per holder; needs 3 holders).
- On by default since v0.102.0 (`spiderEnabled` in `src/main.js`, no panel
  switch), after a 24-seed A/B showed no harm. **Drop spider** (More actions,
  surface view) puts a live one on the map.
- Save format gained `predators`; saves without it load with no spider.

## Large prey with group transport — v0.98.0, on by default in v0.99.0, caterpillar in v0.100.0

Foragers drag a dead beetle home together. Details in
`docs/large-prey-design.md`; the A/B (24 seeds) passed every criterion with no
measurable effect on ants or food.

- **Caterpillar (v0.100.0):** a second kind of large prey. Lighter: 8 pieces
  (`largePreyCaterpillarPieces`) and 5 ticks per tile per holder instead of 8.
  About 40% of natural spawns; saves without a `kind` load as beetles.
- **Spawning:** on by default since v0.99.0. A beetle or caterpillar appears on its own 30–60
  tiles from a random colony, `largePreyIntervalTicks` (1,500) ticks after the
  last one is gone; one on the map at a time. `largePreyEnabled` gates only this
  and has no switch in the panel (edit `src/main.js`).
- **Drop beetle** / **Drop caterpillar** buttons (More actions, surface view, no
  hotkey): drop one at the last map position, replacing any prey on the map. It is hauled even
  with `largePreyEnabled` off.
- **Haul:** 2–6 holders; speed is holders/8 tiles per tick. At the entrance it
  breaks into `largePreyPieces` (15) pieces: one load per holder, the rest as
  pellets. With no new ground gained toward home for `largePreyIdleTicks` (600)
  it breaks into pellets where it lies.
- **Params** (PARAMS → Food Economy, advanced): Large Prey Interval
  (`largePreyIntervalTicks`), Large Prey Pieces (`largePreyPieces`), Haul Min
  Holders (`largePreyMinHolders`, 2), Haul Max Holders (`largePreyMaxHolders`, 6),
  Haul Idle Limit (`largePreyIdleTicks`), Caterpillar Pieces
  (`largePreyCaterpillarPieces`, 8).
- The in-app HELP panel (H) describes the same.

## Rest-bout variant M re-run — 2026-12-08, v0.97.1 (no code change)

48 seeds: clumping 0.051 → 0.045, but hungry-larva share 0.200 → 0.207 (fails
the pre-registered no-harm test). Decided: not adopted. Details in
`docs/nest-chores-experiment.md`.

## Why the food store now empties — 2026-12-08, v0.97.1 (no code change)

The default colony's store runs empty more often because of the combat changes:
v0.95.0 (group attacks) and v0.96.0 (contact-driven raids). Reverting both on
v0.97.1 takes it from 17 to 6 of 24 colonies (5 at v0.94.0). Details in
`docs/queen-egg-rate-experiment.md`.

## Queen egg-rate re-run — 2026-12-08, v0.97.1 (no code change)

`queenEggTicks` 15 vs 20 (24 seeds × 16,000 ticks): +27.4 ± 3.2 window ants,
mean store −22% (fails the food test), eggs only +6%. Decided: default stays 20. Details
in `docs/queen-egg-rate-experiment.md`.

## Behavior review Tier 2 — 2026-12-06, v0.90.0 to v0.97.1

Items 7–13 of [the behavior review](2026-12-06-behavior-review.md) are done.
- v0.90.0 (7): the queen's begging signal is answered only by workers within 8 tiles.
- v0.91.0 (8): the succession heir is the worker nearest the chamber and walks there.
- v0.92.0 (9): nurses carry stray larvae home; teleport only after 300 ticks.
- v0.93.0 (10a/b): duels leave danger scent; workers near an alarm panic-dash.
- v0.94.0 (10c): an alarm near the mouth calls up to 3 nest defenders.
- v0.95.0 (11): up to 3 hunters can join one duel. Damage is summed on the
  target and split among attackers.
- v0.96.0 (12): soldier raid chance = base 0.3 plus a boost from a decaying
  enemy-contact value (`enemyContactDecay` 0.99).
- v0.97.0 / v0.97.1 (13): underground trophallaxis holds both ants face to
  face for 3–5 ticks with an amber halo (bolder in v0.97.1). A 20-tick
  cooldown prevents tunnel jams. The hold is sim-side, not rendering only,
  because the ants really stop.

Bench: 6 seeds (p1–p6) × 8000 ticks, averages per colony (black/red).
Baseline v0.89.0: combat deaths ≈ 111 per colony.

| Stage | Ants | Food delivered | Combat deaths |
|---|---|---|---|
| after 10c (v0.94.0) | 229 / 232 | 46.6k / 47.8k | 102.8 / 100.5 |
| after 11 (v0.95.0) | flat | flat | 90 / 86 |
| after 12 (v0.96.0) | 251.5 / 260.7 | 50.4k / 50.8k | 72.7 / 53 |
| after 13 (v0.97.0) | 256.3 / 251.8 | 49.9k / 50.4k | 73.3 / 76.5 |

- 10c moved casualties −7% to −9.5% against baseline, inside the ±20% gate.
- 11 alone was −13%, or about −19%/−22% against v0.89.0, so it also passed.
- 12 cut combat deaths a further 19% (black) and 38% (red) with population
  and food up. Base 0.1 gave 55.8/52.5 deaths; 0.3 was kept as the milder one.
- 13 was flat against v0.96.0 and showed no tunnel jam.
- Succession was benched with both queens killed at tick 2000. Queen health,
  eggs and successions were unchanged or better.
- Tests: 603 pass. The replay baseline was re-captured at each behavior
  change (now `4040702376`).

## Behavior review Tier 1 — 2026-12-06, v0.85.0 to v0.89.0

Tier 1 of [the behavior review](2026-12-06-behavior-review.md) is done.
- v0.85.0: workers carry corpses out to a surface midden.
- v0.86.0: the mound grows where haulers drop dirt on the rim.
- v0.87.0: ant-lion pits hold an ant in a seeded struggle. It can escape,
  and escape is likelier when a nestmate is adjacent. Over 8000 ticks on
  seeds p1, p2 and p3, predation deaths dropped by about half.
- v0.88.0 (rendering only): callow workers are drawn paler and darken over
  the first 15% of their life. Diggers at a dig front bob and kick up soil
  specks. Trapped ants struggle.
- v0.89.0: the queen walks around her royal chamber, one tile every 10
  ticks within 2 tiles of her usual spot, and rests 60–150 ticks between
  walks. The nest renderer eases her drawn position. Colony health at 6000
  ticks was unchanged or slightly better (p1/p2/p3).
- Tests: 590 pass. The replay baseline was re-captured at each change.

## In-place harvest decay — 2026-12-06, v0.84.2

- Depletion-reactive decay now trims the harvest field's active list in place
  instead of copying the survivors into a fresh array every tick. The list
  averages ~5.9k cells (the food trail ~3.2k). Identical outcomes in 18/18 A/B
  runs; wall time −1.9% (±1.0, 95% CI) against v0.84.1. Test added to
  `test/depletion-decay.test.mjs`.
- Re-profile of v0.84.1 (outside the nurse cluster): pheromone step 18% of the
  run (diffusion 9.7%, depletion decay 3.4%); nest destination fields ~2.5%,
  from ~4.3k full rebuilds per 5k ticks on cache misses, 66% from diggers
  whose dig front moves one tile at a time. Next candidate: a bounded or
  resumable BFS for those fields.

## Cached rest phase — 2026-12-06, v0.84.1

- Resting ants cache their drift phase instead of re-parsing their id every
  tick. Identical outcomes in 18/18 A/B runs; wall time −0.1% (SE 0.6%), within noise (~0.2% of the profile).


## Nurse idle rest bouts — 2026-12-06, v0.84.0

- A nurse resting by the brood with nothing to feed or tidy stays put for 8
  ticks before it searches for hungry or misplaced larvae again. A crowded 3×3
  (4+ ants) ends the bout early. The bout end is saved with the colony.
- Behaviour change, A/B'd against v0.83.11: wall time −5.6% (SE 0.9%, 17/18
  faster). Over 24 seeds, ants, eggs, larvae, starvation and combat are
  unchanged within noise. The hungry-larva share rises 0.168→0.182 and nest
  clumping 0.031→0.041. A variant that kept drifting during bouts had no
  speedup and was rejected. Tests: `test/nurse-idle-bout.test.mjs`.


## In-place evaporation-only pheromone ticks — 2026-12-05, v0.83.11

- On ticks without diffusion (every other tick at `diffIntervalTicks` 2), each
  pheromone field evaporates in place instead of being written into the
  scratch buffer and swapped.
- Bit-identical fields; new tests in `test/pheromone-inplace.test.mjs`.
  Identical outcomes in all 18 A/B runs; wall time +1.5% (SE 1.4%), within noise (the pheromone step itself is 2–8% faster on a micro-benchmark). Details are in `docs/nest-chores-experiment.md`.

## Direct-terrain nest-field BFS and one fit-worker pass for digging — 2026-12-05, v0.83.10

- `NestExitField.#rebuild` reads terrain directly instead of making three
  World calls per neighbour.
- `DigSystem.update` tests each ant once per update, not once per front.
- Identical outcomes in all 18 A/B runs. The wall-time change was −0.6%
  (SE 1.2%), within noise. New tests in
  `test/dig-and-nest-field-scans.test.mjs`. Details are in
  `docs/nest-chores-experiment.md`.

## Numeric tile buckets and cheaper scans — 2026-12-05, v0.83.9

- Duels and trophallaxis used to bucket ants with `"x,y"` string keys every
  tick. They now use `src/sim/AntTileBuckets.js` (typed-array per-tile
  chains in list order). The old keyed scans remain as the fallback for ants
  off integer tiles.
- `findHungryLarva` picks the nearest candidate one at a time instead of
  sorting every candidate on every call.
- `moveByPheromone` caches pow() for blank tiles. Trail gravitation
  (`strongestHomewardTrailTile`) compares squared distances.
- Outcomes are bit-identical to v0.83.8 (18/18 A/B runs). Wall time −3.0%.
  Tests: `test/neighbour-scans.test.mjs`. Details are in
  `docs/nest-chores-experiment.md`.

## Pellet index and enemy snapshot — 2026-12-05, v0.83.8

- Four linear scans that ran once per ant step cost more than steering:
  - `findVisiblePellet`, `findAvailablePelletAt` and `recoverAtSurfaceFood`
    walked the whole surface pellet list (400–500 pellets).
  - `seekFight` walked the whole opponent ant list.
- The changes:
  - New `src/sim/SurfacePelletIndex.js`: 8×8-tile buckets of typed-array
    linked chains in list order. The two colonies share one index, and
    pickups keep it current. Same results and tie-breaks as the linear scan.
  - `Colony.opponentSnapshot()`: the opponent's living ants' positions,
    built once per ant loop (the opponent cannot move during it).
- Bit-identical: all A/B outcomes and the replay hash are unchanged.
  New `test/surface-scan-index.test.mjs` (5 tests, 13/13 mutations caught).
- A/B ab1..ab6 × 6,000 ticks × 3 rounds vs v0.83.7: **−4.2%** wall time
  (35.3 → 33.8 s), with all 18 pairs faster. A first index built on Map
  buckets rebuilt too slowly and was dropped.
- Next largest costs: `moveByPheromone` (0.9 s), `#startDuels` and
  `#runTrophallaxis` (0.4 s each).

## Neighbour-passability table for diffusing ticks — 2026-12-05, v0.83.7

- After v0.83.6 the diffusing pheromone ticks held most of the field update.
  Each candidate cell worked out its coordinates and checked four edges and
  four mask entries twice. The whole mask was rebuilt on every terrain change.
- The changes:
  - A per-cell byte, `World._nbrPassBits`, records which neighbours are in
    the grid and passable.
  - The mask and the bits are updated tile by tile from the terrain-write
    log. A bulk write or a log overrun falls back to a full rebuild.
  - Diffusing ticks read that byte and skip impassable source cells.
- Bit-identical: the field hashes and the replay hash are unchanged. Tests:
  a walled, churning-terrain full-sweep case in
  `test/pheromone-evap-fastpath.test.mjs`, and the new
  `test/passability-nbr-bits.test.mjs` (10/10 mutations caught).
- `updatePheromones` inclusive time **2.11 → 1.71 s** per ab1 run (−19%).
- A/B ab1..ab6 × 6,000 ticks × 3 rounds vs v0.83.6: **−0.8%** wall time
  (35.0 → 34.7 s), with identical outcomes. A fused visit-and-compute
  variant was slower and was dropped (`docs/nest-chores-experiment.md`).
- Next largest self costs: `moveByPheromone` (0.9 s), `colony.update`
  (0.7 s), `seekFight` and `findVisiblePellet` (0.6 s each).

## Cheaper pheromone field update — 2026-12-05, v0.83.6

- The pheromone update was the largest cost after v0.83.5, about 20% of a
  run. Half of all ticks only evaporate (`diffIntervalTicks` 2), yet they
  still built the full candidate set (active cells plus neighbours) and
  summed neighbours.
- The changes:
  - On evaporation-only ticks, walk the active list once, skipping duplicate
    entries.
  - Reuse the active-list arrays instead of allocating seven new ones per
    tick.
  - Skip writing zeros into the already-cleared buffer.
- Bit-identical: the field hash after 6,000 ticks and the replay hash are
  unchanged. New test: `test/pheromone-evap-fastpath.test.mjs` (full-sweep
  comparison, all five fields, list lockstep, 8/8 mutations caught).
- `#updatePheromonesField` inclusive time **4.08 → 2.80 s** per ab1 run
  (−31%).
- A/B ab1..ab6 × 6,000 ticks × 3 rounds vs v0.83.5: **−5.2%** wall time
  (49.2 → 46.7 s under heavy outside load, 17/18 pairs), with identical
  outcomes (`docs/nest-chores-experiment.md`).
- Next largest costs: `#updatePheromonesField` diffusing ticks (2.8 s
  self), `colony.update` (1.6 s), `moveByPheromone` (1.5 s).

## Cheaper steering step — 2026-12-04, v0.83.5

- `moveByPheromone` was the next cost after the exit scent: about 11% of a
  run, a third of it crowding checks. Each step made about 200
  `countAntsAt` calls and 8 entrance scans, and allocated 8 objects.
- The changes:
  - One 7×7 ant-count window per step supplies every candidate's 5×5
    crowding sum.
  - One entrance-distance check per step skips the per-candidate
    `nearestEntrance` scan away from the nest.
  - Weights live in typed arrays.
  - Values that do not depend on the direction are computed once.
- Bit-identical: same floating-point expressions and rng order; the replay
  hash is unchanged. New test: `test/steering-crowd-window.test.mjs`.
- `moveByPheromone` inclusive time **2.25 → 1.52 s** per ab1 run (−33%).
- A/B ab1..ab6 × 6,000 ticks × 3 rounds vs v0.83.4: **−3.3%** wall time
  (38.2 → 36.9 s, 17/18 pairs), with identical outcomes
  (`docs/nest-chores-experiment.md`).
- Next largest costs: `#updatePheromonesField` (3.1 s) and
  `#updateRivalTrail` (1.6 s).

## Exit scent steps only tiles that can change — 2026-12-04, v0.83.4

- On average only 0.6 of the ~2,000 exit-scent tiles change per tick.
  `NestExitField.stepScent` now recomputes only the tiles next to last tick's
  changes, plus written tiles and mouths: about 4 per tick. It sweeps the
  whole map only after a seed, load, bulk write or log overflow. The output
  is bit-identical to a full sweep; the replay hash is unchanged.
- `stepScent` falls **~650 → 61 ms per run** (−90%).
- A/B ab1..ab6 × 6,000 ticks × 4 rounds vs v0.83.3, under outside load:
  **−1.4%** over all rounds (19/24 pairs faster). The two quiet rounds give
  **−1.6%** (46.8 → 46.0 s, 12/12 pairs). Outcomes are identical
  (`docs/nest-chores-experiment.md`).

## Exit-scent step goes incremental — 2026-12-04, v0.83.3

- Profiling corrected the record: v0.83.1 did not slow the simulation.
  Running side by side, v0.83.0 / v0.83.1 / v0.83.2 average 84.9 / 71.4 /
  66.1 s. The "+20%" compared runs from separate batches. The code v0.83.1
  added costs about 0.4 s of a 17 s run.
- Biggest remaining cost that can be fixed: the lagged exit scent
  (`NestExitField.stepScent`). It re-scanned the whole map on every dug tile
  and cleared its buffer every tick. It now follows the terrain-write log and
  clears only tiles that left the domain. The result is identical; it falls
  from 1.69 s to 0.65 s per run.
- A/B ab1..ab6 × 6,000 ticks × 2 rounds vs v0.83.2: wall time
  **45.2 → 43.8 s (−3.0%, 6/6 seeds)**, identical outcomes
  (`docs/nest-chores-experiment.md`).

## Destination-field cache stops thrashing — 2026-12-02, v0.83.2

- The per-target nest walking-distance cache is now least-recently-used and
  holds 64 targets, up from 24 (first-in-first-out). It reuses evicted
  fields. Stale fields catch up on dug tiles from a terrain-write log instead
  of rebuilding, with the same distances as a rebuild.
- Simulation output is bit-identical: the replay hash is unchanged and all
  metrics match per seed.
- A/B ab1..ab6 × 6,000 ticks × 2 rounds vs v0.83.1: wall time
  **40.7 → 37.7 s (−7.4%, 6/6 seeds)** under 12-way load. In one process,
  destination-field time falls 84% and the run 16%
  (`docs/nest-chores-experiment.md`).

## Idle nurses and diggers stay inside the nest — 2026-12-01, v0.83.1

- Idle nurses and diggers no longer follow the food trail out of the mouth.
  They rest on nest ground, keep moving while crowded, and nurses stay near
  the brood. Diggers keep the dig front they chose, which fixes a
  pre-existing two-tile flip-flop (`docs/nest-chores-experiment.md`).
- A/B ab1..ab6 × 6,000 ticks vs v0.83.0: nurses out **0.004 → 0**, idle
  diggers out **0.025 → 0.007**, mouth crowd **0.048 → 0.026**. Clump share
  0.012 → 0.026 (still 12× below v0.82.1). Ants and store unchanged.
  (A "20% slower" figure here was a measuring error: side by side, v0.83.1
  is 16% faster than v0.83.0; see v0.83.3.)
- Follow-ups: the destination-field cache (24 entries) thrashes (fixed in
  v0.83.2). The remaining nest clump (3.4% of deep ants) is spread over every role. The
  largest group is patrolling soldiers that follow the home trail down to the
  queen's chamber; resting foragers are not the cause. A soldier crowd-drift
  fix only worked by keeping soldiers below 80% of the time (+34 ants, combat
  deaths −58%). The user decided soldiers keep patrolling as now (2026-12-02),
  since foragers and workers are not clumped. A
  surface-only patrol cost 32 ants (do not retry). Details:
  `docs/nest-chores-experiment.md`.

## Nest chores end brood and food clumping — 2026-12-01, v0.83.0

- Idle nurses carry larvae to spaced brood tiles, and idle diggers thin
  crowded food stacks. Nurses claim the larvae they feed, rations come from the
  nearest stack, and eggs are laid at the queen's tile
  (`docs/nest-chores-experiment.md`).
- A/B ab1..ab6 × 6,000 ticks vs v0.82.1: nest clump share **0.300 → 0.012**,
  adjacent larva pairs per larva **5.15 → 0.33**, densest food 3×3 **35.4 →
  16.9**. Ants unchanged (186.7 → 187.5). Store minimum not worse. Ledger
  exact. Same runtime.
- Follow-ups: idle nurses still wander out of the nest (fixed in v0.83.1); the
  destination-field cache (24 entries) thrashes.

## Faster queen laying: +38 ants — 2026-11-30 (no release, decision pending)

- A/B `queenEggTicks` 20 (default) vs 15 vs 10, ab1..ab24 × 16,000 ticks,
  window t 8,001–16,000 (`docs/queen-egg-rate-experiment.md`).
- `e15`: **+38.17 ± 3.27** window ants (24/24 seeds), mean store +4% (n.s.),
  no queen deaths, starvation 0.77 per colony. `e10`: +83.96, but the store
  runs dry in 36 of 48 colonies and starvation (1.13) fails the safety bar.
- The laying interval is the binding population limit; combat deaths rise
  almost one-for-one with extra births.
- Recommendation: default `queenEggTicks` 15. Waiting on the user (balance
  change).

## A stronger worker heir: +18 to +21 ants — 2026-11-30, default since v0.82.0

- v0.81.0 adds `queenSuccessionHeirHealthFraction` / `HungerFraction`
  (default 0.7 / 0.6) for worker and brood heirs.
- A/B 0.9 / 0.8 vs 0.7 / 0.6, queens killed at t=4,000, ab1..ab24 × 9,000
  ticks (`docs/worker-heir-restore-experiment.md`): **+20.63 ± 1.81** final
  ants with no brood (24/24 seeds), **+18.02 ± 2.74** with brood heirs. No
  extra queen deaths; food unchanged.
- v0.82.0 makes 0.9 / 0.8 the default for worker and brood heirs.

## Breeder and heir results re-baselined at v0.80.0 — 2026-11-30 (no release)

- Reran breeder succession and heir ablation (ab1..ab24 × 9,000 ticks) at the
  0.65 courier default (`docs/breeder-succession-experiment.md`,
  `docs/breeder-heir-ablation-experiment.md`, v0.80.0 sections).
- Breeders still pay after a queen loss with no brood: **+22.46 ± 3.28** final
  ants (was +30.23). With brood: +7.48 ± 3.53.
- Restoring the worker heir to 0.9 / 0.8 now gives **+19.94 ± 2.15** (was
  +10.27; my "it will shrink" prediction was refuted). All heir levers
  together give +22.83, the same as breeders.
- A 4-seed trace suggests why: couriers now keep both queens fed, so the
  remaining health gap (≈0.78 vs 0.88) sets laying speed.
- Open design choice: raise the worker heir's restore state to 0.9 / 0.8.

## Food income scales with headcount (E3) — 2026-11-30 (no release)

- Capped both colonies at 60/100/140 ants vs uncapped, ab1..ab24 × 16,000
  ticks (`docs/forager-count-e3-experiment.md`).
- Income rises almost one-for-one with ants (elasticity 0.953 ± 0.015);
  income per ant falls only 5% at full size. Starvation ≈ 0 in every arm.
- The old RCA's "income saturates" claim is refuted. Uncapped colonies settle
  near 165 ants because births (88% of the queen's max) balance deaths (63%
  combat), not because food runs out.

## Feeding the queen to the laying knee: +29 ants — 2026-11-29, default since v0.80.0

- A/B of `queenFoodRequestHungerThreshold` 0.45 (default) vs 0.65 on
  ab1..ab24 × 9,000 ticks (`docs/queen-courier-threshold-experiment.md`).
- At 0.65 the queen stays at or above full-speed laying fedness 99.8% of the
  time (vs 40%). Eggs +46.5, births +43.8, **final ants +28.85 ± 2.46**
  (153 → 182), higher on all 24 seeds. Mean food stored +42 ± 43 (n.s.).
  Extra deaths are mostly combat (+14.7).
- Arms are identical until about tick 4,200, when a default queen first drops
  below 0.65, so the long-run gain is probably larger.
- v0.80.0 (2026-11-30) makes 0.65 the default, per the pre-registered rule.
  Earlier 9,000-tick ant counts (breeder, heir ablation) were measured at 0.45.

## Queens age and can die of old age — 2026-11-29, v0.79.0 / v0.79.1

- Checked that a queen can die: starvation was already wired, but she only
  starves after her hunger reaches 0. A full queen has ~12,000 ticks of
  reserves, then ~430 ticks of health. A new test starves an isolated,
  unfed queen at default config (dies just after tick 12,400, cause
  `starvation`).
- Default runs never get there: couriers refill her below 45% fedness and
  stores stayed ≥ ~300, so 0 of 48 colonies lost a queen in 30,000 ticks
  (`docs/queen-death-rate-experiment.md`).
- New: queen aging. `queenLifespanTicks` (default 210,000 = 30× the ~7,000
  tick mean worker lifespan; real queens outlive workers 10–30×). In the last
  20% she is senescent, as workers are: health drains on a ramp that ends at
  the lifespan, and feeding no longer heals her. Heirs start at age 0.
  `0` = ageless.
- Queen deaths now record a cause (`queenDeathsByCause`: starvation /
  oldAge / other). She also dies at health 0 from any source, as a worker
  does; before, only starvation could kill her.
- Behaviour before age 168,000 is unchanged: the replay hash with the new
  save fields stripped still matches, and an ab1 9,000-tick bench run
  reproduces the recorded CSV row exactly.
- Expected: a 30,000-tick default run still has no natural queen deaths. Old
  age first bites at ~168,000 ticks, and a queen dies of it by 210,000.
- v0.79.1: lifespan raised from 15× (105,000) to 30× (210,000), the top of
  the real queen:worker range.

## Combat losses are the designed duel, not a flaw — 2026-11-28 (no release)

- Combat is now the biggest killer (~7,150 deaths over 24 seeds × 9,000
  ticks, ~149 per colony), but every duel is fight-to-the-death by design
  (v0.57.0), so combat deaths equal duels fought. Losses are symmetric:
  black and red lose about the same on every seed.
- Profiled duels on ab3/ab5/ab13: about two-thirds of the dead are soldiers.
  Most duels pair two hunters (soldier, SEEK_FIGHT or RAID). 75–85% of the
  dead started at ≥50% health, and the loser usually started less healthy
  than its opponent. Only 10–15% were already wounded, and ~15% were winners
  re-engaged in the tick their last duel ended.
- Tested the one real inconsistency: `CombatSystem` treats every soldier as
  a hunter and skips the engage roll, even below the 50% health gate that
  stops it seeking fights. A cutoff that drops wounded soldiers and seekers
  from hunting scored +0.1 ants per colony (SE 1.7) and combat deaths
  7,148 → 7,116 over the same 24 seeds. No effect, so it was reverted.
- Cutting combat losses would mean changing the design itself (non-lethal
  duels, retreats, fewer soldiers), not fixing a bug.

## Ants steer around antlion pits — 2026-11-28, v0.76.0

- One pit could eat 60–95 ants from one colony. Most victims were food
  carriers walking home on their own trail across tiles with strong danger
  scent: the fixed danger penalty (~1–2) is tiny next to a carrier's steering
  signal (tens).
- New param `dangerSteerScale` (default 5, 0 = old behavior) divides each
  step's weight by `1 + danger × scale`.
- 24 seeds × 9,000 ticks vs 0: +8.9 ants per colony (SE 3.0), predation
  2,537 → 2,186, weakest colony 78 → 115 (ab24 black 78 → back above 100),
  combat deaths unchanged. Details in `docs/pheromone-strategy.md` §5.

## Diggers forage during famines — 2026-11-27, v0.75.0

- Dig-focus workers only foraged when personally starving, so with an empty
  store a colony kept 17–22 ants digging on average (ab7 red: 29 diggers vs 12
  foragers over 3,648 famine ticks).
- New param `diggerFamineStoreRatio` (default 0.25, 0 = off): below that
  multiple of the store target, dig-focus workers forage instead, and the dig
  system does not assign them to fronts. Nurses keep their job.
- 24 seeds × 9,000 ticks, on vs off: +4.0 ants per colony (SE 2.6), totals
  3,303/3,423 → 3,359/3,557, zero-store samples 130 → 14, weakest colony
  40 → 78 (ab7 74/40 → 122/96).
- ab24 black drops 108 → 78. That is chaos plus antlion placement, not the
  rule. Black ends 103/118/115 at ratio 0.20/0.15/0.22 and 114 at 0.28,
  but 78/84 at 0.25/0.30. With the rule off, nudging the nurse trigger
  (35/45) gives 113/130; with it on, 81/92. Every low run loses its foragers
  to antlions, not hunger: black predation deaths 118–141 vs 55–84. Two pits
  do most of it: one at (38,115) beside black's trail eats 95 ants vs 60 off,
  and one at (73,116) next to the nest spawns at tick 4,502 instead of 7,204
  (pit spawn timing hangs on when other pits starve) and eats 56. With fewer
  foragers living to old age, black's age-based mix tilts toward
  nurses and diggers.

## Reverted nurses go back to work once brood is fed — 2026-11-27, v0.74.1

- Seed ab19 ended lower with nurse reversion on (v0.73.0, instant exit field:
  97/145 → 77/92). Cause: a reverted worker kept nursing while *any* brood was
  in range, which in a healthy nest is always, so 15–29 reverted workers per
  colony sat on top of 30+ age nurses, foragers fell (89 → 43 in red) and the
  store drained into repeat famines.
- A reverted worker now keeps nursing only while some larva in range is still
  underfed. On ab19 reverted ant-ticks fall 27,244 / 67,869 → 3,125 / 5,290 and
  the instant-field run ends 84/120.
- 24 seeds × 9,000 ticks on current defaults: new rule vs reversion off
  +1.1/colony (SE 3.2), vs the v0.74.0 rule −0.3 (SE 2.5); colonies under
  10 ants 1 → 0. ab24, which collapses without reversion (5/71), ends 108/132
  (old rule 65/120). With exit scent on, ab7 no longer collapses even without
  reversion; with the instant field the new rule still rescues it (138/103).
- ab7 with exit scent on ended lower under this rule (137/111 → 74/40). That is
  chaos, not the rule: ab7 has repeated famines, and changing only the trigger
  (30–60 ticks) swings it 79/48 … 152/114 under the new rule and 60/21 …
  128/123 under the old one. Averaged over six triggers the new rule is no
  worse (black 118 vs 107, red 82 vs 74). Don't judge reversion on one seed.

## Lagged exit scent is the default — 2026-11-27, v0.74.0

- Open item "adopt the lagged exit scent": `exitScentField` now defaults on.
  Nest-exit routing follows a scent that spreads one tile per tick (a purely
  local signal) instead of an instantly rebuilt walking-distance field.
  `exitScentField: false` restores the instant field.
- The scent carries history (a new tunnel is still spreading, a cut-off pocket
  is still fading), so each colony now saves it as sparse `[index, distance]`
  pairs (`exitScent`, ~130 KB of a 1.9 MB save at tick 6,000). Older saves and
  malformed data re-seed the steady state. No schema bump: the field is
  optional. Replay baseline hash re-captured.
- Re-checked on current code, 24 seeds × 9,000 ticks, scent vs instant:
  population −2.8/colony (SE 3.6), excavation +0.7%, colonies under 10 ants
  0 → 0.

## Older workers revert to nursing — 2026-11-27, v0.73.0

- Open item "nurse deadlock": nursing was purely age-based, so after a famine
  killed all brood there were no young workers, no nurses, and every new egg
  was culled by oophagy. Seed ab7 aged out with a full store (population 19/2).
- An older worker in the nest now switches to nursing when it senses a larva
  within `nurseBroodSensingRadius` that has been underfed for
  `nurseReversionUnderfedTicks` (default 40; 0 disables) while the store has
  food. It keeps nursing while brood is within range and goes back to its age
  job when none is. The flag is saved (`broodReversion`).
- 24 seeds × 9,000 ticks, reversion on vs off: ab7 19/2 → 109/83; population
  +4.5/colony (SE 3.2); colonies under 10 ants 1 → 0. 15 seeds never trigger it
  and are bit-identical. ab19 ends lower (97/145 → 77/92).

## Carriers claim a stable drop tile — 2026-11-27, v0.72.0

- Open item "nest food-storage saturation": several `STORE_FOOD_IN_NEST`
  carriers headed for the same nearest storage tile, found it full and picked
  again (probe-a, 6,000 ticks: 12,482 / 10,512 retargets).
- A carrier now claims one slot on its drop tile (`claimNestFoodDropPoint`) and
  keeps it until it delivers. A tile's free slots count pellets plus other
  carriers' claims. Claims are rebuilt from `carrying.dropPoint` every tick, so
  they are never serialized. Carriers pack the nearest tile with room; spreading
  them one per empty tile drained the store and collapsed 3 of 24 seeds.
- probe-a: retargets → 0, ticks per delivery 13.5 → 7.1 (black) and
  11.5 → 6.6 (red). 24 seeds × 9,000 ticks against v0.71.0: population
  −2.1/colony (SE 4.1, median 140 → 145), store/target unchanged. One seed (ab7)
  hits a pre-existing nurse deadlock after a famine (see open items).
- Save/load fix: `FoodEconomySystem`'s food-drop cooldown (`_lastDropTick`) was
  not saved, so a reloaded game could respawn food early and diverge. It is now
  saved; older saves load with the old default. Replay baseline hash re-captured.

## Foragers rest when the store is full — 2026-11-27, v0.71.0

- Review "Still open" item 3: the store sat ~10× target because only nurses and
  diggers checked it; foragers always went out.
- An unladen forager in the nest interior now stays in (`REST_IN_NEST`, slate
  color) while `foodStored ≥ foodStoreTarget × foragerRestStoreRatio`
  (default 2, 3 since v0.123.0; 0 disables). Each tick a resting forager has a
  `foragerScoutChance` (default 0.001) to go out anyway. Once in `EXIT_NEST` it
  is committed.
- 24 seeds × 9,000 ticks against v0.70.0: late-game store/target median
  6.84 → 3.22, p90 10.3 → 3.9, max 40.7 → 5.6; population 5,948 → 6,873
  (paired +38.5/seed, SE 9.9); excavation 149,540 → 152,385; colonies with no
  workers 2 → 0.
- Latent save/load bug exposed: `DigSystem` banked front progress above the
  cap of 4 that `serialize()` applies, so a reloaded game diverged. Live
  progress is now capped the same way, and a non-dig-focus worker only claims a
  front when it is already adjacent. Replay baseline hash re-captured.

## Queen laying follows the food store — 2026-11-20, v0.70.0

- Review item 10: the laying rate used to follow only the queen's own hunger,
  so she laid at full rate until the store was exactly empty, then stopped.
- Laying is now also scaled by attendant provisioning:
  `foodStored / (foodStoreTarget × queenLayingStoreRatio)`, capped at 1. It is
  full rate at or above target and falls linearly to zero at an empty store.
  New advanced parameter **Queen Full-Laying Store** (`queenLayingStoreRatio`,
  default 1; 0 restores the store-independent rule).
- `probe-a` famine: at 10–30% of target the queen now lays 1–4 eggs per 250
  ticks (was 9–12), so the colony stops adding mouths while it starves.
- 24 seeds × 9,000 ticks against v0.69.0: population 6,125 → 5,948 (−2.9%,
  within seed noise), excavation flat (149,943 → 149,540), colonies with no
  workers 1 → 2, no queen deaths in either arm. Replay baseline hash unchanged.
- This reverses part of the v0.53.0 decision to drop store-based laying
  tapers; see `docs/starvation-collapse-rca-2026-06-02.md`.

## Digger crowding fix — 2026-11-18, v0.69.0

- Only one ant digs a front at a time, but every dig-focus ant used to walk to
  its nearest front and wait there. On `probe-a`, 13–17 ants per colony stood
  idle behind about 2 busy fronts while about 7 fronts went undug.
- `DigSystem` now records on each front whether it is being dug this tick
  (`staffed`) and by whom (`diggerId`), and saves both. Recruits skip fronts
  that are not being dug or that another ant is digging. Spare diggers wander
  in the tunnels.
- 24 seeds × 9,000 ticks against v0.68.0: excavation 91,584 → 149,943 tiles
  (+64%), total population 6,081 → 6,125, colonies wiped out 4 → 1. Idle ants
  queued at a front: 0.0 per tick (was 13–17). Replay baseline hash re-captured.

## Behavior and UI review — 2026-11-11, v0.66.0 → v0.67.0

- Nest meals and hunger-triggered return trips share a 25% threshold.
  Below 40% hunger or health, an ant that finds surface food completes a field
  meal before pickup. Senescence prevents health recovery and nest convalescence.
- Both colonies share the same age-based work allocation. Attendants deliver
  the queen's food, and brood develops on nurse-delivered rations. Ants follow
  cached walking-distance gradients to nest destinations. Food goes to capped
  chamber stacks, diggers work beside the front, and the queen stays in a chamber.
- Predation has a dedicated death counter and danger signal. Combat pursuit
  persists by target, duels emit local alarms, and ants can carry corpses to a
  midden. Food and home trails are colony-specific, and walls block food sight.
- The browser has two colony stats cards, an ant inspector, visible overlay
  controls, a nest-home action, a compact parameter filter and a narrow-screen
  stats drawer.
- Validation: all 42 Node test files and the determinism guard passed. Classic
  and Modern browser checks covered nest focus, both stats cards, selected
  ants, overlay legend, parameter filtering and the 820px drawer. A midgame JSON
  replay matched for 25 ticks after reload with active trails.
- The paired 12-seed comparison finished with all 24 queens alive and a median
  reserve of 3,153 nutrition at tick 5,000. See the
  [review and raw measurements](2026-11-11-behavior-and-ui-review.md#implementation-experiment).

## Themes: 90s Retro + Realistic — 2026-11-08, v0.62.2 → v0.64.1

- Added two live themes, now five in total: **90s Retro** (`nineties`) and
  **Realistic** (`realistic`). Each is a stylesheet in `themes/` (verbatim
  `styles.css` base plus overrides, like Retro and Modern) and a renderer skin
  in `src/render/skins/`. No DOM IDs were added or renamed, and no sim code changed.
- Refactor (v0.62.2): the `skin.name === 'modern'/'classic'` checks in
  `MiniMap`, `SurfaceRenderer` and `NestRenderer` are now skin properties:
  `minimapAntColor`, `minimapViewport`, `fieldsInTerrain`, `usesHeading`.
  `test/theme-regression.test.mjs` locks Classic, Retro and Modern
  surface/scent/jobs/nest/minimap output to golden digests recorded before the
  refactor. They still match.
- 90s Retro (v0.63.0, perf v0.63.1): silver bevelled chrome, navy title bar,
  sunken status wells, segmented bars, and no webfonts. VGA palette, Bayer
  dither, pixel ant atlas (4 directions × 2 walk frames, zoom ≥ 4; classic dot
  below), pixel queen, and dithered mound. Static ground colours come from a
  per-world `tileTableCache()` table.
- Realistic (v0.64.0): a full-viewport canvas with glass panels. Scrims are
  `.playfield` pseudo-elements. Seeded-noise terrain and prebaked ant, queen,
  seed, larva and mound sprites. The new optional `skin.composeTerrain()` hook
  bakes a smooth 4× upscale plus grain once per terrain rebuild, so each frame
  is a single nearest-neighbour blit.
- Fix (v0.64.1): after a theme switch the canvas was measured while the
  previous, retained sheet was still applied, so it relied on `ResizeObserver`
  to correct the size. `main.js` now re-measures after that sheet is removed.
  This affected all themes.
- Render cost per frame (1000×700 offscreen, real default world, hidden browser
  pane, so read these as relative): classic 0.8 ms (2.1 with scent), retro 4.0
  (6.2), modern 8.6 (15.6), 90s 1.0 (3.3), realistic 4.6 (9.3). Terrain
  rebuild: 90s ~3 ms and realistic ~1 ms, against ~1.6 ms for classic.
  `bench/tick-profile.mjs` is sim-only and unaffected.
- Validation: `node --test test/*.mjs` 468/468, `scripts/check-determinism.mjs`
  OK. New tests cover registration, persistence and fallback; the full skin
  interface; RGB range and purity; purple reserved for duels; rendering every
  theme leaving the sim RNG and state untouched; and the theme sheets,
  pre-paint map and `<option>`s staying in sync. Browser checks cover all five
  live switches with correct canvas backing size, both views, low and high
  zoom, scent and jobs overlays, minimaps, queen, larvae, mounds and selection.
  No console errors were seen.
- Limits: the Browser pane was hidden during most checks, so FPS readouts were
  throttled. Render timing used direct offscreen draws, and visuals were
  checked through exported canvas images. 2,000-ant populations and real GPU
  frame times were not measured. The design mockups' extra status strip
  (BLK/SEL/RED bars under the canvas) was not added, because it would need new
  DOM and JS; the existing `.canvas-footer` is styled as the status bar instead.

## GUI update — 2026-11-08, v0.61.0

- Added live Classic / Retro Polished / Modern Sleek themes in the header.
  The preference persists separately from simulation saves. Switching preserves
  simulation state, paused state, active tab, tools, sliders, and selected ant.
- Classic styles.css is byte-for-byte unchanged. Terrain hashes captured before
  refactoring still match in surface, scent/danger, and nest modes.
- Retro adds brass/cream controls, LCD stats, pixel sprites, stepped mounds,
  deterministic terrain dithering, and cached scanlines/vignette. Modern adds
  dark panels, live telemetry, stat cards, distribution bars, vector sprites,
  hex entrances, glow sprites, and a separately cached pheromone heatmap.
- Both minimaps, parameter controls, dialogs, overlays, tool radios, keyboard
  shortcuts, and vertical health fills are retained. Sprite and heading caches
  remain renderer-owned. No simulation source or save-format change is made.
- Reconciled the GUI refactor with concurrent ant-lion commit b0a2fc6 and rival
  behavior commit 5c9230d. Their rendering and behavior are preserved. Existing
  food-replenishment working edits remain outside the GUI commit.
- Validation: full Node test suite and determinism guard passed after integration.
  New tests cover theme defaults/storage/errors/listeners, pre-refactor terrain
  hashes, camera/world identity, original DOM IDs, and render-only state ownership.
  Browser checks cover all three themes, both views, advancing ticks across live
  switches, paused switching, retained PARAMS/JOBS state, theme restoration,
  SCENT/JOBS, help/status dialogs, and successful save/load feedback. No app
  console errors were observed; the default-world FPS readout stayed near 60.
- Limits: the HTML mockup referenced in the design prompt was unavailable, so
  styling follows the written specifications. Full simulation performance with
  2,000 ants per colony and Node 20/22 CI were not benchmarked in this session.
  Google Fonts are optional in the new themes; Classic makes no font requests.
- Next: finish the concurrent food-replenishment work independently, then run
  high-population performance checks on target hardware. GUI implementation is
  complete; README documents themes and required static-deployment files.

## Food replenishment cap — v0.59.0 (2026-11-08)

- Added `maxSurfacePellets`, default **500**, exposed as **Max Surface Food**
  in Params → Food Economy. Both surface-low and hunger-triggered drops obey
  this ceiling and fit the remaining capacity. Carried pellets do not count.
- At or above the cap, replenishment pauses until collection creates room;
  zero disables replenishment. Existing and manually placed food is preserved.
- Validation: `node --test test/*.mjs` passed all 35 test files in a clean
  snapshot containing only this change; the focused food-economy suite passed
  24 tests. `node scripts/check-determinism.mjs` passed.
- Review follow-up: added a seeded `SimulationCore` integration test using real
  tick updates, real cluster spawning, and an actual ant pickup. It verifies
  that drops pause across ticks at capacity and resume after collection.
- Browser: the new control and v0.59.0 were visually checked before the final
  default changed from 1,000 to 500. Rechecking the final default was blocked
  by browser unavailability. Long-run colony balance was not measured.
- Active work: food cap complete; review and merge the PR. Concurrent rival
  behavior edits in the original checkout are excluded from this change.

The sections below record the previous v0.58.1 baseline.

## Session update — 2026-11-08, v0.60.0

- Added seeded, stationary surface ant lions: up to four alive, clear-ground
  placement, one replacement per 900 ticks when capacity is available.
- Nearby ants from either colony are eaten, with a 30-tick feeding cooldown.
  Feeding restores 100 health and resets hunger. After 900 unfed ticks,
  health falls by 0.25 per tick (death after another 400 ticks).
- Surface pits and health bars are visible; lifecycle, spawn timer, and predator
  RNG state survive save/load. Older saves receive an initial population.
- Validation after merging current master: `node --test test/*.mjs` passed
  all 37 test files;
  `node scripts/check-determinism.mjs` passed; `git diff --check` passed.
  Chrome at a loopback dev server showed the pits, health bars, and v0.60.0.
- PR branch includes master through `849a6a8`, including the merged food cap
  and rival-behavior changes. Resolved the replay-baseline conflict using
  the combined deterministic state; all simulation tests pass.
- No external dependencies, world dimensions, pheromone tuning, or fixed
  macro/micro tick ordering changed. No cross-repository contracts touched.

The sections below retain the earlier 2026-08-30 baseline for context.

## Objective

A browser-playable ant colony simulation with dual surface/nest views, purely
local ant AI producing emergent colony behaviour, pheromone-driven foraging, and
two competing queen-led colonies. It ships as static files: no build step, no
package manager, and a deterministic seeded tick contract that tests replay
exactly.

## Current state

- v0.59.0 gives red ants the same physical attributes, caste defaults, work
  allocation, and digging support as black ants. Each colony excavates from its
  own home and tracks its own entrances and soil mounds.
- Healthy, fed red surface foragers and soldiers may pursue locally sensed
  opponents within six tiles. Cargo, queen couriers, nest work, and recovery
  retain priority. Red aggression defaults to a 2× engagement multiplier;
  health and combat damage are unchanged.
- Fighting ants appear purple in normal mode in both views. JOBS mode includes
  a red Fight color for fighting/pursuit and now applies to both colonies.
- Rival digging state is optional in existing schema-v4 saves. Reset/load
  initializes both colonies' digging navigation consistently; new saves retain
  rival fronts, progress, shafts, and auto-dig state.
- Static vanilla JavaScript, no build step or package manager. Seeded randomness,
  local ant decisions, typed world arrays, and macro/micro phase order remain
  required contracts.

## Active work

Nothing half-done. As of 2026-12-06, `master` is at v0.84.2, all pushed. Since
v0.76.0 that adds breeders and queen succession (v0.77–v0.78), queen ageing
and the 0.65 courier threshold (v0.79–v0.80), stronger heirs (v0.81–v0.82),
nest chores (v0.83.0–v0.83.1) and a performance pass (v0.83.2–v0.84.2).

## Next

Full list, with evidence: `docs/open-items-todo.md`.

1. **Closed: `queenEggTicks` stays 20** (2026-12-08). On v0.97.1, 15 gave
   +27.4 ± 3.2 window ants but cut the mean store 22% and raised eggs only 6%
   (`docs/queen-egg-rate-experiment.md`).
2. **Closed: rest-bout variant M, not adopted** (2026-12-08). It cut nest
   clumping a little but left more larvae hungry
   (`docs/nest-chores-experiment.md`).
3. **Untested questions:** pellet food value (E5) now that food does not cap
   population; long-run effect of the 0.65 courier threshold and whether
   higher helps; queen deaths under famine or raids.
4. **Optional speed work:** bounded or resumable BFS for nest destination
   fields (~1%, identical outcomes; 66% of rebuilds come from diggers).
   Cost at the ant cap is measured since v0.123.2 and spread thin.
5. Remaining killers per colony per 9,000 ticks (v0.76.0): combat ~149 (by
   design; leave it) and predation ~46. Judge any predation change on paired
   ab1..ab24 means ± SE; ab7 and ab24 are chaotic.
6. Pheromone-behaviour tuning is exhausted. Food discovery no longer caps
   population (E3), so the environmental-foraging programme is closed as a
   population lever; population is set by queen laying and combat.

## Known problems

- **Performance at high entity counts is only partially mitigated.**
  `docs/KNOWN_ISSUES.md` and `docs/perf-profile-2026-06-02.md` record that the
  full-grid pheromone update dominates the tick (~28%), not the food-pellet
  scans that were suspected (~0.7%). Passability-mask caching, pheromone
  double-buffering, active-cell updates (v0.37.0), and cached surface terrain
  rendering (v0.54.9) are applied; the item is still open.
- **Speed 10 cannot be reached with full colonies.** At 2,000 ants per colony
  a tick takes ~23 ms, so the page manages ~37 of the 120 ticks per second that
  speed 10 asks for. Measured on one desktop with copied-in ants; natural
  colonies hold ~150 and keep up.

## Validation state

Run on 2026-11-28 with Node v24.16.0 at `04a3d7d`:

- `node --test test/*.mjs` → 511 passed, 0 failed.
- `node scripts/check-determinism.mjs` → passed.
- `git diff --check HEAD~3` → passed.
- Browser preview loaded v0.76.0 with no console errors (version string
  check only, not a visual audit).
- Behaviour claims for v0.75.0/v0.76.0 and the combat check come from
  24-seed × 9,000-tick headless paired runs, i.e. simulation evidence, not
  interactive play.

Earlier run on 2026-11-08 with Node v24.16.0:

- `node --test --test-reporter=tap test/*.mjs` → 415 passed, zero failures in
  the shared checkout, including concurrent food-replenishment tests.
- The exact staged feature source was exported with `git checkout-index` to
  `/tmp/simulant-staged-check`; its full suite → 410 passed, zero failures.
- `node scripts/check-determinism.mjs` → passed; no `Math.random()` in `src/`.
- `git diff --check` → passed.
- Browser visual verification used the real SurfaceRenderer and NestRenderer
  with fixed combat fixtures: purple fighting black/red workers in normal
  mode, red fighting black/red workers in JOBS mode, normal colony colors for
  non-fighting workers. This is a renderer fixture check, not a full UI audit.
- Regression tests cover attribute/work parity, red worker/soldier pursuit,
  spatial occupancy, cargo/courier/nest-work/healing priorities, disabled combat,
  engagement odds without damage buffs, rival excavation, and save/load replay.
- Both colonies passed the existing 6,000-tick production-default survival test.

## Unverified

- Node 20 and Node 22 CI matrix legs were not run locally in this session.
- Remote CI status and long benchmark sweeps were not checked.
- Full interactive camera, controls, and live fight visibility were not audited.
  Duels still resolve to one survivor within one tick; purple follows `FIGHT`
  state and returns to the base color when ordinary behavior resumes.
- The non-master local branches were not examined.

## Recent decisions

- Combat stays fight-to-the-death; a wounded-hunter gate was measured at
  +0.1 ants/colony (SE 1.7) and reverted — user decision 2026-11-28, top
  section of this file.
- Danger scales steering multiplicatively (`dangerSteerScale` 5) — v0.76.0,
  `docs/pheromone-strategy.md` §5.

- Pheromone steering is closed as a forward lever — `docs/pheromone-strategy.md`
  ("What FAILED — do NOT retry"), with `docs/completed-items.md` items 12 and 13
  recording two-pheromone recruitment (v0.49.1) and the exploration/dispersion
  field (v0.49.3) as measured net-negative across 12 seeds.
- Breeder caste re-enabled with a nest-resident lifecycle — v0.77.0 (was
  disabled in v0.57.5),
  `docs/completed-items.md` item 33.
- Tick order fixed as `MacroEngine → MicroPatchEngine`, and inside Micro
  `colony.update() → digSystem.update() → world.updatePheromones()` —
  `docs/core-simulation-architecture.md`.
- `foodStored` established as the single canonical nest-food total, guarded by an
  invariant test — v0.40.0 and v0.56.0, `docs/KNOWN_ISSUES.md` item 1.
- CI added alongside project-contract guards — commit `0bda15f`,
  `.github/workflows/ci.yml`.

## Deep context

| Topic | Document |
|---|---|
| Roadmap and open items | `docs/open-items-todo.md` |
| Deterministic tick contract and module boundaries | `docs/core-simulation-architecture.md` |
| Pheromone experiments, including failed approaches | `docs/pheromone-strategy.md` |
| Environmental foraging programme | `docs/environmental-foraging-tests.md` |
| Exploration/dispersion field design (tested, failed) | `docs/exploration-field-design.md` |
| Known issues | `docs/KNOWN_ISSUES.md` |
| Performance profile and budgets | `docs/perf-profile-2026-06-02.md` |
| Starvation collapse root-cause analysis | `docs/starvation-collapse-rca-2026-06-02.md` |
| Systematic code-review status | `docs/code-review-plan-2026-05-30.md` |
| Ant health system review | `docs/ant-health-system-review.md` |
| Codebase onboarding walkthrough | `docs/onboarding-analysis.md` |
| Post-refactor plan (all items complete) | `docs/post-refactor-improvement-plan.md` |
| Change history | `CHANGE_HISTORY.md` |

**Spider A/B (v0.102.0):** 24 seeds (`ab1`..`ab24`), 16,000 ticks, window 8,001–16,000, `bench/spider-ab.mjs`, spiders on vs off, paired differences ± SE. Window ants +0.7 ± 3.0, final ants +3.8 ± 4.2, window food +166 ± 106, min food +60 ± 44, starvation deaths +0.5 ± 0.5 per colony, queen deaths 0 in both arms. Predation deaths rise by +29.7 ± 3.7 per colony (the spider's bites, as intended). 69 spiders spawned, 66 felled by crowds, 3 still out. No measurable harm, so `spiderEnabled` is now on by default.
