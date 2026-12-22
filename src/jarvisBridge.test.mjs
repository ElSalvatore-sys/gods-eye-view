import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runJob, startJarvisBridge } from './jarvisBridge.js';
import { runJarvisExtra, JARVIS_EXTRA_TOOLS } from './voice/jarvisTools.js';

function fakeRunner(results = {}) {
  const calls = [];
  const runner = async (name, args) => {
    calls.push([name, args]);
    return results[name] ?? { ok: true, name };
  };
  return { runner, calls };
}

test('a tool outside the allow list is refused by the page too', async () => {
  const { runner, calls } = fakeRunner();
  const out = await runJob({ id: '1', tool: 'eval_js', args: {} }, { runner, allow: new Set(['fly_to_location']) });
  assert.deepEqual(out, { ok: false, error: 'tool_not_allowed' });
  assert.equal(calls.length, 0);
});

test('a page tool runs and the view state comes back with it', async () => {
  const { runner, calls } = fakeRunner({ get_current_view_state: { latitude: 50.1, longitude: 8.68 } });
  const out = await runJob({ id: '2', tool: 'fly_to_location', args: { query: 'Frankfurt' } },
    { runner, allow: new Set(['fly_to_location']) });
  assert.equal(out.ok, true);
  assert.deepEqual(calls[0], ['fly_to_location', { query: 'Frankfurt' }]);
  assert.deepEqual(out.view, { latitude: 50.1, longitude: 8.68 });
});

test('a page tool that throws is a page_error, never a crash', async () => {
  const runner = async () => { throw new Error('boom'); };
  const out = await runJob({ id: '3', tool: 'fly_to_location', args: {} }, { runner, allow: new Set(['fly_to_location']) });
  assert.equal(out.ok, false);
  assert.equal(out.error, 'page_error');
});

test('first person in the nearest plane: select it near the place, then enter the cockpit', async () => {
  const { runner, calls } = fakeRunner({ select_nearest_aircraft: { ok: true, selected: { callsign: 'DLH400' } } });
  const out = await runJarvisExtra('first_person_nearest_aircraft', { place: 'Frankfurt' }, { runner });
  assert.deepEqual(calls.map((c) => c[0]), ['select_nearest_aircraft', 'control_cockpit']);
  assert.deepEqual(calls[0][1], { layerId: 'flights', locationQuery: 'Frankfurt' });
  assert.deepEqual(calls[1][1], { action: 'enter' });
  assert.equal(out.ok, true);
});

test('no plane found: the cockpit is not entered', async () => {
  const { runner, calls } = fakeRunner({ select_nearest_aircraft: { ok: false, error: 'no aircraft' } });
  const out = await runJarvisExtra('first_person_nearest_aircraft', { place: 'Nowhere' }, { runner });
  assert.equal(out.ok, false);
  assert.deepEqual(calls.map((c) => c[0]), ['select_nearest_aircraft']);
});

test('leave the cockpit', async () => {
  const { runner, calls } = fakeRunner();
  await runJarvisExtra('leave_cockpit', {}, { runner });
  assert.deepEqual(calls, [['control_cockpit', { action: 'exit' }]]);
});

test('a job that hangs does not block the next one (found live: a camera flight in a hidden tab never arrived)', async () => {
  const jobs = [{ id: 'slow', tool: 'select_nearest_aircraft', args: {} }, { id: 'fast', tool: 'get_current_view_state', args: {} }];
  const posted = [];
  const fetchImpl = async (url, opts = {}) => {
    if (url.endsWith('/allow')) return { ok: true, status: 200, json: async () => ({ names: ['select_nearest_aircraft', 'get_current_view_state'] }) };
    if (url.endsWith('/next')) {
      const job = jobs.shift();
      if (!job) { await new Promise((r) => setTimeout(r, 20)); return { ok: true, status: 204 }; }
      return { ok: true, status: 200, json: async () => job };
    }
    posted.push(JSON.parse(opts.body).id);
    return { ok: true, status: 204 };
  };
  const runner = (name) => (name === 'select_nearest_aircraft' ? new Promise(() => {}) : Promise.resolve({ ok: true }));
  const bridge = startJarvisBridge({ runner, fetchImpl, jobTimeoutMs: 100 });
  await new Promise((r) => setTimeout(r, 300));
  bridge.stop();
  assert.ok(posted.includes('fast'));
  assert.ok(posted.includes('slow'), 'the hanging job is answered with a timeout');
});

