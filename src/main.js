import { getTheme, setTheme, onThemeChange } from './ui/ThemeManager.js';
import { createControls, toggleScent, upgradeScentOverlay } from './ui/controls.js';
import { updateHud } from './ui/hud.js';
import { SurfaceRenderer } from './render/SurfaceRenderer.js';
import { NestRenderer } from './render/NestRenderer.js';
import { MiniMap } from './render/MiniMap.js';
import { DEFAULT_WORK_ALLOCATION } from './sim/colony.js';
import { SimulationCore } from './sim/SimulationCore.js';
import { sanitizeTickConfig } from './sim/core/SimulationTypes.js';
import { runDueTicks } from './sim/core/runDueTicks.js';
import { daylight, clockLabel, surfaceTemperature, seasonLabel, isRaining } from './sim/WorldClock.js';
import { broodClimateReading } from './ui/broodClimate.js';
import { ViewManager, VIEW } from './ui/ViewManager.js';
import { InputRouter } from './input/InputRouter.js';
import { normalizeUnhandledRejectionReason, shouldReportFatalWindowError } from './ui/runtimeErrorGate.js';
import { ColonyStatusPanel } from './ui/ColonyStatusPanel.js';
import { getDefaultConfig } from './ui/params.js';
import { ParameterEditor } from './ui/ParameterEditor.js';
import { showPersistenceStatus } from './ui/PersistenceStatus.js';

const STORAGE_KEY = 'simant-save-v2';
const SIM_DT = 1 / 30;
const BASE_SIM_SPEED_SCALE = 0.4;
// Ticks may take this much of one frame before the page is drawn again.
const MAX_TICK_MS_PER_FRAME = 40;
const DEBUG_UI = false;
const DEBUG_RENDER = false;
// Strongest night wash on the surface view (alpha at midnight).
const NIGHT_SHADE_MAX = 0.5;
const EDIT_TOOLS = new Set(['food', 'wall', 'water', 'hazard', 'erase', 'dig', 'fill']);

const state = {
  paused: false,
  simSpeed: 1,
  selectedTool: 'food',
  brushRadius: 3,
  seed: 'simant-default',
  selectedAntId: null,
  cursor: { surface: null, nest: null },
  overlays: {
    showToFood: true,
    showToHome: true,
    showDanger: false,
    showAntJobs: false,
  },
  debug: {
    showEntranceInfo: false,
    showStats: false,
    digStatus: 'AUTO-DIG: OFF',
  },
  config: getDefaultConfig(),
  colonyStatus: {
    workAllocation: { ...DEFAULT_WORK_ALLOCATION },
    casteAllocation: { workers: 90, soldiers: 10, breeders: 0 },
  },
};

const canvas = mustById('simCanvas');
const persistenceStatus = mustById('persistenceStatus');
const simCore = new SimulationCore(state.seed);
if (typeof window !== 'undefined') {
  window.__sim = {
    simCore,
    state,
    // Pull the rolling stats buffer as a downloadable JSONL/CSV file. Called
    // by the LOG button and the keyboard shortcut, also reachable from the
    // browser devtools console as window.__sim.downloadLog('jsonl' | 'csv').
    downloadLog: (format = 'jsonl') => downloadStatsLog(format),
    // Direct access for ad-hoc console inspection without a download.
    statsSnapshot: () => simCore.stats.getSummary(),
    statsSamples: () => simCore.stats.samples.slice(),
  };
}
const viewManager = new ViewManager(VIEW.SURFACE);
const surfaceRenderer = new SurfaceRenderer(canvas, simCore.world);
const nestRenderer = new NestRenderer(canvas, simCore.world);
const miniMap = new MiniMap(mustById('minimapCanvas'));
centerNestOnQueen();
centerSurfaceOnEntrance();
mustById('minimapHomeBtn').addEventListener('click', showNestHome);

const themeSelect = mustById('themeSelect');
const applyTheme = (name) => {
  surfaceRenderer.setSkin(name);
  nestRenderer.setSkin(name);
  miniMap.setSkin(name);
};
onThemeChange(applyTheme);
applyTheme(getTheme());
setTheme(getTheme());
themeSelect.addEventListener('change', () => setTheme(themeSelect.value));
// The new sheet can change the canvas size after the initial theme event.
// ThemeManager drops the previous (retained) sheet in its own load listener,
// which runs after this one, so measure once that has happened.
mustById('themeStylesheet').addEventListener('load', () => {
  setTimeout(() => {
    surfaceRenderer.resize();
    nestRenderer.resize();
  }, 0);
});
const canvasResizeObserver = new ResizeObserver(() => {
  surfaceRenderer.resize();
  nestRenderer.resize();
});
canvasResizeObserver.observe(canvas);
surfaceRenderer.measureBottomInset = () => {
  const tools = document.querySelector('.canvas-tools');
  if (!tools) return 0;
  const view = canvas.getBoundingClientRect();
  const { top } = tools.getBoundingClientRect();
  // Only a toolbar along the bottom edge hides the entrance row.
  return top > view.top + view.height / 2 ? Math.max(0, view.bottom - top) : 0;
};


surfaceRenderer.resize();
nestRenderer.resize();

