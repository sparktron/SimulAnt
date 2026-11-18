// Classifies how go-home-to-eat (RETURN_NEST_TO_EAT) episodes end: fed in the nest,
// diverted to a surface pellet (followed for 200 ticks), store emptied mid-trip,
// or refused inside. Usage: node probe5.mjs <repo> [seed] [ticks]
const repo = process.argv[2]; const SEED = process.argv[3] || 'probe-a'; const TICKS = Number(process.argv[4]) || 9000;
const { SimulationCore } = await import(`${repo}/src/sim/SimulationCore.js`);
const { getDefaultConfig } = await import(`${repo}/src/ui/params.js`);
const { sanitizeTickConfig } = await import(`${repo}/src/sim/core/SimulationTypes.js`);
const config = sanitizeTickConfig({ ...getDefaultConfig(), ...(process.env.OV ? JSON.parse(process.env.OV) : {}) });
const sim = new SimulationCore(SEED); const cols = [sim.colony, sim.rivalColony]; const w = sim.world;
const thr = Math.max(0, Math.min(1, config.surfaceReturnToNestHungerThreshold ?? 0.25));
const R = {}; const ep = new Map(); const follow = new Map();
for (const c of cols) R[c.id] = { total: 0, fed: 0, ends: {}, ticks: [], interior: 0, interiorTicks: [], divert: 0, zeroTicks: 0, zeroPerAnt: new Map(), allTicks: 0, divertAte: 0, divertAteTicks: [], zeroStart: [] };
for (let t = 1; t <= TICKS; t++) {
  const prevAlive = cols.map(c => new Set(c.ants));
  sim.update(config);
  cols.forEach((c, i) => {
    const r = R[c.id]; const alive = new Set(c.ants);
    for (const a of prevAlive[i]) if (!alive.has(a) && ep.has(a)) { r.ends['DIED'] = (r.ends['DIED'] || 0) + 1; r.total++; ep.delete(a); }
    const interiorY = c.nearestEntrance ? null : null;
    for (const a of c.ants) {
      const f = follow.get(a);
      if (f) { if (a.hunger > f.h + 0.5) { r.divertAte++; r.divertAteTicks.push(t - f.t); follow.delete(a); } else if (t - f.t > 200) follow.delete(a); else f.h = Math.min(f.h, a.hunger); }
      let e = ep.get(a);
      if (a.state === 'RETURN_NEST_TO_EAT' || (e && a.state === 'EXIT_NEST')) {
        if (!e) { e = { start: t, lastEat: a._lastNestEatTick, h0: a.hunger / a.hungerMax, inNestTicks: 0, everIn: false, store0: c.foodStored, maxDepth: 0, firstStoreZero: false }; ep.set(a, e); }
        const under = w.isBelowSurface(a.x, a.y);
        if (under) { e.everIn = true; e.inNestTicks++; }
        const en = c.nearestEntrance(a.x, a.y); if (en) e.maxDepth = Math.max(e.maxDepth, a.y - en.y);
        if (c.foodStored <= 0) e.firstStoreZero = true;
        e.last = a.state; e.lastH = a.hunger / a.hungerMax;
      } else if (e) {
        const fed = a._lastNestEatTick !== e.lastEat;
        r.total++; r.ticks.push(t - e.start); r.allTicks += t - e.start;
        if (fed) r.fed++;
        else {
          const hNow = a.hunger / a.hungerMax;
          let why;
          if (hNow > e.lastH + 0.02) why = 'hungerRoseElsewhere';
          else if (e.firstStoreZero) why = 'storeHitZero';
          else if (!e.everIn) why = 'neverEnteredNest';
          else why = 'insideNoMeal';
          const key = `${why}->${a.state}${w.isBelowSurface(a.x, a.y) ? '@nest' : '@surf'}`;
          r.ends[key] = (r.ends[key] || 0) + 1;
          if (why === 'neverEnteredNest' && a.state === 'SEEK_FOOD_HEAL') { r.divert++; follow.set(a, { t, h: a.hunger }); }
          if (why === 'storeHitZero') { r.zeroStart.push(Math.round(e.store0)); r.zeroTicks += t - e.start; r.zeroPerAnt.set(a, (r.zeroPerAnt.get(a) || 0) + 1); }
          if (why === 'insideNoMeal') r.interiorTicks.push(`${e.inNestTicks}t d${e.maxDepth} h${e.h0.toFixed(2)}->${e.lastH.toFixed(2)}/${thr}`);
        }
        ep.delete(a);
      }
    }
  });
}
const q = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.floor(p * (s.length - 1))] : 'n/a'; };
for (const c of cols) { const r = R[c.id];
  console.log(`\n== ${c.id} seed=${SEED} ticks=${TICKS} thr=${thr} cooldown=${config.nestEatCooldownTicks} eat=${config.workerEatNutrition} ==`);
  console.log(`episodes ${r.total} fed ${r.fed} (${(100 * r.fed / r.total).toFixed(0)}%) dur p50/p90 ${q(r.ticks, .5)}/${q(r.ticks, .9)}`);
  for (const [k, v] of Object.entries(r.ends).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
  console.log(`  diverted to surface pellet ${r.divert}, ate within 200t ${r.divertAte}, ticks p50/p90 ${q(r.divertAteTicks,.5)}/${q(r.divertAteTicks,.9)}`);
  const per=[...r.zeroPerAnt.values()];
  console.log(`  storeHitZero: store at trip start p50/p90 ${q(r.zeroStart,.5)}/${q(r.zeroStart,.9)}; ant-ticks ${r.zeroTicks} of ${r.allTicks} episode ticks; ants ${per.length}, trips per ant p50/p90/max ${q(per,.5)}/${q(per,.9)}/${q(per,1)}`);
  console.log('  insideNoMeal samples:', r.interiorTicks.slice(0, 12).join(' | '));
}
