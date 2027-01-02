# Open Items / TODO Plan

Status checked against landed `master` at **v0.97.1** on 2026-12-08. Measured
numbers below keep the release they were measured at; v0.85.0–v0.97.1 changed
brood, queen, predation and combat behavior after most of them.

## Open questions and pending decisions

Things measured but not decided, and questions raised by experiments but not
yet tested. Move an entry out when it is decided or answered.

### Decisions waiting on the user

None.

### Open questions (not yet tested)

- Why do most young colonies still empty their store around ticks 1,000–3,000?
  Midday heat is the trigger; a higher rest threshold barely helps
  ([empty-store trace](empty-store-trace.md)).
- By what route do group attacks lower the food store? The store emptying is
  traced to v0.95.0 and v0.96.0 combat changes, but headcount does not explain
  all of it (`docs/queen-egg-rate-experiment.md`).
- Why do larvae-only feeding and exclusive food contacts both raise combat deaths
  by 8–11% ([feeding-rules A/B](feeding-rules-ab.md))?
- Is there a better laying interval between 10 and 15 (e.g. 12)?
- Does food value per pellet (E5) still matter, now that food does not limit
  population? Probably changes stores, not ant counts.
- Long-run (30,000-tick) effect of the 0.65 courier threshold, and whether a
  threshold above 0.65 adds anything.
- Worker heir restore: 1.0 hunger (the breeder setting) or other health
  levels were not tested.
- Do queens die under stress (famine, raids)? The natural census found none
  in normal runs.

### Decided: not adopted

- **Larvae-only feeding and exclusive food contacts as defaults (decided
  2027-01-02): keep both off.** On v0.123.2 (ab1..ab24 × 16,000 ticks) each raised
  combat deaths 8–11% and lowered the mean store 10–12%; together −15%
  ([feeding-rules A/B](feeding-rules-ab.md)).
- **`queenEggTicks` 15 as default (decided 2026-12-08): keep 20.** On v0.97.1
  (ab1..ab24 × 16,000 ticks) 15 gave +27.4 ± 3.2 window ants but only
  +6.7 ± 7.1 final ants, cut the mean store 22% (fails the food test) and
  raised eggs only 6% (`docs/queen-egg-rate-experiment.md`).
- **Rest-bout variant M (decided 2026-12-08).** On v0.97.1 (48 seeds) it cut
  clumping 0.051 → 0.045 but raised the hungry-larva share 0.200 → 0.207,
  failing the no-harm test (`docs/nest-chores-experiment.md`).

## Completed

1. ✅ Implemented `diffIntervalTicks` cadence gating for diffusion while keeping evaporation active each tick.
2. ✅ Added simulation module smoke-import test coverage.
3. ✅ Sanitized loaded runtime config before applying it to active state.
4. ✅ Routed legacy caste sliders through colony-status allocation state updates.
5. ✅ Added deterministic replay hash regression test.
6. ✅ Added save schema versioning, legacy-save handling, forward-version
   diagnostics, and round-trip tests (v0.30.0).
7. ✅ Completed the `Ant` decomposition into vitals, navigation, steering,
   roles, and decision modules (v0.31.1–v0.31.5).
8. ✅ Established `foodStored` as the canonical spendable nest-food total
   (v0.40.0).
9. ✅ Hardened the dev server against raw and encoded path traversal
   (v0.30.1).
10. ✅ Added deterministic long-run survival coverage and corrected the
    surface-count respawn safety net (v0.50.0 onward).
11. ✅ Added biological growth controls and nest-space carrying capacity,
    including serialized crowding state (v0.52.0–v0.54.4).
12. ✅ Hardened the config-integrity scan to detect optional-chained inline
    fallbacks such as `config?.foo ?? fallback` (v0.54.6).
13. ✅ Made saves resilient to local-storage failures, preserved ant
    id-derived behavior across reloads, and added exact Float32 field
    round-trips (v0.54.7–v0.54.11).
14. ✅ Made restore validation atomic: malformed world, nest, and ant data is
    rejected before it can replace the live simulation (v0.54.12).
15. ✅ Removed the duplicate soldier-allocation parameter control and obsolete
    `casteTargets` save state; the caste triangle is canonical (v0.54.13).
16. ✅ Removed stale test fixture keys for retired configuration parameters.
17. ✅ Consolidated styling in `styles.css`; `index.html` no longer carries an
    inline duplicate stylesheet (v0.54.14).
