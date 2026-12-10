export type TicketCatalog = {
  revision: number; title: string; artist: string; startsAt: string; endsAt: string; venue: string;
  description: string; inclusions: string; cancellationPolicy: string; terms: string; supportPhone: string;
  salesOpen: boolean; mode: 'test' | 'live'; taxMode: 'unconfirmed' | 'inclusive' | 'exclusive'; taxPercent: number;
  products: { id: string; name: string; kind: 'ticket' | 'table'; pax: number; chairs: number | null; tierId: string; tier: string; pricePaise: number; available: number; pricePhases?: { id: string; label: string; pricePaise: number }[] }[];
};
export type TicketReceipt = {
  discountPaise?: number; coupon?: { code: string; amountPaise: number } | null;
  whatsapp?: { state: 'not_sent' | 'queued' | 'sending' | 'accepted' | 'failed' | 'uncertain' | 'cancelled' };
  id: string; status: string; name: string; phone: string; email: string; totalPaise: number; taxPaise: number; subtotalPaise: number;
  pax: number; checkedInPax: number; expiresAt: number; mode: string; paidAt: number | null; paymentId: string | null;
  event: Pick<TicketCatalog, 'title' | 'artist' | 'startsAt' | 'venue' | 'inclusions' | 'terms' | 'cancellationPolicy' | 'supportPhone'>;
  lines: { productId: string; name: string; tier: string; quantity: number; pax: number; pricePaise: number }[];
};
export type TicketQuote = { revision: number; subtotalPaise: number; discountPaise: number; taxPaise: number; totalPaise: number; coupon: { code: string; revision: number; expiresAt: number; scope: 'standing' | 'tables' | 'both' } | null };

/** Presentation only: General Standing first; preserve table order and catalog data. */
export function displayTicketProducts(products: TicketCatalog['products']) {
  const priority: Record<string, number> = { 'standing-stag': 0, 'standing-couple': 1, 'fan-stag': 2, 'fan-couple': 3 };
  return [...products].sort((a, b) => (priority[a.id] ?? 4) - (priority[b.id] ?? 4));
}
