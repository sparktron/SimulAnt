# Large prey with group transport (design, 2026-12-08)

Behavior review item 15. **v1 and v2 are built (v0.98.0). v3
(the A/B) passed on 2026-12-09; on by default since v0.99.0.** The numbers are starting values, not tuned ones.

## As built (v0.98.0)

"Drop beetle" (under "More actions", surface view) drops one at the last map
position. Where the code differs from, or adds to, the rules below:

- `largePreyEnabled` gates only natural spawning. A dropped beetle is always
  hauled.
- "Idle" means no new ground gained toward home, so it also ends a stuck haul.
  An unfound beetle breaks into pellets after the same 600 ticks.
- Dropping a second beetle replaces the first.
- The first holder lays the trail once per tile moved.
- The spawn interval is `largePreyIntervalTicks`.

Headless check, 12 seeds, dropped 30 tiles up from the black entrance after 600
ticks: all 12 reached it, in 122–456 ticks (median 193). This only shows the
haul works; it says nothing about the effect on the colony.

## What you would see

Now and then a dead beetle appears on the surface. A forager finds it, others
join, and once enough hold it they drag it slowly home. At the entrance they
cut it up and carry the pieces down.

## Drag it, or cut it up where it lies?

Cutting it up on the spot is much simpler, but it would look like the pellet
clusters the game already has. **Recommendation: drag it.** The shared haul is
the point of the feature.

## Rules (all local)

**The item.** One entity, not a `FoodPellet`: `{ id, x, y, pieces, colonyId,
holders, idleTicks }`. It has a one-tile footprint in the simulation and is
drawn larger.

**Spawning.** A new `LargePreySystem` with its own seeded stream
(`<seed>:large-prey`, as `AntLionSystem` does). At most one on the map, about
every 1,500 ticks, on open ground 30–60 tiles from a randomly chosen colony.
It is worth 15 pieces of 40 nutrition (600).

**Joining.** A surface forager that is empty-handed, not low on health and
within `foodVisionRadius` walks to the item in preference to pellets. When
adjacent it takes hold (`ant.haulingPreyId`, state `HAUL`). At most 6 holders,
all from the colony that took hold first.

**Hauling.** With 2 or more holders the item moves one tile every 8 / holders
ticks (2 holders: every 4 ticks). The step is chosen the way a food carrier
already steers home, from the first holder's position, so walls and entrances
need no new pathfinding. Holders move with it through `moveAntInGrid`.

**Trail.** Only the first holder lays the normal `toFood` deposit. No new
channel and no stronger trail: `docs/pheromone-strategy.md` shows that extra
recruitment and stickier trails both lose food.

**Letting go.** A holder drops out if it dies, is trapped, enters a duel or
becomes low on health. With fewer than 2 holders the item stops. After 600
idle ticks it breaks into ordinary pellets where it lies.

**Arrival.** Within 2 tiles of the entrance it breaks up. Each holder takes one
piece as a normal food load; the rest become surface pellets there. Nest
storage, nurses and the food ledger need no changes.

## Where the code goes

| Part | Change |
|---|---|
| `src/sim/systems/LargePreySystem.js` (new) | spawn, holders, movement, break-up, save/load |
| `src/sim/SimulationCore.js` | call it after `foodEconomySystem.update`; save, load, clear, eraser |
| `src/sim/ant.js`, `ant/decisions.js` | join; a hauling ant holds still like a duelling one |
| `src/render/SurfaceRenderer.js` | beetle sprite |
| `src/ui/params.js` | `largePreyEnabled`, interval, pieces, min and max holders, idle limit |

`TickScheduler` and its phase order do not change. Saves gain optional fields,
so old saves still load (MINOR version).

## Risks

- **Food economy.** One item (600) is small beside one ordinary food drop
  (about 98 pellets, 3,900). The bigger risk is the 6 foragers it ties up.
