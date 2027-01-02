# Larvae-only feeding and exclusive food contacts: A/B

**Status:** decided 2027-01-02: both stay off by default. The plan below was
written 2027-01-01, after a 3-seed pilot and before the A/B runs.

Both switches came from the [mechanics review](2026-12-23-mechanics-review.md)
and are off by default:

- `larvalOnlyFeeding`: eggs and pupae need no meals; stage 2 and 3 larvae eat twice
  as fast, so the total per ant is the same.
- `exclusiveFoodContacts`: an ant shares food with at most one other ant per tick,
  and not while fighting, trapped, hauling, holding or cooling down.

Both are more realistic than the default, so the question is whether they do harm.

## Pilot (seeds p1–p3 × 2 colonies, 12,000 ticks, v0.123.2)

Only to check that the switches act; too small to judge outcomes. Ranges over
the 6 colonies:

| | default | larvae-only | exclusive |
|---|---|---|---|
| food passed between ants | 5,946–7,330 | 5,781–7,632 | 1,039–1,376 |
| eggs recycled for food | 1–14 | 3–49 | 0–7 |
| brood starved | 0–25 | 0–10 | 0–3 |

## Plan

`bench/larval-feedback-ab.mjs`, seeds ab1–ab24 × 2 colonies, 16,000 ticks, window =
second half, defaults otherwise. Arms: `base`, `larval`, `exclusive`, `both`.
Differences are paired with `base` by seed; SE is over the 24 seed means.

An arm passes if all hold:

- mean window store no more than 10% below `base`;
- window ants no more than 3 below `base`;
- ants born in the window no more than 5% below `base`;
- share of the window with an empty store, predation deaths and combat deaths not
  higher by more than 2 SE each;
- starvation deaths at most 1 per colony above `base`, and no extra queen deaths.

A passing arm is run again on unused seeds fc1–fc24 with its own `base`, and becomes
the default only if it passes there too. If both rules pass alone, both go on only if
`both` passes on both seed sets; otherwise the one with more window ants on the
second set goes on.

## Results (v0.123.2, 24 seeds × 2 colonies × 4 arms)

Mean per colony for `base`, then paired differences ± SE by seed. Bold fails the
plan's limit. Data: `bench/results/feeding-rules-ab-2027-01-02.csv`.

| | `base` | `larval` | `exclusive` | `both` |
|---|---|---|---|---|
| window store | 3,584 | −355 ± 148 (−9.9%) | **−427 ± 90 (−11.9%)** | **−539 ± 143 (−15.0%)** |
| window ants | 256.6 | +3.5 ± 3.7 | **−6.1 ± 2.3** | −2.6 ± 3.2 |
| ants born in window | 351.3 | +5.3 ± 5.3 (+1.5%) | −3.5 ± 3.3 (−1.0%) | −4.1 ± 5.4 (−1.2%) |
| empty-store share | 0.0078 | +0.0069 ± 0.0042 | +0.0011 ± 0.0027 | **+0.0084 ± 0.0038** |
| predation deaths | 52.0 | +0.9 ± 3.7 | −2.9 ± 2.9 | −2.7 ± 3.7 |
| combat deaths | 204.2 | **+21.5 ± 6.5** | **+17.3 ± 7.1** | **+22.2 ± 8.0** |
| starvation deaths | 0.27 | +0.15 ± 0.15 | +0.52 ± 0.47 | +0.04 ± 0.17 |
| queens lost | 0 | 0 | 0 | 0 |
| colonies ever empty in window | 19/48 | 25/48 | 22/48 | 29/48 |

**Decision: both stay off.** Every arm fails, so the second seed set was not run.
`larval` fails only on combat deaths, with the store at the edge of its limit.
No arm collapses a colony (fewest final ants 187, `base` 205), so both remain
usable as experiments.

## Limits

- Why combat deaths rise in all three arms was not traced. It is the reason
  `larval` fails, so trace it before trying that rule again.
- Mode switching during a game, and brood trips, were not measured.
