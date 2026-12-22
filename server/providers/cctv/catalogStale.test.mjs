import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createCctvCatalog } from './catalog.js';
import { CCTV_SOURCE_CACHE_MS } from './constants.js';

const camera = (id, lat, lon) => ({
  id,
  name: id,
  lat,
  lon,
  feedType: 'image',
  snapshotUrl: `https://example.test/${id}.jpg`,
  url: `https://example.test/${id}.jpg`,
});

function setup(t) {
  const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cctv-catalog-'));
  t.after(() => fs.rmSync(sourceRoot, { recursive: true, force: true }));
  t.mock.method(console, 'warn', () => {});
  let clock = 1_000_000;
  t.mock.method(Date, 'now', () => clock);
  const state = { seattle: [camera('seattle-1', 47.6, -122.3)], oregon: true };
  const livePacks = [
    {
      name: 'seattle',
      enabled: () => true,
      load: async () => state.seattle,
    },
    {
      name: 'oregon',
      enabled: () => true,
      load: async () => [camera('oregon-1', 44.9, -123)],
    },
  ];
  const getSources = createCctvCatalog({ sourceRoot, livePacks });
  return { state, getSources, advance: (ms) => (clock += ms) };
}

const ids = (sources) => sources.map((source) => source.id).sort();

test('a pack whose refresh fails keeps its last good cameras', async (t) => {
  const { state, getSources, advance } = setup(t);
  assert.deepEqual(ids(await getSources()), ['oregon-1', 'seattle-1']);

  // Network blip: the Seattle loader self-catches to [] (as every loader does).
  state.seattle = [];
  advance(CCTV_SOURCE_CACHE_MS + 1);
  await getSources(); // serves the old list and starts the refresh
  await new Promise((resolve) => setImmediate(resolve));
  advance(1);
  const after = await getSources();
  assert.deepEqual(ids(after), ['oregon-1', 'seattle-1']);
});

test('an incomplete refresh is retried well before the full TTL', async (t) => {
  const { state, getSources, advance } = setup(t);
  await getSources();

  state.seattle = [];
  advance(CCTV_SOURCE_CACHE_MS + 1);
  await getSources();
  await new Promise((resolve) => setImmediate(resolve));

  // Upstream is back; one short retry window later the pack is fresh again.
  state.seattle = [camera('seattle-2', 47.61, -122.31)];
  advance(2 * 60 * 1000);
  await getSources(); // triggers the retry refresh
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(ids(await getSources()), ['oregon-1', 'seattle-2']);
});
