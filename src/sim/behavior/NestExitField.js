import { DIRS } from '../ant/constants.js';
import { TERRAIN_LOG_SIZE } from '../world.js';

/*
    Per-colony walking-distance field from every underground tile to the
    nearest of the colony's entrance mouths.

    Why: greedy "step to the neighbour closest to the mouth" steering has no
    memory, so an ant in a chamber whose straight line to the mouth is blocked
    by soil (a pocket beside a dug breach shaft, a chamber under the mouth that
    connects only sideways) flips between two tiles forever. Descending this
    field always makes progress along a real tunnel path.

    Domain: structural underground tiles (TUNNEL/CHAMBER) plus the mouth tiles
    themselves, 8-connected to match ant movement. Surface tiles are excluded so
    the field never routes through another colony's nest via the surface.

    Instant mode is derived state (never serialized): a pure function of the
    current terrain and entrance list, rebuilt lazily whenever either changes.
    Lagged-scent mode (the default) carries history (a change is still
    spreading, a cut-off pocket is still fading), so its distances are saved
    with the colony (serializeScent / loadScent) to keep reloads identical.
*/
export const UNREACHABLE = -1;
// Lagged-scent mode: a cut-off pocket's values climb one step per tick and
// fade to UNREACHABLE once they pass this cap, like a scent dying out.
export const SCENT_DISTANCE_CAP = 1000;

export class NestExitField {
  constructor(world) {
    this.world = world;
    this.distance = new Int32Array(world.size).fill(UNREACHABLE);
    this._terrainVersion = -1;
    this._entranceKey = -1;
    // Lagged-scent mode state (config.exitScentField). Unused in instant mode.
    this._scentSeeded = false;
    this._scentNext = null;
    this._scentTiles = null;
    this._scentTileCount = 0;
    this._scentTerrainVersion = -1;
  }

  get scentSeeded() {
    return this._scentSeeded;
  }

