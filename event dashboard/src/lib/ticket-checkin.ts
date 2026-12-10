import type { SaleSnapshot } from './ticket-sales-types';

const indiaDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

/** Use the booking's saved schedule, just like the admission pass. */
export function ticketCheckInWindow(event: Pick<SaleSnapshot, 'startsAt' | 'endsAt'>, now = Date.now()) {
  const start = Date.parse(event.startsAt);
  const closesAt = Date.parse(event.endsAt);
  const opensAt = start - 4 * 3600000;
  if (!Number.isFinite(start) || !Number.isFinite(closesAt) || closesAt <= start) {
    return { state: 'invalid' as const, opensAt, closesAt, message: 'This ticket has an invalid event schedule. Contact the host before check-in.' };
  }
  const opening = `${indiaDate.format(opensAt)} IST`;
  const closing = `${indiaDate.format(closesAt)} IST`;
  if (now < opensAt) return { state: 'before' as const, opensAt, closesAt, message: `Check-in opens on ${opening}, four hours before the event. Scanning now verifies the ticket; it does not mark guests as arrived.` };
  if (now >= closesAt) return { state: 'closed' as const, opensAt, closesAt, message: `Check-in closed on ${closing}.` };
  return { state: 'open' as const, opensAt, closesAt, message: `Check-in is open until ${closing}.` };
}
