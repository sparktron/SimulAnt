/*
 * Aggregate bench/queen-death-census.mjs outputs: one CSV row per colony, one
 * per death event, and a mean ± SE summary over seeds.
 *
 *   node bench/queen-death-census-aggregate.mjs <json-dir> <colonies.csv> <events.csv>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, colCsv, evCsv] = process.argv.slice(2);
const seedNum = (s) => Number(s.replace(/\D/g, ''));
const runs = readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
  .sort((a, b) => seedNum(a.seed) - seedNum(b.seed));

const colCols = ['seed', 'colony', 'queenDeaths', 'queenSuccessions', 'finalAnts', 'extinct', 'finalQueenAlive',
  'minQueenHungerFrac', 'ticksAtZeroHunger', 'minAnts', 'minFood', 'ants10k', 'ants20k', 'ants30k'];
const evCols = ['seed', 'colony', 'tick', 'larvae', 'broodCounter', 'ants', 'food', 'recoveryTicks', 'heir'];
const colRows = []; const evRows = [];
for (const r of runs) {
  for (const c of r.colonies) {
    const snapAt = (t) => c.snapshots.find((s) => s.t === t)?.ants ?? '';
    colRows.push({
      seed: r.seed, ...c,
      minAnts: Math.min(...c.snapshots.map((s) => s.ants)),
      minFood: Math.min(...c.snapshots.map((s) => s.food)),
      ants10k: snapAt(10000), ants20k: snapAt(20000), ants30k: snapAt(30000),
    });
    for (const d of c.deaths) evRows.push({ seed: r.seed, colony: c.colony, ...d });
  }
}
const toCsv = (cols, rows) => [cols.join(','), ...rows.map((r) => cols.map((k) => r[k] ?? '').join(','))].join('\n') + '\n';
writeFileSync(colCsv, toCsv(colCols, colRows));
writeFileSync(evCsv, toCsv(evCols, evRows));

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const perSeed = (key) => runs.map((r) => mean(r.colonies.map((c) => Number(c[key]))));
const show = (label, xs) => console.log(`${label.padEnd(26)} ${mean(xs).toFixed(3)} ± ${se(xs).toFixed(3)} (n=${xs.length}, mean+2SE ${(mean(xs) + 2 * se(xs)).toFixed(3)})`);

console.log(`runs ${runs.length}, colonies ${colRows.length}, ticks ${runs[0]?.ticks}`);
show('queen deaths / colony', perSeed('queenDeaths'));
show('final ants', perSeed('finalAnts'));
show('min queen hunger frac', perSeed('minQueenHungerFrac'));
show('ticks at zero hunger', perSeed('ticksAtZeroHunger'));
show('min ants (1k snapshots)', runs.map((r, i) => mean(colRows.filter((c) => c.seed === r.seed).map((c) => c.minAnts))));
show('min food (1k snapshots)', runs.map((r) => mean(colRows.filter((c) => c.seed === r.seed).map((c) => c.minFood))));
console.log(`colonies with ≥1 death: ${colRows.filter((c) => c.queenDeaths > 0).length}/${colRows.length}`);
console.log(`extinct colonies: ${colRows.filter((c) => c.extinct).length}; queen dead at end: ${colRows.filter((c) => !c.finalQueenAlive).length}`);
console.log(`colonies whose queen ever hit 0 hunger: ${colRows.filter((c) => c.ticksAtZeroHunger > 0).length}`);
console.log(`death events: ${evRows.length}; with larvae>0: ${evRows.filter((e) => e.larvae > 0).length}; heirs ${JSON.stringify(evRows.reduce((m, e) => ((m[e.heir ?? 'none'] = (m[e.heir ?? 'none'] || 0) + 1), m), {}))}`);
for (const e of evRows) console.log(`  ${e.seed} ${e.colony} t=${e.tick} larvae=${e.larvae} ants=${e.ants} food=${e.food} recovery=${e.recoveryTicks} heir=${e.heir}`);
