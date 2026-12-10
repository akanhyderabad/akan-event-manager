import { getDb } from './db';
import { logAudit } from './audit';
import { SaleError } from './ticket-sales-error';
import type { SaleCoupon, SaleDiscount, SaleLine } from './ticket-sales-types';

type CouponRow = Omit<SaleCoupon, 'expiresAt' | 'active'> & { expires_at: number; active: number };
const fromRow = (r: CouponRow): SaleCoupon => ({ code: r.code, type: r.type, value: r.value, scope: r.scope, expiresAt: r.expires_at, active: r.active === 1, revision: r.revision });
export function normalizeCouponCode(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new SaleError('Enter a valid discount code.');
  const code = value.trim().toUpperCase();
  if (code && !/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)) throw new SaleError('Discount codes use 3–32 letters, numbers, hyphens or underscores.');
  return code;
}
export function listSaleCoupons(): SaleCoupon[] {
  return (getDb().prepare('SELECT * FROM ticket_sale_coupons ORDER BY created_at DESC, code').all() as CouponRow[]).map(fromRow);
}
export function saveSaleCoupon(input: SaleCoupon, actor: string): SaleCoupon {
  if (!input || typeof input !== 'object') throw new SaleError('Enter coupon details.');
  const code = normalizeCouponCode(input.code);
  if (!code) throw new SaleError('Enter a discount code.');
  if (!['percentage', 'fixed'].includes(input.type) || !Number.isSafeInteger(input.value) || input.value < 1 || (input.type === 'percentage' ? input.value > 10000 : input.value < 100 || input.value > 100000000)) throw new SaleError('Enter a percentage between 0.01% and 100%, or a fixed discount between ₹1 and ₹10,00,000.');
  if (!['standing', 'tables', 'both'].includes(input.scope) || typeof input.active !== 'boolean') throw new SaleError('Select eligible packages and coupon status.');
  if (!Number.isSafeInteger(input.expiresAt) || input.expiresAt <= 0 || input.expiresAt > 8640000000000000 || (input.active && input.expiresAt <= Date.now())) throw new SaleError('Choose a future expiry date and time, or disable this coupon.');
  if (!Number.isSafeInteger(input.revision) || input.revision < 0) throw new SaleError('Invalid coupon revision.');
  const db = getDb();
  return db.transaction(() => {
    const current = db.prepare('SELECT * FROM ticket_sale_coupons WHERE code = ?').get(code) as CouponRow | undefined;
    if (current ? current.revision !== input.revision : input.revision !== 0) throw new SaleError('This coupon changed or the code already exists. Reload coupons before saving.', 409);
    const revision = (current?.revision || 0) + 1; const now = Date.now();
    db.prepare(`INSERT INTO ticket_sale_coupons VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(code) DO UPDATE SET type=excluded.type, value=excluded.value, scope=excluded.scope, expires_at=excluded.expires_at, active=excluded.active, revision=excluded.revision, updated_at=excluded.updated_at`)
      .run(code, input.type, input.value, input.scope, input.expiresAt, Number(input.active), revision, now, now);
    logAudit({ actor, action: current ? 'ticket_coupon_updated' : 'ticket_coupon_created', entityType: 'ticket_coupon', entityId: code,
      details: { type: input.type, value: input.value, scope: input.scope, expiresAt: input.expiresAt, active: input.active, revision } });
    return { code, type: input.type, value: input.value, scope: input.scope, expiresAt: input.expiresAt, active: input.active, revision };
  }).immediate();
}
export function couponDiscount(codeInput: unknown, lines: SaleLine[]): SaleDiscount | null {
  const code = normalizeCouponCode(codeInput); if (!code) return null;
  const row = getDb().prepare('SELECT * FROM ticket_sale_coupons WHERE code = ?').get(code) as CouponRow | undefined;
  if (!row || !row.active) throw new SaleError('This discount code is invalid or no longer active.', 409);
  const coupon = fromRow(row);
  if (Date.now() >= coupon.expiresAt) throw new SaleError('This discount code has expired.', 409);
  const eligibleSubtotalPaise = lines.filter(l => coupon.scope === 'both' || l.kind === (coupon.scope === 'standing' ? 'ticket' : 'table')).reduce((n, l) => n + l.quantity * l.pricePaise, 0);
  if (!eligibleSubtotalPaise) throw new SaleError(`This code applies only to ${coupon.scope === 'standing' ? 'standing tickets (General Standing and Fan Pit)' : 'tables and sofa lounges'}.`, 409);
  const amountPaise = Math.min(eligibleSubtotalPaise, coupon.type === 'percentage' ? Math.round(eligibleSubtotalPaise * coupon.value / 10000) : coupon.value);
  if (amountPaise < 1) throw new SaleError('This code does not provide a discount on your selection.', 409);
  return { ...coupon, amountPaise, eligibleSubtotalPaise };
}
export function savedSaleDiscount(orderId: string): SaleDiscount | null {
  const row = getDb().prepare('SELECT snapshot_json FROM ticket_sale_discounts WHERE order_id = ?').get(orderId) as { snapshot_json: string } | undefined;
  return row ? JSON.parse(row.snapshot_json) as SaleDiscount : null;
}
