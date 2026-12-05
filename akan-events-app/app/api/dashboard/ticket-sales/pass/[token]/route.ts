import { NextRequest } from 'next/server';
import { dashboardBaseUrl } from '@/app/api/dashboard/_proxy';
export const dynamic = 'force-dynamic';
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{64}$/.test(token)) return Response.json({ ok: false }, { status: 404 });
  const response = await fetch(`${dashboardBaseUrl()}/api/ticket-sales/pass/${token}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  return new Response(response.body, { status: response.status, headers: { 'Content-Type': response.headers.get('content-type') || 'application/pdf', 'Content-Disposition': response.headers.get('content-disposition') || 'attachment', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });
}
