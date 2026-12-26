import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function section(start, end) {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return html.slice(a, b);
}

test('existing pins show five empty stars and valid stars survive the create payload', () => {
  const ctx = {
    resolveLayerInfo: () => ({}), getPinMainCategory: () => 'URBEX',
    normalizePinEmojiValue: () => '', getPinEmojiHue: () => 0
  };
  runInNewContext(section('function normalizePinRating', 'function setupPinRating') +
    section('function buildPinCreatePayload', 'async function queueAndSyncPinCreate'), ctx);
  for (const ocena of [undefined, null, 0, -1, 1.5, 6, '4']) {
    assert.equal(ctx.pinRatingSummary(ocena).replace(/<[^>]+>/g, ''), '☆☆☆☆☆');
    assert.equal(ctx.buildPinCreatePayload({ ocena }).ocena, null);
  }
  for (let ocena = 1; ocena <= 5; ocena++) {
    assert.equal(ctx.buildPinCreatePayload({ ocena }).ocena, ocena);
    assert.ok(ctx.pinRatingSummary(ocena).replace(/<[^>]+>/g, '') === '★'.repeat(ocena) + '☆'.repeat(5 - ocena));
  }
});

test('one cold read populates categories, a partial mobile save only appends names', async () => {
  const writes = [];
  let reads = 0;
  const ctx = {
    MAIN_CATEGORY_URBEX: 'URBEX', MAIN_CATEGORY_TURYSTYCZNE: 'TURYSTYCZNE',
    MAIN_CATEGORY_OPTIONS: ['URBEX', 'TURYSTYCZNE'], pinsFirestoreLoaded: false,
    firebase: { auth: () => ({currentUser: {uid: 'user'}}),
      firestore: {FieldValue: {arrayUnion: (...names) => ({names})}} },
    localStorage: {setItem() {}}, getCategoriesForMain: () => [], getPinSources: () => [],
    mapOptionsSession: {document: {set: async (data, options) => {
      assert.equal(options.merge, true);
      writes.push(data.pinCategories);
    }}},
    fetchPinSnapshots: async () => {
      reads++;
      return [{metadata: {fromCache: false}, forEach(callback) {
        callback({get: key => key === 'kategoria' ? 'Fabryki' : 'URBEX'});
      }}];
    }
  };
  runInNewContext(section('function normalizeMainCategory', 'function getPinMainCategory') +
    section('function categoryCatalogKey', 'function pinMatchesCategoryFilters'), ctx);
  const pending = ctx.loadCategorySuggestions();
  assert.equal(ctx.loadCategorySuggestions(), pending);
  await pending;
  assert.equal(ctx.loadCategorySuggestions(), undefined);
  assert.equal(reads, 1);
  assert.equal(writes.length, 1);
  ctx.mapOptionsSession.pinCategories = writes[0];
  ctx.saveCategoryCatalog({URBEX: new Set(['Młyny']), TURYSTYCZNE: new Set()}, true);
  assert.deepEqual([...ctx.getCategorySuggestions('URBEX')], ['Fabryki', 'Młyny']);
  assert.deepEqual(writes[1].URBEX.names, ['Młyny']);
  assert.ok(!('TURYSTYCZNE' in writes[1]));
  ctx.cacheCategoryCatalog({URBEX: [], TURYSTYCZNE: ['Góry']});
  assert.equal(ctx.loadCategorySuggestions(), undefined);
  assert.equal(reads, 1);
  assert.deepEqual([...ctx.getCategorySuggestions('TURYSTYCZNE')], ['Góry']);
});
