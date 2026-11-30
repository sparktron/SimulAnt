# Experiment E3: does food income rise with headcount? (2026-11-30)

Why: E3 in `docs/environmental-foraging-tests.md` was never run. The
2026-06-02 starvation RCA (`docs/starvation-collapse-rca-2026-06-02.md`) found
that foraging income "saturates (~600–760) and never tracks colony size": more
ants add mouths but not income. If that still holds, food discovery is the
binding limit on population and the environment levers are where to work. If
income now scales with headcount (the v0.50.0 respawn fix suggested it might),
the RCA claim is obsolete and population is limited elsewhere.

## Setup

- Arms change only `antCap`, which applies to both colonies (black and red):
  - `cap60`: `antCap: 60`
  - `cap100`: `antCap: 100`
  - `cap140`: `antCap: 140`
  - `free`: default config (`antCap` 2000, never reached)
- Config: `sanitizeTickConfig({ ...getDefaultConfig(), antCap })`, with
  everything else at the v0.80.0 defaults.
- 16,000 ticks per run. **Measurement window: ticks 8,001–16,000** (second
  half), after every capped colony has reached its cap.
- Seeds `ab1`..`ab24`, giving 4 arms × 24 = 96 runs.
- Code: sim at `3b74846` (v0.80.0); harness `bench/forager-count-e3.mjs` is
  added in the pre-registration commit. Clean tree when run.
- Node v24.16.0, Linux, 20 cores, up to 18 processes in parallel. Each run is
  single-threaded and deterministic from its seed.
- Metrics per colony, in the window:
  - `depositedWin`: nutrition deposited into the nest store (income)
  - `meanAntsWin`: mean live ants
  - `incomePerAntPer1k`: income per ant per 1,000 ticks
  - `consumedWin`, `meanFoodWin`, births, deaths by cause
  - `fracAtCapWin`: share of window ticks at the cap
  - and over the whole run: final ants, queen alive, snapshots every 1,000 ticks
- Raw results: `bench/results/forager-count-e3-2026-11-30.csv` (one row per
  colony), committed.

**Pilot (disclosed):** before writing this, I ran `free`, `cap140` and `cap60`
on one non-experiment seed (`pilot1`) to check timing and that the caps bind.
Caps held about 97% of window ticks. Income per ant per 1,000 ticks was about
60 in every arm (cap60 64/59, cap140 62/58, free 61/56). So the hypotheses
below were written after seeing one seed pointing at linear scaling. The
pre-registered test is the 24 `ab` seeds, which the pilot did not touch.

Statistics: per seed, average the two colonies. Report mean ± SE (sd/√24).

## Pre-registered hypotheses

**H1 (the RCA's saturation claim):** income saturates with headcount. Per seed,
elasticity e = ln(income_cap140 / income_cap60) / ln(ants_cap140 / ants_cap60),
using window income and window mean ants. H1 says mean e < 0.5. **Refuted if**
mean e − 2 SE ≥ 0.5.

**H2 (no strong diminishing returns at full size):** income per ant in `free`
is within 10% of `cap60`. **Refuted if** the paired difference
(free − cap60) / cap60 is below −10% **and** below −2 SE.

Decision rule, fixed now:

- H1 refuted (income scales): close E3. Headcount is a lever and food discovery
  does not cap income at current sizes, so the RCA claim is obsolete. Population
  is limited by births and deaths, not foraging; stop pursuing discovery levers
  for population.
- H1 holds (saturates): food discovery binds; prioritise E1/E2 environment
  levers (supply, vision) on the current code.
- H2 is descriptive: if refuted, note the size where per-ant income starts to
  drop as the practical discovery ceiling.

Prior (after the pilot): H1 refuted with e near 1, H2 holds.

## Observed

All 96 runs completed. Every queen was alive at t=16,000 in every arm. Window
is ticks 8,001–16,000. Per-seed means of the two colonies, ± SE over 24 seeds.

| arm | mean ants | income (window) | consumed (window) | income / ant / 1k ticks | mean store | births | deaths (combat / predation / old age / starvation) |
|---|---|---|---|---|---|---|---|
| cap60 | 59.98 | 28,155 ± 415 | 28,126 | 58.67 ± 0.86 | 752 ± 33 | 121.8 | 60.8 / 37.7 / 23.2 / 0.1 |
| cap100 | 99.97 | 46,436 ± 602 | 46,531 | 58.06 ± 0.75 | 1,274 ± 55 | 219.2 | 121.6 / 54.2 / 43.3 / 0.2 |
| cap140 | 139.96 | 63,015 ± 373 | 63,453 | 56.28 ± 0.33 | 1,880 ± 41 | 302.8 | 178.3 / 61.2 / 63.0 / 0.3 |
| free | 167.65 ± 2.15 | 73,947 ± 1,004 | 74,657 | 55.39 ± 0.46 | 2,240 ± 52 | 352.7 | 236.7 / 63.6 / 77.7 / 0.4 |

- Capped colonies sat at their cap 96–99% of window ticks. `free` never
  reached `antCap`. Its final ants were 162.96 ± 2.80.
- Income elasticity (window income vs window mean ants, per seed):
  - cap60 → cap140: **0.953 ± 0.015** (per-seed range 0.747–1.088)
  - cap60 → cap100: 0.980 ± 0.021
  - cap140 → free: 0.875 ± 0.056
- Income per ant, free vs cap60: **−5.20% ± 1.42%**.
- In every arm, window consumption is within 1% of window income.
- Starvation deaths are below 0.5 per colony per 8,000 ticks in every arm.

From the code: the queen lays at most one egg per `queenEggTicks` (20) ticks,
so at most 400 eggs in the 8,000-tick window.

Verdicts:

- **H1 (income saturates): refuted.** Mean e − 2 SE = 0.924, far above 0.5.
  Income rises almost one-for-one with headcount. The RCA's "income saturates"
  finding does not hold on current code.
- **H2 (no strong diminishing returns): supported.** −5.2% ± 1.4% per ant is
  significant but well inside the 10% bar.

## Interpretation (inference)

- *Inference:* food discovery is not what limits population. Each extra ant
  brings in about 56–59 nutrition per 1,000 ticks, roughly what it eats, and
  stores grow with colony size (752 → 2,240). The 2026-06-02 RCA described the
  pre-v0.50.0 respawn net; that fix removed the ceiling.
- *Inference:* the free colony settles around 165 ants because births and
  deaths balance there, not because food runs short. Births in the window
  (352.7) are 88% of the queen's 400-egg maximum, while deaths are about 378,
  63% of them combat. Population is set by the queen's laying ceiling against
  combat losses.
- *Inference:* the mild 5% per-ant drop at full size is consistent with more
  ants crowding the same food drops; it is small next to the scaling.
- *Inference:* combat deaths per ant rise with size (about 1.0 per ant at cap60,
  1.4 at free), so bigger colonies fight more. This was seen before
  (`docs/STATUS.md`, combat check, 2026-11-28).

## Next

- Per the decision rule, **E3 is closed**: headcount is a lever, and food
  discovery does not cap income at current sizes. Stop pursuing environment
  discovery levers (E1/E2) as population levers.
- The population levers are births (`queenEggTicks`, the laying ceiling) and
  deaths (mainly combat). Changing either is a balance decision, not a fix.
- Not tested: whether E5 (food value per pellet) matters at all now; since food
  is not binding, it probably changes stores, not population.
