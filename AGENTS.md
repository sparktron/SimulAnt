# AGENTS.md — SimulAnt

Vanilla JavaScript ant colony simulation. No build step, no package manager, no framework.

## Key Commands

```bash
# Dev server (pick one)
python3 -m http.server 8000
node server.js

# Run all tests
node --test test/*.mjs

# Run a single test file
node --test test/ant.test.mjs

# Run tests matching a name pattern
node --test --test-name-pattern="forage" test/*.mjs
```

Open at http://localhost:8000 after starting the server.

## Key Entry Points

| Purpose | File |
|---|---|
| Simulation config (60+ params) | `src/main.js` lines 38–108 |
| Ant state machine | `src/sim/ant.js` |
| Colony state, tick order, public methods | `src/sim/colony.js` |
| Brood, queen, food store, nest chores, saves | `src/sim/colony/` |
| Tick orchestration | `src/sim/core/TickScheduler.js` |
| World terrain + pheromones | `src/sim/world.js` |
| Pheromone foraging strategy + experiment log | `docs/pheromone-strategy.md` |
| Core simulation architecture (deterministic tick contract) | `docs/core-simulation-architecture.md` |
| Surface rendering | `src/render/SurfaceRenderer.js` |
| Nest rendering | `src/render/NestRenderer.js` |

Read `docs/core-simulation-architecture.md` before editing `TickScheduler`,
`MacroEngine`, or `MicroPatchEngine` — it documents the deterministic tick
contract in detail.

## Non-Obvious Patterns

**No package.json, no npm.** Never run `npm install`, `npm test`, or any npm command. Tests use Node's built-in `node:test` runner directly.

**Determinism is a hard contract.** All randomness must go through `SeededRng` in `src/sim/rng.js`. Never use `Math.random()` in simulation code — it breaks reproducibility and test isolation.

**Tick order is fixed.** `TickScheduler` enforces: `MacroEngine → MicroPatchEngine`. Inside Micro: `colony.update() → digSystem.update() → world.updatePheromones()`. Changing this order produces different simulation outcomes — treat it as immutable.

**Typed arrays for world state.** `world.terrain` is `Uint8Array`, pheromone fields are `Float32Array`. Don't replace with plain arrays — performance and memory layout depend on this.

**Spatial hash for ants.** `_antGrid` is a `Map<"x,y", count>` updated on every move. Always maintain it when writing ant movement code; skipping it breaks occupancy checks silently.

**Ant AI is purely local.** Each ant decides using only its immediate state and pheromone readings — there is no central director. Colony-level behavior is emergent. Don't add global coordination; work through pheromone channels and state machine transitions in `src/sim/ant.js`.

**Pheromone/foraging tuning is documented — read it first.** Before changing food-trail behavior (deposit, evaporation, diffusion, following, gravitation, vision radius) read [docs/pheromone-strategy.md](docs/pheromone-strategy.md). It records every tactic already A/B-tested, including a "What FAILED — do NOT retry" table (e.g. lowering vision, stronger/stickier trails, `followAlpha` sharpening, diffusion merging). Update that file when you run a new pheromone experiment so failed approaches aren't repeated.

**Two independent cameras.** Surface and Nest views each have their own pan/zoom state. `InputRouter` routes pointer events to the active view's handler. Don't bypass InputRouter for view-specific interactions.

## Code Conventions

```js
// ES6 modules throughout — always use named exports
export class Colony { ... }
export { TERRAIN };

// Terrain constants from world.js — use the named constant, never a raw integer
import { TERRAIN } from '../sim/world.js';
world.terrain[idx] = TERRAIN.WALL;  // not: world.terrain[idx] = 2;

// Config values live in state.config (set in main.js)
// Read them from the config object; never hardcode magic numbers
const evap = state.config.pheromoneEvapRate;
```

## Testing Rules

- Every new simulation behavior needs a test in `test/`.
- Tests must be deterministic: initialize `SeededRng` with a fixed seed, never rely on wall-clock time or `Math.random()`.
- No mocking the simulation core — tests import real classes and run real ticks.
- Don't add external test libraries; `node:test` and `node:assert/strict` are the only test dependencies.

## Boundaries

**Always:**
- Commit changes immediately after completing any code edit (project rule).
- Bump `VERSION` (repo root) on every code change using Semantic Versioning (`MAJOR.MINOR.PATCH`):
  - **PATCH** — backward-compatible bug fix
  - **MINOR** — backward-compatible new feature or behavior
  - **MAJOR** — incompatible change to public API or saved-state format
  - Include the new version in the commit message, e.g. `fix(ant): clamp prevTurn — v0.1.1`
  - Pure docs or test-only changes do not require a version bump
- Push all commits to the user's local branch (fast-forward-merge the worktree branch into the user's checked-out branch). If you cannot push, tell the user in ALL CAPS.
- After each code change, announce the expected version the user should see in the browser (e.g. "→ should show v0.10.17").
- Use `SeededRng` for all in-simulation randomness.
- Run `node --test test/*.mjs` before committing simulation or world changes.

**Ask first:**
- Changing tick order in `TickScheduler`.
- Modifying world dimensions (currently hardcoded 256×256 in several places).
- Adding new external dependencies.

**Never:**
- Run npm or any Node package manager commands (no package.json exists).
- Use `Math.random()` inside `src/sim/`.
- Commit `localStorage` data, `.env` files, or secrets.

## Where to find deeper context

| Topic | Document |
|---|---|
| Current state | `docs/STATUS.md` |
| Roadmap | `docs/open-items-todo.md` |
| Architecture | `docs/core-simulation-architecture.md` |
