# Rain: the rest of the foraging temperature band (P3)

**Status:** v1 built 2026-12-22 (v0.120.0). It passed its A/B and is on by
default since v0.121.0 (2026-12-23).

## Idea

Real ants forage only inside a temperature band, and rain stops them. In SimAnt,
rain also washes away trail and alarm scent and floods the lower nest
(`docs/original-simant-notes.md`, sections 5, 6 and 9b).

## What the code did before v1

**The temperature half of P3 is done.** `isForagingWeather` in
`src/sim/WorldClock.js` is true from 13 to 35 °C. Outside that, unladen foragers
rest in the nest or walk home (`RETURN_NEST_COLD`). Ants with food, holding prey
or fighting a spider carry on. It is on by default, and its balance sweep is in
`docs/day-night-temperature-design.md`.

**It already closes the surface for 23% of the year** at default settings
(computed from the clock, 8,000-tick year):

| Season | Closed | Why |
|---|---|---|
| Spring | 15% | cold nights |
| Summer | 23% | noon heat, up to 37.5 °C |
| Autumn | 15% | cold nights |
| Winter | 38% | cold nights, up to about 400 ticks each |

In one 16,000-tick run (seed se1, both colonies together), 110–130 unladen workers
were on the surface while it was open and 22–46 while it was closed.

**There was no rain, or any other weather, in `src/`.** That was all P3 had left.

## Trial of rain

A throwaway script drove the real simulation with one 150-tick rain a day. Rain
closed the band. One arm also cut all surface scent by 5% per tick. Seeds
se1–se4, 5,000 ticks, averaged over the 11 rains per arm that fell while the
temperature band was open:

| Ticks into the rain | Unladen workers outside: no wash | with wash | Food-trail tiles: no wash | with wash |
|---|---|---|---|---|
| 0 | 60 | 50 | 816 | 661 |
| 25 | 31 | 28 | 826 | 387 |
| 50 | 20 | 19 | 822 | 167 |
| 100 | 7 | 8 | 640 | 62 |
| 125 | 3 | 3 | 513 | 48 |

- **Washing the scent does not strand ants.** This was the main worry, because
  unladen ants have only a weak pull toward the entrance without it. They got
  home equally fast in both arms.
- **Short showers would not read as rain.** The surface takes about 100 ticks to
  clear, so a rain needs to last longer than that.
- **Without a wash the trails outlast the rain**, so the wash is what makes
  foragers search again afterwards.

These are young colonies and few rains. The trial says nothing about balance.

## v1 as built

The schedule is in `src/sim/WorldClock.js` (`rainStartTick`, `isRaining`).
`TickScheduler` sets `world.raining` each tick next to `clockTick`, and
`World.updatePheromones` does the wash after the normal scent step.

**v1: rain stops foraging and washes scent.** Behind `rainEnabled`, on by
default since v0.121.0.

- **When it rains** is a pure function of seed, day and config: about one day in
  three has one 150-tick rain, starting at a random time. Each day's draw uses its
  own `SeededRng` (`<seed>:weather:<day>`), so the simulation's RNG stream is
  untouched and there is nothing new to save. The first day is always dry. Rain
  adds at most 5 points to the 23% already closed, less where it falls in a closure.
- **Ants:** rain makes `isForagingWeather` false, so every existing rule and
  exception applies as it does at night. Like seasons, it needs day/night on.
- **Scent:** each rainy tick multiplies the surface part of every scent channel,
  for both colonies, by 0.95. Nest scent is not touched. This goes inside
  `updatePheromones`, so the tick order does not change.
- **Player view:** rain streaks and a slight grey shade on the surface, "rain" in
  the status line, and a RAIN toggle under World.

| Key | Default | Meaning |
|---|---|---|
| `rainEnabled` | true | Master switch |
| `rainChancePerDay` | 0.33 | Chance that a day has a rain |
| `rainLengthTicks` | 150 | Length of a rain |
| `rainScentKeep` | 0.95 | Share of surface scent left after each rainy tick |

**Not in v1:**

- **Flooding the lower nest.** Brood and queen would have to move up or drown. It
  is the most dramatic part of SimAnt's rain, but needs water in the nest and new
  evacuation behaviour, so it should be its own item.
