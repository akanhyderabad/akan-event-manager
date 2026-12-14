'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PhoneInput } from '@/components/PhoneInput';

interface Me { role: 'host' | 'manager' | 'cashier' | 'captain' | 'entry'; name: string }

type Health = 'not_configured' | 'untested' | 'healthy' | 'error';
interface StatusResponse {
  ok: boolean;
  health: Health;
  businessPhone?: string;
  lastAttempt?: {
    at: number;
    by: string;
    template?: string;
    to?: string;
    ok?: boolean;
    status?: number;
    error?: string;
  };
}

const MASKED = '••••••••';

export default function WhatsAppSettingsPage() {
  const router = useRouter();

  const [me, setMe] = useState<Me | null>(null);
  const [meLoaded, setMeLoaded] = useState(false);

  const [config, setConfig] = useState<{ secretMasked: boolean; businessPhone: string }>({
    secretMasked: false,
    businessPhone: '',
  });
  const [loaded, setLoaded] = useState(false);

  // Form state
  const [apiSecret, setApiSecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [imageVoucherTemplate, setImageVoucherTemplate] = useState('');
  const [imageVoucherLanguage, setImageVoucherLanguage] = useState('en');
  const [deliveryStats, setDeliveryStats] = useState<Array<{ format: string; total: number; delivered: number; failed: number; pending: number }> | null>(null);
  const [businessPhone, setBusinessPhone] = useState('');
  /** When true, OTP_PROVIDER is set to 'whatsapp' (Interakt). When false, falls back to 'console'. */
  const [useWhatsAppForOtp, setUseWhatsAppForOtp] = useState(false);
  /** Automatically send the selected attachment after wallet issue. */
  const [autoSendPass, setAutoSendPass] = useState(false);
  const [passTemplate, setPassTemplate] = useState('akan_cover_pass');
  const [passTemplateLang, setPassTemplateLang] = useState('en');
  const [passFormat, setPassFormat] = useState<'image' | 'pdf'>('image');
  const [voucherTemplate, setVoucherTemplate] = useState('');
  const [voucherLanguage, setVoucherLanguage] = useState('en');
  const [autoSendTicket, setAutoSendTicket] = useState(false);
  const [ticketTemplate, setTicketTemplate] = useState('');
  const [ticketLanguage, setTicketLanguage] = useState('en');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  // Test-send state
  const [testTemplate, setTestTemplate] = useState<'akan_login_otp' | 'reservation_confirmed' | 'ticket_confirmed'>('akan_login_otp');
  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Connection health (reads latest test-send audit row)
  const [status, setStatus] = useState<StatusResponse | null>(null);
  function refreshStatus() {
    fetch('/api/settings/whatsapp/cover-delivery', { cache: 'no-store' })
      .then(r => r.json()).then(d => { if (d.ok) setDeliveryStats(d.formats); }).catch(() => { setDeliveryStats(null); });
    fetch('/api/settings/whatsapp/status')
      .then((r) => r.json())
      .then((d: StatusResponse) => { if (d.ok) setStatus(d); })
      .catch(() => { /* non-blocking */ });
  }

  // ─── Role gate ───────────────────────────────────────────────────────────
  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => {
        if (!d?.ok) { router.replace('/login'); return; }
        if (d.user.role !== 'host') { router.replace('/admin/settings'); return; }
        setMe(d.user);
        setMeLoaded(true);
      });
  }, [router]);

  // ─── Load existing config + connection health ────────────────────────────
  useEffect(() => {
    if (!meLoaded) return;
    fetch('/api/config').then((r) => r.json()).then((d) => {
      if (!d?.ok) return;
      const c = d.config as Record<string, string>;
      setConfig({
        secretMasked: c.INTERAKT_API_SECRET === MASKED,
        businessPhone: c.INTERAKT_BUSINESS_PHONE || '',
      });
      setBusinessPhone(c.INTERAKT_BUSINESS_PHONE || '');
      setApiSecret(c.INTERAKT_API_SECRET === MASKED ? MASKED : '');
      setWebhookSecret(c.INTERAKT_WEBHOOK_SECRET === MASKED ? MASKED : '');
      setImageVoucherTemplate(c.WALLET_PASS_VOUCHER_TEMPLATE || '');
      setImageVoucherLanguage(c.WALLET_PASS_VOUCHER_TEMPLATE_LANG || 'en');
      setUseWhatsAppForOtp(c.OTP_PROVIDER === 'whatsapp');
      const autoVal = (c.AUTO_SEND_WHATSAPP_PASS || '0').trim().toLowerCase();
      setAutoSendPass(autoVal === '1' || autoVal === 'true');
      setPassTemplate(c.WALLET_PASS_TEMPLATE || 'akan_cover_pass');
      setPassTemplateLang(c.WALLET_PASS_TEMPLATE_LANG || 'en');
      setPassFormat(c.WALLET_PASS_FORMAT === 'pdf' ? 'pdf' : 'image');
      setVoucherTemplate(c.WALLET_VOUCHER_TEMPLATE || '');
      setVoucherLanguage(c.WALLET_VOUCHER_TEMPLATE_LANG || 'en');
      setAutoSendTicket(c.AUTO_SEND_WHATSAPP_TICKET === '1');
      setTicketTemplate(c.TICKET_PASS_TEMPLATE || '');
      setTicketLanguage(c.TICKET_PASS_TEMPLATE_LANG || 'en');
      setLoaded(true);
    });
    refreshStatus();
  }, [meLoaded]);

  if (!meLoaded || !loaded) {
    return <div className="max-w-3xl mx-auto px-4 py-8 text-slate-400">Loading…</div>;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (autoSendPass && passFormat === 'pdf' && !voucherTemplate.trim()) {
      setError('Enter the approved PDF document template before enabling automatic PDF delivery.');
      return;
    }
    setSaving(true); setError(null); setSaved(null);
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            AUTO_SEND_WHATSAPP_TICKET: autoSendTicket ? '1' : '0',
            TICKET_PASS_TEMPLATE: ticketTemplate.trim(),
            TICKET_PASS_TEMPLATE_LANG: ticketLanguage.trim() || 'en',
            INTERAKT_API_SECRET: apiSecret,
            INTERAKT_WEBHOOK_SECRET: webhookSecret,
            WALLET_PASS_VOUCHER_TEMPLATE: imageVoucherTemplate.trim(),
            WALLET_PASS_VOUCHER_TEMPLATE_LANG: imageVoucherLanguage.trim() || 'en',
            INTERAKT_BUSINESS_PHONE: businessPhone,
            // Flip the OTP delivery channel together with credentials so the
            // host has one save button for the whole flow.
            OTP_PROVIDER: useWhatsAppForOtp ? 'whatsapp' : 'console',
            // Separate template names preserve existing image header approvals.
            AUTO_SEND_WHATSAPP_PASS: autoSendPass ? '1' : '0',
            WALLET_PASS_TEMPLATE: passTemplate.trim() || 'akan_cover_pass',
            WALLET_PASS_TEMPLATE_LANG: passTemplateLang.trim() || 'en',
            WALLET_PASS_FORMAT: passFormat,
            WALLET_VOUCHER_TEMPLATE: voucherTemplate.trim(),
            WALLET_VOUCHER_TEMPLATE_LANG: voucherLanguage.trim() || 'en',
          },
        }),
      });
      const d = await res.json();
      if (!d.ok) { setError(d.message || 'Save failed.'); return; }
      setSaved('Saved.');
      setConfig({
        secretMasked: d.config.INTERAKT_API_SECRET === MASKED,
        businessPhone: d.config.INTERAKT_BUSINESS_PHONE || '',
      });
      // Re-mask the field if a real secret is now stored
      if (d.config.INTERAKT_API_SECRET === MASKED) setApiSecret(MASKED);
      if (d.config.INTERAKT_WEBHOOK_SECRET === MASKED) setWebhookSecret(MASKED);
      refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSaving(false);
      setTimeout(() => setSaved(null), 3000);
    }
  }

  async function testSend(e: React.FormEvent) {
    e.preventDefault();
    setTesting(true); setTestResult(null);
    try {
      const res = await fetch('/api/settings/whatsapp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template: testTemplate, phone: testPhone }),
      });
      const d = await res.json();
      setTestResult({
        ok: !!d.ok,
        message: d.ok
          ? `Sent to ${d.to}${d.messageId ? ` (msg ${d.messageId})` : ''}`
          : `Failed: ${d.message || 'unknown error'}`,
      });
      refreshStatus();
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Network error' });
      refreshStatus();
    } finally {
      setTesting(false);
    }
  }

  function fmtAgo(ms: number): string {
    const diff = Date.now() - ms;
    if (diff < 60_000) return 'just now';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} h ago`;
    return new Date(ms).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  const connected = config.secretMasked && !!config.businessPhone;
  const health: Health = status?.health ?? (connected ? 'untested' : 'not_configured');

  const statusPillClass =
    health === 'healthy'        ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
    health === 'error'          ? 'bg-rose-50    text-rose-700    border-rose-200'    :
    health === 'untested'       ? 'bg-amber-50   text-amber-700   border-amber-200'   :
                                  'bg-slate-50   text-slate-600   border-slate-200';
  const statusLabel =
    health === 'healthy'        ? 'Connected · Healthy' :
    health === 'error'          ? 'Connection Issue' :
    health === 'untested'       ? 'Saved · Untested' :
                                  'Not configured';

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 md:py-8">
      <button
        type="button"
        onClick={() => router.push('/admin/settings')}
        className="text-xs text-slate-500 hover:text-slate-900 flex items-center gap-1 mb-2"
      >
        ← Back to Settings
      </button>

      <div className="text-[11px] tracking-widest uppercase text-slate-400">Configuration</div>
      <div className="flex items-center justify-between gap-3 flex-wrap mt-1">
        <h1 className="text-2xl font-bold text-slate-900">WhatsApp</h1>
        <span className={`text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full border ${statusPillClass}`}>
          {statusLabel}
        </span>
      </div>
      <p className="text-sm text-slate-500 mt-1 max-w-2xl">
        Configure WhatsApp delivery via Interakt. Used for OTP login, reservation
        confirmations, ticket confirmations and cover vouchers. Only the host can edit these settings.
      </p>

      {/* Connection health banner */}
      {health === 'error' && status?.lastAttempt && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-rose-500 text-white flex items-center justify-center font-bold flex-shrink-0">!</div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-rose-800">Connection issue detected</div>
              <div className="text-xs text-rose-700/90 mt-1">
                <span className="font-mono">{status.lastAttempt.status ?? '—'}</span>
                {' · '}
                {status.lastAttempt.error || 'unknown error'}
              </div>
              <div className="text-[11px] text-rose-700/70 mt-1">
                Last attempt: {fmtAgo(status.lastAttempt.at)}
                {status.lastAttempt.template ? ` · template ${status.lastAttempt.template}` : ''}
                {status.lastAttempt.to ? ` · to ${status.lastAttempt.to}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={refreshStatus}
              className="text-xs font-semibold text-rose-700 hover:text-rose-900 px-2.5 py-1 rounded-full bg-white border border-rose-200 self-start"
            >
              Refresh
            </button>
          </div>
        </div>
      )}
      {health === 'healthy' && status?.lastAttempt && (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center font-bold flex-shrink-0">✓</div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-emerald-800">All systems go</div>
            <div className="text-[11px] text-emerald-700/80">
              Last successful send {fmtAgo(status.lastAttempt.at)}
              {status.lastAttempt.template ? ` · ${status.lastAttempt.template}` : ''}
            </div>
          </div>
        </div>
      )}
      {health === 'untested' && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Credentials saved but the integration hasn't been tested yet. Run a test send below to verify.
        </div>
      )}

      {/* Credentials */}
      <form onSubmit={save} className="card mt-6 space-y-4">
        <div className="text-xs uppercase tracking-widest text-slate-500">Credentials</div>

        <div>
          <label className="label">Provider</label>
          <input className="input bg-slate-50 cursor-not-allowed" value="Interakt" readOnly />
        </div>

        <div>
          <label className="label">
            API Secret <span className="text-rose-600">*</span>
          </label>
          <input
            className="input font-mono"
            type="password"
            value={apiSecret}
            onChange={(e) => setApiSecret(e.target.value)}
            placeholder={config.secretMasked ? '••••••••  (set — replace to update)' : 'Paste Interakt API secret'}
            autoComplete="off"
          />
          <div className="text-xs text-slate-500 mt-1.5">
            From Interakt → Developer Settings → API Keys. Stored as a write-only secret;
            never returned in API responses after save.
          </div>
        </div>

        <div>
          <label className="label">WhatsApp Business phone number <span className="text-rose-600">*</span></label>
          <PhoneInput
            value={businessPhone}
            onChange={setBusinessPhone}
            placeholder="10-digit mobile number"
            required
          />
          <div className="text-xs text-slate-500 mt-1.5">
            The verified sender number from your Interakt dashboard. Display-only —
            Interakt knows the sender from your account; this is shown on the
            Settings page so operators can confirm the right account is connected.
          </div>
        </div>

        {/* OTP delivery channel toggle */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="mt-1 accent-brand-500 cursor-pointer"
              checked={useWhatsAppForOtp}
              onChange={(e) => setUseWhatsAppForOtp(e.target.checked)}
              disabled={!config.secretMasked && !apiSecret}
            />
            <div className="flex-1">
              <div className="text-sm font-semibold text-slate-900">
                Use WhatsApp for OTP login
              </div>
              <div className="text-xs text-slate-500 mt-1">
                When ON, login OTPs are sent via the approved <span className="font-mono">akan_login_otp</span>
                {' '}template (Auto-fill on Android, Copy code button). When OFF, codes print to the
                server console for dev mode.
              </div>
              {!config.secretMasked && !apiSecret && (
                <div className="text-[11px] text-amber-700 mt-1.5">
                  Save an Interakt API secret first to enable this toggle.
                </div>
              )}
            </div>
          </label>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Cover vouchers</h2>
          <p className="text-xs text-slate-600">Send a voucher to the customer’s WhatsApp number after issuing a wallet. Automatic sends and staff resends use the attachment selected below.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="voucher-template" className="label text-xs">Approved PDF template name</label>
              <input id="voucher-template" className="input font-mono text-sm" value={voucherTemplate}
                onChange={(e) => setVoucherTemplate(e.target.value)} placeholder="cover_issued" />
            </div>
            <div>
              <label htmlFor="voucher-language" className="label text-xs">PDF template language</label>
              <input id="voucher-language" className="input text-sm" value={voucherLanguage}
                onChange={(e) => setVoucherLanguage(e.target.value)} placeholder="en" maxLength={10} />
            </div>
          </div>
          <details className="text-xs text-slate-600">
            <summary className="cursor-pointer font-medium">PDF template setup</summary>
            <p className="mt-2">Use a Document header with no buttons. Akan's approved <span className="font-mono">cover_issued</span> template uses customer name, cover amount, QR code ID and expiry in IST. New wallet messages include the guest’s PIN beside the QR code ID. The ID matches the attached PDF.</p>
            <p className="mt-2">Other template names use the five-variable message below and need their own approval. The existing <span className="font-mono">cover_issued</span> message does not include a wallet link.</p>
            <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-white border border-slate-200 p-3 font-sans">{`Hi {{1}},

A cover has been generated for your account at {{2}}.
Cover amount: ₹{{3}}
Cover ID: {{4}}
The cover details are attached as a PDF.
View balance or top up: {{5}}

This is an automated update.`}</pre>
            <p className="mt-2">Attachments need a publicly accessible HTTPS website. Sending is unavailable from a local preview.</p>
          </details>
          <label className="flex items-center gap-3 cursor-pointer text-sm font-medium">
            <input type="checkbox" className="accent-brand-500" checked={autoSendPass}
              onChange={(e) => setAutoSendPass(e.target.checked)} disabled={!config.secretMasked && !apiSecret} />
            Automatically send on wallet issue
          </label>
          <div>
            <label htmlFor="auto-pass-format" className="label text-xs">Voucher attachment (including resends)</label>
            <select id="auto-pass-format" className="input" value={passFormat}
              onChange={(e) => setPassFormat(e.target.value as 'image' | 'pdf')}>
              <option value="image">Image pass</option>
              <option value="pdf">PDF voucher</option>
            </select>
          </div>
          {passFormat === 'image' && (
            <div className="space-y-3">
              <label className="block text-sm">Approved image voucher template (with PIN)
                <input className="input font-mono" value={imageVoucherTemplate} onChange={e => setImageVoucherTemplate(e.target.value)} placeholder="cover_issued_image" maxLength={100} />
              </label>
              <label className="block text-sm">Image voucher language
                <input className="input" value={imageVoucherLanguage} onChange={e => setImageVoucherLanguage(e.target.value)} placeholder="en" maxLength={10} />
              </label>
              <p className="text-xs text-slate-600">Requires a separately approved IMAGE header template, no buttons, with four body values: guest name, cover amount, Cover ID with PIN, expiry in IST. The PIN stays in the guest’s message, never in the image or staff screens. A PDF template cannot be reused with an image attachment.</p>
              <details className="text-xs text-slate-600"><summary className="cursor-pointer">Suggested image template text</summary>
                <pre className="mt-2 whitespace-pre-wrap font-sans">{`Hi {{1}}, your cover at Akan Hyderabad is ready.
Cover amount: ₹{{2}}
Cover ID and PIN: {{3}}
Valid until: {{4}}
Show the attached QR voucher to redeem your cover. Keep your voucher and PIN private.`}</pre>
              </details>
              {!imageVoucherTemplate.trim() && <p className="text-sm text-amber-800">Using the legacy image template below. It does not send the guest’s PIN. Configure the approved image voucher template before switching from PDF.</p>}
              <details className="text-xs text-slate-600"><summary className="cursor-pointer">Legacy image template</summary>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
              <div>
                <label htmlFor="image-pass-template" className="label text-xs">Image template name</label>
                <input id="image-pass-template" className="input font-mono text-sm" value={passTemplate}
                  onChange={(e) => setPassTemplate(e.target.value)} placeholder="akan_cover_pass" />
              </div>
              <div>
                <label htmlFor="image-pass-language" className="label text-xs">Image template language</label>
                <input id="image-pass-language" className="input text-sm" value={passTemplateLang}
                  onChange={(e) => setPassTemplateLang(e.target.value)} placeholder="en" maxLength={10} />
              </div>
              </div></details>
            </div>
          )}
        </div>

        <section className="rounded-xl border border-slate-200 p-4 space-y-3">
          <h2 className="font-semibold">Cover delivery tracking</h2>
          <p className="text-sm text-slate-600">In Interakt’s webhook settings, subscribe to API message Sent, Delivered, Read and Failed events at <code className="break-all">https://events.akanhyd.com/api/whatsapp/interakt/webhook</code>. Save the same webhook secret here. Availability depends on your Interakt plan.</p>
          <label className="block text-sm">Webhook secret
            <input className="input" type="password" autoComplete="off" value={webhookSecret} onChange={e => setWebhookSecret(e.target.value)} placeholder="Shared secret configured in Interakt" />
          </label>
          <p className="text-xs text-slate-600">First sends in the last 7 days, recorded after this update. Resends and historical sends are excluded. Awaiting confirmation includes accepted messages without a delivery receipt; it is not counted as delivered or failed.</p>
          {deliveryStats === null ? <p className="text-sm">Delivery statistics unavailable.</p> : deliveryStats.length === 0 ? <p className="text-sm">No tracked first sends yet.</p> :
            <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th>Format</th><th>First sends</th><th>Delivered/read</th><th>Failed</th><th>Awaiting confirmation</th></tr></thead>
              <tbody>{deliveryStats.map(row => <tr key={row.format}><th>{row.format === 'image' ? 'Image' : 'PDF'}</th><td>{row.total}</td><td>{row.delivered}</td><td>{row.failed}</td><td>{row.pending}</td></tr>)}</tbody></table></div>}
          <button className="text-sm underline" type="button" onClick={refreshStatus}>Refresh delivery statistics</button>
        </section>

        <section className="border-t border-slate-200 pt-4 space-y-3">
          <h2 className="font-semibold">Paid admission tickets</h2>
          <p className="text-sm text-slate-500">Send the QR ticket PDF to the booking’s WhatsApp number after full payment is confirmed. Existing bookings are sent only when staff choose Send in Ticket Sales.</p>
          <label className="flex gap-2 items-center"><input type="checkbox" checked={autoSendTicket} onChange={e => setAutoSendTicket(e.target.checked)} /> Automatically send new confirmed live tickets</label>
          <label className="block">Approved ticket document template<input className="input" value={ticketTemplate} onChange={e => setTicketTemplate(e.target.value)} placeholder="akan_admission_ticket" maxLength={100} /></label>
          <label className="block">Template language<input className="input" value={ticketLanguage} onChange={e => setTicketLanguage(e.target.value)} placeholder="en" maxLength={10} /></label>
          <p className="text-xs text-slate-500">Use a DOCUMENT header with six body values in order: guest name, event title, event date/time, booking ID, guest count, amount paid. No buttons. The cover voucher and older ticket_confirmed templates cannot be used for admission tickets. Enable only after Meta approval and the ticket delivery service are ready.</p>
        </section>
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 px-4 py-3 text-sm">
            {error}
          </div>
        )}
        {saved && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 px-4 py-3 text-sm">
            {saved}
          </div>
        )}

        <div className="flex gap-3">
          <button className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save credentials'}
          </button>
        </div>
      </form>

      {/* Test send */}
      <form onSubmit={testSend} className="card mt-4 space-y-4">
        <div className="text-xs uppercase tracking-widest text-slate-500">Test send</div>
        <p className="text-sm text-slate-500">
          Fire one of your approved templates to a phone number to confirm Interakt is wired up
          correctly. The recipient will receive a real WhatsApp message with test placeholder values.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label">Template</label>
            <select
              className="input"
              value={testTemplate}
              onChange={(e) => setTestTemplate(e.target.value as 'akan_login_otp' | 'reservation_confirmed' | 'ticket_confirmed')}
            >
              <option value="akan_login_otp">akan_login_otp — Login OTP (Auth)</option>
              <option value="reservation_confirmed">reservation_confirmed — Reservation Confirmation</option>
              <option value="ticket_confirmed">ticket_confirmed — Ticket Confirmation</option>
            </select>
          </div>
          <div>
            <label className="label">Send to (phone)</label>
            <PhoneInput
              value={testPhone}
              onChange={setTestPhone}
              placeholder="10-digit mobile number"
              required
            />
          </div>
        </div>

        {testResult && (
          <div className={`rounded-lg border px-4 py-3 text-sm ${
            testResult.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}>
            {testResult.message}
          </div>
        )}

        <div className="flex gap-3">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={testing || !connected}
            title={!connected ? 'Save credentials first' : ''}
          >
            {testing ? 'Sending…' : 'Send test'}
          </button>
          {!connected && (
            <span className="text-xs text-slate-500 self-center">Save credentials first to enable test send.</span>
          )}
        </div>
      </form>

      <div className="mt-6 text-xs text-slate-400">
        Logged in as <span className="font-medium text-slate-600">{me?.name}</span> (host).
        Every save and test-send is recorded in the audit log.
      </div>
    </div>
  );
}
