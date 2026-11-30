/*
 * Aggregate bench/queen-egg-rate-ab.mjs outputs: a per-colony CSV and the
 * pre-registered statistics (docs/queen-egg-rate-experiment.md).
 *
 *   node bench/queen-egg-rate-aggregate.mjs <json-dir> <out.csv>
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, csvOut] = process.argv.slice(2);
const ARMS = ['e20', 'e15', 'e10'];
const BASE = 'e20';
const runs = readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const seedNum = (s) => Number(s.replace(/\D/g, ''));
const seeds = [...new Set(runs.map((r) => r.seed))].sort((a, b) => seedNum(a) - seedNum(b));
const get = (arm, seed) => runs.find((r) => r.arm === arm && r.seed === seed);
for (const arm of ARMS) for (const s of seeds) if (!get(arm, s)) throw new Error(`missing ${arm} ${s}`);

const DEATH_KEYS = [...new Set(runs.flatMap((r) => r.colonies.flatMap((c) => Object.keys(c.deathsWin))))].sort();
const cols = ['seed', 'arm', 'colony', 'antsAtMid', 'finalAnts', 'meanAntsWin', 'meanFoodWin', 'minFoodWin',
  'finalFood', 'meanLarvaeWin', 'meanNestCrowdingWin', 'fracNestCrowdedWin', 'meanQueenHealthWin',
  'meanQueenFedWin', 'eggsLaid', 'eggsWin', 'births', 'birthsWin', 'queenDeaths', 'finalQueenAlive',
  ...DEATH_KEYS.map((k) => `deathsWin_${k}`)];
const rows = [];
for (const seed of seeds) for (const arm of ARMS) {
  for (const c of get(arm, seed).colonies) {
    const row = { seed, arm, ...c };
    for (const k of DEATH_KEYS) row[`deathsWin_${k}`] = c.deathsWin[k] ?? 0;
    rows.push(row);
  }
}
writeFileSync(csvOut, [cols.join(','), ...rows.map((r) => cols.map((k) => r[k] ?? '').join(','))].join('\n') + '\n');

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const se = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length); };
const fmt = (xs, d = 2) => `${mean(xs).toFixed(d)} ± ${se(xs).toFixed(d)}`;
const perSeed = (arm, f) => seeds.map((s) => mean(get(arm, s).colonies.map(f)));
const diff = (a, b, f) => { const x = perSeed(a, f); const y = perSeed(b, f); return x.map((v, i) => v - y[i]); };

const METRICS = {
  meanAntsWin: (c) => c.meanAntsWin,
  antsAtMid: (c) => c.antsAtMid,
  finalAnts: (c) => c.finalAnts,
  meanFoodWin: (c) => c.meanFoodWin,
  minFoodWin: (c) => c.minFoodWin,
  meanLarvaeWin: (c) => c.meanLarvaeWin,
  fracNestCrowdedWin: (c) => c.fracNestCrowdedWin,
  meanQueenHealthWin: (c) => c.meanQueenHealthWin,
  meanQueenFedWin: (c) => c.meanQueenFedWin,
  eggsWin: (c) => c.eggsWin,
  birthsWin: (c) => c.birthsWin,
  ...Object.fromEntries(DEATH_KEYS.map((k) => [`deathsWin.${k}`, (c) => c.deathsWin[k] ?? 0])),
};

console.log(`runs ${runs.length}, seeds ${seeds.length}`);
for (const [name, f] of Object.entries(METRICS)) {
  const parts = ARMS.map((a) => `${a} ${fmt(perSeed(a, f))}`);
  const ds = ARMS.filter((a) => a !== BASE).map((a) => `${a}-${BASE} ${fmt(diff(a, BASE, f))}`);
  console.log(`${name.padEnd(22)} ${parts.join(' | ')} || ${ds.join(' | ')}`);
}
for (const arm of ARMS) {
  const cs = runs.filter((r) => r.arm === arm).flatMap((r) => r.colonies);
  console.log(`[${arm}] queen deaths ${cs.reduce((s, c) => s + c.queenDeaths, 0)}, queens dead at end ${cs.filter((c) => !c.finalQueenAlive).length}`);
}

// H1: e15 - e20 window mean ants.
const d15 = diff('e15', BASE, METRICS.meanAntsWin);
console.log(`\nH1 e15-e20 meanAntsWin ${fmt(d15)}  (supported if mean > 2 SE: ${mean(d15) > 2 * se(d15)}); seeds better ${d15.filter((x) => x > 0).length}/${seeds.length}`);
// H2: e15 vs e20 window mean food.
const f15 = diff('e15', BASE, METRICS.meanFoodWin);
const base = mean(perSeed(BASE, METRICS.meanFoodWin));
console.log(`H2 e15-e20 meanFoodWin ${fmt(f15, 1)} (${((mean(f15) / base) * 100).toFixed(1)}% of e20; refuted if < -10% and < -2 SE)`);
// Dose: e10 - e15.
const d1015 = diff('e10', 'e15', METRICS.meanAntsWin);
console.log(`Dose e10-e15 meanAntsWin ${fmt(d1015)}; seeds better ${d1015.filter((x) => x > 0).length}/${seeds.length}`);
// Mechanism: eggs in window.
const e15 = mean(perSeed('e15', METRICS.eggsWin)); const e20 = mean(perSeed(BASE, METRICS.eggsWin));
console.log(`Mechanism eggsWin e15/e20 = ${(e15 / e20).toFixed(3)} (needs >= 1.10)`);
