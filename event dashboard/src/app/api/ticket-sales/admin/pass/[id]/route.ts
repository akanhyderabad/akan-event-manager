import { NextRequest } from 'next/server';
import { saleOrder, SaleError } from '@/lib/ticket-sales';
import { saleStaff, saleFailure } from '@/lib/ticket-sales-http';
import { GET as downloadPass } from '@/app/api/ticket-sales/pass/[token]/route';
export const runtime = 'nodejs';
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await saleStaff(); const { id } = await params; const order = saleOrder(id);
    if (!order) throw new SaleError('Booking not found.', 404);
    return downloadPass(req, { params: Promise.resolve({ token: order.access_token }) });
  } catch (e) { return saleFailure(e); }
}
