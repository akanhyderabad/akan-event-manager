import { NextRequest } from 'next/server';
import { saleStaff, saleJson, saleFailure } from '@/lib/ticket-sales-http';
import { webAnalytics } from '@/lib/ticket-web-analytics';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  try {
    await saleStaff(); const params = new URL(req.url).searchParams;
    return saleJson({ ok: true, ...webAnalytics(params.get('from'), params.get('to')) });
  } catch (error) { return saleFailure(error); }
}
