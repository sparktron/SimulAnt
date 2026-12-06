# Ant behavior realism review — 2026-12-06 (v0.84.2)

Scope: the ant decision logic in `src/sim/`, reviewed for how real the colony
*feels* to someone watching it, with gameplay kept intact. No code was changed.
This file is a list of suggestions in priority order. It is not a bug list:
the 2026-11-11 review's bugs are all fixed.

## How this was checked

- Read `ant.js`, `ant/decisions.js`, `ant/roles.js`, `ant/vitals.js`,
  `ant/constants.js`, `colony.js` (update loop, brood, queen, couriers,
  succession, trophallaxis, dig fronts), `CombatSystem.js`, `AntLionSystem.js`,
  the dirt and mound path in `SimulationCore.js`, the combat-alarm and danger
  code in `world.js`, and the defaults in `main.js`.
- Checked every suggestion against the "What FAILED — do NOT retry" table in
  `docs/pheromone-strategy.md` and the settled items in
  `docs/open-items-todo.md`.
- Nothing was run. No benches or browser checks were done for this review, so
  the gameplay notes are judgment, not measurement.

## What already feels right

These behaviors already match real ants well. Leave them alone:

- **Age polyethism:** young workers nurse, then dig, then forage
  (`workerFocusFor`). Brood reversion pulls older workers back when larvae
  starve.
- **Foraging:** searchers use a correlated random walk. Returners lay a trail
  scaled by distance, and the depletion-reactive harvest field fades trails to
  exhausted sources.
- **Brood:** larvae sit on real tiles and are fed by nurses carrying rations.
  Starving early brood is culled (oophagy).
- **Idle workers:** idle rest bouts and resting while the store is full give
  the colony the large share of inactive workers that real nests have.
- **Wounded ants** go home to heal.
- **Antlions** leave danger scent around their pits.

## Summary

Most of what still looks artificial falls into three areas:

1. **Some things are decided centrally or happen by teleport.** This breaks the
   "purely local" rule in `AGENTS.md`:
   - Queen couriers are picked colony-wide.
   - A worker heir can be any ant, even one on the surface.
   - Brood and the queen snap back onto chamber tiles.
2. **Nothing shows what happens to the dead and the dirt.**
   - Corpses are buried inside the nest instead of carried out to a refuse
     pile.
   - Mound growth is credited when dirt is dug, not where diggers drop it.
   - Antlion kills are instant.
3. **Combat is a string of 1v1 duels that start on a random timer.**
   - Workers ignore alarms.
   - Battle sites leave no scent.
   - Raids don't grow out of encounters.

The foraging loop itself sits at the discovery ceiling (see
`pheromone-strategy.md`), so nothing below touches searcher steering or trail
strength.

## Tier 1 — visible realism, small and low-risk

**Status: done (v0.85.0 to v0.89.0).** One release per item: 1 → v0.85.0,
2 → v0.86.0, 3 → v0.87.0, 4 and 5 → v0.88.0, 6 → v0.89.0.

These items barely touch the economy. Each needs a test and a screenshot, not
a bench.

### 1. Carry the dead outside to a refuse pile (necrophoresis)

- **Real ants:** workers carry corpses *out* of the nest to a midden, a refuse
  pile some distance from the entrance, often next to the dirt mound. Few
  behaviors are more recognizable.
- **Sim now:** `roles.js:434` carries every corpse to a fixed chamber tile
  (`findChamberTile(homeX+5, homeY+8)`), which is *inside* the nest. It is
  marked `buried` there, and it expires after 900 ticks.
- **Change:**
  - Choose one surface midden tile per colony with a seeded RNG, 10–18 tiles
    from the main entrance and away from the antlion zone.
  - Corpse carriers exit and drop the corpse there, so corpses pile up
    visibly before they expire.
  - Underground corpses travel up the exit-scent field the same way dirt
    haulers do.
  - Optional: a faint repellent scent at the midden, so searchers don't cut
    through it.
- **Gameplay:** players get a readable "graveyard" that reflects colony
  losses, especially after a battle.
