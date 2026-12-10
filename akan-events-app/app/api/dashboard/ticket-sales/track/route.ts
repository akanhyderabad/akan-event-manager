import { NextRequest } from 'next/server';
import { dashboardBaseUrl, dashboardProxyHeaders } from '@/app/api/dashboard/_proxy';
export const dynamic = 'force-dynamic';
export async function POST(req: NextRequest) {
  // OpenLiteSpeed can append an identical Origin header. Reject conflicting values.
  const origins = (req.headers.get('origin') || '').split(',').map(value => value.trim());
  const origin = origins[0] && origins.every(value => value === origins[0]) ? origins[0] : null;
  if (origin !== new URL(req.url).origin && origin !== 'https://events.akanhyd.com') return new Response(null, { status: 403 });
  if (req.headers.get('sec-fetch-site') === 'cross-site' || !req.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 403 });
  const reader = req.body?.getReader(); if (!reader) return new Response(null, { status: 400 });
  let body = ''; let size = 0; const decoder = new TextDecoder();
  while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 1024) { await reader.cancel(); return new Response(null, { status: 413 }); } body += decoder.decode(value, { stream: true }); }
  body += decoder.decode();
  try {
    // TLS terminates at the live reverse proxy; retain the validated browser origin.
    const headers = dashboardProxyHeaders(req, { 'Content-Type': 'application/json' });
    headers.set('origin', origin!);
    const response = await fetch(`${dashboardBaseUrl()}/api/ticket-sales/track`, { method: 'POST', body, headers, cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return new Response(null, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
  } catch { return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
}
