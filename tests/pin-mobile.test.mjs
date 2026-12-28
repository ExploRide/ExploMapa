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
    assert.ok(ctx.pinRatingSummary(ocena).includes(ctx.ratingStar(false).repeat(5)));
    assert.equal(ctx.buildPinCreatePayload({ ocena }).ocena, null);
  }
  for (let ocena = 1; ocena <= 5; ocena++) {
    assert.equal(ctx.buildPinCreatePayload({ ocena }).ocena, ocena);
    const stars = ctx.ratingStar(true).repeat(ocena) + ctx.ratingStar(false).repeat(5 - ocena);
    assert.ok(ctx.pinRatingSummary(ocena).includes(stars));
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

test('pin download takes priority over map movement, including GPS follow', () => {
  const elements = {
    loading: {style: {}}, loadingPercent: {style: {}},
    pinViewportLoading: {style: {}}, pinViewportLoadingPercent: {}
  };
  const ctx = {
    document: {getElementById: id => elements[id]},
    window: {innerWidth: 390, gpsFollowActive: false}
  };
  runInNewContext(section('let loadingCount = 0;', 'function showToast') +
    section('let pinViewportLoadingHideTimer', 'function updatePinViewportLoadingProgress'), ctx);
  for (const [width, gps] of [[390, true], [390, false], [1280, true]]) {
    ctx.window.innerWidth = width;
    ctx.window.gpsFollowActive = false;
    ctx.showPinViewportLoading(0);
    assert.equal(elements.pinViewportLoading.style.display, 'flex');
    ctx.window.gpsFollowActive = gps;
    ctx.showLoading(0);
    assert.equal(elements.pinViewportLoading.style.display, 'none');
    assert.equal(elements.loading.style.display, 'flex');
    ctx.showPinViewportLoading(0);
    ctx.setMainLoadingProgress(45);
    assert.equal(elements.loadingPercent.textContent, '45%');
    assert.equal(elements.loading.style.display, 'flex');
    assert.equal(elements.pinViewportLoading.style.display, 'none');
    ctx.hideLoading();
    assert.equal(elements.loading.style.display, 'none');
    ctx.showPinViewportLoading(0);
    assert.equal(elements.pinViewportLoading.style.display, width <= 700 && gps ? 'none' : 'flex');
  }
});

test('show restores disabled pin layers and preserves a partial selection on the next toggle', () => {
  const buttons = {mainPinsVisibilityToggle: {}, tripPinsVisibilityToggle: {}};
  for (const button of Object.values(buttons)) {
    button.addEventListener = (_, handler) => { button.click = handler; };
  }
  const layer = (visible, mainCategory = 'URBEX') => ({
    visible, mainCategory, lista: [{}], layer: {attached: visible, addTo() { this.attached = true; }}
  });
  const warstwy = {
    a: layer(false), b: layer(false), empty: {...layer(true), lista: []},
    other: layer(false, 'TURYSTYCZNE'), search: {...layer(true), temporary: true}
  };
  const ctx = {
    document: {getElementById: id => buttons[id]}, warstwy,
    selectedMainCategories: new Set(['URBEX']), normalizeMainCategory: value => value,
    map: {hasLayer: obj => obj.attached, removeLayer: obj => { obj.attached = false; }},
    hideMainPinsInTripMode: false, pinsFirestoreLoaded: true, tripPlannerMode: 'pins',
    triggerMarkerRender() {}, loadLayerVisibilityStates: () => ({}),
    saveLayerVisibilityStates(states) {
      assert.deepEqual(Object.keys(states), ['a', 'b']);
      for (const name of Object.keys(states)) warstwy[name].visible = states[name];
    },
    generujListeWarstw() {}
  };
  runInNewContext(section('function isOfficialPinsLayer', 'window.applyTripPlannerPinVisibility ='), ctx);
  ctx.updateMainPinsVisibilityToggleLabels();
  assert.equal(buttons.mainPinsVisibilityToggle.textContent, 'Pokaż pinezki');
  buttons.mainPinsVisibilityToggle.click();
  assert.ok(warstwy.a.layer.attached && warstwy.b.layer.attached);
  assert.equal(buttons.tripPinsVisibilityToggle.textContent, 'Ukryj pinezki');
  warstwy.b.visible = warstwy.b.layer.attached = false;
  buttons.tripPinsVisibilityToggle.click();
  assert.equal(warstwy.a.layer.attached, false);
  assert.equal(warstwy.search.layer.attached, true);
  assert.equal(buttons.mainPinsVisibilityToggle.textContent, 'Pokaż pinezki');
  buttons.mainPinsVisibilityToggle.click();
  assert.equal(warstwy.a.layer.attached, true);
  assert.equal(warstwy.b.layer.attached, false);
});

test('mobile visibility resets on reload without overwriting desktop preferences', () => {
  const storage = new Map([['warstwaVisibility', '{"A":true,"B":false}']]);
  function openPage(mobile) {
    const ctx = {
      shouldUseMobileLayout: () => mobile,
      LAYER_VISIBILITY_STORAGE_KEY: 'warstwaVisibility',
      localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)}
    };
    runInNewContext(section('let mobileLayerVisibility', 'function persistAllLayerVisibilityStates'), ctx);
    return ctx;
  }
  const phone = openPage(true);
  assert.deepEqual({...phone.loadLayerVisibilityStates()}, {});
  phone.setLayerVisibilityState('A', false);
  phone.setLayerVisibilityState('B', true);
  assert.deepEqual({...phone.loadLayerVisibilityStates()}, {A: false, B: true});
  assert.deepEqual({...openPage(true).loadLayerVisibilityStates()}, {});
  const desktop = openPage(false);
  assert.deepEqual({...desktop.loadLayerVisibilityStates()}, {A: true, B: false});
  desktop.setLayerVisibilityState('A', false);
  assert.equal(openPage(false).loadLayerVisibilityStates().A, false);
});