18. ✅ Added fixed-seed performance baselines and opt-in budget checks for
    whole ticks and pheromone updates.
19. ✅ Added named, sequential save migrations through schema v3 (v0.55.0–v0.56.0).
20. ✅ Balanced the canonical food ledger with signed non-pellet adjustments,
    preserving physical nest-marker placement and determinism (v0.56.0).
21. ✅ Split `Ant.update` into explicit sense → choose → apply phases without
    changing RNG ordering, protected by a captured fixed-seed replay baseline
    (v0.56.1).
22. ✅ Added a 16,000-tick multi-seed environmental-foraging sweep and selected
    30–60-tile food drops: its 12-seed validation averaged 261.3 final ants,
    bottomed at 217, and retained every queen and the ≥150-ant target
    (v0.56.2–v0.56.3).
23. ✅ Validated the 300-ant nest-capacity baseline over 20 seeds × 18,000 ticks:
    tighter caps significantly reduce final population, while 450/600 raise the
    peak without a detectable final-population gain.
24. ✅ Extended environmental-foraging reports with deposited nutrition, store
    consumption, net flow, and death-cause summaries per seed (v0.56.4).
25. ✅ Completed the GUI control review: save/load now reconciles visible
    controls, Food Economy parameters render, preset load/delete actions work,
    toggle buttons report state, and health/allocation visualizations are
    labeled and keyboard-accessible (v0.56.9).
26. ✅ Stopped dig fronts from creating phantom dirt cargo while traversing
    already-carved tunnels; dirt hauling now requires real soil excavation
    (v0.56.10).
27. ✅ Restored the health-meter color contract: black shows the existing
    colony's average ant health, yellow shows only the selected ant, and red
    remains explicitly unavailable until a second colony is implemented
    (v0.56.11).
28. ✅ Added a competing red colony with its own opposite-side nest, shared-food
    competition, deterministic 25% collision engagement, fight-to-the-death
    resolution, stronger soldier damage, red rendering/HUD state, and
    save-schema v4 persistence (v0.57.0).
29. ✅ Preserved worker food and dirt cargo when a queen-courier assignment
    arrives mid-delivery, preventing cargo replacement and nutrition loss
    (v0.57.1).
30. ✅ Centralized queen-food reservations, counted in-flight nurse carriers
    against the delivery limit, and capped reserved nutrition to the queen's
    remaining recovery deficit (v0.57.2).
31. ✅ Replaced ambiguous ant movement booleans with explicit action results,
    suppressed fallback after completed local work, and moved hazard resolution
    after the final movement including fallback (v0.57.3).
32. ✅ Made food respawning global across both colonies, selected the greatest
    normalized reserve shortfall with seeded tie-breaking, and centered relief
    drops on the selected colony's home (v0.57.4).
33. ✅ Disabled breeder hatching, normalized breeder allocation into active
    worker/soldier targets, and migrated legacy saved breeders to workers until
    the caste has a viable lifecycle (v0.57.5).
34. ✅ Persisted each carrier's adaptive recruitment budget so mid-return
    save/load cycles continue food-trail deposition without divergence (v0.57.6).
35. ✅ Captured starvation before emergency nest feeding so the meal applies
    its configured starvation recovery bonus (v0.57.7).
36. ✅ Excluded already-selected workers from queen courier searches so critical
    health events fill both courier slots with distinct ants (v0.57.8).
37. ✅ Added explicit regression coverage for intentional no-move actions,
    queen-food reservation limits, carrier save/load continuation, and long-run
    survival of both black and red colonies (test/docs-only).
38. ✅ Anchored chamber-created dig fronts to distinct carved chamber-edge
    tiles so generated branches remain connected to the nest (v0.57.9).
39. ✅ Validated fallback terrain so dig fronts can take their open reverse
    path instead of stalling against a blocked tile (v0.57.10).
40. ✅ Preserved exact excavation volume through chamber and widening carves,
    matched dirt cargo to that volume, avoided duplicate legacy
    single-entrance mound credit, and removed phantom dirt markers (v0.57.11).
41. ✅ Enforced a one-tick minimum oophagy delay in the parameter editor and
    tick sanitizer so healthy stage-1 brood cannot be culled at the zero-value
    boundary, and separated queen reproduction from brood development so brood
    continues feeding, gestating, hatching, and starving after queen death
    (v0.57.12).
42. ✅ Made the first hatchling immediately replace a dead queen without the
    normal worker-succession delay, food cost, eligibility scan, or ant-cap
    restriction (v0.57.13).
