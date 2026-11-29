/*
 * Aggregate bench/breeder-heir-ablation.mjs JSON outputs into a CSV and print
 * paired (arm − base) mean ± SE over seeds.
 *
 *   node bench/breeder-heir-ablation-aggregate.mjs <json-dir> <out.csv>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, outCsv] = process.argv.slice(2);
const runs = readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const ARMS = ['base', 'delay', 'food', 'restore', 'all'];
const cols = ['arm', 'seed', 'colony', 'queenAliveAtKill', 'antsAtKill', 'foodAtKill', 'recoveryTicks',
  'foodAtRestore', 'queenHealthFracAtRestore', 'queenHungerFracAtRestore', 'minAntsAfterKill',
  'birthsAfterKill', 'finalAnts', 'finalQueenAlive', 'queenDeaths'];
const seedNum = (s) => Number(s.replace(/\D/g, ''));
const rows = [];
for (const r of runs) for (const c of r.colonies) rows.push({ arm: r.arm, seed: r.seed, ...c });
rows.sort((a, b) => ARMS.indexOf(a.arm) - ARMS.indexOf(b.arm) || seedNum(a.seed) - seedNum(b.seed)
  || a.colony.localeCompare(b.colony));
writeFileSync(outCsv, [cols.join(','), ...rows.map((r) => cols.map((k) => r[k] ?? '').join(','))].join('\n') + '\n');

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const fmt = (xs) => `${mean(xs).toFixed(2)} ± ${se(xs).toFixed(2)}`;
const seeds = [...new Set(rows.map((r) => r.seed))].sort((a, b) => seedNum(a) - seedNum(b));
const seedMean = (arm, seed, metric) => {
  const v = rows.filter((r) => r.arm === arm && r.seed === seed).map((r) => r[metric]);
  return v.length && v.every((x) => x != null) ? mean(v) : null;
};

for (const metric of ['finalAnts', 'birthsAfterKill', 'minAntsAfterKill', 'recoveryTicks',
  'queenHealthFracAtRestore', 'queenHungerFracAtRestore', 'foodAtRestore']) {
  console.log(`\n== ${metric} ==`);
  for (const arm of ARMS) {
    const v = []; const d = [];
    for (const s of seeds) {
      const a = seedMean(arm, s, metric); const b = seedMean('base', s, metric);
      if (a == null || b == null) continue;
      v.push(a); d.push(a - b);
    }
    const z = se(d) > 0 ? (mean(d) / se(d)).toFixed(2) : '—';
    console.log(`${arm.padEnd(8)} ${fmt(v)} (n=${v.length})  diff vs base ${fmt(d)}  z=${z}`);
  }
}
for (const arm of ARMS) {
  const rs = rows.filter((r) => r.arm === arm);
  console.log(`${arm} queenAliveAtKill ${rs.filter((r) => r.queenAliveAtKill).length}/${rs.length} recovered ${rs.filter((r) => r.recoveryTicks != null).length}/${rs.length} aliveEnd ${rs.filter((r) => r.finalQueenAlive).length}/${rs.length} extraDeaths ${rs.filter((r) => r.queenDeaths > 1).length}`);
}
