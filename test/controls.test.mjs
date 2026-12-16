import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmOnSecondClick, isShortcutEvent, syncControlState, toggleScent, upgradeScentOverlay } from '../src/ui/controls.js';

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(name) { this.values.add(name); }

  remove(name) { this.values.delete(name); }

  toggle(name, force) {
    if (force) this.values.add(name);
    else this.values.delete(name);
  }

  contains(name) {
    return this.values.has(name);
  }
}

function fakeElement(value = '') {
  return {
    value,
    checked: false,
    disabled: false,
    textContent: '',
    classList: new FakeClassList(),
    attributes: new Map(),
    setAttribute(name, nextValue) {
      this.attributes.set(name, String(nextValue));
    },
  };
}

test('syncControlState restores sliders, toggles, selected tool, and view availability', () => {
  const oldDocument = globalThis.document;
  const elements = new Map([
    ['startPauseBtn', fakeElement()],
    ['speedSlider', fakeElement()],
    ['speedLabel', fakeElement()],
    ['brushSlider', fakeElement()],
    ['brushLabel', fakeElement()],
    ['antCapSlider', fakeElement()],
    ['antCapLabel', fakeElement()],
    ['scentBtn', fakeElement()],
    ['jobsBtn', fakeElement()],
    ['pheromoneBtn', fakeElement()],
    ['jobLegend', fakeElement()],
  ]);
  const radios = ['food', 'wall', 'water', 'hazard', 'erase', 'dig', 'fill'].map((value) => {
    const radio = fakeElement(value);
    const label = fakeElement();
    radio.closest = () => label;
    return radio;
  });

  globalThis.document = {
    getElementById(id) { return elements.get(id) || null; },
    querySelectorAll(selector) {
      return selector === 'input[name="tool"]' ? radios : [];
    },
    querySelector(selector) {
      const match = selector.match(/value="([^"]+)"/);
      return radios.find((radio) => radio.value === match?.[1]) || null;
    },
  };

  try {
    syncControlState({
      paused: true,
      simSpeed: 2.5,
      brushRadius: 7,
      selectedTool: 'dig',
      overlays: { showToFood: true, showToHome: false, showAntJobs: true },
      config: { antCap: 1400, enablePheromones: false },
    }, 'NEST');

    assert.equal(elements.get('startPauseBtn').textContent, '▶ PLAY');
    assert.equal(elements.get('startPauseBtn').classList.contains('is-paused'), true);
    assert.equal(elements.get('speedLabel').textContent, '2.5x');
    assert.equal(elements.get('brushLabel').textContent, '7');
    assert.equal(elements.get('antCapLabel').textContent, '1400');
    assert.equal(elements.get('scentBtn').textContent, 'SCENT');
    assert.equal(elements.get('scentBtn').classList.contains('active'), false);
    assert.equal(elements.get('scentBtn').attributes.get('aria-pressed'), 'false');
    assert.equal(elements.get('scentBtn').disabled, true);
    assert.equal(elements.get('jobsBtn').textContent, 'JOBS');
    assert.equal(elements.get('jobsBtn').classList.contains('active'), true);
    assert.equal(elements.get('jobsBtn').attributes.get('aria-pressed'), 'true');
    assert.equal(elements.get('pheromoneBtn').textContent, 'PHEROMONES');
    assert.equal(elements.get('pheromoneBtn').classList.contains('active'), false);
    assert.equal(elements.get('jobLegend').classList.contains('active'), true);
    assert.equal(radios.find((radio) => radio.value === 'dig').checked, true);
    assert.equal(radios.find((radio) => radio.value === 'food').disabled, true);
    assert.equal(radios.find((radio) => radio.value === 'dig').disabled, false);
  } finally {
    globalThis.document = oldDocument;
  }
});

function keyEvent(key, focused, extra = {}) {
  const matches = (selector) => {
    if (focused === 'text') return selector.includes('textarea');
    return focused === 'button' && selector.startsWith('button');
  };
  const closest = () => (focused === 'dialog' ? {} : null);
  return { key, code: key === ' ' ? 'Space' : '', target: { matches, closest }, ...extra };
}

test('letter shortcuts keep working while a button has focus', () => {
  assert.equal(isShortcutEvent(keyEvent('q', 'button')), true);
  assert.equal(isShortcutEvent(keyEvent(' ', 'button')), false);
  assert.equal(isShortcutEvent(keyEvent('Enter', 'button')), false);
  assert.equal(isShortcutEvent(keyEvent(' ', 'page')), true);
});

test('shortcuts stay out of text fields, dialogs and browser chords', () => {
  assert.equal(isShortcutEvent(keyEvent('r', 'text')), false);
  assert.equal(isShortcutEvent(keyEvent('r', 'dialog'), { open: true }), false);
  assert.equal(isShortcutEvent(keyEvent('h', 'dialog'), { open: true }), true);
  assert.equal(isShortcutEvent(keyEvent('h', 'dialog'), { open: false }), false);
  assert.equal(isShortcutEvent(keyEvent('r', 'page', { ctrlKey: true })), false);
});

test('SCENT switches both trail layers so each trail button stays effective', () => {
  const overlays = { showToFood: true, showToHome: false };
  toggleScent(overlays);
  assert.deepEqual(overlays, { showToFood: true, showToHome: true });
  toggleScent(overlays);
  assert.deepEqual(overlays, { showToFood: false, showToHome: false });
});

test('older saves with showScent load as both trail layers', () => {
  assert.deepEqual(
    upgradeScentOverlay({ showScent: true, showToFood: false, showToHome: false }),
    { showToFood: true, showToHome: true },
  );
  assert.deepEqual(
    upgradeScentOverlay({ showScent: false, showToFood: true }),
    { showToFood: true },
  );
});

test('RESET-style buttons run their action only on a second click', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const oldDocument = globalThis.document;
  const documentListeners = [];
  globalThis.document = { addEventListener: (type, fn) => documentListeners.push(fn) };
  try {
    const button = fakeElement();
    button.textContent = 'RESET';
    const listeners = [];
    button.addEventListener = (type, fn) => listeners.push(fn);
    let runs = 0;
    confirmOnSecondClick(button, () => { runs += 1; }, { windowMs: 1000 });
    const click = () => listeners.forEach((fn) => fn({ target: button, stopPropagation() {} }));

    click();
    assert.equal(runs, 0);
    assert.equal(button.textContent, 'SURE?');
    assert.equal(button.classList.contains('confirming'), true);
    click();
    assert.equal(runs, 1);
    assert.equal(button.textContent, 'RESET');
    assert.equal(button.classList.contains('confirming'), false);

    click();
    t.mock.timers.tick(1001);
    assert.equal(button.textContent, 'RESET');
    click();
    assert.equal(runs, 1, 'a click after the window only arms it again');

    documentListeners.forEach((fn) => fn({ target: {} }));
    assert.equal(button.textContent, 'RESET', 'a click elsewhere disarms it');
    click();
    assert.equal(runs, 1);
  } finally {
    globalThis.document = oldDocument;
  }
});
