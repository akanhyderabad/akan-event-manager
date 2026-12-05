import type { Event } from './types';

export const EVENTS_ORIGIN = 'https://events.akanhyd.com';
export const VENUE_ADDRESS = 'Plot No. 28, Survey No. 62, Madhapur, Shaikpet, opposite Durgam Cheruvu, Hyderabad, Telangana 500081';
export const DIRECTIONS_URL = 'https://www.google.com/maps/dir/?api=1&destination=Akan+Brewing+Co&destination_place_id=ChIJAXLLciCRyzsROQZN8vHIprw';

export function eventStart(event: Pick<Event, 'event_date' | 'start_time'>): string | null {
  if (!event.event_date || !/^\d{4}-\d{2}-\d{2}$/.test(event.event_date)) return null;
  const time = event.start_time?.match(/^(\d{2}):(\d{2})(?::\d{2})?$/);
  if (!time) return event.event_date;
  if (Number(time[1]) > 23 || Number(time[2]) > 59) return null;
  return `${event.event_date}T${time[1]}:${time[2]}:00+05:30`;
}

// No end time is exposed by the feed. Separate already-started shows without
// inventing an end time, marking them cancelled, or changing booking rules.
export function hasStarted(event: Pick<Event, 'event_date' | 'start_time'>, now: number): boolean {
  const start = eventStart(event);
  if (!start) return false;
  if (start.length === 10) {
    const today = new Date(now + 19800000).toISOString().slice(0, 10);
    return start < today;
  }
  return Date.parse(start) <= now;
}

export function plainText(value: string): string {
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function eventUrl(event: Pick<Event, 'slug' | 'id'>): string {
  return `${EVENTS_ORIGIN}/event/${encodeURIComponent(event.slug || event.id)}`;
}

export function publicImage(value?: string): string | undefined {
  if (!value || value.startsWith('data:')) return undefined;
  try {
    const url = new URL(value, EVENTS_ORIGIN);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch { return undefined; }
}

export function eventImage(event: Event): string | undefined {
  return publicImage(event.image) || (/^data:image\/(jpeg|png|webp);base64,/.test(event.image || '') ? `${eventUrl(event)}/poster` : undefined);
}

export function eventStructuredData(event: Event) {
  const startDate = eventStart(event);
  if (!startDate || (event.access_mode && event.access_mode !== 'public')) return null;
  return {
    '@context': 'https://schema.org',
    '@type': /live band|live music|dj night/i.test(event.kind) ? 'MusicEvent' : 'Event',
    '@id': `${eventUrl(event)}#event`,
    url: eventUrl(event),
    name: event.title,
    description: plainText(event.body),
    startDate,
    image: eventImage(event),
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place', name: 'Akan Brewing Co',
      address: {
        '@type': 'PostalAddress',
        streetAddress: 'Plot No. 28, Survey No. 62, Madhapur, Shaikpet, opposite Durgam Cheruvu',
        addressLocality: 'Hyderabad', addressRegion: 'Telangana', postalCode: '500081', addressCountry: 'IN',
      },
      url: 'https://akanhyd.com/',
    },
    performer: event.artists?.length ? event.artists.map(artist => ({ '@type': 'PerformingGroup', name: artist.name })) : undefined,
    organizer: { '@type': 'Organization', name: 'Akan Brewing Co', url: 'https://akanhyd.com/' },
  };
}
