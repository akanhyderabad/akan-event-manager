import { NextRequest } from 'next/server';
import { listSaleCoupons, saveSaleCoupon } from '@/lib/ticket-coupons';
import { saleFailure, saleJson, saleStaff } from '@/lib/ticket-sales-http';
import { SaleError } from '@/lib/ticket-sales-error';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET() {
  try { await saleStaff(); return saleJson({ ok: true, coupons: listSaleCoupons() }); }
  catch (error) { return saleFailure(error); }
}
export async function POST(req: NextRequest) {
  try {
    const staff = await saleStaff();
    const origin = req.headers.get('origin');
    const expected = process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || req.url;
    if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== new URL(expected).origin)) throw new SaleError('Please save coupons from the AKAN admin page.', 403);
    return saleJson({ ok: true, coupon: saveSaleCoupon(await req.json(), `${staff.sub}:${staff.name}`) });
  } catch (error) { return saleFailure(error); }
}