simCore.colony.setWorkAllocation(state.colonyStatus.workAllocation);
simCore.rivalColony.setWorkAllocation(state.colonyStatus.workAllocation);
applyColonyStatusToConfig();

new InputRouter(canvas, viewManager, {
  surface: {
    screenToWorld: (sx, sy) => surfaceRenderer.screenToWorld(sx, sy),
    paint: (x, y) => applyToolIfInBounds(x, y),
    selectAnt: (x, y) => selectAntNear(x, y),
    onPointerWorld: (x, y) => {
      state.cursor.surface = { x, y };
    },
    pan: (dx, dy) => {
      surfaceRenderer.cameraX -= dx / surfaceRenderer.zoom;
      surfaceRenderer.cameraY -= dy / surfaceRenderer.zoom;
    },
    zoom: (zoomDelta) => {
      surfaceRenderer.zoom = Math.max(1, Math.min(10, surfaceRenderer.zoom * zoomDelta));
    },
  },
  nest: {
    screenToWorld: (sx, sy) => nestRenderer.screenToWorld(sx, sy),
    paint: (x, y) => applyToolIfInBounds(x, y),
    selectAnt: (x, y) => selectAntNear(x, y),
    onPointerWorld: (x, y) => {
      state.cursor.nest = { x, y };
    },
    pan: (dx, dy) => {
      nestRenderer.cameraX -= dx / nestRenderer.zoom;
      nestRenderer.cameraY -= dy / nestRenderer.zoom;
    },
    zoom: (zoomDelta) => {
      nestRenderer.zoom = Math.max(1, Math.min(10, nestRenderer.zoom * zoomDelta));
    },
  },
});

let parameterEditor = null;
const controls = createControls(state, {
  stepOnce: () => simCore.update(state.config),
  reset: (seed) => {
    state.seed = seed || state.seed;
    simCore.reset(state.seed);
    state.selectedAntId = null;
    syncRenderWorld();
    centerNestOnQueen();
    centerSurfaceOnEntrance();
    simCore.colony.setWorkAllocation(state.colonyStatus.workAllocation);
    simCore.rivalColony.setWorkAllocation(state.colonyStatus.workAllocation);
    applyColonyStatusToConfig();
    state.debug.digStatus = 'AUTO-DIG: OFF';
    controls.sync();
  },
  save: () => saveState(),
  load: () => loadState(),
  clearWorld: () => {
    simCore.clearWorld();
    state.debug.digStatus = 'AUTO-DIG: OFF';
    controls.sync();
  },
  toggleView: () => viewManager.toggle(),
  showNestHome,
  getView: () => viewManager.getCurrent(),
  getAutoDig: () => simCore.digSystem.autoDig,
  toggleDebugStats: () => {
    state.debug.showStats = !state.debug.showStats;
    state.debug.showEntranceInfo = state.debug.showStats;
  },
  toggleScentOverlay: () => {
    toggleScent(state.overlays);
  },
  spawnFoodAtCursor: () => {
    if (viewManager.getCurrent() !== VIEW.SURFACE) return;
    const point = state.cursor.surface ?? {
      x: Math.floor(surfaceRenderer.cameraX),
      y: Math.min(simCore.world.nestY - 1, Math.floor(surfaceRenderer.cameraY)),
    };
    simCore.spawnFoodCluster(point.x, point.y, 8, 12);
  },
  dropSpiderAtCursor: () => {
    if (viewManager.getCurrent() !== VIEW.SURFACE) return;
    const point = state.cursor.surface ?? {
      x: Math.floor(surfaceRenderer.cameraX),
      y: Math.min(simCore.world.nestY - 1, Math.floor(surfaceRenderer.cameraY)),
    };
    simCore.dropSpider(point.x, point.y, state.config);
  },
  dropLargePreyAtCursor: (kind = 'beetle') => {
    if (viewManager.getCurrent() !== VIEW.SURFACE) return;
    const point = state.cursor.surface ?? {
      x: Math.floor(surfaceRenderer.cameraX),
      y: Math.min(simCore.world.nestY - 1, Math.floor(surfaceRenderer.cameraY)),
    };
    simCore.dropLargePrey(point.x, point.y, state.config, kind);
  },
  starveSelectedAnt: () => {
    const ant = simCore.findAntById(state.selectedAntId);
    if (!ant) return;
    ant.hunger = 5;
  },
  addFoodToStore: () => {
    simCore.addFoodToStore(50);
  },
  togglePheromones: () => {
    state.config.enablePheromones = !state.config.enablePheromones;
    return state.config.enablePheromones;
  },
  toggleAutoDig: () => {
    const enabled = simCore.toggleAutoDig();
    state.debug.digStatus = enabled ? 'AUTO-DIG: ON' : 'AUTO-DIG: OFF';
  },
  downloadLog: (format) => downloadStatsLog(format),
  forceChamber: () => {
    const carved = simCore.forceChamberAtDigFront(state.config);
    state.debug.digStatus = carved ? 'AUTO-DIG: CHAMBER CARVED' : 'AUTO-DIG: CHAMBER FAILED';
  },
  onConfigChange: () => parameterEditor?.syncFromState(),
});

