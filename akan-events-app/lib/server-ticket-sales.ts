import 'server-only';
import { cache } from 'react';
import { dashboardBaseUrl } from '@/app/api/dashboard/_proxy';
import type { TicketCatalog } from './ticket-sales';
export const getTicketCatalog = cache(async (): Promise<TicketCatalog | null> => {
  const response = await fetch(`${dashboardBaseUrl()}/api/ticket-sales/catalog`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Ticket details are temporarily unavailable.');
  return (await response.json()).catalog;
});
