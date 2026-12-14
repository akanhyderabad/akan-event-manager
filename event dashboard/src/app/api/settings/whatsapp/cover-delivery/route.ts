import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { walletDeliverySummary } from '@/lib/whatsapp/wallet-delivery-state';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET() {
  const session = await requireRole(['host']);
  const headers = { 'Cache-Control': 'private, no-store' };
  if ('forbidden' in session) return NextResponse.json({ ok: false, message: session.message }, { status: session.status, headers });
  return NextResponse.json({ ok: true, ...walletDeliverySummary(getDb()) }, { headers });
}
