# Experiment: queen courier hunger threshold 0.45 vs 0.65 (2026-11-29)

Why: the natural queen-death census (`docs/queen-death-rate-experiment.md`)
found the queen spends essentially the whole run at 0.45–0.57 fedness.
Couriers are only called below `queenFoodRequestHungerThreshold` = 0.45, while
laying runs at full speed only from 0.65 fedness up
(`min(1, fedFraction / 0.65)`, `src/sim/colony.js`). So she lays at roughly
69–87% speed. This A/B raises the threshold to the laying knee.

Mechanism at 0.65 (code at `5824220`):

- `#updateQueenFoodRequest` assigns a courier while hunger < 0.65 × max (or
  health < 0.5) and clears once health ≥ 0.8 and hunger ≥ 0.65.
- Nurses also deliver to the queen below the same hunger threshold
  (`src/sim/ant/roles.js`).
- Reserved rations top her up to threshold + 0.2: 0.85 instead of 0.65.

No prior A/B of this parameter exists in the repo. It was introduced in
`61beec5` ("trigger on low hunger before health is damaged").

## Setup

- Arms:
  - `t045`: `sanitizeTickConfig({...getDefaultConfig(), queenFoodRequestHungerThreshold: 0.45})`,
    identical to the default config.
  - `t065`: the same with `queenFoodRequestHungerThreshold: 0.65`.
- Everything else at default (v0.79.1): caste 90 / 10 / 0, both colonies
  observed, natural run, no forced events.
- 9,000 ticks per run. Seeds `ab1`..`ab24`: 2 arms × 24 seeds = 48 runs, 96
  colony histories.
- Code `5824220` (master, v0.79.1, clean tree). No sim code changes.
- Node v24.16.0, Linux, 20 cores, up to 18 processes in parallel. Each sim is
  single-threaded and deterministic from its seed.
- Harness: `bench/queen-courier-threshold-ab.mjs`. Per colony it records:
  - final ants and final food stored
  - mean and minimum food stored over t > 1,000
  - total nutrition fed to the queen (counted by wrapping `feedQueen` on the
    instance; arguments and return value pass through unchanged)
  - mean queen fedness and fraction of ticks at ≥ 0.65 (t > 1,000)
  - eggs laid, births, deaths by cause, queen deaths
  - ants, food and larvae every 1,000 ticks
- Raw results: `bench/results/queen-courier-threshold-2026-11-29.csv`
  (committed).

Statistics: per seed, average the two colonies. Report the paired
difference (t065 − t045) as mean ± SE (sd/√24).

## Pre-registered hypothesis

**H1 (population, primary):** t065 − t045 final ants at t=9,000 is positive
and > 2 SE. **Refuted if** the mean difference is ≤ 2 SE.

**H2 (food balance):** raising the threshold does not drain the store: the
paired difference in mean food stored over t > 1,000 is not below −10% of the
t045 mean while also more than 2 SE below zero. **Refuted if** it is below
−10% of baseline **and** < −2 SE.

**Mechanism check (not a hypothesis):** in t065, mean queen fedness over
t > 1,000 is ≥ 0.65, and eggs laid rise. If fedness does not rise, H1 is
uninterpretable.

Decision rule, fixed now:

- If H1 holds and H2 holds, change the default to 0.65 in a follow-up release.
- If H1 is refuted, keep 0.45. The underfed queen is then not what limits
  population.
- If H1 holds but H2 is refuted, report the trade-off and leave the default to
  the user.

Prior (stated before the run): eggs laid rise clearly, but final ants rise
only weakly or not at all. The nest-space cap and brood-crowding brake
(v0.54.0) and store-linked provisioning (v0.70.0) are likely the binding
limits, and v0.70.0's laying change showed no population effect.
