// Real PDF generation and disposable SQLite; all external notifications are mocked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const Database = require('better-sqlite3');
const pdfLib = require('pdf-lib');
const QRCode = require('qrcode');
const root = path.resolve(__dirname, '../src');
const title = 'Christmas Brunch, curated by Chef Ambica at AKAN! ❤️';

function load(relative, mocks = {}) {
  const filename = path.join(root, relative);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const module = { exports: {} };
  const resolve = id => Object.hasOwn(mocks, id) ? mocks[id] : id.startsWith('@/') ? load(id.slice(2) + '.ts', mocks) : require(id);
  vm.compileFunction(code, ['module', 'exports', 'require', 'Buffer', 'console'], { filename })(module, module.exports, resolve, Buffer, { warn() {} });
  return module.exports;
}

const sample = { bookingId: 'SYNTHETIC-BOOKING', pin: '0123', guestName: 'Synthetic Guest', eventName: title,
  eventDate: '2099-12-13', eventTime: '12:00', guestCount: 2, tableSummary: 'Table of 2', amountDueAtVenue: 3999,
  qrValue: 'https://venue.example/admin/scan?token=synthetic-only' };

test('emoji title produces a readable PDF; wrapped text stays inside the page and QR payload is unchanged', async () => {
  const draws = []; let qrValue;
  const generate = load('lib/pdf/reservation-pass.ts', {
    'pdf-lib': { ...pdfLib, PDFDocument: { create: async () => {
      const doc = await pdfLib.PDFDocument.create();
      const addPage = doc.addPage.bind(doc);
      doc.addPage = (...args) => {
        const page = addPage(...args); const drawText = page.drawText.bind(page);
        page.drawText = (value, options) => {
          assert.ok(options.x + options.font.widthOfTextAtSize(value, options.size) <= page.getWidth() - 24, value);
          assert.ok(options.y >= 24 && options.y < page.getHeight() - 24, value);
          draws.push({ value, ...options }); return drawText(value, options);
        }; return page;
      }; return doc;
    } } },
    qrcode: { toBuffer: (value, options) => { qrValue = value; return QRCode.toBuffer(value, options); } },
  }).generateReservationPassPdf;
  const bytes = await generate(sample);
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await pdfLib.PDFDocument.load(bytes)).getPageCount(), 1);
  assert.equal(qrValue, sample.qrValue);
  const eventLabel = draws.find(row => row.value === 'Event');
  const dateLabel = draws.find(row => row.value === 'Date');
  const eventLines = draws.filter(row => row.x === 160 && row.y <= eventLabel.y && row.y > dateLabel.y);
  assert.ok(eventLines.length >= 2);
  assert.equal(eventLines.map(row => row.value).join(' '), title.replace(' ❤️', ''));
  assert.ok(draws.find(row => row.value === 'PIN: 0123'));
  const footer = draws.find(row => row.value.startsWith('Please present'));
  const lastRow = draws.find(row => row.value === 'Payable at venue');
  assert.ok(lastRow.y - footer.y >= 25);
  if (process.env.RESERVATION_PDF_PREVIEW) fs.writeFileSync(process.env.RESERVATION_PDF_PREVIEW, bytes);
});

