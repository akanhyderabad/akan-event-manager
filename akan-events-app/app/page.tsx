import type { Metadata } from 'next';
import EventsHome from '@/components/EventsHome';
import NewYearPromotion from '@/components/NewYearPromotion';
import { dashboardBaseUrl } from '@/app/api/dashboard/_proxy';
import { mapDashboardListItemToEvent, type DashboardPublicEventListResponse } from '@/lib/dashboard-events';
import type { Event } from '@/lib/types';
import { getTicketCatalog } from '@/lib/server-ticket-sales';
import { upcomingTicketEvent } from '@/lib/ticket-event-seo';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Live Music & Upcoming Events in Madhapur, Hyderabad | Akan',
  description: 'Explore upcoming live music and events at Akan Brewing Co, opposite Durgam Cheruvu in Madhapur, Hyderabad. View confirmed dates, timings and booking details.',
  alternates: { canonical: 'https://events.akanhyd.com/' },
  openGraph: {
    title: 'Live Music & Upcoming Events at Akan Brewing Co',
    description: 'Confirmed performances and experiences in Madhapur, Hyderabad, with event dates and booking details.',
    url: 'https://events.akanhyd.com/',
    type: 'website',
  },
};

export default async function Page() {
  const catalogPromise = getTicketCatalog().catch(() => null);
  let events: Event[] = [];
  let unavailable = false;
  try {
    const response = await fetch(`${dashboardBaseUrl()}/api/events/public-list?limit=60`, {
      cache: 'no-store', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Event feed unavailable');
    const payload = await response.json() as DashboardPublicEventListResponse;
    if (!payload.ok || !Array.isArray(payload.events)) throw new Error('Invalid event feed');
    events = payload.events.map(mapDashboardListItemToEvent);
  } catch {
    unavailable = true;
  }
  // The server captures one request timestamp and serializes it for stable hydration.
  // eslint-disable-next-line react-hooks/purity
  const snapshotTime = Date.now();
  const featuredTicket = upcomingTicketEvent(await catalogPromise, snapshotTime);
  return <><NewYearPromotion now={snapshotTime} /><EventsHome initialEvents={events} initialError={unavailable} snapshotTime={snapshotTime} featuredTicket={featuredTicket} /></>;
}