43. ✅ Retained mature brood as non-feeding hatchlings while the ant cap is
    full, and preserved elapsed queen-succession delay across save/load cycles
    (v0.57.14).
44. ✅ Added visible, screen-reader-announced save/load feedback for successful
    operations, empty save slots, storage failures, and invalid saves (v0.58.0).
45. ✅ Increased core UI type sizes and desktop hit areas, with 44px minimum
    targets for coarse-pointer controls (v0.58.1).
46. ✅ Fixed ants stalling at and under nest entrances (v0.62.1): underground
    exits follow a per-colony tunnel walking-distance field
    (`src/sim/behavior/NestExitField.js`) instead of greedy straight-line
    steps; fed foragers keep searching instead of parking on the mouth row;
    reset no longer leaves an ownerless starter nest at map centre; dig branch
    fronts spawn only on the colony's own side of the map.
47. ✅ Ended the hurt-forager mouth ping-pong (v0.62.3): a low-health, fed
    forager inside the nest now enters `HEAL_IN_NEST` instead of being sent
    out. It drifts one tile every 4 ticks over resting ground ≥5 walking steps
    from any mouth, stepping toward the least crowded chamber floor, and
    resumes foraging at 75% health (hysteresis above the 50% low-health line).
    Over 8 seeds × 7,500 ticks, hurt-worker mouth crossings fell from ~580 to
    3–13 per 1,000 hurt-ticks with no rise in in-nest clump tiles, and both
    colonies ended larger.
48. ✅ Fed, nest-resident breeder caste and preferred queen succession
    (v0.77.0–v0.78.0); default allocation stays 0% (see "Future features").
49. ✅ Queens age and die of old age, lifespan 30× a worker (v0.79.0–v0.79.1);
    couriers feed the queen below 0.65 fedness (v0.80.0, +28.9 ± 2.5 ants).
50. ✅ Worker and brood heirs arrive at 0.9 health / 0.8 hunger (v0.81.0–v0.82.0,
    +18 to +21 ants); `clearWorld` and succession fixes (v0.82.1).
51. ✅ Nest chores (v0.83.0–v0.83.1): idle nurses spread brood and idle
    diggers spread food, ending single-tile brood and food piles; idle
    nurses and diggers stay inside the nest.
52. ✅ Performance pass (v0.83.2–v0.84.2): LRU destination-field cache,
    incremental exit scent, cheaper steering and pheromone steps, pellet index,
    numeric tile buckets, nurse rest bouts (v0.84.0, −5.6%), in-place
    evaporation and harvest decay. Every pure-speed release kept the replay
    hash; details per release in `docs/STATUS.md`.

53. ✅ Behavior review Tier 1, items 1–6 (v0.85.0–v0.89.0): surface midden for
    the dead, mound grows where dirt is dropped, escapable ant-lion pits, pale
    callows and busy diggers, queen walks her chamber.
54. ✅ Behavior review Tier 2, items 7–13 (v0.90.0–v0.97.1): local queen begging,
    nearest-worker heir, nurses rescue stray brood, battle alarm and defenders,
    group attacks, contact-driven raids, visible trophallaxis. Bench numbers
    are in `docs/STATUS.md`.

## Active work

- **Adopt the lagged exit scent — done in v0.74.0.** `exitScentField` defaults
  on, each colony saves its scent array (`exitScent`), and the replay hash was
  re-captured. Re-check on current code: population −2.8/colony (SE 3.6), no
  worse.
- **Famine bounce for hurt foragers — fixed in v0.66.0.** The surface
  low-health rule only sends a hurt forager home when the store has food or the
  ant is still fed above 50% (`canHealAtHome` in `src/sim/ant.js`). Re-checked
  on v0.72.0: seed q peaks at 20 such mouth crossings per 500 ticks (was
  ~4,000). `test/nest-exit.test.mjs` now also checks that the ant stays out.

- **Nest food-storage saturation — fixed (v0.71.0 rest rule, v0.72.0 drop
  claims).** Foragers rest in the nest when the store is ≥2× target, so
  late-game stores sit ~3× target instead of ~7×. Since v0.72.0 each
  `STORE_FOOD_IN_NEST` carrier claims one slot on its drop tile and keeps it for
  the trip. (The old note said carriers re-rolled a random tile every tick; by
  v0.71.0 the target was cached and the search was deterministic. The real
  problem was that several carriers raced for the same nearest tile: ~12,000
  retargets per 6,000 ticks on probe-a.)

