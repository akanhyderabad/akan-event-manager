const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const filename = path.resolve(__dirname, '../lib/reservation-response.ts');
const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const loaded = { exports: {} };
vm.compileFunction(code, ['module', 'exports'], { filename })(loaded, loaded.exports);
const { readReservationConfirmation: read, RESERVATION_RESPONSE_UNAVAILABLE: fallback } = loaded.exports;

test('valid confirmation retains booking ID and QR token', async () => {
  const confirmation = { ok: true, reservationId: 'synthetic', qrToken: 'signed-token' };
  assert.deepEqual(await read(Response.json(confirmation)), confirmation);
});
test('empty, malformed, HTML, missing ID, and server-error responses warn that the booking may already be saved', async () => {
  for (const response of [new Response('', { status: 500 }), new Response('<html>Bad gateway</html>', { status: 502 }),
    new Response(''), new Response('{'), Response.json(null), Response.json([]), Response.json({ ok: true }),
    Response.json({ ok: true, reservationId: '' }), Response.json({ ok: false, message: 'Internal stack trace' }, { status: 500 })]) {
    await assert.rejects(read(response), { message: fallback });
  }
});
test('validation, access, capacity and rate-limit errors keep their useful messages', async () => {
  for (const status of [400, 403, 409, 429]) {
    await assert.rejects(read(Response.json({ ok: false, message: 'Actionable validation message' }, { status })), { message: 'Actionable validation message' });
  }
});
