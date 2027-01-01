/*
    Excavation front progression: manages downward digging fronts and upward access shafts.

    Key concepts:
    - Fronts: tunneling paths that branch into chambers; tracked by (x,y,dir,progress)
    - Progress: accumulates until >= 1.0, then front advances one tile (max 8 steps/tick)
    - Dirt carriers: workers holding dirt from recent dig assigned to nearest active front
    - Work allocation: diggers assigned proportionally (1 per ~24 workers, capped to active fronts)
    - Upward shafts: special fronts that tunnel UP toward surface to create new entrances
    - Chamber carving: creates 6-tile radius chamber at front position (optional "force dig")

    Determinism: Uses seeded RNG for direction selection, workaround for older saved states.

    This creates emergent topology:
    - Fronts naturally follow easier paths (stay in tunnel/chamber)
    - Branching creates redundancy (multiple paths to food)
    - Chamber spacing (checked after 10 tiles) prevents overlap
    - New entrance shafts provide escape routes if main entrance is blocked
*/

import { TERRAIN } from './world.js';
import { isFamineForagingDigger } from './ant/vitals.js';
import { carryingTypeFor } from './ant/constants.js';

// Alive, an idle-handed worker, not too hurt or hungry, and not pulled off
// digging by famine. Written as "not below" so a NaN vital passes, as it
// always has in the digger search.
function isFitToDig(ant, colony, config) {
  return ant.alive && ant.role === 'worker' && !ant.carrying?.type
    && !(ant.health < ant.healthMax * 0.35 || ant.hunger < ant.hungerMax * 0.25)
    && !isFamineForagingDigger(ant, colony, config);
}

const CARDINAL_DIRS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

const TURN_OPTIONS = [0, -1, 1];
const DIGGER_ASSIGNMENT_RADIUS2 = 2;
// Branch fronts may only spawn within this fraction of the world width of the
// colony's home column. 1/4 splits the map evenly between nests at 1/4 and 3/4.
const BRANCH_TERRITORY_HALF_WIDTH_FRACTION = 0.25;

export class DigSystem {
  constructor(world, colony, rng) {
    this.world = world;
    this.colony = colony;
    this.rng = rng;
    this.autoDig = false;
    this.fronts = [];
    this.maxFronts = 10;
    // Upward shafts that dig toward the surface to create new entrances.
    // Each has {x, y, progress, startY} — always moves dir=3 (up / [0,-1]).
    this.upwardShafts = [];
    // Callback fired when an upward shaft breaches near the surface.
    // Signature: onNewEntrance(x, y).
    this.onNewEntrance = null;

    this.#seedInitialFronts();
  }

  setWorld(world) {
    this.world = world;
    this.#clampFrontsToWorld();
  }

