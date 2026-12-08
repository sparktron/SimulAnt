# Original SimAnt (Maxis, 1991) — reference notes

Purpose: reference for SimulAnt design. Original SimAnt design: Will Wright and
Justin McCormick, based largely on E. O. Wilson and Bert Hölldobler's *The Ants*
(1990). Released Nov 1991 (Mac, MS-DOS, Windows 3.x; Amiga 1992; SNES, Japan, 1993).

**Provenance.** Sections are tagged:
- **[manual]**: read from the scanned SimAnt manual (user-supplied PDF). Printed
  page numbers are given as `p.N`. Part 1 only: Tutorial, The Basics, Controlling
  SimAnt, Menus (pp. 45-48), Windows (Select a Game through Status, pp. 49-73),
  and Strategies (pp. 74-76). Part 2 (real ant
  biology) was skimmed selectively, see section 9b. **Not read:** Part 2
  pp. 80-88, 93-97, 105-106, 108-110, 114-118, 123-125, 129-131, 134-148, and
  Part 3 (pp. 149-164). Part 4 (pp. 165-176) is glossary, bibliography, index.
- **[seen]**: observed by me running the archive.org DOSBox build in Chrome.
- **[src]**: secondary sources (COMPUTE! reviews, Wikipedia). Superseded by
  [manual] wherever both exist.
- **[?]**: uncertain or inferred.

Where the manual disagrees with an earlier [src] claim, the manual wins and the
correction is noted in §12.

## 1. Game modes

| Mode | Manual description | Notes |
|---|---|---|
| Tutorial | "Learn how to play and win" | Guided intro [manual p.49] |
| Quick Game | "Black vs. Red Colony" | One Patch, always outside the house. Win by killing the red queen; lose if the red ants kill yours [p.25] |
| Full Game | "Black Colonies vs. Red Colonies" | Whole yard + house; see §2 and §7 |
| Experimental | "Do whatever you like!" | One Patch, always outside; no win/lose; no food appears unless you add it [p.26] |
| Load Game | "Restore game in progress from disk" | [p.49] |

Switching: from a Quick Game you can switch to Experimental (Experiment button),
but never from a Full Game [p.53].

## 2. The start: queen, nest, first eggs  [manual]

**Quick Game** [p.25]: a red and a black colony are founded in one Patch. Each
colony already has a queen in a small nest that is laying eggs. **The first black
egg that matures becomes the Yellow Ant.** (No queen phase for the player.)

**Full Game** [pp.20, 25]: you start as a **newly landed black queen just after
her mating flight**. She temporarily acts as the Yellow Ant, controlled by clicks
and a pop-up menu until she starts laying eggs:

1. Move her to clear (soft) ground on the surface.
2. Click-and-hold the Yellow Queen to open her menu. Items: **1 Dig Hole,
   2 Start Brood, ? Help**.
3. Choose **Dig Hole**. Double-click below the surface to dig a little deeper.
4. Choose **Start Brood**. Her wings fall off, her abdomen extends, and she
   starts laying eggs.
5. **The first egg to hatch becomes the Yellow Ant.** Play then continues as in a
   Quick Game for a while.

So the player does not "choose a nest site" with a special UI: the site is just
where the queen is standing when she digs, in a Patch the player picks by moving.
The manual gives no egg counts, timing, or tunnel size [?].

Once the colony has enough food stored, the player produces **Breeders**
(males and new queens) and spreads colonies (§7).

## 3. The Yellow Ant (worker phase)  [manual]

Concept [pp.26-27, 40]: the Yellow Ant is the **initiator ant** of the black
colony, "your insect alter ego". It leads and teaches by example. It can be **any
live, mature adult black ant** (including the queen), never eggs, larvae, pupae or
dead ants. It is yellow (marked differently on monochrome).

**Controls** (Edit Window; in the Map Window hold **Shift** while clicking) [pp.40-42]:

| Action | Input |
|---|---|
| Centre view on it | Click it briefly |
| Move | Click a destination; it takes the straightest path it can |
| Dig (underground) | **Double-click** where you want to dig (also needed when it cannot path-find) |
| Pick up | Double-click the object (food, egg, larva, pupa, small rock) |
| Put down | Double-click where to drop it |
| Fight | Double-click a red ant to pick a fight |
| Menu | Click-and-hold on the Yellow Ant |
| Alarm mode | Press **0**: shows alarm scent and drops it behind you; 0 again toggles off |

