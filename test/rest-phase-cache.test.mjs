// The resting-drift phase is cached per ant (v0.84.1). The cache must follow
// the id when it is reassigned, as Colony.fromSerialized does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulationCore } from '../src/sim/SimulationCore.js';
import { Colony } from '../src/sim/colony.js';
import { SeededRng } from '../src/sim/rng.js';
import { idleInNest } from '../src/sim/ant/decisions.js';

test('the rest phase cache follows a reassigned id', () => {
  const sim = new SimulationCore('rest-phase');
  const ant = sim.colony.ants[0];
  ant.id = 'ant-7';
  idleInNest(ant, sim.world, sim.colony, sim.rng, 'IDLE');
  assert.equal(ant._restPhase, 7);
  ant.id = 'ant-123';
  idleInNest(ant, sim.world, sim.colony, sim.rng, 'IDLE');
  assert.equal(ant._restPhase, 123, 'a new id recomputes the phase');
});

test('restored ants get the phase of their saved id', () => {
  const sim = new SimulationCore('rest-phase-save');
  const ant = sim.colony.ants[0];
  idleInNest(ant, sim.world, sim.colony, sim.rng, 'IDLE');
  const saved = JSON.parse(JSON.stringify(sim.colony.serialize()));
  assert.ok(!('_restPhase' in saved.ants[0]) && !('restPhase' in saved.ants[0]), 'the cache is not saved');
  const restored = Colony.fromSerialized(sim.world, new SeededRng('rest-phase-load'), saved);
  const copy = restored.ants.find(a => a.id === ant.id);
  idleInNest(copy, sim.world, restored, restored.rng ?? new SeededRng('x'), 'IDLE');
  assert.equal(copy._restPhase, Number.parseInt(ant.id.slice(4), 10));
});
