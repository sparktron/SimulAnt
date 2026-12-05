/*
    Spatial index over the surface food-pellet list (v0.83.8, performance only).

    Contract:
    - Answers the same queries as a linear scan of the list, with the same
      result: findVisible returns the nearest untaken pellet with clear sight
      (ties keep list order) and findAvailableAt returns the first untaken
      pellet on a tile in list order.
    - One index per pellet array, shared by every colony that reads that array
      (both colonies share SimulationCore.foodPellets), so a pickup by either
      colony keeps the index current for both.
    - takenByAntId is read at query time, so claims need no index update.
    - Removal through remove() keeps the index current. Any other change to
      the array is caught by the length check, or by markDirty(), which
      Colony.setSurfaceFoodPellets calls once per tick so in-place edits made
      between ticks (moved pellets, a push paired with a splice) rebuild it.
    - Layout: 8×8-tile buckets over the world, each a singly linked chain of
      pellet ordinals (list position at build time) in ascending order, held in
      typed arrays so a rebuild allocates nothing. Removals keep the relative
      order of the rest, so ordinals still break distance ties correctly.
      Pellets outside the world grid go on an overflow chain that every query
      also checks; pellets with non-finite coordinates are left out (the
      linear scan never returns them either).
*/

const BUCKET_SIZE = 8;

const indexes = new WeakMap();

/** The shared index for a pellet array (created on first use). */
export function surfacePelletIndexFor(pellets) {
  let index = indexes.get(pellets);
  if (!index) {
    index = new SurfacePelletIndex(pellets);
    indexes.set(pellets, index);
  }
  return index;
}

export class SurfacePelletIndex {
  constructor(pellets) {
    this.pellets = pellets;
    this._width = -1;
    this._height = -1;
    this._bw = 0;
    this._bh = 0;
    this._head = new Int32Array(0);
    this._next = new Int32Array(0);
    this._byOrd = [];
    this._bucketOfOrd = new Int32Array(0); // -1 overflow, -2 not indexed
    this._overflow = -1;
    this._count = -1;
    this._dirty = true;
    this._candOrd = [];
    this._candD2 = [];
  }

  markDirty() {
    this._dirty = true;
  }

  isCurrent() {
    return !this._dirty && this._count === this.pellets.length;
  }

  ensureCurrent(width, height) {
    if (this._dirty || this._count !== this.pellets.length
        || width !== this._width || height !== this._height) {
      this.#rebuild(width, height);
    }
  }