**Yellow Ant menu** [p.41]: 1 Recruit 5, 2 Recruit 10, 3 Release 1/2,
4 Release All, X Exchange, ? Help. (The same keys 1-4, X work as shortcuts [?].)

- **Carries one item at a time** (one food ball) [p.15].
- **Recruit**: 5 or 10 nearby ants rush to you and follow you in an agitated
  state, attacking enemies near them. They stay recruited until you release them
  or the Yellow Ant dies [pp.31, 35]. Only the Yellow Ant can recruit.
- **Tactic**: recruit many, walk them to food, **Release All**; they pick up food
  and carry it home along the trail you laid [pp.16, 35].
- **Exchange**: swap into any live adult black ant; you take on its caste
  (worker, soldier, queen...). Used to become a soldier for fights, or to move the
  queen deeper into the nest [pp.18, 28, 29, 42].
- **Death and rebirth**: if it dies it hatches from the **next egg the queen lays**
  and you are reborn; all recruits are released. The only penalty is lost time and
  energy [pp.27, 44].
- **Health and food** [pp.17, 43]: moving, digging and carrying burn energy.
  Hungry and double-clicking food: it eats instead of picking up. Otherwise
  nearby black ants feed it; if none nearby and starving, recruit some and they
  feed it. Double-click any black ant to force it to feed you.
  **Health warning line**: drag the horizontal line on the yellow bar up or down;
  when health falls below it another ant comes to feed you. Higher line means
  more stops for meals but better fight odds.
- Same line on the black colony bar: below it you get messages telling you to
  find food.

**Pause is single-step** [p.15]: the game halts until you move the Yellow Ant,
runs while it is moving. Gives thinking time but no protection.

## 4. Castes and brood  [manual pp.27-29]

Click-and-hold any ant (except the Yellow Ant) to open an **info popup** showing
caste, **Behavior**, **Carrying**, and (for brood) health. Examples: Queen /
Egg Laying; Worker / Foraging; Soldier / Resting; New Queen / Pre-Flight;
Egg, Larva, Pupa / Hatching.

| Caste | Role |
|---|---|
| Worker | Most numerous. Forages, nurses queen and brood, digs, defends. Sterile female |
| Soldier | A big worker: same jobs except generally not nursing; bigger and stronger; **eats more**; less efficient. Many soldiers starve when food is short |
| Queen | Only lays eggs; fed by workers. **One per colony.** If she dies the colony dies and you lose |
| New Queen | Fertile female, founds colonies only; large and expensive; no work |
| Male | Large, lazy; only fertilises new queens; useless in Quick Games |
| Brood | Eggs, larvae, pupae; cleaned and moved by nurse workers |

Guidance: have more workers when the colony is small; build soldiers once there is
food in store; make no breeders until colony is big and rich; skip breeders in Quick Games.

## 5. Colony control windows  [manual pp.30-31, 65-67]

Both are **three-corner "joystick" triangles**: drag the knob; a corner = 100%
that option; centre = equal split. Corner boxes show percentages; click a box to
toggle between percent and actual ant counts. Right side: bar graphs of the split.
Buttons: **Auto / Manual**, **Set 1 / Set 2 / Set 3** presets (drag to a setting,
click a Set button to store; click again later to recall), **?** Help.

- **Behavior Control** (Forage / Dig / Nurse). Default in the manual figure:
  Forage 60%, Dig 20%, Nurse 20%. Overridden by recruitment, alarm scent, or
  entering combat. Recruited ants still use the ratios for the rest.
  - **Foraging**: shorter lives, often eaten; you need the most workers here.
  - **Nursing**: eggs don't hatch and larvae/pupae don't mature without nurses.
  - **Digging**: nest must hold everyone for floods / lawn mower and have food
    rooms and brood chambers at various depths (different temperatures). Don't
    starve foragers to dig, but do not neglect it.
- **Caste Control** (Breeders / Workers / Soldiers). Sets what **new eggs hatch as**.
  Tutorial sets 100% Breeders to see mating. Auto mode "does a fairly good job but
  will not respond well to emergencies".

