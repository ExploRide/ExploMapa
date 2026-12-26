import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = html.slice(html.indexOf('const OLC_ALPHABET'), html.indexOf('function formatRouteDuration'));
const search = (places = []) => vm.runInNewContext(source + 'geocodeQuery', {
  fetch: async url => {
    assert.equal(new URL(url).searchParams.get('q'), 'Adelina');
    return { ok: true, json: async () => places };
  }
});
const chodel = { lat: '51.1372298', lon: '22.1500176' };
const werbkowice = { lat: '50.6642667', lon: '23.7764371' };

test('45M9+PC8 Adelina resolves to Osiny 14 regardless of locality order', async () => {
  for (const places of [[werbkowice, chodel], [chodel, werbkowice, {lat: -22.0783, lon: -59.0377}]]) {
    const point = await search(places)('45M9+PC8 Adelina');
    assert.ok(Math.abs(point.lat - 51.1342875) < 1e-9);
    assert.ok(Math.abs(point.lng - 22.168578125) < 1e-9);
  }
});

test('full codes decode offline and retain the last grid digit', async () => {
  const full = await search()('9g3445m9+pc8');
  const short = await search([chodel])('45m9+pc8 Adelina');
  assert.equal(full.lat, short.lat);
  assert.equal(full.lng, short.lng);
  assert.notEqual(full.lng, (await search()('9G3445M9+PC9')).lng);
});

test('no arbitrary result for missing, distant or ambiguous references', async () => {
  assert.equal(await search()('45M9+PC8'), null);
  assert.equal(await search([werbkowice])('45M9+PC8 Adelina'), null);
  assert.equal(await search([chodel, {lat: 51.137, lon: 23.15}])('45M9+PC8 Adelina'), null);
});
