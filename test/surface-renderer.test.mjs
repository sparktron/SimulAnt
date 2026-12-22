import test from 'node:test';
import assert from 'node:assert/strict';
import { SurfaceRenderer } from '../src/render/SurfaceRenderer.js';
import { TERRAIN } from '../src/sim/world.js';
import { SimulationCore } from '../src/sim/SimulationCore.js';

function createFakeCanvasContext() {
  return {
    fillRectCalls: [],
    fillStyle: '#000000',
    lineWidth: 1,
    font: '10px sans-serif',
    setTransform() {},
    fillRect(x, y, w, h) { this.fillRectCalls.push({ x, y, w, h, fillStyle: this.fillStyle }); },
    save() {},
    restore() {},
    translate() {},
    scale() {},
    drawImage() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    stroke() {},
    fill() {},
    fillText() {},
    strokeRect() {},
    arc() {},
  };
}

function createOffscreenContext() {
  return {
    putImageDataCalls: 0,
    createImageData(w, h) {
      return { data: new Uint8ClampedArray(w * h * 4) };
    },
    putImageData() { this.putImageDataCalls += 1; },
  };
}

test('SurfaceRenderer only draws surface ants and pellets', () => {
  const world = {
    width: 16,
    height: 24,
    nestX: 8,
    nestY: 7,
    terrain: new Uint8Array(16 * 24).fill(TERRAIN.GROUND),
    toFood: new Float32Array(16 * 24),
    toHome: new Float32Array(16 * 24),
    danger: new Float32Array(16 * 24),
    index(x, y) {
      return y * this.width + x;
    },
  };

  const mainCtx = createFakeCanvasContext();
  const offscreenCtx = createOffscreenContext();
  const fakeDocument = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: world.width,
        height: world.nestY + 1,
        getContext() {
          return offscreenCtx;
        },
      };
    },
  };

  const oldDocument = globalThis.document;
  globalThis.document = fakeDocument;

  try {
    const canvas = {
      clientWidth: 320,
      clientHeight: 200,
      getContext() {
        return mainCtx;
      },
      getBoundingClientRect() {
        return { width: this.clientWidth, height: this.clientHeight };
      },
    };

    const renderer = new SurfaceRenderer(canvas, world);
    const colony = {
      ants: [
        { id: 'surface-ant', x: 4, y: 4, baseColor: '#111111', carryingType: 'none', hunger: 80, health: 90 },
        { id: 'nest-ant', x: 5, y: 10, baseColor: '#222222', carryingType: 'none', hunger: 75, health: 88 },
        { id: 'shaft-ant', x: 6, y: 6, baseColor: '#333333', carryingType: 'none', hunger: 70, health: 85 },
        { id: 'below-mouth-ant', x: 10, y: 6, baseColor: '#444444', carryingType: 'none', hunger: 70, health: 85 },
      ],
      foodStored: 0,
    };
    world.terrain[world.index(6, 6)] = TERRAIN.TUNNEL;

    renderer.draw(
      colony,
      { showToFood: false, showScent: false, showToHome: false, showDanger: false },
      [{ x: 8, y: 5, id: 'e0', soilOnSurface: 0 }],
      [
        { x: 3, y: 5 },
        { x: 3, y: 10 },
      ],
      {
        rivalColony: {
          id: 'red',
          ants: [
            {
              id: 'red-surface-ant',
              x: 12,
              y: 4,
              baseColor: '#d93828',
              carryingType: 'none',
              hunger: 80,
              health: 90,
            },
          ],
          foodStored: 0,
        },
        rivalNestEntrances: [{ x: 12, y: 5, id: 'red-entrance', soilOnSurface: 0 }],
      },
    );

    const unitRects = mainCtx.fillRectCalls.filter((call) => call.w === 1 && call.h === 1);

    assert.ok(unitRects.some((call) => call.x === 4 && call.y === 4), 'surface ant above mouth should render');
    assert.ok(!unitRects.some((call) => call.x === 5 && call.y === 10), 'underground ant should not render in surface view');
    assert.ok(!unitRects.some((call) => call.x === 6 && call.y === 6), 'shaft ant on carved tunnel should not render in surface view');
    assert.ok(!unitRects.some((call) => call.x === 10 && call.y === 6), 'ants below entrance mouth should not render in surface view');
    assert.ok(unitRects.some((call) => call.x === 3 && call.y === 5), 'surface pellet should render');
    assert.ok(!unitRects.some((call) => call.x === 3 && call.y === 10), 'underground pellet should not render in surface view');
    assert.ok(
      unitRects.some((call) => call.x === 12 && call.y === 4 && call.fillStyle === '#d93828'),
      'rival ant should render in red',
    );
  } finally {
    globalThis.document = oldDocument;
  }
});


test('centerOn brings an off-centre nest entrance into a narrow view', () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => createOffscreenContext() }) };
  try {
    const canvas = { clientWidth: 430, clientHeight: 560, getContext: () => createFakeCanvasContext() };
    const renderer = new SurfaceRenderer(canvas, { width: 256, height: 256, nestY: 128 });
    const visibleColumns = () => [
      renderer.screenToWorld(0, 280).x,
      renderer.screenToWorld(429, 280).x,
    ];

    const [left] = visibleColumns();
    assert.ok(left > 64, 'a map-centred view starts to the right of the entrance');

    renderer.centerOn({ x: 64, y: 128 });
    const [newLeft, newRight] = visibleColumns();
    assert.ok(newLeft < 64 && newRight > 64);
    assert.equal(renderer.screenToWorld(215, 559).y, 128, 'entrance row is on screen');

    // With 50px of HUD along the bottom, the entrance row must sit above it.
    renderer.bottomInset = 50;
    renderer.centerOn({ x: 64, y: 128 });
    const rowAboveHud = renderer.screenToWorld(215, 560 - 50 - 1);
    assert.ok(rowAboveHud === null || rowAboveHud.y === 128, 'no surface row is left under the HUD');

    // A taller HUD (theme switch) must not swallow a bottom-aligned view.
    const oldWindow = globalThis.window;
    globalThis.window = { devicePixelRatio: 1 };
    canvas.getBoundingClientRect = () => ({ width: 430, height: 560 });
    renderer.ctx.setTransform = () => {};
    renderer.measureBottomInset = () => 100;
    try {
      renderer.resize();
      const row = renderer.screenToWorld(215, 560 - 100 - 1);
      assert.ok(row === null || row.y === 128);
    } finally {
      globalThis.window = oldWindow;
    }
  } finally {
    globalThis.document = oldDocument;
  }
});