- **Nurse deadlock after a brood wipe-out — fixed in v0.73.0.** Older workers
  in the nest revert to nursing when they sense a larva underfed for
  `nurseReversionUnderfedTicks` and the store has food (seed ab7: 19/2 → 109/83
  ants at tick 9,000).

- **Diggers ignoring famines — fixed in v0.75.0.** Dig-focus workers forage
  while the store is below `diggerFamineStoreRatio` × target (+4.0 ants per
  colony over 24 seeds; zero-store samples 130 → 14).

- **Antlion pits eating whole trails — fixed in v0.76.0.** Food carriers on a
  strong trail ignored the danger scent around a pit, so one pit could eat
  60–95 ants. `dangerSteerScale` (default 5) now divides each step's weight
  by `1 + danger × scale`: +8.9 ants per colony over 24 seeds (SE 3.0),
  predation deaths 2,537 → 2,186, weakest colony 78 → 115.

- **Combat losses — checked, no flaw (no release).** Combat is now the biggest
  killer (~149 deaths per colony per 9,000 ticks), but every duel is
  fight-to-the-death by design and losses are symmetric. Stopping wounded
  soldiers from auto-engaging scored +0.1 ants per colony (SE 1.7) and was
  reverted. These numbers predate the v0.93.0–v0.96.0 combat changes, which
  lowered combat deaths (see `docs/STATUS.md`).

- **Speed work after v0.84.2 — optional.** Next candidate: rebuild a nest
  destination field only as far as the walk needs (bounded or resumable
  BFS). About 4,300 full rebuilds per 5,000 ticks miss the cache, 66% from
  diggers whose dig front moves one tile at a time. Expected ~1% with
  identical outcomes. Diffusion and `moveByPheromone` are already optimised.
- **High-population performance — measured in v0.123.2.** Cost grows in
  proportion to the ants (~6 µs per ant per tick) and no single line is above
  4%, so more speed would need a structural change. See
  [performance profile](perf-profile-2026-06-02.md).

Nothing is half-done at v0.97.1. Open work is the two pending decisions and
untested questions at the top, and the unapproved ideas below.

## Future features

- [x] Implement a fed, nest-resident breeder lifecycle with an explicit role in
  queen succession before re-enabling breeder allocation and hatching (v0.77.0).
  Breeders hatch from the caste triangle (default stays 0%), stay in the nest
  (`BREEDER_REST`; walk home via the shaft if outside), eat from the store at a
  low idle drain with no work health drain, live 9,000–12,000 ticks, and never
  forage, dig, nurse or fight. When the queen dies, a healthy breeder inside the
  nest succeeds after `queenSuccessionBreederDelayTicks` (30) for
  `queenSuccessionBreederFoodCost` (20) and arrives at 90% health; workers
  remain the fallback heir on the original 150-tick / 60-food terms.
  Telemetry: `colony.breederSuccessions`. Old saves keep their breeders.
  Quick A/B (ab1–ab4, 9,000 ticks, both colonies): 0% breeders 155.1 mean final
  ants per colony vs 5% breeders 155.0 (8–10 breeders kept per colony). No queen
  died in any run, so upkeep is affordable but the succession benefit was never
  exercised. Judge a non-zero default on runs that include queen deaths.
  Forced-death A/B (ab1..ab24, queens killed at t=4,000,
  `docs/breeder-succession-experiment.md`): with brood cleared, 5% breeders
  gave +13.5 ± 3.3 final ants (recovery 30 vs 150 ticks). With brood kept,
  hatchlings usually succeed first and the gain is +5.1 ± 3.2 (n.s.). Default
  stays 0%. Lever ablation (`docs/breeder-heir-ablation-experiment.md`):
  restored queen health/hunger (0.9/0.8 vs 0.7/0.6) explains +10.3 ± 2.2 of a
  +10.5 ± 2.2 breeder-equivalent gain; delay +3.3 ± 1.7 (n.s.), food +1.5 ±
  1.9 (n.s.). Decision (v0.78.0): worker restore stays 0.7/0.6; breeder heirs
  arrive fully fed and lay on the succession tick. Rerun: brood-less gain +30.2
  ± 3.9 final ants (was +13.5), brood-kept +8.0 ± 3.2. Default stays 0%.
  Natural queen-death census (`docs/queen-death-rate-experiment.md`, ab1..ab24 ×
  30,000 ticks): 0 deaths in 48 colonies (95% upper bound ≈ 0.06 per colony per
  30k ticks), so the 0% default is confirmed. Side finding: couriers feed the
  queen only below 0.45 fedness, under the 0.65 laying knee, so the queen lays at
  about 69–87% speed all run. A/B `queenFoodRequestHungerThreshold` 0.45 → 0.65
  (`docs/queen-courier-threshold-experiment.md`, ab1..ab24 × 9,000 ticks):
  +28.9 ± 2.5 final ants (24/24 seeds), mean food +42 ± 43 (n.s.), eggs +46.
  Done: 0.65 is the default since v0.80.0. Re-baselined 2026-11-30 at v0.80.0
  (sections in both experiment docs): breeder gain (nobrood) +22.46 ± 3.28 (was
  +30.23); heir `restore` +19.94 ± 2.15 (was +10.27, prediction refuted);
  `all` worker-heir levers +22.83 ± 1.77, matching breeders. Worker-heir A/B
  (`docs/worker-heir-restore-experiment.md`, v0.81.0 params): 0.9 / 0.8 vs
  0.7 / 0.6 gives +20.63 ± 1.81 final ants (no brood, 24/24 seeds) and
  +18.02 ± 2.74 (brood heirs). Done: 0.9 / 0.8 is the default since v0.82.0.

