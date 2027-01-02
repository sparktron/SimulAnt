# SimulAnt mechanics and interaction review

23 December 2026 · Reviewed master `37d95a8` (v0.121.0) through v0.121.2 · Save schema 4

**[Inference]** The next milestone should be a repeatable colony experiment. Give the player a checkpoint, a way to change one condition, and evidence of which ants noticed and how they responded. A second run from that checkpoint must reproduce the first when the player changes nothing. A fight interrupted by a spider currently fails this test.

Keep the current sandbox as the baseline. Its food assistance, succession and accelerated development make colonies easy to watch. A separate natural-history preset should state which species and behaviors it represents. A large surviving colony alone is a poor measure of realism.

## What changed during review

All eleven new regression cases failed before their respective changes and passed afterward. No tick reordering, world resizing, new dependency, default tuning or save-format change.

| Version | Observed failure | Change and coverage |
|---|---|---|
| 0.121.1 | A spider blocked by water stayed in pursuit after 41 ticks. After ten blocked ticks it moved six cells in a single update at a requested speed of 1.5. A painted wall failed to break tracking. | Carry only fractional movement, count failed movement attempts, and apply the visibility and eligibility checks to tracked targets. Three cases in `test/predator.test.mjs`. A spider may acquire a visible ant again after standing down. |
| 0.121.1 | Two foragers could attack a wounded spider, but its earlier alarm branch made them flee. | Both decisions use the same injury-dependent quorum. A two-ant test checks actual damage. |
| 0.121.1 | Food clusters landed in water. Erase and Fill left recruitment, exploration, harvest and combat signals. | Check passability and clear signals for edited cells together. Three tests cover hazards, unedited neighbors, and bringing harvest back without a second decay. |
| 0.121.2 | An occupied antlion pit could disappear while its victim remained locked in `TRAPPED`. | Release the linked ant on terrain invalidation or Clear World. Both cases run before and after a JSON reload in `test/ant-lion.test.mjs`. |
| 0.121.2 | Surface brush edges edited tunnels below the visible map. New and restored colonies reported zero occupants before stepping. | Clip all four terrain brushes at the surface and initialize both occupancy grids. Two cases in `test/simulation-core.test.mjs`. |

## Remaining bugs in implementation order

**[Inference]** Estimates are engineering time including tests, excluding unattended long runs. Model and reasoning effort are recommendations. The observations below come from controlled headless scenarios. They establish that the failures can occur, not their frequency in ordinary play.

| Order | Priority and scope | Suggested model / reasoning | Estimate |
|---|---|---|---|
| 1 | High · Group combat and predator ownership across saves | GPT-6 / high | 2–3 days |
| 2 | High · Terrain changes, trapped resources and nest connectivity | GPT-6 / high | 3–5 days |
| 3 | High · Large prey capacity, motion and hazard resolution | GPT-6 / high | 2–4 days |
| 4 | Medium · Consistent configuration across the engine and editor | GPT-6 / medium | 1–2 days |

### 1. Preserve live combatants across a death and reload

**Observed.** On seed `duel`, clear the world. Place two black soldiers at (20,20) and (22,20) and one red at (21,20). Rebuild both occupancy grids. Run combat resolution once. Drop a spider at (19,20) and update predators once. The lead black soldier dies. A JSON round trip now changes the active fight count from one to zero. After one full tick, the live branch has **one battle with 89 ticks left**. The loaded branch has **two battles with 90 ticks left**.

**Cause.** In `src/sim/systems/CombatSystem.js`, `#stepDuel` filters out dead members but only calls `#reseat` when its own damage loop notices a death. A casualty in the later predator phase can leave a dead lead ID in the save. The loader discards the duel when that ID is absent. Separately, a final-tick casualty with survivors can leave a zero timer that reload clamps to one. Check this second path in the same suite.

**[Inference] Work.** Give combat a single cleanup operation for external casualties. Promote the first living member in existing order, preserve each survivor's previous activity, release the other side when empty, and reconcile the same way on legacy loads. Preserve the existing phase order and draw no RNG in cleanup. Check pit and haul membership at the same boundary. Antlions act after hauling, and the prey loader currently assigns `HAUL` after the pit loader assigns `TRAPPED`.

**Acceptance.** Kill a lead, a joiner and a lone opponent separately. Save on the exact death tick. Compare combatants, flags, movement, battle count, health, cargo, death causes and RNG snapshots over 200 ticks. No ant may be controlled by two activities. No new engagement roll for a continuing fight.

### 2. Decide what survives an edit

**Observed.** On seed `edit` after Clear World, place five pellets, a spider and a beetle at (20,20). Paint water there with radius 3 and advance one tick. All five pellets, the spider and the beetle remain. Reloading the same state removes both animals. In a second run (`nest`), depositing 40 at (68,133) and filling radius 2 left a 40-unit marker and 40 in `world.nestFood` there after 30 ticks. A valid total in the ledger does not prove a nurse can reach that food.

