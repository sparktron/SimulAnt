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

All 72 runs completed (e20 about 7 minutes each, e15 11, e10 16). Clean tree
at `968005d` (the pre-registration commit; sim identical to `6251a9a`). Every
queen was alive at t=16,000 in every arm, with no queen deaths. Nest crowding
never triggered. Window is ticks 8,001–16,000. Per-seed means of both colonies,
± SE over 24 seeds. "diff" is paired against `e20`.

| metric | e20 (default) | e15 | e10 | e15 − e20 | e10 − e20 |
|---|---|---|---|---|---|
| **mean ants, window** | 167.65 ± 2.15 | 205.82 ± 2.56 | 251.61 ± 3.93 | **+38.17 ± 3.27** | +83.96 ± 3.70 |
| ants at t=9,000 | 181.88 ± 2.62 | 224.06 ± 3.26 | 292.69 ± 5.01 | +42.19 ± 4.10 | +110.81 ± 4.54 |
| final ants (t=16,000) | 162.96 ± 2.80 | 194.02 ± 3.28 | 226.00 ± 4.99 | +31.06 ± 3.62 | +63.04 ± 4.17 |
| **mean food stored, window** | 2239.6 ± 52.2 | 2332.0 ± 69.3 | 2144.6 ± 122.4 | **+92.4 ± 79.4** | −95.0 ± 120.5 |
| min food stored, window | 707.9 ± 87.4 | 364.4 ± 97.5 | 68.8 ± 45.8 | −343.5 ± 105.3 | −639.1 ± 86.0 |
| eggs laid, window | 352.7 ± 1.2 | 428.3 ± 2.3 | 528.1 ± 8.6 | +75.7 ± 2.3 | +175.4 ± 8.5 |
| births, window | 352.7 | 429.5 | 531.5 | +76.8 ± 2.3 | +178.8 ± 8.2 |
| mean larvae, window | 11.48 | 13.88 | 17.07 | +2.41 | +5.59 |
| mean queen health, window | 0.91 | 0.86 | 0.77 | −0.06 | −0.14 |
| mean queen fedness, window | 0.70 | 0.70 | 0.76 | 0.00 | +0.06 |
| deaths, combat (window) | 236.7 | 312.2 | 436.0 | +75.5 ± 5.9 | +199.3 ± 6.9 |
| deaths, predation | 63.6 | 71.9 | 85.0 | +8.3 ± 3.4 | +21.4 ± 4.0 |
| deaths, old age | 77.7 | 84.0 | 90.6 | +6.3 ± 3.4 | +12.9 ± 4.4 |
| deaths, starvation (per colony) | 0.44 ± 0.20 | 0.77 ± 0.49 | 1.13 ± 0.71 | +0.33 ± 0.55 | +0.69 ± 0.75 |

- `e15` beat `e20` on window mean ants on **24 of 24 seeds**. `e10` beat
  `e15` on 22 of 24 (`e10 − e15` = +45.79 ± 5.00).
- Colonies (of 48) whose store hit zero at least once in the window: e20 8,
  e15 20, e10 36. Colonies with any starvation death in the window: 8, 7, 11
  (totals 21, 37, 54 deaths; worst colony 6, 16, 34).
- Lowest final ants of any colony: 106, 118, 121.
- Baseline check: the `e20` arm is the default config, and it reproduces E3's
  `free` arm exactly (167.65 window ants, 162.96 final, 2,240 store) and the
  courier A/B's t065 arm at t=9,000 (181.88).

Verdicts:

- **H1 (population): supported.** +38.17 ± 3.27 window ants (z = 11.7,
  +22.8%), positive on every seed.
- **H2 (food balance): supported.** Mean window store +92.4 ± 79.4 (+4.1%,
  n.s.), far from the −10% bar.
- **Safety: passed for e15.** 0 queen deaths in both arms; window starvation
  0.77 per colony (< 1). For reference, `e10` would fail the same bar
  (1.13 per colony), though its mean store passes H2 (−4.2%).
- **Dose:** `e10 − e15` = +45.79 ± 5.00 > 2 SE, so the ceiling still binds
  at 15 ticks.
- **Mechanism check: passed.** Window eggs `e15` / `e20` = 1.214 (≥ 1.10).
- **Prior: too low.** I expected +15 to +30 and a flattening dose; the gain
  was +38 and nearly linear to `e10`.

## Interpretation (inference)