- **Cost:** carriers spend a few more surface ticks.
- **Size:** S–M.

### 2. Dirt goes where diggers drop it

- **Sim now:** a single-entrance nest grows its mound when soil is
  *excavated* (`SimulationCore.js:242`, `onExcavate`). The haul to the mouth
  (`decisions.js:239`) is cosmetic, because `onDepositDirt` returns early
  when there is one entrance (`SimulationCore.js:254`).
- **Change:**
  - Credit the mound on deposit in every mode.
  - Have haulers drop their load at a seeded spot on a ring 2–4 tiles out
    from the mouth, not on the mouth tile, so the mound grows as a crater
    ring.
  - Keep the old credit only for saves that predate the change.
- **Gameplay:** the mound grows exactly when you see diggers coming out with
  dirt, which links underground work to the surface.
- **Size:** S. Read the mound renderer first.

### 3. Antlion pits trap, not delete

- **Real ants:** an ant slides down the pit wall while the larva flicks sand
  at it. Many ants escape. Nestmates sometimes pull a trapped ant out, which
  is documented in *Cataglyphis*.
- **Sim now:** the nearest ant within 2.5 tiles dies instantly
  (`AntLionSystem.js:78`).
- **Change:**
  - Add a `TRAPPED` state of 30–60 ticks. The ant is pulled toward the pit
    centre and struggles, drawn as a jitter.
  - Each tick it has a seeded escape chance, raised a little when a nestmate
    is adjacent.
  - At the end of the timer it dies.
  - Danger scent is still deposited when the trap starts.
- **Gameplay:** this is drama the player can actually see happen, and it
  keeps the predator's toll about the same with a tuned escape chance.
- **Size:** S–M.

### 4. Callow workers look young

- **Real ants:** newly eclosed "callow" workers are pale and darken over
  days. They are also the nurses, so the brood chamber reads as a pale
  crowd.
- **Change:** lighten the body colour by `1 − agePercent/0.15`, clamped to
  0–1. Renderer only.
- **Gameplay:** age polyethism, which the sim already models, becomes visible
  at a glance.
- **Size:** S.

### 5. Diggers look like they are digging

- **Sim now:** diggers stand still in `DIG_AT_FRONT` while `DigSystem` makes
  progress.
- **Change:** draw a small back-and-forth bob, or show soil specks at the
  front while the front is staffed. Renderer only.
- **Size:** S.

### 6. The queen moves a little, and does not snap

- **Sim now:** `#updateQueenPosition` (`colony.js:1210`) teleports the queen
  to a chamber tile near `homeX−3, homeY+6` whenever she is off one.
- **Change:**
  - Let her drift slowly within the royal chamber, about one step every
    40–80 ticks, using the same leash idea as the nurse idle code.
  - When the chamber changes, walk her to the new spot instead of
    teleporting.
  - Eggs are already laid on her tile, so the brood spreads around her
    naturally.
- **Size:** S.

## Tier 2 — behavior changes that need an A/B bench

Each of these touches food, brood or combat flow. Run the existing
multi-seed bench before and after, and log the result in `STATUS.md`.

**Status: done (v0.90.0 to v0.97.1).** 7 → v0.90.0, 8 → v0.91.0,
9 → v0.92.0, 10a/b → v0.93.0, 10c → v0.94.0, 11 → v0.95.0, 12 → v0.96.0,
13 → v0.97.0 (halo bolder in v0.97.1). Bench numbers are in `STATUS.md`.

### 7. Local queen retinue instead of central courier assignment

- **Real ants:** a retinue of nurses surrounds the queen. She is fed by
  whoever is next to her when she begs. There is no dispatcher.
- **Sim now:** `#updateQueenFoodRequest` (`colony.js` ~1010–1038) assigns
  slot 1, and slot 2 when she is critical, to the colony-wide nearest worker
  (`findNearestWorkerTo`). That worker can be a forager on the surface. This
  is the one clear break of the "Ant AI is purely local" rule.