test('expanded layers last only until reload on mobile, independently of desktop', () => {
  const storage = new Map();
  function openPage(mobile) {
    const ctx = {
      shouldUseMobileLayout: () => mobile,
      LAYER_COLLAPSE_STORAGE_KEY: 'warstwaCollapsed',
      localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)}
    };
    runInNewContext(section('let mobileLayerCollapse', 'function persistAllLayerCollapseStates'), ctx);
    return ctx;
  }
  openPage(false).setLayerCollapseState('Opuszczone Polska', false);
  const phone = openPage(true);
  assert.deepEqual({...phone.loadLayerCollapseStates()}, {});
  phone.setLayerCollapseState('Zamki', false);
  assert.equal(phone.loadLayerCollapseStates().Zamki, false);
  assert.deepEqual({...openPage(true).loadLayerCollapseStates()}, {});
  assert.deepEqual({...openPage(false).loadLayerCollapseStates()}, {'Opuszczone Polska': false});
});

test('pin confirmation works before page initialization and only deletes the current pin', () => {
  const deleted = [];
  const question = {};
  const modal = {
    querySelector: () => question,
    showModal() { this.open = true; },
    close() { this.open = false; }
  };
  const ctx = {
    document: {getElementById: () => modal},
    findPinById: id => ({id, nazwa: id}),
    deletePinLocal: id => deleted.push(id)
  };
  runInNewContext(section('function openDeleteModal', 'function finalizePinsBulkMutation'), ctx);
  const click = id => modal.onclick({target: {closest: selector => selector === '#' + id}});
  ctx.openDeleteModal('first');
  click('deleteConfirmNo');
  assert.equal(modal.open, false);
  assert.deepEqual(deleted, []);
  let closed = false;
  ctx.openDeleteModal('second', null, () => { closed = true; });
  click('deleteConfirmYes');
  assert.equal(modal.open, false);
  assert.equal(closed, true);
  assert.deepEqual(deleted, ['second']);
});

