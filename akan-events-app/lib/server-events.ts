import { cache } from 'react';
import { dashboardBaseUrl } from '@/app/api/dashboard/_proxy';
import { mapDashboardEventToEvent, mapDashboardListItemToEvent, type DashboardPublicEventResponse, type DashboardPublicEventListResponse } from './dashboard-events';

export const getPublicEvent = cache(async (slug: string) => {
  const response = await fetch(`${dashboardBaseUrl()}/api/events/by-slug/${encodeURIComponent(slug)}/public`, {
    cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Event details are temporarily unavailable');
  const payload = await response.json() as DashboardPublicEventResponse;
  if (!payload.ok || !payload.event) throw new Error('Invalid event details');
  return mapDashboardEventToEvent(payload);
});

export async function getPublicEvents() {
  const response = await fetch(`${dashboardBaseUrl()}/api/events/public-list?limit=100`, {
    cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Event feed unavailable');
  const payload = await response.json() as DashboardPublicEventListResponse;
  if (!payload.ok || !Array.isArray(payload.events)) throw new Error('Invalid event feed');
  return payload.events.map(mapDashboardListItemToEvent);
}
