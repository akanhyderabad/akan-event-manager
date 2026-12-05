import { NextRequest } from 'next/server';
import { expireHolds, orderForToken, saleReceipt } from '@/lib/ticket-sales';
import { saleJson, saleFailure } from '@/lib/ticket-sales-http';
export const runtime = 'nodejs';
export async function POST(req: NextRequest) {
  try { expireHolds(); const body = await req.json(); return saleJson({ ok: true, booking: saleReceipt(orderForToken(String(body.token || ''))) }); }
  catch (e) { return saleFailure(e); }
}
