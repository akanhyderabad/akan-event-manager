import { NextRequest } from 'next/server';
import { checkInSale, orderForToken, recordSaleRefund, saleAdminData, saleReceipt, saveSaleConfig, SaleError } from '@/lib/ticket-sales';
import { saleStaff, saleJson, saleFailure } from '@/lib/ticket-sales-http';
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
    if (body.action === 'save') return saleJson({ ok: true, config: saveSaleConfig(body.config, actor) });
    if (body.action === 'lookup') return saleJson({ ok: true, booking: saleReceipt(orderForToken(String(body.token || ''))) });
    if (body.action === 'checkin') return saleJson({ ok: true, booking: saleReceipt(checkInSale(body.id, body.pax, body.requestId, actor)) });
    if (body.action === 'refund') return saleJson({ ok: true, booking: saleReceipt(recordSaleRefund(body.id, body.method, body.reference, body.reason, actor)) });
    throw new SaleError('Unknown action.');
  } catch (e) { return saleFailure(e); }
}
