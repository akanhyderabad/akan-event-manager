import { getPublicEvent } from '@/lib/server-events';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const event = await getPublicEvent(id);
  const unavailable = () => new Response('Poster unavailable', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!event || (event.access_mode && event.access_mode !== 'public')) return unavailable();
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(event.image || '');
  if (!match || match[2].length > 8 * 1024 * 1024) return unavailable();
  const bytes = Buffer.from(match[2], 'base64');
  return new Response(bytes, { headers: { 'Content-Type': `image/${match[1]}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=300' } });
}
