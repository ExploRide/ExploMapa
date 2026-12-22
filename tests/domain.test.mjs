// Run from the repository root with node tests/domain.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
const read = path => readFileSync(path, 'utf8');
const origin = 'https://' + read('CNAME').trim();
assert.equal(origin, 'https://mapa.exploride.pl');
assert(read('geocoding/wrangler.toml').includes('APP_ORIGIN = "' + origin + '"'));
const page = read('index.html');
const manifest = JSON.parse(read('manifest.json'));
for (const scope of ['https://mapa.exploride.pl/', 'https://exploride.github.io/ExploMapa/']) {
  const handlers = {};
  const deleted = [];
  const self = {
    registration: {scope}, location: new URL('service-worker.js?v=test', scope),
    addEventListener(type, cb) { handlers[type] = cb; }
  };
  const ctx = vm.createContext({self, URL, clients: {claim() {}}, caches: {
    keys: async () => ['other-site','exploride-test','exploride-previous'],
    delete: key => deleted.push(key)
  }});
  vm.runInContext(read('service-worker.js'), ctx);
  let activation;
  handlers.activate({waitUntil: promise => { activation = promise; }});
  await activation;
  assert.deepEqual(deleted, ['exploride-previous']);
  for (const url of [scope+'?pin=2',scope+'index.html#map']) assert(ctx.isIndexRequest(new URL(url)));
  assert(!ctx.isIndexRequest(new URL('other/', scope)));
  assert(!ctx.isIndexRequest(new URL('https://other.invalid/')));
  for (const prop of ['start_url','scope']) assert.equal(new URL(manifest[prop],scope).href,scope);
  const assets = vm.runInContext('APP_SHELL',ctx);
  for (const src of [...assets, ...manifest.icons.map(i=>i.src),'./service-worker.js']) {
    if (src.startsWith('https:')) { assert(page.includes(src),src); continue; }
    const url = new URL(src,scope);
    assert(url.href.startsWith(scope));
    assert(existsSync(url.href.slice(scope.length).split('?')[0] || 'index.html'),src);
  }
  for (const [,src] of page.matchAll(/<(?:script|link) [^>]*(?:src|href)="([^"]+)"/g)) {
    assert(assets.some(asset=>new URL(asset,scope).href===new URL(src,scope).href),src);
  }
}
const redirect = read('ExploMapa/index.html').match(/<script>([\s\S]*?)<\/script>/)[1];
for (const search of ['', '?pin=12%2F3&next=//other.invalid']) {
  const hash = '#map=10/50/20';
  vm.runInNewContext(redirect,{location:{search,hash,replace(url) {
    assert.equal(url,'https://mapa.exploride.pl/'+search+hash);
  }}});
}
console.log('OK');