- **Change:**
  - The queen emits a begging signal when she is below her hunger threshold:
    either a small queen-scent radius or a flag readable within about 8
    tiles.
  - Nurses inside that radius take the courier job through the existing
    `countQueenFoodCouriers` cap of 2. Ants outside it never do.
  - Optional: idle nurses gather loosely around her (a retinue leash), which
    looks very real.
- **Bench:** queen health over time, eggs laid, succession count.
- **Size:** M.

### 8. Succession picks a heir near the queen, and the heir walks there

- **Sim now:** the fallback worker heir is "the first eligible ant in array
  order" (`colony.js` ~940). That ant can be anywhere, including the surface.
- **Change:**
  - Pick the eligible worker closest to the royal chamber by walking
    distance. This is deterministic and needs no new randomness.
  - Have the heir walk to the chamber before it starts laying.
  - Keep breeders as the preferred heirs.
- **Gameplay:** a death and replacement the player can follow, instead of a
  role swap far away.
- **Size:** S.

### 9. Nurses rescue stray brood instead of brood teleporting

- **Sim now:** `#updateBrood` (`colony.js:793`) moves off-chamber larvae
  straight to `findBroodTile(homeX+4, homeY+6)`.
- **Change:**
  - Mark stray larvae as misplaced and let the existing brood chore carry
    them (`findMisplacedLarva` / `findBroodTile`).
  - Keep the teleport only as a timeout fallback, for example after 300
    ticks with nobody carrying the larva.
- **Size:** S.

### 10. Battles leave scent, and workers react to alarms

- **Real ants:** a fight releases alarm pheromone. Nearby workers run to it
  or away from it, depending on caste and distance. Foragers then route
  around a battlefield for a while.
- **Sim now:**
  - `CombatSystem.js:103,150` adds a short-lived `combatAlarm` (at most 45
    ticks) that only soldiers read.
  - Duels deposit no `danger` scent, even though antlions do.
- **Change:**
  - **(a)** Deposit danger scent at duel sites, reusing `#markPitDanger`'s
    shape at a smaller radius. Workers already steer away from danger
    (`dangerSteerScale`), so foragers will route around battles with no new
    steering code.
  - **(b)** A worker within about 3 tiles of an alarm makes a short panic
    dash, a quicker step away for a few ticks, unless it is already
    fighting.
  - **(c)** When an alarm is within about 6 tiles of the colony's own mouth,
    a few nest workers close to the entrance emerge as defenders. This is
    the classic "kick the nest" response.
- **Gameplay:** (c) means raids on a nest meet resistance that looks earned.
  Combat losses are settled "by design" in `open-items-todo.md`, so tune
  (c) to keep casualty totals about the same.
- **Bench:** food collected, combat deaths, population.
- **Size:** (a) S, (b) S, (c) M.

### 11. Several ants on one enemy

- **Real ants:** workers gang up, pin an intruder by its legs and
  dismember it. The side with more ants usually wins.
- **Sim now:** every fight is a 1v1 duel. A third ant on the same tile can
  only start a separate duel.
- **Change:**
  - Allow up to 3 attackers to join an existing duel on an adjacent tile.
    The target takes summed damage, and each attacker takes the target's
    damage divided among them.
  - Draw joiners clustered around the pinned ant.
- **Gameplay:** numbers and nest proximity start to matter, which is the
  real dynamic. It also gives (10c) more weight.
- **Balance risk:** this shifts casualty rates. Bench it with 10, not
  alone.
- **Size:** M.

### 12. Raids grow out of contact, not a random timer

- **Sim now:** a patrolling soldier starts a raid at a flat
  `SOLDIER_RAID_START_RATE` of 2%/tick × `enemySeekBias`
  (`decisions.js:23,177`). Raids happen whether the colonies have met or
  not.
- **Change:**
  - Give each soldier a decaying "enemy contact" value. It rises when the
    soldier smells the rival's trail or meets a rival ant, which is local
    information.
  - Scale the raid chance by that value. Keep a small base rate so a quiet
    map still sees occasional scouting.
- **Gameplay:** fights escalate where the territories touch, which reads as
  territoriality, not random aggression.
- **Size:** M.

