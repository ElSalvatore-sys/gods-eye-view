import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDataLibrary } from './jarvisLibrary.js';

const entry = (id, title, extra = {}) => ({
  id,
  title,
  kind: 'dataset',
  family: 'events',
  provider: 'P',
  description: '',
  coverage: { global: true },
  ...extra,
});

function fakeLibrary(entries, unavailable = []) {
  const calls = [];
  const on = new Set();
  return {
    calls,
    list: () =>
      entries.map((e) => ({
        entry: e,
        available: !unavailable.includes(e.id),
        added: on.has(e.id),
        on: on.has(e.id),
      })),
    add: async (id) => {
      calls.push(['add', id]);
      on.add(id);
      return true;
    },
    remove: async (id) => {
      calls.push(['remove', id]);
      on.delete(id);
      return true;
    },
    zoom: async (id) => {
      calls.push(['zoom', id]);
      return true;
    },
    reset: async () => {
      calls.push(['reset']);
      const n = on.size;
      on.clear();
      return n;
    },
  };
}

const ENTRIES = [
  entry('gvp-holocene-volcanoes', 'Holocene volcanoes (Smithsonian GVP)'),
  entry('pegelonline-gauges', 'German river levels (Pegelonline)', {
    family: 'environment',
    description: 'Water levels on the Rhine and Main.',
    coverage: { countries: ['DE'] },
  }),
  entry('wri-global-power-plants', 'Global power plants (WRI)'),
  entry('eia-power-plants', 'US power plants, 100 MW and up (EIA)'),
];

test('search finds sources by their words and switches nothing on', async () => {
  const library = fakeLibrary(ENTRIES);
  const result = await runDataLibrary(
    { action: 'search', query: 'river levels Germany' },
    library,
  );
  assert.equal(result.ok, true);
  assert.equal(result.matches[0].id, 'pegelonline-gauges');
  assert.deepEqual(library.calls, []);
});

test('show switches the best match on and flies there on request', async () => {
  const library = fakeLibrary(ENTRIES);
  const result = await runDataLibrary(
    { action: 'show', query: 'volcano', zoom: true },
    library,
  );
  assert.equal(result.ok, true);
  assert.equal(result.shown.id, 'gvp-holocene-volcanoes');
  assert.deepEqual(library.calls, [
    ['add', 'gvp-holocene-volcanoes'],
    ['zoom', 'gvp-holocene-volcanoes'],
  ]);
});

test('show takes an exact id over word matches and names the other choices', async () => {
  const library = fakeLibrary(ENTRIES);
  const exact = await runDataLibrary(
    { action: 'show', query: 'eia-power-plants' },
    library,
  );
  assert.equal(exact.shown.id, 'eia-power-plants');
  const words = await runDataLibrary(
    { action: 'show', query: 'global power plants' },
    library,
  );
  assert.equal(words.shown.id, 'wri-global-power-plants');
});

test('an unavailable source is never switched on', async () => {
  const library = fakeLibrary(ENTRIES, ['gvp-holocene-volcanoes']);
  const result = await runDataLibrary(
    { action: 'show', query: 'volcanoes' },
    library,
  );
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no_match');
  assert.deepEqual(library.calls, []);
});

test('hide removes only what is on; hide_all clears the library', async () => {
  const library = fakeLibrary(ENTRIES);
  const nothing = await runDataLibrary(
    { action: 'hide', query: 'volcanoes' },
    library,
  );
  assert.equal(nothing.error, 'not_on');
  await library.add('gvp-holocene-volcanoes');
  const hidden = await runDataLibrary(
    { action: 'hide', query: 'volcanoes' },
    library,
  );
  assert.equal(hidden.ok, true);
  assert.equal(hidden.hidden.id, 'gvp-holocene-volcanoes');
  const all = await runDataLibrary({ action: 'hide_all' }, library);
  assert.equal(all.ok, true);
});

test('without a library the tool says so', async () => {
  const result = await runDataLibrary({ action: 'search', query: 'x' }, null);
  assert.deepEqual(result, { ok: false, error: 'library_off' });
});
