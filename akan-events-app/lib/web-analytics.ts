type Page = 'home' | 'new-year';
type Kind = 'page_view' | 'cart_open' | 'checkout_open';
const sent = new Set<string>();
let visitId = '';
// Deduplicate remounts and repeat clicks within this page load, without persistent identifiers.
export function trackWebVisit(page: Page, kind: Kind = 'page_view', mode = 'live') {
  if (typeof window === 'undefined' || window.location.hostname !== 'events.akanhyd.com' || mode !== 'live') return;
  try {
    if (!visitId) visitId = crypto.randomUUID();
    const key = `${page}:${kind}`; if (sent.has(key)) return;
    sent.add(key);
    void fetch('/api/dashboard/ticket-sales/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
      body: JSON.stringify({ visitId, page, kind }), keepalive: true, signal: AbortSignal.timeout(5000),
    }).then(response => { if (!response.ok) sent.delete(key); }).catch(() => { sent.delete(key); });
  } catch { /* Analytics must never prevent browsing or payment. */ }
}
