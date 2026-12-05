import type { MetadataRoute } from 'next';
import { getPublicEvent, getPublicEvents } from '@/lib/server-events';
import { EVENTS_ORIGIN, eventUrl } from '@/lib/event-seo';
import { getTicketCatalog } from '@/lib/server-ticket-sales';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [events, campaign] = await Promise.all([getPublicEvents(), getTicketCatalog().catch(() => null)]);
  const details = await Promise.all(events.map(event => getPublicEvent(event.slug || event.id)));
  return [{ url: `${EVENTS_ORIGIN}/` }, ...(campaign?.mode === 'live' ? [{ url: `${EVENTS_ORIGIN}/new-year-2026` }] : []), ...details
    .filter(event => event && (!event.access_mode || event.access_mode === 'public'))
    .map(event => ({ url: eventUrl(event!) }))];
}