test('Unicode guest/table text, newlines, rupee signs and long labels do not crash the pass', async () => {
  const generate = load('lib/pdf/reservation-pass.ts').generateReservationPassPdf;
  for (const name of ['José ❤️', 'తెలుగు', 'Guest\nName', 'Zoë e\u0301']) {
    const bytes = await generate({ ...sample, guestName: name, tableSummary: '₹500 ✨ ' + 'X'.repeat(120) });
    assert.equal((await pdfLib.PDFDocument.load(bytes)).getPageCount(), 1);
  }
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akan-booking-confirm-'));
  const db = new Database(path.join(dir, 'test.db'));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.exec(`CREATE TABLE events (id TEXT, slug TEXT, name TEXT, event_date TEXT, start_time TEXT, status TEXT, access_mode TEXT);
    CREATE TABLE reservations (id TEXT PRIMARY KEY, event_id TEXT, event_date TEXT, provider TEXT, external_ref TEXT, name TEXT, phone TEXT,
    email TEXT, pax INTEGER, total_pax INTEGER, arrival_time TEXT, notes TEXT, status TEXT, synced_at INTEGER, raw TEXT, slot_id TEXT,
    rsvp_answers_json TEXT, zone_id TEXT, zone_pax_count INTEGER, zone_price_snapshot REAL, male_count INTEGER, female_count INTEGER,
    couple_count INTEGER, entry_amount REAL, cover_amount REAL, reservation_status TEXT);`);
  db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?,?)').run('event', 'christmas-brunch', title, '2099-12-13', '12:00', 'live', 'public');
  const state = { pdfFailure: false, bookingOpen: true, capacity: true, slots: [], emails: [], forwards: [], reservego: [] };
  const mocks = {
    '@/lib/db': { getDb: () => db }, '@/lib/audit': { logAudit() {} },
    '@/lib/users': { normalizePhone: phone => phone },
    '@/lib/invitees': {}, '@/lib/seating-layout': {},
    '@/lib/event-slots': { listSlots: () => state.slots, checkSlotCapacity: () => ({ ok: state.capacity, reason: 'Slot full.' }) },
    '@/lib/rsvp-fields': { parseRsvpFields: () => [], validateRsvpAnswers: () => ({ ok: true, cleaned: {} }) },
    '@/lib/meta-pixel': { getEffectivePixelId: () => '', getCapiAccessToken: () => '', getTestEventCode: () => '' },
    '@/lib/notifications': {
      sendBookingAlertWhatsApp: async () => {},
      sendReservationEmails: async payload => { state.emails.push(payload); },
      sendReservationForwardWebhook: async payload => { state.forwards.push(payload); },
      sendReservegoReservation: async payload => { state.reservego.push(payload); },
    },
    '@/lib/signed-url': { signReservationQrToken: ({ reservationId }) => 'synthetic-' + reservationId },
    '@/lib/public-event-lifecycle': { projectPublicEventLifecycle: () => ({ bookingOpen: state.bookingOpen }) },
    '@/lib/request-origin': { resolveRequestOrigin: () => 'https://venue.example' },
    '@/lib/abandoned-bookings': { markAbandonedLeadConverted() {} },
    '@/lib/reservation-ledger': { getReservationSummary: () => ({ display_code: '0123' }) },
    '@/lib/pdf/reservation-pass': { generateReservationPassPdf: async input => {
      if (state.pdfFailure) throw new Error('Synthetic PDF failure');
      return load('lib/pdf/reservation-pass.ts').generateReservationPassPdf(input);
    } },
    nanoid: { nanoid: require('node:crypto').randomUUID },
  };
  const route = load('app/api/reservations/public/route.ts', mocks);
  const post = (extra = {}) => route.POST({ headers: new Headers({ 'x-forwarded-for': '192.0.2.1' }), json: async () => ({
    eventSlug: 'christmas-brunch', name: 'Synthetic Guest', phone: '+12025550100', pax: 2, ...extra,
  }) });
  return { db, state, post };
}

test('blank optional email and emoji event save one booking and return confirmation JSON with a PDF', async t => {
  const f = fixture(t); const response = await f.post(); const result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.ok, true);
  const rows = f.db.prepare('SELECT * FROM reservations').all();
  assert.equal(rows.length, 1); assert.equal(rows[0].id, result.reservationId); assert.equal(rows[0].email, null);
  assert.equal(rows[0].total_pax, 2);
  assert.ok(result.qrToken); assert.ok(f.state.emails[0].pdfAttachment.content.length > 1000);
  assert.equal(f.state.forwards.length, 1); assert.equal(f.state.reservego.length, 1);
});

test('PDF failure after persistence still returns the saved booking and runs downstream notifications', async t => {
  const f = fixture(t); f.state.pdfFailure = true;
  const response = await f.post(); const result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.ok, true);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM reservations').get().n, 1);
  assert.equal(f.state.emails.length, 1); assert.equal(f.state.emails[0].pdfAttachment, undefined);
  assert.ok(f.state.emails[0].qrUrl); assert.equal(f.state.forwards.length, 1); assert.equal(f.state.reservego.length, 1);
});

test('invalid email, closed events and full slots still reject before storing or notifying', async t => {
  const f = fixture(t);
  assert.equal((await f.post({ email: 'invalid' })).status, 400);
  f.state.bookingOpen = false; assert.equal((await f.post()).status, 400);
  f.state.bookingOpen = true; f.state.slots = [{ id: 'slot' }]; f.state.capacity = false;
  assert.equal((await f.post({ slotId: 'slot' })).status, 409);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM reservations').get().n, 0);
  assert.equal(f.state.emails.length, 0); assert.equal(f.state.forwards.length, 0);
});
