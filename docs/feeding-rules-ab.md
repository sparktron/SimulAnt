# Larvae-only feeding and exclusive food contacts: A/B

**Status:** plan written 2027-01-01, before the A/B runs and after a 3-seed pilot.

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