test('single deletion preserves other sidebar rows without rebuilding the list', () => {
  const other = {};
  let removed = false;
  const el = { remove() { removed = true; } };
  const info = { items: [el, other], label: {}, totalCount: 2 };
  const noop = () => {};
  const ctx = {
    layerDomRefs: { A: info }, warstwy: { A: { lista: [{}] } },
    wszystkiePinezki: [{}], selectedPinIds: new Set(['1', '2']),
    getLayerDisplayName: String, currentSearchTerm: '', getPinCountry: noop,
    getPinMainCategory: noop, updateBulkPanel: noop, updatePinTotalCounter: noop,
    updateMainPinsVisibilityToggleLabels: noop, scheduleMarkerVisibilityUpdate: noop
  };
  runInNewContext(section('function refreshAfterPinDeletion', 'function deletePinLocal'), ctx);
  ctx.refreshAfterPinDeletion({id: 1, el}, 'A');
  assert.equal(removed, true);
  assert.deepEqual(info.items, [other]);
  assert.equal(info.label.textContent, 'A (1)');
  assert.deepEqual([...ctx.selectedPinIds], ['2']);
});

async function gpsFixture(permission = 'granted') {
  const views = [], watches = [], previews = [];
  const message = {style: {}};
  const ctx = {
    window: {}, console: {error() {}, log() {}}, requestAnimationFrame() {},
    document: {getElementById: id => id === 'gpsLoadingMessage' ? message : {style: {}}},
    navigator: {
      permissions: {query: async () => ({state: permission})},
      geolocation: {
        watchPosition(ok, fail, options) { return watches.push({ok, fail, options}); },
        clearWatch() {},
        getCurrentPosition(ok) { previews.push(ok); }
      }
    },
    L: {circle: layer, marker: layer, divIcon() {}},
    map: {setView: (point, zoom) => views.push([...point, zoom])},
    suppressGpsFollowViewportLoading() {}, showToast() {}
  };
  function layer() { return {addTo() {return this;}, remove() {}}; }
  runInNewContext(section('const GPS_ARROW_BASE_TRANSFORM', 'async function ensureMovingLayer') +
    '\nthis.position = () => currentLocation;', ctx);
  ctx.initGeolocation();
  await new Promise(resolve => setImmediate(resolve));
  return {ctx, views, watches, previews, message};
}

const fix = (latitude, accuracy = 30, age = 0) => ({
  coords: {latitude, longitude: 21, accuracy}, timestamp: Date.now() - age
});

test('quick GPS preview never supplies coordinates to save or overrides live GPS', async () => {
  const {ctx, views, watches, previews, message} = await gpsFixture();
  assert.equal(watches[0].options.enableHighAccuracy, true);
  previews[0](fix(51, 250));
  assert.deepEqual(views, [[51,21,14]]);
  assert.equal(ctx.position(), null);
  watches[0].ok(fix(52));
  assert.deepEqual([...ctx.position()], [52,21]);
  assert.equal(message.style.display, 'none');
  assert.deepEqual(views.at(-1), [52,21,16]);
  const second = await gpsFixture();
  second.watches[0].ok(fix(52));
  second.previews[0](fix(51));
  assert.deepEqual(second.views, [[52,21,16]]);
});

test('GPS ignores stale, inaccurate and superseded previews and respects manual pan', async () => {
  assert.equal((await gpsFixture('prompt')).previews.length, 0);
  for (const pos of [fix(51, 800), fix(51, 30, 20000)]) {
    const {previews, views} = await gpsFixture();
    previews[0](pos);
    assert.equal(views.length, 0);
  }
  const {ctx, watches, previews, views} = await gpsFixture();
  watches[0].fail({code: 3});
  previews[0](fix(51));
  ctx.initGeolocation(true);
  await new Promise(resolve => setImmediate(resolve));
  watches[0].ok(fix(51));
  ctx.stopGpsFollow();
  previews[1](fix(51));
  watches[1].ok(fix(52));
  assert.deepEqual(views, []);
  assert.deepEqual([...ctx.position()], [52,21]);
});
