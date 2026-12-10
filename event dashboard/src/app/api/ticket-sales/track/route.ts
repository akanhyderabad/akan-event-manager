import { createHash } from 'crypto';
import { recordWebVisit } from '@/lib/ticket-web-analytics';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const limits = new Map<string, { count: number; until: number }>();
const reply = (status = 204) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
export async function POST(req: Request) {
  try {
    const expected = new URL(process.env.PUBLIC_BASE_URL || 'https://events.akanhyd.com').origin;
    if (req.headers.get('origin') !== expected || req.headers.get('sec-fetch-site') === 'cross-site') return reply(403);
    if (!req.headers.get('content-type')?.startsWith('application/json')) return reply(415);
    const now = Date.now();
    // Transient abuse protection, never stored in analytics or sent to another service.
    const key = createHash('sha256').update(`${Math.floor(now / 60000)}:${req.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown'}`).digest('hex');
    const bucket = limits.get(key);
    if (bucket && bucket.until > now && bucket.count >= 300) return reply(429);
    if (bucket && bucket.until > now) bucket.count++;
    else { if (limits.size >= 10000) limits.clear(); limits.set(key, { count: 1, until: now + 60000 }); }
    const reader = req.body?.getReader(); if (!reader) return reply(400);
    let text = ''; let size = 0; const decoder = new TextDecoder();
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 1024) { await reader.cancel(); return reply(413); } text += decoder.decode(value, { stream: true }); }
    text += decoder.decode(); recordWebVisit(JSON.parse(text)); return reply();
  } catch { return reply(400); }
}
