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

All 96 runs completed. Every queen was alive at the kill tick, every colony got
a new queen, and no second queen death occurred. Values are per-seed means over
both colonies, ± SE over 24 seeds. "diff" is the paired b5 − b0.

| condition | metric | b0 | b5 | diff (b5 − b0) |
|---|---|---|---|---|
| nobrood | final ants @ 9,000 | 140.88 ± 2.57 | 154.42 ± 2.76 | **+13.54 ± 3.33** |
| nobrood | min ants after kill | 132.63 ± 2.71 | 134.19 ± 2.36 | +1.56 ± 3.21 |
| nobrood | recovery ticks | 150.00 ± 0 | 30.00 ± 0 | −120.00 ± 0 |
| brood | final ants @ 9,000 | 150.79 ± 2.68 | 155.90 ± 3.30 | +5.10 ± 3.15 |
| brood | min ants after kill | 142.35 ± 2.88 | 137.44 ± 2.71 | −4.92 ± 3.45 |
| brood | recovery ticks | 12.94 ± 1.23 | 15.29 ± 1.38 | +2.35 ± 2.18 |
| both | ants at kill (t=4,000) | 154.29 ± 3.11 | 146.31 ± 3.10 | −7.98 ± 4.02 |

Heirs (48 colonies per cell): nobrood b0 48 worker; nobrood b5 48 breeder;
brood b0 48 brood; brood b5 41 brood and 7 breeder.

Verdicts against the pre-registered criteria:

- **H1 (nobrood final ants): supported.** +13.54 ± 3.33 is 4.1 SE above zero.
- **H2 (nobrood recovery): supported.** It is deterministic: exactly 30 against
  150 ticks in every colony.
- **H3 (brood final ants): refuted.** +5.10 ± 3.15 is 1.6 SE, below the 2 SE
  bar.
- **Prior expectation that H1 would be refuted: wrong.**

## Interpretation (inference)

- *Inference:* the H1 gain is too large to be explained by the 120-tick shorter
  interregnum alone. b5 colonies went into the kill about 8 ants behind (−7.98
  ± 4.02) and finished 13.5 ahead, a swing of about 21 ants over 5,000 ticks.
  The breeder heir differs from the worker heir in three bundled ways: 120
  fewer interregnum ticks, 40 less food, and the queen restored at 90/80%
  instead of 70/60% health/hunger. The restored queen's condition probably
  governs her laying rate for a long time afterwards, and is likely the main
  driver. This is unconfirmed: no ablation separated the three.
- *Inference:* with brood kept, the dead queen's hatchling usually succeeds
  within about 13 ticks, before the 30-tick breeder delay, so breeders rarely
  matter (7/48 colonies). Their upkeep is then nearly unreturned, and the
  remaining +5 ± 3 is not distinguishable from zero.
- *Inference:* the −8 ± 4 ants at tick 4,000 (≈2 SE) suggests 5% breeders does
  carry a real early-growth cost. The earlier 4-seed no-death check (155.1
  against 155.0) was too small to see it.
- Real queen deaths are rare in default runs (0 in the earlier 4×9,000-tick
  check). Whether breeders pay off in practice depends on the death rate, which
  this experiment forced and did not measure.

## Next

- Keep the default breeder allocation at **0%**. In the realistic `brood`
  condition the benefit is not detectable, there is a ≈2 SE early cost, and
  natural queen deaths are rare.
- Breeders are justified as an opt-in insurance caste for brood-less
  collapses (starvation, raids) — the nobrood case, where they help clearly.
- Open: ablate the three heir differences (delay, food cost, restored
  health/hunger) to find which drives the +13.5. If restored queen condition
  dominates, the worker-heir 70/60% values are the real lever, not breeders.
- Open: measure the natural queen-death rate on long runs (e.g. 30,000 ticks)
  before reconsidering a non-zero default.

## Follow-up: v0.78.0 breeder heir edge (2026-11-29)

Change: the breeder heir now arrives at 0.9 health / **1.0 hunger**, with
`eggProgress` primed so she lays on the succession tick. The worker heir is
unchanged at 0.7 / 0.6. This follows the lever ablation in
`docs/breeder-heir-ablation-experiment.md`.

Rerun: same harness and seeds, code `7f903d6` (v0.78.0, clean), arm `b5` in
both conditions. Arm `b0` never takes the breeder path, so its rows are reused
from the v0.77.0 CSV. Spot check: b0 on ab1 and ab2 in both conditions are
rerun and must match exactly.

Pre-registered prediction: in `nobrood`, the paired b5 − b0 final ants rises
above v0.77.0's +13.54 and stays > 2 SE. **Refuted if** the mean is ≤ 13.54 or
≤ 2 SE. In `brood`, no prediction is made: breeders rarely succeed there.

### Observed (v0.78.0)

The b0 spot checks (ab1, ab2 × both conditions) match the v0.77.0 rows
exactly. Raw: `bench/results/breeder-succession-ab-v0.78.0-2026-11-29.csv` (b0
rows from v0.77.0, b5 rows rerun).

| condition | metric | b0 | b5 v0.77.0 | b5 v0.78.0 | diff v0.78.0 (b5 − b0) |
|---|---|---|---|---|---|
| nobrood | final ants | 140.88 ± 2.57 | 154.42 ± 2.76 | 171.10 ± 2.63 | **+30.23 ± 3.91** (7.7 SE) |
| nobrood | min ants after kill | 132.63 | 134.19 | 137.83 | +5.21 ± 3.69 |
| brood | final ants | 150.79 ± 2.68 | 155.90 ± 3.30 | 158.79 ± 3.33 | +8.00 ± 3.16 (2.5 SE) |

