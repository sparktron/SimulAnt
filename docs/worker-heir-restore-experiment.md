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

## Observed

All 96 runs completed. Every queen was alive at t=9,000, and no queen died
beyond the scripted kill. Each heir arrived at exactly the configured
fractions. Per-seed means of the two colonies, ± SE over 24 paired seeds.

| condition | heir | h70 final ants | h90 final ants | h90 − h70 | seeds h90 ahead | births after kill (diff) | min ants after kill (diff) | food at end (diff) |
|---|---|---|---|---|---|---|---|---|
| `nobrood` | worker (48/48), at 150 ticks | 149.13 ± 2.49 | 169.75 ± 3.64 | **+20.63 ± 1.81** (11.4 SE) | 24/24 (+2.5 to +38.5) | +25.06 ± 0.33 | +3.73 ± 0.84 | −144 ± 132 |
| `brood` | hatchling (48/48), at ~13 ticks | 158.08 ± 3.25 | 176.10 ± 2.94 | **+18.02 ± 2.74** (6.6 SE) | 21/24 (−4.0 to +39.0) | +26.71 ± 0.63 | +6.52 ± 1.43 | +11 ± 153 |

- Ants at the kill are identical between arms (154.29), as they should be: the
  arms differ only after a succession.
- `h70` `nobrood` reproduces the v0.80.0 heir-ablation `base` row exactly
  (149.13), so the new config path matches the old hard-coded one.

Verdicts:

- **H1 (`nobrood`): supported.** +20.63 ± 1.81, close to the ablation's
  +19.94 ± 2.15.
- **H2 (`brood`): supported.** +18.02 ± 2.74.
- Safety: no extra queen deaths; end food not significantly different in
  either condition.

Decision rule: H1 holds and `brood` is positive, so the rule says **propose**
making 0.9 / 0.8 the default. The default is unchanged until the user decides.

## Interpretation (inference)

- *Inference:* a fitter heir lays faster for the rest of the run (+25–27
  births in 5,000 ticks) and the colony keeps about +20 ants. The gain comes
  from laying, not from faster recovery: recovery times are identical.
- *Inference:* the brood result is new. The heir ablation only covered worker
  heirs; hatchling heirs, the usual case when brood exists, gain about the same.
- *Inference:* with 0.9 / 0.8, a worker heir gives about what a breeder heir
  gave in the v0.80.0 succession re-baseline (+22.46 ± 3.28), with no breeder
  upkeep.
- *Inference:* the change is free in normal play, since natural queen deaths
  are about 0; it only matters after a queen loss.

## Next

- **Decision (2026-11-30): adopted.** The user chose 0.9 / 0.8 as the default
  in v0.82.0. Breeder heirs are unchanged (0.9 health, fully fed, laying at once).
- If adopted, the replay hash is unaffected unless a queen dies in the replay
  run; the full test suite will check.
- Not tested: 1.0 hunger (the breeder setting) or other health levels; not
  needed to answer the yes/no question.
