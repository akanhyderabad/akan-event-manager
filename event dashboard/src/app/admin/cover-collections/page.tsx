'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { EventCollections } from '@/components/EventCollections';
import type { Event } from '@/lib/events';

type CollectionEvent = Pick<Event, 'id' | 'name' | 'event_date' | 'status'>;

export default function CoverCollectionsPage() {
  return <Suspense fallback={<p role="status" className="p-8 text-sm text-slate-500">Loading cover collections…</p>}><CollectionsClient /></Suspense>;
}

function CollectionsClient() {
  const router = useRouter();
  const params = useSearchParams();
  const preferredEventId = params.get('eventId') || '';
  const [events, setEvents] = useState<CollectionEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const eventId = events.some((event) => event.id === preferredEventId)
    ? preferredEventId
    : (events.find((event) => event.status === 'live')?.id || events[0]?.id || '');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    async function load() {
      try {
        const response = await fetch('/api/events', { cache: 'no-store', signal: controller.signal });
        const body = await response.json();
        if (!response.ok || !body.ok || !Array.isArray(body.events)) {
          throw new Error('Could not load events. Please try again.');
        }
        if (!controller.signal.aborted) setEvents(body.events);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load events. Please try again.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <div className="text-[11px] tracking-widest uppercase text-slate-400">Collections & refunds</div>
      <h1 className="text-2xl font-bold text-slate-900 mt-1">Cover collections</h1>
      <p className="text-sm text-slate-500 mt-1">View entrance collections by payment method, recorded refunds and net totals for an event.</p>

      <div className="card mt-6">
        <label className="label" htmlFor="collections-event">Event</label>
        {loading ? <p role="status" className="text-sm text-slate-500">Loading events…</p> : error ? (
          <div>
            <p role="alert" className="text-sm text-rose-700">{error}</p>
            <button type="button" className="btn btn-secondary mt-3" onClick={() => setRevision((value) => value + 1)}>Try again</button>
          </div>
        ) : events.length === 0 ? (
          <p className="text-sm text-slate-500">No events found. Collections will appear here once an event has been created.</p>
        ) : (
          <select id="collections-event" className="input" value={eventId} onChange={(event) => {
            router.replace(`/admin/cover-collections?eventId=${encodeURIComponent(event.target.value)}`, { scroll: false });
          }}>
            {events.map((event) => <option key={event.id} value={event.id}>{event.event_date} · {event.name} ({event.status})</option>)}
          </select>
        )}
      </div>
      {!loading && !error && eventId && <EventCollections key={eventId} eventId={eventId} refreshKey="" />}
    </div>
  );
}
