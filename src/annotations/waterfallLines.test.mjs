import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createWaterCanvas,
  drawWaterLine,
  lengthOf,
  resample,
  rgbOf,
} from './waterfallLines.js';

const line = [
  { x: 100, y: 200 },
  { x: 500, y: 200 },
];

/** A context that records what is drawn, and notes any number that is not finite. */
function recorder() {
  const calls = [];
  const bad = [];
  let depth = 0;
  const ctx = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args) => {
          if (args.some((a) => typeof a === 'number' && !Number.isFinite(a)))
            bad.push(name);
          if (name === 'save') depth++;
          if (name === 'restore') depth--;
          calls.push([name, ...args]);
          return { addColorStop() {} };
        },
      set: () => true,
    },
  );
  return { ctx, calls, bad, depth: () => depth };
}

test('a line is measured and cut into evenly spaced strands, its end kept', () => {
  assert.equal(lengthOf(line), 400);
  const points = resample(line, 30);
  assert.deepEqual(points[1], { x: 130, y: 200, s: 30 });
  assert.equal(points.at(-1).x, 500);
  assert.deepEqual(resample([line[0]], 3), []);
  assert.deepEqual(rgbOf('#ffb547'), [255, 181, 71]);
  assert.deepEqual(rgbOf('red'), [139, 233, 255]);
});

test('the light runs above the line and the water falls between them', () => {
  const { ctx, calls, bad, depth } = recorder();
  drawWaterLine(ctx, {
    segments: [line],
    color: '#8be9ff',
    time: 3.4,
    width: 800,
    height: 600,
  });
  assert.deepEqual(bad, []);
  assert.equal(depth(), 0);
  const ys = calls
    .filter(([n]) => n === 'moveTo' || n === 'lineTo')
    .map((c) => c[2]);
  assert.ok(Math.min(...ys) < 172, 'the light is well above the line');
  assert.ok(Math.max(...ys) <= 201, 'no water falls below the line');
  assert.ok(
    calls.some(([n]) => n === 'ellipse'),
    'ripples at the far end',
  );
});

test('a new line pours in from its start, and an unseen or faded one draws nothing', () => {
  const half = recorder();
  drawWaterLine(half.ctx, {
    segments: [line],
    color: '#8be9ff',
    reveal: 0.5,
    width: 800,
    height: 600,
  });
  assert.ok(
    Math.max(...half.calls.filter(([n]) => n === 'lineTo').map((c) => c[1])) <=
      301,
  );
  assert.ok(!half.calls.some(([n]) => n === 'ellipse'));
  for (const options of [
    { segments: [] },
    { segments: [line], alpha: 0 },
    { segments: [[line[0], line[0]]] },
  ]) {
    const none = recorder();
    drawWaterLine(none.ctx, {
      color: '#8be9ff',
      width: 800,
      height: 600,
      ...options,
    });
    assert.deepEqual(none.calls, []);
  }
});

test('where the line runs up the screen the water pours in from the side, so it stays visible', () => {
  const up = recorder();
  const vertical = [
    { x: 300, y: 500 },
    { x: 300, y: 100 },
  ];
  drawWaterLine(up.ctx, {
    segments: [vertical],
    color: '#8be9ff',
    time: 1,
    width: 800,
    height: 600,
  });
  assert.deepEqual(up.bad, []);
  const xs = up.calls.filter(([n]) => n === 'lineTo').map((c) => c[1]);
  assert.ok(Math.min(...xs) < 275, 'the light stands off to the left');
});

function fakeCanvas(t, { still = false } = {}) {
  const drawn = recorder();
  const element = {
    style: {},
    setAttribute() {},
    getContext: () => drawn.ctx,
    remove: () => (element.removed = true),
  };
  const sceneCanvas = {
    clientWidth: 800,
    clientHeight: 600,
    parentElement: { insertBefore() {} },
  };
  const frames = [];
  let at = 1000;
  const water = createWaterCanvas(sceneCanvas, {
    doc: { createElement: () => element },
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => {},
    now: () => at,
    stillMotion: () => still,
  });
  t.after(() => water.destroy());
  return {
    water,
    element,
    frames,
    pass: (ms) => ((at += ms), frames.splice(0).forEach((cb) => cb())),
  };
}

test('the canvas animates while it holds a line and stops when the last one has drained', (t) => {
  const { water, frames, pass } = fakeCanvas(t);
  assert.equal(frames.length, 0);
  water.set(1, { segments: [line], color: '#8be9ff' });
  water.refresh();
  assert.equal(frames.length, 1);
  pass(16);
  assert.equal(frames.length, 1);
  water.release(1);
  assert.equal(water.size, 1, 'it fades before it goes');
  pass(400);
  assert.equal(water.size, 0);
  assert.equal(frames.length, 0);
});

test('reduced motion draws one still picture; no page means no canvas', (t) => {
  const { water, frames } = fakeCanvas(t, { still: true });
  water.set(1, { segments: [line], color: '#8be9ff' });
  water.refresh();
  assert.equal(frames.length, 0);
  water.release(1);
  assert.equal(water.size, 0);
  assert.equal(createWaterCanvas(undefined), null);
  assert.equal(createWaterCanvas({}, { doc: {} }), null);
});
