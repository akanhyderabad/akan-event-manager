import type { TicketCatalog } from './ticket-sales';

export const TICKET_EVENT_URL = 'https://events.akanhyd.com/new-year-2026';
export const TICKET_EVENT_POSTER = 'https://events.akanhyd.com/assets/new-year-2026-poster.png';

export type TicketEventPreview = {
  title: string; artist: string; startsAt: string; dateLabel: string;
  description: string; salesOpen: boolean;
};

export function upcomingTicketEvent(catalog: TicketCatalog | null, now: number): TicketEventPreview | null {
  if (!catalog || catalog.mode !== 'live' || !Number.isFinite(Date.parse(catalog.startsAt)) || Date.parse(catalog.startsAt) <= now) return null;
  return {
    title: catalog.title, artist: catalog.artist, startsAt: catalog.startsAt,
    dateLabel: new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(catalog.startsAt)) + ' IST',
    description: catalog.description, salesOpen: catalog.salesOpen,
  };
}

export function ticketEventStructuredData(catalog: TicketCatalog | null) {
  if (!catalog || catalog.mode !== 'live' || !Number.isFinite(Date.parse(catalog.startsAt))) return null;
  // Only current, tax-inclusive prices already displayed on the booking page.
  const offers = catalog.salesOpen && catalog.taxMode === 'inclusive' ? catalog.products
    .filter(product => Number.isSafeInteger(product.pricePaise) && product.pricePaise >= 0)
    .map(product => ({
      '@type': 'Offer', name: product.name, url: TICKET_EVENT_URL,
      price: product.pricePaise / 100, priceCurrency: 'INR',
      availability: product.available > 0 ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
    })) : undefined;
  return {
    '@context': 'https://schema.org', '@type': 'MusicEvent', '@id': `${TICKET_EVENT_URL}#event`,
    name: `${catalog.title} — ${catalog.artist}`, url: TICKET_EVENT_URL,
    description: catalog.description, image: [TICKET_EVENT_POSTER], startDate: catalog.startsAt,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: { '@type': 'Place', name: 'Akan Brewing Co', url: 'https://akanhyd.com/',
      address: { '@type': 'PostalAddress', streetAddress: 'Plot No. 28, Survey No. 62, Madhapur, Shaikpet, opposite Durgam Cheruvu', addressLocality: 'Hyderabad', addressRegion: 'Telangana', postalCode: '500081', addressCountry: 'IN' } },
    performer: { '@type': 'Person', name: catalog.artist.replace(/\s+Live$/i, '') },
    organizer: { '@type': 'Organization', name: 'Akan Brewing Co', url: 'https://akanhyd.com/' },
    ...(offers?.length ? { offers } : {}),
  };
}

export function serializeEventJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
