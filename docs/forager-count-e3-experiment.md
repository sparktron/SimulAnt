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
