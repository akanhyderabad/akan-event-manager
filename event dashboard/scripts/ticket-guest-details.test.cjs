// Real disposable SQLite files; subprocesses run the actual explicit update command.
// No production data, gateway calls or external network are used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const ts = require('typescript');
const src = path.resolve(__dirname, '../src/lib');
const script = path.resolve(__dirname, 'update-ticket-guest-details.cjs');
const cache = new Map();
function load(name) {
  const filename = path.resolve(src, name);
  if (cache.has(filename)) return cache.get(filename).exports;
  const module = { exports: {} }; cache.set(filename, module);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.compileFunction(code, ['module', 'exports', 'require'], { filename })(module, module.exports, id => id.startsWith('.') ? load(`${id}.ts`) : require(id));
  return module.exports;
}
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akan-guest-details-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'synthetic.db'); const db = new Database(file);
  t.after(() => db.close());
  load('ticket-sales-schema.ts').initTicketSalesSchema(db);
  db.exec(`CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE audit_log (timestamp INTEGER, actor TEXT, action TEXT, entity_type TEXT, entity_id TEXT, details TEXT);`);
  db.prepare('INSERT INTO config VALUES (?, ?)').run('RAZORPAY_KEY_SECRET', 'synthetic-only-preserve');
  db.prepare('INSERT INTO config VALUES (?, ?)').run('UNRELATED_SETTING', 'keep-me');
  const c = load('ticket-sales-types.ts').defaultSaleConfig();
  Object.assign(c, { revision: 7, published: true, salesOpen: false, artist: 'Ram Miriyala Live',
    description: 'Staff introduction: Ram Miriyala at AKAN.', inclusions: 'Previously saved inclusions', taxMode: 'unconfirmed', taxPercent: 18,
    eventId: 'staff-selected-event', endsAt: '2027-01-01T01:30:00+05:30', terms: 'Staff entry rules', cancellationPolicy: 'Staff refund policy', supportPhone: '+12025550100' });
  c.products[5].name = 'A Sofa'; c.products[0].tiers[0].capacity = 9;
  db.prepare('UPDATE ticket_sale_config SET config_json = ?').run(JSON.stringify(c));
  const snapshot = { artist: 'Original Artist', inclusions: 'Original sold inclusions', taxMode: 'exclusive', taxPercent: 18 };
  const lines = [{ productId: 'a-sofa', tierId: 'fixed', name: 'Original Sofa', tier: 'Table package', kind: 'table', quantity: 1, pax: 10, pricePaise: 11900000 }];
  db.prepare(`INSERT INTO ticket_sale_orders (id,access_token,event_id,request_key,request_hash,name,phone,email,lines_json,snapshot_json,subtotal_paise,tax_paise,total_paise,pax,status,key_id,mode,created_at,expires_at)
    VALUES ('NYE-SYNTHETIC','synthetic-token','staff-selected-event','synthetic-request','synthetic-hash','Synthetic Guest','+12025550100','guest@example.test',?,?,11900000,2142000,14042000,10,'confirmed','rzp_test_synthetic','test',1,2)`).run(JSON.stringify(lines), JSON.stringify(snapshot));
  const read = () => JSON.parse(db.prepare('SELECT config_json FROM ticket_sale_config').get().config_json);
  const run = (args = []) => spawnSync(process.execPath, [script, '--db', file, ...args], { encoding: 'utf8' });
  const apply = revision => run(['--apply', '--expected-revision', String(revision), '--actor', 'synthetic-reviewer', '--backup-dir', path.join(dir, 'private-backups')]);
  const rowsHash = () => createHash('sha256').update(JSON.stringify({
    config: db.prepare('SELECT * FROM config ORDER BY key').all(), orders: db.prepare('SELECT * FROM ticket_sale_orders ORDER BY id').all(),
  })).digest('hex');
  return { dir, db, c, read, run, apply, rowsHash };
}

test('dry-run reports the proposed PDF update without changing persisted config, snapshots or shared settings', t => {
  const f = fixture(t); const before = f.rowsHash(); const bytes = fs.readFileSync(path.join(f.dir, 'synthetic.db'));
  const result = f.run(); assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout); assert.equal(report.mode, 'dry-run');
  assert.deepEqual(report.priceDiscrepancies, []); assert.equal(report.proposed.taxMode, 'inclusive');
  assert.equal(report.proposed.artist, 'Ram Miryala Live'); assert.equal(report.salesOpen, false);
  assert.deepEqual(f.read(), f.c); assert.equal(f.rowsHash(), before);
  assert.deepEqual(fs.readFileSync(path.join(f.dir, 'synthetic.db')), bytes);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, 0);
  assert.equal(fs.existsSync(path.join(f.dir, 'private-backups')), false);
});
test('explicit apply updates reviewed fields through the save/audit path and preserves existing bookings and other staff settings', t => {
  const f = fixture(t); const before = f.rowsHash();
  const result = f.apply(7); assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout); const updated = f.read();
  assert.equal(report.status, 'updated'); assert.equal(updated.revision, 8);
  assert.equal(updated.artist, 'Ram Miryala Live'); assert.equal(updated.taxMode, 'inclusive'); assert.equal(updated.taxPercent, 18);
  assert.equal(updated.products[5].name, 'Sofa Lounge');
  assert.equal(updated.inclusions, load('ticket-sales-guest-details.ts').GUEST_PRICING_INCLUSIONS);
  for (const key of ['published','salesOpen','eventId','endsAt','terms','cancellationPolicy','supportPhone','startsAt','title','venue','activeTier']) assert.deepEqual(updated[key], f.c[key], key);
  for (const p of updated.products) assert.deepEqual(p.tiers, f.c.products.find(old => old.id === p.id).tiers);
  assert.equal(updated.description, 'Staff introduction: Ram Miryala at AKAN.');
  assert.equal(f.rowsHash(), before);
  assert.equal(f.db.prepare('SELECT action FROM audit_log').get().action, 'ticket_sales_settings');
  assert.deepEqual(JSON.parse(fs.readFileSync(report.backup, 'utf8')).config, f.c);
  assert.equal(fs.statSync(report.backup).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(report.backup)).mode & 0o777, 0o700);
  const again = f.apply(8); assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).status, 'already-current'); assert.equal(f.read().revision, 8);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, 1);
});
test('saved price discrepancies are reported and block apply without silently changing rates', t => {
  const f = fixture(t); const c = f.read(); c.products[0].tiers[1].pricePaise = 650000;
  f.db.prepare('UPDATE ticket_sale_config SET config_json = ?').run(JSON.stringify(c));
  const dry = f.run(); assert.equal(dry.status, 0, dry.stderr);
  assert.deepEqual(JSON.parse(dry.stdout).priceDiscrepancies, [{ productId: 'fan-stag', tierId: 'phase1', expectedPricePaise: 599900, actualPricePaise: 650000 }]);
  const result = f.apply(7); assert.equal(result.status, 1); assert.match(result.stderr, /prices differ/);
  assert.deepEqual(f.read(), c); assert.equal(fs.existsSync(path.join(f.dir, 'private-backups')), false);
});
test('apply refuses a stale revision, missing explicit controls, or open sales', t => {
  const f = fixture(t);
  assert.equal(f.run(['--apply']).status, 1);
  assert.match(f.apply(6).stderr, /revision changed/);
  const c = f.read(); c.salesOpen = true;
  f.db.prepare('UPDATE ticket_sale_config SET config_json = ?').run(JSON.stringify(c));
  const result = f.apply(7); assert.equal(result.status, 1); assert.match(result.stderr, /open campaign/);
  assert.deepEqual(f.read(), c); assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, 0);
});
