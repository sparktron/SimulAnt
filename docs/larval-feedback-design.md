# Larval feedback on the queen's egg rate (P1)

**Status:** v0.117.0, off by default (`queenLarvalFeedback`). A/B below.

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
