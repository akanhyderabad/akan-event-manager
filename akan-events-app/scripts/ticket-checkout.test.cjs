// Synthetic bookings and injected gateway/status functions; no payments or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../lib/ticket-checkout.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
vm.compileFunction(compiled, ['module', 'exports', 'require'], { filename })(loaded, loaded.exports, require);
const { normalizePhone, prepareTicketPayment, reconcileTicketReceipt } = loaded.exports;

const checkout = { token: 'synthetic-booking-token', expiresAt: 2000 };
function receipt(status, overrides = {}) {
  return {
    id: 'NYE-SYNTHETIC', status, name: 'Test Guest', phone: '+919876543210', email: 'guest@example.test',
    totalPaise: 10000, subtotalPaise: 10000, taxPaise: 0, pax: 1, checkedInPax: 0,
    expiresAt: checkout.expiresAt, mode: 'test', paidAt: status === 'confirmed' ? 1000 : null,
    paymentId: status === 'confirmed' ? 'pay_synthetic' : null,
    event: { title: 'Test Event', artist: 'Test Artist', startsAt: '2026-12-31T21:00:00+05:30', venue: 'Test Venue',
      inclusions: 'Test inclusions', terms: 'Test terms', cancellationPolicy: 'Test policy', supportPhone: '+919876543210' },
    lines: [{ productId: 'test-ticket', name: 'Test Ticket', tier: 'Test', quantity: 1, pax: 1, pricePaise: 10000 }],
    ...overrides,
  };
}

test('normalizes ten-digit Indian numbers and preserves explicit country codes', () => {
  assert.equal(normalizePhone('98765 43210'), '+919876543210');
  assert.equal(normalizePhone('(98765) 43210'), '+919876543210');
  assert.equal(normalizePhone('+91 98765-43210'), '+919876543210');
  assert.equal(normalizePhone('+44 (20) 7946 0958'), '+442079460958');
  assert.equal(normalizePhone('123'), '123');
});

test('reads status after gateway loading so a newly confirmed payment is not reopened', async () => {
  let finishLoading;
  let current = receipt('pending');
  let reads = 0;
  const prepared = prepareTicketPayment(checkout, {
    loadGateway: () => new Promise(resolve => { finishLoading = resolve; }),
    readStatus: async token => { assert.equal(token, checkout.token); reads++; return current; },
    now: () => 1000,
  });
  assert.equal(reads, 0);
  current = receipt('confirmed');
  finishLoading();
  assert.equal(await prepared, current);
  assert.equal(reads, 1);
});

test('non-pending statuses remain viewable even after the checkout hold expired', async () => {
  for (const status of ['confirmed', 'attention', 'refunded', 'expired', 'creating']) {
    const current = receipt(status);
    assert.equal(await prepareTicketPayment({ ...checkout, expiresAt: 0 }, {
      loadGateway: async () => {}, readStatus: async () => current,
      now: () => { throw new Error('Non-pending bookings should not be checked against the expiry clock.'); },
    }), current);
  }
});

test('a pending checkout rejects at or after its expiry boundary', async () => {
  for (const now of [checkout.expiresAt, checkout.expiresAt + 1]) {
    await assert.rejects(prepareTicketPayment(checkout, {
      loadGateway: async () => {}, readStatus: async () => receipt('pending'), now: () => now,
    }), { message: 'Your booking hold expired. Please check its status before starting again.' });
  }
});

test('a pending checkout may continue before its expiry', async () => {
  const current = receipt('pending');
  assert.equal(await prepareTicketPayment(checkout, {
    loadGateway: async () => {}, readStatus: async () => current, now: () => checkout.expiresAt - 1,
  }), current);
});

test('a status failure rejects preparation instead of permitting another payment', async () => {
  const failure = new Error('Synthetic status connection failure');
  await assert.rejects(prepareTicketPayment(checkout, {
    loadGateway: async () => {}, readStatus: async () => { throw failure; }, now: () => 1000,
  }), error => error === failure);
});

test('a gateway failure rejects without reading status', async () => {
  const failure = new Error('Synthetic gateway connection failure');
  let reads = 0;
  await assert.rejects(prepareTicketPayment(checkout, {
    loadGateway: async () => { throw failure; },
    readStatus: async () => { reads++; return receipt('pending'); }, now: () => 1000,
  }), error => error === failure);
  assert.equal(reads, 0);
});

test('late pending, expired and creating responses cannot replace a terminal receipt', () => {
  for (const terminal of ['confirmed', 'attention', 'refunded']) {
    const current = receipt(terminal);
    for (const old of ['pending', 'expired', 'creating']) {
      assert.equal(reconcileTicketReceipt(current, receipt(old)), current);
    }
  }
});

test('a late confirmation cannot replace a refunded receipt', () => {
  const refunded = receipt('refunded');
  assert.equal(reconcileTicketReceipt(refunded, receipt('confirmed')), refunded);
  const update = receipt('refunded', { checkedInPax: 1 });
  assert.equal(reconcileTicketReceipt(refunded, update), update);
});

test('receipt reconciliation accepts a new booking and valid forward progress', () => {
  const incoming = receipt('pending', { id: 'NYE-ANOTHER' });
  assert.equal(reconcileTicketReceipt(receipt('confirmed'), incoming), incoming);
  assert.equal(reconcileTicketReceipt(null, incoming), incoming);
  const confirmed = receipt('confirmed');
  assert.equal(reconcileTicketReceipt(receipt('pending'), confirmed), confirmed);
  const refunded = receipt('refunded');
  assert.equal(reconcileTicketReceipt(confirmed, refunded), refunded);
});
