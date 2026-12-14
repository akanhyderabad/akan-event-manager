// Real encryption, bcrypt and disposable SQLite. Interakt is always mocked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const root = path.resolve(__dirname, '../src');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akan-private-pin-'));
  const db = new Database(path.join(dir, 'test.db'));
  db.pragma('foreign_keys = ON');
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.exec(`CREATE TABLE guests (id TEXT PRIMARY KEY, name TEXT, phone TEXT, email TEXT, pax INTEGER, source TEXT, created_at INTEGER);
    CREATE TABLE wallets (txn_id TEXT PRIMARY KEY, guest_id TEXT REFERENCES guests(id), entry_fee REAL, cover_issued REAL, balance REAL,
      payment_method TEXT, pin_hash TEXT, pin_fail_count INTEGER DEFAULT 0, pin_locked_until INTEGER, status TEXT, issued_by TEXT,
      issued_at INTEGER, expires_at INTEGER, table_id TEXT, event_id TEXT, reservation_id TEXT);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY, timestamp INTEGER, actor TEXT, action TEXT, entity_type TEXT, entity_id TEXT, details TEXT);
    CREATE TABLE redemptions (id TEXT PRIMARY KEY, txn_id TEXT, amount REAL, balance_before REAL, balance_after REAL, captain TEXT, order_ref TEXT, notes TEXT, status TEXT, created_at INTEGER);
    INSERT INTO guests (id,name,phone) VALUES ('guest','Synthetic Guest','+12025550100');`);
  const config = new Map(Object.entries({ EVENT_DATE: '2099-11-01', AUTO_SEND_WHATSAPP_PASS: '1', WALLET_PASS_FORMAT: 'pdf',
    WALLET_VOUCHER_TEMPLATE: 'cover_issued', INTERAKT_API_SECRET: 'synthetic-key' }));
  const state = { role: 'host', requests: [], fail: false, sends: [], pinChecks: null };
  const cache = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    const key = path.relative(root, filename);
    if (key === 'lib/db.ts') return { getDb: () => db, getConfig: (k, fallback = '') => config.get(k) ?? fallback, setConfig: (k, v) => config.set(k, v) };
    if (key === 'lib/auth.ts') return { getSession: async () => state.role ? { role: state.role, name: 'Synthetic Staff' } : null,
      requireRole: async roles => roles.includes(state.role) ? { role: state.role, name: 'Synthetic Staff' } : { forbidden: true, status: state.role ? 403 : 401, message: 'Not authorized' } };
    if (key === 'lib/events.ts') return { getEvent: () => ({ name: 'Synthetic Event', event_date: '2099-11-01', cutoff_hour: 2 }) };
    if (key === 'lib/tables.ts' || key === 'lib/reservations.ts') return {};
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} }; cache.set(filename, module);
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText;
    const localRequire = id => id.startsWith('@/') ? load(id.slice(2) + '.ts') : id.startsWith('.') ? load(path.resolve(path.dirname(filename), id + '.ts')) : require(id);
    const context = { module, exports: module.exports, require: localRequire, Buffer, URL, Date, Response, Request, Headers, AbortSignal,
      process: { cwd: () => dir, env: {} }, console: { log() {}, warn() {} },
      fetch: async (url, init) => {
        if (state.beforeSend) await state.beforeSend(JSON.parse(init.body));
        state.requests.push(JSON.parse(init.body));
        if (state.fail) throw new Error('Simulated network failure');
        return new Response(JSON.stringify({ result: true, id: 'synthetic-accepted' }), { status: 200 });
      },
    };
    vm.compileFunction(code, Object.keys(context), { filename })(...Object.values(context));
    if (key === 'lib/whatsapp/wallet-pass-send.ts') {
      const send = module.exports.sendWalletPassWhatsApp;
      module.exports.sendWalletPassWhatsApp = input => { const pending = send(input); state.sends.push(pending); return pending; };
    }
    return module.exports;
  }
  load('lib/whatsapp/wallet-delivery-state.ts').initWalletDeliverySchema(db);
  const pins = load('lib/wallet-pin-delivery.ts'); pins.initWalletPinDeliverySchema(db);
  load('lib/wallet-qr-codes.ts').initWalletQrCodeSchema(db);
  const legacy = (id = 'LEGACY', pin = '012345') => {
    db.prepare(`INSERT INTO wallets (txn_id,guest_id,entry_fee,cover_issued,balance,payment_method,pin_hash,status,issued_at,expires_at)
      VALUES (?, 'guest', 500, 5000, 3500, 'cash', ?, 'active', ?, ?)`).run(id, bcrypt.hashSync(pin, 4), Date.now(), Date.now() + 86400000);
    return id;
  };
  const send = id => load('lib/whatsapp/wallet-pass-send.ts').sendWalletPassWhatsApp({ txnId: id, origin: 'https://venue.example', format: 'pdf', force: true, actor: 'Synthetic Staff' });
  const request = body => ({ json: async () => body, headers: new Headers({ host: 'venue.example' }), nextUrl: new URL('https://venue.example/api/wallets') });
  const ageSend = () => db.prepare('UPDATE wallet_whatsapp_sends SET started_at=?, finished_at=?').run(Date.now() - 180000, Date.now() - 180000);
  return { dir, db, config, state, load, pins, legacy, send, request, ageSend };
}

