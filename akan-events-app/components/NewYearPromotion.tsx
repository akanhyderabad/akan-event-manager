import Link from 'next/link';
import { getTicketCatalog } from '@/lib/server-ticket-sales';
export default async function NewYearPromotion({ now }: { now: number }) {
  const c = await getTicketCatalog().catch(() => null);
  if (!c || c.mode !== 'live' || !Number.isFinite(Date.parse(c.startsAt)) || now >= Date.parse(c.startsAt)) return null;
  return <Link href="/new-year-2026" style={{ display: 'block', padding: '15px 24px', textAlign: 'center', background: '#43162d', color: '#f5dbb0', fontSize: 14, letterSpacing: '.03em' }}>
    31 DECEMBER · {c.artist} · {c.salesOpen ? 'Book New Year tickets' : 'Explore NYE Revelry'} ↗
  </Link>;
}
