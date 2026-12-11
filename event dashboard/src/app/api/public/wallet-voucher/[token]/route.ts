import { NextRequest, NextResponse } from 'next/server';
import { verifyWalletVoucherToken } from '@/lib/signed-url';
import { lookupWallet } from '@/lib/wallet';
import { getDb } from '@/lib/db';
import { walletVoucherPdf } from '@/lib/whatsapp/wallet-voucher-pdf';
import { readVoucherMedia } from '@/lib/whatsapp/wallet-delivery-state';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Media fetch for Interakt. A purpose-specific, expiring token replaces login. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token: filename } = await ctx.params;
  const prepared = filename.endsWith('.pdf');
  const token = prepared ? filename.slice(0, -4) : filename;
  const payload = verifyWalletVoucherToken(token);
  const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
  if (!payload) return NextResponse.json({ ok: false, message: 'Invalid or expired voucher link.' }, { status: 401, headers });
  const wallet = lookupWallet(payload.txnId);
  if (!wallet) return NextResponse.json({ ok: false, message: 'Wallet not found.' }, { status: 404, headers });
  if (wallet.status !== 'active' || (wallet.expires_at && wallet.expires_at <= Date.now())) {
    return NextResponse.json({ ok: false, message: 'This voucher is no longer active.' }, { status: 410, headers });
  }
  // New media links always serve the already validated, immutable bytes. Old
  // links remain usable, with the same signature, expiry and wallet checks.
  const pdf = prepared ? readVoucherMedia(getDb(), token, wallet.txn_id) : await walletVoucherPdf(wallet);
  if (!pdf) return NextResponse.json({ ok: false, message: 'Voucher attachment unavailable. Please request a new copy.' }, { status: 410, headers });
  return new NextResponse(pdf as unknown as BodyInit, {
    headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Length': String(pdf.length),
      'Content-Disposition': 'inline; filename="Cover Voucher Issue.pdf"', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function HEAD(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const response = await GET(req, ctx);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}
