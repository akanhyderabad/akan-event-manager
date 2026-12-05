const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const m = new Module(__filename);
m._compile(ts.transpileModule(fs.readFileSync('lib/event-seo.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, __filename);
const { hasStarted, eventStructuredData, eventStart, eventImage } = m.exports;
const event = { id: 'band-live', title: 'Band <live>', body: '<p>Live music</p>', kind: 'Live Band', event_date: '2026-11-29', start_time: '21:00', access_mode: 'public', artists: [] };
test('starts use India time and do not end at midnight', () => {
 assert.equal(eventStart(event), '2026-11-29T21:00:00+05:30');
 assert.equal(hasStarted(event, Date.parse('2026-11-29T20:59:00+05:30')), false);
 assert.equal(hasStarted(event, Date.parse('2026-11-29T21:01:00+05:30')), true);
 assert.equal(hasStarted(event, Date.parse('2026-11-30T00:30:00+05:30')), true);
 assert.equal(eventStructuredData(event).endDate, undefined);
});
test('date-only events remain upcoming through their date without inventing a time', () => {
 assert.equal(eventStart({...event,start_time:undefined}), '2026-11-29');
 assert.equal(hasStarted({...event,start_time:undefined}, Date.parse('2026-11-29T23:00:00+05:30')), false);
});
test('restricted events never receive event markup and offers are not fabricated', () => {
 assert.equal(eventStructuredData({...event,access_mode:'invite_link'}), null);
 assert.equal(eventStructuredData({...event,access_mode:'phone_list'}), null);
 const schema=eventStructuredData(event);
 assert.equal(schema.description,'Live music');
 assert.equal(schema.offers,undefined);
 assert.equal(schema.performer,undefined);
 assert.equal(schema.eventStatus,undefined);
});
test('event posters have public crawlable URLs and unsafe images are excluded', () => {
 assert.equal(eventImage({...event,image:'data:image/jpeg;base64,YQ=='}),'https://events.akanhyd.com/event/band-live/poster');
 assert.equal(eventImage({...event,image:'javascript:alert(1)'}),undefined);
});
