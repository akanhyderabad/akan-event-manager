// Only simulated browser tags/storage: never sends a Meta event or a payment.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, browser) {
  const filename = path.resolve(__dirname, '../lib', file);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  vm.compileFunction(code, ['module', 'exports', 'window'], { filename })(module, module.exports, browser);
  return module.exports;
}
function fixture(storage = new Map()) {
  const calls = [];
  const browser = { location: { hostname: 'events.akanhyd.com' }, fbq: (...args) => calls.push(args), localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } };
  return { calls, browser, tracker: load('ticket-marketing.ts', browser), storage };
}
const now = 1800000000000;
const receipt = { id: 'NYE-SYNTHETIC', mode: 'live', status: 'confirmed', paidAt: now - 1000, paymentId: 'pay_synthetic', totalPaise: 399900,
  name: 'Private Guest', phone: '+12025550100', email: 'private@example.test', accessToken: 'secret-access-token',
  event: { title: 'Synthetic NYE' }, lines: [{ productId: 'standing-stag', quantity: 1, pricePaise: 399900 }] };
const catalog = { title: 'Synthetic NYE', mode: 'live', products: [{ id: 'standing-stag', pricePaise: 399900 }] };

test('page, cart and checkout use standard events, product quantities and INR rupees', () => {
  const f = fixture();
  f.tracker.trackTicketView(catalog);
  f.tracker.trackTicketCart(catalog, catalog.products[0]);
  f.tracker.trackTicketCheckout(catalog, [{ productId: 'standing-stag', quantity: 2, pricePaise: 399900 }], 943764);
  assert.deepEqual(f.calls.map(call => call.slice(0, 3)), ['ViewContent','AddToCart','InitiateCheckout'].map(event => ['trackSingle', '1042947530519538', event]));
  assert.equal(f.calls[1][3].value, 3999);
  assert.equal(f.calls[2][3].value, 9437.64); // Full total including additional tax.
  assert.equal(f.calls[2][3].num_items, 2);
  assert.equal(f.calls[2][3].contents[0].quantity, 2);
});
test('confirmed live purchase fires once across polling, verify and a page reload', () => {
  const f = fixture();
  f.tracker.trackTicketPurchase(receipt, now); f.tracker.trackTicketPurchase(receipt, now);
  const restored = fixture(f.storage); restored.tracker.trackTicketPurchase(receipt, now);
  assert.equal(f.calls.length, 1); assert.equal(restored.calls.length, 0);
  assert.equal(f.calls[0][2], 'Purchase'); assert.equal(f.calls[0][3].value, 3999);
  assert.deepEqual(f.calls[0][4], { eventID: 'ticket-sale:NYE-SYNTHETIC' });
  const sent = JSON.stringify(f.calls);
  for (const privateValue of [receipt.name, receipt.phone, receipt.email, receipt.accessToken, receipt.paymentId]) assert.equal(sent.includes(privateValue), false);
});
test('test, unpaid, attention, refunded, old or future receipts never report revenue', () => {
  const f = fixture();
  for (const change of [{ mode: 'test' }, { status: 'pending' }, { status: 'attention' }, { status: 'refunded' }, { paidAt: null }, { paymentId: null }, { totalPaise: 0 }, { paidAt: now - 86400001 }, { paidAt: now + 1000 }]) f.tracker.trackTicketPurchase({ ...receipt, ...change }, now);
  const preview = { ...catalog, mode: 'test' };
  f.tracker.trackTicketView(preview); f.tracker.trackTicketCart(preview, preview.products[0]); f.tracker.trackTicketCheckout(preview, receipt.lines, 399900);
  assert.deepEqual(f.calls, []);
});
test('blocked tags and storage never interrupt checkout or mark an unsent purchase', () => {
  const f = fixture(); const fbq = f.browser.fbq;
  f.browser.fbq = undefined; f.tracker.trackTicketPurchase(receipt, now);
  f.browser.fbq = () => { throw Error('blocked'); }; f.tracker.trackTicketPurchase(receipt, now);
  assert.equal(f.storage.size, 0);
  f.browser.localStorage = { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } };
  f.browser.fbq = fbq;
  f.tracker.trackTicketPurchase(receipt, now); f.tracker.trackTicketPurchase(receipt, now);
  assert.equal(f.calls.length, 1);
});
test('General Standing is first without changing saved product data or table order', () => {
  const { displayTicketProducts } = load('ticket-sales.ts');
  const ids = ['fan-stag','fan-couple','standing-stag','standing-couple','a-table','a-sofa','b-table','c-table'];
  const products = ids.map((id, index) => ({ id, pricePaise: index * 100, available: 7 }));
  const original = JSON.stringify(products);
  assert.deepEqual(displayTicketProducts(products).map(p => p.id), ['standing-stag','standing-couple','fan-stag','fan-couple','a-table','a-sofa','b-table','c-table']);
  assert.equal(JSON.stringify(products), original);
});
test('local previews never send live ticket funnel events', () => {
  const f = fixture(); f.browser.location.hostname = 'localhost';
  f.tracker.trackTicketView(catalog); f.tracker.trackTicketCart(catalog, catalog.products[0]);
  f.tracker.trackTicketCheckout(catalog, receipt.lines, receipt.totalPaise); f.tracker.trackTicketPurchase(receipt, now);
  assert.deepEqual(f.calls, []); assert.equal(f.storage.size, 0);
});