### 13. Visible food sharing (trophallaxis) inside the nest

- **Sim now:** `#runTrophallaxis` (`colony.js:557`) moves hunger between
  adjacent ants after the ant loop. Nothing in the picture shows it, and
  neither ant pauses.
- **Change:** when a transfer happens underground, both ants hold still
  face-to-face for 3–5 ticks, drawn with a tiny highlight between them.
  Keep the transfer itself as it is now.
- **Size:** S–M. Watch for traffic jams in the tunnels.

## Tier 3 — larger features

These add new mechanics. Each needs its own design note before code.

### 14. Day/night activity rhythm

- **Real ants:** most species have a clear daily rhythm. Foraging peaks at
  one time of day, the nest is busier at another, and traffic on trails
  thins out.
- **Change:**
  - Add a world clock, an environment value and not a colony director.
  - Use it to scale the forager exit chance and the rest-bout length gently,
    for example ±30%.
  - Optional: tint the surface view by time of day.
- **Gameplay:** the colony gets a rhythm, and players get a reason to watch
  for longer.
- **Risk:** total food intake drops, so the amplitude must be balanced
  against `foodStoreTarget`. Add a toggle in PARAMS.
- **Size:** M.

### 15. Large prey that needs group transport

- **Real ants:** a dead insect gets swarmed, cut up, or dragged home by
  several ants at once. This is one of the most iconic ant sights.
- **Change:**
  - Occasionally spawn a large food item worth 10–20 pellets.
  - A searcher that finds it lays a strong local trail. It already does this
    through the food trail, so no new channel is needed.
  - The item moves only while 2 or more ants hold it, slowly, toward the
    entrance. Alternatively, ants cut it into normal pellets, which is
    simpler.
- **Risk:** check against the FAILED table. This adds a *source*. It does
  not change recruitment strength, so the "two-pheromone recruitment"
  failure does not apply.
- **Size:** L.

### 16. Nuptial flights for breeders

- **Real ants:** winged gynes and males leave together on a mating flight,
  usually on one day of the year. Workers swarm the entrance as they go.
- **Sim now:** breeders rest in the nest (`BREEDER_REST`) and serve only as
  preferred heirs.
- **Change:**
  - Run a seasonal event in which most breeders climb out, gather at the
    mound while workers mill around them, and fly off the map.
  - Each flight could earn a colony score, or start a third colony on later
    maps.
  - Keep one or two breeders home as heirs.
- **Size:** L. This changes the meaning of the breeder caste, so it needs
  the user's call.

### 17. Forager-to-nest handoff at the entrance

- **Real ants:** in many species foragers pass food to nest workers just
  inside the entrance and go straight back out.
- **Change:** a returning forager with a nest worker within 2 tiles below
  the mouth hands its pellet over, and the nest worker stores it.
- **Gameplay:** busy entrance scenes and less deep-nest traffic.
- **Risk:** this changes foraging throughput. Bench it.
- **Size:** M–L.

## Considered and not recommended

| Idea | Why not |
|---|---|
| Recruits skip the radial exit scatter (`decisions.js:760`, radius 6) | Too close to "recruitment/exploitation tweaks lose" in the FAILED table, and the push is already only 1–2 steps. |
| Forager site fidelity (return to the last food spot) | This is a form of exploitation bias. Per `pheromone-strategy.md` it competes with trails, which are already at the ceiling. |
| Adults should not eat solid pellets in the field | True of real ants: only larvae digest solids. Invisible to players, and it would disturb a tuned economy. |
| Soldiers stop patrolling underground | Already decided: soldiers keep patrolling (2026-11-11 review). |
| Stronger or longer-lived trails for "more realistic" ant highways | Listed as FAILED. |

## Suggested order

1. Items 1–6 in one visual pass. Each needs a test and a screenshot.
2. Items 7–9, the locality fixes. These make the code follow the
   purely-local rule, so do them before more behavior is added.
3. Items 10 and 11 together, with a combat bench. Then item 12.
4. Item 13 whenever there is time.
5. Items 14–17 need design notes and a decision from the user first.