// In-memory checkpoint is separate from the durable browser save slot.
let checkpoint = null;
const restoreCheckpointButton = mustById('restoreCheckpointBtn');
mustById('checkpointBtn').addEventListener('click', () => {
  checkpoint = JSON.stringify(buildSaveData());
  state.paused = true;
  controls.sync();
  restoreCheckpointButton.disabled = false;
  showPersistenceStatus(persistenceStatus, `Checkpoint saved at tick ${simCore.tick} (memory only).`);
});
restoreCheckpointButton.addEventListener('click', () => {
  if (checkpoint) restoreState(JSON.parse(checkpoint), true);
});

const colonyStatusPanel = new ColonyStatusPanel({
  initialState: {
    work: {
      wA: state.colonyStatus.workAllocation.forage / 100,
      wB: state.colonyStatus.workAllocation.dig / 100,
      wC: state.colonyStatus.workAllocation.nurse / 100,
    },
    caste: {
      wA: state.colonyStatus.casteAllocation.workers / 100,
      wB: state.colonyStatus.casteAllocation.soldiers / 100,
      wC: state.colonyStatus.casteAllocation.breeders / 100,
    },
  },
  onWorkChange: (percentages) => {
    state.colonyStatus.workAllocation = {
      forage: percentages.a,
      dig: percentages.b,
      nurse: percentages.c,
    };
    simCore.colony.setWorkAllocation(state.colonyStatus.workAllocation);
    simCore.rivalColony.setWorkAllocation(state.colonyStatus.workAllocation);
  },
  onCasteChange: (percentages) => {
    state.colonyStatus.casteAllocation = {
      workers: percentages.a,
      soldiers: percentages.b,
      breeders: percentages.c,
    };
    applyColonyStatusToConfig();
  },
});

// Initialize parameter editor
parameterEditor = new ParameterEditor('#parameterEditorContainer', state, () => {
  // Parameters are already mutated in state.config; write sanitized values back
  // so malformed UI or preset input cannot persist NaN/unsafe config state.
  Object.assign(state.config, sanitizeTickConfig(state.config));
  controls.sync();
});

// Setup tab switching
const rightPanel = mustById('rightPanel');
const panelToggle = mustById('panelToggle');
panelToggle.addEventListener('click', () => {
  const open = rightPanel.classList.toggle('drawer-open');
  panelToggle.setAttribute('aria-expanded', String(open));
});
rightPanel.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !rightPanel.classList.contains('drawer-open')) return;
  rightPanel.classList.remove('drawer-open');
  panelToggle.setAttribute('aria-expanded', 'false');
  panelToggle.focus();
});

function switchTab(tabName) {
  rightPanel.classList.toggle('params-open', tabName === 'params');
  const statsView = document.getElementById('statsView');
  const paramsView = document.getElementById('paramsView');
  const statsBtn = document.getElementById('statsTabBtn');
  const paramsBtn = document.getElementById('paramsTabBtn');

  if (tabName === 'stats') {
    statsView.classList.add('active');
    paramsView.classList.remove('active');
    statsBtn.classList.add('active');
    paramsBtn.classList.remove('active');
    statsBtn.setAttribute('aria-selected', 'true');
    paramsBtn.setAttribute('aria-selected', 'false');
  } else if (tabName === 'params') {
    statsView.classList.remove('active');
    paramsView.classList.add('active');
    statsBtn.classList.remove('active');
    paramsBtn.classList.add('active');
    statsBtn.setAttribute('aria-selected', 'false');
    paramsBtn.setAttribute('aria-selected', 'true');
  }
}

document.getElementById('statsTabBtn').addEventListener('click', () => switchTab('stats'));
document.getElementById('paramsTabBtn').addEventListener('click', () => switchTab('params'));

window.addEventListener('resize', () => {
  surfaceRenderer.resize();
  nestRenderer.resize();
});

viewManager.onChange((mode) => {
  if (mode !== VIEW.SURFACE && mode !== VIEW.NEST) {
    console.warn(`[SimAnt] View "${mode}" is not a valid mode — snapping back to SURFACE.`);
    viewManager.setView(VIEW.SURFACE);
    return;
  }
  mustById('viewToggleBtn').dataset.view = mode;
  mustById('modeIndicator').textContent = mode;
  controls.sync();
});

let accumulator = 0;
let lastTime = performance.now();
let fps = 60;
let fpsTimer = 0;
let frameCount = 0;
let simMs = 0;
let hasFatalError = false;
const lastGoodRenderState = {
  view: VIEW.SURFACE,
  surfaceCam: { x: surfaceRenderer.cameraX, y: surfaceRenderer.cameraY, zoom: surfaceRenderer.zoom },
  nestCam: { x: nestRenderer.cameraX, y: nestRenderer.cameraY, zoom: nestRenderer.zoom },
};

window.addEventListener('error', (event) => {
  if (!shouldReportFatalWindowError(event)) return;
  reportFatalError(event.error || event.message || 'Unknown window error');
});

window.addEventListener('unhandledrejection', (event) => {
  reportFatalError(normalizeUnhandledRejectionReason(event.reason));
});

requestAnimationFrame(loop);

/**
 * Main browser frame loop.
 *
 * Called by requestAnimationFrame; drives fixed-step simulation updates,
 * rendering, and HUD refresh. Side effects include mutating global `state`,
 * stepping `simCore`, and drawing to canvas.
 */
