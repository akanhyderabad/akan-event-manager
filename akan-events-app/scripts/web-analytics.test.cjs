const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function fixture(host = 'events.akanhyd.com', fail = false) {
  const calls = []; const browser = { location: { hostname: host } }; const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../lib/web-analytics.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const fetch = async (url, options) => { calls.push({ url, ...options }); if (fail) throw new Error('Blocked'); return { ok: true }; };
  vm.compileFunction(code, ['module', 'exports', 'window', 'fetch', 'crypto'])(module, module.exports, browser, fetch, require('node:crypto'));
  return { calls, track: module.exports.trackWebVisit };
}
test('first-party tracking works without Meta; duplicate clicks deduplicate and payloads contain only anonymous activity', async () => {
  const f = fixture();
  f.track('home'); f.track('home'); f.track('new-year'); f.track('new-year', 'cart_open'); f.track('new-year', 'cart_open'); f.track('new-year', 'checkout_open');
  assert.equal(f.calls.length, 4);
  const payloads = f.calls.map(c => JSON.parse(c.body));
  assert.equal(new Set(payloads.map(p => p.visitId)).size, 1);
  for (const p of payloads) assert.deepEqual(Object.keys(p).sort(), ['kind', 'page', 'visitId']);
  for (const call of f.calls) { assert.equal(call.credentials, 'omit'); assert.equal(call.keepalive, true); assert.equal(call.url, '/api/dashboard/ticket-sales/track'); }
  const reload = fixture(); reload.track('home'); assert.notEqual(JSON.parse(reload.calls[0].body).visitId, payloads[0].visitId);
});
test('local previews and test-mode ticket flows do not enter live analytics', () => {
  const local = fixture('localhost'); local.track('home'); assert.equal(local.calls.length, 0);
  const f = fixture(); f.track('new-year', 'page_view', 'test'); f.track('new-year', 'cart_open', 'test'); assert.equal(f.calls.length, 0);
});
test('blocked analytics never throws or prevents another attempt', async () => {
  const f = fixture('events.akanhyd.com', true); assert.doesNotThrow(() => f.track('home'));
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotThrow(() => f.track('home')); assert.equal(f.calls.length, 2);
});
function proxyFixture(status = 204) {
  const calls = []; const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../app/api/dashboard/ticket-sales/track/route.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const requireLocal = id => { if (id.includes('_proxy')) return { dashboardBaseUrl: () => 'http://127.0.0.1:3200', dashboardProxyHeaders: (req, headers) => new Headers({ ...headers, origin: 'http://events.akanhyd.com' }) }; return require(id); };
  const fetch = async (url, init) => { calls.push({ url, init }); return new Response(null, { status }); };
  vm.compileFunction(code, ['module', 'exports', 'require', 'fetch'])(module, module.exports, requireLocal, fetch);
  const req = (body, headers = {}) => new Request('https://events.akanhyd.com/api/dashboard/ticket-sales/track', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'https://events.akanhyd.com', ...headers }, body: JSON.stringify(body) });
  return { calls, post: module.exports.POST, req };
}
test('public proxy preserves empty 204 responses and forwards only to the dashboard', async () => {
  const f = proxyFixture(); const response = await f.post(f.req({ visitId: 'synthetic', page: 'home', kind: 'page_view' }));
  assert.equal(response.status, 204); assert.equal(await response.text(), ''); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(f.calls[0].url, 'http://127.0.0.1:3200/api/ticket-sales/track');
  assert.equal(f.calls[0].init.headers.get('origin'), 'https://events.akanhyd.com');
});
test('public proxy rejects cross-site and oversized bodies before forwarding', async () => {
  const f = proxyFixture();
  assert.equal((await f.post(f.req({}, { origin: 'https://external.example' }))).status, 403);
  assert.equal((await f.post(f.req({}, { 'sec-fetch-site': 'cross-site' }))).status, 403);
  assert.equal((await f.post(f.req({ text: 'x'.repeat(1025) }))).status, 413);
  assert.equal(f.calls.length, 0);
});

test('identical Origin headers appended by the live proxy normalize; conflicting origins stay blocked', async () => {
  const f = proxyFixture();
  assert.equal((await f.post(f.req({}, { origin: 'https://events.akanhyd.com, https://events.akanhyd.com' }))).status, 204);
  assert.equal(f.calls[0].init.headers.get('origin'), 'https://events.akanhyd.com');
  assert.equal((await f.post(f.req({}, { origin: 'https://events.akanhyd.com, https://external.example' }))).status, 403);
  assert.equal((await f.post(f.req({}, { origin: '' }))).status, 403);
  assert.equal(f.calls.length, 1);
});
