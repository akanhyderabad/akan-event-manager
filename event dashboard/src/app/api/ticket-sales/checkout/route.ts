import { NextRequest } from 'next/server';
import { attachGatewayOrder, rateLimitSale, releaseUnstartedSale, reserveSale, SaleError } from '@/lib/ticket-sales';
import { createRazorpayOrder } from '@/lib/razorpay';
import { saleJson, saleFailure } from '@/lib/ticket-sales-http';
export const runtime = 'nodejs';
export async function POST(req: NextRequest) {
  try {
    rateLimitSale(req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown');
    const { order: held, created } = reserveSale(await req.json());
    let order = held;
    if (created) {
      const result = await createRazorpayOrder({ amount: order.total_paise / 100, receipt: order.id, notes: { ticket_sale_id: order.id, event_id: order.event_id } });
      if (!result.ok || !result.order) {
        releaseUnstartedSale(order.id);
        return saleJson({ ok: false, restart: true, message: 'Payment checkout could not start. Please try again.' }, 502);
      }
      order = attachGatewayOrder(order.id, result.order);
    }
    if (order.status === 'creating') throw new SaleError('Your checkout is still being created. Please retry shortly.', 409);
    if (order.status === 'expired') return saleJson({ ok: false, restart: true, message: 'Your booking hold expired. Review the available tickets and try again.' }, 409);
    return saleJson({ ok: true, token: order.access_token, status: order.status, orderId: order.gateway_order_id, keyId: order.key_id,
      amount: order.total_paise, currency: 'INR', mode: order.mode, expiresAt: order.expires_at });
  } catch (e) { return saleFailure(e); }
}
