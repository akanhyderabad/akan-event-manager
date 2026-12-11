import type { Event } from './events';

type IssueEvent = Pick<Event, 'id' | 'event_date' | 'status'>;

/** Choose by the venue's calendar date, independently of API order or device timezone. */
export function defaultIssueEventId(
  events: readonly IssueEvent[],
  preferredId = '',
  now = new Date(),
): string {
  if (preferredId && events.some((event) => event.id === preferredId)) return preferredId;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  const today = `${part('year')}-${part('month')}-${part('day')}`;

  // Preserve the preference for live events; fall back only when none are live.
  const live = events.filter((event) => event.status === 'live');
  const candidates = [...(live.length ? live : events)]
    .sort((a, b) => a.event_date.localeCompare(b.event_date));
  return candidates.find((event) => event.event_date >= today)?.id
    || candidates[candidates.length - 1]?.id
    || '';
}