test('new issuance retains an authenticated encrypted PIN, with no PIN in staff responses or wallet listing', async t => {
  const f = fixture(t);
  const route = f.load('app/api/wallets/route.ts');
  const response = await route.POST(f.request({ name: 'New Synthetic Guest', phone: '+12025550100', entryFee: 500, coverIssued: 5000, paymentMethod: 'cash' }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.pin, undefined);
  await Promise.all(f.state.sends);
  const delivered = f.state.requests[0].template.bodyValues[2].match(/PIN: (\d+)/)[1];
  assert.ok(!JSON.stringify(body).includes(delivered));
  const row = f.db.prepare('SELECT * FROM wallet_delivery_pins WHERE txn_id = ?').get(body.txnId);
  assert.ok(row.encrypted_pin.startsWith('v1.'));
  assert.ok(!row.encrypted_pin.includes(delivered));
  assert.equal(fs.statSync(path.join(f.dir, 'data/wallet-pin.key')).mode & 0o077, 0);
  const before = f.db.prepare('SELECT * FROM wallets').get();
  f.ageSend();
  assert.equal((await f.send(body.txnId)).ok, true);
  assert.equal(f.state.requests[1].template.bodyValues[2], f.state.requests[0].template.bodyValues[2]);
  assert.deepEqual(f.db.prepare('SELECT * FROM wallets').get(), before);
  const list = await (await route.GET()).json();
  assert.equal(list.wallets[0].pin_hash, undefined);
  assert.ok(!JSON.stringify(list).includes(delivered));
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'wallet_pin_replaced_for_delivery'").get().n, 0);
  f.state.role = null;
  assert.equal((await route.GET()).status, 401);
});

test('first legacy resend changes the PIN once; failures and concurrent retries retain it and preserve all balances and lockout counters', async t => {
  const f = fixture(t); const id = f.legacy();
  f.db.prepare('UPDATE wallets SET pin_fail_count = 2 WHERE txn_id = ?').run(id);
  const before = f.db.prepare('SELECT * FROM wallets').get();
  f.state.fail = true;
  assert.equal((await f.send(id)).ok, false);
  const first = f.state.requests[0].template.bodyValues[2].match(/PIN: (\d+)/)[1];
  const after = f.db.prepare('SELECT * FROM wallets').get();
  assert.notEqual(after.pin_hash, before.pin_hash);
  assert.equal(bcrypt.compareSync(first, after.pin_hash), true);
  assert.deepEqual({ ...after, pin_hash: before.pin_hash }, before);
  f.state.fail = false;
  f.ageSend();
  const result = await Promise.all([f.send(id), f.send(id)]);
  assert.equal(result.filter(r => r.ok).length, 1);
  assert.ok(result.find(r => !r.ok).retryAt > Date.now());
  for (const message of f.state.requests) assert.ok(message.template.bodyValues[2].includes(`PIN: ${first}`));
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'wallet_pin_replaced_for_delivery'").get().n, 1);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM audit_log').all()).includes(first));
  assert.ok(!JSON.stringify(result).includes(first));
});

test('concurrent first resends cannot replace one another’s newly allocated PIN', async t => {
  const f = fixture(t); const id = f.legacy();
  await Promise.all([f.send(id), f.send(id), f.send(id)]);
  assert.equal(f.state.requests.length, 1);
  const references = f.state.requests.map(r => r.template.bodyValues[2]);
  assert.equal(new Set(references).size, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM wallet_delivery_pins').get().n, 1);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'wallet_pin_replaced_for_delivery'").get().n, 1);
});

test('ciphertext preserves leading zeros and is bound to its wallet; lost key, tampering and hash mismatch fail without rotation', async t => {
  const f = fixture(t); const id = f.legacy(); f.legacy('OTHER');
  const envelope = f.pins.protectWalletPin(f.db, id, '012345');
  f.pins.saveWalletDeliveryPin(f.db, id, envelope);
  assert.equal((await f.pins.walletPinForDelivery(f.db, id, 'Staff')).pin, '012345');
  f.pins.saveWalletDeliveryPin(f.db, 'OTHER', envelope);
  await assert.rejects(f.pins.walletPinForDelivery(f.db, 'OTHER', 'Staff'), /unavailable/);
  const before = f.db.prepare('SELECT * FROM wallets WHERE txn_id = ?').get(id);
  f.db.prepare('UPDATE wallet_delivery_pins SET encrypted_pin = ? WHERE txn_id = ?').run(envelope.slice(0, -4) + 'AAAA', id);
  await assert.rejects(f.pins.walletPinForDelivery(f.db, id, 'Staff'), /unavailable/);
  f.db.prepare('UPDATE wallet_delivery_pins SET encrypted_pin = ? WHERE txn_id = ?').run(envelope, id);
  f.db.prepare('UPDATE wallets SET pin_hash = ? WHERE txn_id = ?').run(bcrypt.hashSync('987654', 4), id);
  await assert.rejects(f.pins.walletPinForDelivery(f.db, id, 'Staff'), /unavailable/);
  f.db.prepare('UPDATE wallets SET pin_hash = ? WHERE txn_id = ?').run(before.pin_hash, id);
  fs.renameSync(path.join(f.dir, 'data/wallet-pin.key'), path.join(f.dir, 'saved.key'));
  await assert.rejects(f.pins.walletPinForDelivery(f.db, id, 'Staff'), /unavailable/);
  assert.throws(() => f.pins.protectWalletPin(f.db, 'NEW', '111111'), /unavailable/);
  assert.equal(fs.existsSync(path.join(f.dir, 'data/wallet-pin.key')), false);
  assert.deepEqual(f.db.prepare('SELECT * FROM wallets WHERE txn_id = ?').get(id), before);
});

test('disabled/invalid delivery setup and denied roles never rotate legacy PINs or send', async t => {
  const f = fixture(t); const id = f.legacy();
  const before = f.db.prepare('SELECT * FROM wallets').get();
  const route = f.load('app/api/whatsapp/wallet-pass/[txnId]/route.ts');
  for (const role of [null, 'captain', 'cashier']) {
    f.state.role = role;
    assert.equal((await route.POST(f.request({ format: 'pdf' }), { params: Promise.resolve({ txnId: id }) })).status, role ? 403 : 401);
  }
  f.state.role = 'host';
  f.config.set('WALLET_VOUCHER_TEMPLATE', ''); assert.equal((await f.send(id)).ok, false);
  f.config.set('WALLET_VOUCHER_TEMPLATE', 'cover_issued');
  f.config.set('INTERAKT_API_SECRET', ''); assert.equal((await f.send(id)).ok, false);
  f.config.set('INTERAKT_API_SECRET', 'synthetic-key');
  for (const patch of ["status = 'revoked'", `expires_at = ${Date.now() - 1000}`, `pin_locked_until = ${Date.now() + 60000}`]) {
    f.db.prepare('UPDATE wallets SET ' + patch).run();
    const response = await route.POST(f.request({ format: 'pdf' }), { params: Promise.resolve({ txnId: id }) });
    assert.equal(response.status, 400);
    f.db.prepare('UPDATE wallets SET status = ?, expires_at = ?, pin_locked_until = NULL').run(before.status, before.expires_at);
  }
  assert.equal(f.state.requests.length, 0);
  assert.equal(f.db.prepare('SELECT pin_hash FROM wallets').get().pin_hash, before.pin_hash);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM wallet_delivery_pins').get().n, 0);
});

test('audit failure rolls back legacy PIN replacement and a redemption racing replacement cannot use the previous PIN', async t => {
  const f = fixture(t); const id = f.legacy();
  const before = f.db.prepare('SELECT * FROM wallets').get();
  f.db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
  await assert.rejects(f.send(id), /audit unavailable/);
  assert.deepEqual(f.db.prepare('SELECT * FROM wallets').get(), before);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM wallet_delivery_pins').get().n, 0);
  f.db.exec('DROP TRIGGER fail_audit');
  f.ageSend();
  const crypto = f.load('lib/crypto.ts');
  const verify = crypto.verifyPin;
  let resume;
  crypto.verifyPin = () => new Promise(resolve => { resume = resolve; });
  const redemption = f.load('lib/redemption.ts').redeemWallet({ txnId: id, pin: '012345', amount: 100, captain: 'Synthetic Captain' });
  crypto.verifyPin = verify;
  await f.send(id);
  resume(true);
  const result = await redemption;
  assert.equal(result.ok, false);
  assert.match(result.message, /PIN changed/);
  assert.equal(f.db.prepare('SELECT balance FROM wallets').get().balance, before.balance);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM redemptions').get().n, 0);
});


test('send state blocks automatic/manual overlap and rapid resends across independent DB connections', async t => {
  const f = fixture(t); const id = f.legacy();
  const status = f.load('lib/whatsapp/wallet-delivery-state.ts');
  const other = new Database(path.join(f.dir, 'test.db')); t.after(() => other.close());
  f.state.beforeSend = async () => {
    assert.equal(status.claimWalletSend(other, id).claimed, false);
    assert.equal(status.walletDeliveryStatus(other, id).state, 'sending');
  };
  await f.send(id);
  const route = f.load('app/api/whatsapp/wallet-pass/[txnId]/route.ts');
  const context = { params: Promise.resolve({ txnId: id }) };
  const response = await route.POST(f.request({ format: 'pdf' }), context);
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('Retry-After')) > 0);
  assert.equal(f.state.requests.length, 1);
  for (const role of [null, 'captain', 'cashier']) {
    f.state.role = role;
    assert.equal((await route.GET(null, context)).status, role ? 403 : 401);
  }
  for (const role of ['host', 'manager', 'entry']) {
    f.state.role = role;
    const result = await route.GET(null, context);
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
    const body = await result.json();
    assert.equal(body.delivery.state, 'accepted');
    assert.deepEqual(Object.keys(body.delivery).sort(), ['canRetry', 'errorCode', 'lastAttemptAt', 'receiptAt', 'retryAt', 'state']);
    assert.equal(body.delivery.canRetry, false);
  }
  assert.equal(f.state.requests.length, 1, 'status reads never dispatch');
});

