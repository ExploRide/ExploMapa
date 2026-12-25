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
});

test('Geoportal blank JPEG is missing data, transparent True Ortho is valid', () => {
  const pixels = new Uint8ClampedArray(16 * 16 * 4).fill(255);
  const document = { createElement: () => ({
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: pixels }) })
  }) };
  const blank = vm.runInNewContext(extract('function isWhiteOrtho', 'function monitorOrtho') + 'isWhiteOrtho', { document });
  assert.equal(blank({}), true);
  pixels[0] = 90;
  assert.equal(blank({}), false);
  pixels.fill(0);
  assert.equal(blank({}), false);
});

test('ortho status waits for both layers and reports current gaps and substitutions', () => {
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
  tile.el.dataset = { orthoFallback: 'true' };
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
