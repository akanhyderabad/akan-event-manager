import { createHash, randomBytes } from 'crypto';
import { getDb } from './db';
import { enqueueTicketWhatsApp, ticketWhatsAppStatus } from './ticket-whatsapp';
import { getEvent } from './events';
import { logAudit } from './audit';
import { getRazorpayConfig } from './razorpay';
import { defaultSaleConfig, type SaleConfig, type SaleLine, type SaleOrder, type SaleSnapshot } from './ticket-sales-types';
import { ticketCheckInWindow } from './ticket-checkin';
import { couponDiscount, normalizeCouponCode, savedSaleDiscount } from './ticket-coupons';
import { SaleError } from './ticket-sales-error';
export { SaleError } from './ticket-sales-error';

const assert = (ok: unknown, message: string, status = 400): void => { if (!ok) throw new SaleError(message, status); };
const token = () => randomBytes(32).toString('hex');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export function saleConfig(): SaleConfig {
  const row = getDb().prepare('SELECT config_json FROM ticket_sale_config WHERE id = ?').get('new-year-2026') as { config_json: string };
  return JSON.parse(row.config_json);
}
export function saleOrder(id: string): SaleOrder | undefined {
  return getDb().prepare('SELECT * FROM ticket_sale_orders WHERE id = ?').get(id) as SaleOrder | undefined;
}
export function orderForToken(accessToken: string): SaleOrder {
  assert(/^[a-f0-9]{64}$/.test(accessToken), 'Booking not found.', 404);
  const order = getDb().prepare('SELECT * FROM ticket_sale_orders WHERE access_token = ?').get(accessToken) as SaleOrder | undefined;
  assert(order, 'Booking not found.', 404);
  return order!;
}
export function expireHolds(now = Date.now()) {
  getDb().prepare("UPDATE ticket_sale_orders SET status = 'expired' WHERE status IN ('creating','pending') AND expires_at <= ?").run(now);
}
function usage(excludeId = '', mode = getRazorpayConfig().mode): Record<string, number> {
  const rows = getDb().prepare("SELECT lines_json FROM ticket_sale_orders WHERE id != ? AND mode = ? AND (status = 'confirmed' OR (status IN ('creating','pending') AND expires_at > ?))").all(excludeId, mode, Date.now()) as { lines_json: string }[];
  const used: Record<string, number> = {};
  for (const row of rows) for (const l of JSON.parse(row.lines_json) as SaleLine[]) {
    const key = `${l.productId}/${l.tierId}`;
    used[key] = (used[key] || 0) + l.quantity;
  }
  return used;
}
export function launchIssues(c = saleConfig()): string[] {
  const issues: string[] = [];
  const event = c.eventId ? getEvent(c.eventId) : null;
  if (!event || event.status !== 'live' || event.event_date !== '2026-12-31') issues.push('Select a live event dated 31 December 2026.');
  if (!Number.isFinite(Date.parse(c.endsAt)) || Date.parse(c.endsAt) <= Date.parse(c.startsAt)) issues.push('Set the event end time.');
  if (c.taxMode === 'unconfirmed') issues.push('Confirm whether prices include tax.');
  if (!c.inclusions.trim()) issues.push('Add food, drink and package inclusions.');
  if (!c.cancellationPolicy.trim()) issues.push('Add the cancellation and refund policy.');
  if (!c.terms.trim()) issues.push('Add entry terms and age requirements.');
  if (!/^\+[1-9]\d{7,14}$/.test(c.supportPhone)) issues.push('Add a support phone number with country code.');
  const gateway = getRazorpayConfig();
  if (!gateway.isConfigured || !gateway.keyId.startsWith(`rzp_${gateway.mode}_`)) issues.push('Configure matching Razorpay keys and mode in Settings.');
  if (!gateway.webhookSecret) issues.push('Configure a Razorpay webhook secret for reliable confirmation.');
  return issues;
}
export function saveSaleConfig(input: SaleConfig, actor: string) {
  const db = getDb();
  return db.transaction(() => {
    const current = saleConfig();
    assert(input && input.revision === current.revision, 'Settings changed in another window. Refresh before saving.', 409);
    const c: SaleConfig = { ...input, revision: current.revision + 1 };
    for (const key of ['title','artist','venue','description','inclusions','cancellationPolicy','terms','eventId','supportPhone','startsAt','endsAt'] as const) {
      assert(typeof c[key] === 'string' && c[key].length <= 6000, `Invalid ${key}.`);
      c[key] = c[key].trim();
    }
    assert(c.title && c.artist && c.venue, 'Title, artist and venue are required.');
    assert(c.title.length <= 100 && c.artist.length <= 100 && c.venue.length <= 200 && c.description.length <= 1000, 'Shorten the event title, artist, venue or introduction.');
    assert(Number.isFinite(Date.parse(c.startsAt)) && c.startsAt.startsWith('2026-12-31'), 'Set a valid start time on 31 December 2026.');
    assert(typeof c.published === 'boolean' && typeof c.salesOpen === 'boolean', 'Invalid publishing setting.');
    assert(['early','phase1','phase2'].includes(c.activeTier), 'Invalid sales phase.');
    assert(['unconfirmed','inclusive','exclusive'].includes(c.taxMode) && Number.isFinite(c.taxPercent) && c.taxPercent >= 0 && c.taxPercent <= 100, 'Invalid tax setting.');
    // Stable product/band identities preserve existing payments and inventory history.
    const template = defaultSaleConfig();
    assert(Array.isArray(c.products) && c.products.length === template.products.length, 'Keep all ticket categories. Set inventory to zero to disable one.');
    const liveUsed = usage('', 'live');
    const testUsed = usage('', 'test');
    const used = Object.fromEntries([...new Set([...Object.keys(liveUsed), ...Object.keys(testUsed)])].map(key => [key, Math.max(liveUsed[key] || 0, testUsed[key] || 0)]));
    for (const expected of template.products) {
      const matches = c.products.filter(p => p.id === expected.id);
      assert(matches.length === 1, 'Invalid or duplicate ticket category.');
      const p = matches[0];
      assert(p.kind === expected.kind && p.pax === expected.pax && p.chairs === expected.chairs && typeof p.name === 'string' && p.name.trim() && p.name.length <= 100, 'Invalid category details.');
      assert(Array.isArray(p.tiers) && p.tiers.length === expected.tiers.length, 'Invalid pricing phases.');
      for (const band of expected.tiers) {
        const tiers = p.tiers.filter(t => t.id === band.id);
        assert(tiers.length === 1, 'Invalid or duplicate pricing phase.');
        const t = tiers[0];
        assert(typeof t.label === 'string' && t.label.trim() && t.label.length <= 60, 'Invalid phase name.');
        assert(Number.isSafeInteger(t.pricePaise) && t.pricePaise >= 100 && t.pricePaise <= 100000000, 'Prices must be between ₹1 and ₹10,00,000.');
        assert(Number.isSafeInteger(t.capacity) && t.capacity >= (used[`${p.id}/${t.id}`] || 0) && t.capacity <= 10000, 'Inventory cannot be lower than sold or held packages.');
      }
    }
    if (current.eventId !== c.eventId) {
      const count = db.prepare('SELECT COUNT(*) AS n FROM ticket_sale_orders').get() as { n: number };
      assert(count.n === 0, 'The linked event cannot change after checkout has started.');
    }
    if (c.salesOpen) {
      assert(c.published, 'Publish the page before opening sales.');
      assert(Date.now() < Date.parse(c.startsAt), 'Advance booking has closed.');
      const issues = launchIssues(c);
      assert(!issues.length, issues.join(' '));
    }
    db.prepare('UPDATE ticket_sale_config SET config_json = ? WHERE id = ?').run(JSON.stringify(c), 'new-year-2026');
    logAudit({ actor, action: 'ticket_sales_settings', entityType: 'ticket_campaign', entityId: 'new-year-2026', details: { revision: c.revision, salesOpen: c.salesOpen, published: c.published } });
    return c;
  }).immediate();
}
export function publicSaleCatalog() {
  const c = saleConfig();
  assert(c.published, 'New Year booking details will be announced soon.', 404);
  const used = usage();
  const gateway = getRazorpayConfig();
  return {
    ...c, eventId: undefined,
    salesOpen: c.salesOpen && Date.now() < Date.parse(c.startsAt) && !launchIssues(c).length,
    mode: gateway.mode,
    products: c.products.map(p => {
      const t = p.tiers.find(t => t.id === (p.kind === 'table' ? 'fixed' : c.activeTier))!;
      return { id: p.id, name: p.name, kind: p.kind, pax: p.pax, chairs: p.chairs, tierId: t.id, tier: t.label, pricePaise: t.pricePaise,
        pricePhases: p.tiers.map(band => ({ id: band.id, label: band.label, pricePaise: band.pricePaise })),
        available: Math.max(0, t.capacity - (used[`${p.id}/${t.id}`] || 0)) };
    }),
  };
}
export function rateLimitSale(key: string) {
  const db = getDb(); const now = Date.now();
  db.transaction(() => {
    db.prepare('DELETE FROM ticket_sale_rate_limits WHERE reset_at < ?').run(now);
    const digest = hash(key);
    const row = db.prepare('SELECT attempts FROM ticket_sale_rate_limits WHERE key = ?').get(digest) as { attempts: number } | undefined;
    assert(!row || row.attempts < 10, 'Too many checkout attempts. Please try again in 15 minutes.', 429);
    db.prepare('INSERT INTO ticket_sale_rate_limits VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET attempts = attempts + 1').run(digest, now + 15 * 60000);
  }).immediate();
}
export type QuoteInput = { revision: number; items: { productId: string; quantity: number }[]; couponCode?: string };
export function quoteSale(input: QuoteInput) {
  assert(input && Array.isArray(input.items) && input.items.length >= 1 && input.items.length <= 8, 'Choose tickets or a table.');
  const catalog = publicSaleCatalog(); const c = saleConfig();
  assert(catalog.salesOpen, 'Online bookings are currently closed.', 409);
  assert(input.revision === c.revision, 'Prices or terms have changed. Refresh and review your booking.', 409);
  const selected = new Set<string>();
  const lines: SaleLine[] = input.items.map(item => {
    assert(item && !selected.has(item.productId), 'Duplicate category.'); selected.add(item.productId);
    const p = catalog.products.find(p => p.id === item.productId);
    assert(p, 'Ticket category not found.');
    assert(Number.isSafeInteger(item.quantity) && item.quantity > 0 && item.quantity <= 10, 'Choose between 1 and 10 packages per category.');
    assert(item.quantity <= p!.available, `${p!.name} has only ${p!.available} packages available.`, 409);
    return { productId: p!.id, tierId: p!.tierId, name: p!.name, tier: p!.tier, kind: p!.kind, quantity: item.quantity, pax: p!.pax, pricePaise: p!.pricePaise };
  });
  const subtotalPaise = lines.reduce((n, l) => n + l.quantity * l.pricePaise, 0);
  const coupon = couponDiscount(input.couponCode, lines);
  const discountPaise = coupon?.amountPaise || 0;
  const discounted = subtotalPaise - discountPaise;
  const taxPaise = c.taxMode === 'exclusive' ? Math.round(discounted * c.taxPercent / 100) : 0;
  const totalPaise = discounted + taxPaise;
  assert(Number.isSafeInteger(totalPaise) && totalPaise >= 100, 'The total after discount must be at least ₹1. Use a smaller discount.', 409);
  assert(totalPaise <= 500000000, 'Booking total is too large. Contact AKAN for group bookings.');
  return { revision: c.revision, lines, subtotalPaise, discountPaise, taxPaise, totalPaise, coupon };
}
export type CheckoutInput = QuoteInput & { requestKey: string; name: string; phone: string; email: string; acceptedTerms: boolean; couponRevision?: number; expectedTotalPaise?: number };
export function reserveSale(input: CheckoutInput): { order: SaleOrder; created: boolean } {
  assert(input && typeof input.requestKey === 'string' && /^[a-zA-Z0-9-]{20,80}$/.test(input.requestKey), 'Invalid checkout request.');
  assert(typeof input.name === 'string' && input.name.trim().length >= 2 && input.name.length <= 100, 'Enter your name.');
  assert(typeof input.phone === 'string' && /^\+[1-9]\d{7,14}$/.test(input.phone), 'Enter a phone number with country code.');
  assert(typeof input.email === 'string' && input.email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email), 'Enter a valid email address.');
  assert(input.acceptedTerms === true, 'Please accept the booking terms.');
  assert(Array.isArray(input.items) && input.items.length >= 1 && input.items.length <= 8, 'Choose tickets or a table.');
  const couponCode = normalizeCouponCode(input.couponCode);
  const fingerprint = hash(JSON.stringify({ revision: input.revision, name: input.name.trim(), phone: input.phone, email: input.email.trim(), items: input.items, acceptedTerms: true,
    ...(couponCode ? { couponCode, couponRevision: input.couponRevision, expectedTotalPaise: input.expectedTotalPaise } : {}) }));
  const db = getDb();
  return db.transaction(() => {
    expireHolds();
    const previous = db.prepare('SELECT * FROM ticket_sale_orders WHERE request_key = ?').get(input.requestKey) as SaleOrder | undefined;
    if (previous) {
      assert(previous.request_hash === fingerprint, 'This checkout request has changed. Start a new booking.', 409);
      return { order: previous, created: false };
    }
    const quote = quoteSale({ ...input, couponCode }); const c = saleConfig();
    if (quote.coupon) {
      assert(input.couponRevision === quote.coupon.revision && input.expectedTotalPaise === quote.totalPaise, 'Your discount or total changed. Apply the code again and review the total before paying.', 409);
    }
    const { lines, subtotalPaise: subtotal, taxPaise: tax, totalPaise: total } = quote;
    const snapshot: SaleSnapshot = { title: c.title, artist: c.artist, startsAt: c.startsAt, endsAt: c.endsAt, venue: c.venue, inclusions: c.inclusions, cancellationPolicy: c.cancellationPolicy, terms: c.terms, taxMode: c.taxMode, taxPercent: c.taxPercent, supportPhone: c.supportPhone };
    const cfg = getRazorpayConfig(); const now = Date.now(); const id = `NYE-${randomBytes(8).toString('hex').toUpperCase()}`;
    db.prepare(`INSERT INTO ticket_sale_orders (id, access_token, event_id, request_key, request_hash, name, phone, email, lines_json, snapshot_json, subtotal_paise, tax_paise, total_paise, pax, status, key_id, mode, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'creating', ?, ?, ?, ?)`).run(
      id, token(), c.eventId, input.requestKey, fingerprint, input.name.trim(), input.phone, input.email.trim(), JSON.stringify(lines), JSON.stringify(snapshot), subtotal, tax, total, lines.reduce((n, l) => n + l.quantity * l.pax, 0), cfg.keyId, cfg.mode, now, Math.min(now + 15 * 60000, Date.parse(c.startsAt)),
    );
    if (quote.coupon) db.prepare('INSERT INTO ticket_sale_discounts VALUES (?, ?, ?, ?)').run(id, quote.coupon.code, quote.discountPaise, JSON.stringify(quote.coupon));
    return { order: saleOrder(id)!, created: true };
  }).immediate();
}
export function attachGatewayOrder(id: string, gateway: { id: string; amount: number; currency: string; receipt: string }) {
  const order = saleOrder(id)!;
  assert(gateway.amount === order.total_paise && gateway.currency === 'INR' && gateway.receipt === id && /^order_[a-zA-Z0-9]+$/.test(gateway.id), 'Payment order did not match the booking.', 502);
  getDb().prepare("UPDATE ticket_sale_orders SET gateway_order_id = ?, status = CASE WHEN expires_at > ? THEN 'pending' ELSE 'expired' END WHERE id = ? AND status IN ('creating','expired') AND gateway_order_id IS NULL")
    .run(gateway.id, Date.now(), id);
  return saleOrder(id)!;
}
export function releaseUnstartedSale(id: string) {
  // No gateway order was returned to the customer, so they cannot pay it.
  getDb().prepare("UPDATE ticket_sale_orders SET status = 'expired', expires_at = ? WHERE id = ? AND status = 'creating' AND gateway_order_id IS NULL")
    .run(Date.now(), id);
}
export type CapturedPayment = { id: string; order_id: string; status: string; amount: number; currency: string; captured: boolean };
export function captureSale(payment: CapturedPayment, actor: string): SaleOrder | null {
  const db = getDb();
  return db.transaction(() => {
    const order = db.prepare('SELECT * FROM ticket_sale_orders WHERE gateway_order_id = ?').get(payment.order_id) as SaleOrder | undefined;
    if (!order) return null;
    assert(/^pay_[a-zA-Z0-9]+$/.test(payment.id) && payment.status === 'captured' && payment.captured === true && payment.currency === 'INR' && payment.amount === order.total_paise, 'Payment does not match this booking.', 409);
    if (order.paid_at) {
      assert(order.gateway_payment_id === payment.id, 'A different payment already settled this booking.', 409);
      return order;
    }
    const used = usage(order.id, order.mode); const c = saleConfig();
    const lines = JSON.parse(order.lines_json) as SaleLine[];
    const snapshot = JSON.parse(order.snapshot_json) as SaleSnapshot;
    const capacity = lines.every(l => {
      const tier = c.products.find(p => p.id === l.productId)?.tiers.find(t => t.id === l.tierId);
      return tier && (used[`${l.productId}/${l.tierId}`] || 0) + l.quantity <= tier.capacity;
    });
    // A payment can arrive after a hold expires. Never oversell or hide paid money.
    const status = capacity && Date.now() < Date.parse(snapshot.endsAt) ? 'confirmed' : 'attention';
    db.prepare('UPDATE ticket_sale_orders SET status = ?, gateway_payment_id = ?, paid_at = ? WHERE id = ?').run(status, payment.id, Date.now(), order.id);
    logAudit({ actor, action: `ticket_sale_${status}`, entityType: 'ticket_sale', entityId: order.id, details: { amountPaise: order.total_paise, paymentId: payment.id } });
    const confirmed = saleOrder(order.id)!;
    enqueueTicketWhatsApp(confirmed);
    return confirmed;
  }).immediate();
}
export function saleReceipt(order: SaleOrder) {
  const discount = savedSaleDiscount(order.id);
  return { id: order.id, status: order.status, name: order.name, phone: order.phone, email: order.email,
    lines: JSON.parse(order.lines_json) as SaleLine[], event: JSON.parse(order.snapshot_json) as SaleSnapshot,
    subtotalPaise: order.subtotal_paise, discountPaise: discount?.amountPaise || 0, coupon: discount, taxPaise: order.tax_paise, totalPaise: order.total_paise,
    pax: order.pax, checkedInPax: order.checked_in_pax, expiresAt: order.expires_at, mode: order.mode,
    paidAt: order.paid_at, paymentId: order.gateway_payment_id, whatsapp: ticketWhatsAppStatus(order.id) };
}
export function checkInSale(id: string, pax: number, requestId: string, actor: string) {
  assert(/^[a-zA-Z0-9-]{20,80}$/.test(requestId), 'Invalid check-in request.');
  const db = getDb();
  return db.transaction(() => {
    const previous = db.prepare('SELECT order_id, pax FROM ticket_sale_checkins WHERE request_id = ?').get(requestId) as { order_id: string; pax: number } | undefined;
    if (previous) { assert(previous.order_id === id && previous.pax === pax, 'Check-in request changed.', 409); return saleOrder(id)!; }
    const o = saleOrder(id); assert(o && o.status === 'confirmed', 'Only confirmed tickets can be checked in.', 409);
    assert(o!.mode === 'live', 'Test tickets cannot be used for entry.', 409);
    const event = JSON.parse(o!.snapshot_json) as SaleSnapshot;
    const window = ticketCheckInWindow(event);
    assert(window.state === 'open', window.message, 409);
    assert(Number.isSafeInteger(pax) && pax > 0 && pax <= o!.pax - o!.checked_in_pax, 'Invalid guest count or all guests already checked in.', 409);
    db.prepare('UPDATE ticket_sale_orders SET checked_in_pax = checked_in_pax + ? WHERE id = ?').run(pax, id);
    db.prepare('INSERT INTO ticket_sale_checkins VALUES (?, ?, ?, ?, ?)').run(requestId, id, pax, actor, Date.now());
    logAudit({ actor, action: 'ticket_sale_checkin', entityType: 'ticket_sale', entityId: id, details: { pax } });
    return saleOrder(id)!;
  }).immediate();
}
export function recordSaleRefund(id: string, method: string, reference: string, reason: string, actor: string) {
  assert(['cash','upi','card','bank','razorpay'].includes(method) && typeof reference === 'string' && reference.trim().length >= 3 && reference.length <= 200 && typeof reason === 'string' && reason.trim().length >= 3 && reason.length <= 1000, 'Enter the refund method, reference and reason.');
  const db = getDb();
  return db.transaction(() => {
    const o = saleOrder(id); assert(o, 'Booking not found.', 404);
    if (o!.status === 'refunded') return o!;
    assert(['confirmed','attention'].includes(o!.status) && o!.paid_at && o!.checked_in_pax === 0, 'Only paid bookings with no guest check-ins can be refunded.', 409);
    const record = { method, reference: reference.trim(), reason: reason.trim(), actor, at: Date.now(), amountPaise: o!.total_paise };
    db.prepare("UPDATE ticket_sale_orders SET status = 'refunded', refund_json = ? WHERE id = ?").run(JSON.stringify(record), id);
    logAudit({ actor, action: 'ticket_sale_refund_recorded', entityType: 'ticket_sale', entityId: id, details: record });
    return saleOrder(id)!;
  }).immediate();
}
export function saleAdminData() {
  expireHolds();
  const orders = getDb().prepare('SELECT * FROM ticket_sale_orders ORDER BY created_at DESC').all() as SaleOrder[];
  return { config: saleConfig(), issues: launchIssues(), usage: usage(), orders: orders.map(o => ({ ...saleReceipt(o), refund: o.refund_json ? JSON.parse(o.refund_json) : null })),
    totals: ['test','live'].map(mode => {
      const paid = orders.filter(o => o.mode === mode && o.paid_at);
      const collected = paid.reduce((n, o) => n + o.total_paise, 0);
      const refunded = paid.filter(o => o.status === 'refunded').reduce((n, o) => n + o.total_paise, 0);
      return { mode, collected, refunded, net: collected - refunded, confirmedPax: paid.filter(o => o.status === 'confirmed').reduce((n, o) => n + o.pax, 0), attention: paid.filter(o => o.status === 'attention').length };
    }),
  };
}