test('provider uncertainty and abandoned sends are visible and never retried automatically', async t => {
  const f = fixture(t); const id = f.legacy();
  const state = f.load('lib/whatsapp/wallet-delivery-state.ts');
  f.state.fail = true; await f.send(id);
  assert.equal(state.walletDeliveryStatus(f.db, id).state, 'uncertain');
  assert.equal((await f.send(id)).ok, false);
  assert.equal(f.state.requests.length, 1);
  f.ageSend();
  const claim = state.claimWalletSend(f.db, id);
  assert.equal(claim.claimed, true);
  f.db.prepare('UPDATE wallet_whatsapp_sends SET started_at=?').run(Date.now() - 120001);
  assert.equal(state.walletDeliveryStatus(f.db, id).state, 'uncertain');
  assert.equal(state.walletDeliveryStatus(f.db, id).canRetry, true);
  const next = state.claimWalletSend(f.db, id);
  state.finishWalletSend(f.db, id, claim.attemptId, 'accepted', 'old-attempt');
  assert.equal(state.walletDeliveryStatus(f.db, id).state, 'sending', 'late completion cannot overwrite a newer attempt');
  state.finishWalletSend(f.db, id, next.attemptId, 'accepted', 'new-attempt');
  assert.equal(state.walletDeliveryStatus(f.db, id).state, 'accepted');
  assert.equal(f.state.requests.length, 1);
});

