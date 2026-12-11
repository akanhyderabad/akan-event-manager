const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const filename = path.resolve(__dirname, '../src/lib/issue-event-selection.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
vm.compileFunction(compiled, ['exports'], { filename })(loaded.exports);
const { defaultIssueEventId: choose } = loaded.exports;
const event = (id, date, status = 'live') => ({ id, event_date: date, status });
const now = new Date('2026-12-11T14:00:00Z');

test('today wins over a later live NYE event regardless of input order', () => {
  const events = [event('nye', '2026-12-31'), event('today', '2026-12-11'), event('past', '2026-12-10')];
  assert.equal(choose(events, '', now), 'today');
  assert.equal(choose([...events].reverse(), '', now), 'today');
  assert.equal(events[0].id, 'nye');
});

test('next upcoming date wins when there is no event today', () => {
  assert.equal(choose([event('nye', '2026-12-31'), event('next', '2026-12-13'), event('past', '2026-12-10')], '', now), 'next');
});

test('most recent past date is the fallback when every event has passed', () => {
  assert.equal(choose([event('older', '2026-11-01'), event('recent', '2026-12-10')], '', now), 'recent');
});

test('venue midnight is respected even while the UTC date is still yesterday', () => {
  const events = [event('eleventh', '2026-12-11'), event('twelfth', '2026-12-12')];
  assert.equal(choose(events, '', new Date('2026-12-11T18:29:59Z')), 'eleventh');
  assert.equal(choose(events, '', new Date('2026-12-11T18:30:00Z')), 'twelfth');
});

test('explicit event links and existing selections remain selected', () => {
  const events = [event('today', '2026-12-11'), event('nye', '2026-12-31'), event('closed', '2026-12-10', 'closed')];
  assert.equal(choose(events, 'nye', now), 'nye');
  assert.equal(choose(events, 'closed', now), 'closed');
  assert.equal(choose(events, 'missing', now), 'today');
});

test('live events take precedence over drafts or closed events', () => {
  assert.equal(choose([event('draft', '2026-12-11', 'draft'), event('closed', '2026-12-11', 'closed'), event('live', '2026-12-12')], '', now), 'live');
});

test('without live events the nearest date remains available; empty lists are safe', () => {
  assert.equal(choose([event('far', '2026-12-31', 'draft'), event('near', '2026-12-11', 'draft')], '', now), 'near');
  assert.equal(choose([], '', now), '');
});