function loop(now) {
  if (hasFatalError) return;

  try {
    const elapsed = Math.min(0.25, (now - lastTime) / 1000);
    lastTime = now;

    fpsTimer += elapsed;
    frameCount += 1;
    if (fpsTimer >= 0.5) {
      fps = frameCount / fpsTimer;
      fpsTimer = 0;
      frameCount = 0;
    }

    if (!state.paused) {
      accumulator += elapsed * state.simSpeed * BASE_SIM_SPEED_SCALE;
      const start = performance.now();
      accumulator = runDueTicks(accumulator, SIM_DT, MAX_TICK_MS_PER_FRAME, () => simCore.update(state.config));
      simMs = performance.now() - start;
    }

    const activeView = getSafeViewMode();
    try {
      if (activeView === VIEW.SURFACE) {
        surfaceRenderer.draw(simCore.colony, state.overlays, simCore.nestEntrances, simCore.foodPellets, {
          selectedAntId: state.selectedAntId,
          showDebugStats: state.debug.showStats,
          showEntranceInfo: state.debug.showEntranceInfo,
          cursor: state.cursor.surface,
          rivalColony: simCore.rivalColony,
          rivalNestEntrances: simCore.rivalNestEntrances,
          nightShade: state.config.dayNightEnabled
            ? NIGHT_SHADE_MAX * (1 - daylight(simCore.tick, state.config))
            : 0,
          rainTick: isRaining(simCore.tick, state.config, simCore.seed) ? simCore.tick : null,
        });
      } else {
        nestRenderer.draw(simCore.colony, state.overlays, {
          selectedAntId: state.selectedAntId,
          showDebugStats: state.debug.showStats,
          rivalColony: simCore.rivalColony,
        });
      }
      captureLastGoodRenderState(activeView);
    } catch (renderError) {
      recoverFromRenderError(renderError);
    }

    // Minimap reflects whichever view is active via that renderer's camera.
    try {
      const activeCam = activeView === VIEW.SURFACE ? surfaceRenderer : nestRenderer;
      miniMap.draw(simCore.world, simCore.colony, activeCam, canvas, simCore.rivalColony);
    } catch (miniMapError) {
      if (DEBUG_UI) console.debug('[SimAnt UI] Minimap draw failed:', miniMapError);
    }

    const selectedAnt = simCore.findAntById(state.selectedAntId);
    const antHealthStats = getAntHealthStats(simCore.colony.ants);
    const redAntHealthStats = getAntHealthStats(simCore.rivalColony.ants);
    const hudCounts = getHudAntCounts(simCore.colony.ants, simCore.world.nestY);
    const redHudCounts = getHudAntCounts(simCore.rivalColony.ants, simCore.world.nestY);
    const deathsByCause = mergeDeathCauses(
      simCore.colony.deathsByCause,
      simCore.rivalColony.deathsByCause,
    );
    try {
      updateHud({
        viewMode: activeView,
        paused: state.paused,
        speed: state.simSpeed,
        antCap: state.config.antCap,
        cursor: state.cursor[activeView === VIEW.SURFACE ? 'surface' : 'nest'],
        fps,
        tick: simCore.tick,
        clock: state.config.dayNightEnabled
          ? {
            time: clockLabel(simCore.tick, state.config),
            tempC: surfaceTemperature(simCore.tick, state.config),
            season: state.config.seasonsEnabled ? seasonLabel(simCore.tick, state.config) : null,
            raining: isRaining(simCore.tick, state.config, simCore.seed),
            brood: broodClimateReading(simCore.colony, simCore.world.nestY, simCore.tick, state.config),
          }
          : null,
        ants: simCore.colony.ants.length,
        redAnts: simCore.rivalColony.ants.length,
        workers: hudCounts.workers,
        soldiers: hudCounts.soldiers,
        breeders: hudCounts.breeders,
        nurses: hudCounts.nurses,
        foragers: hudCounts.jobsForage,
        diggers: hudCounts.jobsDig,
        jobsForage: hudCounts.jobsForage,
        jobsDig: hudCounts.jobsDig,
        jobsNurse: hudCounts.jobsNurse,
        foodStored: getHudFoodTotal(simCore.colony),
        queenHealth: simCore.colony.queen.health,
        queenAlive: simCore.colony.queen.alive,
        selectedAntHealth: selectedAnt ? selectedAnt.health : null,
        blackColonyHealth: antHealthStats.avg,
        antHealthStats,
        redColonyHealth: redAntHealthStats.avg,
        simMs,
        digStatus: state.debug.digStatus,
        pherStats: simCore.world.getPheromoneStats(),
        antsSurface: hudCounts.surface,
        antsUnderground: hudCounts.underground,
        followingFood: hudCounts.followingFood,
        followingHome: hudCounts.followingHome,
        deaths: simCore.colony.deaths + simCore.rivalColony.deaths,
        deathsByCause,
        blackDeathsByCause: simCore.colony.deathsByCause,
        redDeathsByCause: simCore.rivalColony.deathsByCause,
        redFood: getHudFoodTotal(simCore.rivalColony),
        redQueenHealth: simCore.rivalColony.queen.health,
        redQueenAlive: simCore.rivalColony.queen.alive,
        redSurface: redHudCounts.surface,
        redUnderground: redHudCounts.underground,
        selectedAnt,
        virtualFoodRemaining: simCore.colony._virtualFoodStored,
        virtualFoodInitial: simCore.colony._virtualFoodInitial,
      });
    } catch (hudError) {
      console.error('[SimAnt] HUD update threw an error — simulation continues, but the stats panel may show stale numbers:', hudError);
    }

    maybeLogSteeringDebug(selectedAnt);

    requestAnimationFrame(loop);
  } catch (error) {
    reportFatalError(error);
  }
}


