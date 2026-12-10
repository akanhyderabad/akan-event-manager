// In-memory SQLite, synthetic credentials and mocked Razorpay network only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID, createHmac } = require('node:crypto');
const ts = require('typescript');
const Database = require('better-sqlite3');
const root = path.resolve(__dirname, '../src');

function fixture(t) {
  const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); t.after(() => db.close());
  const state = { role: 'host', active: true, permissions: null, audits: [], requests: [], now: Date.parse('2026-12-31T19:00:00+05:30'), networkPayment: null, failCreate: false };
  const config = { RAZORPAY_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_test_synthetic', RAZORPAY_KEY_SECRET: 'synthetic-only', RAZORPAY_WEBHOOK_SECRET: 'synthetic-webhook' };
  const cache = new Map();
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [state.now])); } static now() { return state.now; } }
  const fetch = async (url, options) => {
    state.requests.push({ url, options });
    if (url.includes('api.interakt.ai')) { if (state.interaktReply) return state.interaktReply(); return Response.json({ result: true, id: 'synthetic-message' }); }
    if (url.endsWith('/orders')) { if (state.failCreate) return Response.json({ error: { description: 'Synthetic failure' } }, { status: 503 }); const b = JSON.parse(options.body); return Response.json({ id: `order_${state.requests.length}`, status: 'created', ...b }); }
    return Response.json(state.networkPayment);
  };
  function load(relative) {
    const filename = path.resolve(root, relative); const key = path.relative(root, filename);
    if (key === 'lib/db.ts') return { getDb: () => db, getConfig: (key, fallback = '') => config[key] ?? fallback };
    if (key === 'lib/events.ts') return { getEvent: id => id === 'nye' ? { id, status: 'live', event_date: '2026-12-31' } : null, listEvents: () => [] };
    if (key === 'lib/audit.ts') return { logAudit: e => state.audits.push(e) };
    if (key === 'lib/auth.ts') return { getSession: async () => state.role ? { sub: 'synthetic-staff', name: 'Test Staff', role: state.role } : null };
    if (key === 'lib/users.ts') return { getUser: () => ({ role: state.role, active: state.active, permissions: state.permissions }) };
    if (key === 'lib/event-analytics.ts') return { trackEvent: () => {} };
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} }; cache.set(filename, module);
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const requireLocal = id => id.startsWith('@/') ? load(`${id.slice(2)}.ts`) : id.startsWith('.') ? load(path.resolve(path.dirname(filename), `${id}.ts`)) : require(id);
    vm.compileFunction(code, ['module','exports','require','fetch','Date'], { filename })(module, module.exports, requireLocal, fetch, Clock);
    return module.exports;
  }
  const schema = load('lib/ticket-sales-schema.ts'); schema.initTicketSalesSchema(db);
  const sales = load('lib/ticket-sales.ts');
  let c = sales.saleConfig(); Object.assign(c, { eventId: 'nye', published: true, salesOpen: true, endsAt: '2027-01-01T02:00:00+05:30', taxMode: 'inclusive', inclusions: 'Synthetic test inclusions', terms: 'Synthetic entry terms', cancellationPolicy: 'Synthetic cancellation terms', supportPhone: '+12025550100' });
  sales.saveSaleConfig(c, 'test');
  const input = (items = [{ productId: 'fan-stag', quantity: 1 }]) => ({ requestKey: randomUUID(), revision: sales.saleConfig().revision, name: 'Synthetic Guest', phone: '+12025550100', email: 'guest@example.test', acceptedTerms: true, items });
  let sequence = 0;
  const pending = (body = input()) => { const { order } = sales.reserveSale(body); return sales.attachGatewayOrder(order.id, { id: `order_fake${++sequence}`, amount: order.total_paise, currency: 'INR', receipt: order.id }); };
  const payment = o => ({ id: `pay_${o.id.replace(/-/g,'')}`, order_id: o.gateway_order_id, amount: o.total_paise, currency: 'INR', status: 'captured', captured: true });
  const req = (body, headers = {}) => new Request('http://localhost/api/test', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { db, state, config, sales, schema, input, pending, payment, load, req };
}