  update(config) {
    const workerCount = this.colony._aliveWorkerCount || 0;
    if (!this.autoDig && workerCount === 0) {
      this.#updateUpwardShafts(config);
      this.publishFronts();
      return;
    }
    if (this.fronts.length === 0) this.#seedInitialFronts();

    const activeWorkers = this.autoDig ? Math.max(workerCount, 30) : workerCount;

    // Staff more fronts when more of the workforce is allocated to digging:
    // count the available dig-focus workers and map them to fronts via
    // digWorkersPerFront (lower = more aggressive). Floor at the legacy
    // one-front-per-24-workers baseline so low dig allocations are unaffected.
    const digWorkersPerFront = Math.max(1, config.digWorkersPerFront ?? 4);
    // Workers fit to dig, in list order: counted here and searched once per
    // front below. Nothing in this update changes the fields the test reads
    // except the chosen digger's cargo, and a chosen digger is skipped anyway
    // (v0.83.10).
    const fit = this._fitWorkers ??= [];
    fit.length = 0;
    let digFocusAvailable = 0;
    for (let i = 0; i < this.colony.ants.length; i += 1) {
      const ant = this.colony.ants[i];
      if (!isFitToDig(ant, this.colony, config)) continue;
      fit.push(ant);
      if (ant.workFocus === 'dig' && ant.health >= ant.healthMax * 0.35
          && ant.hunger >= ant.hungerMax * 0.25) digFocusAvailable += 1;
    }
    const baselineFronts = Math.max(1, Math.floor(activeWorkers / 24));
    const supplyFronts = Math.ceil(digFocusAvailable / digWorkersPerFront);
    const assignedFronts = Math.min(this.fronts.length, Math.max(baselineFronts, supplyFronts));
    const activeDiggerIds = new Set();
    // Record which fronts are dug this tick and by whom (`staffed`,
    // `diggerId`). Published to the colony so recruits head for a free front
    // instead of queueing behind a busy one (only one ant digs a front at a
    // time). Kept on the front so it survives save/load.
    for (let i = 0; i < this.fronts.length; i += 1) {
      this.fronts[i].staffed = i < assignedFronts;
      this.fronts[i].diggerId = null;
    }

    for (let i = 0; i < assignedFronts; i += 1) {
      const front = this.fronts[i];
      const digger = this.#findNearestAvailableWorker(front, activeDiggerIds, fit);
      if (!digger) continue;
      front.diggerId = digger.id;

      activeDiggerIds.add(digger.id);

      const work = this.autoDig ? 1.4 : 0.7 + this.rng.range(0, 0.5);
      front.progress += work;

      let excavatedVolume = 0;
      let safetySteps = 0;
      while (front.progress >= 1 && safetySteps < 8
          && Math.hypot(digger.x - front.x, digger.y - front.y) <= Math.SQRT2) {
        front.progress -= 1;
        // Dirt only exists when soil was actually removed. The old check
        // (lastAdvanceTick delta) also fired when the front merely walked
        // through existing tunnel, minting phantom dirt that inflated the
        // surface mounds without any matching excavation.
        excavatedVolume += this.#advanceFront(front, config, false);
        safetySteps += 1;
      }

      if (excavatedVolume > 0 && !digger.carrying?.type) {
        digger.carrying = { type: 'dirt', amount: excavatedVolume };
      }

      if (!Number.isFinite(front.progress) || front.progress < 0 || safetySteps >= 8) {
        front.progress = 0;
      }
      // Work banks while the digger walks over; cap it at the same limit
      // serialize() applies, or a reloaded game diverges from a live one.
      front.progress = this.#sanitizeProgress(front.progress);
    }

    if (this.fronts.length < this.maxFronts && this.rng.chance(0.005 + activeWorkers / 90000)) {
      this.#spawnBranchFront();
    }

    this.fronts.sort((a, b) => b.lastAdvanceTick - a.lastAdvanceTick);
    this.#updateDirtCarriers();
    this.#updateUpwardShafts(config);

    this.publishFronts();
  }

  /**
   * Expose front positions so dig-focus workers can navigate toward them.
   * `staffed`: the front is among those worked last update (fronts never
   * updated count as staffed); `diggerId`: who dug it, or null.
   */
  publishFronts() {
    this.colony.setDigFronts(this.fronts.map((f) => ({
      x: f.x,
      y: f.y,
      staffed: f.staffed !== false,
      diggerId: typeof f.diggerId === 'string' ? f.diggerId : null,
    })));
  }


