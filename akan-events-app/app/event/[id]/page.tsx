import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import EventDetails from '@/components/EventDetails';
import { getPublicEvent } from '@/lib/server-events';
import { eventStructuredData, eventUrl, plainText, eventImage } from '@/lib/event-seo';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const event = await getPublicEvent(id);
  if (!event) return { title: 'Event not found | Akan', robots: { index: false, follow: false } };
  const title = `${event.title} | ${event.date} | Akan, Madhapur`;
  const description = plainText(`${event.tagline}. ${event.date}, ${event.time}. Akan Brewing Co, Madhapur, Hyderabad. View event details and booking requirements.`);
  const image = eventImage(event);
  return {
    title, description,
    alternates: { canonical: eventUrl(event) },
    robots: event.access_mode && event.access_mode !== 'public' ? { index: false, follow: false } : undefined,
    openGraph: { title, description, url: eventUrl(event), type: 'website', ...(image ? { images: [{ url: image, alt: event.title }] } : {}) },
  };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  const event = await getPublicEvent(id);
  if (!event) notFound();
  const schema = eventStructuredData(event);
  return <>
    {schema && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />}
    <EventDetails key={event.id} initialEvent={event} />
  </>;
}
