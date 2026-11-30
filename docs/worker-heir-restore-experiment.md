# Experiment: does a stronger worker heir pay? (2026-11-30)

Why: when a queen dies and no breeder is available, a worker (or a hatchling
from her brood) becomes the new queen. She arrives at 0.7 health and 0.6
hunger. The v0.80.0 heir ablation re-baseline
(`docs/breeder-heir-ablation-experiment.md`) found that adding 0.2 to both
gave **+19.94 ± 2.15** final ants after a brood-less queen loss. That arm was a
harness hack that only touched worker heirs. v0.81.0 makes the restore levels
real config (`queenSuccessionHeirHealthFraction`,
`queenSuccessionHeirHungerFraction`). They apply to worker **and** brood heirs.
This experiment tests the real setting before any default change.

## Setup

- Arms, applied to both colonies:
  - `h70`: heir health 0.7, hunger 0.6 (current default)
  - `h90`: heir health 0.9, hunger 0.8
- Conditions: both queens are killed at t=4,000.
  - `nobrood`: larvae cleared too, so a worker succeeds after 150 ticks.
  - `brood`: larvae kept, so usually a hatchling succeeds at once.
- 0% breeders (the default). Everything else is the v0.81.0 default config.
- 9,000 ticks. Seeds `ab1`..`ab24`. 2 conditions × 2 arms × 24 = 96 runs.
- Harness: `bench/worker-heir-restore-ab.mjs`; aggregate:
  `bench/worker-heir-restore-aggregate.mjs`. Both are added in this
  pre-registration commit. Sim code `e473510` (v0.81.0).
- Node v24.16.0, Linux, 20 cores, up to 18 processes in parallel. Each run is
  single-threaded and deterministic from its seed.
- Raw results: `bench/results/worker-heir-restore-ab-2026-11-30.csv`.

**Smoke run (disclosed):** before writing this I ran one cell, `nobrood` `h90`
`ab1`, to check the harness. Both heirs were workers and arrived at 0.9 / 0.8;
final ants were 188 and 196. I did not run `h70` on any seed.

Statistics: per seed, average the two colonies; paired h90 − h70; mean ± SE
(sd/√24).

## Pre-registered hypotheses

- **H1 (`nobrood`):** h90 − h70 final ants is positive and > 2 SE. Expected
  size around +20, as in the ablation. **Refuted if** the gain is ≤ 2 SE.
- **H2 (`brood`):** h90 − h70 final ants is positive and > 2 SE, because brood
  heirs also get the stronger restore. **Refuted if** ≤ 2 SE.
- Safety (descriptive): no extra queen deaths in either arm; end-of-run food
  store is reported.

Decision rule, fixed now:

- If H1 holds and the `brood` difference is not below −2 SE: propose making
  0.9 / 0.8 the default (a new minor version). The user decides; I will ask
  before changing the default.
- If H1 is refuted: keep 0.7 / 0.6 and record that the ablation gain did not
  carry over to the real setting.
- Natural queen deaths are about 0 (`docs/queen-death-rate-experiment.md`),
  so this changes play only after a queen loss.