  #updateDirtCarriers() {
    const ants = this.colony.ants;
    for (let i = 0; i < ants.length; i += 1) {
      const ant = ants[i];
      if (!ant.alive || ant.role !== 'worker') continue;
      ant.carryingType = carryingTypeFor(ant.carrying?.type);
    }
  }

  #findNearestAvailableWorker(front, unavailableIds, ants) {
    let nearestDigger = null;
    // Recruitment guides walking. Work starts only when an ant can reach the front.
    let nearestDiggerDist2 = DIGGER_ASSIGNMENT_RADIUS2 + 1;
    let nearestAny = null;
    let nearestAnyDist2 = DIGGER_ASSIGNMENT_RADIUS2 + 1;

    for (let i = 0; i < ants.length; i += 1) {
      const ant = ants[i];
      const dx = ant.x - front.x;
      const dy = ant.y - front.y;
      const d2 = dx * dx + dy * dy;

      // Dig-focus workers get priority among adjacent ants.
      if (ant.workFocus === 'dig') {
        if (d2 < nearestDiggerDist2 && !unavailableIds.has(ant.id)) {
          nearestDiggerDist2 = d2;
          nearestDigger = ant;
        }
      } else if (d2 <= 2 && d2 < nearestAnyDist2 && !unavailableIds.has(ant.id)) {
        // Only dig-focus workers walk to a front, so any other worker counts
        // only when it is already adjacent. Otherwise a non-digger resting in
        // the nest would claim the front (diggerId) without ever digging it.
        nearestAnyDist2 = d2;
        nearestAny = ant;
      }
    }

    // Prefer dig-focus workers, fall back to any available worker
    return nearestDigger || nearestAny;
  }

  toggleAutoDig() {
    this.autoDig = !this.autoDig;
    return this.autoDig;
  }

  forceChamberAtActiveFront(config) {
    const front = this.fronts[0];
    if (!front) return false;
    return this.#createChamber(front, config) > 0;
  }

  serialize() {
    return {
      autoDig: this.autoDig,
      fronts: this.fronts,
      upwardShafts: this.upwardShafts,
    };
  }

  loadFromSerialized(data) {
    this.autoDig = Boolean(data?.autoDig);
    this.fronts = Array.isArray(data?.fronts)
      ? data.fronts
          .filter((front) => this.world.inBounds(front.x, front.y))
          .map((front) => ({
            x: Math.max(0, Math.min(this.world.width - 1, Number(front.x) || 0)),
            y: Math.max(this.world.nestY + 2, Math.min(this.world.height - 1, Number(front.y) || 0)),
            dir: this.#sanitizeDir(front.dir),
            progress: this.#sanitizeProgress(front.progress),
            age: this.#sanitizeCounter(front.age),
            stepsSinceChamber: this.#sanitizeCounter(front.stepsSinceChamber),
            lastAdvanceTick: this.#sanitizeCounter(front.lastAdvanceTick),
            staffed: front.staffed !== false,
            diggerId: typeof front.diggerId === 'string' ? front.diggerId : null,
          }))
      : [];
    if (this.fronts.length === 0) this.#seedInitialFronts();
    this.upwardShafts = Array.isArray(data?.upwardShafts)
      ? data.upwardShafts
          .filter((s) => this.world.inBounds(s.x, s.y))
          .map((s) => ({
            x: Math.max(0, Math.min(this.world.width - 1, Number(s.x) || 0)),
            y: Math.max(this.world.nestY, Math.min(this.world.height - 1, Number(s.y) || 0)),
            startY: Number(s.startY) || s.y,
            breachY: this.#clampBreachY(Number(s.breachY)),
            progress: this.#sanitizeProgress(s.progress),
          }))
      : [];
  }

  #seedInitialFronts() {
    const homeX = this.colony.homeX ?? this.world.nestX;
    const baseY = (this.colony.homeY ?? this.world.nestY) + 3;
    this.fronts = [
      { x: homeX, y: baseY, dir: 1, progress: 0, age: 0, stepsSinceChamber: 0, lastAdvanceTick: 0 },
      { x: homeX - 2, y: baseY + 1, dir: 2, progress: 0, age: 0, stepsSinceChamber: 0, lastAdvanceTick: 0 },
      { x: homeX + 2, y: baseY + 1, dir: 0, progress: 0, age: 0, stepsSinceChamber: 0, lastAdvanceTick: 0 },
    ].filter((front) => this.world.inBounds(front.x, front.y));
  }

  #clampFrontsToWorld() {
    this.fronts = this.fronts.filter((front) => this.world.inBounds(front.x, front.y));
    if (this.fronts.length === 0) this.#seedInitialFronts();
  }

  // Returns the number of soil tiles removed by the advance. Advancing through
  // existing tunnel/chamber returns zero.
  #advanceFront(front, config, forcedChamber) {
    const next = this.#pickNextTile(front);
    if (!next) return 0;

    if (forcedChamber || this.#shouldCreateChamber(front)) {
      const excavatedVolume = this.#createChamber(front, config);
      if (excavatedVolume > 0) return excavatedVolume;
    }

    let excavatedVolume = 0;
    const terrain = this.world.terrain[this.world.index(next.x, next.y)];
    if (terrain === TERRAIN.SOIL) {
      excavatedVolume += this.#carveTunnel(next.x, next.y, config, front);
      if (this.rng.chance(0.12)) {
        excavatedVolume += this.#carveTunnel(
          next.x + CARDINAL_DIRS[front.dir][1],
          next.y + CARDINAL_DIRS[front.dir][0],
          config,
          front,
        );
      }
    } else if (terrain !== TERRAIN.TUNNEL && terrain !== TERRAIN.CHAMBER) {
      return 0;
    }

    front.x = next.x;
    front.y = next.y;
    front.dir = next.dir;
    front.age += 1;
    front.stepsSinceChamber += 1;
    front.lastAdvanceTick += 1;
    return excavatedVolume;
  }

  #pickNextTile(front) {
    let best = null;

    for (let i = 0; i < TURN_OPTIONS.length; i += 1) {
      const turn = TURN_OPTIONS[(i + this.rng.int(TURN_OPTIONS.length)) % TURN_OPTIONS.length];
      const dir = (front.dir + turn + CARDINAL_DIRS.length) % CARDINAL_DIRS.length;
      const nx = front.x + CARDINAL_DIRS[dir][0];
      const ny = front.y + CARDINAL_DIRS[dir][1];
      if (!this.world.inBounds(nx, ny) || ny <= this.world.nestY + 1) continue;

      const terrain = this.world.terrain[this.world.index(nx, ny)];
      if (terrain === TERRAIN.WALL || terrain === TERRAIN.WATER || terrain === TERRAIN.HAZARD) continue;

      best = { x: nx, y: ny, dir };
      if (turn === 0) break;
    }

    if (best) return best;

    for (let d = 0; d < CARDINAL_DIRS.length; d += 1) {
      const nx = front.x + CARDINAL_DIRS[d][0];
      const ny = front.y + CARDINAL_DIRS[d][1];
      if (!this.world.inBounds(nx, ny) || ny <= this.world.nestY + 1) continue;

      const terrain = this.world.terrain[this.world.index(nx, ny)];
      if (terrain === TERRAIN.WALL || terrain === TERRAIN.WATER || terrain === TERRAIN.HAZARD) continue;

      return { x: nx, y: ny, dir: d };
    }

    return null;
  }

  #shouldCreateChamber(front) {
    if (front.stepsSinceChamber < 10) return false;
    const chance = front.stepsSinceChamber > 28 ? 0.08 : 0.035;
    return this.rng.chance(chance);
  }

  #createChamber(front, config) {
    const chamberW = 4 + this.rng.int(4);
    const chamberH = 3 + this.rng.int(3);
    const rx = Math.floor(chamberW / 2);
    const ry = Math.floor(chamberH / 2);
    let carved = 0;

    for (let oy = -ry; oy <= ry; oy += 1) {
      for (let ox = -rx; ox <= rx; ox += 1) {
        const x = front.x + ox;
        const y = front.y + oy;
        if (!this.world.inBounds(x, y) || y <= this.world.nestY + 1) continue;

        const ellipse = (ox * ox) / (rx * rx + 0.01) + (oy * oy) / (ry * ry + 0.01);
        if (ellipse > 1.15) continue;

        const idx = this.world.index(x, y);
        if (this.world.terrain[idx] === TERRAIN.SOIL) {
          this.world.setTerrain(idx, TERRAIN.CHAMBER);
          this.colony.recordExcavation(1, x, y);
          this.world.depositToHome(idx, config.digHomeBoost, Infinity, this.colony.id);
          carved += 1;
        } else if (this.world.terrain[idx] === TERRAIN.TUNNEL) {
          this.world.setTerrain(idx, TERRAIN.CHAMBER);
        }
      }
    }

    if (carved === 0) return 0;

    front.stepsSinceChamber = 0;
    const branchDirs = CARDINAL_DIRS.map((_, dir) => dir);
    for (let i = branchDirs.length - 1; i > 0; i -= 1) {
      const j = this.rng.int(i + 1);
      [branchDirs[i], branchDirs[j]] = [branchDirs[j], branchDirs[i]];
    }

    let branchesCreated = 0;
    for (let i = 0; i < branchDirs.length && branchesCreated < 2; i += 1) {
      if (this.fronts.length >= this.maxFronts) break;
      const dir = branchDirs[i];
      const bx = front.x + CARDINAL_DIRS[dir][0] * rx;
      const by = front.y + CARDINAL_DIRS[dir][1] * ry;
      if (!this.world.inBounds(bx, by) || by <= this.world.nestY + 1) continue;
      const terrain = this.world.terrain[this.world.index(bx, by)];
      if (terrain !== TERRAIN.TUNNEL && terrain !== TERRAIN.CHAMBER) continue;
      if (this.fronts.some((candidate) => candidate.x === bx && candidate.y === by)) continue;
      this.fronts.push({ x: bx, y: by, dir, progress: 0, age: 0, stepsSinceChamber: 0, lastAdvanceTick: 0 });
      branchesCreated += 1;
    }

    // Deep chambers may trigger an upward shaft to create a new entrance.
    // Requires: chamber is at least 12 tiles below surface, max 3 shafts,
    // and a pseudo-random chance (8%) per qualifying chamber.
    const depth = front.y - this.world.nestY;
    if (depth >= 12 && this.upwardShafts.length < 3 && this.rng.chance(0.08)) {
      this.#spawnUpwardShaft(front.x, front.y, config);
    }

    return carved;
  }

  // Returns one when a SOIL tile was converted to tunnel, otherwise zero.
  #carveTunnel(x, y, config, front) {
    if (!this.world.inBounds(x, y) || y <= this.world.nestY + 1) return 0;
    const idx = this.world.index(x, y);
    const terrain = this.world.terrain[idx];
    if (terrain === TERRAIN.WALL || terrain === TERRAIN.WATER || terrain === TERRAIN.HAZARD) return 0;

    let carved = 0;
    if (terrain === TERRAIN.SOIL) {
      this.world.setTerrain(idx, TERRAIN.TUNNEL);
      this.colony.recordExcavation(1, x, y);
      this.world.depositToHome(idx, config.digHomeBoost, Infinity, this.colony.id);
      carved = 1;
    }

    if (front) {
      front.lastAdvanceTick += 1;
    }
    return carved;
  }

  #spawnBranchFront() {
    if (this.fronts.length >= this.maxFronts) return;
    for (let tries = 0; tries < 24; tries += 1) {
      const x = this.rng.int(this.world.width);
      const y = this.rng.int(this.world.height - this.world.nestY - 3) + this.world.nestY + 3;
      const idx = this.world.index(x, y);
      const terrain = this.world.terrain[idx];
      if (terrain !== TERRAIN.TUNNEL && terrain !== TERRAIN.CHAMBER) continue;
      // Branch only from this colony's own tunnels (both nests share one
      // terrain grid), and keep clear of its own entrance shaft. Both checks
      // used to key off world.nestX, which is the black nest only.
      const homeX = this.colony.homeX ?? this.world.nestX;
      if (Math.abs(x - homeX) > this.world.width * BRANCH_TERRITORY_HALF_WIDTH_FRACTION) continue;
      if (Math.abs(x - homeX) < 8 && y < this.world.nestY + 12) continue;

      this.fronts.push({
        x,
        y,
        dir: this.rng.int(CARDINAL_DIRS.length),
        progress: 0,
        age: 0,
        stepsSinceChamber: 0,
        lastAdvanceTick: 0,
      });
      return;
    }
  }

  /**
   * Spawns an upward shaft from a deep chamber location.
   *
   * The emergence target is pseudo-randomized on both axes so the 2D nest
   * view can symbolize a more varied 3D tunnel network.
   */
  #spawnUpwardShaft(chamberX, chamberY, config) {
    const { targetX, breachY } = this.#pickSurfaceEmergenceTarget(chamberX);
    const shaftStartY = Math.max(this.world.nestY + 2, chamberY - 1);

    // Carve a horizontal connector from chamber to shaft start so the
    // eventual surface entrance is connected to the existing colony.
    const xStep = targetX >= chamberX ? 1 : -1;
    for (let x = chamberX; x !== targetX + xStep; x += xStep) {
      this.#carveTunnel(x, shaftStartY, config, null);
    }

    // Start the shaft from just above the chamber
    this.upwardShafts.push({
      x: targetX,
      y: shaftStartY,
      startY: chamberY,
      breachY,
      progress: 0,
    });
  }

  #pickSurfaceEmergenceTarget(chamberX) {
    // Pick a random x offset so the entrance doesn't stack on existing ones.
    const sign = this.rng.chance(0.5) ? 1 : -1;
    const offset = 15 + this.rng.int(26); // 15-40 tiles away
    let targetX = chamberX + sign * offset;
    // Clamp to world bounds with margin
    targetX = Math.max(3, Math.min(this.world.width - 4, targetX));

    // Breach at the surface yard (entranceY) so dig-generated mounds appear
    // in the visible surface band alongside the starter entrance, rather
    // than pinned to the surface/underground boundary at the bottom of the
    // surface view. Jitter slightly so openings don't look uniform.
    const yJitter = this.rng.int(3) - 1; // -1, 0, +1
    const breachY = this.#clampBreachY((this.world.entranceY ?? this.world.nestY) + yJitter);
    return { targetX, breachY };
  }

  /**
   * Advances all upward shafts one step toward the surface.
   *
   * Each shaft carves a 3-wide tunnel upward at ~0.6 units/tick.
   * When it reaches nestY, it breaches the surface: carves a flared
   * entrance and fires the onNewEntrance callback.
   */
  #updateUpwardShafts(config) {
    if (this.upwardShafts.length === 0) return;

    for (let i = this.upwardShafts.length - 1; i >= 0; i -= 1) {
      const shaft = this.upwardShafts[i];
      shaft.progress += 0.6;

      const breachY = Number.isFinite(shaft.breachY) ? shaft.breachY : this.world.nestY;

      while (shaft.progress >= 1 && shaft.y > breachY) {
        shaft.progress -= 1;
        shaft.y -= 1; // move up

        // Carve a 3-wide tunnel at the current y level
        for (let dx = -1; dx <= 1; dx += 1) {
          const cx = shaft.x + dx;
          if (!this.world.inBounds(cx, shaft.y)) continue;
          const idx = this.world.index(cx, shaft.y);
          const terrain = this.world.terrain[idx];
          if (terrain === TERRAIN.SOIL) {
            this.world.setTerrain(idx, TERRAIN.TUNNEL);
            this.colony.recordExcavation(1, cx, shaft.y);
            this.world.depositToHome(idx, config.digHomeBoost ?? 0.9, Infinity, this.colony.id);
          }
        }
      }

      // Shaft has reached the surface — create the entrance
      if (shaft.y <= breachY) {
        this.#breachSurface(shaft, config);
        this.upwardShafts.splice(i, 1);
      }
    }
  }

  /**
   * Carves a flared entrance at the surface where an upward shaft emerges.
   *
   * Creates a 5-wide opening at the surface (matching the initial entrance
   * style) and fires the onNewEntrance callback so SimulationCore can
   * register the new entrance for pheromone painting and ant navigation.
   */
  #breachSurface(shaft, config) {
    const sx = shaft.x;
    const sy = this.#clampBreachY(shaft.breachY ?? (this.world.entranceY ?? this.world.nestY));

    // Carve flared entrance: 5 tiles wide at surface, 3 tiles wide just below
    for (let dy = 0; dy <= 2; dy += 1) {
      const y = sy + dy;
      const width = dy === 0 ? 2 : 1; // wider flare at surface level
      for (let dx = -width; dx <= width; dx += 1) {
        const cx = sx + dx;
        if (!this.world.inBounds(cx, y)) continue;
        const idx = this.world.index(cx, y);
        const terrain = this.world.terrain[idx];
        if (terrain === TERRAIN.SOIL || terrain === TERRAIN.GROUND) {
          this.world.setTerrain(idx, TERRAIN.TUNNEL);
          this.world.depositToHome(idx, config.digHomeBoost ?? 0.9, Infinity, this.colony.id);
        }
      }
    }

    // Also ensure the surface tile itself is passable
    if (this.world.inBounds(sx, sy)) {
      this.world.setTerrain(this.world.index(sx, sy), TERRAIN.TUNNEL);
    }

    if (this.onNewEntrance) {
      this.onNewEntrance(sx, sy);
    }
  }

  #clampBreachY(value) {
    const target = Number.isFinite(value) ? value : (this.world.entranceY ?? this.world.nestY);
    const base = this.world.entranceY ?? this.world.nestY;
    // Keep breach inside the surface band so the mound renders in the yard.
    const min = Math.max(0, base - 1);
    const max = Math.min(this.world.nestY, base + 1);
    return Math.max(min, Math.min(max, target));
  }

  #sanitizeDir(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return ((Math.floor(num) % CARDINAL_DIRS.length) + CARDINAL_DIRS.length) % CARDINAL_DIRS.length;
  }

  #sanitizeProgress(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.min(num, 4);
  }

  #sanitizeCounter(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.floor(num);
  }
}
