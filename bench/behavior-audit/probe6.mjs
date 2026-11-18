// Digger crowding: per tick (after tick 1,000), counts dig-focus ants in DIG_AT_FRONT vs fronts
// that actually have an ant beside them. Usage: node probe6.mjs <repo>
const repo = process.argv[2]; const SEED='probe-a'; const TICKS=9000;
const { SimulationCore } = await import(`${repo}/src/sim/SimulationCore.js`);
const { getDefaultConfig } = await import(`${repo}/src/ui/params.js`);
const { sanitizeTickConfig } = await import(`${repo}/src/sim/core/SimulationTypes.js`);
const config = sanitizeTickConfig({ ...getDefaultConfig() });
const sim = new SimulationCore(SEED); const cols=[sim.colony, sim.rivalColony];
const R={}; for (const c of cols) R[c.id]={atFront:0, moveTo:0, frontsWithAnt:0, ticksAtFrontNoFront:0, digFocus:0, fronts:0, idleAtFront:0, samples:0};
for (let t=1;t<=TICKS;t++){ sim.update(config);
 if (t<1000) continue;
 for (const c of cols){ const r=R[c.id]; r.samples++;
  const ds = c===sim.colony ? (sim.digSystem) : (sim.rivalDigSystem);
  const fronts = ds?.fronts ?? [];
  r.fronts+=fronts.length;
  const at = c.ants.filter(a=>a.alive && a.state==='DIG_AT_FRONT');
  r.atFront+=at.length; r.moveTo+=c.ants.filter(a=>a.alive&&a.state==='DIG_MOVE_TO_FRONT').length;
  r.digFocus+=c.ants.filter(a=>a.alive&&a.workFocus==='dig').length;
  // per front: ants within sqrt2
  const occupied=new Set(); let extra=0;
  for (const a of at){ let best=-1; for (let i=0;i<fronts.length;i++){ if (Math.hypot(a.x-fronts[i].x,a.y-fronts[i].y)<=Math.SQRT2+1e-9){best=i;break;} } if(best<0){r.ticksAtFrontNoFront++;continue;} if(occupied.has(best)) extra++; else occupied.add(best);}
  r.frontsWithAnt+=occupied.size; r.idleAtFront+=extra;
 }}
for (const [id,r] of Object.entries(R)){ const n=r.samples; console.log(id, 'excavated', (id===sim.colony.id?sim.colony:sim.rivalColony).excavatedTiles, 'alive', (id===sim.colony.id?sim.colony:sim.rivalColony).ants.filter(a=>a.alive).length, Object.fromEntries(Object.entries(r).map(([k,v])=>[k,k==='samples'?v:(v/n).toFixed(2)]))); }