test('upgrading preserves prior accepted audit status without re-sending', t => {
  const f = fixture(t); const id = f.legacy();
  f.db.prepare("INSERT INTO audit_log(timestamp,action,entity_type,entity_id) VALUES (?,'wallet_pass_whatsapp_sent','wallet',?)").run(Date.now(), id);
  const state = f.load('lib/whatsapp/wallet-delivery-state.ts');
  assert.equal(state.walletDeliveryStatus(f.db, id).state, 'accepted');
  assert.equal(state.claimWalletSend(f.db, id).claimed, false);
  assert.equal(f.state.requests.length, 0);
});

test('PDF is fetchable before submission; GET and HEAD serve the same prepared bytes without regenerating', async t => {
  const f = fixture(t); const id = f.legacy();
  const route = f.load('app/api/public/wallet-voucher/[token]/route.ts');
  let preparedBytes;
  const fetchPdf = name => route.GET(null, { params: Promise.resolve({ token: name }) });
  f.state.beforeSend = async message => {
    const name = message.template.headerValues[0].split('/').pop();
    assert.ok(name.endsWith('.pdf'));
    const response = await fetchPdf(name);
    assert.equal(response.status, 200);
    preparedBytes = Buffer.from(await response.arrayBuffer());
    assert.equal((await require('pdf-lib').PDFDocument.load(preparedBytes)).getPageCount(), 1);
  };
  const result = await f.send(id);
  const name = result.passUrl.split('/').pop();
  f.load('lib/whatsapp/wallet-voucher-pdf.ts').walletVoucherPdf = () => { throw new Error('must not regenerate'); };
  const response = await fetchPdf(name);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), preparedBytes);
  const head = await route.HEAD(null, { params: Promise.resolve({ token: name }) });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'application/pdf');
  assert.equal(head.headers.get('content-length'), String(preparedBytes.length));
  assert.equal(head.headers.get('cache-control'), 'private, no-store');
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  const stored = f.db.prepare('SELECT * FROM wallet_voucher_media').get();
  assert.match(stored.token_hash, /^[0-9a-f]{64}$/);
  assert.equal(Object.hasOwn(stored, 'token'), false);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM audit_log').all()).includes(result.passUrl));
  assert.equal((await fetchPdf('tampered' + name)).status, 401);
  f.db.prepare("UPDATE wallets SET status='revoked'").run();
  assert.equal((await fetchPdf(name)).status, 410);
  f.db.prepare("UPDATE wallets SET status='active', expires_at=?").run(Date.now() - 1);
  assert.equal((await fetchPdf(name)).status, 410);
});

