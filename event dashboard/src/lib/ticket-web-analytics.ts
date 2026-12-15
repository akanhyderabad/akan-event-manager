import { getDb } from './db';
import { getRazorpayConfig } from './razorpay';
import { saleConfig, SaleError } from './ticket-sales';
import type { SaleLine } from './ticket-sales-types';

const DAY = 86400000;
const IST = 19800000;
const kinds = ['page_view', 'cart_open', 'checkout_open'] as const;
type Kind = typeof kinds[number];
export type WebDay = { date: string; pageVisits: number; homeVisits: number; eventVisits: number; cartVisits: number; checkoutVisits: number; paidBookings: number; guests: number; collectedPaise: number; refundedPaise: number; netPaise: number };
export type AbandonedCart = {
  id: string; name: string; phone: string; email: string; submittedAt: number;
  attempts: number; pax: number; totalPaise: number; paymentStarted: boolean;
  items: { name: string; quantity: number }[];
};
export type WebAnalytics = {
  from: string; to: string; startedAt: number; updatedAt: number;
  totals: Omit<WebDay, 'date'>; days: WebDay[];
  cartOnlyVisits: number; abandoned: AbandonedCart[];
};
const dateKey = (time: number) => new Date(time + IST).toISOString().slice(0, 10);
const emptyDay = (date: string): WebDay => ({ date, pageVisits: 0, homeVisits: 0, eventVisits: 0, cartVisits: 0, checkoutVisits: 0, paidBookings: 0, guests: 0, collectedPaise: 0, refundedPaise: 0, netPaise: 0 });

// Each page load receives a random ID. No cookies, contact details, IPs, URLs or referrers are stored.
export function recordWebVisit(input: unknown) {
  if (!input || typeof input !== 'object') throw new SaleError('Invalid visit.');
  const { visitId, page, kind } = input as Record<string, unknown>;
  if (typeof visitId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(visitId) ||
      !['home', 'new-year'].includes(String(page)) || !kinds.includes(kind as Kind) ||
      (page === 'home' && kind !== 'page_view')) throw new SaleError('Invalid visit.');
  if (!saleConfig().published || getRazorpayConfig().mode !== 'live') return;
  const db = getDb(); const now = Date.now();
  db.transaction(() => {
    // A cart/checkout implies a page visit. UPSERT handles network reordering and repeat clicks.
    const insert = db.prepare('INSERT OR IGNORE INTO ticket_web_visits (visit_id, page, kind, created_at) VALUES (?, ?, ?, ?)');
    insert.run(visitId, page, 'page_view', now);
    if (kind === 'checkout_open') insert.run(visitId, page, 'cart_open', now);
    if (kind !== 'page_view') insert.run(visitId, page, kind, now);
  })();
}

function midnight(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new SaleError('Choose valid dates.');
  const time = Date.parse(`${value}T00:00:00+05:30`);
  if (!Number.isFinite(time) || dateKey(time) !== value) throw new SaleError('Choose valid dates.');
  return time;
}
// Only a validated Pay submission creates a ticket_sale_order. Never infer an
// identity from a visit, or expose a checkout token or gateway ID in this report.
function abandonedCarts(start: number, end: number, now: number): AbandonedCart[] {
  // Evaluate payment/hold exclusions across ALL dates before filtering the
  // latest submission. A later retry or a late capture can change a past report.
  const rows = getDb().prepare(`
    WITH attempts AS (
      SELECT id, created_at,
        ROW_NUMBER() OVER (PARTITION BY event_id, phone ORDER BY created_at DESC, rowid DESC) AS latest,
        COUNT(*) OVER customer AS attempts,
        MAX(CASE WHEN paid_at IS NOT NULL OR gateway_payment_id IS NOT NULL
          OR status NOT IN ('expired','pending','creating') OR expires_at > @now
          THEN 1 ELSE 0 END) OVER customer AS excluded
      FROM ticket_sale_orders WHERE mode = 'live'
      WINDOW customer AS (PARTITION BY event_id, phone)
    )
    SELECT o.id, o.name, o.phone, o.email, o.created_at AS submittedAt, a.attempts,
           o.lines_json, o.pax, o.total_paise AS totalPaise, o.gateway_order_id IS NOT NULL AS paymentStarted
    FROM attempts a JOIN ticket_sale_orders o ON o.id = a.id
    WHERE a.latest = 1 AND a.excluded = 0 AND a.created_at >= @start AND a.created_at < @end
    ORDER BY a.created_at DESC, o.id
  `).all({ start, end, now }) as (Omit<AbandonedCart, 'items' | 'paymentStarted'> & { lines_json: string; paymentStarted: number })[];
  return rows.map(({ lines_json, paymentStarted, ...cart }) => ({
    ...cart, paymentStarted: Boolean(paymentStarted),
    items: (JSON.parse(lines_json) as SaleLine[]).map(({ name, quantity }) => ({ name, quantity })),
  }));
}