function getHudAntCounts(ants, nestY) {
  const counts = {
    workers: 0,
    soldiers: 0,
    breeders: 0,
    nurses: 0,
    jobsForage: 0,
    jobsDig: 0,
    jobsNurse: 0,
    surface: 0,
    underground: 0,
    followingFood: 0,
    followingHome: 0,
  };

  if (!Array.isArray(ants)) return counts;

  for (const ant of ants) {
    if (!ant?.alive) continue;

    if (ant.y > nestY) {
      counts.underground += 1;
    } else {
      counts.surface += 1;
    }

    // HUD "FOLLOW" readout: outbound vs homebound foragers. RETURN_HOME and
    // STORE_FOOD_IN_NEST are the real homebound states (an earlier version
    // counted the never-set 'CARRY_TO_NEST', so H: was permanently undercounted).
    if (ant.state === 'FORAGE_SEARCH' || ant.state === 'GO_TO_FOOD') {
      counts.followingFood += 1;
    } else if (ant.state === 'RETURN_HOME' || ant.state === 'STORE_FOOD_IN_NEST') {
      counts.followingHome += 1;
    }

    if (ant.role === 'worker') {
      counts.workers += 1;
      if (ant.workFocus === 'dig') counts.jobsDig += 1;
      else if (ant.workFocus === 'nurse') {
        counts.jobsNurse += 1;
        counts.nurses += 1;
      } else {
        counts.jobsForage += 1;
      }
      continue;
    }

    if (ant.role === 'soldier') counts.soldiers += 1;
    else if (ant.role === 'breeder') counts.breeders += 1;
  }

  return counts;
}


function getHudFoodTotal(colony) {
  if (typeof colony?.getTotalStoredFood === 'function') {
    return colony.getTotalStoredFood();
  }

  const stored = Number.isFinite(colony?.foodStored) ? colony.foodStored : 0;
  const pelletFood = Array.isArray(colony?.nestFoodPellets)
    ? colony.nestFoodPellets.reduce((sum, pellet) => {
      const amount = Number.isFinite(pellet?.amount)
        ? pellet.amount
        : (Number.isFinite(pellet?.nutrition) ? pellet.nutrition : 0);
      return sum + amount;
    }, 0)
    : 0;

  // `foodStored` is canonical in current saves; pellet sum is a legacy/fallback source.
  return Math.max(stored, pelletFood);
}

function getAntHealthStats(ants) {
  if (!Array.isArray(ants) || ants.length === 0) {
    return { min: 0, avg: 0, max: 0 };
  }

  let min = 100;
  let max = 0;
  let total = 0;
  for (const ant of ants) {
    const health = Math.max(0, Math.min(100, ant.health ?? 0));
    min = Math.min(min, health);
    max = Math.max(max, health);
    total += health;
  }

  return {
    min,
    avg: total / ants.length,
    max,
  };
}

function mergeDeathCauses(...causes) {
  const total = {
    starvation: 0,
    oldAge: 0,
    hazard: 0,
    combat: 0,
    predation: 0,
    other: 0,
  };
  for (const cause of causes) {
    for (const key of Object.keys(total)) {
      total[key] += Math.max(0, Math.floor(Number(cause?.[key]) || 0));
    }
  }
  return total;
}

function maybeLogSteeringDebug(selectedAnt) {
  if (!state.config.debugSteeringContributions || !state.debug.showStats) return;
  const interval = Math.max(1, Math.floor(state.config.debugSteeringLogIntervalTicks || 1));
  if (simCore.tick % interval !== 0) return;

  const sample = selectedAnt || simCore.colony.ants.find((ant) => ant.role === 'worker');
  if (!sample?.lastSteeringDebug) return;

  console.debug('[SimAnt Steering Debug]', {
    tick: simCore.tick,
    antId: sample.id,
    state: sample.state,
    carrying: sample.carrying?.type || 'none',
    channel: sample.lastSteeringDebug.channel,
    chosenDir: sample.lastSteeringDebug.chosenDir,
    components: sample.lastSteeringDebug.components,
    distanceToEntrance: sample.lastSteeringDebug.distanceToEntrance,
    homeScentWeight: sample.lastSteeringDebug.homeScentWeight,
  });
}

/**
 * Selects the closest ant to a world-space point.
 *
 * Used by pointer input handlers in both views. Returns true when selection
 * succeeds and updates `state.selectedAntId`.
 */
function selectAntNear(x, y) {
  const ant = simCore.findAntNear(x, y, 2);
  if (!ant) return false;
  state.selectedAntId = ant.id;
  controls.sync();
  return true;
}

