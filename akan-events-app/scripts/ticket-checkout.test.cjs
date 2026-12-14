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

const { hasExpiredUnpaidHold, canRestartTicketBooking } = loaded.exports;

test('an expired unpaid hold allows Book now; active, paid and unknown bookings remain viewable', () => {
  assert.equal(hasExpiredUnpaidHold(receipt('expired')), true);
  assert.equal(hasExpiredUnpaidHold(null), false);
  for (const status of ['creating', 'pending', 'confirmed', 'attention', 'refunded', 'unknown']) {
    assert.equal(hasExpiredUnpaidHold(receipt(status, { expiresAt: 0 })), false, status);
  }
  assert.equal(hasExpiredUnpaidHold(receipt('expired', { paidAt: 1000 })), false);
  assert.equal(hasExpiredUnpaidHold(receipt('expired', { paidAt: 0 })), false);
  assert.equal(hasExpiredUnpaidHold(receipt('expired', { paymentId: 'pay_synthetic' })), false);
  assert.equal(hasExpiredUnpaidHold(receipt('expired', { paidAt: undefined })), false);
});

test('rechecking an expired hold permits a fresh selection only if it remains unpaid and expired', () => {
  const expired = receipt('expired');
  assert.equal(canRestartTicketBooking(expired, receipt('expired')), true);
  for (const status of ['confirmed', 'attention', 'refunded', 'pending', 'creating']) {
    assert.equal(canRestartTicketBooking(expired, receipt(status)), false, `late ${status} must be shown first`);
  }
  assert.equal(canRestartTicketBooking(expired, receipt('expired', { paymentId: 'pay_late' })), false);
  assert.equal(canRestartTicketBooking(expired, receipt('expired', { id: 'NYE-DIFFERENT' })), false);
  assert.equal(canRestartTicketBooking(null, expired), false);
});

test('confirmed and refunded guests can still explicitly choose Start another booking', () => {
  for (const status of ['confirmed', 'refunded']) {
    assert.equal(canRestartTicketBooking(receipt(status), receipt(status)), true);
  }
  assert.equal(canRestartTicketBooking(receipt('attention'), receipt('attention')), false);
});

test('a stale pending response cannot restore View your booking after hold expiry, but a late payment remains visible', () => {
  const expired = receipt('expired');
  for (const status of ['creating', 'pending']) {
    const result = reconcileTicketReceipt(expired, receipt(status));
    assert.equal(result, expired);
    assert.equal(hasExpiredUnpaidHold(result), true);
  }
  for (const status of ['confirmed', 'attention', 'refunded']) {
    const incoming = receipt(status);
    const result = reconcileTicketReceipt(expired, incoming);
    assert.equal(result, incoming);
    assert.equal(hasExpiredUnpaidHold(result), false);
  }
});
