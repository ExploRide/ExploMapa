import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));

test('Geoportal monthly intervals include intermediate dates and both endpoints', () => {
  const parse = vm.runInNewContext(
    extract('function normalizeArchiveDate', 'function getArchiveYear') +
    extract('function parseWmsTimeValues', 'function parseWmsLayerMetadata') + 'parseWmsTimeValues'
  );
  const interval = '2023-12-01T00:00:00.000Z/2024-03-01T00:00:00.000Z/P1M';
  assert.deepEqual([...parse(interval + ',2024-02-01')], ['2023-12-01','2024-01-01','2024-02-01','2024-03-01']);
  assert.deepEqual([...parse('2017,2019-06-01')], ['2017', '2019-06-01']);
});

test('each basemap and fallback has a matching provider and menu entry', () => {
  const defs = vm.runInNewContext(extract('const baseLayerDefs =', 'const shadePane =') + 'baseLayerDefs');
  const menu = Array.from(html.matchAll(/name="basemap" value="([^"]+)"/g), match => match[1]);
  assert.deepEqual(menu.sort(), Object.keys(defs).sort());
  for (const { fallback } of Object.values(defs)) {
    if (fallback) assert.ok(menu.includes(fallback));
  }
  assert.ok(!menu.includes('orto-wmts-hi'));
  assert.ok(!menu.includes('orto-wms-std'));
  const baseRadios = menu.map(value => ({ value }));
  for (const [preference, expected] of [['orto-wms-std', 'orto-wmts-std'], ['orto-wms-std-time', 'orto-wms-std-time'], ['orto-wms-hi', 'orto-wms-hi']]) {
    assert.equal(vm.runInNewContext(extract('const savedBase =', 'baseRadios.forEach') + 'baseKey', { preference, baseRadios }), expected);
  }
});

test('Geoportal blank JPEG is missing data, transparent True Ortho is valid', () => {
  const pixels = new Uint8ClampedArray(16 * 16 * 4).fill(255);
  const document = { createElement: () => ({
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: pixels }) })
  }) };
  const blank = vm.runInNewContext(extract('function isWhiteOrtho', '// Shared across the base') + 'isWhiteOrtho', { document });
  assert.equal(blank({}), true);
  pixels[0] = 90;
  assert.equal(blank({}), false);
  pixels.fill(0);
  assert.equal(blank({}), false);
});

test('ortho status waits for both layers and reports current gaps without mixing sources', () => {
  let state;
  const report = vm.runInNewContext(extract('function baseParts', 'function activateBaseLayer') + 'reportBaseStatus', {
    setBasemapLoadStatus(value) { state = value; }
  });
  const tile = { current: true, el: { dataset: { orthoFailed: 'true' } } };
  const layer = { isLoading: () => false, _tiles: { a: tile }, overview: { isLoading: () => true } };
  report(layer, 'Test');
  assert.equal(state, 'loading');
  layer.overview.isLoading = () => false;
  report(layer, 'Test');
  assert.equal(state, 'error');
  layer._url = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/HighResolution';
  tile.el.dataset = { orthoGap: 'true' };
  report(layer, 'Test');
  assert.equal(state, 'warning');
  tile.current = false;
  report(layer, 'Test');
  assert.equal(state, '');
});

test('desktop zoom steps return to tens, allow precise steps and respect limits', () => {
  const next = vm.runInNewContext(extract('function nextZoomPercent', 'function setupZoomPercentageControl') + 'nextZoomPercent');
  assert.equal(next(56, 1, false), 70);
  assert.equal(next(56, -1, false), 50);
  assert.equal(next(70, 1, false), 80);
  assert.equal(next(70, -1, false), 60);
  for (let percent = 0; percent <= 100; percent++) {
    for (const direction of [-1, 1]) {
      assert.equal(next(percent, direction, true), Math.min(100, Math.max(0, percent + direction)));
      const coarse = next(percent, direction, false);
      assert.ok(coarse >= 0 && coarse <= 100 && coarse % 10 === 0);
    }
  }
});

test('imagery queue limits concurrency and drains after work completes', async () => {
  const { queue, drain } = vm.runInNewContext(
    extract('const imageryQueue =', 'const imageryCache =') + '({queue: imageryQueue, drain: drainImageryQueue})'
  );
  let active = 0, peak = 0, finished = 0;
  for (let i = 0; i < 17; i++) queue.add(async () => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    finished++;
  });
  drain();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(peak, 6);
  assert.equal(finished, 17);
});

test('imagery timeout and layer cancellation also abort a stalled response body', async () => {
  let timeout;
  const fetchImagery = vm.runInNewContext(extract('async function fetchImagery', 'async function imageryBitmap') + 'fetchImagery', {
    AbortController, setTimeout(fn, ms) { assert.equal(ms, 8000); timeout = fn; }, clearTimeout() {},
    fetch: async (_, {signal}) => ({ ok: true, signal })
  });
  for (const timedOut of [false, true]) {
    const controller = new AbortController();
    const result = fetchImagery('tile', controller.signal, response => new Promise((_, reject) => {
      response.signal.addEventListener('abort', () => reject(new Error('aborted')));
      if (timedOut) timeout();
      else controller.abort();
    }));
    await assert.rejects(result, /aborted/);
  }
});