  /**
   * Lagged mode (config.exitScentField): instead of rebuilding instantly when
   * terrain changes, every tile updates once per tick from its 8 neighbours'
   * previous-tick values, so a change spreads at one tile per tick like a
   * scent wavefront. Mouths are 0; other passable underground tiles are the
   * smallest neighbour value + 1. The first call seeds the steady state (an
   * established nest already smells of its exits).
   */
  stepScent(entrances) {
    const world = this.world;
    this._terrainVersion = -1;  // scent values are not instant distances
    if (!this._scentSeeded) {
      this._scentSeeded = true;
      this._scentNext = new Int32Array(world.size);
      this.#rebuild(entrances);
      return;
    }
    if (this._scentTerrainVersion !== world.terrainVersion) this.#collectScentTiles();

    const { width } = world;
    const prev = this.distance;
    const next = this._scentNext;
    next.fill(UNREACHABLE);
    for (const entrance of entrances) {
      if (!entrance || !world.inBounds(entrance.x, entrance.y)) continue;
      if (!world.isPassable(entrance.x, entrance.y)) continue;
      next[world.index(entrance.x, entrance.y)] = 0;
    }
    const tiles = this._scentTiles;
    for (let t = 0; t < this._scentTileCount; t += 1) {
      const idx = tiles[t];
      if (next[idx] === 0) continue;
      const x = idx % width;
      const y = (idx - x) / width;
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < DIRS.length; i += 1) {
        const nx = x + DIRS[i][0];
        const ny = y + DIRS[i][1];
        if (!world.inBounds(nx, ny)) continue;
        const d = prev[world.index(nx, ny)];
        if (d !== UNREACHABLE && d < best) best = d;
      }
      if (best + 1 <= SCENT_DISTANCE_CAP) next[idx] = best + 1;
    }
    this.distance = next;
    this._scentNext = prev;
  }

  /**
   * Sparse save form of the scent: [index, distance] pairs for every reachable
   * tile, ascending by index. Null until the scent is seeded.
   */
  serializeScent() {
    if (!this._scentSeeded) return null;
    const pairs = [];
    const distance = this.distance;
    for (let idx = 0; idx < distance.length; idx += 1) {
      if (distance[idx] !== UNREACHABLE) pairs.push([idx, distance[idx]]);
    }
    return pairs;
  }

  /**
   * Restores a saved scent. Returns false (leaving the field unseeded, so the
   * next step re-seeds the steady state) if the data is malformed.
   */
  loadScent(pairs) {
    if (!Array.isArray(pairs)) return false;
    const size = this.world.size;
    const distance = new Int32Array(size).fill(UNREACHABLE);
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length !== 2) return false;
      const [idx, value] = pair;
      if (!Number.isInteger(idx) || idx < 0 || idx >= size) return false;
      if (!Number.isInteger(value) || value < 0 || value > SCENT_DISTANCE_CAP) return false;
      distance[idx] = value;
    }
    this.distance = distance;
    this._terrainVersion = -1;  // scent values are not instant distances
    this._scentNext = new Int32Array(size);
    this._scentSeeded = true;
    this._scentTerrainVersion = -1;  // re-collect scent tiles on the next step
    return true;
  }

  #collectScentTiles() {
    const world = this.world;
    this._scentTerrainVersion = world.terrainVersion;
    if (!this._scentTiles) this._scentTiles = new Int32Array(world.size);
    let count = 0;
    for (let y = 0; y < world.height; y += 1) {
      for (let x = 0; x < world.width; x += 1) {
        if (world.isUndergroundTile(x, y) && world.isPassable(x, y)) {
          this._scentTiles[count++] = world.index(x, y);
        }
      }
    }
    this._scentTileCount = count;
  }

  /**
   * Rebuilds the field if terrain or the entrance list changed. Called once
   * per ant step that needs it, so the up-to-date check stays allocation-free.
   */
  ensureCurrent(entrances) {
    const world = this.world;
    const key = entranceKey(entrances, world.width);
    if (this._terrainVersion === world.terrainVersion && this._entranceKey === key) return;
    const caughtUp = this._entranceKey === key && this.#catchUp(entrances);
    this._terrainVersion = world.terrainVersion;
    this._entranceKey = key;
    if (!caughtUp) this.#rebuild(entrances);
  }

  /** Forgets the field, so the next ensureCurrent rebuilds it (for reuse). */
  invalidate() {
    this._terrainVersion = -1;
  }

  /**
   * Brings an instant field up to date by replaying the terrain writes since
   * it was built (World.terrainChangeAt) instead of rebuilding. Digging only
   * opens tiles, and an opened tile can only shorten paths, so each one is
   * relaxed outward from its reached neighbours. The result is exactly what a
   * rebuild gives. Returns false, leaving a full rebuild to the caller, when
   * the log does not cover the gap, a write was a bulk write, a mouth tile
   * changed, or a reached tile left the domain (a closed tile can lengthen
   * paths anywhere).
   */
  #catchUp(entrances) {
    const world = this.world;
    const from = this._terrainVersion;
    const to = world.terrainVersion;
    if (from < 0 || to - from >= TERRAIN_LOG_SIZE) return false;
    const { width } = world;
    for (let version = from + 1; version <= to; version += 1) {
      const idx = world.terrainChangeAt(version);
      if (idx < 0) return false;
      for (const entrance of entrances) {
        if (entrance && entrance.y * width + entrance.x === idx) return false;
      }
      const x = idx % width;
      const y = (idx - x) / width;
      const inDomain = world.isUndergroundTile(x, y) && world.isPassable(x, y);
      if (this.distance[idx] !== UNREACHABLE) {
        if (!inDomain) return false;
        continue;
      }
      if (inDomain) this.#relaxFrom(idx);
    }
    return true;
  }

  // Gives a newly opened tile the smallest reached neighbour + 1 and spreads
  // every resulting improvement outward. Each tile taken off the queue first
  // pulls the smallest of all its reached neighbours, so a tile first reached
  // through one neighbour still ends at its true distance; each lowered tile
  // is queued again (at most once at a time) until nothing improves.
  #relaxFrom(idx) {
    const world = this.world;
    const { width, size } = world;
    const distance = this.distance;
    const queue = sharedQueue(size);
    const queued = sharedMarks(size);
    let head = 0;
    let count = 1;
    queue[0] = idx;
    queued[idx] = 1;
    while (count > 0) {
      const cur = queue[head];
      head = head + 1 === size ? 0 : head + 1;
      count -= 1;
      queued[cur] = 0;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      let best = UNREACHABLE;
      for (let i = 0; i < DIRS.length; i += 1) {
        const nx = cx + DIRS[i][0];
        const ny = cy + DIRS[i][1];
        if (!world.inBounds(nx, ny)) continue;
        const d = distance[world.index(nx, ny)];
        if (d !== UNREACHABLE && (best === UNREACHABLE || d < best)) best = d;
      }
      if (best === UNREACHABLE) continue;
      if (distance[cur] === UNREACHABLE || best + 1 < distance[cur]) distance[cur] = best + 1;
      const next = distance[cur] + 1;
      for (let i = 0; i < DIRS.length; i += 1) {
        const nx = cx + DIRS[i][0];
        const ny = cy + DIRS[i][1];
        if (!world.inBounds(nx, ny)) continue;
        const nIdx = world.index(nx, ny);
        const d = distance[nIdx];
        if (d !== UNREACHABLE && d <= next) continue;
        if (!world.isUndergroundTile(nx, ny) || !world.isPassable(nx, ny)) continue;
        distance[nIdx] = next;
        if (queued[nIdx]) continue;
        queued[nIdx] = 1;
        let tail = head + count;
        if (tail >= size) tail -= size;
        queue[tail] = nIdx;
        count += 1;
      }
    }
  }

  distanceAt(x, y) {
    if (!this.world.inBounds(x, y)) return UNREACHABLE;
    return this.distance[this.world.index(x, y)];
  }

  #rebuild(entrances) {
    const world = this.world;
    const { width } = world;
    const distance = this.distance;
    const queue = sharedQueue(world.size);
    distance.fill(UNREACHABLE);

    let head = 0;
    let tail = 0;
    for (const entrance of entrances) {
      if (!entrance || !world.inBounds(entrance.x, entrance.y)) continue;
      if (!world.isPassable(entrance.x, entrance.y)) continue;
      const idx = world.index(entrance.x, entrance.y);
      if (distance[idx] !== UNREACHABLE) continue;
      distance[idx] = 0;
      queue[tail++] = idx;
    }

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx - x) / width;
      const next = distance[idx] + 1;
      for (let i = 0; i < DIRS.length; i += 1) {
        const nx = x + DIRS[i][0];
        const ny = y + DIRS[i][1];
        if (!world.inBounds(nx, ny)) continue;
        const nIdx = world.index(nx, ny);
        if (distance[nIdx] !== UNREACHABLE) continue;
        if (!world.isUndergroundTile(nx, ny) || !world.isPassable(nx, ny)) continue;
        distance[nIdx] = next;
        queue[tail++] = nIdx;
      }
    }
  }
}

// Order-sensitive 32-bit hash of the mouth tiles. Entrances are only ever
// appended or moved, so a collision would need a coincident edit and terrain
// version, and even a stale field only misroutes: steering still checks
// passability, so it can never walk an ant into soil.
function entranceKey(entrances, width) {
  let key = entrances.length;
  for (const entrance of entrances) {
    key = (Math.imul(key, 31) + entrance.y * width + entrance.x) | 0;
  }
  return key >>> 0;
}

// One BFS work queue shared by every field: a pass runs to completion before
// the next starts, so fields need not carry a world-sized queue each.
// The marks (1 = queued) are all back to 0 when a relax pass ends.
let queueBuffer = null;
let markBuffer = null;
function sharedQueue(size) {
  if (!queueBuffer || queueBuffer.length !== size) queueBuffer = new Int32Array(size);
  return queueBuffer;
}
function sharedMarks(size) {
  if (!markBuffer || markBuffer.length !== size) markBuffer = new Uint8Array(size);
  return markBuffer;
}
