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

All 120 runs completed. Every queen was alive at the kill, recovered, and
survived to t=9,000; there were no second deaths. Consistency check: per-colony
final ants in the `base` arm are identical to the earlier experiment's
`nobrood` / `b0` rows. Values are per-seed means over both colonies, ± SE over
24 seeds; "diff" is the paired arm − base.

| arm | final ants | diff final ants | z | births after kill (diff) | min ants after kill (diff) | food at restore (diff) |
|---|---|---|---|---|---|---|
| base | 140.88 ± 2.57 | — | — | 154.13 | 132.63 | 2036.95 ± 138.84 |
| delay | 144.21 ± 2.95 | +3.33 ± 1.68 | 1.98 | +4.17 ± 0.31 | +1.96 ± 0.85 | −251.77 ± 54.12 |
| food | 142.35 ± 2.71 | +1.48 ± 1.93 | 0.76 | +0.08 ± 0.10 | +0.79 ± 1.26 | +40.00 ± 0 |
| restore | 151.15 ± 3.18 | **+10.27 ± 2.16** | 4.74 | +19.38 ± 0.54 | +5.50 ± 1.12 | 0 |
| all | 151.38 ± 3.37 | **+10.50 ± 2.22** | 4.73 | +22.65 ± 1.06 | +7.50 ± 1.44 | −211.77 ± 54.12 |

Recovery took 150 ticks in base, food and restore, and 30 in delay and all,
with no variance. Queen state right after restore was 0.70 / 0.60 in base,
delay and food, and 0.90 / 0.80 in restore and all, as designed.

From the code ([src/sim/colony.js:565](../src/sim/colony.js)), egg progress
per tick is `healthFraction × min(1, fedFraction / 0.65)` (times the crowding
brake). That gives 0.646 for a queen restored at 0.7 / 0.6 and 0.90 at
0.9 / 0.8.

Verdicts against the pre-registered criteria:

- **H-restore: supported.** +10.27 ± 2.16 (4.7 SE) is 98% of the `all` gain.
- **H-delay: supported, barely.** +3.33 ± 1.68 has z = 1.98, just under the
  2 SE bar. Its effect on births (+4.17 ± 0.31) is clearly real but small.
- **H-food: supported.** +1.48 ± 1.93. At about 2,000 food in store, 40 food is
  negligible.
- **H-all: refuted.** It is significant (+10.50 ± 2.22), but the mean is
  below the pre-registered 13.5. A breeder-free, breeder-equivalent worker heir
  did not beat the b5 arm's +13.54 ± 3.33.

## Interpretation (inference)

- *Inference:* the breeder advantage is almost entirely how healthy and fed the
  new queen is. The laying formula makes the 0.7/0.6 queen lay about 28%
  slower than a 0.9/0.8 queen until she heals and eats. Over the remaining
  5,000 ticks that adds up to about 19 more births. How long the gap lasts
  was not measured.
- *Inference:* in final ants, `delay` and `restore` are not additive (+3.3 and
  +10.3 against +10.5 for `all`), even though births nearly are (+4.2 and +19.4
  against +22.7). The extra births in `all` may be lost to mortality or
  crowding. Unconfirmed.
- *Inference:* the gap between b5's +13.54 ± 3.33 and `all`'s +10.50 ± 2.22
  is about 0.8 combined SE, so it is not a detectable difference. It does not
  show that breeders add anything beyond the heir levers. The two experiments
  also differ in caste mix (b5 reallocates workers), so they are not a clean
  pair.
- *Inference:* food cost does not matter here because stores are about 2,000
  at t=4,000. It could matter in a starving colony, which this experiment did
  not test.

## Next

- Ruled out as drivers in this regime: succession food cost (any effect is
  smaller than about 4 ants), and delay as the main driver (about +3).
- The lever is the worker-heir restore state (0.7 / 0.6), hardcoded in
  `#restoreQueenFromHeir`. This is a design decision, not a tuning fix:
  - Raising it to 0.9 / 0.8 gives every colony about +10 ants after a
    brood-less queen loss, and erases most of the breeder caste's reason to
    exist.
  - Keeping it preserves breeders as the "fit heir" option.
  - The decision is the user's.
- If breeders are to matter: make the breeder heir's edge something a worker
  can't match by config, such as arriving fully fed or with immediate laying,
  and re-test.
- Open: whether food cost matters in starving colonies (a forced death with
  stores set below 100).

## Re-baseline at v0.80.0 (2026-11-30)

Why: v0.80.0 raised `queenFoodRequestHungerThreshold` from 0.45 to 0.65
(`docs/queen-courier-threshold-experiment.md`). The worker heir's restore state
is still 0.7 / 0.6 (`#restoreQueenFromHeir`), but at 0.6 hunger she is now below
the courier threshold and is fed straight away. The numbers above were measured
at 0.45.