/**
 * Applies the currently selected paint tool to a world-space point.
 *
 * Called by pointer drag/paint input. Floors coordinates to grid cells,
 * validates bounds and tool support, then mutates simulation world state.
 */
function applyToolIfInBounds(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !simCore?.world) return;

  const worldX = Math.floor(x);
  const worldY = Math.floor(y);
  const activeView = getSafeViewMode();

  if (DEBUG_UI) {
    console.debug('[SimAnt UI] Canvas click:', {
      tool: state.selectedTool,
      viewMode: activeView,
      canvas: { width: canvas.clientWidth, height: canvas.clientHeight },
      worldPoint: { x: worldX, y: worldY },
      nest: { x: simCore.world.nestX, y: simCore.world.nestY },
      cameras: {
        surface: { x: surfaceRenderer.cameraX, y: surfaceRenderer.cameraY, zoom: surfaceRenderer.zoom },
        nest: { x: nestRenderer.cameraX, y: nestRenderer.cameraY, zoom: nestRenderer.zoom },
      },
    });
  }

  if (!simCore.world.inBounds(worldX, worldY)) return;

  if (!EDIT_TOOLS.has(state.selectedTool)) {
    if (DEBUG_UI) console.debug('[SimAnt UI] Ignored unsupported tool selection.', state.selectedTool);
    return;
  }

  const result = simCore.applyTool(state.selectedTool, worldX, worldY, state.brushRadius);
  if (result.skipped) showPersistenceStatus(persistenceStatus, `Brush skipped ${result.skipped} occupied tiles.`, 'notice');
}

/**
 * Returns a validated active view mode.
 *
 * Guards against invalid enum values from external callers and restores
 * SURFACE mode when corruption is detected.
 */
function getSafeViewMode() {
  const mode = viewManager.getCurrent();
  if (mode === VIEW.SURFACE || mode === VIEW.NEST) return mode;
  console.warn(`[SimAnt] Active view mode "${mode}" is unrecognized — falling back to SURFACE.`);
  viewManager.setView(VIEW.SURFACE);
  return VIEW.SURFACE;
}

/**
 * Stores camera/view data from the last successful render.
 *
 * Called after each successful draw so render recovery can restore a known
 * good camera state when an exception occurs.
 */
function captureLastGoodRenderState(view) {
  lastGoodRenderState.view = view;
  lastGoodRenderState.surfaceCam = {
    x: surfaceRenderer.cameraX,
    y: surfaceRenderer.cameraY,
    zoom: surfaceRenderer.zoom,
  };
  lastGoodRenderState.nestCam = {
    x: nestRenderer.cameraX,
    y: nestRenderer.cameraY,
    zoom: nestRenderer.zoom,
  };
}

/**
 * Performs best-effort recovery after renderer exceptions.
 *
 * Resets view/camera values to last valid values (or safe defaults) and
 * triggers renderer resize to reinitialize projection state.
 */
function recoverFromRenderError(error) {
  console.error('[SimAnt] Renderer threw — resetting cameras to the last known good state and continuing:', error);
  const fallbackView = lastGoodRenderState.view === VIEW.NEST ? VIEW.NEST : VIEW.SURFACE;

  viewManager.setView(fallbackView);
  surfaceRenderer.cameraX = Number.isFinite(lastGoodRenderState.surfaceCam.x) ? lastGoodRenderState.surfaceCam.x : simCore.world.nestX;
  surfaceRenderer.cameraY = Number.isFinite(lastGoodRenderState.surfaceCam.y) ? lastGoodRenderState.surfaceCam.y : simCore.world.nestY * 0.42;
  surfaceRenderer.zoom = Number.isFinite(lastGoodRenderState.surfaceCam.zoom) ? lastGoodRenderState.surfaceCam.zoom : 2;
  nestRenderer.cameraX = Number.isFinite(lastGoodRenderState.nestCam.x) ? lastGoodRenderState.nestCam.x : simCore.world.nestX;
  nestRenderer.cameraY = Number.isFinite(lastGoodRenderState.nestCam.y) ? lastGoodRenderState.nestCam.y : simCore.world.nestY + 28;
  nestRenderer.zoom = Number.isFinite(lastGoodRenderState.nestCam.zoom) ? lastGoodRenderState.nestCam.zoom : 3;

  surfaceRenderer.resize();
  nestRenderer.resize();

  if (DEBUG_RENDER) {
    console.debug('[SimAnt Render] Recovery state:', {
      fallbackView,
      canvas: { width: canvas.clientWidth, height: canvas.clientHeight },
      nest: { x: simCore.world.nestX, y: simCore.world.nestY },
      surfaceCam: { ...lastGoodRenderState.surfaceCam },
      nestCam: { ...lastGoodRenderState.nestCam },
    });
  }
}

/**
 * Serializes simulation and UI state into localStorage.
 *
 * Called by the Save control. Side effect: writes JSON under STORAGE_KEY.
 */
