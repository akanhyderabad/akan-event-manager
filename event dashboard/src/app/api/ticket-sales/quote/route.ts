import { NextRequest } from 'next/server';
import { quoteSale, rateLimitSale } from '@/lib/ticket-sales';
import { saleFailure, saleJson } from '@/lib/ticket-sales-http';
export const runtime = 'nodejs';
export async function POST(req: NextRequest) {
  try {
    rateLimitSale(`quote:${req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'}`);
    return saleJson({ ok: true, quote: quoteSale(await req.json()) });
  } catch (error) { return saleFailure(error); }
}
