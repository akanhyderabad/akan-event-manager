import { NextRequest } from 'next/server';
import { jsonBody, proxyJson } from '@/app/api/dashboard/_proxy';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ action: string }> };
export async function GET(req: NextRequest, { params }: Context) {
  const { action } = await params;
  if (action !== 'catalog') return Response.json({ ok: false }, { status: 404 });
  const response = await proxyJson(req, '/api/ticket-sales/catalog');
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
export async function POST(req: NextRequest, { params }: Context) {
  const { action } = await params;
  if (!['checkout','verify','status','quote'].includes(action)) return Response.json({ ok: false }, { status: 404 });
  const response = await proxyJson(req, `/api/ticket-sales/${action}`, { method: 'POST', body: await jsonBody(req) });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