test('SurfaceRenderer recomputes nearest entrance as ants move between draws', () => {
  const world = {
    width: 24,
    height: 24,
    nestX: 12,
    nestY: 10,
    terrain: new Uint8Array(24 * 24).fill(TERRAIN.GROUND),
    toFood: new Float32Array(24 * 24),
    toHome: new Float32Array(24 * 24),
    danger: new Float32Array(24 * 24),
    index(x, y) {
      return y * this.width + x;
    },
  };

  const mainCtx = createFakeCanvasContext();
  const offscreenCtx = createOffscreenContext();
  const fakeDocument = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: world.width,
        height: world.nestY + 1,
        getContext() {
          return offscreenCtx;
        },
      };
    },
  };

  const oldDocument = globalThis.document;
  globalThis.document = fakeDocument;

  try {
    const canvas = {
      clientWidth: 320,
      clientHeight: 200,
      getContext() {
        return mainCtx;
      },
      getBoundingClientRect() {
        return { width: this.clientWidth, height: this.clientHeight };
      },
    };

    const renderer = new SurfaceRenderer(canvas, world);
    const ant = { id: 'moving-ant', x: 3, y: 4, baseColor: '#111111', carryingType: 'none', hunger: 80, health: 90 };
    const colony = { ants: [ant], foodStored: 0 };
    const entrances = [
      { x: 3, y: 5, id: 'shallow', soilOnSurface: 0 },
      { x: 20, y: 8, id: 'deep', soilOnSurface: 0 },
    ];
    const overlays = { showToFood: false, showScent: false, showToHome: false, showDanger: false };

    renderer.draw(colony, overlays, entrances, []);
    assert.equal(offscreenCtx.putImageDataCalls, 1, 'first draw builds terrain bitmap');
    mainCtx.fillRectCalls.length = 0;

    ant.x = 20;
    ant.y = 7;
    renderer.draw(colony, overlays, entrances, []);

    assert.equal(offscreenCtx.putImageDataCalls, 1, 'unchanged terrain bitmap is reused');

    const unitRects = mainCtx.fillRectCalls.filter((call) => call.w === 1 && call.h === 1);
    assert.ok(
      unitRects.some((call) => call.x === 20 && call.y === 7),
      'ant should render after moving above the deeper nearest entrance mouth',
    );
  } finally {
    globalThis.document = oldDocument;
  }
});

test('SurfaceRenderer.draw does not mutate serialized simulation state (purity)', () => {
  const sim = new SimulationCore('render-purity');
  for (let i = 0; i < 10; i += 1) sim.update({ tickSeconds: 1 / 30 });

  // colony.serialize() intentionally excludes render-cache fields (jobColor,
  // _cachedJobState, ...), so it isolates true sim state. If drawing changes it,
  // the renderer is mutating the simulation — a bug.
  const before = JSON.stringify(sim.colony.serialize());

  const mainCtx = createFakeCanvasContext();
  const offscreenCtx = createOffscreenContext();
  const fakeDocument = {
    createElement() {
      return {
        width: sim.world.width,
        height: sim.world.nestY + 1,
        getContext() { return offscreenCtx; },
      };
    },
  };
  const oldDocument = globalThis.document;
  globalThis.document = fakeDocument;

  try {
    const canvas = {
      clientWidth: 320,
      clientHeight: 200,
      getContext() { return mainCtx; },
      getBoundingClientRect() { return { width: this.clientWidth, height: this.clientHeight }; },
    };

    const renderer = new SurfaceRenderer(canvas, sim.world);
    // showAntJobs exercises the per-ant job-color cache write path.
    renderer.draw(
      sim.colony,
      { showAntJobs: true, showToFood: true, showScent: true, showToHome: true, showDanger: true },
      sim.nestEntrances,
      sim.foodPellets,
    );
    renderer.draw(sim.colony, { showAntJobs: false }, sim.nestEntrances, sim.foodPellets);

    // Rain (v0.120.0): drawn only while a rain tick is passed, the same way each time.
    const rainDraw = (rainTick) => {
      const moves = [];
      mainCtx.moveTo = (x, y) => moves.push([x, y]);
      mainCtx.fillRectCalls.length = 0;
      renderer.draw(sim.colony, {}, sim.nestEntrances, [], { rainTick });
      return { moves, shaded: mainCtx.fillRectCalls.some((c) => c.fillStyle === 'rgba(70, 82, 98, 0.22)') };
    };
    const dry = rainDraw(null);
    const wet = rainDraw(1200);
    assert.equal(dry.shaded, false);
    assert.equal(wet.shaded, true);
    assert.ok(wet.moves.length > dry.moves.length, 'rain draws streaks');
    assert.deepEqual(rainDraw(1200), wet);

    assert.equal(JSON.stringify(sim.colony.serialize()), before, 'rendering must not mutate serialized sim state');
  } finally {
    globalThis.document = oldDocument;
  }
});