test('frame and circle: fly to the middle of the drawing from its own size, wait, then orbit slowly at -45', async () => {
  // Live 2026-11-25: the brain drew the Nepal flood path but left the camera 3 km over one end of a 30 km line.
  const { runner, calls } = fakeRunner();
  const points = [{ lat: 28.30, lon: 85.30 }, { lat: 28.10, lon: 85.40 }, { lat: 28.00, lon: 85.36 }];
  const out = await runJarvisExtra('frame_and_circle', { points }, { runner });
  assert.equal(out.ok, true);
  const [fly, orbit] = calls;
  assert.equal(fly[0], 'fly_to_location');
  assert.ok(Math.abs(fly[1].latitude - 28.15) < 1e-9 && Math.abs(fly[1].longitude - 85.35) < 1e-9);
  assert.ok(fly[1].rangeM > 30000 && fly[1].rangeM < 80000, String(fly[1].rangeM));  // about 35 km across
  assert.equal(fly[1].waitForArrival, true);
  assert.deepEqual(orbit, ['move_camera', { motion: 'orbit', speed: 'slow', mode: 'continuous', pitchDeg: -45 }]);
});

test('frame and circle: a centre and a size work too, and circle=false only frames', async () => {
  const { runner, calls } = fakeRunner();
  await runJarvisExtra('frame_and_circle', { latitude: 50.03, longitude: 8.57, sizeKm: 4, circle: false }, { runner });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].rangeM, 5600);
});

test('frame and circle: a continent-wide drawing is framed from higher and does not circle', async () => {
  // Live 2026-11-25: a quake near Mauritius and a cyclone landfall in India were framed at 6,000 km and circled;
  // the orbit swung one pin to the horizon. Far-apart points: everything in view, no orbit.
  const { runner, calls } = fakeRunner();
  const out = await runJarvisExtra('frame_and_circle', { points: [{ lat: -20.2, lon: 57.5 }, { lat: 17.0, lon: 82.3 }] }, { runner });
  assert.equal(out.ok, true);
  assert.equal(out.wide, true);
  assert.deepEqual(calls.map((c) => c[0]), ['fly_to_location']);
  assert.ok(calls[0][1].rangeM >= 10000000 && calls[0][1].rangeM <= 12000000, String(calls[0][1].rangeM));
});

test('frame and circle: events around the world show the whole globe, spinning slowly', async () => {
  // Live 2026-11-25: five events (Mauritius, Jiuquan, Florida, Kourou, Chiapas) were framed from over the Atlantic;
  // China and Mauritius were on the back of the globe.
  const { runner, calls } = fakeRunner();
  const points = [{ lat: -20.2, lon: 57.5 }, { lat: 40.96, lon: 100.3 }, { lat: 28.5, lon: -80.6 }, { lat: 5.2, lon: -52.8 }];
  const out = await runJarvisExtra('frame_and_circle', { points }, { runner });
  assert.equal(out.ok, true);
  assert.equal(out.global, true);
  assert.deepEqual(calls, [['zoom_to_globe', {}], ['move_camera', { motion: 'rotate_globe', speed: 'slow', mode: 'continuous' }]]);
});

test('frame and circle: no points and no centre is refused, nothing moves', async () => {
  const { runner, calls } = fakeRunner();
  const out = await runJarvisExtra('frame_and_circle', {}, { runner });
  assert.equal(out.ok, false);
  assert.equal(calls.length, 0);
});

test('frame and circle: a flight that fails is not followed by an orbit', async () => {
  const { runner, calls } = fakeRunner({ fly_to_location: { ok: false, error: 'cancelled' } });
  const out = await runJarvisExtra('frame_and_circle', { latitude: 1, longitude: 2, sizeKm: 10 }, { runner });
  assert.equal(out.ok, false);
  assert.equal(calls.length, 1);
});