test('legacy attachment links remain supported; missing or expired snapshots do not regenerate', async t => {
  const f = fixture(t); const id = f.legacy();
  const signing = f.load('lib/signed-url.ts');
  const route = f.load('app/api/public/wallet-voucher/[token]/route.ts');
  const get = token => route.GET(null, { params: Promise.resolve({ token }) });
  const token = signing.signWalletVoucherToken({ txnId: id });
  assert.equal((await get(token)).status, 200);
  assert.equal((await get(token + '.pdf')).status, 410);
  assert.equal((await get(signing.signWalletVoucherToken({ txnId: id, ttlSeconds: -1 }) + '.pdf')).status, 401);
  const result = await f.send(id);
  f.db.prepare('UPDATE wallet_voucher_media SET expires_at=?').run(Date.now() - 1);
  assert.equal((await get(result.passUrl.split('/').pop())).status, 410);
});

test('PDF preparation failure never rotates the PIN or submits a message', async t => {
  const f = fixture(t); const id = f.legacy();
  const before = f.db.prepare('SELECT * FROM wallets').get();
  f.load('lib/whatsapp/wallet-voucher-pdf.ts').walletVoucherPdf = () => { throw new Error('attachment generation failed'); };
  await assert.rejects(f.send(id), /attachment generation failed/);
  assert.deepEqual(f.db.prepare('SELECT * FROM wallets').get(), before);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM wallet_delivery_pins').get().n, 0);
  assert.equal(f.state.requests.length, 0);
  assert.equal(f.load('lib/whatsapp/wallet-delivery-state.ts').walletDeliveryStatus(f.db, id).state, 'failed');
});

