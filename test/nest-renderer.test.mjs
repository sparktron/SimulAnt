import test from 'node:test';
import assert from 'node:assert/strict';
import { NestRenderer } from '../src/render/NestRenderer.js';
import { TERRAIN } from '../src/sim/world.js';

function createFakeCanvasContext() {
  return {
    arcCalls: 0,
    arcArgs: [],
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
    stroke() {},
    fill() {},
    fillText() {},
    strokeRect() {},
    arc(x, y, r) {
      this.arcCalls += 1;
      this.arcArgs.push({ x, y, r });
    },
    // Eggs and pupae are ovals; count them with the round shapes.
    ellipse(x, y, rx) {
      this.arcCalls += 1;
      this.arcArgs.push({ x, y, r: rx });
    },
  };
}

function createOffscreenContext(width, height) {
  return {
    createImageData(w, h) {
      return { data: new Uint8ClampedArray(w * h * 4) };
    },
    putImageData() {},
  };
}

function createWorld() {
  const width = 8;
  const height = 8;
  const terrain = new Uint8Array(width * height).fill(TERRAIN.GROUND);
  return {
    width,
    height,
    nestX: 4,
    nestY: 3,
    terrain,
    inBounds(x, y) {
      return x >= 0 && y >= 0 && x < width && y < height;
    },
    index(x, y) {
      return y * width + x;
    },
  };
}

test('NestRenderer always renders a living queen marker and hides it only when the queen is dead', () => {
  const world = createWorld();
  const mainCtx = createFakeCanvasContext();
  const offscreenCtx = createOffscreenContext(world.width, world.height);

  const fakeDocument = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: world.width,
        height: world.height,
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

    const renderer = new NestRenderer(canvas, world);
    const colony = {
      ants: [],
      nestFoodPellets: [],
      foodStored: 0,
      queen: { alive: true, hunger: 100, health: 100, x: world.nestX, y: world.nestY + 2 },
    };

    // A living queen is always rendered as two circles (purple body + gold
    // center); there is no opt-in flag (queen visibility is intentional, per
    // the v0.13.10 "always show queen" change).
    renderer.draw(colony, {}, { showDebugStats: false });
    assert.equal(mainCtx.arcCalls, 2, 'living queen renders as body + gold center');

    mainCtx.arcCalls = 0;
    colony.queen.alive = false;
    renderer.draw(colony, {}, { showDebugStats: false });
    assert.equal(mainCtx.arcCalls, 0, 'dead queen renders no marker');
  } finally {
    globalThis.document = oldDocument;
  }
});

test('NestRenderer renders brood eggs in a nest brood area, not attached to queen position', () => {
  const world = createWorld();
  const mainCtx = createFakeCanvasContext();
  const offscreenCtx = createOffscreenContext(world.width, world.height);

  const fakeDocument = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: world.width,
        height: world.height,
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

    const renderer = new NestRenderer(canvas, world);
    const colony = {
      ants: [],
      nestFoodPellets: [],
      foodStored: 0,
      queen: { alive: true, brood: 6, hunger: 100, health: 100, x: 0, y: world.height - 1 },
      larvae: [
        { stage: 1, progress: 0 },
        { stage: 2, progress: 0 },
        { stage: 1, progress: 0.5 },
        { stage: 3, progress: 0 },
        { stage: 2, progress: 0.3 },
        { stage: 4, progress: 0 },
      ],
    };

    renderer.draw(colony, {}, { showDebugStats: false });

    // drawEggs() runs before the queen marker, so the first `larvae.length`
    // arcs are the brood; the final two are the living queen (body + center).
    const broodArcs = mainCtx.arcArgs.slice(0, colony.larvae.length);
    assert.equal(broodArcs.length, 6, 'brood larvae should render by default');
    assert.equal(mainCtx.arcCalls, 8, 'six brood larvae plus the living queen marker (body + center)');

    const firstEgg = broodArcs[0];
    const distToQueen = Math.hypot(firstEgg.x - (colony.queen.x + 0.5), firstEgg.y - (colony.queen.y + 0.5));
    assert.ok(distToQueen > 4, 'first brood egg should render away from queen position');

    const uniqueRows = new Set(broodArcs.map((egg) => egg.y.toFixed(2)));
    assert.ok(uniqueRows.size <= 2, 'brood eggs should be clustered into compact rows');

    const rowOneY = broodArcs[0].y;
    const rowTwoY = broodArcs[3].y;
    assert.ok(Math.abs(rowOneY - rowTwoY) > 0.5, 'adjacent brood rows should have visible separation');
  } finally {
    globalThis.document = oldDocument;
  }
});