- *Inference:* the queen's laying interval is the binding limit on
  population at current code. A 33% higher ceiling gave 21% more eggs and 23%
  more ants; doubling it gave 50% more eggs and 50% more ants. No other brake
  (nest space, provisioning, queen health) stopped it within this range.
- *Inference:* every extra birth is partly spent on combat. Of e15's +77
  births in the window, about +75 extra ants died in combat, yet the standing
  population is still +38 higher: the bigger colony just turns over faster.
- *Inference:* the cost shows up as thinner food buffers, not a lower mean.
  The mean store is unchanged, but the store runs dry at some point in 20 of
  48 e15 colonies (8 of 48 at default), and starvation deaths creep up.
  `e10` empties the store in 36 of 48 colonies, which is why it fails the
  starvation bar.
- *Inference:* faster laying wears the queen down (health 0.91 → 0.86 at
  e15, 0.77 at e10) through the per-egg health cost. No queen died, but at
  e10 she runs much closer to the 0.5 courier trigger.

## Next

- Per the decision rule, H1, H2 and safety hold for `e15`, and `e10` fails
  safety. **Recommendation: change the default `queenEggTicks` to 15.** This
  is a balance change, so it waits for the user's decision.
- If adopted, the 9,000-tick baselines shift again (+42 ants at t=9,000), so
  absolute numbers in earlier docs become stale; relative results should hold.
- Open: e15's more frequent store stockouts. Worth a look over 30,000 ticks
  before or after adoption. Intervals between 10 and 15 (e.g. 12) were not
  tested.
- Combat is now the other side of the balance: with faster laying, combat
  deaths rise almost one-for-one with extra births.

## Verify

- [x] Hypotheses, config, code SHA, seeds and environment written before results (`968005d`).
- [x] Raw CSV committed: `bench/results/queen-egg-rate-2026-11-30.csv`.
- [x] Baseline (`e20`, the default config) compared, and it reproduces E3 `free`.
- [x] Experiment history updated (`docs/open-items-todo.md`, `docs/STATUS.md`).
- [x] Every interpretation line marked as inference.

## Re-run on v0.97.1 (2026-12-08)

Why: v0.83.0–v0.97.1 changed nest chores, brood, queen movement, couriers,
predation and combat since the run above. The user asked for a re-run before
deciding on `queenEggTicks` 15.

Pre-registration (written before any result):

- Same arms, seeds (`ab1`..`ab24`), 16,000 ticks, window, harness, aggregator,
  hypotheses H1 and H2, safety bar, dose check, mechanism check and decision
  rule as above.
- Sim code is v0.97.1 (`3ba7bc0`; later commits touch docs only). Runs use an
  exported copy of the pre-registration commit. Node v24, 20 cores, 16
  processes in parallel.
- One change in reading: colonies are larger now, so the nest-space brake
  (capacity 300 + dug tiles / 40) may engage, mainly in `e15` and `e10`. It is
  recorded (`fracNestCrowdedWin`). If it engages, H1 still stands as measured,
  but the dose result reflects the brake as well as the laying interval.
- Disclosed smoke test: one 400-tick `e15` run on seed `smoke1`, only to check
  that the harness still runs.
- Prior: H1 still supported, with a smaller gain than +38 (I expect +20 to +40).
- Raw results: `bench/results/queen-egg-rate-2026-12-08.csv`.

### Observed (v0.97.1)

All 72 runs completed from `ee8296c`. No queen deaths in any arm. Per-seed means
of both colonies, ± SE over 24 seeds, window ticks 8,001–16,000.

| metric | e20 (default) | e15 | e10 | e15 − e20 |
|---|---|---|---|---|
| **mean ants, window** | 227.00 ± 1.97 | 254.40 ± 2.36 | 275.70 ± 2.55 | **+27.41 ± 3.16** |
| ants at t=9,000 | 249.33 | 295.02 | 319.15 | +45.69 ± 4.83 |
| final ants (t=16,000) | 215.46 | 222.19 | 267.67 | +6.73 ± 7.10 |
| **mean food stored, window** | 1817 ± 57 | 1411 ± 65 | 1283 ± 56 | **−407 ± 96** |
| eggs laid, window | 321.7 | 340.3 | 415.1 | +18.6 ± 8.3 |
| mean queen health, window | 0.92 | 0.88 | 0.83 | −0.05 |
| deaths, combat (window) | 195.3 | 245.4 | 265.8 | +50.1 ± 6.2 |
| deaths, starvation (per colony) | 0.25 | 0.83 | 0.33 | +0.58 ± 0.59 |
| colonies (of 48) with an empty store at least once | 38 | 47 | 48 | |
| starvation deaths, worst colony | 3 | 30 | 5 | |
| lowest final ants of any colony | 142 | 154 | 180 | |
| colonies where the nest-space brake engaged | 0 | 0 | 33 | |