- **Chaotic comparisons.** A separate spawn stream keeps runs with the feature
  off identical to today, but any run with it on diverges, so compare means
  over many seeds.
- **Stuck hauls** behind walls or water. The idle limit bounds the damage.
- **Ant lions** on the route can take holders. That is acceptable.

## Build order

1. **v1:** spawn, render, save/load and break-up, off by default, plus a debug
   button that drops one at the cursor.
2. **v2:** joining and hauling. Check by eye in the browser.
3. **v3:** A/B, then turn it on by default if it passes.

Tests: no movement with one holder; speed rises with holders; a dead or
duelling holder lets go; the ant grid stays correct; arrival yields exactly 15
pieces; save/load mid-haul; same seed gives the same run; feature off matches
the replay baseline.

## Pass criteria for v3

24 seeds, 16,000 ticks, on against off:

- at least 60% of spawned items reach an entrance;
- ants and mean food store not worse by more than 2 SE;
- no queen deaths and starvation under 1 per colony;
- holder counts never exceed the cap.

## v3 result (2026-12-09, v0.98.0): passes

Harness `bench/large-prey-ab.mjs`, seeds `ab1`..`ab24`, 16,000 ticks, window
8,001–16,000, both colonies averaged per seed, ± SE over 24 seeds, paired
(on minus off). Raw rows: `bench/results/large-prey-ab-2026-12-09.csv`.
Not pre-registered beyond the criteria below; the harness was smoke-tested on
one non-experiment seed.

| measure | off | on | diff |
|---|---|---|---|
| window ants | 226.9 | 229.6 | +2.7 ± 2.5 |
| final ants | 215.5 | 213.1 | −2.4 ± 4.7 |
| window mean store | 1816 | 1814 | −2 ± 106 |
| window min store | 31 | 87 | +57 ± 46 |
| starvation deaths per colony | 0.33 | 0.31 | −0.02 ± 0.10 |

- 215 beetles spawned (about 9 per run). Of the 211 that finished, 201 (95%)
  reached an entrance and 10 broke up where they lay; 4 were still on the map.
- Holders never exceeded 6. No queen deaths in either arm.
- Every criterion holds; the effect on ants and food is within noise. One item
  is small beside the food economy, as predicted.
