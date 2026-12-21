# Larval feedback on the queen's egg rate (P1)

**Status:** on by default since v0.118.0 with the `swing` settings (floor 0.6,
boost 0.2). Added in v0.117.0 behind `queenLarvalFeedback`.

## Idea

In fire ants, late larvae stimulate the queen to lay, and workers that tend the
larvae carry the stimulus to her. Before v0.117.0 laying depended only on the
queen's health and fedness, the food store and nest space.

## Mechanism (local, no brood count)

1. A nurse that feeds a stage-3 larva (the last larval stage before the pupa)
   holds a cue for 200 ticks.
2. If she comes within 1.5 tiles of the queen in that time (the distance used
   for feeding the queen), she passes it on once: `queen.larvalCue` rises by
   `queenLarvalCueDose` (0.1), up to 1.
3. The queen's cue fades with a time constant of `queenLarvalCueTicks` (200).
4. Laying speed is multiplied by a value running from `queenLarvalFloor` (no
   cue) to 1 + `queenLarvalBoost` (full cue).

Nurses do not make trips for this; the cue rides on their normal movement. It
draws no RNG, and both the nurse's and the queen's cue are saved. A new queen
starts with no cue. The food-store brake on laying still applies on top.

## Calibration (exploratory, before the A/B)

- At v0.116.0 (seeds se1, se2) a colony makes about 60 stage-3 feedings per
  1,000 ticks, and a nurse who made one within 100 ticks is within 1.5 tiles of
  the queen on about 27% of ticks. So the contact rule is workable.
- Dose, on scratch seeds cal1 and cal2: 0.25 gives a mean cue of 0.85 (nearly
  saturated), 0.15 gives 0.82, 0.1 gives 0.66 with SD 0.21. 0.1 keeps range.
- With the switch off, both seeds match v0.116.0 exactly.

## A/B plan (written before any A/B run)

`bench/larval-feedback-ab.mjs`, seeds lf1–lf24 × 2 colonies, 16,000 ticks,
window = second half, defaults otherwise (seasons on). Paired against `off`,
with standard errors over the 24 seed means.

| arm | setting | laying speed at the calibrated cue |
|---|---|---|
| `off` | default | 1 |
| `raise` | floor 1, boost 0.33 | about 1.21 |
| `swing` | floor 0.6, boost 0.2 | about 1.0, so it only shifts timing |
| `flat17` | feedback off, `queenEggTicks` 17 | 1.18 always, a control |

An arm passes if all hold:

- mean window store no more than 10% below `off` (the bar that rejected
  `queenEggTicks` 15);
- window ants no more than 3 below `off`;
- share of the window with an empty store not higher by more than 2 SE;
- starvation deaths at most 1 per colony above `off`, and no extra queen deaths.

`raise` against `flat17` shows whether the signal does more than a plain faster
queen.

## A/B results (v0.117.0 code, 24 seeds × 2 colonies × 4 arms)

Window means per colony, and paired differences from `off` ± SE:

| | `off` | `raise` | `swing` | `flat17` |
|---|---|---|---|---|
| window ants | 242.7 | +29.7 ± 3.4 | +4.4 ± 3.0 | +27.0 ± 3.7 |
| final ants | 229.0 | +30.7 ± 4.6 | +12.5 ± 4.3 | +29.0 ± 5.2 |
| window store | 2,426 | −235 ± 90 (−9.7%) | +104 ± 91 (+4.3%) | −81 ± 120 (−3.3%) |
| empty-store share | 0.0143 | +0.0132 ± 0.0065 (2.02 SE) | −0.0028 ± 0.0033 | +0.0108 ± 0.0048 (2.25 SE) |
| colonies ever empty in the window | 26/48 | 38/48 | 26/48 | 40/48 |
| starvation deaths | 0.92 | −0.42 ± 0.52 | −0.21 ± 0.18 | −0.69 ± 0.57 |
| eggs laid in the window | 339 | +33.8 ± 5.6 | +3.4 ± 3.9 | +29.1 ± 4.7 |
| combat deaths | 209 | +44 ± 7 | −4 ± 5 | +29 ± 6 |
| predation deaths | 48 | +2.5 ± 2.1 | +6.9 ± 3.1 | +6.8 ± 3.0 |
| mean cue (SD) | – | 0.69 (0.20) | 0.66 (0.20) | – |

No queen died in any arm.

**By the rule:**

| check | `raise` | `swing` |
|---|---|---|
| store no more than 10% lower | pass, barely | pass |
| window ants at least −3 | pass | pass |
| empty share up by at most 2 SE | **fail**, barely | pass |
| starvation and queen deaths | pass | pass |

`swing` is the only feedback arm that passes, so it is the default. The control
`flat17` fails the empty-store check too.

**What it means:**

- `raise` is close to a plain faster queen: against `flat17`, +2.6 ± 4.3 window
  ants and −154 ± 84 store. The extra ants come from laying more, not from the
  signal, and they run the winter store empty in more colonies.
- `swing` lays about as many eggs as `off` but ties laying to larvae and nurses.
  Its ant and store gains are small (1.5 and 1.1 SE in the window). The final-ant
  gain (2.9 SE) was not a rule check, so read it as a hint. The case for it is
  that it adds the behaviour at no measured cost to ants or stores.
- Not explained: predation deaths rise by 6.9 ± 3.1 per colony with `swing`,
  and by about as much with `flat17`.

The switch and settings can be changed in config; the four numbers are in the
Params panel under Queen (advanced).
