# Day/night rhythm and foraging temperature band — design note

Covers behavior review Tier 3 item 14 (day/night activity rhythm) and SimAnt
candidate P3 (foraging temperature band). The roadmap asks for both to be
designed together because they share one world clock.

## Real ants

- Most species have a daily rhythm: foraging peaks at one time of day and
  trails thin out at another (behavior review #14).
- Foraging happens only inside a temperature band, typically 20–30 °C wide.
  Too cold and ants are sluggish; too hot and they desiccate. Rain stops
  foraging (`docs/original-simant-notes.md` §9b).

## What v1 adds

1. **A world clock.** `src/sim/WorldClock.js` holds pure functions of the tick
   and the config. There is no new state, no RNG draw, and nothing to save: the
   clock is fully determined by `SimulationCore.tick`, which is already saved.
   - `dayPhase(tick)` in [0, 1): 0 is midnight, 0.5 is noon.
   - `surfaceTemperature(tick)`: `mean − amplitude × cos(2π × phase)`, so it is
     coldest at midnight and warmest at noon.
   - `isForagingWeather(tick)`: true while the temperature is inside
     `[forageMinTempC, forageMaxTempC]`.
   - `daylight(tick)` in [0, 1] for the renderer only.
2. **The tick reaches the ants through the world.** `TickScheduler.runTick`
   sets `world.clockTick = tick` before the macro and micro phases run (in
   v0.104.0 this was in `MicroPatchEngine.update`; moved in v0.105.0). This is an
   environment value, not a colony director, so the local-AI rule holds: each
   ant reads the temperature at its own location the way it reads a pheromone.
3. **Two ant rules, both for unladen foragers only.**
   - In the nest interior: when outside the band, a forager rests
     (`REST_IN_NEST`, the same drift-on-resting-ground behaviour as the full
     store rule) instead of leaving. No scouts leave while it is out of band.
   - On the surface: an unladen forager outside the band walks home
     (`RETURN_NEST_COLD`). Carriers finish their trip, ants already holding
     large prey or fighting a spider keep at it, and hungry ants still go home
     to eat as before.
4. **Rendering.** The surface view darkens at night (`daylight`), and the HUD
   shows the time of day and the surface temperature.

## Defaults and the flag

`dayNightEnabled` was **off** in v1 (v0.104.0). After the balance sweep below
it is **on by default since v0.105.0**, with a shorter day and a lower minimum
temperature. The table shows the current defaults.

| Key | Default | Meaning |
|---|---|---|
| `dayNightEnabled` | true | Master switch. Off: the clock is not read by ants and the surface is not tinted. |
| `dayLengthTicks` | 1000 | One full day (3000 in v0.104.0). A 16,000-tick run sees 16 days. |
| `surfaceTempMeanC` | 22 | Daily mean surface temperature. |
| `surfaceTempAmplitudeC` | 10 | Half the daily swing: 12 °C at midnight, 32 °C at noon. |
| `forageMinTempC` | 13 | Below this, foragers stay in or go home (15 in v0.104.0). |
| `forageMaxTempC` | 35 | Above this, the same. Reached around midsummer noon since seasons went on by default (v0.116.0). |

With these defaults the band closes while the temperature is under 13 °C,
which is about 14% of each day (about 140 ticks), centred on midnight. The
v0.104.0 defaults (15 °C, 3,000-tick day) closed about 25% of each day in
750-tick stretches. That cost the colony too much (see Results). The behavior
review's guidance was a gentle swing (about ±30% activity), and the sweep
shows the short night is the version the colony absorbs.

## What is deliberately left out of v1

- **Seasons.** Added in v0.106.0; on by default since v0.116.0 (±6 °C, brood buffered); see "Seasons" under Results.
- **Rest-bout length by time of day** (the review's second lever). Nurse rest
  bouts are a fixed 30 ticks in `roles.js`; scaling them changes brood care and
  needs its own A/B.
- **Nest temperature by depth.** Added in v0.107.0 with brood moved by
  temperature, off by default; see docs/nest-temperature-design.md.
- **Rain and humidity.** Rain closes the band and washes trails since v0.120.0,
  on by default since v0.121.0; see `docs/rain-design.md`. Humidity is not modelled.
- **Rival differences.** Both colonies share one clock and one band.

## Risks

- **Food income drops** while the band is closed. The A/B must check the food
  store against `foodStoreTarget`, not just ant counts.
- **Night return traffic** could clog the entrance at dusk. Watch mouth
  crossings and clumping.
- **Large prey and spiders** keep running at night. Spiders hunting a quiet
  surface is fine; prey left overnight may idle out (`largePreyIdleTicks`).

## Measurement plan

`bench/day-night-ab.mjs`, the same harness as `bench/spider-ab.mjs`: seeds
ab1..ab24 × 9,000 ticks, arm `off` vs `on`. Report final ants per colony,
mean food store, starvation deaths, and paired difference ± SE. Adopt as the
default only if final ants and the store show no harm (paired difference not
significantly below zero).

## Results

**A/B (v0.104.0, 2026-12-14):** 24 seeds (`ab1`..`ab24`), 9,000 ticks, window
4,501–9,000, `bench/day-night-ab.mjs`, day/night on vs off with defaults, 48
colony pairs, paired difference ± SE:

| Metric | Off (mean) | On − off |
|---|---|---|
| Final ants | 249.3 | −32.9 ± 3.0 |
| Window ants | 230.6 | −30.5 ± 2.2 |
| Window food store | 2,928 | −859 ± 65 |
| Minimum food store | 1,249 | −1,224 ± 76 |
| Starvation deaths | 0.1 | +0.7 ± 0.1 |
| Predation deaths | 25.8 | −6.1 ± 1.9 |
| Queen deaths | 0 | 0 |

Closing the surface for a quarter of each day costs about 13% of the
population and leaves the store close to empty at its lowest point (the
minimum falls from about 1,250 to about 25). Starvation stays rare, and
fewer foragers on the surface means fewer spider bites. The rhythm works as
intended, but at these defaults it is a clear handicap, so
**`dayNightEnabled` stayed off by default** in v0.104.0, pending the balance
sweep below.

**Balance sweep (v0.105.0, 2026-12-14):** the same 24 seeds and 9,000 ticks,
each variant on vs the shared off arm above, paired difference ± SE:

| Variant | Closed share | Final ants | Window food | Min food | Min food (mean) |
|---|---|---|---|---|---|
| v0.104.0 defaults (15 °C, 3,000-tick day) | 25% | −32.9 ± 3.0 | −859 ± 65 | −1,224 ± 76 | 25 |
| min 14 °C | 20% | −22.9 ± 2.7 | −568 ± 61 | −1,182 ± 83 | 68 |
| min 13 °C | 14% | −10.6 ± 3.1 | −379 ± 76 | −875 ± 92 | 374 |
| min 12.5 °C | 10% | −0.4 ± 2.0 | −115 ± 64 | −403 ± 104 | 847 |
| 1,000-tick day | 25% | +3.3 ± 2.9 | −187 ± 79 | −578 ± 100 | 671 |
| 12,000-tick day | 25% | (not valid, see below) | | | |
| **1,000-tick day, min 13 °C** | **14%** | **+8.4 ± 2.6** | **+10 ± 84** | **−172 ± 116** | **1,078** |

Short nights matter more than the closed share. The same 25% closed share
costs little when it comes as 250-tick nights instead of 750-tick nights,
because a short night ends before the store runs down. The 12,000-tick row
is not a real comparison: a 9,000-tick run never reaches its first night after
the colony has grown, so it mostly measures an always-open surface.

**Confirmation (fresh seeds):** `ab25`..`ab48`, 16,000 ticks, window
8,001–16,000, off vs 1,000-tick day with a 13 °C minimum, 48 colony pairs:
final ants +30.7 ± 3.8 (off 210.4), window ants +21.8 ± 2.0, window food
+755 ± 86 (off 1,912), min food +264 ± 84 (off 120), starvation −0.4 ± 0.5,
predation −6.0 ± 4.5, queen deaths 0 in both arms. On longer runs the rhythm
helps rather than hurts: the off colonies run their store close to empty late
in the run, and the nightly pause slows that. **`dayNightEnabled` is on by
default since v0.105.0** with `dayLengthTicks` 1000 and `forageMinTempC` 13.

Two save/load fixes came out of turning it on: the clock is now set at the
start of the tick (`TickScheduler`), and an ant's drafted-defender deadline
(`_defenderUntil`) is now saved. The second was an older gap; the cycle made
it show in the queen-drift save test.

## Seasons (v0.106.0)

`seasonalOffsetC` in `WorldClock.js` adds `seasonAmplitudeC · sin(2π · yearPhase)`
to the daily mean. A year is `yearLengthDays` days (default 8, so 8,000 ticks).
Tick 0 is the spring equinox (no offset, warming), so a new game plays out
like a season-less one at first. Midsummer is a quarter-year in, and
midwinter is three-quarters in. With the default ±8 °C:

| Season peak | Midnight | Noon | Closed share of the day |
|---|---|---|---|
| Spring/autumn | 12 °C | 32 °C | ~14% (cold) |
| Midsummer | 20 °C | 40 °C | ~33%, around noon (too hot) |
| Midwinter | 4 °C | 24 °C | ~47%, around midnight (cold) |

- `seasonsEnabled` was off by default until v0.116.0 (now on, ±6 °C; see below). The toggle is More actions → Seasons.
  It changes ant behaviour only while day/night is on, because seasons only
  move the temperature and the gate is `isForagingWeather`.
- The status line shows the season. Labels are centred on the extremes:
  summer is year phase 0.125–0.375, autumn 0.375–0.625, winter 0.625–0.875.
- Like the rest of the clock, it adds no save state and draws no RNG.

### A/B (`bench/seasons-ab.mjs`)

Paired comparison on seeds se1–se24, both colonies (n = 48), 16,000 ticks
(two years). The off arm is v0.106.0 defaults (day/night on, no seasons).
The window is the second half of the run. `winterMinFood` is the lowest
store at any winter sample in the run.

| Metric | Off | On | On − off ± SE |
|---|---|---|---|
| finalAnts | 242.5 | 235.0 | −7.4 ± 3.7 |
| winAnts | 250.2 | 244.4 | −5.9 ± 2.4 |
| winFood | 2,483 | 2,329 | −154 ± 64 |
| minFood | 302 | 52 | −250 ± 56 |
| winterMinFood | 835 | 89 | −747 ± 82 |
| starvation deaths | 0.6 | 0.6 | −0.1 ± 0.3 |
| predation deaths | 60.8 | 53.5 | −7.3 ± 4.6 |

Queen deaths were 0 in both arms. Winter stores hit zero at some point in
35 of 48 colonies with seasons on, against 5 of 48 without.

**Reading.** Seasons cost a little: about 7 ants (3%) and 6% of average
food. The real effect is the winter squeeze. Most colonies run their store
to empty in winter, but starvation does not rise, because hunger rations
cover the gap. That is the intended feel. The size of the squeeze is the
balance risk, so seasons stay off by default. If they are turned on, first
try `seasonAmplitudeC` 6 or a longer year, because the summer heat cut and
the winter cold cut both scale with the amplitude.

**v0.112.0 rerun, brood temperature on.** Same seeds and harness, with
`broodTemperatureEnabled` on in both arms (the v0.112.0 defaults). Seasons on
minus off, n = 48:

| Metric | Off | On | On − off ± SE |
|---|---|---|---|
| finalAnts | 234.2 | 214.7 | −19.5 ± 4.5 |
| winAnts | 248.3 | 230.1 | −18.2 ± 2.8 |
| winFood | 2,556 | 2,201 | −355 ± 58 |
| minFood | 286 | 83 | −203 ± 60 |
| winterMinFood | 750 | 71 | −679 ± 74 |
| starvation deaths | 0.6 | 0.6 | +0.0 ± 0.2 |
| predation deaths | 57.8 | 48.6 | −9.2 ± 4.8 |

No queen died. Winter stores hit zero in 32 of 48 colonies with seasons on,
against 5 of 48 without. With brood temperature on, seasons cost three times
as much as without it (−18 against −6 window ants). A likely cause: the
seasonal offset also shifts nest temperature, so brood sits further from its
optimum in winter and nurses make more trips. **Decision: seasons stay off by
default** (the bar was about −3 ants). Before trying again, measure a smaller
`seasonAmplitudeC` with brood temperature on, or keep brood development off the
seasonal offset.


**Diagnostic, 2026-12-15: the seasonal offset hurts through nest temperature.**
Same seeds and harness. A third arm, `nestflat` (`bench/seasons-ab.mjs`, a
bench-only patch of `Colony.broodTempAt`), keeps seasons on at the surface
but drops the seasonal term from the nest temperature that brood reads. Minus
off, n = 48:

| Metric | On (±8 °C) | Nestflat |
|---|---|---|
| finalAnts | −19.5 ± 4.5 | +0.1 ± 5.1 |
| winAnts | −18.2 ± 2.8 | −4.6 ± 3.5 |
| winFood | −355 ± 58 | −210 ± 73 |
| winterMinFood | −679 ± 74 | −651 ± 78 |
| predation deaths | −9.2 ± 4.8 | −3.9 ± 4.8 |

Winter stores hit zero in 31 of 48 colonies with nestflat (32 with on, 5 off),
and no queen died. About three quarters of the window-ant cost (−18 → −5)
comes from brood reading the seasonal nest temperature. The winter food
squeeze comes from the surface foraging cut and stays the same either way.
Nestflat is close to the −3 bar but not under it.

### Amplitude sweep and `broodSeasonalTemp` (v0.115.0, 2026-12-16)

`broodSeasonalTemp` (default `true`, so behaviour is unchanged) set to `false`
makes brood read the nest temperature without the yearly wave
(`broodNestTemperature` in `WorldClock.js`); the daily wave still applies.
The status-line brood reading uses the same function. At ±8 °C it reproduces
the nestflat arm exactly (seeds se1–se3 byte-identical). Same harness, seeds
se1–se24 × 2 colonies, 16,000 ticks; each arm minus off (n = 48). "Null" is
seasons on with `seasonAmplitudeC` 0.01: it only perturbs the run, so it
checks that the off baseline is not a lucky draw.

| Arm | winAnts | finalAnts | winFood | winterMinFood | Winter store hit 0 |
|---|---|---|---|---|---|
| Null (±0.01 °C) | +0.5 ± 3.5 | +0.3 ± 5.1 | +10 ± 74 | −38 ± 91 | 7/48 |
| ±8, brood seasonal | −18.2 ± 2.8 | −19.5 ± 4.5 | −355 ± 58 | −679 ± 74 | 32/48 |
| ±6, brood seasonal | −13.5 ± 3.0 | −6.5 ± 4.3 | −368 ± 69 | −593 ± 82 | 29/48 |
| ±4, brood seasonal | −12.4 ± 2.9 | −1.3 ± 4.6 | −263 ± 65 | −439 ± 83 | 17/48 |
| ±2, brood seasonal | −12.2 ± 3.2 | +1.2 ± 4.9 | −238 ± 57 | −39 ± 97 | 4/48 |
| ±8, `broodSeasonalTemp` false | −4.6 ± 3.5 | +0.1 ± 5.1 | −210 ± 73 | −651 ± 78 | 31/48 |
| **±6, `broodSeasonalTemp` false** | **−2.2 ± 2.7** | **+10.9 ± 4.1** | −96 ± 72 | −571 ± 81 | 26/48 |
| ±4, `broodSeasonalTemp` false | −5.6 ± 2.8 | +6.0 ± 4.6 | −180 ± 86 | −508 ± 100 | 19/48 |
| ±2, `broodSeasonalTemp` false | −15.0 ± 3.8 | −1.8 ± 5.0 | −167 ± 86 | −27 ± 108 | 3/48 |

Off: 248.3 window ants, winter store hit 0 in 5/48. No queen died in any arm;
starvation deaths stayed under 1 per colony everywhere.

**Reading.**
- The null arm sits on zero, so the costs are real, not a high baseline.
- With brood on the seasonal offset, shrinking the amplitude barely helps
  (−18 → −12 window ants from ±8 to ±2). The brood cost is not proportional
  to the size of the swing.
- With `broodSeasonalTemp` false, ±6 is the only arm under the −3 bar
  (−2.2 ± 2.7) and has the best final count (+10.9 ± 4.1). Its winter squeeze
  is still strong (26/48 colonies reach an empty store), but hunger rations
  cover it: starvation does not rise.
- The cost is **not monotone in amplitude**: with the switch off, ±2 costs
  more (−15) than ±4 (−5.6) or ±6 (−2.2), and ±2 costs about the same either
  way (brood sees little swing at ±2). Untested guess: a larger swing closes
  foraging at summer noon (heat), and the extra rest cuts losses (predation
  −6.7 at ±6 against −1.6 at ±2), while ±2 only lengthens winter closures.
- **Decision (2026-12-16, v0.116.0): seasons on by default** with
  `seasonAmplitudeC` 6 and `broodSeasonalTemp` false. Set `seasonsEnabled`
  false (or the Seasons toggle) for the old season-less game, and
  `broodSeasonalTemp` true to let brood feel the seasonal nest offset again.
- **Rerun at v0.116.0 (2026-12-16):** `bench/seasons-ab.mjs` `on` (new
  defaults) vs `off`, se1–se24 × 2 colonies, 16,000 ticks. Every one of the 48
  colony results is byte-identical to the earlier `buf6` and `off` runs, so the
  shipped defaults are exactly the tested arm: winAnts −2.2 ± 2.7, finalAnts
  +10.9 ± 4.1, winFood −96 ± 72, winterMinFood −571 ± 81, starvation +0.1 ± 0.2,
  predation −6.7 ± 4.8; winter stores hit 0 in 26/48 (5/48 with seasons off);
  no queen died.
