# Nest temperature by depth and brood moved by temperature (P4, v0.107.0; carry-only v0.108.0; eggs and pupae v0.109.0)

Off by default (`broodTemperatureEnabled: false`; More actions → Brood temp).
It needs day/night on (`dayNightEnabled`), which is the default. It adds no save
state and draws no RNG, because every temperature is a pure function of the
tick and the depth.

## Model

- **Nest temperature** (`nestTemperature(tick, depth, config)` in
  `src/sim/WorldClock.js`). Depth is the tile row minus `world.nestY`. Using the
  heat-equation solution for a periodic surface, the daily swing shrinks by
  `exp(-d/D)` and arrives `d/D` radians late, where D = `nestTempDampingDepth`
  (10 tiles). The seasonal swing works the same way, with a damping depth of
  D·√(yearLengthDays), so it reaches much deeper. At depth 0 the result equals
  `surfaceTemperature`. With the default 22 ± 10 °C day, the swing is ±3.7 °C
  at depth 10 and under ±0.2 °C at depth 40. Chambers span depths of about
  1–43, and brood normally rests at depths 2–12.
- **Development rate** (`broodDevelopmentFactor`). This multiplies how fast a
  larva advances through its stage:
  - Up to the optimum, it is Q10^((T − mean)/10), with Q10 = `broodTempQ10` (2):
    ×1.41 at 27 °C (`broodOptimalTempC`), ×1 at the 22 °C mean, ×0.5 at 12 °C.
  - It falls linearly to a floor of 0.1 at `broodMaxTempC` (38 °C) and stays
    there.
  - Total food per larva is unchanged; only the time changes.
