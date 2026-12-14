import { getConfig } from '@/lib/db';
import { getEvent } from '@/lib/events';
import { getWalletQrCode, lookupWallet } from '@/lib/wallet';
import { generatePassImage } from '@/lib/pdf/pass-image';

export function walletVoucherImage(wallet: NonNullable<ReturnType<typeof lookupWallet>>) {
  const eventId = (wallet as typeof wallet & { event_id?: string | null }).event_id;
  const event = eventId ? getEvent(eventId) : null;
  return generatePassImage({
    txnId: wallet.txn_id, qrCodeId: getWalletQrCode(wallet.txn_id),
    guestName: wallet.name || 'Guest', coverAmount: wallet.cover_issued,
    eventName: event?.name || getConfig('EVENT_NAME', ''), eventDate: event?.event_date || getConfig('EVENT_DATE', ''),
    venueName: getConfig('VENUE_NAME', 'AKAN Hyderabad'), expiresAt: wallet.expires_at,
    pax: (wallet as typeof wallet & { pax?: number }).pax, ticket_design: event?.ticket_design,
  });
}