- "Reached an entrance" is judged by the last position seen (within 4 tiles of
  the owning colony's nearest entrance).

## Left out of v1

Live prey that fights back, a tug-of-war between colonies, soldiers guarding
the haul, and more than one item at a time.

## Decisions for you

1. Drag home (recommended) or cut up on the spot?
2. On by default once it passes (recommended), or a toggle that stays off?

## Caterpillar (v0.100.0)

A second kind of large prey. `item.kind` is `'beetle'` or `'caterpillar'`
(`PREY_KINDS` in `LargePreySystem.js`); saves without a kind load as beetles.

| | Beetle | Caterpillar |
|---|---|---|
| Pieces | 15 (`largePreyPieces`) | 8 (`largePreyCaterpillarPieces`) |
| Haul | 8 ticks per tile per holder | 5 ticks per tile per holder |
| Natural spawns | ~60% | ~40% (drawn from the system's own RNG after placement) |
| Button | Drop beetle | Drop caterpillar |

Re-run of the 24-seed A/B (16,000 ticks, same harness) with caterpillars in the
mix, on vs the original off arm: ants +1.8 ± 2.9, food +79 ± 107, starvation
deaths +0.04 ± 0.12, no queen deaths; 215 items spawned, 202 delivered, 11 broke
up, 2 still out at the end. Still no measurable effect. The 360-tick replay
baseline is unchanged (no spawn happens that early).

## Living beetles and caterpillars (v0.103.0)

Beetles and caterpillars are alive until ants drag them home: with no holders
they wander one tile every 14 (beetle) or 9 (caterpillar) ticks along a gently
turning heading, bumping to a new heading at water or walls. They no longer
break up by themselves while unheld; the idle-limit break-up applies only to a
held item that is going nowhere. A spider corpse stays put.

## Spider (v0.101.0, on by default since v0.102.0)

A large predator, and the first thing in the sim that hunts ants. Code:
`src/sim/systems/PredatorSystem.js` (the animal), `joinSpiderFight` in
`src/sim/ant/decisions.js` (the ants' side). Its corpse reuses this document's
machinery as a third large-prey kind (`PREY_KINDS.spider`).

### Behaviour

- One spider at a time, spawned on open ground 30–60 tiles from the nests
  about every 4,000 ticks while none is out (`spiderIntervalTicks`, own seeded
  stream). The Drop spider button puts one at the cursor, replacing any spider
  already out.
- **Lurk:** it sits still almost all the time (a one-tile wander about once per
  250 ticks, within 6 tiles of home).
- **Chase:** an untrapped surface ant within 8 tiles (`spiderSightRadius`)
  makes it run at 2 tiles per tick (`spiderChaseSpeed`), twice an ant's speed.
  It gives up after about 40 ticks without sight of its target.
- **Bite and eat:** an adjacent ant is bitten dead (fighters first, counted as
  a predation death), then the spider spends `spiderEatTicks` (150, was 20
  until v0.103.0) eating. It cannot bite or chase meanwhile.
- Health 120 (`spiderHealth`). It regenerates 0.1 per tick when no ant is in
  contact.

### The quorum fight rule

Ants stay purely local: each forager decides alone, using a head count the
spider publishes (`spider.crowd[colonyId]`, ants of that colony within sight).

- A forager joins only if at least 5 nestmates are near (`spiderQuorum`).
  Once the spider is hurt the bar drops to 2, so a fight that is going well
  does not collapse as ants die.
- A forager in contact with the spider keeps fighting; otherwise it moves in.
  Low-health ants never join.
- Each ant in contact does 0.4 damage per tick; the spider kills one ant per
  bite cycle (about 20 ticks).
- Measured fights: a handful of ants loses; 6 win narrowly; 8 lose; 12 win
  losing about 2. So it takes roughly a dozen.

### Eating alarm (v0.103.0)

While eating, or whenever an ant is fighting it, the spider throws danger
pheromone (radius 5, every tick) and holds `spider.alarm` up for 40 ticks.

- **Soldiers** within `spiderAlertRadius` (24) of an alarmed spider run to it
  and attack, with no quorum. A soldier's bite does double damage. Low-health
  soldiers stay out.
- **Workers** near an alarmed spider, with fewer than the quorum of nestmates in
  sight, back away from it (state PANIC); the danger scent also steers them off.
  With a quorum, the old fight rule applies.
- Effect (same 24 seeds, 16,000 ticks): spider-caused predation deaths fell from
  +29.7 ± 3.7 to +6.6 ± 3.4 per colony versus no spiders; ants, food and queen
  survival still unchanged within noise (ants +1.8 ± 2.9); 60 spawned, 52 felled.

### The corpse

At 0 health the spider becomes large prey where it fell: 30 pieces
(`spiderPieces`), 14 ticks per tile per holder, at least 3 holders. The save
allows up to 4 large-prey items so a corpse can sit beside a beetle.

### A/B result (v0.102.0)

`bench/spider-ab.mjs`: 24 seeds, 16,000 ticks, window 8,001–16,000, spiders on
vs off, paired differences ± SE. Ants +0.7 ± 3.0, final ants +3.8 ± 4.2, food
+166 ± 106, min food +60 ± 44, starvation deaths +0.5 ± 0.5 per colony, queen
deaths 0 in both arms. Predation deaths +29.7 ± 3.7 per colony (the bites).
69 spiders spawned, 66 felled, 3 still out. No measurable harm.

Not tested: spiders against a colony under famine, several spiders at once,
and the spider's effect on the rival colony alone.
