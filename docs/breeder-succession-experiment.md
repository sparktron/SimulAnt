# Experiment: breeder succession under forced queen death (2026-11-29)

Why: v0.77.0 made breeders the preferred queen heir (30-tick wait, 20 food,
queen reborn at 90% health, against a worker heir's 150 ticks, 60 food and 70%).
A 4-seed check with no forced deaths showed 5% breeders costs no population
(155.0 against 155.1 ants per colony). But no queen died in those runs, so the
benefit was never tested. This run kills every queen to force succession.

## Arms

- **`b0`** (baseline, shipped default): caste allocation workers 90 / soldiers
  10 / breeders 0.
- **`b5`**: workers 85 / soldiers 10 / breeders 5.

Both colonies get the arm's allocation at tick 0. Everything else is the
default config (`sanitizeTickConfig(getDefaultConfig())`).

## Conditions

At tick 4,000, both colonies' queens are killed: `alive=false`, `health=0`,
`queenDeaths += 1` and `_queenDeathCounter = _updateCounter`, which is what the
natural starvation death sets. The run continues to tick 9,000.

- **`brood`**: brood is kept, as after a real queen death. A maturing larva
  from her brood can still take over at once through the existing hatchling
  rule, which may win the race against both adult heirs.
- **`nobrood`**: `larvae` and `queen.brood` are also cleared at the moment of
  the kill. This forces an adult heir, so breeder against worker succession is
  isolated.

## Pre-registered hypothesis

**H1 (primary, `nobrood`):** 5% breeders improves recovery from queen death.
The paired per-seed difference (b5 − b0) in final ants at tick 9,000, averaged
over both colonies, is > 0 by more than 2 SE across ab1..ab24.
**Refuted if** the mean paired difference is ≤ 2 SE above zero (no detectable
benefit) or negative.

**H2 (secondary, `nobrood`):** mean ticks from death to a living queen is
shorter in b5 by more than 2 SE of the paired difference. Mechanically
expected: about 30 against about 150.

**H3 (secondary, `brood`):** the same final-ants claim as H1 with brood kept.
Expected to be weaker, because hatchlings often succeed first in both arms.

Prior expectation, stated before running: H2 holds (it is near-mechanical),
but H1 is likely refuted. A 120-tick-shorter interregnum is small against
5,000 remaining ticks, and the breeders' upkeep partly offsets it.

## Setup

- Code `9e0f1a4` (master, v0.77.0, clean tree).
- Seeds: `ab1`..`ab24` (SimulationCore seed strings). 24 seeds × 2 arms × 2
  conditions = 96 runs, 9,000 ticks each.
- Node v24.16.0, Linux, 20 cores. One process per (condition, arm, seed). Each
  sim is single-threaded and deterministic from its seed, so parallelism does
  not change results.
- Harness: `bench/breeder-succession-ab.mjs`.
- Raw results: `bench/results/breeder-succession-ab-2026-11-29.csv` (committed).

Per colony, the harness records: ants and breeders at the kill tick, recovery
ticks (kill to queen alive; blank if never), heir type (`brood`, `breeder` or
`worker`), the minimum ant count after the kill, final ants and queen alive at
9,000.

Statistics: per seed, average the black and red values, then take the paired
difference b5 − b0. Report the mean ± SE (sd/√24) of that difference.

## Observed

_(filled after the run)_

## Interpretation (inference)

_(filled after the run)_

## Next

_(filled after the run)_
