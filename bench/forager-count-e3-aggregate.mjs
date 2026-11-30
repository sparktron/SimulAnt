/*
 * Aggregate bench/forager-count-e3.mjs outputs: a per-colony CSV and the
 * pre-registered statistics (docs/forager-count-e3-experiment.md).
 *
 *   node bench/forager-count-e3-aggregate.mjs <json-dir> <out.csv>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, csvOut] = process.argv.slice(2);
const ARMS = ['cap60', 'cap100', 'cap140', 'free'];
const runs = readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const seedNum = (s) => Number(s.replace(/\D/g, ''));
const seeds = [...new Set(runs.map((r) => r.seed))].sort((a, b) => seedNum(a) - seedNum(b));
const get = (arm, seed) => runs.find((r) => r.arm === arm && r.seed === seed);

const cols = ['seed', 'arm', 'colony', 'finalAnts', 'queenAlive', 'finalFood', 'deposited', 'consumed',
  'depositedWin', 'consumedWin', 'meanAntsWin', 'meanFoodWin', 'incomePerAntPer1k', 'fracAtCapWin',
  'birthsWin', 'deathsWinStarvation', 'deathsWinOldAge', 'deathsWinCombat', 'deathsWinPredation'];
const rows = [];
for (const seed of seeds) for (const arm of ARMS) {
  const r = get(arm, seed);
  if (!r) continue;
  for (const c of r.colonies) {
    rows.push({
      seed, arm, ...c,
      deathsWinStarvation: c.deathsWin.starvation ?? 0, deathsWinOldAge: c.deathsWin.oldAge ?? 0,
      deathsWinCombat: c.deathsWin.combat ?? 0, deathsWinPredation: c.deathsWin.predation ?? 0,
    });
  }
}
writeFileSync(csvOut, [cols.join(','), ...rows.map((r) => cols.map((k) => r[k] ?? '').join(','))].join('\n') + '\n');

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length); };
const fmt = (xs, d = 2) => `${mean(xs).toFixed(d)} ± ${se(xs).toFixed(d)}`;
const perSeed = (arm, f) => seeds.map((s) => mean(get(arm, s).colonies.map(f)));

console.log(`runs ${runs.length}, seeds ${seeds.length}`);
console.log(`deathsWin keys: ${JSON.stringify(Object.keys(runs[0].colonies[0].deathsWin))}`);
for (const arm of ARMS) {
  console.log(`\n[${arm}]`);
  console.log(`  meanAntsWin        ${fmt(perSeed(arm, (c) => c.meanAntsWin))}`);
  console.log(`  income (window)    ${fmt(perSeed(arm, (c) => c.depositedWin), 1)}`);
  console.log(`  consumed (window)  ${fmt(perSeed(arm, (c) => c.consumedWin), 1)}`);
  console.log(`  income/ant/1k      ${fmt(perSeed(arm, (c) => c.incomePerAntPer1k))}`);
  console.log(`  meanFoodWin        ${fmt(perSeed(arm, (c) => c.meanFoodWin), 1)}`);
  console.log(`  finalAnts          ${fmt(perSeed(arm, (c) => c.finalAnts))}`);
  console.log(`  fracAtCap          ${fmt(perSeed(arm, (c) => c.fracAtCapWin), 3)}`);
  console.log(`  births (window)    ${fmt(perSeed(arm, (c) => c.birthsWin), 1)}`);
  for (const k of Object.keys(runs[0].colonies[0].deathsWin)) {
    console.log(`  deaths ${k.padEnd(12)}${fmt(perSeed(arm, (c) => c.deathsWin[k] ?? 0), 1)}`);
  }
  const qDead = runs.filter((r) => r.arm === arm).flatMap((r) => r.colonies).filter((c) => !c.queenAlive).length;
  console.log(`  queens dead at end ${qDead}`);
}

// H1: elasticity of window income vs window mean ants, cap60 -> cap140.
const elasticity = (lo, hi) => seeds.map((s) => {
  const a = get(lo, s).colonies; const b = get(hi, s).colonies;
  const inc = mean(b.map((c) => c.depositedWin)) / mean(a.map((c) => c.depositedWin));
  const ants = mean(b.map((c) => c.meanAntsWin)) / mean(a.map((c) => c.meanAntsWin));
  return Math.log(inc) / Math.log(ants);
});
const e = elasticity('cap60', 'cap140');
console.log(`\nH1 elasticity cap60->cap140: ${fmt(e, 3)}  (mean-2SE ${(mean(e) - 2 * se(e)).toFixed(3)}; refuted if >= 0.5)`);
console.log(`   per seed min ${Math.min(...e).toFixed(3)} max ${Math.max(...e).toFixed(3)}`);
const e2 = elasticity('cap140', 'free');
console.log(`   cap140->free elasticity: ${fmt(e2, 3)}`);
const e3 = elasticity('cap60', 'cap100');
console.log(`   cap60->cap100 elasticity: ${fmt(e3, 3)}`);

// H2: income per ant, free vs cap60 (paired relative difference).
const rel = seeds.map((s) => {
  const lo = mean(get('cap60', s).colonies.map((c) => c.incomePerAntPer1k));
  const hi = mean(get('free', s).colonies.map((c) => c.incomePerAntPer1k));
  return (hi - lo) / lo;
});
console.log(`H2 (free - cap60)/cap60 income per ant: ${(mean(rel) * 100).toFixed(2)}% ± ${(se(rel) * 100).toFixed(2)}%  (refuted if < -10% and < -2SE)`);
