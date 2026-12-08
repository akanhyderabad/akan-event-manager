import { NextRequest } from 'next/server';
import { checkInSale, orderForToken, recordSaleRefund, saleAdminData, saleOrder, saleReceipt, saveSaleConfig, SaleError } from '@/lib/ticket-sales';
import { saleStaff, saleJson, saleFailure } from '@/lib/ticket-sales-http';
import { queueTicketWhatsApp, sendQueuedTicketWhatsApp } from '@/lib/ticket-whatsapp';
import { listEvents } from '@/lib/events';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET() {
  try { await saleStaff(); return saleJson({ ok: true, ...saleAdminData(), events: listEvents().filter(e => e.event_date === '2026-12-31').map(e => ({ id: e.id, name: e.name, status: e.status })) }); }
  catch (e) { return saleFailure(e); }
}
export async function POST(req: NextRequest) {
  try {
    const staff = await saleStaff(); const body = await req.json(); const actor = `${staff.sub}:${staff.name}`;
    if (body.action === 'whatsapp') {
      const origin = req.headers.get('origin');
      const expected = process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || req.url;
      if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== new URL(expected).origin)) throw new SaleError('Please send from the AKAN admin page.', 403);
      const error = queueTicketWhatsApp(String(body.id || ''), body.revision, body.checkedInterakt === true, actor);
      if (error) throw new SaleError(error, 409);
      await sendQueuedTicketWhatsApp(body.id);
      return saleJson({ ok: true, booking: saleReceipt(saleOrder(body.id)!) });
    }
    if (body.action === 'save') return saleJson({ ok: true, config: saveSaleConfig(body.config, actor) });
    if (body.action === 'lookup') return saleJson({ ok: true, booking: saleReceipt(orderForToken(String(body.token || ''))) });
    if (body.action === 'checkin') return saleJson({ ok: true, booking: saleReceipt(checkInSale(body.id, body.pax, body.requestId, actor)) });
    if (body.action === 'refund') return saleJson({ ok: true, booking: saleReceipt(recordSaleRefund(body.id, body.method, body.reference, body.reason, actor)) });
    throw new SaleError('Unknown action.');
  } catch (e) { return saleFailure(e); }
}
