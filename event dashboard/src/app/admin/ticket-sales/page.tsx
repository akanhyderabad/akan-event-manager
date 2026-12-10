'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SaleConfig, SaleLine, SaleSnapshot } from '@/lib/ticket-sales-types';
import type { TicketWhatsAppStatus } from '@/lib/ticket-whatsapp';
import { TicketWebAnalytics } from '@/components/TicketWebAnalytics';
import { TicketCoupons } from '@/components/TicketCoupons';
import { TicketQrScanner } from '@/components/TicketQrScanner';
import { extractTicketToken } from '@/lib/ticket-qr';
import { ticketCheckInWindow } from '@/lib/ticket-checkin';
import './ticket-sales.css';

type Booking = { discountPaise?: number; coupon?: { code: string; amountPaise: number } | null; whatsapp: TicketWhatsAppStatus; id: string; status: string; name: string; phone: string; email: string; lines: SaleLine[]; event: SaleSnapshot; totalPaise: number; pax: number; checkedInPax: number; mode: string; paidAt: number | null; paymentId: string | null; refund?: { method: string; reference: string; reason: string } | null };
type Data = { config: SaleConfig; issues: string[]; usage: Record<string, number>; orders: Booking[]; events: { id: string; name: string; status: string }[]; totals: { mode: string; collected: number; refunded: number; net: number; confirmedPax: number; attention: number }[] };
const money = (p: number) => `₹${(p / 100).toLocaleString('en-IN')}`;
async function api(body?: unknown) {
  const response = await fetch('/api/ticket-sales/admin', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const data = await response.json(); if (!response.ok || !data.ok) throw new Error(data.message || 'Request failed.'); return data;
}
export default function TicketSalesPage() {
  const [data, setData] = useState<Data | null>(null); const [config, setConfig] = useState<SaleConfig | null>(null);
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false); const [tab, setTab] = useState<'setup' | 'bookings' | 'coupons' | 'analytics'>('setup');
  const [search, setSearch] = useState(''); const [selected, setSelected] = useState<Booking | null>(null); const [pax, setPax] = useState(1);
  const [checkedInterakt, setCheckedInterakt] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const selectedPanel = useRef<HTMLElement>(null);
  const [refund, setRefund] = useState({ method: 'upi', reference: '', reason: '', paid: false });
  const acting = useRef(false);
  const checkinRequest = useRef<{ fingerprint: string; id: string } | null>(null);
  const refresh = useCallback(async () => { const d = await api(); setData(d); setConfig(d.config); setSelected(current => current ? d.orders.find((o: Booking) => o.id === current.id) || current : null); }, []);
  const lookupTicket = useCallback(async (token: string) => {
    setScannerOpen(false); setTab('bookings'); setSelected(null); setMessage(''); setLookingUp(true);
    setPax(1); setCheckedInterakt(false); checkinRequest.current = null;
    setRefund({ method: 'upi', reference: '', reason: '', paid: false });
    try {
      if (!extractTicketToken(token)) throw new Error('This is not a valid admission ticket QR.');
      const result = await api({ action: 'lookup', token }); setSelected(result.booking);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not open this booking. Please scan again.'); }
    finally { setLookingUp(false); }
  }, []);
  useEffect(() => { void refresh().catch(e => setMessage(e.message));
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'analytics') setTab('analytics');
    const ticket = params.get('ticket');
    if (ticket) { void lookupTicket(ticket); window.history.replaceState({}, '', window.location.pathname); }
  }, [refresh, lookupTicket]);
  const selectedId = selected?.id;
  useEffect(() => {
    if (!selectedId) return;
    selectedPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    selectedPanel.current?.focus({ preventScroll: true });
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [selectedId]);
  async function act(body: unknown, success: string | ((booking: Booking) => string)) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true); setMessage('');
    try {
      const d = await api(body);
      if (d.booking) {
        setSelected(d.booking);
        setData(current => current ? { ...current, orders: current.orders.map(o => o.id === d.booking.id ? d.booking : o) } : current);
      }
      checkinRequest.current = null;
      const notice = typeof success === 'function' ? success(d.booking) : success;
      setMessage(notice); setCheckedInterakt(false);
      try { await refresh(); }
      catch { setMessage(`${notice} The latest action was saved, but the full list could not be refreshed. Refresh the page to reload it.`); }
    }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Request failed.'); } finally { setBusy(false); acting.current = false; }
  }
  function checkin(id: string) {
    if (!selected || selected.id !== id) return;
    const window = ticketCheckInWindow(selected.event);
    if (window.state !== 'open') { setNow(Date.now()); setMessage(window.message); return; }
    if (!Number.isSafeInteger(pax) || pax < 1 || pax > selected.pax - selected.checkedInPax) { setMessage('Enter a whole number of guests, up to the remaining guest count.'); return; }
    const fingerprint = `${id}:${pax}`;
    if (checkinRequest.current?.fingerprint !== fingerprint) checkinRequest.current = { fingerprint, id: crypto.randomUUID() };
    void act({ action: 'checkin', id, pax, requestId: checkinRequest.current.id }, b => `${pax} ${pax === 1 ? 'guest' : 'guests'} checked in. ${b.checkedInPax}/${b.pax} guests have arrived.`);
  }
  if (!data || !config) return <main className="ticket-admin"><h1>New Year Ticket Sales</h1><p role="status">{message || 'Loading…'}</p></main>;
  function field(key: keyof SaleConfig, value: unknown) { setConfig(c => c ? { ...c, [key]: value } : c); }
  const orders = data.orders.filter(o => `${o.id} ${o.name} ${o.phone} ${o.status}`.toLowerCase().includes(search.toLowerCase()));
  const live = data.totals.find(t => t.mode === 'live')!; const test = data.totals.find(t => t.mode === 'test')!;
  const checkinWindow = selected ? ticketCheckInWindow(selected.event, now) : null;
  const remaining = selected ? selected.pax - selected.checkedInPax : 0;
  const checkinAllowed = selected?.status === 'confirmed' && selected.mode === 'live' && remaining > 0 && checkinWindow?.state === 'open';
  const validPax = Number.isSafeInteger(pax) && pax >= 1 && pax <= remaining;
  return <main className="ticket-admin">
    <header><div><p className="eyebrow">31 December 2026 · Welcome 2027</p><h1>New Year Ticket Sales</h1><p>Full payment at booking. Tickets and table packages have their own inventory.</p></div><a href="/admin/settings/razorpay">Razorpay settings ↗</a></header>
    <div className="sale-stats">{[['Collected', money(live.collected)], ['Refunded', money(live.refunded)], ['Net collected', money(live.net)], ['Confirmed guests', live.confirmedPax], ['Needs attention', live.attention]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    {(test.collected > 0 || test.attention > 0) && <p>Test payments: {money(test.collected)} · {test.confirmedPax} test guests. Excluded from live totals.</p>}
    <nav><button aria-pressed={tab === 'analytics'} onClick={() => { setTab('analytics'); setSelected(null); setMessage(''); }}>Analytics</button><button onClick={() => setTab('setup')} aria-pressed={tab === 'setup'}>Event & pricing</button><button onClick={() => setTab('bookings')} aria-pressed={tab === 'bookings'}>Bookings & check-in ({data.orders.length})</button><button disabled={busy} aria-pressed={tab === 'coupons'} onClick={() => { setTab('coupons'); setSelected(null); setMessage(''); }}>Discount coupons</button><button className="primary" disabled={busy || lookingUp} onClick={() => { setTab('bookings'); setSelected(null); setMessage(''); setScannerOpen(true); }}>Scan booking QR</button></nav>
    {lookingUp && <p role="status">Opening booking…</p>}
    {scannerOpen && <TicketQrScanner onDetected={token => void lookupTicket(token)} onClose={() => setScannerOpen(false)} />}
    {message && !selected && <p className="sale-message" role="status">{message}</p>}
    {tab === 'analytics' ? <TicketWebAnalytics /> : tab === 'coupons' ? <TicketCoupons /> : tab === 'setup' ? <form onSubmit={e => { e.preventDefault(); void act({ action: 'save', config }, 'Settings saved. Existing bookings keep their original price and terms.'); }}>
      <section><h2>Promotion & sales</h2><p>Draft rates are from the main Ram Miryala sheet. Review them before publishing. Phase changes are manual; table prices stay fixed.</p>
        <div className="sale-fields"><label>Linked event<select value={config.eventId} onChange={e => field('eventId', e.target.value)}><option value="">Choose the 31 December event</option>{data.events.map(e => <option key={e.id} value={e.id}>{e.name} ({e.status})</option>)}</select></label>
        <label>Active ticket phase<select value={config.activeTier} onChange={e => field('activeTier', e.target.value)}><option value="early">Early bird</option><option value="phase1">Phase 1</option><option value="phase2">Phase 2</option></select></label>
        {(['title','artist','venue','supportPhone'] as const).map(key => <label key={key}>{({ title: 'Event title', artist: 'Artist', venue: 'Venue', supportPhone: 'Support phone (e.g. +91…)' })[key]}<input value={config[key]} onChange={e => field(key, e.target.value)} /></label>)}
        {(['startsAt','endsAt'] as const).map(key => <label key={key}>{key === 'startsAt' ? 'Starts' : 'Ends'} (India time)<input type="datetime-local" value={config[key] && Number.isFinite(Date.parse(config[key])) ? new Date(Date.parse(config[key]) + 19800000).toISOString().slice(0,16) : ''} onChange={e => field(key, e.target.value ? `${e.target.value}:00+05:30` : '')} /></label>)}
        </div><label>Event introduction<textarea value={config.description} onChange={e => field('description', e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={config.published} onChange={e => field('published', e.target.checked)} /> Publish promotion page and show prices</label>
        <label className="check"><input type="checkbox" checked={config.salesOpen} onChange={e => field('salesOpen', e.target.checked)} /> Open ticket sales</label>
        <p>Public booking page: <a target="_blank" rel="noreferrer" href="https://events.akanhyd.com/new-year-2026">events.akanhyd.com/new-year-2026 ↗</a>. It appears after publishing. Open sales only after a successful Razorpay test payment and webhook confirmation.</p>
        {data.issues.length > 0 && <aside><strong>Before opening sales</strong><ul>{data.issues.map(i => <li key={i}>{i}</li>)}</ul></aside>}
      </section>
      <section><h2>Prices & inventory</h2><p>Quantity means packages: a Couple package admits 2 guests. Held and sold packages cannot be removed from inventory.</p>
      <div className="sale-table-wrap"><table><thead><tr><th>Category</th><th>Phase</th><th>Price (₹)</th><th>Total packages</th><th>Sold / held</th></tr></thead><tbody>{config.products.flatMap((p, pi) => p.tiers.map((t, ti) => <tr key={`${p.id}-${t.id}`}><td>{p.name}<small>{p.pax} guests{p.chairs !== null ? ` · ${p.chairs} chairs` : ''}</small></td><td>{t.label}</td><td><input aria-label={`${p.name} ${t.label} price`} type="number" min="1" step="0.01" required value={t.pricePaise / 100} onChange={e => { const products = structuredClone(config.products); products[pi].tiers[ti].pricePaise = Math.round(Number(e.target.value) * 100); field('products', products); }} /></td><td><input aria-label={`${p.name} ${t.label} inventory`} type="number" min={data.usage[`${p.id}/${t.id}`] || 0} step="1" required value={t.capacity} onChange={e => { const products = structuredClone(config.products); products[pi].tiers[ti].capacity = Number(e.target.value); field('products', products); }} /></td><td>{data.usage[`${p.id}/${t.id}`] || 0}</td></tr>))}</tbody></table></div>
      </section>
      <section><h2>Inclusions, taxes & policies</h2><div className="sale-fields"><label>Tax treatment<select value={config.taxMode} onChange={e => field('taxMode', e.target.value)}><option value="unconfirmed">Not confirmed</option><option value="inclusive">Prices include taxes</option><option value="exclusive">Add tax to prices</option></select></label><label>Tax rate (%)<input type="number" min="0" max="100" step="0.01" value={config.taxPercent} onChange={e => field('taxPercent', Number(e.target.value))} /></label></div>
        {(['inclusions','terms','cancellationPolicy'] as const).map(key => <label key={key}>{({ inclusions: 'Food, drink & package inclusions', terms: 'Entry terms & age requirements', cancellationPolicy: 'Cancellation & refund policy' })[key]}<textarea rows={4} value={config[key]} onChange={e => field(key, e.target.value)} /></label>)}
      </section><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
    </form> : <section><h2>Bookings & check-in</h2><p>Use Scan booking QR above to open the guest’s admission pass, or find the guest below. Check-in is available from four hours before the event.</p><input aria-label="Find booking" placeholder="Name, phone, booking ID or status" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="sale-table-wrap"><table><thead><tr><th>Guest</th><th>Packages</th><th>Paid</th><th>Status</th><th>WhatsApp</th><th>Guests in</th><th /></tr></thead><tbody>{orders.map(o => <tr key={o.id}><td>{o.name}<small>{o.phone}<br />{o.id}{o.mode === 'test' ? ' · TEST' : ''}</small></td><td>{o.lines.map(l => `${l.quantity} × ${l.name}`).join(', ')}</td><td>{o.paidAt ? money(o.totalPaise) : 'Awaiting payment'}</td><td>{o.status}</td><td>{o.whatsapp.state.replaceAll("_", " ")}</td><td>{o.checkedInPax}/{o.pax}</td><td><button disabled={busy} onClick={() => { setSelected(o); setMessage(''); setPax(1); checkinRequest.current = null; setCheckedInterakt(false); setRefund({ method: 'upi', reference: '', reason: '', paid: false }); }}>View</button></td></tr>)}</tbody></table></div>
    </section>}
    {selected && <section ref={selectedPanel} tabIndex={-1} className="sale-selected"><button className="close" onClick={() => setSelected(null)}>Close</button><h2>{selected.name}</h2><p>{selected.id} · {selected.status} {selected.mode === 'test' ? '· TEST' : ''}</p><p>{selected.phone} · {selected.email}</p><ul>{selected.lines.map(l => <li key={l.productId}>{l.quantity} × {l.name} · {l.quantity * l.pax} guests · {money(l.quantity * l.pricePaise)}</li>)}</ul><p>{selected.paidAt ? `Paid ${money(selected.totalPaise)} · ${selected.paymentId}` : 'Payment pending'} · {selected.checkedInPax}/{selected.pax} guests checked in</p>
      {selected.coupon && <p>Discount ({selected.coupon.code}): −{money(selected.discountPaise || selected.coupon.amountPaise)}</p>}
      {selected.status === 'confirmed' && <p><a href={`/api/ticket-sales/admin/pass/${selected.id}`} rel="noreferrer">Download guest QR pass ↓</a></p>}
      {selected.status === 'confirmed' && selected.mode === 'live' && <div className="sale-whatsapp">
        <h3>WhatsApp ticket</h3>
        <p>Send the QR ticket PDF to <strong>{selected.phone}</strong>.</p>
        <p role="status">{({ not_sent: 'Not sent', queued: 'Queued for sending', sending: 'Sending…', accepted: 'Accepted by Interakt. Delivery can be checked in Interakt.', failed: 'Send failed', uncertain: 'Send status uncertain', cancelled: 'Sending cancelled' })[selected.whatsapp.state]}</p>
        {selected.whatsapp.error && <p>{selected.whatsapp.error}</p>}
        {['accepted', 'uncertain'].includes(selected.whatsapp.state) && <label className="check"><input type="checkbox" checked={checkedInterakt} onChange={e => setCheckedInterakt(e.target.checked)} /> I checked Interakt and want to send another copy.</label>}
        <div className="sale-inline"><button disabled={busy || ['queued', 'sending'].includes(selected.whatsapp.state) || (['accepted', 'uncertain'].includes(selected.whatsapp.state) && !checkedInterakt)} onClick={() => void act({ action: 'whatsapp', id: selected.id, revision: selected.whatsapp.revision, checkedInterakt }, 'WhatsApp request checked. See its status below.')}>{selected.whatsapp.revision ? 'Resend WhatsApp ticket' : 'Send WhatsApp ticket'}</button>
        <button disabled={busy} onClick={() => void refresh().catch(e => setMessage(e.message))}>Refresh status</button></div>
      </div>}
      {selected.status === 'attention'  && <aside>Payment received after availability or event validity changed. No pass was issued. Contact the guest and arrange a refund, then record it below.</aside>}
      {selected.status === 'confirmed' && <div className="sale-checkin">
        <h3>Guest check-in</h3>
        <p id="checkin-availability" className={checkinAllowed ? '' : 'sale-message'}>{selected.mode !== 'live' ? 'Test tickets cannot be used for entry.' : remaining <= 0 ? 'All guests on this booking are checked in.' : checkinWindow?.message}</p>
        <div className="sale-inline"><label>Guests arriving<input type="number" min="1" max={Math.max(1, remaining)} step="1" disabled={busy || !checkinAllowed} value={pax} onChange={e => setPax(Number(e.target.value))} /></label><button aria-describedby="checkin-availability" disabled={busy || !checkinAllowed || !validPax} onClick={() => checkin(selected.id)}>{remaining <= 0 ? 'All guests checked in' : checkinWindow?.state === 'before' ? 'Check-in not open yet' : 'Check in guests'}</button></div>
        {checkinAllowed && !validPax && <p role="alert">Enter a whole number from 1 to {remaining}.</p>}
      </div>}
      {message && <p className="sale-message" role="status">{message}</p>}
      {['confirmed','attention'].includes(selected.status) && selected.checkedInPax === 0 && <details><summary>Record a full refund already paid</summary><p>This records money you have already returned and invalidates the pass. It does not send a Razorpay refund.</p><div className="sale-fields"><label>Refund method<select value={refund.method} onChange={e => setRefund({ ...refund, method: e.target.value })}>{['upi','cash','card','bank','razorpay'].map(v => <option key={v}>{v}</option>)}</select></label><label>Refund reference<input value={refund.reference} onChange={e => setRefund({ ...refund, reference: e.target.value })} /></label></div><label>Reason<input value={refund.reason} onChange={e => setRefund({ ...refund, reason: e.target.value })} /></label><label className="check"><input type="checkbox" checked={refund.paid} onChange={e => setRefund({ ...refund, paid: e.target.checked })} /> I have returned {money(selected.totalPaise)} to this guest.</label><button disabled={busy || !refund.paid} onClick={() => void act({ action: 'refund', id: selected.id, ...refund }, 'Full refund recorded; pass invalidated.')}>Record full refund</button></details>}
      {selected.refund && <p>Refund: {selected.refund.method} · {selected.refund.reference} · {selected.refund.reason}</p>}
    </section>}
  </main>;
}
