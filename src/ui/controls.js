/*
    Keyboard and UI button handlers for core controls.

    Maps keyboard inputs to simulation actions (pause/step/reset/view-toggle)
    and slider inputs to mutable config (sim speed, brush size, ant cap).

    State mutation pattern:
    - state.paused, state.simSpeed, state.brushRadius mutate directly
    - config changes (antCap) mutate state.config which is passed to next tick
    - View toggle calls actions.toggleView() which updates ViewManager
    - Reset seeds and loads call actions with string/data arguments

    UI/simulation boundary:
    - Controls read from state and trigger actions
    - Actions mutate state, may call SimulationCore methods
    - State changes are reflected in HUD on next frame
*/

const TOOL_BY_KEY = {
  '1': 'food',
  '2': 'wall',
  '3': 'water',
  '4': 'hazard',
  '5': 'erase',
  '6': 'dig',
  '7': 'fill',
};

// Which view each paint tool is meaningful in. Surface tools edit the
// above-ground world (terrain + food); the nest tools (dig/fill) only affect
// underground SOIL/TUNNEL cells, so they are inert while the SURFACE view is
// active. The palette disables whichever set doesn't apply — see syncToolPalette.
const TOOL_VIEW = {
  food: 'SURFACE',
  wall: 'SURFACE',
  water: 'SURFACE',
  hazard: 'SURFACE',
  erase: 'SURFACE',
  dig: 'NEST',
  fill: 'NEST',
};

/**
 * Enables only the paint tools that do something in the given view and disables
 * the rest. If the currently selected tool becomes invalid (e.g. DIG when the
 * user switches to SURFACE), the selection falls back to the first valid tool
 * for that view, so the next paint stroke always has a visible effect.
 *
 * @param {object} state - shared UI state; state.selectedTool may be reassigned
 * @param {'SURFACE'|'NEST'} view - the active view
 */
export function syncToolPalette(state, view) {
  const radios = document.querySelectorAll('input[name="tool"]');
  let selectedStillValid = false;
  let firstValid = null;

  radios.forEach((radio) => {
    const valid = TOOL_VIEW[radio.value] === view;
    radio.disabled = !valid;
    const label = radio.closest('label');
    if (label) {
      label.classList.toggle('tool-disabled', !valid);
      label.title = valid ? '' : `Available in ${TOOL_VIEW[radio.value].toLowerCase()} view`;
    }
    if (valid && firstValid === null) firstValid = radio;
    if (valid && radio.value === state.selectedTool) selectedStillValid = true;
  });

  if (!selectedStillValid && firstValid) {
    state.selectedTool = firstValid.value;
    firstValid.checked = true;
  }

  const hint = document.getElementById('paintHint');
  if (hint) hint.textContent = view === 'NEST' ? 'nest · 6–7' : 'surface · 1–5';
}

/**
 * Enables/disables controls whose effect is SURFACE-only. Pheromone, scent, and
 * danger overlays are only rendered by the surface view (by design), so the
 * SCENT button is disabled while the NEST view is active. The JOBS overlay and
 * PHERO simulation toggle work in both views and are intentionally left alone.
 *
 * @param {'SURFACE'|'NEST'} view - the active view
 */
export function syncSurfaceOnlyControls(view) {
  const scentBtn = document.getElementById('scentBtn');
  if (scentBtn) scentBtn.disabled = view !== 'SURFACE';
  const dropHint = document.getElementById('dropHint');
  if (dropHint) dropHint.textContent = view === 'SURFACE' ? 'at cursor' : 'surface view';
  const viewBtn = document.getElementById('viewToggleBtn');
  if (viewBtn) viewBtn.dataset.view = view;
}

/**
 * Two-step confirm for a destructive button: the first click arms it (its label
 * asks to confirm) and a second click within `windowMs` runs `action`. A click
 * elsewhere, or the timeout, disarms it. Keyboard shortcuts bypass this.
 */
export function confirmOnSecondClick(button, action, { windowMs = 2500, prompt = 'SURE?' } = {}) {
  let timer = null;
  let label = button.textContent;
  const disarm = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    button.textContent = label;
    button.classList.remove('confirming');
  };
  button.addEventListener('click', (event) => {
    if (timer !== null) {
      disarm();
      action();
      return;
    }
    label = button.textContent;
    button.textContent = prompt;
    button.classList.add('confirming');
    timer = setTimeout(disarm, windowMs);
    event.stopPropagation();
  });
  document.addEventListener('click', (event) => {
    if (event.target !== button && !button.contains?.(event.target)) disarm();
  });
  return disarm;
}

/**
 * Decides whether a keydown should run a game shortcut. Text fields keep every
 * key; buttons and other widgets keep only the keys they act on natively, so
 * letter and number shortcuts still work after one of them has been focused.
 */