test('migration is additive and repeatable; draft defaults contain 950 guests and closed sales', t => {
  const f = fixture(t); f.db.exec('CREATE TABLE unrelated (v TEXT); INSERT INTO unrelated VALUES (\'preserved\')');
  const before = f.sales.saleConfig(); f.schema.initTicketSalesSchema(f.db);
  assert.deepEqual(f.sales.saleConfig(), before); assert.equal(f.db.prepare('SELECT v FROM unrelated').get().v, 'preserved');
  const draft = f.load('lib/ticket-sales-types.ts').defaultSaleConfig();
  assert.equal(draft.salesOpen, false); assert.equal(draft.published, false);
  assert.equal(draft.products.reduce((n, p) => n + p.pax * p.tiers.reduce((m, b) => m + b.capacity, 0), 0), 950);
});
test('server totals use price snapshots, full payment, explicit paise tax and no wallet cap', t => {
  const f = fixture(t); let c = f.sales.saleConfig(); c.taxMode = 'exclusive'; c.taxPercent = 18; f.sales.saveSaleConfig(c, 'test');
  const o = f.pending(f.input([{ productId: 'a-sofa', quantity: 1 }, { productId: 'standing-couple', quantity: 2 }]));
  assert.equal(o.pax, 14); assert.equal(o.subtotal_paise, (119000 + 2 * 6999) * 100); assert.equal(o.tax_paise, Math.round(o.subtotal_paise * .18));
  assert.equal(o.total_paise, o.subtotal_paise + o.tax_paise);
  c = f.sales.saleConfig(); c.products[5].tiers[0].pricePaise = 13000000; f.sales.saveSaleConfig(c, 'test');
  assert.equal(f.sales.saleOrder(o.id).total_paise, o.total_paise);
  assert.equal(JSON.parse(o.snapshot_json).taxPercent, 18);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'wallets'").get().n, 0);
});
test('guest PDF prices are tax inclusive and new bookings snapshot the reviewed beverage guide', t => {
  const f = fixture(t); const review = f.load('lib/ticket-sales-guest-details.ts');
  const c = review.reviewedGuestPricingConfig(f.sales.saleConfig()); c.taxPercent = 18;
  f.sales.saveSaleConfig(c, 'test');
  const o = f.pending(f.input([{ productId: 'a-sofa', quantity: 1 }, { productId: 'standing-couple', quantity: 2 }]));
  assert.equal(o.total_paise, (119000 + 2 * 6999) * 100);
  assert.equal(o.tax_paise, 0);
  assert.equal(JSON.parse(o.snapshot_json).taxMode, 'inclusive');
  assert.equal(JSON.parse(o.snapshot_json).inclusions, review.GUEST_PRICING_INCLUSIONS);
  assert.equal(JSON.parse(o.snapshot_json).artist, 'Ram Miryala Live');
  assert.equal(JSON.parse(o.lines_json)[0].name, 'Sofa Lounge');
  const snapshot = o.snapshot_json, lines = o.lines_json;
  const changed = f.sales.saleConfig(); changed.inclusions = 'Later staff update'; changed.products[5].name = 'Later sofa name';
  f.sales.saveSaleConfig(changed, 'test');
  assert.equal(f.sales.saleOrder(o.id).snapshot_json, snapshot);
  assert.equal(f.sales.saleOrder(o.id).lines_json, lines);
});
test('public catalog exposes all saved price phases while the active phase alone determines checkout', t => {
  const f = fixture(t); const c = f.sales.saleConfig();
  c.activeTier = 'phase1'; c.products[0].tiers[2].pricePaise = 750000;
  f.sales.saveSaleConfig(c, 'test');
  const catalog = f.sales.publicSaleCatalog();
  const stag = catalog.products.find(p => p.id === 'fan-stag');
  assert.equal(stag.pricePaise, 599900);
  assert.deepEqual(stag.pricePhases, [
    { id: 'early', label: 'Early bird', pricePaise: 499900 },
    { id: 'phase1', label: 'Phase 1', pricePaise: 599900 },
    { id: 'phase2', label: 'Phase 2', pricePaise: 750000 },
  ]);
  assert.deepEqual(catalog.products.find(p => p.id === 'a-sofa').pricePhases, [{ id: 'fixed', label: 'Table package', pricePaise: 11900000 }]);
  assert.equal(f.pending().total_paise, 599900);
});
test('rejects stale quotes, duplicates, invalid quantities, closed sales and unconfirmed terms', t => {
  const f = fixture(t);
  for (const quantity of [-1, 0, 1.2, 11, '1']) assert.throws(() => f.sales.reserveSale(f.input([{ productId: 'fan-stag', quantity }])));
  assert.throws(() => f.sales.reserveSale(f.input([{ productId: 'fan-stag', quantity: 1 }, { productId: 'fan-stag', quantity: 1 }])), /Duplicate/);
  assert.throws(() => f.sales.reserveSale({ ...f.input(), acceptedTerms: false }), /terms/);
  const stale = f.input(); const c = f.sales.saleConfig(); f.sales.saveSaleConfig(c, 'test'); assert.throws(() => f.sales.reserveSale(stale), /changed/);
  c.revision = f.sales.saleConfig().revision; c.inclusions = ''; assert.throws(() => f.sales.saveSaleConfig(c, 'test'), /inclusions/);
  c.inclusions = 'Test'; c.salesOpen = false; f.sales.saveSaleConfig(c, 'test'); assert.throws(() => f.sales.reserveSale(f.input()), /closed/);
});
test('holds protect the last package; retries are idempotent and edits cannot reduce committed inventory', t => {
  const f = fixture(t); const body = f.input([{ productId: 'a-sofa', quantity: 3 }]); const o = f.pending(body);
  assert.equal(f.sales.reserveSale(body).order.id, o.id); assert.equal(f.sales.reserveSale(body).created, false);
  assert.throws(() => f.sales.reserveSale({ ...body, name: 'Different' }), /changed/);
  assert.throws(() => f.sales.reserveSale(f.input([{ productId: 'a-sofa', quantity: 1 }])), /only 0/);
  const c = f.sales.saleConfig(); c.products[5].tiers[0].capacity = 2; assert.throws(() => f.sales.saveSaleConfig(c, 'test'), /lower/);
  f.db.prepare('UPDATE ticket_sale_orders SET expires_at = ?').run(f.state.now - 1);
  const next = f.pending(f.input([{ productId: 'a-sofa', quantity: 3 }]));
  assert.notEqual(o.id, next.id);
  assert.equal(f.sales.captureSale(f.payment(o), 'webhook').status, 'attention');
  assert.equal(f.sales.captureSale(f.payment(next), 'webhook').status, 'confirmed');
});
test('late capture can use still-available capacity, but altered amounts and uncaptured payments never issue passes', t => {
  const f = fixture(t); const o = f.pending();
  for (const bad of [{ amount: 1 }, { currency: 'USD' }, { status: 'authorized', captured: false }, { captured: false }]) assert.throws(() => f.sales.captureSale({ ...f.payment(o), ...bad }, 'test'), /match/);
  assert.equal(f.sales.saleOrder(o.id).paid_at, null);
  f.db.prepare('UPDATE ticket_sale_orders SET expires_at = ?').run(f.state.now - 1); f.sales.expireHolds();
  assert.equal(f.sales.captureSale(f.payment(o), 'webhook').status, 'confirmed');
  assert.equal(f.sales.captureSale(f.payment(o), 'checkout').status, 'confirmed');
  assert.equal(f.state.audits.filter(a => a.action === 'ticket_sale_confirmed').length, 1);
  assert.throws(() => f.sales.captureSale({ ...f.payment(o), id: 'pay_different' }, 'test'), /different/);
});
test('test bookings never consume live inventory or enter live collection totals', t => {
  const f = fixture(t); const o = f.pending(f.input([{ productId: 'a-sofa', quantity: 3 }])); f.sales.captureSale(f.payment(o), 'test');
  f.config.RAZORPAY_MODE = 'live'; f.config.RAZORPAY_KEY_ID = 'rzp_live_synthetic';
  assert.equal(f.sales.publicSaleCatalog().products.find(p => p.id === 'a-sofa').available, 3);
  assert.equal(f.sales.saleAdminData().totals.find(t => t.mode === 'live').collected, 0);
  assert.throws(() => f.sales.checkInSale(o.id, 1, randomUUID(), 'staff'), /Test tickets/);
});
test('partial check-in counts are atomic, duplicate-safe and bounded; refunds void passes exactly once', t => {
  const f = fixture(t); f.config.RAZORPAY_MODE = 'live'; f.config.RAZORPAY_KEY_ID = 'rzp_live_synthetic';
  const o = f.pending(f.input([{ productId: 'standing-couple', quantity: 2 }])); f.sales.captureSale(f.payment(o), 'test');
  const key = randomUUID(); f.sales.checkInSale(o.id, 2, key, 'staff'); f.sales.checkInSale(o.id, 2, key, 'staff');
  assert.equal(f.sales.saleOrder(o.id).checked_in_pax, 2);
  assert.throws(() => f.sales.checkInSale(o.id, 3, randomUUID(), 'staff'), /guest count/);
  assert.throws(() => f.sales.recordSaleRefund(o.id, 'upi', 'ref123', 'Changed plans', 'staff'), /no guest check-ins/);
  const refundable = f.pending(); f.sales.captureSale(f.payment(refundable), 'test');
  f.sales.recordSaleRefund(refundable.id, 'upi', 'ref123', 'Changed plans', 'staff');
  f.sales.recordSaleRefund(refundable.id, 'upi', 'ref123', 'Changed plans', 'staff');
  assert.equal(f.sales.saleAdminData().totals.find(t => t.mode === 'live').refunded, refundable.total_paise);
  assert.equal(f.sales.captureSale(f.payment(refundable), 'repeat webhook').status, 'refunded');
  assert.throws(() => f.sales.checkInSale(refundable.id, 1, randomUUID(), 'staff'), /confirmed/);
});
test('check-in gives the exact opening time and updates both receipt and list only inside the saved admission window', async t => {
  const f = fixture(t); f.config.RAZORPAY_MODE = 'live'; f.config.RAZORPAY_KEY_ID = 'rzp_live_synthetic';
  f.state.now = Date.parse('2026-12-10T16:30:00+05:30');
  const c = f.sales.saleConfig(); c.endsAt = '2026-12-31T22:00:00+05:30'; f.sales.saveSaleConfig(c, 'test');
  const o = f.pending(f.input([{ productId: 'standing-couple', quantity: 2 }])); f.sales.captureSale(f.payment(o), 'test');
  const route = f.load('app/api/ticket-sales/admin/route.ts');
  const requestId = randomUUID(); const body = { action: 'checkin', id: o.id, pax: 1, requestId };
  const early = await route.POST(f.req(body));
  assert.equal(early.status, 409);
  const error = (await early.json()).message;
  assert.match(error, /31 December 2026/); assert.match(error, /5:00/); assert.match(error, /IST/);
  assert.equal(f.sales.saleOrder(o.id).checked_in_pax, 0);
  // Later promotion edits must not change the schedule printed on this ticket.
  const changed = f.sales.saleConfig(); changed.startsAt = '2026-12-31T23:00:00+05:30'; changed.endsAt = '2027-01-01T02:00:00+05:30'; f.sales.saveSaleConfig(changed, 'test');
  f.state.now = Date.parse('2026-12-31T17:00:00+05:30') - 1;
  assert.equal((await route.POST(f.req(body))).status, 409);
  f.state.now += 1;
  const admitted = await route.POST(f.req(body)); assert.equal(admitted.status, 200);
  assert.equal((await admitted.json()).booking.checkedInPax, 1);
  assert.equal((await (await route.POST(f.req(body))).json()).booking.checkedInPax, 1);
  assert.equal((await (await route.GET()).json()).orders.find(b => b.id === o.id).checkedInPax, 1);
  f.state.now = Date.parse('2026-12-31T22:00:00+05:30') - 1;
  assert.equal((await route.POST(f.req({ ...body, requestId: randomUUID() }))).status, 200);
  f.state.now += 1;
  const closed = await route.POST(f.req({ ...body, requestId: randomUUID() }));
  assert.equal(closed.status, 409); assert.match((await closed.json()).message, /Check-in closed/);
  assert.equal(f.sales.saleOrder(o.id).checked_in_pax, 2);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM ticket_sale_checkins').get().n, 2);
  assert.equal(f.state.audits.filter(a => a.action === 'ticket_sale_checkin').length, 2);
});
test('check-in window rejects invalid schedules and reports open and closed times in India time', t => {
  const f = fixture(t); const { ticketCheckInWindow } = f.load('lib/ticket-checkin.ts');
  const event = { startsAt: '2026-12-31T15:30:00Z', endsAt: '2026-12-31T16:30:00Z' };
  assert.equal(ticketCheckInWindow(event, Date.parse('2026-12-31T11:30:00Z')).state, 'open');
  const closed = ticketCheckInWindow(event, Date.parse(event.endsAt));
  assert.equal(closed.state, 'closed'); assert.match(closed.message, /10:00/); assert.match(closed.message, /IST/);
  for (const bad of [{ ...event, startsAt: '' }, { ...event, endsAt: 'invalid' }, { ...event, endsAt: event.startsAt }]) {
    assert.equal(ticketCheckInWindow(bad).state, 'invalid');
  }
});
test('checkout route reuses its gateway order and rejects tampered verification before fetching payment', async t => {
  const f = fixture(t); const body = f.input(); const route = f.load('app/api/ticket-sales/checkout/route.ts');
  const one = await (await route.POST(f.req(body))).json(); const two = await (await route.POST(f.req(body))).json();
  assert.equal(one.orderId, two.orderId); assert.equal(f.state.requests.length, 1);
  assert.equal(JSON.parse(f.state.requests[0].options.body).amount, 499900);
  const verify = f.load('app/api/ticket-sales/verify/route.ts');
  const invalid = await verify.POST(f.req({ token: one.token, razorpay_order_id: one.orderId, razorpay_payment_id: 'pay_fake', razorpay_signature: 'bad' }));
  assert.equal(invalid.status, 401); assert.equal(f.state.requests.length, 1);
  const order = f.sales.orderForToken(one.token); const payment = { ...f.payment(order), id: 'pay_verified' }; f.state.networkPayment = payment;
  const signature = createHmac('sha256', f.config.RAZORPAY_KEY_SECRET).update(`${one.orderId}|${payment.id}`).digest('hex');
  const result = await verify.POST(f.req({ token: one.token, razorpay_order_id: one.orderId, razorpay_payment_id: payment.id, razorpay_signature: signature }));
  assert.equal(result.status, 200); assert.equal((await result.json()).booking.status, 'confirmed');
});
test('signed webhook confirms a paid booking without a browser callback and tolerates duplicate delivery', async t => {
  const f = fixture(t); const o = f.pending(); const webhook = f.load('app/api/payments/webhook/route.ts');
  const body = { event: 'payment.captured', payload: { payment: { entity: f.payment(o) } } };
  assert.equal((await webhook.POST(f.req(body, { 'x-razorpay-signature': 'bad' }))).status, 401);
  const signature = createHmac('sha256', f.config.RAZORPAY_WEBHOOK_SECRET).update(JSON.stringify(body)).digest('hex');
  assert.equal((await webhook.POST(f.req(body, { 'x-razorpay-signature': signature }))).status, 200);
  assert.equal((await webhook.POST(f.req(body, { 'x-razorpay-signature': signature }))).status, 200);
  assert.equal(f.sales.saleOrder(o.id).status, 'confirmed');
  assert.equal(f.state.audits.filter(a => a.action === 'ticket_sale_confirmed').length, 1);
});
test('gateway creation failures release holds and allow a clean checkout retry', async t => {
  const f = fixture(t); f.state.failCreate = true;
  const route = f.load('app/api/ticket-sales/checkout/route.ts');
  const response = await route.POST(f.req(f.input([{ productId: 'a-sofa', quantity: 3 }])));
  assert.equal(response.status, 502); assert.equal((await response.json()).restart, true);
  assert.equal(f.sales.publicSaleCatalog().products.find(p => p.id === 'a-sofa').available, 3);
  f.state.failCreate = false;
  assert.equal((await route.POST(f.req(f.input([{ productId: 'a-sofa', quantity: 3 }])))).status, 200);
});
test('admin requires active authorised staff; passes require a secret token and confirmed payment', async t => {
  const f = fixture(t); const route = f.load('app/api/ticket-sales/admin/route.ts');
  f.state.role = null; assert.equal((await route.GET()).status, 401);
  f.state.role = 'captain'; assert.equal((await route.GET()).status, 403);
  f.state.role = 'manager'; f.state.permissions = []; assert.equal((await route.GET()).status, 403);
  f.state.role = 'host'; f.state.active = false; assert.equal((await route.GET()).status, 403);
  f.state.active = true; assert.equal((await route.GET()).status, 200);
  const o = f.pending(); const pass = f.load('app/api/ticket-sales/pass/[token]/route.ts');
  assert.equal((await pass.GET(null, { params: Promise.resolve({ token: o.id }) })).status, 404);
  assert.equal((await pass.GET(null, { params: Promise.resolve({ token: o.access_token }) })).status, 409);
  f.sales.captureSale(f.payment(o), 'test');
  const pdf = await pass.GET(null, { params: Promise.resolve({ token: o.access_token }) });
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('cache-control'), 'no-store');
  const pdfBytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(pdfBytes.subarray(0,4).toString(), '%PDF');
  if (process.env.AKAN_TEST_PDF) fs.writeFileSync(process.env.AKAN_TEST_PDF, pdfBytes);
  const staffPass = f.load('app/api/ticket-sales/admin/pass/[id]/route.ts');
  f.state.role = null;
  assert.equal((await staffPass.GET(null, { params: Promise.resolve({ id: o.id }) })).status, 401);
  f.state.role = 'host';
  assert.equal((await staffPass.GET(null, { params: Promise.resolve({ id: o.id }) })).status, 200);
});

