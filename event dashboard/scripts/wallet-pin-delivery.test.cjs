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
  const pins = load('lib/wallet-pin-delivery.ts'); pins.initWalletPinDeliverySchema(db);
  load('lib/wallet-qr-codes.ts').initWalletQrCodeSchema(db);
  const legacy = (id = 'LEGACY', pin = '012345') => {
    db.prepare(`INSERT INTO wallets (txn_id,guest_id,entry_fee,cover_issued,balance,payment_method,pin_hash,status,issued_at,expires_at)
      VALUES (?, 'guest', 500, 5000, 3500, 'cash', ?, 'active', ?, ?)`).run(id, bcrypt.hashSync(pin, 4), Date.now(), Date.now() + 86400000);
    return id;
  };
  const send = id => load('lib/whatsapp/wallet-pass-send.ts').sendWalletPassWhatsApp({ txnId: id, origin: 'https://venue.example', format: 'pdf', force: true, actor: 'Synthetic Staff' });
  const request = body => ({ json: async () => body, headers: new Headers({ host: 'venue.example' }), nextUrl: new URL('https://venue.example/api/wallets') });
  return { dir, db, config, state, load, pins, legacy, send, request };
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
  const result = await Promise.all([f.send(id), f.send(id)]);
  assert.ok(result.every(r => r.ok));
  for (const message of f.state.requests) assert.ok(message.template.bodyValues[2].includes(`PIN: ${first}`));
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'wallet_pin_replaced_for_delivery'").get().n, 1);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM audit_log').all()).includes(first));
  assert.ok(!JSON.stringify(result).includes(first));
});

test('concurrent first resends cannot replace one another’s newly allocated PIN', async t => {
  const f = fixture(t); const id = f.legacy();
  await Promise.all([f.send(id), f.send(id), f.send(id)]);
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
