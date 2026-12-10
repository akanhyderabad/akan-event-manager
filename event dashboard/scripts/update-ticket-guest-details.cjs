#!/usr/bin/env node
// Explicit maintenance command. Default mode opens an existing DB read-only.
// Applies only the reviewed guest-facing fields through saveSaleConfig; no
// schema initialization, gateway calls, automatic startup updates or order edits.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash, randomBytes } = require('node:crypto');
const Database = require('better-sqlite3');
const ts = require('typescript');

const appRoot = path.resolve(__dirname, '..');
const sourceRoot = path.join(appRoot, 'src');
const flagNames = new Set(['--db', '--expected-revision', '--actor', '--backup-dir']);
function options(argv) {
  const result = { apply: false, db: path.join(process.cwd(), 'data/eventcover.db') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') { result.apply = true; continue; }
    if (!flagNames.has(argv[i]) || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`Unknown or incomplete option: ${argv[i]}`);
    const name = argv[i].slice(2); if (Object.hasOwn(result, name) && name !== 'db') throw new Error(`Duplicate option: --${name}`);
    result[name] = argv[++i];
  }
  if (result.apply && (!/^\d+$/.test(result['expected-revision'] || '') || !result.actor?.trim() || !result['backup-dir'])) {
    throw new Error('Apply requires --expected-revision, --actor and an absolute --backup-dir outside the application directory.');
  }
  if (result.actor && result.actor.length > 200) throw new Error('Actor must be at most 200 characters.');
  return result;
}