function saveState() {
  let payload;
  try {
    payload = JSON.stringify(buildSaveData());
    localStorage.setItem(STORAGE_KEY, payload);
    showPersistenceStatus(persistenceStatus, 'Simulation saved.');
  } catch (error) {
    // Serialization or the localStorage write failed (most likely
    // QuotaExceededError — a mature world's save is multi-MB). Without this
    // catch the error would bubble to the window 'error' listener and put the
    // whole simulation into fatal-error mode from a Save click.
    const sizeNote = payload ? ` Save payload was ${(payload.length / 1024 / 1024).toFixed(1)}MB.` : '';
    console.error(
      `[SimAnt] Save failed — the game state was NOT stored.${sizeNote} `
      + 'If this is a quota error, clear old site data or export a log instead. Details:',
      error,
    );
    showPersistenceStatus(
      persistenceStatus,
      'Save failed. Browser storage may be unavailable or full.',
      'error',
    );
  }
}

function buildSaveData() {
  return simCore.serialize({
    simSpeed: state.simSpeed,
    config: state.config,
    overlays: state.overlays,
    colonyStatus: state.colonyStatus,
    selectedTool: state.selectedTool,
    brushRadius: state.brushRadius,
    selectedAntId: state.selectedAntId,
    viewMode: viewManager.getCurrent(),
    cameras: {
      surface: {
        x: surfaceRenderer.cameraX,
        y: surfaceRenderer.cameraY,
        zoom: surfaceRenderer.zoom,
      },
      nest: {
        x: nestRenderer.cameraX,
        y: nestRenderer.cameraY,
        zoom: nestRenderer.zoom,
      },
    },
  });
}

/**
 * Loads simulation and UI state from localStorage.
 *
 * Called by the Load control. This function validates/normalizes stored data
 * before mutating runtime state to avoid fatal crashes from corrupted saves.
 */
function loadState() {
  let raw;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.error('[SimAnt] Load failed because browser storage is unavailable:', error);
    showPersistenceStatus(persistenceStatus, 'Load failed. Browser storage is unavailable.', 'error');
    return;
  }
  if (!raw) {
    showPersistenceStatus(persistenceStatus, 'No saved simulation found.', 'notice');
    return;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    console.error('[SimAnt] Saved game in localStorage is not valid JSON — skipping load. The save may be from an older version or hand-edited:', error);
    showPersistenceStatus(
      persistenceStatus,
      'Saved simulation is unreadable. The current simulation was not changed.',
      'error',
    );
    return;
  }

  restoreState(data);
}

function restoreState(data, fromCheckpoint = false) {
  try {
    simCore.loadFromSerialized(data);
  } catch (error) {
    console.error(
      '[SimAnt] Saved game has an invalid structure — keeping the current simulation unchanged. '
      + 'Reset or clear the saved game to start fresh:',
      error,
    );
    showPersistenceStatus(
      persistenceStatus,
      'Saved simulation is incompatible or damaged. The current simulation was not changed.',
      'error',
    );
    return;
  }
  syncRenderWorld();
  state.seed = simCore.seed;
  mustById('seedInput').value = state.seed;
  if (fromCheckpoint) state.paused = true;
  // The save restores the dig system's auto-dig flag; keep the HUD label in step.
  state.debug.digStatus = simCore.digSystem.autoDig ? 'AUTO-DIG: ON' : 'AUTO-DIG: OFF';

  Object.assign(state.config, getDefaultConfig(), data.state?.config || {});
  Object.assign(state.config, sanitizeTickConfig(state.config));
  Object.assign(state.overlays, upgradeScentOverlay(data.state?.overlays));
  if (data.state?.colonyStatus) {
    Object.assign(state.colonyStatus.workAllocation, data.state.colonyStatus.workAllocation || {});
    Object.assign(state.colonyStatus.casteAllocation, data.state.colonyStatus.casteAllocation || {});
  }
  simCore.colony.setWorkAllocation(state.colonyStatus.workAllocation);
  simCore.rivalColony.setWorkAllocation(state.colonyStatus.workAllocation);
  applyColonyStatusToConfig();
  colonyStatusPanel.sync({
    work: state.colonyStatus.workAllocation,
    caste: state.colonyStatus.casteAllocation,
  });
  state.simSpeed = clampUiNumber(data.state?.simSpeed, state.simSpeed, 0.5, 10);
  const savedTool = data.state?.selectedTool;
  state.selectedTool = EDIT_TOOLS.has(savedTool) ? savedTool : 'food';
  state.brushRadius = clampUiNumber(data.state?.brushRadius, state.brushRadius, 1, 24);
  state.selectedAntId = data.state?.selectedAntId || null;

  const surfaceCam = data.state?.cameras?.surface;
  if (surfaceCam && Number.isFinite(surfaceCam.x) && Number.isFinite(surfaceCam.y) && Number.isFinite(surfaceCam.zoom)) {
    surfaceRenderer.cameraX = surfaceCam.x;
    surfaceRenderer.cameraY = surfaceCam.y;
    // Same 1–10 range as wheel zoom; a zero/negative zoom breaks screenToWorld.
    surfaceRenderer.zoom = clampUiNumber(surfaceCam.zoom, surfaceRenderer.zoom, 1, 10);
  }
  centerNestOnQueen();
  const nestCam = data.state?.cameras?.nest;
  if (nestCam && Number.isFinite(nestCam.x) && Number.isFinite(nestCam.y) && Number.isFinite(nestCam.zoom)) {
    nestRenderer.cameraX = nestCam.x;
    nestRenderer.cameraY = nestCam.y;
    // Same 1–10 range as wheel zoom; a zero/negative zoom breaks screenToWorld.
    nestRenderer.zoom = clampUiNumber(nestCam.zoom, nestRenderer.zoom, 1, 10);
  }

  const mode = data.state?.viewMode;
  if (mode === VIEW.SURFACE || mode === VIEW.NEST) viewManager.setView(mode);
  controls.sync();
  parameterEditor.syncFromState();
  showPersistenceStatus(persistenceStatus, fromCheckpoint ? `Checkpoint restored at tick ${simCore.tick}; paused.` : 'Simulation loaded.');
}

