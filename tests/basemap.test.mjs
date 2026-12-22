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