## Behavior review Tier 3 (not started)

From `docs/2026-12-06-behavior-review.md`. Each needs a design note before
code.

- [x] **14. Day/night activity rhythm.** Built in v0.104.0 together with P3
  (`docs/day-night-temperature-design.md`). On by default since v0.105.0 after
  a balance sweep: a 1,000-tick day with a 13 °C minimum gives +31 ± 4 ants on
  16,000-tick runs (More actions → Day/night turns it off).
- [ ] **15. Large prey that needs group transport.** Design note:
  `docs/large-prey-design.md`. v1 and v2 built in v0.98.0, off by default;
  the v3 A/B passed (2026-12-09); on by default since v0.99.0. Caterpillar
  added in v0.100.0. Spider (a large predator, felled by a crowd and hauled
  home) added in v0.101.0, on by default since v0.102.0 after a 24-seed A/B
  showed no harm. Open: several spiders at once, famine, and a spider
  difficulty setting.
- [ ] **16. Nuptial flights for breeders.** Changes what the breeder caste means,
  so it needs the user's call.
- [ ] **17. Forager-to-nest handoff at the entrance.** Changes foraging
  throughput, so bench it. Related to P5 below.

## Reference reading (optional)

- [ ] Read the sim-relevant SimAnt manual pages still unread and add them to
  `docs/original-simant-notes.md`: pp. 105–106, 108–110, 114–118, 123–125,
  129–131 and 135–140 (friends and enemies).

## Real-ant candidates from the SimAnt manual

From section 9b of `docs/original-simant-notes.md`, checked against v0.97.1 by
text search and spot reads. Listed in priority order (player-visible or
behavioral value against cost and balance risk). None is approved or measured
yet. Each needs a test, and anything that moves population needs an A/B.

- [x] **P1: Larval feedback on the queen's egg rate.** Done in v0.117.0, on by
  default since v0.118.0 (docs/larval-feedback-design.md). Nurses that just fed
  a late larva stimulate the queen on contact; laying runs from 0.6× to 1.2×.
  A/B on 24 seeds: +4.4 ± 3.0 window ants, store +4 ± 4%; winter stores empty
  as often as before (26/48 colonies). A version that only sped laying up gave +30 ants but emptied more
  stores, and did no better than a plain faster queen.
- [x] **P2: Minim workers in the first generation.** v1, looks only, in v0.119.0:
  the 36 starting workers are drawn at 0.75 size and the next 40 hatchlings grow
  to full size (`docs/minim-workers-design.md`). Nothing in the simulation reads
  the size. Optional v2: let size affect upkeep, carrying, health and fighting,
  behind a switch, with an A/B that covers the early game.
- [x] **P3: Foraging temperature band.** v1 in v0.104.0: a daily sinusoidal
  surface temperature, and unladen foragers stay in outside 15–35 °C (see item
  14 for the A/B and sweep). Seasons added in v0.106.0,
  on by default since v0.116.0 at ±6 °C over an 8-day year with brood kept off
  the seasonal nest offset (A/B: −2.2 ± 2.7 window ants, no extra starvation). Rain, which stops foraging
  and washes surface scent, was added in v0.120.0 (`docs/rain-design.md`) and
  is on by default since v0.121.0 (A/B: +1.5 ± 3.7 window ants, store +9 ± 3%).
  Not built: flooding the lower nest.
