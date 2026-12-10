import { NextRequest, NextResponse } from 'next/server';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { orderForToken, saleReceipt, SaleError } from '@/lib/ticket-sales';
import { saleFailure } from '@/lib/ticket-sales-http';
export const runtime = 'nodejs';
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params; const order = orderForToken(token);
    if (order.status !== 'confirmed') throw new SaleError('A pass is available only for a confirmed booking.', 409);
    const r = saleReceipt(order); const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    let page = pdf.addPage([595, 842]); let y = 810;
    const clean = (s: string) => s.replace(/₹/g, 'INR ').replace(/[—–·]/g, '-').replace(/[^\x20-\x7e\n]/g, '');
    const write = (text: string, size = 12, strong = false) => {
      const f = strong ? bold : font;
      for (const paragraph of clean(text).split('\n')) {
        let line = '';
        const draw = (line: string) => {
          if (y - size - 7 < 55) { page = pdf.addPage([595, 842]); y = 810; }
          y -= size + 7;
          page.drawText(line, { x: 50, y, size, font: f, color: rgb(.16,.08,.12) });
        };
        for (const word of paragraph.split(/\s+/)) {
          const candidate = line ? `${line} ${word}` : word;
          if (line && f.widthOfTextAtSize(candidate, size) > 495) { draw(line); line = ''; }
          for (const character of (line ? ` ${word}` : word)) {
            if (f.widthOfTextAtSize(line + character, size) > 495) { draw(line); line = ''; }
            line += character;
          }
        }
        draw(line);
      }
    };
    write(`AKAN / ${r.mode === 'test' ? 'TEST TICKET - NOT VALID FOR ENTRY' : 'ADMISSION PASS'}`, 12, true);
    write(r.event.title, 28, true); write(r.event.artist, 20, true);
    write(new Date(r.event.startsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' }) + ' IST');
    write(r.event.venue); y -= 10;
    const base = (process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://events.akanhyd.com').replace(/\/$/, '');
    const qr = await pdf.embedPng(await QRCode.toBuffer(`${base}/admin/ticket-sales?ticket=${token}`, { width: 400, margin: 2, errorCorrectionLevel: 'M' }));
    page.drawImage(qr, { x: 192, y: y - 210, width: 210, height: 210 }); y -= 235;
    write(r.name, 18, true); write(`Booking ${r.id} | ${r.pax} guests`, 12, true);
    for (const l of r.lines) write(`${l.quantity} x ${l.name} (${l.tier}) - ${l.quantity * l.pax} guests - INR ${(l.pricePaise * l.quantity / 100).toLocaleString('en-IN')}`);
    if (r.coupon) write(`Discount (${r.coupon.code}): -INR ${(r.discountPaise / 100).toLocaleString('en-IN')}`);
    write(`Paid in full: INR ${(r.totalPaise / 100).toLocaleString('en-IN')} | Razorpay`, 14, true);
    write(r.event.taxMode === 'inclusive' ? 'Price includes applicable taxes.' : `Includes added tax: INR ${(r.taxPaise / 100).toLocaleString('en-IN')}`);
    write('Keep this pass private. Staff will scan it at entry. Each guest can be checked in once.');
    write('Package inclusions', 13, true); write(r.event.inclusions);
    write('Entry terms', 13, true); write(r.event.terms);
    write('Cancellation policy', 13, true); write(r.event.cancellationPolicy);
    write(`Support: ${r.event.supportPhone}`);
    return new NextResponse(new Uint8Array(await pdf.save()), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="AKAN-${r.id}.pdf"`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });
  } catch (e) { return saleFailure(e); }
}