test('image vouchers are prepared before submission, keep PINs private, and manual resends follow configuration', async t => {
  const f = fixture(t); const id = f.legacy();
  f.config.set('WALLET_PASS_FORMAT', 'image');
  f.config.set('WALLET_PASS_VOUCHER_TEMPLATE', 'cover_issued_image');
  const images = f.load('lib/whatsapp/wallet-voucher-image.ts');
  const original = images.walletVoucherImage;
  let renders = 0;
  images.walletVoucherImage = async (...args) => { renders++; return original(...args); };
  const route = f.load('app/api/public/wallet-pass/[token]/route.ts');
  let firstPin;
  f.state.beforeSend = async message => {
    const name = message.template.headerValues[0].split('/').pop();
    assert.ok(name.endsWith('.png'));
    assert.equal(message.template.name, 'cover_issued_image');
    assert.equal(message.template.fileName, undefined);
    assert.equal(message.template.bodyValues.length, 4);
    firstPin ??= message.template.bodyValues[2].match(/PIN: (\d+)/)[1];
    assert.ok(message.template.bodyValues[2].endsWith(`(PIN: ${firstPin})`));
    const ctx = { params: Promise.resolve({ token: name }) };
    const response = await route.GET(null, ctx);
    const head = await route.HEAD(null, ctx);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(head.headers.get('content-length'), response.headers.get('content-length'));
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    const png = Buffer.from(await response.arrayBuffer());
    const meta = await require('sharp')(png).metadata();
    assert.equal(meta.width, 800); assert.equal(meta.height, 1200);
    assert.ok(png.length < 300_000, 'small attachment');
    assert.ok(!png.includes(Buffer.from(firstPin)));
    const payload = f.load('lib/signed-url.ts').verifyWalletPassToken(name.slice(0, -4));
    assert.equal(payload.txnId, id); assert.ok(!JSON.stringify(payload).includes(firstPin));
  };
  const staff = f.load('app/api/whatsapp/wallet-pass/[txnId]/route.ts');
  const ctx = { params: Promise.resolve({ txnId: id }) };
  const before = f.db.prepare('SELECT balance,cover_issued,entry_fee FROM wallets WHERE txn_id=?').get(id);
  for (let i = 0; i < 2; i++) {
    if (i) f.ageSend();
    const response = await staff.POST(f.request({}), ctx);
    assert.equal(response.status, 200);
    assert.ok(!JSON.stringify(await response.json()).includes(firstPin));
    assert.equal(renders, i + 1, 'GET/HEAD must not render the attachment again');
  }
  const status = await (await staff.GET(null, ctx)).json();
  assert.equal(status.format, 'image'); assert.equal(status.pinIncluded, true);
  assert.deepEqual(f.db.prepare('SELECT balance,cover_issued,entry_fee FROM wallets WHERE txn_id=?').get(id), before);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM audit_log').all()).includes(firstPin));
  const name = f.state.requests[0].template.headerValues[0].split('/').pop();
  f.db.prepare("UPDATE wallets SET status='voided'").run();
  assert.equal((await route.GET(null, { params: Promise.resolve({ token: name }) })).status, 410);
  f.db.prepare("UPDATE wallets SET status='active',expires_at=?").run(Date.now() - 1);
  assert.equal((await route.HEAD(null, { params: Promise.resolve({ token: name }) })).status, 410);
});

