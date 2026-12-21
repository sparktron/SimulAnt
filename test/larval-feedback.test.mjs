import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { sanitizeTickConfig } from '../src/sim/core/SimulationTypes.js';
import { getDefaultConfig } from '../src/ui/params.js';

const cfg = (overrides = {}) => sanitizeTickConfig({ ...getDefaultConfig(), ...overrides });
const ON = cfg({ queenLarvalFeedback: true });

// One tick with every ant held far from the queen except those placed by `place`.
function setup(seed = 'larval') {
  const sim = new SimulationCore(seed);
  const { colony } = sim;
  colony.larvae = [];
  colony.queen.brood = 0;
  return { sim, colony, nurse: colony.ants.find((a) => a.role === 'worker') };
}

function eggProgressStep(config, cue) {
  const { colony } = setup();
  colony.queen.larvalCue = cue;
  colony.queen.eggProgress = 0;
  colony.foodStored = 1e6;
  colony.update(config);
  return colony.queen.eggProgress;
}

test('larval feedback is off by default and then ignores the cue', () => {
  assert.equal(cfg().queenLarvalFeedback, false);
  assert.equal(eggProgressStep(cfg(), 1), eggProgressStep(cfg(), 0));
});

test('laying speed runs from the floor with no cue to 1 + boost at full cue', () => {
  const base = eggProgressStep(cfg(), 0);
  assert.ok(base > 0);
  const swing = cfg({ queenLarvalFeedback: true, queenLarvalFloor: 0.6, queenLarvalBoost: 0.2 });
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(eggProgressStep(ON, 0), base);
  near(eggProgressStep(ON, 1), base * 1.33);
  near(eggProgressStep(swing, 0), base * 0.6);
  near(eggProgressStep(swing, 1), base * 1.2);
});

test('only feeding a last-stage larva gives a nurse the cue', () => {
  const { colony, nurse } = setup();
  for (const stage of [1, 2, 4]) {
    colony.takeLarvalCue(nurse, { stage }, ON);
    assert.equal(nurse._larvalCueTicks, 0, `stage ${stage}`);
  }
  colony.takeLarvalCue(nurse, { stage: 3 }, cfg());
  assert.equal(nurse._larvalCueTicks, 0, 'feedback off');
  colony.takeLarvalCue(nurse, { stage: 3 }, ON);
  assert.ok(nurse._larvalCueTicks > 0);
});

test('late larvae alone do not reach the queen; a nurse in contact does, once', () => {
  const { colony, nurse } = setup();
  const { queen } = colony;
  colony.larvae = Array.from({ length: 6 }, () => ({ stage: 3, progress: 0, x: queen.x, y: queen.y, nutrition: 24 }));
  queen.brood = 6;
  colony.ants = [nurse];
  nurse._feedHoldLeft = 1e6; // stand still
  nurse.x = queen.x + 20;
  nurse.y = queen.y;
  nurse._larvalCueTicks = 50;
  colony.update(ON);
  assert.equal(queen.larvalCue, 0, 'a distant nurse passes nothing on');
  assert.equal(nurse._larvalCueTicks, 49);

  nurse.x = queen.x;
  colony.update(ON);
  assert.ok(Math.abs(queen.larvalCue - ON.queenLarvalCueDose) < 1e-9);
  assert.equal(nurse._larvalCueTicks, 0, 'the cue is spent');
  colony.update(ON);
  assert.ok(queen.larvalCue > 0 && queen.larvalCue < ON.queenLarvalCueDose, 'then it fades');
});

test('a running colony passes the cue, and a save taken mid-run replays identically', () => {
  const sim = new SimulationCore('larval-save');
  const carrying = () => sim.colony.ants.some((a) => a._larvalCueTicks > 0);
  let t = 0;
  while (t < 3000 && !(sim.colony.queen.larvalCue > 0 && carrying())) { sim.update(ON); t += 1; }
  assert.ok(sim.colony.queen.larvalCue > 0 && carrying(), 'cue seen on queen and nurse');

  const restored = new SimulationCore('other');
  restored.loadFromSerialized(JSON.parse(JSON.stringify(sim.serialize())));
  assert.equal(restored.colony.queen.larvalCue, sim.colony.queen.larvalCue);
  assert.deepEqual(restored.colony.ants.map((a) => a._larvalCueTicks), sim.colony.ants.map((a) => a._larvalCueTicks));
  for (let i = 0; i < 200; i += 1) { sim.update(ON); restored.update(ON); }
  assert.equal(restored.colony.queen.larvalCue, sim.colony.queen.larvalCue);
  assert.equal(restored.colony.queen.eggProgress, sim.colony.queen.eggProgress);
});
