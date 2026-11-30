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

## Observed

All 48 runs completed (2.5–3.5 minutes each). Every queen survived to
t=9,000 in both arms. Values are per-seed means over both colonies, ± SE over
24 seeds. "diff" is the paired t065 − t045.

| metric | t045 (default) | t065 | diff | z |
|---|---|---|---|---|
| **final ants (t=9,000)** | 153.02 ± 3.28 | 181.88 ± 2.62 | **+28.85 ± 2.46** | 11.7 |
| final food stored | 2460.2 ± 111.7 | 2422.5 ± 134.9 | −37.7 ± 193.2 | −0.2 |
| **mean food stored, t > 1,000** | 2016.0 ± 72.6 | 2058.1 ± 70.8 | **+42.1 ± 43.1** | 1.0 |
| min food stored, t > 1,000 | 182.4 ± 35.9 | 182.4 ± 35.9 | 0 | — |
| nutrition fed to queen (whole run) | 25.6 ± 0.4 | 44.9 ± 0.4 | +19.3 ± 0.4 | 43.8 |
| mean queen fedness, t > 1,000 | 0.631 | 0.736 | +0.106 | — |
| share of ticks queen ≥ 0.65 fed | 0.400 | 0.998 | +0.598 | — |
| eggs laid | 350.9 ± 2.3 | 397.4 ± 2.2 | +46.5 ± 0.3 | 140 |
| births | 382.0 ± 2.3 | 425.8 ± 2.2 | +43.8 ± 0.4 | 116 |
| deaths (all causes) | 229.0 ± 3.0 | 243.9 ± 2.5 | +14.9 ± 2.5 | 6.0 |
| — combat | 148.9 ± 3.1 | 163.6 ± 3.7 | +14.7 ± 2.3 | 6.5 |
| — predation | 45.5 ± 4.4 | 46.1 ± 4.2 | +0.5 ± 2.0 | 0.3 |
| — starvation | 0.04 | 0.13 | +0.08 ± 0.04 | 2.1 |
| queen deaths | 0 | 0 | 0 | — |

- t065 had more final ants on **24 of 24 seeds**. Per-seed diffs ranged from
  +5.0 to +56.0.
- Ant-count diff over time: 0.00 ± 0.00 at t=3,000, +8.44 ± 1.37 at t=6,000,
  +28.85 ± 2.46 at t=9,000. The arms were identical through t=3,000.
- Minimum food is identical across arms. It falls in the shared early phase,
  before the arms diverge.

From the code: a queen starts full (hunger 100) and loses 0.25/30 hunger per
tick, so she first drops below 0.65 at about tick 4,200 and below 0.45 at
about tick 6,600. Until about tick 4,200 the threshold has no effect.

Verdicts:

- **H1 (population): supported.** +28.85 ± 2.46 final ants (z = 11.7,
  +18.9%), positive on every seed.
- **H2 (food balance): supported.** Mean food stored changed by
  +42.1 ± 43.1 (+2.1%, not significant), far from the −10% refutation bar.
  Final food changed by −37.7 ± 193.2 (n.s.).
- **Mechanism check: passed.** Mean fedness 0.736 ≥ 0.65 (at or above the
  knee 99.8% of the time), and eggs laid rose by 46.5.
- **Prior: wrong.** I expected eggs to rise but population to barely move,
  because of the nest-space and crowding brakes. Instead most of the extra
  births became extra adults: +43.8 births gave +28.9 ants, with the rest
  lost to more combat.

## Interpretation (inference)

- *Inference:* in this regime the queen's laying rate is a binding limit on
  population, not just the nest-space cap. Below the knee she lays about 13%
  fewer eggs, and that carries through to adults.
- *Inference:* the 9,000-tick effect probably understates the long-run effect.
  The arms only diverge after about tick 4,200, so t065 had about 4,800 ticks
  of advantage. In the 30,000-tick census the default queen sat below the knee
  the entire time after founding. The long-run size of the gain was not
  measured; nest capacity could cap it.
- *Inference:* the food cost is negligible. The queen eats about 19 more
  nutrition per run against a store of about 2,000. The extra ants forage for
  themselves, since mean store is unchanged.
- *Inference:* the extra deaths are mostly combat (+14.7), consistent with a
  bigger population meeting the rival more often. Combat is symmetric by
  design (`docs/STATUS.md`, 2026-11-28), so this is not a new failure.
- *Inference:* starvation deaths rose from 0.04 to 0.13 per colony (z 2.1).
  The absolute level is tiny (about 3 ants across 48 colonies), but it is
  worth watching in long runs.

## Next

- Per the pre-registered decision rule (H1 and H2 hold), **change the default
  `queenFoodRequestHungerThreshold` to 0.65** in a follow-up release. Done in
  v0.80.0 (2026-11-30).
- After the change, re-baseline: earlier 9,000-tick results (breeder
  succession, heir ablation) were measured at 0.45. Their conclusions about
  relative effects probably hold, but absolute ant counts will shift.
- Open: the long-run effect (30,000 ticks), and whether a threshold above
  0.65 helps further. Probably not much: laying is already capped at 1 above
  the knee, so the only gain would be a margin.
