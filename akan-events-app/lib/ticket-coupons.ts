import type { TicketCatalog, TicketQuote } from './ticket-sales';

export function couponSelectionKey(catalog: TicketCatalog, quantities: Record<string, number>) {
  return JSON.stringify([catalog.revision, catalog.taxMode, catalog.taxPercent,
    catalog.products.filter(p => quantities[p.id] > 0).map(p => [p.id, p.tierId, p.pricePaise, quantities[p.id]])]);
}
export function currentCouponQuote(saved: { selectionKey: string; quote: TicketQuote } | null, selectionKey: string, code: string) {
  return saved?.selectionKey === selectionKey && saved.quote.coupon?.code === code.trim().toUpperCase() ? saved.quote : null;
}