Rerun: same harness (`bench/breeder-heir-ablation.mjs`), 5 arms × ab1..ab24 =
120 runs. Code `7aad036` (sim = v0.80.0), clean tree. Node v24.16.0, Linux,
20 cores, 18 processes in parallel.
Raw: `bench/results/breeder-heir-ablation-v0.80.0-2026-11-30.csv`.

Pre-registered predictions (written before the rerun):

- **R-restore:** `restore` − `base` is smaller than the earlier +10.27 (point
  estimate). Couriers now close the hunger part of the gap, leaving mostly the
  health part (0.7 vs 0.9). **Refuted if** the mean is ≥ +10.27.
- **R-delay / R-food:** each still ≤ 2 SE. **Refuted if** either is > 2 SE.
- `all` − `base` is reported descriptively.

### Observed (v0.80.0)

All 120 runs completed. Every queen recovered and was alive at t=9,000; no
deaths beyond the scripted kill. Per-seed means of the two colonies, ± SE over
24 paired seeds.

| arm | final ants | − base | z | v0.78.0 − base | births after kill − base | min ants after kill − base |
|---|---|---|---|---|---|---|
| `base` | 149.13 ± 2.49 | — | — | — | (170.46, was 154.13) | (137.63) |
| `delay` | 151.29 | +2.17 ± 1.96 | 1.1 | +3.33 | +4.60 | +2.29 ± 0.87 |
| `food` | 149.21 | +0.08 ± 1.84 | 0.05 | +1.48 | +0.31 | −0.46 |
| `restore` | 169.06 | **+19.94 ± 2.15** | 9.3 | +10.27 | +27.83 (was +19.38) | +3.88 ± 0.96 |
| `all` | 171.96 | **+22.83 ± 1.77** | 12.9 | +10.50 | +32.63 | +6.98 |

- `base` final ants equal the succession `nobrood` b0 row (149.13), as they
  should: it is the same run.
- Food in store at restore: `base` 2,025.83; `delay` −251.27; `all` −211.27.

Verdicts:

- **R-restore: refuted.** I predicted the restore gain would shrink below
  +10.27. It nearly doubled, to +19.94 ± 2.15.
- **R-delay: supported** (+2.17, 1.1 SE).
- **R-food: supported** (+0.08, 0.05 SE).

**Diagnostic trace (after the result, not pre-registered).** To find out why,
I ran a copy of the harness that logs the queen's health and hunger every 250
ticks after the kill. Arms `base` and `restore`, seeds ab1..ab4, at both
thresholds; 8 colonies per cell. The script was a scratch copy and was not
committed; its only change from the harness is that logging and a threshold
argument.

| threshold | arm | final ants | health at t=4,250 / 5,000 / 7,000 / 9,000 | hunger at t=4,250 / 5,000 / 7,000 / 9,000 |
|---|---|---|---|---|
| 0.45 | `base` | 145.4 | 0.70 / 0.69 / 0.78 / 0.74 | 0.59 / 0.53 / 0.86 / 0.69 |
| 0.45 | `restore` | 153.4 | 0.90 / 0.88 / 0.84 / 0.83 | 0.79 / 0.73 / 0.56 / 0.47 |
| 0.65 | `base` | 152.4 | 0.80 / 0.78 / 0.75 / 0.79 | 0.99 / 0.93 / 0.76 / 0.91 |
| 0.65 | `restore` | 177.6 | 0.92 / 0.91 / 0.87 / 0.88 | 0.90 / 0.83 / 0.69 / 0.73 |

On these 4 seeds, the restore gain is +8.0 at 0.45 and +25.2 at 0.65.

### Interpretation (inference)

- *Inference:* at 0.45, the restored queen's own hunger fell to 0.47–0.56 by
  t=7,000. That is below the 0.65 laying knee, and couriers did not come until
  0.45. So she lost much of her head start to hunger.
- *Inference:* at 0.65, couriers keep both queens' hunger at or above the
  knee. Feeding no longer separates the arms. What is left is health: about
  0.78 for `base` and 0.88 for `restore`, and the gap lasts to t=9,000. Laying
  scales with health, so the gap shows up in full.
- *Inference:* my prediction assumed hunger was the main gap. It was the other
  way round: hunger was hiding the health gap, and fixing hunger exposed it.
- *Inference:* `all` (+22.83) now matches the breeder gain in the succession
  re-baseline (+22.46 ± 3.28). Breeders give almost nothing beyond what a
  stronger worker heir would.
- The trace is 4 seeds, 8 colonies per cell. It explains the direction but is
  not a 24-seed result.

### Next (v0.80.0)

- Design choice for the user: raise the worker heir's restore state from
  0.7 / 0.6 to 0.9 / 0.8. The data say it would give about +20 ants after a
  queen loss, close to what breeders give, without a breeder caste. Natural
  queen deaths are about 0, so this mainly matters after scripted kills or
  future threats.
- If done, re-test as a new pre-registered A/B; do not reuse these numbers.
- Ruled out as levers at v0.80.0: the heir delay and the heir's food at
  restore.
