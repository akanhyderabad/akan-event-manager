// Client quote invalidation: no browser network, real payments or promotions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const filename = path.resolve(__dirname, '../lib/ticket-coupons.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = { exports: {} };
vm.compileFunction(compiled, ['module', 'exports'], { filename })(mod, mod.exports);
const { couponSelectionKey, currentCouponQuote } = mod.exports;
const catalog = { revision: 8, taxMode: 'inclusive', taxPercent: 18, products: [
  { id: 'standing-stag', tierId: 'early', pricePaise: 399900 },
  { id: 'a-table', tierId: 'fixed', pricePaise: 9999000 },
] };
const quantities = { 'standing-stag': 2 };
const quote = { coupon: { code: 'SAVE10', revision: 1 }, discountPaise: 79980, totalPaise: 719820 };
const key = couponSelectionKey(catalog, quantities);
const saved = { selectionKey: key, quote };
test('an applied discount is valid for its reviewed cart and normalized code only', () => {
  assert.equal(currentCouponQuote(saved, key, ' save10 '), quote);
  for (const code of ['', 'OTHER10']) assert.equal(currentCouponQuote(saved, key, code), null);
  assert.equal(currentCouponQuote(null, key, 'SAVE10'), null);
});
test('changing quantities, packages, prices, release, tax or catalog revision invalidates a quote', () => {
  const cases = [
    [catalog, { 'standing-stag': 1 }], [catalog, { ...quantities, 'a-table': 1 }], [catalog, {}],
    [{ ...catalog, revision: 9 }, quantities], [{ ...catalog, taxMode: 'exclusive' }, quantities],
    [{ ...catalog, taxPercent: 12 }, quantities],
    [{ ...catalog, products: [{ ...catalog.products[0], pricePaise: 499900 }] }, quantities],
    [{ ...catalog, products: [{ ...catalog.products[0], tierId: 'phase1' }] }, quantities],
  ];
  for (const [nextCatalog, nextQuantities] of cases) assert.equal(currentCouponQuote(saved, couponSelectionKey(nextCatalog, nextQuantities), 'SAVE10'), null);
});
test('a refreshed availability count does not discard an otherwise identical reviewed price', () => {
  const updated = { ...catalog, products: catalog.products.map(p => ({ ...p, available: 6 })) };
  assert.equal(currentCouponQuote(saved, couponSelectionKey(updated, quantities), 'SAVE10'), quote);
});
