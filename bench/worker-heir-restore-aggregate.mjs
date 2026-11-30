/*
 * Aggregate bench/worker-heir-restore-ab.mjs JSON outputs into a CSV and print
 * paired (h90 − h70) mean ± SE per condition over seeds.
 *
 *   node bench/worker-heir-restore-aggregate.mjs <json-dir> <out.csv>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, outCsv] = process.argv.slice(2);
const runs = readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const cols = ['condition', 'arm', 'seed', 'colony', 'queenAliveAtKill', 'antsAtKill', 'larvaeAtKill',
  'recoveryTicks', 'heir', 'queenHealthFracAtRestore', 'queenHungerFracAtRestore', 'minAntsAfterKill',
  'birthsAfterKill', 'finalAnts', 'foodAtEnd', 'finalQueenAlive', 'queenDeaths'];
const rows = [];
for (const r of runs) for (const c of r.colonies) rows.push({ condition: r.condition, arm: r.arm, seed: r.seed, ...c });
const seedNum = (s) => Number(s.replace(/\D/g, ''));
rows.sort((a, b) => a.condition.localeCompare(b.condition) || a.arm.localeCompare(b.arm)
  || seedNum(a.seed) - seedNum(b.seed) || a.colony.localeCompare(b.colony));
writeFileSync(outCsv, [cols.join(','), ...rows.map((r) => cols.map((k) => r[k] ?? '').join(','))].join('\n') + '\n');

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length); };
const fmt = (xs) => `${mean(xs).toFixed(2)} ± ${se(xs).toFixed(2)}`;
console.log(`runs ${runs.length}`);
for (const cond of ['nobrood', 'brood']) {
  console.log(`\n== ${cond} ==`);
  const by = (arm, seed) => rows.filter((r) => r.condition === cond && r.arm === arm && r.seed === seed);
  const seeds = [...new Set(rows.filter((r) => r.condition === cond).map((r) => r.seed))].sort((a, b) => seedNum(a) - seedNum(b));
  for (const m of ['finalAnts', 'birthsAfterKill', 'minAntsAfterKill', 'recoveryTicks', 'foodAtEnd',
    'queenHealthFracAtRestore', 'queenHungerFracAtRestore', 'antsAtKill']) {
    const a = []; const b = []; const d = [];
    for (const s of seeds) {
      const v0 = by('h70', s).map((r) => r[m]); const v1 = by('h90', s).map((r) => r[m]);
      if (!v0.length || !v1.length || v0.some((v) => v == null) || v1.some((v) => v == null)) continue;
      a.push(mean(v0)); b.push(mean(v1)); d.push(mean(v1) - mean(v0));
    }
    const z = se(d) > 0 ? (mean(d) / se(d)).toFixed(2) : 'n/a';
    console.log(`  ${m.padEnd(26)} h70 ${fmt(a)}  h90 ${fmt(b)}  diff ${fmt(d)}  z ${z}  (n=${d.length})`);
  }
  for (const arm of ['h70', 'h90']) {
    const rs = rows.filter((r) => r.condition === cond && r.arm === arm);
    const heirs = {}; for (const r of rs) heirs[r.heir] = (heirs[r.heir] || 0) + 1;
    console.log(`  ${arm}: heirs ${JSON.stringify(heirs)}, queens alive at end ${rs.filter((r) => r.finalQueenAlive).length}/${rs.length}, queenDeaths>1 ${rs.filter((r) => r.queenDeaths > 1).length}`);
  }
}
