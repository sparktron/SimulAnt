/*
 * Aggregate bench/breeder-succession-ab.mjs JSON outputs into a CSV and print
 * paired (b5 − b0) mean ± SE per condition over seeds.
 *
 *   node bench/breeder-succession-aggregate.mjs <json-dir> <out.csv>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, outCsv] = process.argv.slice(2);
const runs = readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));

const cols = ['condition', 'arm', 'seed', 'colony', 'queenAliveAtKill', 'antsAtKill', 'breedersAtKill',
  'larvaeAtKill', 'recoveryTicks', 'heir', 'minAntsAfterKill', 'finalAnts', 'finalBreeders',
  'finalQueenAlive', 'queenDeaths'];
const rows = [];
for (const r of runs) for (const c of r.colonies) rows.push({ condition: r.condition, arm: r.arm, seed: r.seed, ...c });
const seedNum = (s) => Number(s.replace(/\D/g, ''));
rows.sort((a, b) => a.condition.localeCompare(b.condition) || a.arm.localeCompare(b.arm)
  || seedNum(a.seed) - seedNum(b.seed) || a.colony.localeCompare(b.colony));
writeFileSync(outCsv, [cols.join(','), ...rows.map((r) => cols.map((k) => r[k] ?? '').join(','))].join('\n') + '\n');

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const fmt = (xs) => `${mean(xs).toFixed(2)} ± ${se(xs).toFixed(2)} (n=${xs.length})`;

for (const cond of ['nobrood', 'brood']) {
  console.log(`\n== ${cond} ==`);
  const by = (arm, seed) => rows.filter((r) => r.condition === cond && r.arm === arm && r.seed === seed);
  const seeds = [...new Set(rows.filter((r) => r.condition === cond).map((r) => r.seed))].sort((a, b) => seedNum(a) - seedNum(b));
  for (const metric of ['finalAnts', 'minAntsAfterKill', 'recoveryTicks', 'antsAtKill']) {
    const a0 = []; const a5 = []; const d = [];
    for (const s of seeds) {
      const v0 = by('b0', s).map((r) => r[metric]); const v5 = by('b5', s).map((r) => r[metric]);
      if (v0.some((v) => v == null) || v5.some((v) => v == null) || !v0.length || !v5.length) continue;
      a0.push(mean(v0)); a5.push(mean(v5)); d.push(mean(v5) - mean(v0));
    }
    console.log(`${metric.padEnd(18)} b0 ${fmt(a0)} | b5 ${fmt(a5)} | diff ${fmt(d)}`);
  }
  for (const arm of ['b0', 'b5']) {
    const rs = rows.filter((r) => r.condition === cond && r.arm === arm);
    const heirs = {};
    for (const r of rs) heirs[r.heir ?? 'none'] = (heirs[r.heir ?? 'none'] || 0) + 1;
    const qAtKill = rs.filter((r) => r.queenAliveAtKill).length;
    const qEnd = rs.filter((r) => r.finalQueenAlive).length;
    console.log(`${arm} heirs ${JSON.stringify(heirs)} queenAliveAtKill ${qAtKill}/${rs.length} queenAliveEnd ${qEnd}/${rs.length} extraDeaths ${rs.filter((r) => r.queenDeaths > 1).length}`);
  }
}
