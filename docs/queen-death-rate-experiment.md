# Experiment: natural queen-death rate at default config (2026-11-29)

Why: v0.78.0 breeders add about +30 final ants after a brood-less queen death.
They also cost about 8 ants of early growth while the queen lives. Whether a
non-zero default breeder share pays depends on how often queens die naturally,
and whether brood is present when they do. If brood is present, a hatchling
usually succeeds before a breeder can (`docs/breeder-succession-experiment.md`).
The only prior observation is zero deaths across 4 seeds × 9,000 ticks × 2
colonies.

Mechanism (code at `b66ab5e`, `Colony.#updateQueenSurvival`): starvation is the
only queen-death path. Hunger drains by `queenHungerDrain × dt` each tick. At
hunger 0, health drains by `queenHealthDrainRate × dt`, and the queen dies at
health 0. Egg laying costs health but cannot kill her on its own (the death
check runs only while hunger is 0).

## Setup

- Default config `sanitizeTickConfig(getDefaultConfig())` with no overrides.
  Default caste allocation is workers 90 / soldiers 10 / breeders 0 on both
  colonies, so there are no breeders.
- 30,000 ticks per seed. Both colonies (black, red) are observed.
- Seeds: `ab1`..`ab24`, so 24 runs and 48 colony histories.
- Code `b66ab5e` (master, v0.78.0, clean tree).
- Node v24.16.0, Linux, 20 cores, up to 18 processes in parallel. Each sim is
  single-threaded and deterministic from its seed.
- Harness: `bench/queen-death-census.mjs`. For every natural queen death it
  records:
  - the tick
  - larvae count and `queen.brood`
  - ants and food stored at death
  - recovery ticks and heir type (brood or worker)
- Per colony it also records:
  - total queen deaths
  - final ants
  - whether the colony went extinct (0 ants)
  - minimum queen hunger fraction over the run
  - ticks the queen spent at hunger 0
  - ants, food and queen state every 1,000 ticks
- Raw results: `bench/results/queen-death-census-2026-11-29.csv` (one row per
  colony) and `bench/results/queen-death-census-events-2026-11-29.csv` (one row
  per death), both committed.

Statistics: per seed, average queen deaths over the two colonies. Report
mean ± SE (sd/√24) of deaths per colony per 30,000 ticks.

## Pre-registered hypothesis

**H1 (rare deaths):** natural queen deaths are rare: mean deaths per colony
per 30,000 ticks plus 2 SE is < 0.5. **Refuted if** mean + 2 SE ≥ 0.5.

**H2 (brood present):** when queens do die, most deaths (> 50%) happen with
larvae present (`larvae.length > 0`). **Refuted if** ≤ 50%. H2 is judged only
if there are at least 5 deaths. Otherwise it is reported as untestable.

Decision rule, fixed now: if H1 holds, the default breeder share stays 0%. If
H1 is refuted and H2 is refuted (deaths are frequent and mostly brood-less),
re-test a 5% default against 0% on natural (unforced) 30,000-tick runs.

Prior: H1 holds. Stores were about 2,000 at t=4,000 in earlier runs, so a
starving queen needs a colony collapse.

## Observed

All 24 runs completed, giving 48 colony histories × 30,000 ticks (1.44 M
colony-ticks). Each run took 6–13 minutes.

| metric | per-seed mean ± SE (n=24) |
|---|---|
| queen deaths / colony / 30,000 ticks | **0.000 ± 0.000** |
| final ants (t=30,000) | 122.90 ± 3.63 |
| minimum queen hunger fraction over the run | 0.449 ± 0.000 (all 48 colonies) |
| ticks the queen spent at hunger 0 | 0 |
| minimum food stored (1,000-tick snapshots) | 310.6 ± 35.1 |

- 0 of 48 colonies had a queen death. No colony went extinct, and every queen
  was alive at t=30,000.
- No queen ever reached hunger 0, the precondition for starvation.
- Across the 1,008 snapshots from t ≥ 10,000, the queen's hunger fraction
  ranged from 0.45 to 0.567 (median 0.498). **100% were below 0.65.**
- The lowest ant count in 45 of 48 colonies was the t=1,000 snapshot, the
  founding phase.

From the code at `b66ab5e`:

- `#updateQueenFoodRequest` assigns a courier when the queen's hunger falls
  below `queenFoodRequestHungerThreshold` (default 0.45) or her health below
  0.5.
- `queenHungerDrain` is 0.25.
- Laying speed has a factor `min(1, fedFraction / 0.65)`
  ([src/sim/colony.js:565](../src/sim/colony.js)).

Verdicts:

- **H1 (rare deaths): supported.** The mean is 0.000, and the SE criterion
  is degenerate (SE = 0). By the rule of three, 0 deaths in 48 independent
  colony-runs puts the 95% upper bound on the chance that a colony loses its
  queen within 30,000 ticks at about 3/48 ≈ 0.06.
- **H2 (brood present): untestable.** There were 0 deaths, below the
  pre-registered minimum of 5.

## Interpretation (inference)

- *Inference:* at default config, a queen can't starve unless the store runs
  empty for long. Couriers top her up whenever her hunger drops below 0.45,
  and stores never fell below about 300 in any snapshot. Natural queen death
  needs a scenario outside the default: famine, store raids or very long runs.
  This census did not test any of those.
- *Inference, and the larger finding:* the courier threshold (0.45) sits below
  the laying knee (0.65). After founding, the queen spends essentially the
  whole run at 0.45–0.57 fedness, so the fedness factor holds her laying at
  about 69–87% of full speed. This is the same mechanism that made the
  fully-fed v0.78.0 breeder heir worth about +30 ants: she starts above the
  knee and stays there until her hunger drains back down.
- *Inference:* the population falls from about 150 at t=9,000 (earlier
  experiments) to about 123 at t=30,000. This census didn't study the cause,
  and the underfed-queen effect is one candidate.

## Next

- Per the decision rule, the **default breeder share stays 0%**. Breeders
  remain an opt-in insurance caste. Their +30 payoff only applies after a
  queen death, which did not happen in 1.44 M default colony-ticks.
- Proposed next experiment (not run): raise `queenFoodRequestHungerThreshold`
  from 0.45 to about 0.65–0.7 so couriers keep the queen at the laying knee,
  and A/B it on ab1..ab24 for final ants and food balance. Read
  `docs/starvation-collapse-rca-2026-06-02.md` first for the history of
  queen-laying and provisioning tuning.
- Open: queen deaths under stress (famine or raids). Only relevant if those
  scenarios become part of normal play.