- [ ] **P4: Move brood between chambers by temperature.** v1 in v0.107.0, on
  by default since v0.112.0 (More actions → Brood temp; docs/nest-temperature-design.md): nest
  temperature damps and lags the surface swing with depth, brood develops by
  Q10 toward a 27 °C optimum, and nurses carry larvae to rows at least 2 °C
  closer to it. A/B on 24 seeds: development alone is neutral; moving costs
  −11 ± 3 ants (−5 ± 2 at a 4 °C margin), because the hauling takes nurse time.
  v0.108.0: only steering larvae a nurse moves anyway is neutral (−3 ± 4
  ants) but gains nothing. A payoff needs a bigger gain, not cheaper moves.
  v0.109.0: per-stage optima (eggs 25, larvae 27, pupae 30 °C) sort brood by
  depth; A/B within noise of one shared optimum. v0.111.0: own trips on by
  default at a 4 °C margin: −3 ± 2 ants, pupae above eggs on warm afternoons
  in 48/48 colonies. v0.112.0: brood temperature on by default.
  Humidity (drier pupae)
  is out of scope.
- [ ] **P5: Trophallaxis as the only food distribution channel.** Now:
  trophallaxis is a small survival release and adults mainly eat from the nest
  store. Replacing that rewires the tuned food economy and risks starvation, for
  little visible gain since feeding pairs already show in the nest. Do last, if
  at all.

## Pheromone roadmap (next forward lever)

12. **Two-pheromone recruitment** (`docs/pheromone-strategy.md` future-direction #3) — ❌ TESTED, NET-NEGATIVE
    - Scaffold shipped v0.49.0 (`config.dualPheromone`, default off); A/B'd v0.49.1.
    - Loses to single mode at every tuning (12-seed: single +0.5%/+9 vs best dual
      −3.8%…−6.1%/−26…−51). Rich-only gating (`recruitRichOnly`) didn't help.
    - Root cause: recruitment amplifies EXPLOITATION; this sim's bottleneck is
      EXPLORATION of relocating food. Moved to the FAILED table. Toggle kept (off) as
      a scaffold for a future exploration-PRESERVING recruitment idea only.
    - A real #3 would push searchers toward NET-NEW territory, not onto known food.

13. **Exploration / dispersion field** (`docs/exploration-field-design.md`) — ❌ TESTED, FAILED (v0.49.3)
    - Built increments 1–4. Role B (searcher dispersion) net-negative at every dose
      (12-seed: single +9 pickups vs best exploration −19; circling spikes to ~9–14%).
      Role C (dead-source repulsion) almost never fires (ants pick in abundance).
    - CONCLUSION: the single path is at the environment's DISCOVERY CEILING. Both attract
      (recruitment) and repel (dispersion) searcher interventions lose to doing nothing →
      searcher steering is not the binding constraint. In the FAILED table.
    - To raise discovery, change the ENVIRONMENT (food respawn rate, foodVisionRadius,
      ant count), not the pheromones. Pheromone-behavior tuning is exhausted.

14. **Environmental foraging tests** (`docs/environmental-foraging-tests.md`) — ✅ INITIAL FIX LANDED
    - Target: every fixed seed retains at least 150 ants at tick 16,000; retain the
      300-ant nest-capacity ceiling.
    - `bench/environmental-foraging-sweep.mjs` characterizes supply, vision, and
      drop-distance changes without retracing failed pheromone work.
    - Initial results: supply-800 186.3 final; vision-24 164.3; baseline 199.3;
      close 30–60 drops 236.0 and 3/3 target hits. The close band ships in v0.56.3.
    - Follow-up 12-seed validation: close drops average 261.3 final ants, with a
      217 minimum, queens alive 12/12, and target hits 12/12.
    - E3 searcher count (2026-11-30, `docs/forager-count-e3-experiment.md`): income
      scales with headcount (elasticity 0.95 ± 0.02), so food discovery no longer
      caps population. Population (~165) is set by the queen's laying ceiling and
      combat deaths. Discovery levers are closed as population levers.
    - Laying interval A/B (2026-11-30, `docs/queen-egg-rate-experiment.md`):
      `queenEggTicks` 15 vs 20 gives +38.17 ± 3.27 window ants (24/24 seeds)
      with the store intact; 10 gives +84 but fails the starvation bar.
      Re-run at v0.97.1 fails the food test; see "Open questions and pending
      decisions" above.