**Cause.** `SimulationCore.applyTool` changes terrain independently of most occupants. The two animal loaders validate ground more strictly than live edits. `Colony.findRationSource` ranks chamber stacks by straight-line distance. `consumeRationAt` can draw any shortfall from other stacks. Surface supply counts unclaimed pellets even if isolated. Clear World has its own relocation path.

**[Inference] Work.** Define a shared edit policy before changing the accounting. Start with a non-destructive brush that skips occupied tiles and reports skipped cells. Offer a separate explicit destructive action for experimental flooding or collapse. Apply the edit once per stroke, invalidate affected navigation and resource indexes, and classify cut-off stores as inaccessible until reconnected. Keep a per-colony ledger for accessible, isolated, in-transit and lost food. Decide how to handle the last entrance, queen, brood, live prey, carriers and digging fronts. Avoid moving an ant through intact soil.

**Acceptance.** Seal and reopen a pantry, paint over prey in transit, erase a food patch while paused, and close the last entrance. Check both colonies immediately, after save/load and after 200 ticks. No arbitrary disappearance on reload, duplicated nutrition, spend from sealed stacks, stale reservations or negative tile counts. Test that restoring access restores the remaining stock exactly once.

### 3. Make cooperative transport obey one set of rules

**Observed.** Five calls to `LargePreySystem.addCorpse` on open ground at (20…24,20) produced five live items, four after loading. `MAX_ITEMS` is enforced only by the loader. This was a direct system probe, not a measurement of natural spawn frequency.

**Code findings.** A caterpillar with six holders earns 6/5 of a tile per tick in `#haul` but spends at most one. Surplus progress accumulates. The leader and followers move after ordinary ant hazard checks. A holder starts the tick paying idle costs in `Ant.update`, with no movement or ordinary cargo surcharge in `ant/vitals.js`. A holder moved onto a hazard is checked only on a later ant update, if still present. The chosen speed and cost rules need a joint decision because they change food throughput and predation exposure.

**[Inference] Work.** Use one live/save capacity rule. On overflow, preserve food value and release claims explicitly. Preserve older valid saves. For each actual transport step, apply the same passability, occupancy and hazard rules as ordinary motion and charge work once. Define a capped speed or bounded substeps. Handle leader death halfway through a move and avoid a second independent move by a released follower.

**Acceptance.** Test 1–8 holders, leader death, an obstructed turn, a lethal test tile (hazard probability 1), mid-haul saves, and five simultaneous corpses. Plot distance per tick against group size. Account for all pieces as carried, deposited, scattered or explicitly lost. Keep at most a fractional unused step when movement is capped.

### 4. Validate the effective experiment settings once

**Observed.** With seed `uncapped`, open ground, one worker at (36,20), a spider at (20,20), sight 20 and raw chase speed 100, the sanitizer returns 6 while a direct `SimulationCore.update` moves the spider 16 tiles. This is a headless/API reproduction. The browser editor already sanitizes many inputs.

**Cause.** `MicroPatchEngine.update` sanitizes for the two colonies, combat, digging and pheromones. The clock and systems following the scheduler receive the original object. The editor independently permits minimum and maximum haulers from 1 to 8. A minimum of 6 with a maximum of 2 makes delivery impossible. A spider body needs at least three regardless of the general minimum.

**[Inference] Work.** Derive one effective configuration at the public boundary, including drop actions, and pass it to all phases without moving them. Consolidate duplicated defaults in `src/main.js` and `src/ui/params.js`. Preserve missing-key semantics for old saves and partial test configurations. Warn about impossible combinations in the editor, including reversed temperature bands. Allow deliberately disabled behaviors when explicitly selected.

**Acceptance.** Run identical preset, UI, JSON and headless inputs against the same seed. Assert equal effective settings and trajectories. Include zero, missing, nonfinite and contradictory values. Confirm the default replay is unchanged by the refactor.

## Realism roadmap and player experiments

**[Inference]** Build the following in order after the state bugs. These are design proposals. Each is independently testable and can stay behind a preset until the results justify changing the sandbox. All trials use the existing fixed tick order, seeded streams and local ant decisions.

| Order | Player experience | Suggested model / reasoning | Estimate |
|---|---|---|---|
| 5 | Inspect a decision and replay the same intervention | GPT-6 / high | 3–5 days |
| 6 | Compare a supported colony with a finite habitat | GPT-6 / medium | 2–3 days |
| 7 | Watch nurses feed larvae and move nonfeeding brood | GPT-6 / high | 3–5 days |
| 8 | See food demand spread through contact at the entrance | GPT-6 / high | 5–8 days |
| 9 | Observe digging, founding, succession and collective hauling under species-specific rules | GPT-6 / high | 3–5 days per behavior, plus calibration |

