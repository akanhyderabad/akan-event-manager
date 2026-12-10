const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const loaded = new Module(__filename);
loaded._compile(ts.transpileModule(fs.readFileSync('lib/ticket-event-seo.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, __filename);
const { upcomingTicketEvent, ticketEventStructuredData, serializeEventJsonLd } = loaded.exports;
const catalog = { title: 'NYE Revelry', artist: 'Ram Miryala Live', description: 'Live music at Akan', startsAt: '2026-12-31T21:00:00+05:30', mode: 'live', salesOpen: true, taxMode: 'inclusive', products: [{name:'Standing', pricePaise:399900, available:2, pricePhases:[{pricePaise:999900}]},{name:'Table',pricePaise:3900000,available:0}] };
test('only future live campaigns appear in the calendar', () => {
  const now=Date.parse('2026-12-10T12:00:00+05:30');
  assert.equal(upcomingTicketEvent({...catalog,mode:'test'},now),null);
  assert.equal(upcomingTicketEvent({...catalog,startsAt:'invalid'},now),null);
  assert.equal(upcomingTicketEvent(catalog,Date.parse(catalog.startsAt)),null);
  const preview=upcomingTicketEvent(catalog,now);
  assert.match(preview.dateLabel,/31 December 2026/);
  assert.match(preview.dateLabel,/9:00 pm IST/);
  assert.equal(preview.products,undefined);
});
test('markup uses current package prices and actual availability, never future tiers', () => {
  const data=ticketEventStructuredData(catalog);
  assert.equal(data.startDate,catalog.startsAt);
  assert.equal(data['@type'],'MusicEvent');
  assert.equal(data.performer.name,'Ram Miryala');
  assert.deepEqual(data.offers.map(x=>x.price),[3999,39000]);
  assert.equal(data.offers[0].availability,'https://schema.org/InStock');
  assert.equal(data.offers[1].availability,'https://schema.org/SoldOut');
  assert.equal(data.endDate,undefined);
});
test('test campaigns and unconfirmed checkout prices are not advertised in markup', () => {
  assert.equal(ticketEventStructuredData({...catalog,mode:'test'}),null);
  assert.equal(ticketEventStructuredData({...catalog,salesOpen:false}).offers,undefined);
  assert.equal(ticketEventStructuredData({...catalog,taxMode:'exclusive'}).offers,undefined);
});
test('admin-entered text cannot break out of the JSON-LD script', () => {
  const text='</script><script>alert(1)</script>';
  const serialized=serializeEventJsonLd({name:text});
  assert.equal(serialized.includes('<'),false);
  assert.equal(JSON.parse(serialized).name,text);
});
