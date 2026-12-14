import { NextRequest, NextResponse } from 'next/server';
import { verifyWalletPassToken } from '@/lib/signed-url';
import { lookupWallet } from '@/lib/wallet';
import { getDb } from '@/lib/db';
import { readImageMedia } from '@/lib/whatsapp/wallet-delivery-state';
import { walletVoucherImage } from '@/lib/whatsapp/wallet-voucher-image';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };

/** Signed image download. New .png links serve the exact bytes prepared before send. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const name = (await ctx.params).token;
  const prepared = name.endsWith('.png');
  const token = prepared ? name.slice(0, -4) : name;
  const payload = verifyWalletPassToken(token);
  if (!payload) return NextResponse.json({ ok: false, message: 'Invalid or expired link.' }, { status: 404, headers });
  const wallet = lookupWallet(payload.txnId);
  if (!wallet) return NextResponse.json({ ok: false, message: 'Wallet not found.' }, { status: 404, headers });
  if (wallet.status !== 'active' || (wallet.expires_at && wallet.expires_at <= Date.now())) {
    return NextResponse.json({ ok: false, message: 'Pass no longer valid.' }, { status: 410, headers });
  }
  const png = prepared ? readImageMedia(getDb(), token, wallet.txn_id) : await walletVoucherImage(wallet);
  if (!png) return NextResponse.json({ ok: false, message: 'Attachment unavailable.' }, { status: 404, headers });
  return new NextResponse(png as unknown as BodyInit, {
    status: 200, headers: { ...headers, 'Content-Type': 'image/png', 'Content-Length': String(png.length),
      'Content-Disposition': 'inline; filename="Cover Voucher.png"', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function HEAD(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const response = await GET(req, ctx);
  return new NextResponse(null, { status: response.status, headers: response.headers });
}
