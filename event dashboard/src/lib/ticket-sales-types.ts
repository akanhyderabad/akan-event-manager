import { GUEST_PRICING_ARTIST, GUEST_PRICING_INCLUSIONS } from './ticket-sales-guest-details';

export type SaleTier = { id: string; label: string; pricePaise: number; capacity: number };
export type SaleProduct = { id: string; name: string; kind: 'ticket' | 'table'; pax: number; chairs: number | null; tiers: SaleTier[] };
export type SaleConfig = {
  revision: number; published: boolean; salesOpen: boolean; eventId: string;
  title: string; artist: string; startsAt: string; endsAt: string; venue: string;
  description: string; inclusions: string; cancellationPolicy: string; terms: string;
  taxMode: 'unconfirmed' | 'inclusive' | 'exclusive'; taxPercent: number;
  activeTier: 'early' | 'phase1' | 'phase2'; supportPhone: string; products: SaleProduct[];
};
export type SaleLine = { productId: string; tierId: string; name: string; tier: string; kind: string; quantity: number; pax: number; pricePaise: number };
export type SaleSnapshot = { title: string; artist: string; startsAt: string; endsAt: string; venue: string; inclusions: string; cancellationPolicy: string; terms: string; taxMode: string; taxPercent: number; supportPhone: string };
export type SaleCoupon = { code: string; type: 'percentage' | 'fixed'; value: number; scope: 'standing' | 'tables' | 'both'; expiresAt: number; active: boolean; revision: number };
// value is basis points for percentage coupons, paise for fixed coupons.
export type SaleDiscount = SaleCoupon & { amountPaise: number; eligibleSubtotalPaise: number };
export type SaleOrder = {
  id: string; access_token: string; event_id: string; request_key: string; request_hash: string;
  name: string; phone: string; email: string; lines_json: string; snapshot_json: string;
  subtotal_paise: number; tax_paise: number; total_paise: number; pax: number;
  status: 'creating' | 'pending' | 'expired' | 'confirmed' | 'attention' | 'refunded';
  gateway_order_id: string | null; gateway_payment_id: string | null; key_id: string; mode: 'test' | 'live';
  created_at: number; expires_at: number; paid_at: number | null; checked_in_pax: number;
  refund_json: string | null;
};

// Inventory from the main Ram Miryala sheet, read 5 December 2026; unchanged prices
// and guest-facing details confirmed by AKAN-NYE-Guest-Pricing-and-Layout.pdf.
// These are package prices, not redeemable wallet credits.
export function defaultSaleConfig(): SaleConfig {
  const phased = (id: string, name: string, pax: number, prices: number[], capacities: number[]): SaleProduct => ({
    id, name, kind: 'ticket', pax, chairs: null,
    tiers: ['early', 'phase1', 'phase2'].map((tier, i) => ({ id: tier, label: ['Early bird', 'Phase 1', 'Phase 2'][i], pricePaise: prices[i] * 100, capacity: capacities[i] })),
  });
  const table = (id: string, name: string, pax: number, chairs: number | null, price: number, capacity: number): SaleProduct => ({
    id, name, pax, chairs, kind: 'table', tiers: [{ id: 'fixed', label: 'Table package', pricePaise: price * 100, capacity }],
  });
  return {
    revision: 1, published: false, salesOpen: false, eventId: '', title: 'NYE Revelry', artist: GUEST_PRICING_ARTIST,
    startsAt: '2026-12-31T21:00:00+05:30', endsAt: '', venue: 'AKAN · Opp Durgam Cheruvu, Hyderabad',
    description: 'One stage. One unforgettable countdown. Welcome 2027 with Ram Miryala at AKAN.',
    inclusions: GUEST_PRICING_INCLUSIONS, cancellationPolicy: '', terms: '', taxMode: 'inclusive', taxPercent: 0, activeTier: 'early', supportPhone: '',
    products: [
      phased('fan-stag', 'Fan Pit Standing · Stag', 1, [4999, 5999, 6999], [10, 32, 38]),
      phased('fan-couple', 'Fan Pit Standing · Couple', 2, [8999, 9999, 11999], [10, 24, 26]),
      phased('standing-stag', 'General Standing · Stag', 1, [3999, 4999, 5999], [20, 64, 76]),
      phased('standing-couple', 'General Standing · Couple', 2, [6999, 8999, 9999], [10, 48, 62]),
      table('a-table', 'A Table', 8, 4, 99000, 18), table('a-sofa', 'Sofa Lounge', 10, null, 119000, 3),
      table('b-table', 'B Table', 6, 3, 69000, 16), table('c-table', 'C Table', 4, 2, 39000, 20),
    ],
  };
}