function moduleLoader(db) {
  const modules = new Map();
  const allowed = new Set(['ticket-sales.ts', 'ticket-sales-types.ts', 'ticket-sales-guest-details.ts', 'ticket-sales-error.ts', 'ticket-checkin.ts', 'audit.ts', 'razorpay.ts']);
  function load(filename) {
    filename = path.resolve(filename);
    // Reuse this existing database without invoking getDb's startup migrations.
    if (filename === path.join(sourceRoot, 'lib/db.ts')) return {
      getDb: () => db,
      getConfig: (key, fallback = '') => db.prepare('SELECT value FROM config WHERE key = ?').get(key)?.value ?? fallback,
    };
    // This operation refuses open sales and never changes the linked event.
    // Loading the full events/reservations graph is unnecessary and could add
    // unrelated initialization side effects to a narrow maintenance command.
    if (filename === path.join(sourceRoot, 'lib/events.ts')) return {
      getEvent: () => { throw new Error('Event access is not allowed in the closed-sales guest-details update.'); },
    };
    // Price/guest-detail maintenance must never enqueue or send customer messages.
    if (filename === path.join(sourceRoot, 'lib/ticket-whatsapp.ts')) return {
      enqueueTicketWhatsApp: () => { throw new Error('Ticket notifications are disabled in this maintenance command.'); },
      ticketWhatsAppStatus: () => { throw new Error('Ticket notifications are disabled in this maintenance command.'); },
    };
    // Coupons are unrelated to this explicit guest-details update.
    if (filename === path.join(sourceRoot, 'lib/ticket-coupons.ts')) return {
      couponDiscount: () => { throw new Error('Coupons are disabled in this maintenance command.'); },
      normalizeCouponCode: () => { throw new Error('Coupons are disabled in this maintenance command.'); },
      savedSaleDiscount: () => { throw new Error('Coupons are disabled in this maintenance command.'); },
    };
    if (path.dirname(filename) !== path.join(sourceRoot, 'lib') || !allowed.has(path.basename(filename))) throw new Error('Unexpected maintenance dependency.');
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const localRequire = id => id.startsWith('.') ? load(path.resolve(path.dirname(filename), `${id}.ts`)) : require(id);
    const noNetwork = () => { throw new Error('Network access is disabled in this maintenance command.'); };
    vm.compileFunction(code, ['module', 'exports', 'require', 'fetch'], { filename })(module, module.exports, localRequire, noNetwork);
    return module.exports;
  }
  return name => load(path.join(sourceRoot, 'lib', name));
}
function currentConfig(db) {
  const row = db.prepare('SELECT config_json FROM ticket_sale_config WHERE id = ?').get('new-year-2026');
  if (!row) throw new Error('Existing New Year campaign not found. Deploy the schema before this explicit update.');
  return JSON.parse(row.config_json);
}
function priceDiscrepancies(config, expected) {
  const discrepancies = [];
  for (const [productId, bands] of Object.entries(expected)) {
    const products = config.products.filter(p => p.id === productId);
    for (const [tierId, expectedPricePaise] of Object.entries(bands)) {
      const tiers = products.length === 1 ? products[0].tiers.filter(t => t.id === tierId) : [];
      const actualPricePaise = tiers.length === 1 ? tiers[0].pricePaise : null;
      if (actualPricePaise !== expectedPricePaise) discrepancies.push({ productId, tierId, expectedPricePaise, actualPricePaise });
    }
  }
  return discrepancies;
}
function hashRows(db, sql) {
  return createHash('sha256').update(JSON.stringify(db.prepare(sql).all())).digest('hex');
}
function configBackup(directory, config, review) {
  if (!path.isAbsolute(directory)) throw new Error('Backup directory must be absolute.');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory), real = fs.realpathSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory() || (stat.mode & 0o077) !== 0) throw new Error('Backup directory must be a private directory with permissions 0700.');
  if (real === appRoot || real.startsWith(appRoot + path.sep)) throw new Error('Keep the private config backup outside the application directory.');
  const filename = path.join(real, `${review}-revision-${config.revision}-${Date.now()}-${randomBytes(4).toString('hex')}.json`);
  fs.writeFileSync(filename, JSON.stringify({ review, savedAt: new Date().toISOString(), config }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return filename;
}
function main(argv) {
  const args = options(argv);
  const db = new Database(path.resolve(args.db), { readonly: !args.apply, fileMustExist: true });
  try {
    db.pragma('foreign_keys = ON');
    const load = moduleLoader(db);
    const review = load('ticket-sales-guest-details.ts');
    const describe = current => {
      const proposed = review.reviewedGuestPricingConfig(current);
      const changedFields = Object.keys(proposed).filter(key => JSON.stringify(proposed[key]) !== JSON.stringify(current[key]));
      const mismatches = priceDiscrepancies(current, review.GUEST_PRICING_PRICES);
      return { current, proposed, changedFields, mismatches };
    };
    const initial = describe(currentConfig(db));
    const report = { review: review.GUEST_PRICING_REVIEW, mode: args.apply ? 'apply' : 'dry-run',
      revision: initial.current.revision, published: initial.current.published, salesOpen: initial.current.salesOpen,
      changedFields: initial.changedFields, priceDiscrepancies: initial.mismatches,
      proposed: { artist: initial.proposed.artist, description: initial.proposed.description, taxMode: initial.proposed.taxMode,
        taxPercent: initial.proposed.taxPercent, inclusions: initial.proposed.inclusions,
        productNames: initial.proposed.products.map(p => ({ id: p.id, name: p.name })) },
    };
    if (!args.apply) { console.log(JSON.stringify(report, null, 2)); return; }
    const result = db.transaction(() => {
      const { current, proposed, changedFields, mismatches } = describe(currentConfig(db));
      if (current.revision !== Number(args['expected-revision'])) throw new Error('Campaign revision changed. Run the dry-run again and review it.');
      if (current.salesOpen !== false) throw new Error('Refusing to update an open campaign. Close sales through the admin workflow first.');
      if (mismatches.length) throw new Error('Saved prices differ from the PDF. Review priceDiscrepancies in the dry-run; prices were not changed.');
      if (!changedFields.length) return { status: 'already-current', revision: current.revision };
      const globalSql = 'SELECT key, value FROM config ORDER BY key';
      const snapshotSql = 'SELECT id, lines_json, snapshot_json, subtotal_paise, tax_paise, total_paise FROM ticket_sale_orders ORDER BY id';
      const globalHash = hashRows(db, globalSql), orderHash = hashRows(db, snapshotSql);
      const backup = configBackup(args['backup-dir'], current, review.GUEST_PRICING_REVIEW);
      const saved = load('ticket-sales.ts').saveSaleConfig(proposed, args.actor.trim());
      if (hashRows(db, globalSql) !== globalHash || hashRows(db, snapshotSql) !== orderHash) throw new Error('Unrelated settings or existing order snapshots changed; update rolled back.');
      return { status: 'updated', revision: saved.revision, published: saved.published, salesOpen: saved.salesOpen,
        backup, existingSettingsUnchanged: true, existingOrderSnapshotsUnchanged: true };
    }).immediate();
    console.log(JSON.stringify({ ...report, ...result }, null, 2));
  } finally { db.close(); }
}
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error instanceof Error ? error.message : 'Guest details update failed.'); process.exitCode = 1; }
}