export function isShortcutEvent(event, helpPanel) {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target;
  const textEntry = 'textarea, select, [contenteditable="true"], '
    + 'input:not([type="radio"]):not([type="checkbox"]):not([type="range"])';
  if (target.matches?.(textEntry)) return false;
  // An open dialog owns the keyboard, apart from H closing the help panel.
  if (target.closest?.('dialog[open]')) {
    return event.key.toLowerCase() === 'h' && Boolean(helpPanel?.open);
  }
  const widget = 'button, summary, input, [role="slider"]';
  const nativeKey = event.code === 'Space' || event.key === 'Enter' || event.key === 'Tab'
    || event.key.startsWith('Arrow');
  return !(nativeKey && target.matches?.(widget));
}

export function createControls(state, actions) {
  const startPauseBtn = byId('startPauseBtn');
  const stepBtn = byId('stepBtn');
  const resetBtn = byId('resetBtn');
  const viewToggleBtn = byId('viewToggleBtn');

  const seedInput = byId('seedInput');
  const speedSlider = byId('speedSlider');
  const brushSlider = byId('brushSlider');
  const antCapSlider = byId('antCapSlider');

  const saveBtn = byId('saveBtn');
  const loadBtn = byId('loadBtn');
  const clearBtn = byId('clearBtn');
  const scentBtn = byId('scentBtn');
  const jobsBtn = byId('jobsBtn');
  const pheromoneBtn = byId('pheromoneBtn');
  const helpBtn = byId('helpBtn');
  const downloadLogBtn = byId('downloadLogBtn');
  const helpPanel = byId('helpPanel');

  startPauseBtn.addEventListener('click', () => {
    state.paused = !state.paused;
    sync();
  });
  stepBtn.addEventListener('click', () => actions.stepOnce());
  confirmOnSecondClick(resetBtn, () => actions.reset(seedInput.value));
  viewToggleBtn.addEventListener('click', () => actions.toggleView());

  for (const slider of [speedSlider, brushSlider, antCapSlider]) {
    slider.addEventListener('input', () => syncRangeFill(slider));
  }

  speedSlider.addEventListener('input', () => {
    state.simSpeed = Number(speedSlider.value);
    byId('speedLabel').textContent = `${state.simSpeed.toFixed(1)}x`;
  });

  brushSlider.addEventListener('input', () => {
    state.brushRadius = Number(brushSlider.value);
    byId('brushLabel').textContent = `${state.brushRadius}`;
  });

  antCapSlider.addEventListener('input', () => {
    state.config.antCap = Number(antCapSlider.value);
    byId('antCapLabel').textContent = `${state.config.antCap}`;
    if (actions.onConfigChange) actions.onConfigChange();
  });

  document.querySelectorAll('input[name="tool"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      state.selectedTool = radio.value;
    });
  });

  saveBtn.addEventListener('click', () => actions.save());
  loadBtn.addEventListener('click', () => actions.load());
  confirmOnSecondClick(clearBtn, () => actions.clearWorld());
  scentBtn.addEventListener('click', () => {
    if (actions.toggleScentOverlay) {
      actions.toggleScentOverlay();
      sync();
    }
  });
  jobsBtn.addEventListener('click', () => {
    state.overlays.showAntJobs = !state.overlays.showAntJobs;
    sync();
  });
  helpBtn.addEventListener('click', () => {
    if (helpPanel.open) helpPanel.close();
    else helpPanel.showModal();
  });
  byId('closeHelpBtn').addEventListener('click', () => helpPanel.close());
  pheromoneBtn.addEventListener('click', () => {
    if (actions.togglePheromones) {
      actions.togglePheromones();
      sync();
    }
  });
  downloadLogBtn.addEventListener('click', () => {
    if (actions.downloadLog) {
      actions.downloadLog('jsonl');
    } else {
      console.error(
        '[SimAnt] LOG button was clicked but no downloadLog handler is wired. '
        + 'main.js must pass { downloadLog } in the actions object given to createControls.',
      );
    }
  });

  // A mouse click leaves focus on the button, where Space would re-run it (e.g.
  // RESET) instead of pausing. Keyboard activation (detail 0) keeps focus.
  document.addEventListener('click', (event) => {
    if (event.detail > 0) event.target.closest?.('.palette-btn')?.blur();
  });

  const isSurfaceView = () => !actions.getView || actions.getView() === 'SURFACE';
  const toggleOverlay = (name) => {
    if (isSurfaceView()) state.overlays[name] = !state.overlays[name];
  };
  const commands = {
    foodClusterBtn: () => actions.spawnFoodAtCursor?.(),
    largePreyBtn: () => actions.dropLargePreyAtCursor?.('beetle'),
    caterpillarBtn: () => actions.dropLargePreyAtCursor?.('caterpillar'),
    spiderBtn: () => actions.dropSpiderAtCursor?.(),
    autoDigBtn: () => actions.toggleAutoDig?.(),
    dayNightBtn: () => { state.config.dayNightEnabled = !state.config.dayNightEnabled; },
    seasonsBtn: () => { state.config.seasonsEnabled = !state.config.seasonsEnabled; },
    rainBtn: () => { state.config.rainEnabled = !state.config.rainEnabled; },
    broodTempBtn: () => { state.config.broodTemperatureEnabled = !state.config.broodTemperatureEnabled; },
    forceChamberBtn: () => actions.forceChamber?.(),
    addFoodBtn: () => actions.addFoodToStore?.(),
    starveAntBtn: () => actions.starveSelectedAnt?.(),
    debugOverlayBtn: () => actions.toggleDebugStats?.(),
    foodTrailBtn: () => toggleOverlay('showToFood'),
    homeTrailBtn: () => toggleOverlay('showToHome'),
    dangerTrailBtn: () => toggleOverlay('showDanger'),
  };
  const runCommand = (id) => {
    commands[id]();
    sync();
  };
  for (const id of Object.keys(commands)) {
    document.getElementById(id)?.addEventListener('click', () => runCommand(id));
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Home' && actions.showNestHome
        && !event.target.matches?.('input, textarea, select, [contenteditable="true"]')) {
      event.preventDefault();
      actions.showNestHome();
      return;
    }

    if (!isShortcutEvent(event, helpPanel)) return;

    if (event.code === 'Space') {
      event.preventDefault();
      state.paused = !state.paused;
      sync();

    } else if (event.key.toLowerCase() === 'q') {
      actions.toggleView();
    } else if (event.key.toLowerCase() === 'n') {
      actions.stepOnce();
    } else if (event.key.toLowerCase() === 'r') {
      actions.reset(seedInput.value);
    } else if (event.key.toLowerCase() === 'h') {
      if (helpPanel.open) helpPanel.close();
      else helpPanel.showModal();
    } else if (event.key.toLowerCase() === 'f') {
      runCommand('foodClusterBtn');
    } else if (event.key.toLowerCase() === 'k') {
      runCommand('starveAntBtn');
    } else if (event.key.toLowerCase() === 'o') {
      runCommand('addFoodBtn');
    } else if (event.key.toLowerCase() === 'g') {
      runCommand('autoDigBtn');
    } else if (event.key.toLowerCase() === 'c') {
      runCommand('forceChamberBtn');
    } else if (event.key.toLowerCase() === 't') {
      runCommand('foodTrailBtn');
    } else if (event.key.toLowerCase() === 'v') {
      if (!isSurfaceView()) return;
      if (actions.toggleScentOverlay) {
        actions.toggleScentOverlay();
        sync();
      }
    } else if (event.key.toLowerCase() === 'l') {
      runCommand('homeTrailBtn');
    } else if (event.key.toLowerCase() === 'd') {
      runCommand('dangerTrailBtn');
    } else if (event.key.toLowerCase() === 'j') {
      state.overlays.showAntJobs = !state.overlays.showAntJobs;
      sync();
    } else if (event.key.toLowerCase() === 'y') {
      if (actions.downloadLog) actions.downloadLog(event.shiftKey ? 'csv' : 'jsonl');
    } else if (event.key.toLowerCase() === 'p') {
      if (actions.togglePheromones) {
        actions.togglePheromones();
        sync();
      }
    } else if (event.code === 'F3') {
      event.preventDefault();
      runCommand('debugOverlayBtn');
    } else if (TOOL_BY_KEY[event.key]) {
      const tool = TOOL_BY_KEY[event.key];
      // Ignore number-key shortcuts for tools that are disabled in this view.
      const currentView = actions.getView ? actions.getView() : TOOL_VIEW[tool];
      if (TOOL_VIEW[tool] !== currentView) return;
      state.selectedTool = tool;
      const radio = document.querySelector(`input[name="tool"][value="${tool}"]`);
      if (radio) radio.checked = true;
    }
  });

  function sync() {
    const view = actions.getView ? actions.getView() : 'SURFACE';
    syncControlState(state, view);
    const autoDig = document.getElementById('autoDigBtn');
    if (autoDig) syncToggleButton(autoDig, 'AUTO-DIG', Boolean(actions.getAutoDig?.()));
    const dayNight = document.getElementById('dayNightBtn');
    if (dayNight) syncToggleButton(dayNight, 'DAY/NIGHT', Boolean(state.config.dayNightEnabled));
    const seasons = document.getElementById('seasonsBtn');
    if (seasons) {
      syncToggleButton(seasons, 'SEASONS', Boolean(state.config.seasonsEnabled));
      seasons.classList.toggle('needs-other', !state.config.dayNightEnabled);
    }
    const rain = document.getElementById('rainBtn');
    if (rain) {
      syncToggleButton(rain, 'RAIN', Boolean(state.config.rainEnabled));
      rain.classList.toggle('needs-other', !state.config.dayNightEnabled);
    }
    const broodTemp = document.getElementById('broodTempBtn');
    if (broodTemp) {
      syncToggleButton(broodTemp, 'BROOD TEMP', Boolean(state.config.broodTemperatureEnabled));
      broodTemp.classList.toggle('needs-other', !state.config.dayNightEnabled);
    }
  }

  sync();
  return { sync };
}