test('Copernicus sets the date once and marks the preceding month', () => {
  const writes = [];
  const layer = { wmsParams: {}, setParams(p) { writes.push(p.TIME); this.wmsParams = p; } };
  const apply = vm.runInNewContext(extract('function applyCopernicusTime', 'function ensureCopernicusTimeControl') + 'applyCopernicusTime', {
    copernicusLayer: layer, copernicusTimeLabel: null, currentBase: 'sat',
    getCopernicusMonthRange: n => ({startDate: n+'a', endDate: n+'b', monthLabel: String(n)})
  });
  apply(0);
  apply(0);
  assert.deepEqual(writes, ['0a/0b']);
  assert.equal(layer.previousMonth.time, '1a/1b');
});

test('archive uses the saved available date before adding tiles without a redraw', async () => {
  let params;
  const prepare = vm.runInNewContext(extract('async function prepareGeoportalTime', 'function initGeoportalTime') + 'prepareGeoportalTime', {
    timeLayerYears: { url: ['2026-11-01','2026-10-01'] }, localStorage: {getItem: () => '2026-10-01'}
  });
  await prepare('archive', { _url: 'url', setParams(p, skip) { params = [p.time, skip]; } });
  assert.deepEqual(params, ['2026-10-01', true]);
});

test('HighRes coverage requires explicit NoData for every band', () => {
  const parse = vm.runInNewContext(extract('function parseOrthoCoverage', 'function orthoCoverageQuery') + 'parseOrthoCoverage');
  const probe = properties => parse('high', JSON.stringify({ type: 'FeatureCollection', features: [{ properties }] }));
  assert.equal(probe({ Red: 'NoData', Green: 'NoData', Blue: 'NoData' }), 'absent');
  assert.equal(probe({ Red: 0, Green: '100', Blue: '255' }), 'present');
  assert.equal(probe({ Red: 'NoData' }), 'unknown');
  assert.equal(parse('high', '{"type":"FeatureCollection","features":[]}'), 'unknown');
});

test('coverage check uses the archive date and the True Ortho index', () => {
  const query = vm.runInNewContext(extract('function orthoCoverageQuery', 'let coverageRequest') + 'orthoCoverageQuery', {
    URL, URLSearchParams, L: { CRS: { EPSG3857: { project: p => p } } }
  });
  const point = {x: 400, y: 800};
  const archive = query({ _url: 'https://example.org/HighResolutionTime', wmsParams: { layers: 'Image', time: '2026-03-01' } }, point);
  assert.equal(archive.url.searchParams.get('TIME'), '2026-03-01');
  assert.equal(archive.url.searchParams.get('QUERY_LAYERS'), 'Image');
  assert.equal(archive.url.searchParams.get('BBOX'), '200,600,600,1000');
  const ortho = query({ _url: 'https://example.org/TrueOrtho', wmsParams: { layers: 'PrawdziwaOrtofotomapa' } }, point);
  assert.equal(ortho.url.searchParams.get('QUERY_LAYERS'), 'Skorowidze');
  assert.equal(ortho.url.searchParams.has('TIME'), false);
});

test('Geoportal WMTS keeps border tiles and distinguishes foreign coverage from errors', () => {
  const layer = { _url: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMTS/StandardResolution',
    wmtsParams: {}, isLoading: () => false, _tiles: {} };
  const outside = vm.runInNewContext(extract('function outsideOrthoRange','function monitorOrtho') + 'outsideOrthoRange');
  for (const [x,y,expected] of [[68,40,false],[72,44,false],[73,42,true],[70,39,true]]) {
    assert.equal(outside(layer, {x,y,z:7}), expected);
  }
  let status;
  const report = vm.runInNewContext(extract('function baseParts', 'function activateBaseLayer') + 'reportBaseStatus', {
    setBasemapLoadStatus(state, message) { status = {state, message}; }
  });
  layer._tiles.a = {current:true, el:{dataset:{outsideOrtho:'true'}}};
  report(layer, 'Orto');
  assert.match(status.message, /Polskę/);
  layer._tiles.b = {current:true, el:{dataset:{requestError:'true'}}};
  report(layer, 'Orto');
  assert.equal(status.state, 'error');
});

test('each tile notice expires independently ten seconds after its latest update', () => {
  const elements = {}, timers = new Map();
  let next = 0;
  const setStatus = vm.runInNewContext(extract('const tileStatusTimers', 'function getBasemapName') + 'setTileLoadStatus', {
    document: {getElementById: id => elements[id] ??= {classList:{toggle(){}}}},
    recordMapTileDebug() {},
    setTimeout(fn, delay) { assert.equal(delay, 10000); timers.set(++next, fn); return next; },
    clearTimeout(id) { timers.delete(id); }
  });
  setStatus('base','loading','A');
  setStatus('coverage','warning','B');
  setStatus('base','error','C');
  assert.equal(timers.has(1), false);
  timers.get(2)();
  assert.equal(elements.coverage.hidden, true);
  assert.equal(elements.base.textContent, 'C');
  timers.get(3)();
  assert.equal(elements.base.hidden, true);
});