export function webAnalytics(from?: string | null, to?: string | null): WebAnalytics {
  const now = Date.now(); const endDate = to || dateKey(now); const startDate = from || dateKey(now - 6 * DAY);
  const start = midnight(startDate); const end = midnight(endDate) + DAY;
  if (end <= start || end - start > 366 * DAY || midnight(endDate) > midnight(dateKey(now))) throw new SaleError('Choose a date range of up to 366 days, ending today or earlier.');
  const db = getDb(); const days = new Map<string, WebDay>();
  for (let time = start; time < end; time += DAY) { const key = dateKey(time); days.set(key, emptyDay(key)); }
  const visits = db.prepare(`SELECT date((created_at + 19800000) / 1000, 'unixepoch') AS day, page, kind, COUNT(*) AS count
    FROM ticket_web_visits WHERE created_at >= ? AND created_at < ? GROUP BY day, page, kind`).all(start, end) as { day: string; page: string; kind: Kind; count: number }[];
  for (const row of visits) {
    const day = days.get(row.day)!;
    if (row.kind === 'page_view') { day.pageVisits += row.count; if (row.page === 'home') day.homeVisits += row.count; else day.eventVisits += row.count; }
    else if (row.kind === 'cart_open') day.cartVisits += row.count;
    else day.checkoutVisits += row.count;
  }
  // Payment callbacks/refreshes cannot inflate bookings. Sum immutable, discounted captured order amounts.
  // Refunded orders stay in paid bookings; refunds below refer to those bookings, regardless of refund date.
  const bookings = db.prepare(`SELECT date((paid_at + 19800000) / 1000, 'unixepoch') AS day, COUNT(*) AS count,
    SUM(pax) AS guests, SUM(total_paise) AS collected,
    SUM(CASE WHEN status = 'refunded' THEN total_paise ELSE 0 END) AS refunded
    FROM ticket_sale_orders WHERE mode = 'live' AND status IN ('confirmed', 'refunded') AND paid_at >= ? AND paid_at < ?
    GROUP BY day`).all(start, end) as { day: string; count: number; guests: number; collected: number; refunded: number }[];
  for (const row of bookings) Object.assign(days.get(row.day)!, { paidBookings: row.count, guests: row.guests, collectedPaise: row.collected, refundedPaise: row.refunded, netPaise: row.collected - row.refunded });
  const { date: _date, ...totals } = emptyDay('');
  for (const day of days.values()) for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += day[key];
  const meta = db.prepare('SELECT started_at FROM ticket_web_analytics_meta WHERE id = 1').get() as { started_at: number };
  // Match checkout on the same page load, even across midnight. Leave recent
  // opens out of the drop-off count while the visitor may still be choosing.
  const { cartOnlyVisits } = db.prepare(`SELECT COUNT(*) AS cartOnlyVisits FROM ticket_web_visits cart
    WHERE cart.page = 'new-year' AND cart.kind = 'cart_open'
      AND cart.created_at >= ? AND cart.created_at < ? AND cart.created_at <= ?
      AND NOT EXISTS (SELECT 1 FROM ticket_web_visits checkout WHERE checkout.visit_id = cart.visit_id
        AND checkout.page = cart.page AND checkout.kind = 'checkout_open')`)
    .get(start, end, now - 30 * 60000) as { cartOnlyVisits: number };
  return { from: startDate, to: endDate, startedAt: meta.started_at, updatedAt: now, totals,
    days: [...days.values()].reverse(), cartOnlyVisits, abandoned: abandonedCarts(start, end, now) };
}
