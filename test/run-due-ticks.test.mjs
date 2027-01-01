import test from 'node:test';
import assert from 'node:assert/strict';
import { runDueTicks } from '../src/sim/core/runDueTicks.js';

// A hand-stepped clock: each tick "takes" tickMs.
function run(accumulator, tickMs, budgetMs = 40) {
  let clock = 0;
  let ticks = 0;
  const left = runDueTicks(accumulator, 0.25, budgetMs, () => { ticks += 1; clock += tickMs; }, () => clock);
  return { ticks, left };
}

test('every due tick runs when the frame has time, and the remainder carries over', () => {
  assert.deepEqual(run(1.125, 2), { ticks: 4, left: 0.125 });
  assert.deepEqual(run(0.125, 2), { ticks: 0, left: 0.125 });
});

test('a slow frame stops at its budget and drops the whole steps it still owed', () => {
  assert.deepEqual(run(7.625, 30), { ticks: 2, left: 0.125 });
});

test('a tick slower than the whole budget still runs once per frame', () => {
  assert.deepEqual(run(1, 500), { ticks: 1, left: 0 });
});
