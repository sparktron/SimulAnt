# Mechanics review implementation — v0.122.0

This is the first implementation increment of the December 23 review. It includes the prior bug corrections, further interaction and configuration work and opt-in experiments. It does not complete the multi-week biological realism roadmap. No changes to tick phase order, map dimensions, dependencies or pheromone tuning.

## Implemented

| Review item | Implementation | Remaining work |
| --- | --- | --- |
| 1. Interaction ownership | Combat reconciles external casualties and promotes surviving leads before serialization; legacy duel loading recovers valid extras. Pit and haul membership are reconciled and live links restored on load. | More event-phase death and interruption permutations, particularly partner loss and legacy malformed saves. |
| 2. Terrain and food | Wall, water and fill skip occupied tiles. The editor reports skipped tiles. Erase clears scent and refreshes shared pellet references. Fill activates physical access checks to nest food from the queen's connected component; a sealed stack retains its food and becomes spendable on reopening. Since v0.123.1 each ant counts and eats the food it can reach from its own position. | Explicit destructive flooding/collapse action, full ledger extraction, surface accessibility-aware supply monitoring, spoil/food loss accounting and digging-front validation. |
| 3. Hauling | Overflow corpses scatter their full piece count. Existing valid older items are retained. Body progress is capped to one tile per tick plus fractional progress; movement pays incremental costs and checks hazards immediately. The leader aims at the surface mouth rather than going down the shaft with the item. | Calibrate work costs and steering across seeds; group movement around obstacles, exhaustive cases and explicit lost nutrition. |
| 4. Config | Runtime/editor share one defaults function. Core computes sanitized settings once before scheduling and passes them to later systems and drop actions; direct micro-engine callers still sanitize. Contradictory minimum/maximum values normalized; a deliberately small team can still disallow heavier prey. | UI explanations for corrected combinations and complete preset/import parity tests. |
| 5. Experiments | Checkpoint/restore controls keep a separate memory-only snapshot and pause; rolling JSONL/CSV exports label both colonies; rival aggregate counters persist. | Decision-reason timeline with measured cues, ordered intervention log, scope and separate job/caste targets, full checkpoint branch UI and historical events. |
| 6. Food supply | Three selectable pellet modes: assisted (default), finite (no automatic pellet drops), seasonal (independent deterministic habitat event stream). Season productivity is a simple sinusoid; the existing cooldown and supply cap bound event yield. | Habitat-specific renewable patches and source attribution counters, fixed exogenous schedule across differing parameter sets, calibration. Prey and manual food remain independent of the pellet-supply setting. |
| 7. Brood | Opt-in larval-only model: stages 1 and 4 develop without meals; stages 2 and 3 consume twice the previous rate, preserving the total developmental budget from a fresh egg. Nurse feeding searches and claims ignore nonfeeding stages. Pupation returns unused nutrition; nearby severely underfed larvae can cause one egg to recycle per tick. | A 24-seed A/B (2027-01-02) kept it off by default ([results](feeding-rules-ab.md)). Validate full emergence budgets, mode switching mid-development and brood trips. The egg recycling cue is a provisional local geometric proxy, not a calibrated signal. |
| 8. Social feeding | Opt-in exclusive contact exchange: one transfer per ant per tick, and no transfers during fighting, trapping, hauling, feeding holds or cooldown. Both neighbor-scan paths apply the same rule. | A 24-seed A/B (2027-01-02) kept it off by default ([results](feeding-rules-ab.md)). Separate liquid crop and solid nutrition, sustained partner identity, interrupted-pair lifecycle, feedback from unloading to departure, mesh of local recruitment. |
| 9. Species-specific realism | Not implemented in this increment. | Worker-operated upward shafts, founding reserves and first worker cohort, species-specific succession, informed transport and combat disengagement. |

## How to experiment

Under Parameters → Food Economy, select Pellet supply mode (0 assisted, 1 finite, 2 seasonal), Larval-only feeding (0 legacy, 1 stage-specific), or Exclusive food contacts (0 legacy, 1 exclusive). They are opt-in because changing all three together would confound colony survival and workload measurements. Use the same seed, checkpoint before an intervention, export the log in each branch, then restore the checkpoint. There is one checkpoint slot, retained only for the active browser page. Logs are rolling and their sample buffers are not restored, as with the existing save behavior. Pheromone telemetry is the existing combined-world measurement, not per-colony pheromone attribution.

## Test interpretation

The prior seeded thermal sorting integration test, with predators and hauling active, shifted from passing to an afternoon difference of about 0.4 tiles (pupae 5.7, eggs 6.1), below its 0.5-tile test threshold. The test now isolates thermal sorting by disabling prey and spider spawning, with the original assertion unchanged (pupae 5.53, eggs 6.09). The other full-run temperature test still uses normal prey/predator settings. This is a change in scenario conditions, not evidence that thermal sorting improved under normal ecology. The short-run golden replay comparisons exclude the new rival telemetry counter object only. Original replay hash values remain the acceptance target.

## Next implementation order

1. Complete the remaining resource accounting and destructive editor policy (per-ant reachable food done in v0.123.1); GPT-6 high.
2. Add decision observation, intervention trace, checkpoint branches and scoped work/caste editor; GPT-6 high.
3. Run paired and held-out habitat and developmental-mode trials, report supply events and survival; GPT-6 high.
4. Implement finite social crop and persistent feeding-pair ownership with conservation tests; GPT-6 high.
5. Implement species-specific founding, succession and worker-operated shafts; GPT-6 high.
6. Trial informed hauling steering and retreat from combat separately; GPT-6 high.

Do not promote experimental modes to defaults on the basis of a single seed. Use the paired-seed and held-out protocol in the original review.

Validation: Node v24.16.0, `node --test test/*.mjs`, all 63 test files passed. The original 360-tick replay hashes passed when excluding only the added rival counter object. New targeted cases cover occupied terrain, pantry isolation/reopening, external duel casualty replay, prey overflow and capped progress, deterministic habitat supply, stage-specific feeding, exclusive contact sharing, and both-colony telemetry. Whitespace checks passed. Added 2026-12-30: checkpoint, restore and the occupied-tile brush were checked in the browser, and a 24-seed comparison found no detectable harm (see [STATUS](STATUS.md)). Log download, the three experimental modes and maximum-cap runtime performance were not measured at that time; the two feeding modes were [measured on 2027-01-02](feeding-rules-ab.md).