### 5. Give every important decision an explanation

The existing inspector in `src/ui/hud.js` shows job, state, hunger, health, age and cargo. The HUD covers both colonies, but `SimulationCore.update` samples only black into the downloadable `ColonyStats` log. The work and caste controls in `src/main.js` change both colonies. Work percentages set age cutoffs, while hatch caste uses population deficits. Either can differ from the instantaneous count the player expects.

**[Inference]** Add a scope selector for black, red or both. Label age shares and hatch targets separately from observed jobs. Show whether a setting takes effect immediately, at the next job change or on emergence. Give the selected ant a short timeline of decision, measured cue, threshold, partner or target and outcome. A useful line would read “Turned home at tick 1,286. Rain started. No cargo.” Let the player click the partner to follow an exchange. Capture values the decision already read. Do not invoke sensing or RNG again.

Add pause, checkpoint and branch controls alongside the existing step/save tools. Record tick, seed, effective config, version and ordered inputs. Log both colonies, including food sources, successful deliveries, stage transitions, digging, fights and deaths. Use bounded buffers and opt-in detail. Check identical saves and RNG state with tracing on and off.

**First scenario.** Pause just after a trail forms. In one branch leave it alone. In another, block half the route. In a third, remove the source. Overlay returning loads and failed trips. Measure detour time, time to abandon the old route, time to first delivery from a new source and brood feeding gaps. A returning ant with a full load and an outgoing scout should have distinguishable reasons for their choices.

### 6. Expose the food assistance

`FoodEconomySystem` supplies the colony with the greatest reserve shortfall when stores or surface food are low. The deficit trigger defaults to 12 nutrition per ant with a 150 floor. Ants also read `foodStored` in `shouldRestForFullStore` and `isFamineForagingDigger`. The queen's provisioning multiplier reads the same store. A player observing recovery from a famine is seeing several feedback loops at once.

**[Inference]** Keep the current assisted mode and display each subsidy with its trigger and location. Add a finite mode and a seasonal patch mode whose productivity depends on habitat and time, independent of colony hunger. Use the same initial map, then precompute resource events on a separate seeded stream for paired habitat runs. Report incoming nutrition by source, supply consumed, travel distance, delivery success, empty-store duration, and both colonies' survival. Count bootstrap reserves separately. Avoid another sweep of trail strength, vision or diffusion. The earlier negative results in [the strategy log](pheromone-strategy.md) give a strong reason to test the resource model first.

### 7. Separate feeding from development