- Rain cooling the air, humidity, seasonal rain, and effects on spiders or prey.

## Tests

In `test/rain.test.mjs`, plus the drawing in `test/surface-renderer.test.mjs`:

- The schedule is the same for the same seed, differs between seeds, and matches
  the configured chance and length.
- In rain an unladen forager in the nest stays in, one outside walks home, and a
  carrier finishes its trip.
- Surface scent falls in both colonies; nest scent evolves as without rain.
- A save made during a rain replays the same as the run it came from.
- With `rainEnabled` false, the replay hash in `test/simulation-core.test.mjs` is
  unchanged.

## A/B rule, set before the run

Seeds se1–se24, both colonies, 16,000 ticks, paired against rain off. Arms: v1;
closing only; washing only. Turn it on by default only if all of these hold for v1:

- window ants no worse than −3 (the bar used for seasons);
- starvation deaths up by less than 1 per colony, and no queen deaths;
- winter stores empty in at most 31 of 48 colonies (26 today).

`bench/seasons-ab.mjs` can run it; quote the JSON and use a loop, not `xargs`:

```bash
node bench/seasons-ab.mjs . se1 16000 on '{"rainEnabled":true}' rain
node bench/seasons-ab.mjs . se1 16000 on '{"rainEnabled":false}' dry
node bench/seasons-ab.mjs . se1 16000 on '{"rainEnabled":true,"rainScentKeep":1}' close
node bench/seasons-ab.mjs . se1 16000 washonly '{"rainEnabled":false}' wash
```

## A/B results (v0.120.0 code, 24 seeds × 2 colonies × 4 arms)

Means per colony over the second half of the run, and paired differences from
`dry` ± SE over the 24 seed means:

| | `dry` | `rain` (v1) | `close` | `wash` |
|---|---|---|---|---|
| window ants | 250.1 | +1.5 ± 3.7 | +0.2 ± 3.5 | +2.4 ± 2.4 |
| final ants | 239.4 | +2.6 ± 5.8 | +2.0 ± 6.3 | +8.6 ± 4.5 |
| window store | 2,550 | +228 ± 81 (+8.9%) | −2 ± 98 | +235 ± 90 (+9.2%) |
| starvation deaths | 0.62 | −0.27 ± 0.26 | −0.23 ± 0.23 | −0.35 ± 0.18 |
| predation deaths | 49.0 | +0.1 ± 3.4 | +2.6 ± 3.3 | −0.2 ± 2.8 |
| colonies ever empty in the window | 28/48 | 28/48 | 29/48 | 26/48 |
| colonies empty in any winter of the run | 30/48 | 31/48 | 28/48 | 27/48 |
| queen deaths | 0 | 0 | 0 | 0 |

| Check for v1 | Result |
|---|---|
| window ants no worse than −3 | pass, +1.5 (the SE of 3.7 does not exclude a loss of 3) |
| starvation up by less than 1 per colony | pass, −0.27 |
| no queen deaths | pass |
| empty stores in at most 31 of 48 | pass, 28 |

- **Empty stores** were counted over the window, as the 26 in the rule was; this
  was fixed before the results were seen. Counted over winter only, v1 is at 31,
  exactly the limit, against 30 dry. The dry arm gave 28 here, not 26; the
  difference between the two benches was not traced.
- **Rain costs little because it adds little closure.** It rained 4.0% of the
  time, and the surface was closed 26.1% of the time instead of 23.0%.
- **The bigger store comes from the wash, not the closure.** `wash` alone gives
  the same gain and `close` none. Why is untested; a guess is that fresh searching
  replaces trails to used-up food.
- With rain off, results were identical to the commit before rain (seeds se1–se4).

## Risks

- **Winter.** Stores already empty in about half of colonies, and winter is
  already the most closed season. The A/B showed no clear change.
- **Pheromone tuning.** The wash changes trail lifetime for a while. The
  result is in `docs/pheromone-strategy.md`.
- **The seed must reach the clock.** `SimulationCore` hands it to the world
  (`weatherSeed`) on reset and load. Code that builds a `World` by hand gets an
  empty seed.
