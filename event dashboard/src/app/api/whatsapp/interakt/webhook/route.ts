import { NextRequest, NextResponse } from 'next/server';
import { getConfig, getDb } from '@/lib/db';
import { parseInteraktReceipt, verifyInteraktSignature } from '@/lib/whatsapp/interakt-receipt';
import { recordWalletReceipt } from '@/lib/whatsapp/wallet-delivery-state';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BYTES = 256_000;
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(req: NextRequest) {
  const secret = getConfig('INTERAKT_WEBHOOK_SECRET', '');
  if (!secret) return NextResponse.json({ ok: false }, { status: 503, headers });
  if (Number(req.headers.get('content-length')) > MAX_BYTES) return NextResponse.json({ ok: false }, { status: 413, headers });
  const reader = req.body?.getReader();
  if (!reader) return NextResponse.json({ ok: false }, { status: 400, headers });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) { await reader.cancel(); return NextResponse.json({ ok: false }, { status: 413, headers }); }
      chunks.push(value);
    }
  } catch { return NextResponse.json({ ok: false }, { status: 400, headers }); }
  const raw = Buffer.concat(chunks);
  if (!verifyInteraktSignature(raw, req.headers.get('interakt-signature'), secret)) return NextResponse.json({ ok: false }, { status: 401, headers });
  let payload: unknown;
  try { payload = JSON.parse(raw.toString('utf8')); }
  catch { return NextResponse.json({ ok: false }, { status: 400, headers }); }
  const receipt = parseInteraktReceipt(payload);
  // Unrelated events are acknowledged without storing their content or sending anything.
  if (receipt) recordWalletReceipt(getDb(), receipt);
  return NextResponse.json({ ok: true }, { headers });
}