function whatsappFixture(t) {
  const f = fixture(t);
  Object.assign(f.config, { RAZORPAY_MODE: 'live', RAZORPAY_KEY_ID: 'rzp_live_synthetic', INTERAKT_API_SECRET: 'synthetic', AUTO_SEND_WHATSAPP_TICKET: '1', TICKET_PASS_TEMPLATE: 'akan_admission_ticket', TICKET_PASS_TEMPLATE_LANG: 'en' });
  const originalOrigin = process.env.PUBLIC_BASE_URL; process.env.PUBLIC_BASE_URL = 'https://events.example.test';
  t.after(() => { if (originalOrigin === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = originalOrigin; });
  return { ...f, wa: f.load('lib/ticket-whatsapp.ts'), sends: () => f.state.requests.filter(r => r.url.includes('api.interakt.ai')) };
}
test('scanning opens the existing booking without checking in, sending or changing its balance', async t => {
  const f = fixture(t); f.config.RAZORPAY_MODE = 'live'; f.config.RAZORPAY_KEY_ID = 'rzp_live_synthetic';
  const o = f.pending(); f.sales.captureSale(f.payment(o), 'test');
  const route = f.load('app/api/ticket-sales/admin/route.ts');
  const parse = f.load('lib/ticket-qr.ts').extractTicketToken;
  const token = parse(`https://events.akanhyd.com/admin/ticket-sales?ticket=${o.access_token}`);
  const before = f.sales.saleOrder(o.id);
  const result = await route.POST(f.req({ action: 'lookup', token }));
  assert.equal(result.status, 200);
  const booking = (await result.json()).booking;
  assert.equal(booking.id, o.id); assert.equal(booking.checkedInPax, 0); assert.equal(booking.status, 'confirmed');
  assert.deepEqual(f.sales.saleOrder(o.id), before);
  assert.equal(f.state.requests.length, 0);
  assert.equal((await route.POST(f.req({ action: 'lookup', token: 'b'.repeat(64) }))).status, 404);
  f.state.role = null; assert.equal((await route.POST(f.req({ action: 'lookup', token }))).status, 401);
  if (process.env.AKAN_QA_FIXTURE) {
    // Opt-in disposable UI fixture: synthetic guest only, with no provider credentials.
    await f.db.backup(process.env.AKAN_QA_FIXTURE);
    fs.writeFileSync(`${process.env.AKAN_QA_FIXTURE}.json`, JSON.stringify({ catalog: f.sales.publicSaleCatalog(), token }));
  }
});

test('captured payments enqueue once; concurrent workers send the stored PDF and exact ticket values once', async t => {
  const f = whatsappFixture(t); const o = f.pending();
  f.sales.captureSale(f.payment(o), 'checkout'); f.sales.captureSale(f.payment(o), 'webhook');
  assert.equal(f.wa.ticketWhatsAppStatus(o.id).state, 'queued');
  await Promise.all([f.wa.drainTicketWhatsApp(), f.wa.drainTicketWhatsApp()]);
  assert.equal(f.sends().length, 1);
  const b = JSON.parse(f.sends()[0].options.body);
  assert.equal(b.fullPhoneNumber, o.phone.slice(1)); assert.equal(b.phoneNumber, undefined);
  assert.equal(b.template.name, 'akan_admission_ticket');
  assert.deepEqual(b.template.headerValues, [`https://events.example.test/api/dashboard/ticket-sales/pass/${o.access_token}`]);
  assert.deepEqual(b.template.bodyValues, ['Synthetic Guest', JSON.parse(o.snapshot_json).title, '31 Dec 2026, 9:00 pm IST', o.id, '1', '4,999.00']);
  assert.equal(f.sales.saleReceipt(f.sales.saleOrder(o.id)).whatsapp.state, 'accepted');
  assert.equal(JSON.stringify(f.state.audits).includes(o.access_token), false);
  f.sales.captureSale(f.payment(o), 'webhook-retry'); await f.wa.drainTicketWhatsApp(); assert.equal(f.sends().length, 1);
});
test('late, unpaid, test and refunded bookings cannot send; enabling auto does not backfill old bookings', async t => {
  const f = whatsappFixture(t); const unpaid = f.pending();
  assert.match(f.wa.queueTicketWhatsApp(unpaid.id, 0, false, 'staff'), /confirmed/);
  f.config.AUTO_SEND_WHATSAPP_TICKET = '0'; f.sales.captureSale(f.payment(unpaid), 'test');
  f.config.AUTO_SEND_WHATSAPP_TICKET = '1'; f.sales.captureSale(f.payment(unpaid), 'retry');
  assert.equal(f.wa.ticketWhatsAppStatus(unpaid.id).state, 'not_sent');
  f.config.RAZORPAY_MODE = 'test'; f.config.RAZORPAY_KEY_ID = 'rzp_test_synthetic';
  const testOrder = f.pending(); f.sales.captureSale(f.payment(testOrder), 'test'); assert.match(f.wa.queueTicketWhatsApp(testOrder.id, 0, false, 'staff'), /live/);
  f.config.RAZORPAY_MODE = 'live'; f.config.RAZORPAY_KEY_ID = 'rzp_live_synthetic';
  const refunded = f.pending(); f.sales.captureSale(f.payment(refunded), 'test'); f.sales.recordSaleRefund(refunded.id, 'upi', 'synthetic', 'Guest cancelled', 'staff');
  await f.wa.drainTicketWhatsApp(); assert.equal(f.wa.ticketWhatsAppStatus(refunded.id).state, 'cancelled');
  const late = f.pending(); f.state.now = Date.parse('2027-01-01T03:00:00+05:30'); f.sales.captureSale(f.payment(late), 'late');
  assert.equal(f.sales.saleOrder(late.id).status, 'attention'); assert.match(f.wa.queueTicketWhatsApp(late.id, 0, false, 'staff'), /confirmed/);
  assert.equal(f.sends().length, 0);
});
test('timeout or interrupted sending is uncertain, never retried automatically and never loses payment', async t => {
  const f = whatsappFixture(t); const o = f.pending(); f.sales.captureSale(f.payment(o), 'webhook');
  f.state.interaktReply = () => { throw Error('timeout with secret URL'); };
  await f.wa.drainTicketWhatsApp(); await f.wa.drainTicketWhatsApp();
  assert.equal(f.wa.ticketWhatsAppStatus(o.id).state, 'uncertain'); assert.equal(f.sends().length, 1); assert.equal(f.sales.saleOrder(o.id).status, 'confirmed');
  assert.match(f.wa.queueTicketWhatsApp(o.id, 1, false, 'staff'), /Check Interakt/);
  f.state.now += 61000; assert.equal(f.wa.queueTicketWhatsApp(o.id, 1, true, 'staff'), null);
  assert.match(f.wa.queueTicketWhatsApp(o.id, 1, true, 'staff'), /changed/);
  f.db.prepare("UPDATE ticket_sale_whatsapp SET state = 'sending', updated_at = ? WHERE order_id = ?").run(f.state.now - 121000, o.id);
  await f.wa.drainTicketWhatsApp(); assert.equal(f.wa.ticketWhatsAppStatus(o.id).state, 'uncertain'); assert.equal(f.sends().length, 1);
});
test('rejected sends require a deliberate retry; accepted messages require acknowledgement and cooldown', async t => {
  const f = whatsappFixture(t); const o = f.pending(); f.sales.captureSale(f.payment(o), 'test');
  f.state.interaktReply = () => Response.json({ message: 'private provider details' }, { status: 400 });
  await f.wa.drainTicketWhatsApp(); assert.equal(f.wa.ticketWhatsAppStatus(o.id).state, 'failed');
  assert.equal(f.wa.ticketWhatsAppStatus(o.id).error.includes('private'), false);
  f.state.now += 61000; assert.equal(f.wa.queueTicketWhatsApp(o.id, 1, false, 'staff'), null); f.state.interaktReply = null;
  await f.wa.drainTicketWhatsApp(); assert.equal(f.wa.ticketWhatsAppStatus(o.id).state, 'accepted');
  assert.match(f.wa.queueTicketWhatsApp(o.id, 2, true, 'staff'), /minute/);
  f.state.now += 61000; assert.match(f.wa.queueTicketWhatsApp(o.id, 2, false, 'staff'), /Check Interakt/);
  assert.equal(f.wa.queueTicketWhatsApp(o.id, 2, true, 'staff'), null);
  await f.wa.drainTicketWhatsApp(); assert.equal(f.sends().length, 3);
});
test('configuration failures and local URLs cannot send; turning auto off pauses pending work', async t => {
  const f = whatsappFixture(t); const o = f.pending(); f.sales.captureSale(f.payment(o), 'test');
  f.config.AUTO_SEND_WHATSAPP_TICKET = '0'; await f.wa.drainTicketWhatsApp(); assert.equal(f.wa.ticketWhatsAppStatus(o.id).state, 'queued');
  f.config.AUTO_SEND_WHATSAPP_TICKET = '1'; process.env.PUBLIC_BASE_URL = 'http://localhost:3001';
  await f.wa.drainTicketWhatsApp(); assert.equal(f.wa.ticketWhatsAppStatus(o.id).state, 'failed'); assert.equal(f.sends().length, 0);
  for (const origin of ['https://127.0.0.1', 'https://169.254.169.254', 'https://example.local', 'https://user:password@example.com']) { process.env.PUBLIC_BASE_URL = origin; assert.equal(f.wa.ticketMediaOrigin(), null); }
  f.state.now += 61000; f.config.TICKET_PASS_TEMPLATE = 'ticket_confirmed'; process.env.PUBLIC_BASE_URL = 'https://events.example.test';
  f.wa.queueTicketWhatsApp(o.id, 1, false, 'staff'); await f.wa.drainTicketWhatsApp(); assert.equal(f.sends().length, 0);
});
test('staff sends enforce permissions, same origin and stored recipient; request replays cannot resend', async t => {
  const f = whatsappFixture(t); f.config.AUTO_SEND_WHATSAPP_TICKET = '0'; const o = f.pending(); f.sales.captureSale(f.payment(o), 'test');
  const route = f.load('app/api/ticket-sales/admin/route.ts'); const body = { action: 'whatsapp', id: o.id, revision: 0, phone: '+12025550199' };
  f.state.role = null; assert.equal((await route.POST(f.req(body))).status, 401);
  f.state.role = 'captain'; assert.equal((await route.POST(f.req(body))).status, 403);
  f.state.role = 'host'; assert.equal((await route.POST(f.req(body, { origin: 'https://other.example.test' }))).status, 403);
  const response = await route.POST(f.req(body)); assert.equal(response.status, 200);
  assert.equal((await response.json()).booking.whatsapp.state, 'accepted');
  assert.equal(JSON.parse(f.sends()[0].options.body).fullPhoneNumber, o.phone.slice(1));
  assert.equal((await route.POST(f.req(body))).status, 409); assert.equal(f.sends().length, 1);
});
