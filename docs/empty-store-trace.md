# Why food stores run empty (2026-12-31)

Tool: `bench/store-flow.mjs`, which logs every load, meal, brood ration and queen
ration per 100 ticks. Runs: v0.122.1, `ab1`..`ab24` × 16,000 ticks, 48 colonies.
"Empty" means at most 0.5 food on any tick, so counts are higher than in
`seasons-ab.mjs`, which samples every 25 ticks. Window = ticks 8,001–16,000.

## What happens

- 47 of 48 colonies empty at some point: 44 by tick 3,500, 36 in the window.
- Of 88 empty spells after tick 3,500, 77 follow a surface closure (cold, heat or
  rain) of at least 200 of roughly the previous 600 ticks. 58 are in winter, mostly at
  the end of the night.
- With the surface shut, a colony eats about 2.7 food per ant per 100 ticks. A
  winter night plus the walk back out lasts 400–500 ticks: 11–13 per ant.
- Foragers rested at `foragerRestStoreRatio` 2 × the target of 5 per ant = 10 per
  ant. The value dates from v0.71.0, before day/night, seasons and rain.
- Food per ant before a winter night against emptying that night: under 12,
  27 of 79; 12–18, 9 of 83; 18 or more, 0 of 30.
- Young colonies start with about 1,900 food and most foragers rest until about
  500 is left. Midday heat then shuts the surface near ticks 1,500 and 2,500.

## Test

Rule set before the runs: adopt the lowest threshold that clearly cuts empty
stores with no drop in ants, or rise in starvation or predation deaths, beyond
2 SE. `open` is a diagnostic: the surface never closes. Paired difference from
base ± SE, by seed; deaths are per colony over the whole run.

| Metric | Base (2) | Surface always open | Ratio 3 | Ratio 4 |
|---|---|---|---|---|
| Colonies empty in window, % | 75.0 | −6.2 ± 11.0 | **−33.3 ± 11.5** | −43.8 ± 10.1 |
| Empty ticks in window | 143.5 | −88.0 ± 25.2 | −78.4 ± 28.7 | −85.3 ± 32.0 |
| Colonies empty by tick 3,500, % | 91.7 | −66.7 ± 8.3 | −4.2 ± 6.7 | −12.5 ± 7.5 |
| Window ants | 255.7 | −28.9 ± 3.0 | +1.0 ± 2.5 | −0.3 ± 3.2 |
| Final ants | 244.9 | −36.0 ± 6.3 | +9.5 ± 3.9 | −3.2 ± 4.9 |
| Window store | 2,701 | −683 ± 115 | +882 ± 112 | +1,181 ± 140 |
| Starvation deaths | 0.3 | +0.2 ± 0.1 | −0.1 ± 0.2 | −0.1 ± 0.2 |
| Predation deaths | 46.4 | +19.1 ± 2.6 | +5.7 ± 3.6 | +5.1 ± 2.8 |
| Combat deaths | 193.7 | +71.8 ± 5.1 | +10.5 ± 6.3 | +26.4 ± 6.9 |

**Decision: 3 is the default since v0.123.0.** 4 also passes but is the higher
value, and its extra combat deaths are beyond 2 SE.

## Limits

- Closures explain the early empties. In the window, `open` cut empty time by 61%
  but not the share of colonies that ever empty. It also raised fighting and lowered
  the mean store, so it does not isolate the closure.
- Ratio 3 does not fix the early empties.
- 42% of colonies still empty at some point in the window.
- Saved games keep the ratio stored in them.
