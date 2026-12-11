import { getConfig } from '@/lib/db';
import { getEvent } from '@/lib/events';
import { getWalletQrCode, lookupWallet } from '@/lib/wallet';
import { generatePassPdf } from '@/lib/pdf/pass';

export function walletVoucherPdf(wallet: NonNullable<ReturnType<typeof lookupWallet>>) {
  const eventId = (wallet as typeof wallet & { event_id?: string | null }).event_id;
  const event = eventId ? getEvent(eventId) : null;
  return generatePassPdf({
    txnId: wallet.txn_id, qrCodeId: getWalletQrCode(wallet.txn_id),
    guestName: wallet.name || 'Guest', coverAmount: wallet.cover_issued,
    eventName: event?.name || getConfig('EVENT_NAME', ''),
    venueName: getConfig('VENUE_NAME', 'AKAN Hyderabad'),
    venueLogo: getConfig('VENUE_LOGO', '') || undefined, expiresAt: wallet.expires_at,
  });
}
