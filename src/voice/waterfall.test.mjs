import assert from 'node:assert/strict';
import test from 'node:test';
import { barLevels, createWaterfall, levelAt } from './waterfall.js';

const loud = Array.from({ length: 15 }, () => ({
  level: '34px',
  opacity: '1',
}));

test('bar levels run from 0 at rest to 1 at full voice', () => {
  assert.deepEqual(barLevels(null, 3), [0, 0, 0]);
  assert.deepEqual(
    barLevels([{ level: '5px' }, { level: '34px' }, { level: '99px' }], 3),
    [0, 1, 1],
  );
  assert.equal(levelAt([0, 1], 0.5), 0.5);
  assert.equal(levelAt([0, 1], 7), 1);
  assert.equal(levelAt([], 0.5), 0);
});

test('voice rises fast and dies away slowly; loud water throws spray that lands again', () => {
  const water = createWaterfall();
  water.resize(330, 52);
  assert.ok(water.state.strands > 90);
  for (let i = 0; i < 4; i++) water.step(0.05, loud);
  assert.ok(water.state.levels[0] > 0.95);
  for (let i = 0; i < 40; i++) water.step(0.05, loud);
  assert.ok(water.state.spray > 0 && water.state.spray <= 140);
  water.step(0.05, null);
  assert.ok(water.state.levels[0] > 0.7);
  for (let i = 0; i < 100; i++) water.step(0.05, null);
  assert.ok(water.state.levels[0] < 0.01);
  assert.equal(water.state.spray, 0);
});

test('a long pause between frames is taken as one short step', () => {
  const water = createWaterfall();
  water.resize(330, 52);
  water.step(30, loud);
  assert.ok(water.state.levels[0] < 0.8);
});

test('drawing keeps every number finite and leaves the context as it found it', () => {
  const water = createWaterfall();
  water.resize(330, 52);
  for (let i = 0; i < 30; i++) water.step(0.016, loud);
  const bad = [];
  let depth = 0;
  const check = (name, args) =>
    args.forEach(
      (a) => typeof a === 'number' && !Number.isFinite(a) && bad.push(name),
    );
  const ctx = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args) => {
          check(name, args);
          if (name === 'save') depth++;
          if (name === 'restore') depth--;
          return { addColorStop: (at) => check('stop', [at]) };
        },
      set: () => true,
    },
  );
  water.draw(ctx);
  assert.deepEqual(bad, []);
  assert.equal(depth, 0);
});