Heirs and recovery times are unchanged from v0.77.0: nobrood b5 48/48 breeder
heirs at 30 ticks; brood b5 41 brood and 7 breeder. No second queen deaths
occurred.

**Prediction supported:** in `nobrood` the gain rose from +13.54 to +30.23 and
is far above 2 SE.

### Interpretation (inference)

- *Inference:* the extra gain is larger than the restore ablation (+10)
  suggested. Laying is capped at fedness 0.65, so 1.0 against 0.8 hunger does
  not speed the first ticks. Starting full most likely keeps the queen above
  the 0.65 knee for much longer as her hunger drains, so she spends less of
  the remaining 5,000 ticks laying slowly. The single primed egg is worth at
  most one ant. Not measured: the queen's hunger trajectory was not logged.
- *Inference:* `brood` moved from n.s. to about 2.5 SE although only 7 of 48
  colonies used a breeder heir. That is consistent with roughly +20 to +30
  ants in each of those 7 colonies (about +3 averaged over 48), on top of the
  v0.77.0 +5. It is a small sample of breeder successions.
- The early-growth cost (−8 ± 4 ants at t=4,000) is unchanged. Breeders still
  cost population while the queen lives.

### Next (v0.78.0)

- Breeders now have a distinct, large payoff when a queen dies with no brood:
  about +30 ants against about −8 of upkeep.
- Default allocation stays 0%. Natural queen deaths are rare, so the upkeep
  would usually be paid for nothing.
- Open: log the queen's hunger trajectory after succession to confirm the
  knee explanation.
- Open: measure the natural queen-death rate on long runs before considering
  a non-zero default.

## Re-baseline at v0.80.0 (2026-11-30)

Why: v0.80.0 raised `queenFoodRequestHungerThreshold` from 0.45 to 0.65
(`docs/queen-courier-threshold-experiment.md`). Every number above was measured
at 0.45. Couriers now feed any queen below 0.65 fedness, including a worker
heir restored at 0.6 hunger. Since v0.79.0 queens also age, but a 210,000-tick
lifespan cannot matter within 9,000 ticks.

Rerun: same harness (`bench/breeder-succession-ab.mjs`), seeds ab1..ab24, all
four cells (2 arms × 2 conditions, 96 runs). Code `7aad036` (sim = v0.80.0),
clean tree. Node v24.16.0, Linux, 20 cores, 18 processes in parallel.
Raw: `bench/results/breeder-succession-ab-v0.80.0-2026-11-30.csv`.

Pre-registered prediction (written before the rerun):

- **R1 (`nobrood`):** b5 − b0 final ants is still > 2 SE, but smaller than
  v0.78.0's +30.23. Reason: the fully-fed breeder heir's edge was mainly
  staying above the 0.65 laying knee, and couriers now hold every queen there.
  **Refuted if** the gain is ≤ 2 SE (breeders no longer pay) or ≥ +30.23.
- `brood`: no prediction; reported descriptively.
- Decision: if R1 is refuted on the ≤ 2 SE side, flag to the user that the
  breeder caste has lost its payoff. Either way the default stays 0% breeders
  (natural queen deaths are still about 0, `docs/queen-death-rate-experiment.md`).

### Observed (v0.80.0)

All 96 runs completed. All queens were alive at t=9,000, and nothing died
beyond the scripted kill. Per-seed means of the two colonies, ± SE over 24
paired seeds.

| condition | b0 final ants | b5 final ants | b5 − b0 | v0.78.0 b5 − b0 |
|---|---|---|---|---|
| `nobrood` | 149.13 ± 2.49 (was 140.88) | 171.58 ± 2.68 | **+22.46 ± 3.28** (6.8 SE) | +30.23 |
| `brood` | 158.08 ± 3.25 (was 150.79) | 165.56 | **+7.48 ± 3.53** (2.1 SE) | +8.00 |

- `nobrood`:
  - Every heir was the expected kind: 48 worker heirs in b0, 48 breeder heirs in b5.
  - Recovery took 150 ticks (b0) vs 30 ticks (b5).
  - Minimum ants after the kill differed by +0.17 ± 3.60.
  - Ants at the kill differed by −7.98 ± 4.02 (b0 154.29). b5 pays for its breeders before the kill.
- `brood`: in b5 the heirs were 41 from brood and 7 breeders. Minimum ants after
  the kill differed by −5.35 ± 3.19.

Verdict: **R1 supported.** The breeder gain is still clearly positive
(+22.46, 6.8 SE), and it is smaller than v0.78.0's +30.23.

### Interpretation (inference)

- *Inference:* breeders still pay when a colony loses its queen with no brood,
  but less than before. Part of their old edge was keeping the new queen fed
  above the 0.65 laying knee. v0.80.0 couriers now do that for any queen.
- *Inference:* the remaining gain is mostly queen health. A worker heir starts
  at 0.7 health, a breeder heir at 0.9. Health only recovers through feeding,
  so the gap lasts for thousands of ticks (see the trace in
  `docs/breeder-heir-ablation-experiment.md`, v0.80.0 section).
- *Inference:* both b0 rows rose by about 7–8 ants because v0.80.0 couriers
  help every queen, not only heirs.

### Next (v0.80.0)

- The default stays 0% breeders: natural queen deaths are still about 0, so the
  caste only pays in a scripted kill.
- The heir ablation re-baseline shows the worker-heir levers together (`all`)
  now give +22.83, the same as breeders here. Whether to make the worker heir
  stronger (restore 0.9 / 0.8) is a design choice for the user.
