'use client';

import { useEffect, useRef, useState } from 'react';

interface Delivery { state: 'not_sent' | 'sending' | 'accepted' | 'uncertain' | 'failed' | 'sent' | 'delivered' | 'read'; lastAttemptAt: number | null; retryAt: number; canRetry: boolean; receiptAt?: number | null; errorCode?: string | null }
const labels: Record<Delivery['state'], string> = {
  not_sent: 'No send recorded yet.',
  sending: 'Preparing and submitting the voucher. Please wait.',
  accepted: 'Interakt accepted the voucher. Delivery to the guest is not yet confirmed.',
  uncertain: 'The last send could not be confirmed. Check Interakt before sending another copy.',
  failed: 'The last attempt failed. Check Interakt and the saved guest number before retrying.',
  sent: 'Sent by WhatsApp. Waiting for delivery to the guest’s device.',
  delivered: 'Delivered to the guest’s WhatsApp.',
  read: 'The guest has read the WhatsApp message.',
};

/** Read-only polling never resends. Send and retry are explicit staff actions. */
export default function CoverVoucherDelivery({ txnId, phone, disabled = false, autoStarted = false }: {
  txnId: string; phone: string; disabled?: boolean; autoStarted?: boolean;
}) {
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [format, setFormat] = useState<'image' | 'pdf'>('pdf');
  const [pinIncluded, setPinIncluded] = useState(false);
  const [receiptsConfigured, setReceiptsConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [refresh, setRefresh] = useState(0);
  const inFlight = useRef(false);
  const sendController = useRef<AbortController | null>(null);
  const url = `/api/whatsapp/wallet-pass/${encodeURIComponent(txnId)}`;

  useEffect(() => {
    let active = true;
    let loading = false;
    let controller: AbortController | null = null;
    async function load() {
      if (loading) return;
      loading = true;
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 10000);
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.message || 'Could not load send status.');
        if (active) {
          setDelivery(data.delivery); setNow(Date.now()); setFormat(data.format);
          setPinIncluded(data.pinIncluded); setReceiptsConfigured(data.receiptsConfigured);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load send status.');
      } finally { clearTimeout(timeout); loading = false; }
    }
    void load();
    const poll = setInterval(() => { void load(); }, 5000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { active = false; controller?.abort(); clearInterval(poll); clearInterval(clock); };
  }, [url, refresh]);

  useEffect(() => () => { sendController.current?.abort(); sendController.current = null; }, []);

  const remaining = delivery ? Math.max(0, Math.ceil((delivery.retryAt - now) / 1000)) : 0;
  const isRetry = delivery?.state !== 'not_sent' && Boolean(delivery);
  const blocked = disabled || !phone || !delivery || busy || remaining > 0 || (isRetry && !confirmed);

  async function send() {
    if (blocked || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(''); setConfirmed(false);
    const controller = new AbortController(); sendController.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}), signal: controller.signal });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || 'Could not confirm sending. Check Interakt before retrying.');
      if (sendController.current !== controller) return;
      setDelivery({ state: 'accepted', lastAttemptAt: Date.now(), retryAt: Date.now() + 60000, canRetry: false });
    } catch (cause) {
      if (sendController.current === controller) {
        setError(controller.signal.aborted ? 'Sending timed out. It may have been accepted. Check Interakt before retrying.'
          : cause instanceof Error ? cause.message : 'Could not confirm sending.');
      }
    } finally {
      clearTimeout(timeout); inFlight.current = false;
      if (sendController.current === controller) { sendController.current = null; setBusy(false); setRefresh(value => value + 1); }
    }
  }

  return <section aria-label="Send cover voucher" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
    <h3 className="font-semibold text-slate-900">Send cover voucher</h3>
    <p className="mt-1 text-sm text-slate-700">{format === 'image' ? 'Image' : 'PDF'} voucher to <strong>{phone || 'the saved guest number'}</strong>. {delivery && (pinIncluded ? 'The guest’s PIN is included in WhatsApp and stays hidden from staff.' : 'The legacy image template does not include a PIN. Ask the host to configure the image voucher template.')}</p>
    <p role="status" className="mt-3 text-sm text-slate-700">{delivery ? labels[delivery.state] : 'Loading send status…'}</p>
    {autoStarted && delivery?.state === 'not_sent' && <p className="mt-2 text-sm text-slate-600">Automatic sending has started. This status will refresh.</p>}
    {delivery?.lastAttemptAt && <p className="mt-1 text-xs text-slate-600">Last attempt: {new Date(delivery.lastAttemptAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' })} IST</p>}
    {delivery?.errorCode && <p role="alert" className="mt-2 text-sm text-rose-700">WhatsApp error {delivery.errorCode}. Check Error Details in Interakt before retrying.</p>}
    <p className="mt-2 text-xs text-slate-600">{receiptsConfigured ? 'Delivery receipts update automatically when Interakt reports them.' : 'Delivery tracking is not connected. Check Delivered, Read or Error Details in Interakt.'} Repeated sends may deliver multiple copies.</p>
    {isRetry && <label className="mt-3 flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={confirmed} disabled={busy || remaining > 0 || disabled}
        onChange={event => setConfirmed(event.target.checked)} />
      I checked Interakt and the guest still needs another copy.
    </label>}
    <button type="button" className="btn btn-primary mt-3 w-full" disabled={blocked} onClick={send}>
      {busy ? 'Sending voucher…' : remaining > 0 ? `Please wait ${remaining}s` : isRetry ? 'Send voucher again' : 'Send voucher on WhatsApp'}
    </button>
    <button type="button" className="mt-3 text-sm underline text-slate-700" disabled={busy}
      onClick={() => { setError(''); setRefresh(value => value + 1); }}>Refresh send status</button>
    {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
  </section>;
}