test('NestRenderer only draws underground ants in nest view', () => {
  const world = createWorld();
  const mainCtx = createFakeCanvasContext();
  const offscreenCtx = createOffscreenContext(world.width, world.height);

  const fakeDocument = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: world.width,
        height: world.height,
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

    const renderer = new NestRenderer(canvas, world);
    world.terrain[world.index(3, world.nestY)] = TERRAIN.TUNNEL;
    const colony = {
      ants: [
        { id: 'surface-ant', x: 2, y: world.nestY - 2, baseColor: '#111111', carryingType: 'none', hunger: 80, health: 90 },
        { id: 'shaft-ant', x: 3, y: world.nestY, baseColor: '#333333', carryingType: 'none', hunger: 75, health: 88 },
        { id: 'nest-ant', x: 4, y: world.nestY + 2, baseColor: '#222222', carryingType: 'none', hunger: 70, health: 85 },
      ],
      nestFoodPellets: [],
      foodStored: 0,
      queen: { alive: false, hunger: 100, health: 100, x: world.nestX, y: world.nestY + 2 },
    };

    renderer.draw(colony, {}, { showDebugStats: false });

    assert.ok(
      !mainCtx.fillRectCalls.some((call) => call.x === 2 && call.y === world.nestY - 2 && call.w === 1 && call.h === 1),
      'surface ant should not be rendered in nest view',
    );

    assert.ok(
      mainCtx.fillRectCalls.some((call) => call.x === 3 && call.y === world.nestY && call.w === 1 && call.h === 1),
      'shaft ant on carved tunnel at horizon should be rendered in nest view',
    );

    assert.ok(
      mainCtx.fillRectCalls.some((call) => call.x === 4 && call.y === world.nestY + 2 && call.w === 1 && call.h === 1),
      'nest ant should be rendered in nest view',
    );
  } finally {
    globalThis.document = oldDocument;
  }
});

test('NestRenderer draws eggs, larvae and pupae differently, and skins get the stage', async () => {
  const { broodKind } = await import('../src/render/broodStage.js');
  assert.deepEqual([1, 2, 3, 4, 5].map(broodKind), ['egg', 'larva', 'larva', 'pupa', 'pupa']);
  assert.equal(broodKind(undefined), 'egg');

  const world = createWorld();
  const calls = [];
  const mainCtx = createFakeCanvasContext();
  mainCtx.ellipse = (x, y, rx, ry) => calls.push({ shape: 'ellipse', fill: mainCtx.fillStyle, rx, ry });
  const origArc = mainCtx.arc.bind(mainCtx);
  mainCtx.arc = (x, y, r, ...rest) => { calls.push({ shape: 'arc', fill: mainCtx.fillStyle }); origArc(x, y, r, ...rest); };
  const offscreenCtx = createOffscreenContext(world.width, world.height);
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ width: world.width, height: world.height, getContext: () => offscreenCtx }) };
  try {
    const canvas = { clientWidth: 320, clientHeight: 200, getContext: () => mainCtx, getBoundingClientRect() { return { width: 320, height: 200 }; } };
    const renderer = new NestRenderer(canvas, world);
    const colony = { ants: [], nestFoodPellets: [], foodStored: 0, queen: { alive: false }, larvae: [{ stage: 1 }, { stage: 2 }, { stage: 4 }] };
    renderer.draw(colony, {}, { showDebugStats: false });
    const brood = calls.slice(0, 3);
    assert.equal(brood[0].shape, 'ellipse', 'egg is an oval');
    assert.equal(brood[1].shape, 'arc', 'larva is a round grub');
    assert.equal(brood[2].shape, 'ellipse', 'pupa is a cocoon');
    assert.notEqual(brood[0].fill, brood[2].fill, 'eggs and pupae have different colours');
    assert.ok(brood[2].ry > brood[0].ry, 'pupae are larger than eggs');

    const seen = [];
    renderer.skin = { ...renderer.skin, drawLarva: (ctx, x, y, r, stage) => seen.push(stage) };
    renderer.draw(colony, {}, { showDebugStats: false });
    assert.deepEqual(seen, [1, 2, 4], 'skins receive each brood stage');
  } finally {
    globalThis.document = oldDocument;
  }
});
