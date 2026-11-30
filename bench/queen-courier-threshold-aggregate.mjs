/*
 * Aggregate bench/queen-courier-threshold-ab.mjs outputs: one CSV row per
 * (arm, seed, colony) and paired t065 − t045 mean ± SE over seeds.
 *
 *   node bench/queen-courier-threshold-aggregate.mjs <json-dir> <out.csv>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, csv] = process.argv.slice(2);
const runs = readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const seedNum = (s) => Number(s.replace(/\D/g, ''));
runs.sort((a, b) => a.arm.localeCompare(b.arm) || seedNum(a.seed) - seedNum(b.seed));

const cols = ['arm', 'threshold', 'seed', 'colony', 'finalAnts', 'finalFood', 'meanFood', 'minFood', 'queenIntake',
  'meanQueenFed', 'fracQueenAboveKnee', 'eggsLaid', 'births', 'deaths', 'starvation', 'oldAge', 'combat', 'predation',
  'hazard', 'other', 'queenDeaths', 'finalQueenAlive'];
const rows = runs.flatMap((r) => r.colonies.map((c) => ({ arm: r.arm, threshold: r.threshold, seed: r.seed, ...c, ...c.deathsByCause })));
writeFileSync(csv, [cols.join(','), ...rows.map((x) => cols.map((k) => x[k] ?? '').join(','))].join('\n') + '\n');

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length); };
const bySeed = (arm) => new Map(runs.filter((r) => r.arm === arm).map((r) => [r.seed, r]));
const A = bySeed('t045'); const B = bySeed('t065');
const seeds = [...A.keys()].filter((s) => B.has(s)).sort((a, b) => seedNum(a) - seedNum(b));
const val = (r, k) => mean(r.colonies.map((c) => (k in c ? c[k] : c.deathsByCause[k])));
console.log(`paired seeds: ${seeds.length}`);
const metrics = ['finalAnts', 'finalFood', 'meanFood', 'minFood', 'queenIntake', 'meanQueenFed', 'fracQueenAboveKnee',
  'eggsLaid', 'births', 'deaths', 'starvation', 'combat', 'predation', 'queenDeaths'];
for (const k of metrics) {
  const a = seeds.map((s) => val(A.get(s), k)); const b = seeds.map((s) => val(B.get(s), k));
  const d = seeds.map((_, i) => b[i] - a[i]);
  const z = se(d) > 0 ? mean(d) / se(d) : 0;
  console.log(`${k.padEnd(20)} t045 ${mean(a).toFixed(3)} ± ${se(a).toFixed(3)} | t065 ${mean(b).toFixed(3)} ± ${se(b).toFixed(3)} | diff ${mean(d).toFixed(3)} ± ${se(d).toFixed(3)} (z ${z.toFixed(2)}, ${(100 * mean(d) / (mean(a) || 1)).toFixed(1)}%)`);
}
const fa = seeds.map((s) => val(B.get(s), 'finalAnts') - val(A.get(s), 'finalAnts'));
console.log(`finalAnts diff per seed: ${fa.map((x) => x.toFixed(1)).join(' ')}`);
console.log(`seeds with t065 > t045: ${fa.filter((x) => x > 0).length}/${fa.length}`);
for (const t of [3000, 6000, 9000]) {
  const d = seeds.map((s) => mean(B.get(s).colonies.map((c) => c.snapshots.find((x) => x.t === t).ants))
    - mean(A.get(s).colonies.map((c) => c.snapshots.find((x) => x.t === t).ants)));
  console.log(`ants diff at t=${t}: ${mean(d).toFixed(2)} ± ${se(d).toFixed(2)}`);
}
