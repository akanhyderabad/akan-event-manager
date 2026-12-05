import { NextRequest } from 'next/server';
import { captureSale, orderForToken, saleReceipt, SaleError } from '@/lib/ticket-sales';
import { fetchCapturedPayment, getRazorpayConfig, verifyCheckoutSignature } from '@/lib/razorpay';
import { saleJson, saleFailure } from '@/lib/ticket-sales-http';
export const runtime = 'nodejs';
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const order = orderForToken(String(body.token || ''));
    if (order.key_id !== getRazorpayConfig().keyId) throw new SaleError('Payment confirmation is pending. Please contact AKAN with your booking reference.', 409);
    if (!order.gateway_order_id || body.razorpay_order_id !== order.gateway_order_id ||
      typeof body.razorpay_payment_id !== 'string' || typeof body.razorpay_signature !== 'string' ||
      !verifyCheckoutSignature(order.gateway_order_id, body.razorpay_payment_id, body.razorpay_signature)) throw new SaleError('Payment signature could not be verified.', 401);
    const payment = await fetchCapturedPayment(body.razorpay_payment_id);
    if (payment.id !== body.razorpay_payment_id || payment.order_id !== order.gateway_order_id) throw new SaleError('Payment reference does not match.', 409);
    if (payment.status !== 'captured') return saleJson({ ok: true, pending: true, booking: saleReceipt(order) }, 202);
    const captured = captureSale(payment, 'razorpay:checkout');
    return saleJson({ ok: true, booking: saleReceipt(captured!) });
  } catch (e) { return saleFailure(e); }
}