- **Nurses move brood** (`broodMoveByTemperature`, on when the feature is on).
  - A resting larva counts as misplaced, like an over-crowded one, when some
    chamber row within the chore radius (`nestChoreRadius`) is closer to the
    optimum by at least `broodTempHysteresisC` (2 °C).
  - The nurse then searches for a strict brood tile only among rows that are
    that much better.
  - When a nurse picks up a larva for spreading, its new tile may be no more
    than the hysteresis worse.
  - A move always gains at least the hysteresis, so brood does not shuttle back
    and forth at a fixed tick.
  - The check is local: the nurse uses only chamber rows near the larva, with
    no colony-wide choice.
  - **Own trips** (`broodTempOwnTrips`, default false since v0.108.0). In
    v0.107.0, a larva that was only too hot or too cold counted as misplaced,
    so nurses walked to it just to move it. Now that happens only with
    `broodTempOwnTrips` on. By default, temperature only steers larvae a nurse
    moves anyway (for crowding, food or the queen's tile). Those go to a row at
    least the hysteresis better when one is free. Otherwise they go to any tile
    no more than the hysteresis worse, so crowding relief never waits on
    temperature.

Measured on seed b1 at default settings: resting brood sits about 18 tiles deep
at night and about 6 tiles deep in the afternoon. With moving off it stays at
6.5 tiles all day.

## Eggs, larvae and pupae (v0.109.0)

There are no separate egg or pupa objects. `colony.larvae` holds all brood, in
stages 1–4, plus a stage-5 hatchling that is waiting for room. From v0.107.0
on, temperature therefore already sped up or slowed every stage, and nurses
already moved every stage, all toward the single optimum of 27 °C. v0.109.0
gives each stage its own optimum (`broodStageOptimum` in WorldClock.js):

| stage | name | optimum | config |
|---|---|---|---|
| 1 | egg | 25 °C | `broodEggOptimalTempC` |
| 2–3 | larva | 27 °C | `broodOptimalTempC` |
| 4 (and 5) | pupa | 30 °C | `broodPupaOptimalTempC` |

The stage's optimum drives both its growth rate and the nurses' choice of row.
Warm-loving pupae go up into the warm shallow rows on afternoons, while eggs
stay lower. The optima are assumptions: in real colonies, pupae are kept in
the warmest chambers.

Measured on seed nt-brood, ticks 2,000–4,000, own trips on: on afternoons pupae
rest 4.7 tiles deep and eggs 8.6. At night both go deep (15.0 and 13.7),
because every optimum is above the 22 °C mean. With carry-only the sorting is
too weak to show.

## A/B (`bench/brood-temp-ab.mjs`)

Seeds bt1–24, 16,000 ticks, both colonies (n = 48), defaults otherwise
(day/night on, seasons off). The window is the second half of the run. Each
value is the arm minus off, ± the standard error of the paired difference.
broodFactor is the mean development factor resting brood would get at its
depth; the off arm's value is 1.02.

| arm | winAnts | finalAnts | winFood | winBirths | broodFactor | broodDepth | pred |
|---|---|---|---|---|---|---|---|
| dev (develops by temperature, not moved) | −1.8 ± 2.3 | −2.2 ± 3.5 | +29 ± 76 | +1.0 ± 2.1 | −0.03 | +0.0 | +0.4 ± 4.4 |
| move, hysteresis 2 °C (default) | −10.6 ± 2.9 | −10.5 ± 3.8 | −224 ± 60 | −12.1 ± 2.8 | +0.10 | +4.3 | −5.6 ± 4.4 |
| move, hysteresis 4 °C | −5.2 ± 2.2 | −6.3 ± 2.7 | −87 ± 79 | −7.6 ± 1.9 | +0.05 | +2.7 | −6.0 ± 5.9 |
| move, hysteresis 6 °C | −6.4 ± 2.5 | −2.7 ± 3.2 | −160 ± 82 | −5.0 ± 2.8 | +0.00 | +2.1 | −1.4 ± 5.1 |

| carry only, hysteresis 2 °C (v0.108.0 default) | −2.6 ± 2.8 | −3.2 ± 3.5 | −1 ± 70 | −2.4 ± 2.4 | −0.01 | +1.9 | +0.7 ± 5.5 |

**v0.109.0, stage optima (25/27/30 °C).** Same seeds. The off arm reproduced
exactly. broodFactor uses each stage's own optimum (off: 1.005).

| arm | winAnts | finalAnts | winFood | winBirths | broodFactor | broodDepth | pred |
|---|---|---|---|---|---|---|---|
| carry only, staged (default when on) | −2.9 ± 2.1 | −6.2 ± 2.8 | −116 ± 49 | −2.9 ± 1.6 | +0.01 | +2.3 | −0.4 ± 5.1 |
| own trips, staged | −8.4 ± 2.9 | −1.1 ± 3.5 | −77 ± 69 | −8.0 ± 2.6 | +0.11 | +4.7 | −7.5 ± 5.7 |

Against one shared optimum, the stage optima are within noise:
- Carry only, staged minus carry only, uniform: winAnts −0.3 ± 2.7, finalAnts −2.9 ± 3.9.
- Own trips, staged minus own trips, uniform: winAnts +2.3 ± 3.4, finalAnts +9.5 ± 4.8, winFood +147 ± 79.

The stage optima are about balance-neutral. What they add is visible sorting.
The own-trips cost (−8 window ants) and the carry-only lack of gain are
unchanged.

No queen died in any arm. The carry-only arm is from v0.108.0. In the same
run, the own-trips arm (`move`) reproduced the v0.107.0 numbers exactly.

**Reading:**
- Temperature-dependent development on its own is neutral. Shallow brood
  averages about the mean temperature, so the warm afternoons and cold nights
  cancel out.
- Moving the brood works: brood develops about 10% faster on average. But it
  costs 5–11 ants and fewer births. Nurse trips spent hauling larvae are taken
  from feeding and other brood care, and that costs more than the faster
  development returns.
- A larger hysteresis cuts the cost and the gain together.
- Carry only (v0.108.0) removes the cost: it is within noise of off on every
  measure, and +8 ± 3 window ants against own trips. It also removes the gain.
  Brood sits 1.9 tiles deeper on average, but the development factor is
  unchanged (−0.01 against off, +0.03 against dev-only), because too few larvae
  are moved for crowding to track the daily cycle. In the 4,000-tick test, the
  night-minus-afternoon depth difference is 3.0 tiles with carry only, against
  4.0 with own trips.
- The feature stays off by default. Turning it on now costs nothing
  measurable, so it is a visible behaviour with no balance effect.

## Not done / next levers

- The nurse's gain test uses chamber rows within the chore radius. Real nurses
  would sample temperature along their path.
- Moving only the larvae a nurse already carries was tried in v0.108.0. It
  costs nothing and gains nothing (see the A/B). To pay off, the gain would
  need to be bigger, for example a stronger development response or hotter
  shallow rows, rather than the moves cheaper.
- A sunlit/shaded surface (P3 weather) would give the shallow rows a stronger
  daytime peak and make moving pay more.
