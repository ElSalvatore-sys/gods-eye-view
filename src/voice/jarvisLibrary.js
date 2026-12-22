/**
 * Jarvis's voice access to the Data Library: the app's own voice tools switch the core layers only, and the library
 * holds about a hundred more sources. Pure: the caller passes the library controller (src/library/controller.js).
 *
 * @module voice/jarvisLibrary
 */

export const DATA_LIBRARY_TOOL = Object.freeze({
  type: 'function',
  name: 'data_library',
  description:
    'About a hundred MORE layers that set_layer_visibility does not have: German river levels, weather warnings ' +
    'and radiation; world satellite maps of sea temperature, land temperature, rain, smoke and dust, and snow; ' +
    'volcanoes, natural events and disaster alerts, US weather alerts, power plants, shipping chokepoints and port ' +
    'disruptions, bridges, tide stations, toxic sites, geology, and aerial photos of many regions. Use search to ' +
    'find one, show to switch it on (zoom=true also flies to it), hide to switch one off, hide_all to switch all ' +
    'of them off.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', enum: ['search', 'show', 'hide', 'hide_all'] },
      query: {
        type: 'string',
        maxLength: 120,
        description:
          'What to look for, in English: "river levels Germany", "volcanoes", or an id.',
      },
      zoom: { type: 'boolean', description: 'show only: fly to the layer.' },
    },
    required: ['action'],
  },
});

const MATCH_LIMIT = 8;
const STOP_WORDS = new Set(
  'a an and the of in on for to me my show layer layers data map live all from with'.split(
    ' ',
  ),
);
const COUNTRY_WORDS = {
  germany: 'DE',
  german: 'DE',
  deutschland: 'DE',
  us: 'US',
  usa: 'US',
  america: 'US',
  france: 'FR',
  french: 'FR',
  japan: 'JP',
  norway: 'NO',
  switzerland: 'CH',
  poland: 'PL',
  spain: 'ES',
  portugal: 'PT',
};

const words = (text) =>
  String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word));

/** "volcanoes" and "volcano", "gauges" and "gauge" are the same word here. */
const same = (a, b) =>
  a === b || a === `${b}s` || b === `${a}s` || a === `${b}es` || b === `${a}es`;

/** How well one library entry answers the query's words; 0 when a word matches nowhere. */
function score(entry, queryWords) {
  const fields = [
    [words(entry.title), 4],
    [words(entry.id), 3],
    [words(`${entry.family} ${entry.provider}`), 2],
    [words(entry.description), 1],
  ];
  const countries = entry.coverage?.countries || [];
  let total = 0;
  for (const word of queryWords) {
    let best = 0;
    for (const [list, weight] of fields)
      if (list.some((other) => same(other, word)))
        best = Math.max(best, weight);
    if (countries.includes(COUNTRY_WORDS[word])) best = Math.max(best, 3);
    if (!best) return 0;
    total += best;
  }
  return total;
}

/** Rows that can be shown, best first. An exact id wins outright. */
function matches(rows, query) {
  const text = String(query || '')
    .trim()
    .toLowerCase();
  const exact = rows.find((row) => row.entry.id === text);
  if (exact) return [exact];
  const queryWords = words(text);
  if (!queryWords.length) return [];
  return rows
    .map((row) => ({ row, points: score(row.entry, queryWords) }))
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points)
    .map(({ row }) => row);
}

const brief = ({ entry, on }) => ({
  id: entry.id,
  title: entry.title,
  about: entry.description,
  on: on === true,
});

/**
 * @param {{ action?: string, query?: string, zoom?: boolean }} args
 * @param {object|null} library The data library controller.
 */
export async function runDataLibrary(args = {}, library) {
  if (!library) return { ok: false, error: 'library_off' };
  if (args.action === 'hide_all') {
    const removed = await library.reset();
    return { ok: true, removed };
  }
  const rows = library
    .list()
    .filter((row) => row.available && row.entry.kind !== 'pack');
  const found = matches(rows, args.query);
  if (args.action === 'search')
    return {
      ok: true,
      total: found.length,
      matches: found.slice(0, MATCH_LIMIT).map(brief),
    };
  if (!found.length) return { ok: false, error: 'no_match' };
  if (args.action === 'hide') {
    const row = found.find((candidate) => candidate.added || candidate.on);
    if (!row) return { ok: false, error: 'not_on' };
    const ok = await library.remove(row.entry.id);
    return { ok, hidden: brief({ ...row, on: false }) };
  }
  if (args.action === 'show') {
    const row = found[0];
    const ok = await library.add(row.entry.id);
    if (!ok) return { ok: false, error: 'not_switched_on' };
    const flown =
      args.zoom === true ? await library.zoom(row.entry.id) : undefined;
    return {
      ok: true,
      shown: brief({ ...row, on: true }),
      ...(flown === undefined ? {} : { flown }),
      others: found.slice(1, 4).map(brief),
    };
  }
  return { ok: false, error: 'unknown_action' };
}
