"use client";
import { useEffect, useState } from 'react';
import type { WebAnalytics } from '@/lib/ticket-web-analytics';
const DAY = 86400000;
const indiaDate = (time: number) => new Date(time + 19800000).toISOString().slice(0, 10);
const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const count = (value: number) => value.toLocaleString('en-IN');
const stamp = (time: number) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(time);

function AbandonedCarts({ report }: { report: WebAnalytics }) {
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(10);
  const carts = report.abandoned;
  const query = search.trim().toLowerCase();
  const phoneQuery = query.replace(/[\s()+-]/g, '');
  const matching = carts.filter(cart =>
    [cart.name, cart.email, cart.id].some(field => field.toLowerCase().includes(query)) ||
    (phoneQuery && cart.phone.includes(phoneQuery)));
  const value = carts.reduce((sum, cart) => sum + cart.totalPaise, 0);
  return <div className="sale-abandoned">
    <h3>Abandoned carts</h3>
    <p>Only guests who submitted their details by tapping Pay appear here. Cart and checkout visits stay anonymous.</p>
    <div className="sale-stats analytics-stats">
      <div><span>Cart only</span><strong>{count(report.cartOnlyVisits)}</strong><small>Visits without checkout after 30 minutes</small></div>
      <div><span>Unpaid contacts</span><strong>{count(carts.length)}</strong><small>One per phone number and event</small></div>
      <div><span>Guests</span><strong>{count(carts.reduce((sum, cart) => sum + cart.pax, 0))}</strong><small>Across these unpaid carts</small></div>
      <div><span>Unpaid value</span><strong>{money(value)}</strong><small>Latest cart totals after discounts</small></div>
    </div>
    <p>Dates apply to the latest Pay submission. We group repeat attempts and exclude active holds and anyone with a recorded payment for the event, even outside these dates.</p>
    {carts.length === 0 ? <p className="cart-empty">No abandoned checkouts with guest details for these dates.</p> : <>
      <label>Find a guest
        <input type="search" placeholder="Name, phone, email or booking ID" value={search}
          onChange={event => { setSearch(event.target.value); setLimit(10); }} />
      </label>
      <div role="status"><small>{matching.length ? `Showing ${Math.min(limit, matching.length)} of ${matching.length} unpaid contacts` : 'No matching contacts.'}</small></div>
      {matching.length > 0 && <div className="sale-table-wrap">
        <table>
          <caption className="sr-only">Unpaid New Year checkouts by latest submission</caption>
          <thead><tr>{['Guest', 'Last attempt (IST)', 'Selection', 'Unpaid value', 'Payment status'].map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
          <tbody>{matching.slice(0, limit).map(cart => <tr key={cart.id}>
            <th scope="row"><strong>{cart.name}</strong><a href={`tel:${cart.phone}`}>{cart.phone}</a><small>{cart.email}</small></th>
            <td>{stamp(cart.submittedAt)}<small>{count(cart.attempts)} {cart.attempts === 1 ? 'attempt' : 'attempts'} overall</small></td>
            <td>{cart.items.map((item, index) => <div key={index}>{item.quantity} × {item.name}</div>)}<small>{cart.pax} {cart.pax === 1 ? 'guest' : 'guests'}</small></td>
            <td><strong>{money(cart.totalPaise)}</strong></td>
            <td>{cart.paymentStarted ? 'Hold expired' : 'Payment did not start'}<small>{cart.id}</small></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {matching.length > limit && <button type="button" onClick={() => setLimit(n => n + 10)}>Show more contacts</button>}
    </>}
  </div>;
}

export function TicketWebAnalytics() {
  const [range, setRange] = useState(() => ({ from: indiaDate(Date.now() - 6 * DAY), to: indiaDate(Date.now()) }));
  const [draft, setDraft] = useState(range);
  const [report, setReport] = useState<WebAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    setLoading(true); setError('');
    void (async () => {
      try {
        const response = await fetch(`/api/ticket-sales/analytics?${new URLSearchParams(range)}`, { cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.message || 'Unable to load analytics.');
        if (active) setReport(data);
      } catch (e) { if (active) setError(e instanceof Error ? e.message : 'Unable to load analytics.'); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; controller.abort(); };
  }, [range, refresh]);
  function preset(days: number) { const next = { from: indiaDate(Date.now() - (days - 1) * DAY), to: indiaDate(Date.now()) }; setDraft(next); setRange(next); }
  const current = report && report.from === range.from && report.to === range.to ? report : null;
  return <section className="sale-web-analytics" aria-busy={loading}>
    <h2>Website & New Year bookings</h2>
    <p>See visits to the events homepage and New Year page, then New Year cart activity and paid bookings. All dates use India time.</p>
    <div className="sale-inline">{[[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days']] .map(([days, label]) => <button key={days} type="button" onClick={() => preset(Number(days))}>{label}</button>)}<button type="button" disabled={loading} onClick={() => setRefresh(v => v + 1)}>Refresh analytics</button></div>
    <form className="sale-inline" onSubmit={e => { e.preventDefault(); setRange({ ...draft }); }}>
      <label>From<input type="date" required max={draft.to} value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label>
      <label>To<input type="date" required min={draft.from} max={indiaDate(Date.now())} value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label>
      <button type="submit">Apply dates</button>
    </form>
    {loading && <p role="status">Loading analytics…</p>}
    {error && <p role="alert" className="sale-message">{error}</p>}
    {current && <>
      <p>Showing {current.from} to {current.to} · Updated {stamp(current.updatedAt)} IST{loading || error ? ' · Previous result shown' : ''}</p>
      <div className="sale-stats analytics-stats">{[
        ['Page visits', count(current.totals.pageVisits), 'Homepage + New Year page'],
        ['Cart visits', count(current.totals.cartVisits), 'Opened tickets or tables'],
        ['Checkout visits', count(current.totals.checkoutVisits), 'Reached guest details'],
        ['Paid bookings', count(current.totals.paidBookings), 'Successful live bookings, including refunded'],
      ].map(([label, value, note]) => <div key={label}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>)}</div>
      <div className="sale-stats analytics-stats">{[
        ['Homepage visits', count(current.totals.homeVisits)], ['New Year page visits', count(current.totals.eventVisits)],
        ['Collected', money(current.totals.collectedPaise)], ['Net after refunds', money(current.totals.netPaise)],
      ].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <p>Refunds against these bookings: {money(current.totals.refundedPaise)}. Amounts include applied discounts. Unpaid, test and payments needing attention are excluded.</p>
      <AbandonedCarts key={current.from + current.to} report={current} />
      <aside>Visit tracking started {stamp(current.startedAt)} IST. Each cart and checkout counts once per page load. Visits can repeat for the same person and cannot be matched to guest details. Paid bookings use the payment date.</aside>
      <h3>Daily activity</h3>
      <div className="sale-table-wrap"><table><caption className="sr-only">Website visits and New Year paid bookings by India date</caption><thead><tr><th scope="col">Date (IST)</th><th scope="col">Homepage</th><th scope="col">New Year page</th><th scope="col">Cart</th><th scope="col">Checkout</th><th scope="col">Paid bookings</th><th scope="col">Collected</th><th scope="col">Net</th></tr></thead><tbody>{current.days.map(day => <tr key={day.date}><th scope="row">{day.date}</th>{[day.homeVisits, day.eventVisits, day.cartVisits, day.checkoutVisits, day.paidBookings].map((n, i) => <td key={i}>{count(n)}</td>)}<td>{money(day.collectedPaise)}</td><td>{money(day.netPaise)}</td></tr>)}</tbody></table></div>
    </>}
  </section>;
}
