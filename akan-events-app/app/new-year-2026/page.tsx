import type { Metadata } from 'next';
import Link from 'next/link';
import { getTicketCatalog } from '@/lib/server-ticket-sales';
import NewYearBooking from '@/components/NewYearBooking';
import { ticketEventStructuredData, serializeEventJsonLd } from '@/lib/ticket-event-seo';
import './new-year.css';
export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const c = await getTicketCatalog().catch(() => null);
  return { title: c ? `${c.artist} · ${c.title} | AKAN New Year` : 'New Year at AKAN', description: c?.description,
    robots: c && c.mode === 'live' ? { index: true, follow: true } : { index: false, follow: false },
    alternates: { canonical: 'https://events.akanhyd.com/new-year-2026' },
    openGraph: c ? { title: `${c.artist} · 31 December 2026`, description: c.description, images: ['https://events.akanhyd.com/assets/new-year-2026-poster.png'] } : undefined,
  };
}
export default async function NewYearPage() {
  const result = await getTicketCatalog().then(catalog => ({ catalog, unavailable: false })).catch(() => ({ catalog: null, unavailable: true }));
  const { catalog, unavailable } = result;
  if (!catalog) return <main className="nye nye-coming"><Link href="/">AKAN / Events</Link><p className="nye-kicker">31 December 2026</p><h1>A new year.<br />An AKAN night.</h1><p>{unavailable ? 'Booking details are temporarily unavailable. Please try again shortly.' : 'Our New Year booking details will be announced here soon.'}</p><Link href="/">Explore upcoming events →</Link></main>;
  const eventSchema = ticketEventStructuredData(catalog);
  return <>{eventSchema ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeEventJsonLd(eventSchema) }} /> : null}<NewYearBooking initialCatalog={catalog} /></>;
}
