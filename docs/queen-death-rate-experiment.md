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

_(filled after the run)_

## Interpretation (inference)

_(filled after the run)_

## Next

_(filled after the run)_