**Scents** [pp.16, 33-35, 42]: only simple messages: "this way to food", "this way
home", friend, enemy, panic.
- **Nest markers**: colony scent; used to find home and recognise other colonies.
- **Trail markers**: left by ants **returning with food**; **not directional**
  (ants pick a direction, turn around if they reach home); fade when unused;
  **washed away by rain**.
- **Alarm scent**: only the Yellow Ant makes it. Ants who smell it mill around
  the area in defend mode until it fades or rain washes it off. Repeated drops in
  one place raise intensity and fade time. Use to "post guards" at food/entrances.
- Scent menu (OFF / ALARM / B-Nest / B-Trail / R-Nest / R-Trail) toggles display
  only; ants still smell them.

## 6. Hazards, enemies and food  [manual pp.31-37, 52-53]

**Food**: green balls (plain balls on monochrome) representing anything edible.
Appears "from nowhere" in the yard; in the house it is food stolen from humans.
You can steal the red nest's food. Killed **spiders and caterpillars become food
balls**; **ant lions are eaten on the spot** and leave no balls [p.32].

| Threat | Behaviour |
|---|---|
| Red ants | Same food, same territory. All-out attack when they outnumber you by a safe margin. **Red Terminator**: red equivalent of the Yellow Ant (always exactly one; killing it makes another random red ant take over). It recruits reds and meets black ants as far from the red nest as possible. Killing it disperses its recruits [pp.35-36, 74-75] |
| Spider | One at a time; never goes underground; eats red and black ants and the Yellow Ant; can be killed, becomes food; main danger early |
| Ant lion | Pit trap; never moves; kills ants that slip down; eats the Yellow Ant; can be killed and eaten |
| Caterpillar | Only one at a time; many ants must surround it to kill it; becomes food |
| Sow bugs | Harmless blockers |
| Human foot | Appears suddenly, kills any ant under it in about 2 s; can sometimes be heard in an adjacent Patch |
| Lawn mower | Sucks up surface ants; no defence except going underground (set Behavior to Dig/Nurse) |
| Insecticide | House only; kills most ants above ground in that Patch |
| Rain | Floods **lower nest**; ants and brood must be moved up or they drown; washes away trail and alarm scents |

**Battles** [p.38]: one-on-one. Odds from caste, health, random. Win % for the row
vs the column:

| | Worker | Soldier | Queen | Breeder |
|---|---|---|---|---|
| Worker | 50 | 20 | 30 | 70 |
| Soldier | 80 | 50 | 60 | 90 |
| Queen | 70 | 40 | 50 | 80 |
| Breeder | 30 | 10 | 20 | 50 |

A higher health rating gives **+10% to that ant and -10% to the other**.

## 7. World scale and mating flights  [manual pp.23-25, 38, 57-64]

- The universe is **one house and its backyard divided into 192 Patches**; each is
  a battlefield. Only **one Patch is active at a time** [pp.23-24]. (Yard grid is
  isometric in the Yard view.) Per-Patch pixel and tile sizes are not given [?].
- Non-active colonies are **simulated in the background** and grow until you enter
  [p.26]. You need not play all 192 Patches.
- You can only enter (double-click) a Patch that has a black colony or a freshly
  placed new queen [pp.22, 62].
- **Mating flight** [pp.22, 63-64]:
  1. Caste Control: make breeders (males + new queens) in at least one Patch.
  2. Map Window Yard level, Strategic view: choose **Automatic** (queens pick
     their own Patches) or **Manual**; press **Mate**.
  3. After a short while the count of fertilised queens appears in the **Queens**
     box. In Manual, press **Place**, then click a Patch (Shift-click for several).
  4. Rules: queens can only be placed **up to 3 Patches away from where they were
     born**; not on a Patch with a black colony. Spare queens are eaten by birds.
     If you leave the Patch without placing them all they die.
  5. A bird eats ants during mating flights [p.62].
- **Win (Full Game)**: kill all red ants **and** take over **70% of the Patches
  inside the house** (humans move out). **Lose**: all your queens killed [p.26].

## 8. UI and windows  [manual pp.49-69]

Standard Mac-style windows. Mouse strongly recommended; keyboard-only possible.

**Menu bar** [pp.45-48]: File (or Project), Window, View, Options, Speed.
Details vary per platform (see the machine-specific addendum, not in the PDF).

