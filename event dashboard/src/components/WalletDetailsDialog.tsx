'use client';

import { useEffect, useRef, useState } from 'react';

interface WalletDetails {
  txnId: string;
  qrCodeId: string;
  guestName: string;
  guestPhone: string;
  balance: number;
  status: string;
  entryFee: number;
  coverIssued: number;
  expiresAt: number | null;
}

const money = (amount: number) => `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const expiryLabel = (ms: number) => new Date(ms).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: true,
});

/** Reopens an existing wallet. Viewing never issues a wallet or sends a message. */
export default function WalletDetailsDialog({ txnId, canSend, onClose, onShowTransactions }: {
  txnId: string;
  canSend: boolean;
  onClose: () => void;
  onShowTransactions: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const actionInFlight = useRef(false);
  const [wallet, setWallet] = useState<WalletDetails | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [qr, setQr] = useState('');
  const [qrError, setQrError] = useState(false);
  const [pin, setPin] = useState('');
  const [action, setAction] = useState<'send' | 'pdf' | 'image' | null>(null);
  const [sendStatus, setSendStatus] = useState<'idle' | 'accepted' | 'uncertain'>('idle');
  const [retryConfirmed, setRetryConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      element?.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setWallet(null);
    setLoadError('');
    setQr('');
    setQrError(false);
    async function load() {
      try {
        const response = await fetch(`/api/wallets/${encodeURIComponent(txnId)}`, {
          cache: 'no-store', signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok || !data.ok || !data.wallet) throw new Error(data.message || 'Could not load this wallet.');
        if (!active) return;
        setWallet(data.wallet);
        // Use the canonical wallet ID, matching the existing Issue Cover QR.
        const url = `${window.location.origin}/admin/redeem?t=${encodeURIComponent(data.wallet.txnId)}`;
        try {
          const QRCode = (await import('qrcode')).default;
          const image = await QRCode.toDataURL(url, { width: 360, margin: 2 });
          if (active) setQr(image);
        } catch {
          if (active) setQrError(true);
        }
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : 'Could not load this wallet.');
      }
    }
    void load();
    return () => { active = false; controller.abort(); };
  }, [txnId, reload]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  const expired = Boolean(wallet?.expiresAt && wallet.expiresAt <= now);
  const activeWallet = wallet?.status === 'active' && !expired;
  const sendAllowed = canSend && activeWallet && Boolean(wallet?.guestPhone);
  const needsConfirmation = sendStatus !== 'idle';

  async function sendVoucher() {
    if (!wallet || !sendAllowed || actionInFlight.current || (needsConfirmation && !retryConfirmed)) return;
    if (pin && !/^\d{4,12}$/.test(pin)) {
      setActionError('Enter the original PIN as 4–12 digits, including any leading zero, or leave it blank.');
      return;
    }
    actionInFlight.current = true;
    setAction('send');
    setActionError('');
    setMessage('');
    setRetryConfirmed(false);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(`/api/whatsapp/wallet-pass/${encodeURIComponent(wallet.txnId)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: 'pdf', ...(pin ? { pin } : {}) }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not confirm sending the voucher.');
      setSendStatus('accepted');
      setPin('');
      setMessage('Accepted by WhatsApp provider. Delivery to the guest is not yet confirmed. Check Interakt for delivery status.');
    } catch (error) {
      setSendStatus('uncertain');
      setActionError(controller.signal.aborted ? 'Sending timed out. Check Interakt before retrying; the voucher may have been accepted.'
        : error instanceof Error ? error.message : 'Could not confirm sending. Check Interakt before retrying.');
    } finally {
      clearTimeout(timeout);
      actionInFlight.current = false;
      setAction(null);
    }
  }

  async function download(format: 'pdf' | 'image') {
    if (!wallet || !canSend || actionInFlight.current) return;
    actionInFlight.current = true;
    setAction(format);
    setActionError('');
    try {
      const response = await fetch(`/api/wallets/${encodeURIComponent(wallet.txnId)}/${format === 'pdf' ? 'pass' : 'image'}`, {
        method: format === 'pdf' ? 'POST' : 'GET', cache: 'no-store',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.message || 'Could not download the voucher.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `cover-pass-${wallet.qrCodeId}.${format === 'pdf' ? 'pdf' : 'png'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not download the voucher.');
    } finally {
      actionInFlight.current = false;
      setAction(null);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="wallet-details-heading"
      className="m-auto w-[calc(100%-2rem)] max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/50"
      onCancel={(event) => { event.preventDefault(); if (!actionInFlight.current) onClose(); }}>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
        <h2 id="wallet-details-heading" className="text-xl font-semibold">Cover voucher</h2>
        <button type="button" autoFocus className="btn btn-secondary" disabled={action !== null} onClick={onClose}>Close</button>
      </div>
      <div className="p-5 sm:p-6">
        {loadError ? (
          <div role="alert">
            <p className="text-rose-700">{loadError}</p>
            <button type="button" className="btn btn-secondary mt-3" onClick={() => setReload((value) => value + 1)}>Retry loading</button>
          </div>
        ) : !wallet ? <p role="status" className="text-slate-500">Loading wallet…</p> : (
          <>
            <div className={`inline-block rounded-lg border px-3 py-1 text-sm ${activeWallet ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
              {activeWallet ? 'Active wallet' : `Wallet ${expired ? 'expired' : wallet.status}`}
            </div>
            <h3 className="mt-4 text-xl font-semibold">{wallet.guestName}</h3>
            <p className="mt-1 text-sm text-slate-600 break-all">{wallet.guestPhone || 'No phone number saved'}</p>
            <p className="mt-1 font-mono text-sm text-slate-600">Cover ID: {wallet.qrCodeId}</p>
            <p className="mt-2 text-sm text-amber-800">
              {wallet.expiresAt ? <>Valid until <strong>{expiryLabel(wallet.expiresAt)} IST</strong></> : 'No expiry date recorded'}
            </p>
            <div className="mt-5 flex flex-col items-center gap-5 sm:flex-row">
              <div className="flex min-h-52 w-52 shrink-0 items-center justify-center rounded-xl bg-white">
                {qr ? <img src={qr} alt="Wallet QR code" width={208} height={208} />
                  : <p className="text-sm text-slate-500">{qrError ? 'QR preview unavailable. Use the captain link below.' : 'Loading QR…'}</p>}
              </div>
              <div className="w-full rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="kpi-label">Spendable balance</div>
                <div className="mt-1 text-3xl font-bold text-emerald-700">{money(wallet.balance)}</div>
                <p className="mt-2 text-xs text-slate-600">Cover loaded: {money(wallet.coverIssued)}</p>
                <p className="mt-1 text-xs text-slate-600">Entry fee: {money(wallet.entryFee)} · Not redeemable</p>
              </div>
            </div>
            {!activeWallet && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This wallet is no longer active. WhatsApp resend is unavailable.</p>}
            {canSend ? (
              <section aria-labelledby="history-voucher-send-heading" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <h3 id="history-voucher-send-heading" className="font-semibold">Send cover voucher</h3>
                <p className="mt-1 text-sm text-slate-700">Send the PDF voucher again to <strong>{wallet.guestPhone || 'the saved guest number'}</strong>.</p>
                <p className="mt-2 text-sm text-slate-600">The original PIN cannot be shown again. If you have it, enter it below to include it in the WhatsApp message. Otherwise, the voucher will be sent without a PIN.</p>
                <label htmlFor="history-voucher-pin" className="label mt-3">Original PIN (optional)</label>
                <input id="history-voucher-pin" className="input" type="password" inputMode="numeric" autoComplete="off"
                  maxLength={12} value={pin} disabled={!sendAllowed || action !== null}
                  onChange={(event) => setPin(event.target.value)} placeholder="Leave blank to send only the voucher" />
                <p className="mt-3 text-xs text-slate-600">Check WhatsApp delivery in Interakt before sending another copy.</p>
                {needsConfirmation && <label className="mt-3 flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={retryConfirmed} disabled={action !== null}
                    onChange={(event) => setRetryConfirmed(event.target.checked)} />
                  I checked Interakt and want to send another copy.
                </label>}
                <button type="button" className="btn btn-primary mt-3 w-full" onClick={sendVoucher}
                  disabled={!sendAllowed || action !== null || (needsConfirmation && !retryConfirmed)}>
                  {action === 'send' ? 'Sending voucher…' : sendStatus === 'accepted' && !retryConfirmed ? 'Accepted for delivery' : 'Send PDF voucher again'}
                </button>
                {!wallet.guestPhone && <p className="mt-2 text-sm text-rose-700">No customer WhatsApp number is saved for this wallet.</p>}
              </section>
            ) : <p className="mt-4 text-sm text-slate-600">A host, manager or entry staff member can download or resend this voucher.</p>}
            {message && <p role="status" className="mt-3 text-sm text-emerald-800">{message}</p>}
            {actionError && <p role="alert" className="mt-3 text-sm text-rose-700">{actionError}</p>}
            {canSend && <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <button type="button" className="btn btn-secondary flex-1" disabled={action !== null} onClick={() => download('pdf')}>
                {action === 'pdf' ? 'Downloading…' : 'Download voucher PDF'}
              </button>
              <button type="button" className="btn btn-secondary flex-1" disabled={action !== null} onClick={() => download('image')}>
                {action === 'image' ? 'Downloading…' : 'Save QR image'}
              </button>
            </div>}
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <a className="btn btn-secondary flex-1" href={`/admin/redeem?t=${encodeURIComponent(wallet.txnId)}`} target="_blank" rel="noreferrer">Open captain link</a>
              <button type="button" className="btn btn-secondary flex-1" disabled={action !== null} onClick={onShowTransactions}>Show wallet transactions</button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
