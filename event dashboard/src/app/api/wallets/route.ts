import { NextRequest, NextResponse } from 'next/server';
import { issueWallet, listWallets } from '@/lib/wallet';
import { formatExpiry } from '@/lib/expiry';
import { getSession, requireRole } from '@/lib/auth';
import { sendWalletPassWhatsApp } from '@/lib/whatsapp/wallet-pass-send';
import { getConfig } from '@/lib/db';
import QRCode from 'qrcode';
import type { PaymentMethod } from '@/lib/types';
import { resolveRequestOrigin } from '@/lib/request-origin';
import {
  hasAtMostTwoDecimals,
  MAX_WALLET_AMOUNT_INR,
  parseMoneyInput,
} from '@/lib/money';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_METHODS: PaymentMethod[] = ['cash', 'upi', 'card', 'online', 'razorpay', 'comp'];

export async function GET() {
  try {
    const session = await requireRole(['host', 'manager', 'entry', 'captain', 'cashier']);
    if ('forbidden' in session) return NextResponse.json({ ok: false, message: session.message }, { status: session.status });
    const wallets = listWallets().map(({ pin_hash: _pinHash, ...wallet }) => wallet);
    return NextResponse.json({ ok: true, wallets }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    return NextResponse.json({ ok: false, message: errMsg(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ ok: false, message: 'Not authenticated.' }, { status: 401 });
    }
    if (!['host', 'manager', 'entry'].includes(session.role)) {
      return NextResponse.json({ ok: false, message: 'Your role cannot issue wallets.' }, { status: 403 });
    }

    const body = await req.json();
    const { name, phone, email, pax, entryFee, coverIssued, paymentMethod, tableId, eventId, reservationId } = body || {};

    if (!name || typeof name !== 'string') {
      return NextResponse.json({ ok: false, message: 'Name is required.' }, { status: 400 });
    }
    if (!phone || typeof phone !== 'string') {
      return NextResponse.json({ ok: false, message: 'Phone is required.' }, { status: 400 });
    }
    const fee = parseMoneyInput(entryFee);
    const cover = coverIssued != null && !isNaN(Number(coverIssued)) ? parseMoneyInput(coverIssued) : undefined;
    if (!(fee >= 0) || !hasAtMostTwoDecimals(fee)) {
      return NextResponse.json({ ok: false, message: 'Entry fee must be non-negative with up to 2 decimal places.' }, { status: 400 });
    }
    if (fee > MAX_WALLET_AMOUNT_INR) {
      return NextResponse.json({ ok: false, message: `Entry fee cannot exceed Rs ${MAX_WALLET_AMOUNT_INR.toLocaleString('en-IN')}.` }, { status: 400 });
    }
    if (cover !== undefined && (!(cover >= 0) || !hasAtMostTwoDecimals(cover))) {
      return NextResponse.json({ ok: false, message: 'Cover amount must be non-negative with up to 2 decimal places.' }, { status: 400 });
    }
    if ((cover ?? 0) > MAX_WALLET_AMOUNT_INR) {
      return NextResponse.json({ ok: false, message: `Wallet amount cannot exceed Rs ${MAX_WALLET_AMOUNT_INR.toLocaleString('en-IN')}.` }, { status: 400 });
    }
    if (!VALID_METHODS.includes(paymentMethod)) {
      return NextResponse.json({ ok: false, message: 'Invalid payment method.' }, { status: 400 });
    }

    const result = await issueWallet({
      name: String(name).trim(),
      phone: String(phone).trim(),
      email: email ? String(email).trim() : undefined,
      pax: Number(pax) || 1,
      entryFee: fee,
      coverIssued: cover,
      paymentMethod,
      issuedBy: session.name,
      tableId: tableId ? String(tableId) : undefined,
      eventId: eventId ? String(eventId) : undefined,
      reservationId: reservationId ? String(reservationId) : undefined,
    });

    const origin = resolveRequestOrigin(req);
    const captainUrl = `${origin}/admin/redeem?t=${encodeURIComponent(result.txnId)}`;
    const qrDataUrl = await QRCode.toDataURL(captainUrl, { width: 360, margin: 2 });

    // Fire-and-forget WhatsApp send of the configured pass. Never blocks the door
    // staff's response — they get the QR immediately, the customer
    // receives WhatsApp seconds later in parallel. Toggle gated by config
    // (AUTO_SEND_WHATSAPP_PASS = '1' to enable).
    let whatsappQueued = false;
    const autoSend = getConfig('AUTO_SEND_WHATSAPP_PASS', '0').trim();
    if (autoSend === '1' || autoSend.toLowerCase() === 'true') {
      whatsappQueued = true;
      sendWalletPassWhatsApp({
        txnId: result.txnId,
        origin,
        qrCodeId: result.qrCodeId,
        actor: session.name,
      }).catch(() => { /* logged via audit; never block this request */ });
    }

    return NextResponse.json({
      ok: true,
      txnId: result.txnId,
      qrCodeId: result.qrCodeId,
      balance: result.balance,
      expiresAt: result.expiresAt,
      expiresAtLabel: formatExpiry(result.expiresAt),
      captainUrl,
      qrDataUrl,
      whatsappQueued,
      whatsappFormat: getConfig('WALLET_PASS_FORMAT', 'image') === 'pdf' ? 'pdf' : 'image',
    });
  } catch (err) {
    return NextResponse.json({ ok: false, message: errMsg(err) }, { status: 500 });
  }
}

function errMsg(e: unknown) {
  return e instanceof Error ? e.message : 'Server error';
}