| Menu | Items |
|---|---|
| File / Project | About SimAnt, New (opens Select a Game), Open/Load, Save, Save As (always asks for a name), Quit |
| Window | Edit, Map, Behavior, Caste, History, Info, **Status** (each opens or activates that window) |
| View | Sets what the Edit and Map windows show together: **Yard** (Edit: surface; Map: Yard view), **House** (Edit: surface; Map: Yard view with house interior), **Strategic** (Map: Strategic view), **Graphic** (Map: Graphic view), **Surface** (Edit: surface; Map: Patch view), **Black Nest**, **Red Nest** (underground in both) |
| Options | Checkmark toggles: **Auto Track** (Edit Window scrolls to keep the Yellow Ant centred), **Music**, **Sound Effects** (some are danger warnings), **Events** (pop-up event descriptions), **Messages** (hints in the message bars of both windows), **Silly** (wise remarks from the ants and friends) |
| Speed | **Pause** (single-step; must select Pause again or Unpause to resume, picking another speed does not unpause), **Slow** (slowest continuous), **Normal** (realistic-looking), **Fast** (fastest with smooth animation), **Ultra** (faster still by updating graphics less often; choppy) |

**Select a Game** window: five buttons plus Cancel [p.49].

**Edit Window** (close-up of ants; where the Yellow Ant is used most) [pp.50-54]:
shows only part of a Patch; scroll bars to move. Sees above and below ground,
inside and outside the house. Items: plants, dirt, rocks (barriers, carryable if
small), kitchen sinks/stoves/carpets, red/black/dead ants, spiders, caterpillars,
sow bugs, anthills (nest entrances), food. Linked to the Map Window: the
above/below-ground view changes together.

**Edit Window control panel (left)**: Map button, Help, Experiment, Surface,
Black Nest, Red Nest, Yellow Ant (centre on Yellow Ant), Spider, Black Queen, Red
Queen (centre on that), **Pause**, **Scent** menu, **Health graph** (Y/B/R bars
with draggable warning lines).

Map button: shows a miniature map with the **Edit Rectangle**; click to jump.
Hold on Map and slide into the minimap to open the Map Window.

**Map Window, Patch level** [pp.57-61]: Surface or either nest (underground) for
the active Patch, with the Edit Rectangle (drag to move; double-click to open the
Edit Window). Ants are dots/squares (colour table: yellow ant yellow, black ant
black, black carrying food light green, red ant red, red carrying orange, dead
dark brown, food dark green, sow bug light blue, rain blue, rocks light grey, dirt
light brown, ant lion white).
Control panel: Yard, Surface, Black Nest, Red Nest, nest-scent / trail-scent
toggles, alarm display, Trails, Yellow Ant, Mystery button, Status window,
Experiment, Behavior Control, Caste Control, History, Info, Help, and a **Data
Section** with black/red **population (P)** and **health (H)** bars; click-hold
it for a population report of larvae, workers, soldiers, males, new queens, queens
for both colonies.

**Map Window, Yard level** [pp.58, 61-63]: whole universe of 192 Patches; the
active Patch flashes. Views: **House** (interior/exterior toggle; a human mows
lawn, dog and cat for flavour, humans flatten ants), **Strat** (Strategic: black
squares = black-dominated, red = red-dominated, green = neutral), **Graphic** (bar
chart of red and black populations per Patch), plus Patch. Controls: Patch, House,
Strat, Graphic, **Mate**, Automatic/Manual, **Place**, Queens count, Help,
**Black/Red colony tally**.

**History Window** [pp.68-69]: graphs with no real time scale: Black/Red **Pop**,
**Food** stored in nest, **Health** (0 dead, 100 very healthy), plus Surface Food
supply, ants **Eaten** (spiders, ant lions), **Expired** (natural: mostly low
health), **Killed** (red ants, feet, poison, mowers). Click-hold in the graph for
current values.

**Info Window** [pp.70-71, 19]: a mini-tutorial on real ants that also holds
strategy hints. It is a HyperCard-style stack of index cards arranged as an
upside-down tree. The **Top Card** is the index with topic buttons: Social Insects,
Ant Anatomy, Lifecycle, Castes, Social Behavior, Common Species, Ant Facts,
SimAnt Strategy. Each card has four parts:
- **Title bar**: card name.
- **Text box**: text where **bold words** give a pop-up definition on click-and-hold.
- **Picture** (usually one per card): words in boxes are buttons to other cards;
  unboxed words have click-and-hold definitions (e.g. the Head card: eyes, scape,
  mandibles, antennae, ocelli; an ant brain is said to be about as powerful as a
  Macintosh II).