test('image preparation failure never replaces the PIN or contacts Interakt; missing snapshots never regenerate', async t => {
  const f = fixture(t); const id = f.legacy();
  f.config.set('WALLET_PASS_FORMAT', 'image'); f.config.set('WALLET_PASS_VOUCHER_TEMPLATE', 'cover_issued_image');
  const images = f.load('lib/whatsapp/wallet-voucher-image.ts');
  images.walletVoucherImage = async () => { throw new Error('Synthetic renderer failure'); };
  const send = f.load('lib/whatsapp/wallet-pass-send.ts').sendWalletPassWhatsApp;
  await assert.rejects(send({ txnId: id, origin: 'https://venue.example', force: true }));
  assert.equal(f.state.requests.length, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM wallet_delivery_pins').get().n, 0);
  const token = f.load('lib/signed-url.ts').signWalletPassToken({ txnId: id });
  const route = f.load('app/api/public/wallet-pass/[token]/route.ts');
  assert.equal((await route.GET(null, { params: Promise.resolve({ token: `${token}.png` }) })).status, 404);
});

function signedWebhook(body, secret = 'synthetic-webhook-key', headers = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('https://venue.example/api/whatsapp/interakt/webhook', { method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'Interakt-Signature': `sha256=${require('crypto').createHmac('sha256', secret).update(raw).digest('hex')}`, ...headers } });
}
function receipt(attempt, type = 'delivered', messageId = 'synthetic-accepted', code = null) {
  return { type: `message_api_${type}`, data: { message: { id: messageId,
    channel_error_code: code, channel_failure_reason: 'Sensitive message PIN: 012345', raw_template: 'private',
    meta_data: { source: 'PublicInterakt', source_data: { callback_data: `wallet_pass_attempt:${attempt}` } } } } };
}

test('webhook requires a configured secret, verifies exact raw bytes and bounds request size', async t => {
  const f = fixture(t); const id = f.legacy();
  const sends = f.load('lib/whatsapp/wallet-delivery-state.ts');
  const attempt = sends.claimWalletSend(f.db, id).attemptId;
  const route = f.load('app/api/whatsapp/interakt/webhook/route.ts');
  assert.equal((await route.POST(signedWebhook(receipt(attempt)))).status, 503);
  f.config.set('INTERAKT_WEBHOOK_SECRET', 'synthetic-webhook-key');
  assert.equal((await route.POST(signedWebhook(receipt(attempt), 'wrong-key'))).status, 401);
  assert.equal((await route.POST(signedWebhook(receipt(attempt), undefined, { 'Interakt-Signature': '' }))).status, 401);
  assert.equal((await route.POST(signedWebhook('{'))).status, 400);
  assert.equal((await route.POST(signedWebhook('x'.repeat(256001)))).status, 413);
  const body = receipt(attempt);
  const req = signedWebhook(body);
  assert.equal((await route.POST(new Request(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(body) + ' ' }))).status, 401);
  assert.equal(sends.walletDeliveryStatus(f.db, id).state, 'sending');
  assert.equal(f.state.requests.length, 0);
});

test('fast, duplicate and out-of-order receipts preserve confirmed delivery without exposing message content', async t => {
  const f = fixture(t); const id = f.legacy();
  f.config.set('INTERAKT_WEBHOOK_SECRET', 'synthetic-webhook-key');
  const webhook = f.load('app/api/whatsapp/interakt/webhook/route.ts');
  const sends = f.load('lib/whatsapp/wallet-delivery-state.ts');
  let attempt;
  f.state.beforeSend = async message => {
    attempt = message.callbackData.split(':')[1];
    assert.equal((await webhook.POST(signedWebhook(receipt(attempt)))).status, 200);
    assert.equal(sends.walletDeliveryStatus(f.db, id).state, 'delivered');
  };
  await f.send(id);
  assert.equal(sends.walletDeliveryStatus(f.db, id).state, 'delivered', 'send response cannot overwrite webhook');
  for (const state of ['sent', 'failed', 'delivered', 'read', 'failed']) {
    await webhook.POST(signedWebhook(receipt(attempt, state, 'synthetic-accepted', '131053')));
  }
  assert.equal(sends.walletDeliveryStatus(f.db, id).state, 'read');
  assert.equal(sends.walletDeliveryStatus(f.db, id).errorCode, null);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM wallet_whatsapp_attempts').all()).includes('012345'));
  assert.equal(f.state.requests.length, 1, 'callbacks never send or retry');
});

