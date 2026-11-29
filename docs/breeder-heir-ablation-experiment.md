# Experiment: which heir difference drives the breeder-succession gain (2026-11-29)

Why: in `docs/breeder-succession-experiment.md` (condition `nobrood`), 5%
breeders gave +13.54 ± 3.33 final ants at tick 9,000. A breeder heir differs
from a worker heir in three bundled ways:

| | worker heir (default) | breeder heir |
|---|---|---|
| interregnum delay | 150 ticks (`queenSuccessionDelayTicks`) | 30 |
| food cost | 60 (`queenSuccessionFoodCost`) | 20 |
| restored queen health / hunger | 0.7 / 0.6 of max | 0.9 / 0.8 |

This experiment gives the worker heir the breeder values one lever at a time.
There are no breeders in any arm, so breeder upkeep and the early-growth cost
are out of the picture.

## Arms (all 0% breeders: caste 90 / 10 / 0, `nobrood` forced death at t=4,000)

- **`base`**: the worker heir as shipped (150 / 60 / 0.7, 0.6).
- **`delay`**: `queenSuccessionDelayTicks = 30`.
- **`food`**: `queenSuccessionFoodCost = 20`.
- **`restore`**: queen restored to 0.9 / 0.8. Done in the harness: on the tick
  the worker heir restores the queen, it adds `0.2 × healthMax` and
  `0.2 × hungerMax` (clamped to the max). This gives the same end state as
  changing `#restoreQueenFromHeir`, plus anything that happened in the rest of
  that tick, with no sim code changed.
- **`all`**: all three levers together (a breeder-equivalent worker heir).

The forced death works as in the previous experiment: at tick 4,000 both queens
are set to `alive=false`, `health=0`, `queenDeaths += 1`,
`_queenDeathCounter = _updateCounter`, and `larvae = []`, `queen.brood = 0`.
The run continues to tick 9,000. Config otherwise
`sanitizeTickConfig({...getDefaultConfig(), <arm overrides>})`.

## Pre-registered hypothesis

Primary metric: paired per-seed difference (arm − base) in final ants at t=9,000,
averaged over both colonies, mean ± SE over ab1..ab24.

- **H-restore:** `restore` − `base` > 2 SE **and** accounts for more than half
  of `all` − `base`. **Refuted if** it is ≤ 2 SE, or is half of the `all` gain or
  less.
- **H-delay:** `delay` − `base` is ≤ 2 SE (the 120-tick shorter wait does not
  matter on its own). **Refuted if** it is > 2 SE.
- **H-food:** `food` − `base` is ≤ 2 SE. **Refuted if** it is > 2 SE.
- **H-all:** `all` − `base` > 2 SE and ≥ +13.5. The b5 gain was achieved
  despite breeder upkeep, so a breeder-free heir should do at least as well.
  **Refuted if** it is ≤ 2 SE or the mean is below 13.5.

Prior (stated before the run): the restored queen's condition dominates;
delay and food are each small.

## Setup

- Code: `c8f77d8` (master, v0.77.0, clean tree). No sim code changes.
- Seeds: `ab1`..`ab24`. 5 arms × 24 seeds = 120 runs, 9,000 ticks each.
- Node v24.16.0, Linux, 20 cores, 18 processes in parallel. Each sim is
  single-threaded and deterministic from its seed.
- Harness: `bench/breeder-heir-ablation.mjs`.
- Raw results: `bench/results/breeder-heir-ablation-2026-11-29.csv` (committed).
- Per colony, the harness records: ants at kill, recovery ticks, the queen's
  health and hunger fraction right after restore, food stored at kill and at
  restore, minimum ants after kill, final ants, final queen alive, queen deaths,
  and births after the kill.

## Observed

_(filled after the run)_

## Interpretation (inference)

_(filled after the run)_

## Next

_(filled after the run)_