- **Button bar**: **Back** (last subject index card), **Previous** (last card
  viewed, repeatable), **Top**.

**Status Window** [pp.72-73]: opened from Window > Status or by clicking the
"percent" button in the Map Window; feedback on your performance as an ant.
Eight ratings plus an overall score; none of it exists in Experimental Games
(score not available, ratings only show the ants' performance).
- **Colony ratings** (all games): **Colony Health** (average over the game);
  **Foraging** (black food gathered / total food gathered by both colonies);
  **Eggs Hatched** (black eggs hatched / black eggs laid, a measure of nursing);
  **Fights Won** (% of red-vs-black fights won by black).
- **Universe ratings** (Full Games only): **Colonies Started** (black colonies
  started / all colonies started); **Colonies Held** (% of black colonies that
  survive); **Yard Filled** (% of yard Patches held by black); **House Filled**
  (% of house Patches held by black).
- **Overall score**: weights all of the percentages plus the Yellow Ant's health.
  Rating bands:

  | | OK | Good | Great |
  |---|---|---|---|
  | Quick Game | 200,000 | 280,000 | 350,000 |
  | Full Game | 2,500,000 | 3,500,000 | 4,500,000 |

  The exact weights are not given [?].

**Experimental tools** (Experimental Game only) [pp.54-56]: Ant Info, **Barriers**
(walls or rocks), **Dig/Fill**, **Add Ants** (black/red), **Add Food** (1 or 20
pieces), **Drop Trails** (black/red nest, black/red trail, alarm), **Insecticide**
(spray/stream), Start Game. Option/Alt-click removes a barrier. If you add no
food, all the ants die.

## 9. Strategies in the manual  [pp.74-76]

- Hoard food, deny the reds; breed bigger, healthier ants than the reds.
- Skip breeders in a Quick Game.
- Recruit, take the ants to food, release; guard big food with **alarm-mode** ants.
- Contest food near the reds so their health drops; block with **rocks**; plug the
  red nest entrances with rocks to starve them.
- Lead the spider to the red nest.
- Attack only when you outnumber **and** out-health them; Yellow Ant as soldier;
  set a **high health warning**; protect the Yellow Ant, move it to the rear;
  hunt the Red Terminator.
- Dig deep holes in the red nest so the queen may drown in the rain.
- Full Game: place colonies to reach the house while keeping reds in check; red
  colonies surrounded on 4 sides by black are easy to invade. Occasionally
  sacrifice a colony by setting 100% Breeders to get many queens.
- Experimental ideas: trail directionality test, mazes, gladiator arena, "see
  your name in ants" with trail scent.

## 9b. Real ant biology, Part 2  [manual pp.89-133, selective]

Background the manual gives on real ants. Only facts that bear on simulation are
kept here.

**Life cycle and castes** [pp.89-92]
- Egg, larva, pupa (cocoon), adult. Total development 20-75 days. Eggs hatch in
  about 14 days; larvae grow 8-20 days over 4-5 instars; pupation 2-3 weeks.
  Adults never grow.
- Fertilised eggs become females, unfertilised eggs (laid rarely, at special
  times) become males. Larval care and feeding decide worker, soldier or queen.
- Nurses shift brood between chambers to hold about 77 F, and lick eggs clean.
  Larvae give nurses a sweet secretion that rewards nursing.
- Lifespans: queen 20+ years, worker about 1 year, male a few weeks.

**Colony life cycle** [pp.98-104]
- **Founding:** after the nuptial flight the queen removes her wings, seals
  herself into a tiny cell and rears the first brood from her own body reserves
  (claustral founding). Very few queens succeed; most fliers die within hours.
- **Ergonomic (growth) stage:** the first workers are small "minims". They take
  over foraging, digging and brood care so the queen only lays. Competition is
  minimal and the aim is fast, safe growth. Lasts one season to 5+ years.
- **Reproductive stage:** the colony starts producing males and new queens, more
  as the colony grows. Starting too early starves the colony.
- Colonies can also split (budding or fission), move, or keep several nests and
  shift brood when enemies appear.

**Food and trophallaxis** [p.107]
- Ants drink rather than eat. The crop is a shared "group stomach": a forager
  fills it, keeps what it needs and passes the rest mouth to mouth when it
  meets a nestmate (antennae touch first). Queen, nurses and larvae are fed this
  way, so it works as the colony's distribution network.

**Foraging** [pp.111-113]
- Scouts (older workers) search. A small find is carried home alone; a big one
  gets a trail home and recruits. Foragers die often and are expendable.
- Strategies combine hunting (solitary, trail-following, group), retrieving and
  defence, giving 48 combinations in the manual's scheme.
- Foraging only happens inside a temperature band, typically 20-30 degrees
  wide (extremes 0 C to 67 C). Humidity widens it, and rain stops foraging.

**Chemical communication** [pp.119-122]
- Pheromones are cheap to make but slow to fade, so signals cannot be changed
  quickly. Response depends on concentration: weak scent attracts, strong scent
  can trigger panic.
- Ants smell in stereo, comparing both antennae, and follow a trail up the
  gradient.
- Twelve response types; those listed: alarm (alarmed ants emit more alarm, which
  spreads a frenzy), simple attraction (trails laid on the way home, reinforced
  by every returning carrier, and not laid when food is gone, so the trail
  fades), recruitment, grooming, trophallaxis.

**Behaviour and self-regulation** [pp.126-133]
- Individuals perform only 20-40 distinct acts; complexity is emergent. There is
  no chain of command, so any ant can influence nearly any other, and local
  emergencies get local responses.
- Forager feedback: foragers keep fetching one food type while unloading is
  quick, and switch type when unloading slows, so colony need steers foraging
  with no orders.
- Egg laying is a feedback loop: larval pheromone, passed via nurses to the
  queen, raises her egg output when larvae reach the fourth instar. Too many or
  too few eggs wastes energy.
- Thermoregulation uses five methods: nest placement, nest construction, moving
  brood between chambers through the day, moving between nests, and body heat
  (ants warm up in the sun and carry heat in). Brood stages prefer different
  temperatures, and pupae want a drier chamber. Ants die if they dry out.

**Mapping to SimulAnt** (inference)
- Matches our design: local-only decisions, trails reinforced by returning
  carriers, no trail when food is gone, and gradient-following.
- Candidates not yet in the sim: trophallaxis as the only food distribution
  channel, a foraging temperature band, brood moved between chambers by
  temperature, larval pheromone feedback on the queen's egg rate, and minim
  workers in the first generation.

## 10. Ideas for SimulAnt  (design inferences, not facts about the original)

- Player influence should go through pheromone channels (alarm, recruit, trails),
  matching our local-only ant AI. SimAnt trails are **non-directional**, fade, and
  wash off in rain, which is cheap and emergent.
- The two **triangles** (behavior and caste) are a compact colony-level tuning
  UI without per-ant orders; Auto/Manual plus 3 presets is a cheap interaction.
- Health as hunger, with a draggable "feed me" threshold, gives the player a
  readable control knob.
- The original keeps off-screen Patches in a coarse background simulation, which
  matches our MacroEngine / MicroPatchEngine split [?].
- A battle table by caste is a simple deterministic input once seeded.

## 11. Open questions

- Info Window card contents beyond the Top Card and Head card. Part 2 was only
  partly read (see the header for the unread pages).
- Exact weights in the Status overall score.
- Machine-specific keyboard shortcuts (in a separate addendum, not in the PDF).
- Egg timing, colony size limits, how Auto mode chooses behaviour/caste.
- How many ants a Patch holds and the pixel scale of the Edit Window.

## 12. Corrections to the earlier version of these notes

- The first hatched ant becomes the Yellow Ant in **both** modes; the Full Game
  adds the queen-landing phase with a **Dig Hole / Start Brood** menu.
- World is **192 Patches** (house + yard), one active at a time; confirmed.
- Full Game win is **70% of Patches inside the house**, confirmed (not hedged).
- Trails are left by ants carrying food only, and are non-directional.
- Only the Yellow Ant recruits (5 or 10 at a time).
- Behavior triangle default in the manual figure is Forage 60 / Dig 20 / Nurse 20.

## Emulator tips (for a future attempt)

- Use **real Chrome**; the built-in Claude browser pane blocks the pointer lock
  the emulator wants.
- Even in Chrome the game cursor and clicks disagreed; menu clicks were unreliable.