test('old or mismatched receipts cannot overwrite a retry and first-send statistics exclude resends', async t => {
  const f = fixture(t); const id = f.legacy();
  const sends = f.load('lib/whatsapp/wallet-delivery-state.ts');
  const first = sends.claimWalletSend(f.db, id, Date.now(), 'pdf').attemptId;
  sends.finishWalletSend(f.db, id, first, 'accepted', 'first-message');
  assert.equal(sends.recordWalletReceipt(f.db, { attemptId: first, messageId: 'other-message', state: 'read', errorCode: null }), false);
  assert.equal(sends.recordWalletReceipt(f.db, { messageId: 'unknown', state: 'delivered', errorCode: null }), false);
  sends.recordWalletReceipt(f.db, { messageId: 'first-message', state: 'failed', errorCode: '131053' });
  assert.equal(sends.walletDeliveryStatus(f.db, id).errorCode, '131053');
  f.ageSend();
  const second = sends.claimWalletSend(f.db, id, Date.now(), 'image').attemptId;
  sends.finishWalletSend(f.db, id, second, 'accepted', 'second-message');
  sends.recordWalletReceipt(f.db, { attemptId: first, messageId: 'first-message', state: 'delivered', errorCode: null });
  assert.equal(sends.walletDeliveryStatus(f.db, id).state, 'accepted');
  sends.recordWalletReceipt(f.db, { messageId: 'second-message', state: 'read', errorCode: null });
  const stats = sends.walletDeliverySummary(f.db).formats;
  assert.equal(stats.length, 1); assert.equal(stats[0].format, 'pdf');
  assert.equal(stats[0].total, 1); assert.equal(stats[0].delivered, 1); assert.equal(stats[0].failed, 0);
  assert.equal(f.state.requests.length, 0);
  const route = f.load('app/api/settings/whatsapp/cover-delivery/route.ts');
  for (const role of [null, 'manager', 'entry', 'cashier', 'captain']) {
    f.state.role = role; assert.equal((await route.GET()).status, role ? 403 : 401);
  }
  f.state.role = 'host'; assert.equal((await route.GET()).status, 200);
});

test('unknown webhook types and unsafe error values are ignored; migrated attempts preserve status', async t => {
  const f = fixture(t); const id = f.legacy();
  const sends = f.load('lib/whatsapp/wallet-delivery-state.ts');
  const parser = f.load('lib/whatsapp/interakt-receipt.ts');
  assert.equal(parser.parseInteraktReceipt({ type: '__proto__', data: { message: { id: 'abc' } } }), null);
  assert.equal(parser.parseInteraktReceipt({ type: 'message_received' }), null);
  const parsed = parser.parseInteraktReceipt(receipt(undefined, 'failed', 'abc', 'PIN: 012345'));
  assert.equal(parsed.errorCode, null);
  f.db.prepare("INSERT INTO wallet_whatsapp_sends (txn_id,attempt_id,state,started_at,message_id) VALUES (?, 'old-attempt','accepted',?,'old-message')").run(id, Date.now());
  sends.initWalletDeliverySchema(f.db); sends.initWalletDeliverySchema(f.db);
  sends.recordWalletReceipt(f.db, { messageId: 'old-message', state: 'delivered', errorCode: null });
  assert.equal(sends.walletDeliveryStatus(f.db, id).state, 'delivered');
  assert.equal(sends.walletDeliverySummary(f.db).formats.length, 0, 'migrated send is not a known first attempt');
});
