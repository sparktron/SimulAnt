# Open Items / TODO Plan

Open work only, checked against `master` at **v0.123.3** on 2027-01-02. Finished
items and closed roadmaps are in [completed-items.md](completed-items.md).
Measured numbers keep the release they were measured at.

## Open questions and pending decisions

Things measured but not decided, and questions raised by experiments but not
yet tested. Move an entry out when it is decided or answered.

### Decisions waiting on the user

None.

### Open questions (not yet tested)

- Why do most young colonies still empty their store around ticks 1,000–3,000?
  Midday heat is the trigger; a higher rest threshold barely helps
  ([empty-store trace](empty-store-trace.md)).
- By what route do group attacks lower the food store? The store emptying is
  traced to v0.95.0 and v0.96.0 combat changes, but headcount does not explain
  all of it (`docs/queen-egg-rate-experiment.md`).
- Why do larvae-only feeding and exclusive food contacts both raise combat deaths
  by 8–11% ([feeding-rules A/B](feeding-rules-ab.md))?
- Is there a better laying interval between 10 and 15 (e.g. 12)?
- Does food value per pellet (E5) still matter, now that food does not limit
  population? Probably changes stores, not ant counts.
- Long-run (30,000-tick) effect of the 0.65 courier threshold, and whether a
  threshold above 0.65 adds anything.
- Worker heir restore: 1.0 hunger (the breeder setting) or other health
  levels were not tested.
- Do queens die under stress (famine, raids)? The natural census found none
  in normal runs.

### Decided: not adopted

- **Larvae-only feeding and exclusive food contacts as defaults (decided
  2027-01-02): keep both off.** On v0.123.2 (ab1..ab24 × 16,000 ticks) each raised
  combat deaths 8–11% and lowered the mean store 10–12%; together −15%
  ([feeding-rules A/B](feeding-rules-ab.md)).
- **`queenEggTicks` 15 as default (decided 2026-12-08): keep 20.** On v0.97.1
  (ab1..ab24 × 16,000 ticks) 15 gave +27.4 ± 3.2 window ants but only
  +6.7 ± 7.1 final ants, cut the mean store 22% (fails the food test) and
  raised eggs only 6% (`docs/queen-egg-rate-experiment.md`).
- **Rest-bout variant M (decided 2026-12-08).** On v0.97.1 (48 seeds) it cut
  clumping 0.051 → 0.045 but raised the hungry-larva share 0.200 → 0.207,
  failing the no-harm test (`docs/nest-chores-experiment.md`).

## Possible next work

Nothing is in progress or approved. Each behavior change needs a test, and
anything that moves population needs an A/B; the review items also need a design
note first.

### Speed

- **Speed work after v0.84.2 — optional.** Next candidate: rebuild a nest
  destination field only as far as the walk needs (bounded or resumable
  BFS). About 4,300 full rebuilds per 5,000 ticks miss the cache, 66% from
  diggers whose dig front moves one tile at a time. Expected ~1% with
  identical outcomes. Diffusion and `moveByPheromone` are already optimised.
- **High-population performance — measured in v0.123.2.** Cost grows in
  proportion to the ants (~6 µs per ant per tick) and no single line is above
  4%, so more speed would need a structural change. See
  [performance profile](perf-profile-2026-06-02.md).

### Large prey (behavior review item 15)

- [ ] Several spiders at once, prey during a famine, and a spider difficulty
  setting. The rest is on by default ([design](large-prey-design.md)).

### Behavior review items 16 and 17

From [the 2026-12-06 review](2026-12-06-behavior-review.md).

- [ ] **16. Nuptial flights for breeders.** Changes what the breeder caste means,
  so it needs the user's call.
- [ ] **17. Forager-to-nest handoff at the entrance.** Changes foraging
  throughput, so bench it. Related to P5 below.

### Real-ant candidates

From section 9b of [the SimAnt notes](original-simant-notes.md). P1–P4 are built
and on by default; these parts are left.

- [ ] **P2 v2: minim size matters.** Let size affect upkeep, carrying, health and
  fighting, behind a switch, with an A/B that covers the early game
  ([design](minim-workers-design.md)).
- [ ] **P3: flooding.** Rain floods the lower nest ([design](rain-design.md)).
- [ ] **P5: trophallaxis as the only food distribution channel.** Adults mainly
  eat from the nest store today. Replacing that rewires the tuned food economy
  and risks starvation for little visible gain. Two smaller steps toward real
  feeding already failed their A/B ([feeding rules](feeding-rules-ab.md)). Do
  last, if at all.

## Reference reading (optional)

- [ ] Read the sim-relevant SimAnt manual pages still unread and add them to
  `docs/original-simant-notes.md`: pp. 105–106, 108–110, 114–118, 123–125,
  129–131 and 135–140 (friends and enemies).
