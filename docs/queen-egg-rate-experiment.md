# Experiment: queen laying interval `queenEggTicks` 20 vs 15 vs 10 (2026-11-30)

Why: E3 (`docs/forager-count-e3-experiment.md`) found that food income now
scales with headcount, so food discovery does not limit population. The
uncapped colony settled around 165 ants, with window births at 88% of the
queen's maximum (one egg per `queenEggTicks` = 20 ticks) and combat as the main
cause of death. The inference was that population is set by the queen's laying
ceiling against deaths. This A/B tests the births side directly: does a faster
laying interval give a bigger colony, and at what cost?

This is a balance change, not a bug fix. Whatever the result, any change to the
default goes to the user for a decision.

Mechanism (code at `6251a9a`, v0.82.0, `src/sim/colony.js` `#updateQueenReproduction`):

- Each tick the queen adds
  `healthFraction × min(1, fedFraction / 0.65) × nestCrowdingBrake × provisioning`
  to `eggProgress`, and lays an egg when it reaches `queenEggTicks`.
- Each egg costs `queenEggFoodCost` (0.02) from the store and
  `queenEggHealthCost` (0.05) queen health.
- `nestCrowdingBrake` kicks in when ants exceed nest capacity
  (`nestSpaceBaseCapacity` 300 + dug tiles / 40). Hatching also respects
  `antCap` (2,000, never reached).
- So a shorter interval raises the ceiling, but faster laying also drains the
  queen's health a little faster and puts more larvae on the nurses and store.

No prior A/B of `queenEggTicks` exists in the repo.

## Setup

- Arms (only `queenEggTicks` changes):
  - `e20`: `sanitizeTickConfig({...getDefaultConfig(), queenEggTicks: 20})`,
    identical to the default config (baseline).
  - `e15`: the same with `queenEggTicks: 15` (+33% ceiling).
  - `e10`: the same with `queenEggTicks: 10` (+100% ceiling, dose check).
- Everything else at v0.82.0 defaults: caste 90 / 10 / 0, both colonies
  observed, natural run, no forced events.
- 16,000 ticks per run. **Measurement window: ticks 8,001–16,000** (second
  half, as in E3). Ant counts at t=9,000 are also recorded, so the result
  can be set against the 9,000-tick baselines.
- Seeds `ab1`..`ab24`: 3 arms × 24 seeds = 72 runs, 144 colony histories.
- Code: sim at `6251a9a` (master, v0.82.0). No sim code changes. Harness
  `bench/queen-egg-rate-ab.mjs` and aggregator
  `bench/queen-egg-rate-aggregate.mjs` are added in the pre-registration
  commit. Runs use a clean tree at that commit.
- Node v24.16.0, Linux, 20 cores, up to 18 processes in parallel. Each sim is
  single-threaded and deterministic from its seed.
- Per colony the harness records:
  - ants at t=9,000 and t=16,000; mean ants in the window
  - mean, minimum and final food stored (window)
  - mean larvae, mean nest crowding and share of crowded ticks (window)
  - mean queen health and fedness (window)
  - eggs laid, births and deaths by cause (whole run and window)
  - queen deaths
  - ants, food and larvae every 1,000 ticks
- Raw results: `bench/results/queen-egg-rate-2026-11-30.csv` (one row per
  colony), committed.

**Smoke test (disclosed):** before writing this, I ran each arm on one
non-experiment seed (`smoke1`) for 400 ticks, only to check that the harness
runs and the override applies. Ants at t=400 were 45 / 47 / 52 (e20 / e15 /
e10). That says nothing about the window, but it does show that laying speed
matters in the founding phase. The pre-registered test is the 24 `ab` seeds,
which the smoke test did not touch.

Statistics: per seed, average the two colonies. Report the paired difference
against `e20` as mean ± SE (sd/√24).

## Pre-registered hypotheses

**H1 (population, primary):** `e15 − e20` mean ants in the window is positive
and more than 2 SE. **Refuted if** the mean difference is ≤ 2 SE.

**H2 (food balance):** faster laying does not drain the store. **Refuted if**
the paired `e15 − e20` difference in mean food stored in the window is below
−10% of the `e20` mean **and** more than 2 SE below zero.

**Safety (pass/fail):** `e15` has no more queen deaths than `e20` across the
48 colonies, and window starvation deaths stay under 1 per colony.

**Dose (descriptive):** report `e10 − e15` window mean ants. If it is not
> 2 SE, the laying ceiling stops binding somewhere between 15 and 10 ticks.

**Mechanism check (not a hypothesis):** window eggs in `e15` are at least 10%
above `e20`. If not, another brake (queen health, crowding, provisioning)
binds before the interval does, and H1 cannot be read as a laying-ceiling
effect.

Decision rule, fixed now:

- H1, H2 and safety all hold: recommend the fastest arm that passes all three
  as a new default, and ask the user before changing it (balance decision).
- H1 refuted: keep 20. The laying ceiling is not the binding limit after all,
  and the remaining population lever is deaths (mainly combat).
- H1 holds but H2 or safety fails: report the trade-off and leave the default
  to the user.

Prior (stated before the run): H1 supported, roughly +15 to +30 window ants
for `e15`, since E3 put births at 88% of the ceiling and the courier A/B showed
extra eggs turn into adults. I expect a smaller extra gain for `e10`, because
combat deaths rise with colony size and queen health drain grows with laying.
Nest capacity (300+) should not bind at these sizes.

## Observed

(To be filled after the run.)

## Interpretation (inference)

(To be filled after the run.)

## Next

(To be filled after the run.)

## Verify

- [ ] Hypotheses, config, code SHA, seeds and environment written before results.
- [ ] Raw CSV committed at the path above.
- [ ] Baseline (`e20`, the default config) compared.
- [ ] Experiment history updated (`docs/open-items-todo.md`, `docs/STATUS.md`).
- [ ] Every interpretation line marked as inference.
