const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const filename = path.resolve(__dirname, '../src/lib/ticket-qr.ts');
const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const loaded = { exports: {} };
vm.compileFunction(code, ['module','exports'], { filename })(loaded, loaded.exports);
const { extractTicketToken } = loaded.exports;
const token = '1a'.repeat(32);
test('reads existing admission PDF QR URLs and pasted tokens unchanged', () => {
  assert.equal(extractTicketToken(`https://events.akanhyd.com/admin/ticket-sales?ticket=${token}`), token);
  assert.equal(extractTicketToken(`  ${token}\n`), token);
});
test('rejects unrelated URLs, wallet/reservation QRs and malformed admission tokens', () => {
  for (const value of ['', 'NYE-12345', '12345', token.slice(1), token + 'a', 'A'.repeat(64), `${'a'.repeat(30)}.${'b'.repeat(30)}`,
    `https://other.example/admin/ticket-sales?ticket=${token}`, `https://events.akanhyd.com.evil.example/admin/ticket-sales?ticket=${token}`,
    `https://user@events.akanhyd.com/admin/ticket-sales?ticket=${token}`, `http://events.akanhyd.com/admin/ticket-sales?ticket=${token}`,
    `https://events.akanhyd.com/admin/scan?ticket=${token}`, `https://events.akanhyd.com/admin/ticket-sales?ticket=${token}&ticket=${token}`]) {
    assert.equal(extractTicketToken(value), null);
  }
});
