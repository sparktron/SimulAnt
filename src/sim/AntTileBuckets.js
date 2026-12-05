/*
    Per-tile buckets of ants for neighbour scans (v0.83.9, performance only).

    Replaces the `Map<"x,y", Ant[]>` that CombatSystem.#startDuels and
    Colony.#runTrophallaxis built every tick. Same contents, same order:
    each tile's chain lists its ants in list order, so scans that walk a
    tile's chain see ants exactly as they saw the Map bucket array.

    - `build()` returns false, leaving the buckets empty, when a kept ant is
      not on an integer in-grid tile. Callers then use their Map path, so odd
      positions keep the old behaviour exactly.
    - `first(x, y)` is -1 off the grid (the Map had no ants there either).
    - Heads persist between builds; only the tiles used by the previous build
      are reset, so a build costs O(ants), not O(tiles).
*/
export class AntTileBuckets {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.head = new Int32Array(0);
    this.next = new Int32Array(0);
    this.ants = [];
    this.count = 0;
    this._touched = new Int32Array(0);
    this._touchedCount = 0;
  }

  #reset(width, height) {
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.head = new Int32Array(width * height).fill(-1);
      this._touchedCount = 0;
      return;
    }
    const head = this.head;
    const touched = this._touched;
    for (let i = 0; i < this._touchedCount; i += 1) head[touched[i]] = -1;
    this._touchedCount = 0;
  }

  /** Bucket the ants for which `keep(ant)` is true. */
  build(ants, width, height, keep) {
    this.#reset(width, height);
    const list = this.ants;
    let n = 0;
    for (let i = 0; i < ants.length; i += 1) {
      const ant = ants[i];
      if (!keep(ant)) continue;
      if (!isGridTile(ant.x, ant.y, width, height)) {
        list.length = 0;
        this.count = 0;
        return false;
      }
      list[n] = ant;
      n += 1;
    }
    list.length = n;
    this.count = n;
    if (this.next.length < n) {
      const cap = Math.max(n, this.next.length * 2, 64);
      this.next = new Int32Array(cap);
      this._touched = new Int32Array(cap);
    }
    const head = this.head;
    const next = this.next;
    const touched = this._touched;
    // Backwards onto chain heads, so each chain is in list order.
    for (let i = n - 1; i >= 0; i -= 1) {
      const ant = list[i];
      const idx = ant.y * width + ant.x;
      if (head[idx] === -1) touched[this._touchedCount++] = idx;
      next[i] = head[idx];
      head[idx] = i;
    }
    return true;
  }

  /** Index (into `ants`) of the first ant on (x, y), or -1. Walk with `next`. */
  first(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return -1;
    return this.head[y * this.width + x];
  }
}

export function isGridTile(x, y, width, height) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
}
