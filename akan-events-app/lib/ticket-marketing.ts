import type { TicketCatalog, TicketReceipt } from './ticket-sales';
import type {} from './marketing';

export const TICKET_PIXEL_ID = '1042947530519538';
const sentPurchases = new Set<string>();
const storageKey = 'akan-ticket-purchases-v1';

type Line = { productId: string; quantity: number; pricePaise: number };
function details(title: string, lines: Line[], valuePaise: number) {
  return {
    content_name: title, content_category: 'AKAN New Year tickets', content_type: 'product',
    content_ids: lines.map(line => line.productId),
    contents: lines.map(line => ({ id: line.productId, quantity: line.quantity, item_price: line.pricePaise / 100 })),
    num_items: lines.reduce((total, line) => total + line.quantity, 0),
    currency: 'INR', value: valuePaise / 100,
  };
}
function track(name: string, data: Record<string, unknown>, eventId?: string): boolean {
  if (typeof window === 'undefined' || window.location.hostname !== 'events.akanhyd.com' || typeof window.fbq !== 'function') return false;
  try {
    // Target only the existing AKAN Pixel, even when GTM installs another tag.
    window.fbq('trackSingle', TICKET_PIXEL_ID, name, data, ...(eventId ? [{ eventID: eventId }] : []));
    return true;
  } catch { return false; } // A blocked tag must never interrupt checkout.
}
export function trackTicketView(catalog: TicketCatalog) {
  if (catalog.mode !== 'live') return;
  track('ViewContent', { content_name: catalog.title, content_category: 'AKAN New Year tickets', content_ids: catalog.products.map(p => p.id), content_type: 'product' });
}
export function trackTicketCart(catalog: TicketCatalog, product: TicketCatalog['products'][number]) {
  if (catalog.mode !== 'live') return;
  track('AddToCart', details(catalog.title, [{ productId: product.id, quantity: 1, pricePaise: product.pricePaise }], product.pricePaise));
}
export function trackTicketCheckout(catalog: TicketCatalog, lines: Line[], totalPaise: number) {
  if (catalog.mode !== 'live' || !lines.length) return;
  track('InitiateCheckout', details(catalog.title, lines, totalPaise));
}
export function trackTicketPurchase(receipt: TicketReceipt, now = Date.now()) {
  // Receipts come from server verification/status, never the Razorpay callback alone.
  // Do not turn a restored historical pass, test payment or attention/refund into revenue.
  if (receipt.status !== 'confirmed' || receipt.mode !== 'live' || !receipt.paymentId || !receipt.paidAt ||
      receipt.paidAt > now || now - receipt.paidAt > 86400000 || receipt.totalPaise <= 0) return;
  const eventId = `ticket-sale:${receipt.id}`; // Never the private QR/access token.
  if (sentPurchases.has(eventId) || typeof window === 'undefined') return;
  let stored: string[] = [];
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(storageKey) || '[]');
    if (Array.isArray(value)) stored = value.filter((id): id is string => typeof id === 'string').slice(-199);
  } catch { /* Storage may be blocked; in-tab dedup still works. */ }
  if (stored.includes(eventId)) { sentPurchases.add(eventId); return; }
  if (!track('Purchase', details(receipt.event.title, receipt.lines, receipt.totalPaise), eventId)) return;
  sentPurchases.add(eventId);
  try { window.localStorage.setItem(storageKey, JSON.stringify([...stored, eventId])); } catch { /* best effort */ }
}