  #bucketFor(px, py) {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return -2;
    if (px < 0 || py < 0 || px >= this._width || py >= this._height) return -1;
    return Math.floor(py / BUCKET_SIZE) * this._bw + Math.floor(px / BUCKET_SIZE);
  }

  #rebuild(width, height) {
    if (width !== this._width || height !== this._height) {
      this._width = width;
      this._height = height;
      this._bw = Math.ceil(width / BUCKET_SIZE);
      this._bh = Math.ceil(height / BUCKET_SIZE);
      this._head = new Int32Array(this._bw * this._bh);
    }
    const list = this.pellets;
    const n = list.length;
    if (this._next.length < n) {
      const cap = Math.max(n, this._next.length * 2, 64);
      this._next = new Int32Array(cap);
      this._bucketOfOrd = new Int32Array(cap);
    }
    const head = this._head;
    const next = this._next;
    const bucketOfOrd = this._bucketOfOrd;
    const byOrd = this._byOrd;
    head.fill(-1);
    this._overflow = -1;
    byOrd.length = n;
    // Walk the list backwards and push onto chain heads, so every chain ends
    // up in ascending ordinal (list) order.
    for (let i = n - 1; i >= 0; i -= 1) {
      const pellet = list[i];
      byOrd[i] = pellet;
      const b = this.#bucketFor(pellet.x, pellet.y);
      bucketOfOrd[i] = b;
      if (b >= 0) {
        next[i] = head[b];
        head[b] = i;
      } else if (b === -1) {
        next[i] = this._overflow;
        this._overflow = i;
      }
    }
    this._count = n;
    this._dirty = false;
  }

  /**
   * Call after splicing `pellet` out of the list. If the index was already
   * stale (dirty, or its count off from the list length) it stays stale: the
   * decrement keeps the count mismatch, so the next query still rebuilds.
   */
  remove(pellet) {
    this._count -= 1;
    const b = this.#bucketFor(pellet.x, pellet.y);
    if (b === -2) return;
    const next = this._next;
    const byOrd = this._byOrd;
    let prev = -1;
    let j = b >= 0 ? this._head[b] : this._overflow;
    while (j >= 0 && byOrd[j] !== pellet) {
      prev = j;
      j = next[j];
    }
    if (j < 0) {
      this._dirty = true;
      return;
    }
    if (prev >= 0) next[prev] = next[j];
    else if (b >= 0) this._head[b] = next[j];
    else this._overflow = next[j];
    byOrd[j] = null;
  }

  /** Nearest untaken pellet within `radius` with clear sight; ties keep list order. */
  findVisible(world, x, y, radius) {
    const r2 = radius * radius;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r2)) {
      return this.#findVisibleLinear(world, x, y, r2);
    }
    const reach = Math.sqrt(r2) + 1; // +1 tile guards float rounding at the rim
    const bx0 = Math.max(0, Math.floor((x - reach) / BUCKET_SIZE));
    const bx1 = Math.min(this._bw - 1, Math.floor((x + reach) / BUCKET_SIZE));
    const by0 = Math.max(0, Math.floor((y - reach) / BUCKET_SIZE));
    const by1 = Math.min(this._bh - 1, Math.floor((y + reach) / BUCKET_SIZE));
    const head = this._head;
    const next = this._next;
    const byOrd = this._byOrd;
    const candOrd = this._candOrd;
    const candD2 = this._candD2;
    let n = 0;
    for (let by = by0; by <= by1; by += 1) {
      const row = by * this._bw;
      for (let bx = bx0; bx <= bx1; bx += 1) {
        for (let j = head[row + bx]; j >= 0; j = next[j]) {
          const pellet = byOrd[j];
          if (pellet.takenByAntId != null) continue;
          const dx = pellet.x - x;
          const dy = pellet.y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 > r2) continue;
          candOrd[n] = j;
          candD2[n] = d2;
          n += 1;
        }
      }
    }
    for (let j = this._overflow; j >= 0; j = next[j]) {
      const pellet = byOrd[j];
      if (pellet.takenByAntId != null) continue;
      const dx = pellet.x - x;
      const dy = pellet.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      candOrd[n] = j;
      candD2[n] = d2;
      n += 1;
    }
    // Try candidates nearest first (list order on ties); the first with clear
    // sight is what the linear scan keeps.
    while (n > 0) {
      let pick = 0;
      for (let i = 1; i < n; i += 1) {
        if (candD2[i] < candD2[pick] || (candD2[i] === candD2[pick] && candOrd[i] < candOrd[pick])) pick = i;
      }
      const pellet = byOrd[candOrd[pick]];
      if (world.hasClearFoodSight(x, y, pellet.x, pellet.y)) return pellet;
      n -= 1;
      candOrd[pick] = candOrd[n];
      candD2[pick] = candD2[n];
    }
    return null;
  }

  #findVisibleLinear(world, x, y, r2) {
    let best = null;
    let bestD2 = Number.POSITIVE_INFINITY;
    const list = this.pellets;
    for (let i = 0; i < list.length; i += 1) {
      const pellet = list[i];
      if (pellet.takenByAntId != null) continue;
      const dx = pellet.x - x;
      const dy = pellet.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2 || d2 >= bestD2 || !world.hasClearFoodSight(x, y, pellet.x, pellet.y)) continue;
      bestD2 = d2;
      best = pellet;
    }
    return best;
  }

  /** First untaken pellet (list order) exactly at (x, y). */
  findAvailableAt(x, y) {
    const b = this.#bucketFor(x, y);
    if (b === -2) return null;
    const next = this._next;
    const byOrd = this._byOrd;
    for (let j = b >= 0 ? this._head[b] : this._overflow; j >= 0; j = next[j]) {
      const pellet = byOrd[j];
      if (pellet.takenByAntId != null) continue;
      if (pellet.x === x && pellet.y === y) return pellet;
    }
    return null;
  }
}