Verdicts:

- **H1 (population): supported.** +27.41 ± 3.16 window ants (+12%), better on
  23 of 24 seeds.
- **H2 (food balance): refuted.** Mean window store −22.4%, beyond the −10% bar
  and more than 2 SE. (It was +4.1% at v0.82.0.)
- **Safety: passed.** No queen deaths; starvation 0.83 per colony (< 1), though
  one colony lost 30 ants.
- **Dose:** `e10 − e15` = +21.30 ± 3.23.
- **Mechanism check: failed.** Window eggs `e15` / `e20` = 1.058 (needs 1.10).
- **Prior:** the gain fell inside the expected +20 to +40. I did not expect H2
  to fail.

Interpretation (inference):

- *Inference:* in the second half, the laying interval is no longer the main
  limit at 15. The queen's laying slows as the store falls below target
  (`#queenProvisioningFactor`), and the thinner store at `e15` probably cancels
  most of the faster interval. The factor itself was not recorded.
- *Inference:* much of the gain comes early (+46 ants at t=9,000) and has
  mostly gone by t=16,000 (+7, n.s.).
- *Observed:* even the default now empties its store at some point in 38 of 48
  colonies (8 of 48 at v0.82.0). See the investigation below.

Next: per the decision rule (H1 holds, H2 fails) this is a trade-off for the
user. **Recommendation: keep 20.** The earlier recommendation to adopt 15 no
longer applies.

## Why the default store now empties (2026-12-08)

Exploratory, not pre-registered. Default `queenEggTicks` 20, seeds `ab1`–`ab12`
(24 colonies), 16,000 ticks, window 8,001–16,000. No standard errors. Raw rows:
`bench/results/store-emptying-2026-12-08.csv` (the v0.82.0 and v0.97.1 rows are
from the two egg-rate CSVs). Variant names in the CSV are in brackets.

| code | colonies that emptied (of 24) | mean store | mean ants | eggs | combat deaths |
|---|---|---|---|---|---|
| v0.82.0 | 5 | 2206 | 167.5 | 353 | |
| v0.84.2 [`v0842`] | 5 | 2357 | 196.1 | 348 | |
| v0.89.0 [`v0890`] | 4 | 2259 | 199.8 | 350 | |
| v0.92.0 [`v0920`] | 8 | 2234 | 200.8 | 347 | |
| v0.94.0 [`v0940`] | 5 | 2087 | 199.5 | 346 | 232 |
| v0.95.0, group attacks added [`v0950`] | 13 | 1840 | 210.9 | 325 | 217 |
| v0.96.0, contact-driven raids added [`v0960`] | 20 | 1715 | 219.3 | 314 | 195 |
| v0.97.1 | 17 | 1812 | 228.1 | 322 | 193 |
| v0.97.1, old raid timing [`v0971old`] | 17 | 1951 | 211.8 | 328 | 212 |
| v0.97.1, no group attacks [`join1`] | 11 | 2214 | 228.3 | 333 | 215 |
| v0.97.1, both reverted [`both`] | 6 | 2202 | 202.5 | 344 | 232 |

Overrides: old raid timing is `combatRaidBaseFactor` 1 and
`combatRaidContactBoost` 1; no group attacks is `combatJoinMax` 1.

- **Observed:** the change starts at v0.95.0. Reverting both combat changes on
  v0.97.1 returns the store to about the v0.94.0 level.
- *Inference:* fewer combat deaths leave a larger colony drawing on the store,
  and the lower store then slows laying (`#queenProvisioningFactor`; eggs about
  7% down).
- **Not explained:** without group attacks the colony is as large as at v0.97.1
  (228 ants) but keeps a much fuller store (2214 vs 1812). So group attacks also
  affect the store by some route other than headcount. Not investigated.
- Starvation stays low at v0.97.1 (0.25 deaths per colony on these seeds), and
  the colony is larger than before. This looks like a balance trade-off, not a
  bug. **Recommendation: change nothing.**
