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
2. **The tick reaches the ants through the world.** `MicroPatchEngine.update`
   sets `world.clockTick = tick` before the colonies update. This is an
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

`dayNightEnabled` is **off** in v1. Turning it on by default needs an A/B
(below).

| Key | Default | Meaning |
|---|---|---|
| `dayNightEnabled` | false | Master switch. Off: the clock is not read by ants and the surface is not tinted. |
| `dayLengthTicks` | 3000 | One full day. Paired runs of 9,000–16,000 ticks see 3–5 days. |
| `surfaceTempMeanC` | 22 | Daily mean surface temperature. |
| `surfaceTempAmplitudeC` | 10 | Half the daily swing: 12 °C at midnight, 32 °C at noon. |
| `forageMinTempC` | 15 | Below this, foragers stay in or go home. |
| `forageMaxTempC` | 35 | Above this, the same. Not reached by the defaults. |

With these defaults the band closes while the temperature is under 15 °C,
which is about 25% of each day, centred on midnight. The behavior review's
guidance was a gentle swing (about ±30% activity), so the closed share is kept
near a quarter of the day rather than the half that a narrow 20–30 °C band
would give.

## What is deliberately left out of v1

- **Seasons.** A slow second cosine on the mean is a one-line extension of
  `surfaceTemperature`; leave it until v1 is measured.
- **Rest-bout length by time of day** (the review's second lever). Nurse rest
  bouts are a fixed 30 ticks in `roles.js`; scaling them changes brood care and
  needs its own A/B.
- **Nest temperature by depth** (P4, brood moved by temperature). The design
  hook is a `nestTemperature(tick, depth)` that damps the surface swing with
  depth toward the mean. P4 builds on this clock.
- **Rain and humidity.** Rain would close the band and wash trails; it needs a
  weather state, which means save data.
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
**`dayNightEnabled` stays off by default.** Before turning it on, run a balance
sweep, for example a narrower closed share (a lower `forageMinTempC`), a
longer day, or more food income while the surface is open.