function clampUiNumber(value, fallback, min, max) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}


/**
 * Applies colony status allocation state into runtime config.
 *
 * Keeps caste sliders and spawn chance consistent. Side effect: mutates
 * `state.config` and colony caste allocation.
 */
function applyColonyStatusToConfig() {
  const caste = state.colonyStatus.casteAllocation;
  const workerSoldierTotal = Math.max(1, caste.workers + caste.soldiers);
  state.config.soldierSpawnChance = caste.soldiers / workerSoldierTotal;
  simCore.colony.setCasteAllocation(caste);
  simCore.rivalColony.setCasteAllocation(caste);
  Object.assign(state.colonyStatus.casteAllocation, simCore.colony.casteAllocation);
}

/**
 * Rebinds renderers to the latest world instance.
 *
 * Required after reset/load because SimulationCore replaces world objects.
 */
function centerNestOnQueen() {
  const queen = simCore.colony.queen;
  nestRenderer.cameraX = queen.x;
  nestRenderer.cameraY = queen.y;
}

// The black entrance is well left of the map's middle, so a view centred on the
// map hides it and the home trail around it.
function centerSurfaceOnEntrance() {
  const entrance = simCore.nestEntrances[0];
  if (entrance) surfaceRenderer.centerOn(entrance);
}

function showNestHome() {
  centerNestOnQueen();
  viewManager.setView(VIEW.NEST);
}

function syncRenderWorld() {
  surfaceRenderer.setWorld(simCore.world);
  nestRenderer.setWorld(simCore.world);
}

/**
 * Retrieves a required DOM element or throws.
 *
 * Used during startup to fail fast when required controls are missing.
 */
function mustById(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`[SimAnt] index.html is missing a required element with id="${id}". The page cannot start until this element is restored.`);
  return el;
}

/**
 * Triggers a browser download of the rolling ColonyStats buffer.
 *
 * Called by the LOG control button and the 'y' keyboard shortcut. Filename
 * encodes the current tick so successive downloads in one session don't
 * overwrite each other.
 */
function downloadStatsLog(format = 'jsonl') {
  const btn = document.getElementById('downloadLogBtn');
  const flashBtn = (text) => {
    if (!btn) return;
    const original = btn.dataset.label || btn.textContent;
    btn.dataset.label = original;
    btn.textContent = text;
    setTimeout(() => {
      btn.textContent = btn.dataset.label || 'LOG ↓';
    }, 2000);
  };

  const stats = simCore.stats;
  if (!stats || stats.samples.length === 0) {
    console.warn(`[SimAnt] Log is empty. ColonyStats records a snapshot every 30 ticks, and the simulation is currently at tick ${simCore.tick}. Wait until at least tick 30, then click LOG again.`);
    flashBtn(`EMPTY (tick ${simCore.tick}/30)`);
    return;
  }
  try {
    const isCSV = format === 'csv';
    const streams = [['black', stats], ['red', simCore.rivalStats]];
    const body = isCSV ? [
      `colony,${stats.toCSV().split('\n')[0]}`,
      ...streams.flatMap(([id, log]) => log.toCSV().split('\n').slice(1).map(line => `${id},${line}`)),
    ].join('\n') : streams.flatMap(([colony, log]) => log.samples.map(row => JSON.stringify({ colony, ...row }))).join('\n');
    const mime = isCSV ? 'text/csv' : 'application/x-ndjson';
    const ext = isCSV ? 'csv' : 'jsonl';
    const safeSeed = String(state.seed || 'default').replace(/[^a-z0-9_-]+/gi, '_');
    const filename = `simant-log-tick${simCore.tick}-${safeSeed}.${ext}`;
    const blob = new Blob([body], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    console.info(`[SimAnt] Saved ${stats.samples.length} snapshots to "${filename}" (${isCSV ? 'CSV' : 'JSONL'} format). Check your browser's downloads folder.`);
    flashBtn(`SAVED ${stats.samples.length}`);
  } catch (error) {
    console.error('[SimAnt] Could not save the log file. The Blob/anchor download path threw — your browser may be blocking programmatic downloads, or storage is full. Details:', error);
    flashBtn('FAILED — see console');
  }
}

/**
 * Switches runtime into fatal-error mode.
 *
 * Called by global error listeners and top-level loop catch; prevents further
 * simulation frames after unrecoverable exceptions.
 */
function reportFatalError(error) {
  if (hasFatalError) return;
  hasFatalError = true;
  state.paused = true;
  console.error('[SimAnt] FATAL: simulation loop has been stopped because an unrecoverable error was thrown. Reload the page to restart. Details:', error);
}
