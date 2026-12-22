# Rain: the rest of the foraging temperature band (P3)

**Status:** v1 built 2026-12-22 (v0.120.0), off by default. The A/B has not been run.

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

**v1: rain stops foraging and washes scent.** Behind `rainEnabled`, off by
default until the A/B passes.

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
| `rainEnabled` | false | Master switch |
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

## A/B before turning it on

Seeds se1–se24, both colonies, 16,000 ticks, paired against rain off. Arms: v1;
closing only; washing only. Turn it on by default only if all of these hold for v1:

- window ants no worse than −3 (the bar used for seasons);
- starvation deaths up by less than 1 per colony, and no queen deaths;
- winter stores empty in at most 31 of 48 colonies (26 today).

`bench/seasons-ab.mjs` can run it; quote the JSON and use a loop, not `xargs`:

```bash
node bench/seasons-ab.mjs . se1 16000 on '{"rainEnabled":true}' rain
```

The control is `on '{}' dry`. Closing only is `"rainScentKeep":1`. Washing only
has no setting and needs a bench-only patch.

If it fails, try a lower chance per day before a shorter rain, since a short one
ends before the surface clears.

## Risks

- **Winter.** Stores already empty in about half of colonies, and winter is
  already the most closed season. This is the likeliest reason to fail.
- **Pheromone tuning.** The wash changes trail lifetime for a while. Record the
  result in `docs/pheromone-strategy.md`.
- **The seed must reach the clock.** `SimulationCore` hands it to the world
  (`weatherSeed`) on reset and load. Code that builds a `World` by hand gets an
  empty seed.
