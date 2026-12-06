import test from 'node:test';
import assert from 'node:assert/strict';
import { callowLevel, paleColor, motionOffset } from '../src/render/antLook.js';

test('callow workers start pale and darken in quarter steps over 15% of their lifespan', () => {
  const ant = { role: 'worker', maxAge: 6000, age: 0 };
  assert.equal(callowLevel(ant), 1);
  ant.age = 450; // half way through the callow window
  assert.equal(callowLevel(ant), 0.5);
  ant.age = 900;
  assert.equal(callowLevel(ant), 0);
  assert.equal(callowLevel({ role: 'queen', maxAge: 6000, age: 0 }), 0);
  assert.equal(callowLevel({ role: 'worker' }), 0);
});

test('paleColor mixes toward the callow tint and leaves other colours alone', () => {
  assert.equal(paleColor('#000000', 0), '#000000');
  const pale = paleColor('#000000', 1);
  assert.notEqual(pale, '#000000');
  assert.ok(Number.parseInt(pale.slice(1, 3), 16) > 100);
  assert.equal(paleColor('rgb(1,2,3)', 1), 'rgb(1,2,3)');
});

test('diggers at a front bob, trapped ants struggle, and other ants hold still', () => {
  assert.ok(motionOffset({ id: 'ant-1', state: 'DIG_AT_FRONT' }, 1234));
  assert.ok(motionOffset({ id: 'ant-1', state: 'TRAPPED' }, 1234));
  assert.equal(motionOffset({ id: 'ant-1', state: 'FORAGE_SEARCH' }, 1234), null);
});
