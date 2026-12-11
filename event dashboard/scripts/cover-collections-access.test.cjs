const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../src/lib/permissions.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
vm.compileFunction(compiled, ['module', 'exports', 'require'], { filename })(loaded, loaded.exports, require);
const { canAccessPageId, normalizePermissions, pageIdForPath, apiPageIds } = loaded.exports;

test('collections retains host, manager and entry defaults without granting other roles', () => {
  for (const role of ['host', 'manager', 'entry']) assert.equal(canAccessPageId(role, null, 'cover-collections'), true);
  for (const role of ['cashier', 'captain']) assert.equal(canAccessPageId(role, null, 'cover-collections'), false);
});

test('custom access can separate collections from issuance and respects explicit restrictions', () => {
  assert.deepEqual(normalizePermissions(['cover-collections', 'cover-collections', 'unknown']), ['cover-collections']);
  assert.equal(canAccessPageId('cashier', ['cover-collections'], 'cover-collections'), true);
  assert.equal(canAccessPageId('cashier', ['cover-collections'], 'issue'), false);
  assert.equal(canAccessPageId('entry', ['issue'], 'cover-collections'), false);
  assert.equal(canAccessPageId('host', [], 'cover-collections'), true);
});

test('collections route is distinct from existing Cover and Issue Cover pages', () => {
  assert.equal(pageIdForPath('/admin/cover-collections'), 'cover-collections');
  assert.equal(pageIdForPath('/admin/cover-collections/'), 'cover-collections');
  assert.equal(pageIdForPath('/admin/cover'), 'cover');
  assert.equal(pageIdForPath('/admin/issue'), 'issue');
});

test('collection page grants only its exact read endpoints, not other wallet actions', () => {
  for (const endpoint of ['collections', 'refunds']) {
    assert.deepEqual(apiPageIds(`/api/wallets/${endpoint}`), ['cover-collections']);
    assert.deepEqual(apiPageIds(`/api/wallets/${endpoint}?eventId=sample`), ['cover-collections']);
  }
  for (const pathname of ['/api/wallets', '/api/wallets/issue', '/api/wallets/sample', '/api/wallets/refunds/other', '/api/wallets/collections-extra', '/api/whatsapp/wallet-pass/sample']) {
    assert.deepEqual(apiPageIds(pathname), []);
  }
});