test('a job is prepared before it runs: Stories is closed first, never for open_stories itself', async () => {
  // Live 2026-11-25: with GEV Stories open every globe action was refused ("Close Stories first").
  const { runner } = fakeRunner();
  const prepared = [];
  const allow = new Set(['fly_to_location', 'open_stories']);
  await runJob({ tool: 'fly_to_location', args: {} }, { runner, allow, prepare: async (tool) => prepared.push(tool) });
  await runJob({ tool: 'open_stories', args: {} }, { runner, allow, prepare: async (tool) => prepared.push(tool) });
  assert.deepEqual(prepared, ['fly_to_location', 'open_stories']);
});

test('visit a stop: city size by default, wait for arrival, hold so the map can draw', async () => {
  const { runner, calls } = fakeRunner();
  const waits = [];
  const out = await runJarvisExtra('visit_stop', { latitude: 28.2, longitude: 85.4 }, { runner, wait: async (ms) => waits.push(ms) });
  assert.equal(out.ok, true);
  assert.deepEqual(calls, [['fly_to_location', { latitude: 28.2, longitude: 85.4, rangeM: 30000, waitForArrival: true }]]);
  assert.deepEqual(waits, [3000]);
});

test('visit a stop: closer only when asked, by place name too, and a failed flight does not hold', async () => {
  const { runner, calls } = fakeRunner();
  await runJarvisExtra('visit_stop', { place: 'Syabru Besi, Nepal', rangeKm: 6, holdS: 0 }, { runner, wait: async () => {} });
  assert.deepEqual(calls[0], ['fly_to_location', { query: 'Syabru Besi, Nepal', rangeM: 6000, waitForArrival: true }]);
  const failing = fakeRunner({ fly_to_location: { ok: false } });
  const waits = [];
  const out = await runJarvisExtra('visit_stop', { place: 'Nowhere' }, { runner: failing.runner, wait: async (ms) => waits.push(ms) });
  assert.equal(out.ok, false);
  assert.deepEqual(waits, []);
  assert.equal((await runJarvisExtra('visit_stop', {}, { runner })).ok, false);
});

test('zoom step: from far away, zoom in goes to city size first', async () => {
  // The owner, 2026-11-25: "it needs to always zoom in as city size then closer if asked to".
  const view = { get_current_view_state: { ok: true, camera: { latitude: 28.1, longitude: 85.3, heightM: 2500000 } } };
  const { runner, calls } = fakeRunner(view);
  await runJarvisExtra('zoom_step', { direction: 'in' }, { runner });
  assert.deepEqual(calls[1], ['fly_to_location', { latitude: 28.1, longitude: 85.3, rangeM: 40000, waitForArrival: true }]);
});

test('zoom step: near the ground, in is a little step; out is a normal step', async () => {
  const view = { get_current_view_state: { ok: true, camera: { latitude: 28.1, longitude: 85.3, heightM: 30000 } } };
  const { runner, calls } = fakeRunner(view);
  await runJarvisExtra('zoom_step', { direction: 'in' }, { runner });
  await runJarvisExtra('zoom_step', { direction: 'out' }, { runner });
  assert.deepEqual(calls.filter((c) => c[0] === 'adjust_camera_zoom').map((c) => c[1]),
    [{ direction: 'in', amount: 'little' }, { direction: 'out', amount: 'medium' }]);
});

test('every Jarvis tool has a name, a description and an object schema', () => {
  for (const t of JARVIS_EXTRA_TOOLS) {
    assert.equal(t.type, 'function');
    assert.match(t.name, /^[a-z_]+$/);
    assert.ok(t.description.length > 20);
    assert.equal(t.parameters.type, 'object');
  }
});

test('a data library job reaches the library the bridge was given', async () => {
  const jobs = [{ id: '1', tool: 'data_library', args: { action: 'hide_all' } }];
  const posted = Promise.withResolvers();
  const reply = (body, status = 200) => ({ ok: true, status, json: async () => body });
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/allow')) return reply({ names: ['data_library'] });
    if (url.endsWith('/result')) {
      posted.resolve(JSON.parse(options.body));
      return reply({});
    }
    if (jobs.length) return reply(jobs.shift());
    await new Promise((r) => setTimeout(r, 5));
    return reply(null, 204);
  };
  const { runner } = fakeRunner();
  const bridge = startJarvisBridge({ runner, library: { reset: async () => 2 }, fetchImpl });
  const out = await posted.promise;
  bridge.stop();
  assert.deepEqual(out.result.result, { ok: true, removed: 2 });
});