**Observed.** In a controlled one-tick run with brood temperature off, one individual in each of stages 1–4 at the same chamber point, progress zero and nutrition 2, **all four consumed 0.1 nutrition each**. The renderer and `WorldClock.broodStageOptimum` call stages 1 and 4 eggs and pupae. `Colony.#updateBrood`, both hungry-brood searches and the nurse claim count treat them as feeding stages. [Smith and Tschinkel on ant development](https://www.bio.fsu.edu/~tschink/publications/Smith%20%26%20Tschinkel%202009%20CSH%20protocols.pdf) describe eggs and pupae as nonfeeding.

**[Inference]** Centralize a stage table for food demand, thermal response, handling and emergence. Retain temperature-driven development in eggs and pupae. For a controlled first comparison, assign the existing 24 development units to stages 2 and 3, 12 each. Keep the separate egg cost. Account for unused larval rations on pupation. Change the cue for egg recycling and nurse reversion at the same time, since an unfed egg would no longer accumulate the current hunger counter. Check zero feeding trips to eggs and pupae, total nutrition per successful emergence, larval mortality, cue frequency, nurse workload and adult recruitment.

### 8. Let nestmates communicate demand

`#runTrophallaxis` transfers hunger between adjacent ants before `#beginFeedHold` checks whether they are free. An occupied donor can therefore transfer to several neighbors, including while fighting, and the displayed partner need not describe the full transfer history. This is a simplification of the existing transfer model. In [Camponotus sanctus experiments](https://elifesciences.org/articles/31730), crop fill helped regulate exchange volume and trip frequency. In [red harvester ants](https://doi.org/10.1016/j.anbehav.2013.05.012), returning foragers stimulated departures through encounters. Those observations come from different species.

**[Inference]** Start with the liquid-food model. Give a forager a finite social crop separate from metabolic hunger. Permit one compatible partner per exchange, move a measured amount at contact, and end the pair if either ant is interrupted. Use unloading time and remaining crop load to modulate another departure. Compare against the global store rule before retiring it. Keep solids, brood rations and liquid cargo distinct. Test conservation during partner death and save/load. In a separate harvester preset, measure outgoing traffic after a temporary interruption of successful returns. Retain spontaneous scouts so a quiet entrance can restart.

### 9. Pick a biological reference for each behavior

- **Excavation.** Ordinary fronts have nearby workers, but `DigSystem.#updateUpwardShafts` adds 0.6 progress each tick and can continue with no workers. **[Inference]** Require local excavation work for each upward step in the natural-history preset. Track removed soil as carried, deposited, dropped or explicitly discarded. Compare tunnel connectivity and spoil deposited per worker-hour after a cave-in.
- **Founding and succession.** The core starts with 40 ants per side. Minim size is visual. A mature brood item can replace a dead queen immediately. A worker can succeed remotely if no walking heir exists or the walk times out. [Harpegnathos saltator research](https://pmc.ncbi.nlm.nih.gov/articles/PMC7919410/) documents competition and reproductive workers following queen loss. **[Inference]** Keep rapid succession as a labeled sandbox option. First model one founding strategy with an explicit queen reserve, the first cohort and a species-specific queen-loss outcome. Avoid transplanting reproductive-worker behavior into every colony.
- **Cooperative transport.** The first holder steers and others keep offsets. [Collective transport experiments](https://www.nature.com/articles/ncomms8729) found that newly informed ants can exert temporary steering influence. **[Inference]** After item 3, test short-lived directional influence from new arrivals against the permanent leader rule. Measure delivery probability, stalls and turns around a U-shaped obstacle at matched group sizes.
- **Combat.** A timed fight normally kills the weakest losing participant. **[Inference]** Trial short-range disengagement for an injured ant with a passable escape route. Compare retreat, renewed contact, fatalities per encounter and lost foraging time. Avoid changing wound severity in the same experiment.

## Refactor boundaries

**[Inference]** Extract one responsibility per change. Preserve the order of ant iteration, RNG calls and field updates during mechanical moves. Make intentional behavior changes in separate commits.

1. **Interaction ownership, with item 1.** Keep the combat, pit and haul systems responsible for their own lists. Share release and validation rules for death, interruption, load and editing. Validate reverse links by colony ID and ant ID in diagnostic builds.
2. **Food and brood, with items 2 and 7.** Extract the existing store operations and ledger invariant from the roughly 2,900-line `colony.js` behind a small API. Then extract brood progression, feeding eligibility and claim accounting. Keep `Colony.update` as the ordered orchestrator. Budget an additional 1–2 days per extraction with GPT-6 / high. *(Done in v0.123.3: `src/sim/colony/`.)*
3. **Decision visibility, with item 5.** Preserve the fast return paths in `Ant.#decideAndMove`. Add optional reason codes at those paths and test priority pairs such as cargo versus alarm, healing versus exit, rain versus new prey, and feeding hold versus combat. Reuse the existing action result and occupancy structures. A wholesale state machine rewrite would obscure the change in behavior.

## Verification record

- Node v24.16.0, `node --test test/*.mjs`. All 63 files passed on v0.121.0, v0.121.1 and v0.121.2. The 11 added cases also passed together in a targeted run. The source randomness guard and whitespace checks passed.
- Seed `review-23`, `getDefaultConfig()`, real `SimulationCore.update` calls. At ticks 100, 1,000, 2,500, 5,000 and 8,000, reload a JSON snapshot into a different seed. At every checkpoint the JSON state matched on load and the serialized states matched after another 50 ticks, on both original and final code. This covers ordinary play on one seed. It does not override the targeted failing cases above.
- At tick 8,000 the baseline had 233 black and 236 red adults. The updated run had 218 and 218. The runs already differed at tick 5,000. **[Unverified]** Direction and size of any population effect across seeds. No balance improvement is claimed.
- A second pass over the first 4,000 ticks on v0.121.2 checked both colonies each tick. Black spent 310 ticks below one stored nutrition unit, red 227. Neither recorded a starvation death. The difference between stored food and the sum of bootstrap, physical pellets and signed adjustments stayed within 0.000001 for all 8,000 colony observations. This checks arithmetic, not accessibility or the fate of food in transit.
- Headless review. Browser rendering, usability, performance at the full ant cap and species-specific calibration were not measured. The references above support particular mechanisms, not the game's numeric defaults.

**[Inference] Release test for future behavior changes.** Run 24 paired development seeds for 16,000 ticks per arm, with the same initial worlds, scripted interventions and exogenous resource schedule. Keep a separate untouched confirmation panel. Report differences per seed, pooling neither ticks nor the two competing colonies as independent trials. Include uncertainty intervals, the worst colony, zero-delivery periods, brood reaching adulthood, queen loss, assisted food, and tick-time percentiles. For every save-related change, test checkpoints during interaction transitions in addition to regular intervals. Reject a mechanical refactor on any unexplained replay difference. For biological changes, choose the observable target before the run.