function syncPauseButton(button, paused) {
  button.textContent = paused ? '▶ PLAY' : '❚❚ PAUSE';
  button.classList.toggle('is-paused', paused);
}

// SCENT is a shortcut for the food and home trail layers, not a third layer:
// while it was one, it drew both and made their buttons appear to do nothing.
function isScentOn(overlays) {
  return Boolean(overlays.showToFood && overlays.showToHome);
}

export function toggleScent(overlays) {
  const on = !isScentOn(overlays);
  overlays.showToFood = on;
  overlays.showToHome = on;
}

/** Maps the `showScent` flag in older saves onto the two trail layers. */
export function upgradeScentOverlay(saved = {}) {
  const { showScent, ...overlays } = saved;
  if (showScent) Object.assign(overlays, { showToFood: true, showToHome: true });
  return overlays;
}

/**
 * Reconciles persistent controls with the canonical UI state.
 * Save restoration and duplicated config inputs call this explicitly so the
 * visible widgets never describe stale values.
 */
export function syncControlState(state, view) {
  syncPauseButton(byId('startPauseBtn'), Boolean(state.paused));

  syncRange('speedSlider', 'speedLabel', state.simSpeed, (value) => `${Number(value).toFixed(1)}x`);
  syncRange('brushSlider', 'brushLabel', state.brushRadius, String);
  syncRange('antCapSlider', 'antCapLabel', state.config.antCap, String);

  const selected = document.querySelector(`input[name="tool"][value="${state.selectedTool}"]`);
  if (selected) selected.checked = true;

  syncToggleButton(byId('scentBtn'), 'SCENT', isScentOn(state.overlays));
  syncToggleButton(byId('jobsBtn'), 'JOBS', Boolean(state.overlays.showAntJobs));
  syncToggleButton(byId('pheromoneBtn'), 'PHEROMONES', state.config.enablePheromones !== false);
  byId('jobLegend').classList.toggle('active', Boolean(state.overlays.showAntJobs));

  syncToolPalette(state, view);
  syncSurfaceOnlyControls(view);
  for (const [id, label, field] of [
    ['foodTrailBtn', 'FOOD TRAIL', 'showToFood'],
    ['homeTrailBtn', 'HOME TRAIL', 'showToHome'],
    ['dangerTrailBtn', 'DANGER', 'showDanger'],
  ]) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.disabled = view !== 'SURFACE';
    syncToggleButton(button, label, Boolean(state.overlays[field]));
  }
  const foodCluster = document.getElementById('foodClusterBtn');
  if (foodCluster) foodCluster.disabled = view !== 'SURFACE';
  const largePrey = document.getElementById('largePreyBtn');
  if (largePrey) largePrey.disabled = view !== 'SURFACE';
  const caterpillar = document.getElementById('caterpillarBtn');
  if (caterpillar) caterpillar.disabled = view !== 'SURFACE';
  const spiderButton = document.getElementById('spiderBtn');
  if (spiderButton) spiderButton.disabled = view !== 'SURFACE';
  const starve = document.getElementById('starveAntBtn');
  if (starve) starve.disabled = state.selectedAntId == null;
  const debug = document.getElementById('debugOverlayBtn');
  if (debug) syncToggleButton(debug, 'Debug overlay', Boolean(state.debug?.showStats));
}

function syncRange(inputId, labelId, value, format) {
  const input = byId(inputId);
  input.value = String(value);
  syncRangeFill(input);
  byId(labelId).textContent = format(input.value);
}

// The label stays put; on/off shows as the `active` style and an indicator
// (layout.css `.toggle`), and aria-pressed tells assistive tech.
function syncToggleButton(button, label, active) {
  button.textContent = label;
  button.classList.toggle('active', active);
  button.setAttribute('aria-pressed', String(active));
}

function byId(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing UI element: ${id}`);
  return el;
}

function syncRangeFill(input) {
  const min = Number(input.min), max = Number(input.max);
  const fill = max > min ? Math.max(0, Math.min(100, (Number(input.value) - min) / (max - min) * 100)) : 0;
  input.style?.setProperty?.('--fill', `${fill}%`);
}
