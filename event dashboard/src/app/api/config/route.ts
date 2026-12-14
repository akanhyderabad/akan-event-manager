import { NextRequest, NextResponse } from 'next/server';
import { getAllConfig, getConfig, setConfig } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { requireRole } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Editable config keys. The Settings page exposes the venue-level ones; the
 * event-level fields (EVENT_DATE / CUTOFF / DEFAULT_ENTRY_FEE) remain in the
 * allow-list as legacy fallbacks but are configured per-event in /admin/events
 * — not from the Settings UI.
 */
const EDITABLE_KEYS = new Set([
  // Venue (Settings page)
  'VENUE_NAME',
  'VENUE_DESCRIPTION',
  'VENUE_LOGO',
  'VENUE_ADDRESS',
  'VENUE_CITY',
  'HOST_EMAIL',
  'HOST_PHONE',
  // Terms (Terms page)
  'TNC_TEXT',
  // WhatsApp / Interakt (host-only sub-page)
  'INTERAKT_API_SECRET',
  'INTERAKT_WEBHOOK_SECRET',
  'INTERAKT_BUSINESS_PHONE',
  'OTP_PROVIDER',           // 'console' (dev) | 'whatsapp' (production via Interakt) | 'email'
  'WHATSAPP_OTP_TEMPLATE',  // approved template slug, defaults to 'akan_login_otp'
  'WHATSAPP_OTP_LANGUAGE',  // language code, defaults to 'en'
  // Reservego webhook (host-only sub-page)
  'RESERVEGO_WEBHOOK_SECRET',
  'RESERVEGO_AUTO_CREATE_EVENTS',
  // Meta Pixel + Conversions API (host-only sub-page)
  'META_PIXEL_ID',
  'META_CAPI_ACCESS_TOKEN',
  'META_TEST_EVENT_CODE',
  // Auto-send wallet pass over WhatsApp on issue (host-only WhatsApp sub-page)
  'AUTO_SEND_WHATSAPP_PASS',
  'AUTO_SEND_WHATSAPP_TICKET',
  'TICKET_PASS_TEMPLATE',
  'TICKET_PASS_TEMPLATE_LANG',
  'WALLET_PASS_TEMPLATE',
  'WALLET_PASS_TEMPLATE_LANG',
  'WALLET_PASS_VOUCHER_TEMPLATE',
  'WALLET_PASS_VOUCHER_TEMPLATE_LANG',
  'WALLET_PASS_FORMAT',
  'WALLET_VOUCHER_TEMPLATE',
  'WALLET_VOUCHER_TEMPLATE_LANG',
  'WALLET_PASS_TEMPLATE_INCLUDE_LINK',
  'WALLET_VIEW_TOKEN_TTL_DAYS',
  // Razorpay payment gateway (host-only sub-page)
  'RAZORPAY_MODE',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  // Legacy / fallback — kept writable so per-event config can still seed the
  // global default, but no longer surfaced on the Settings page.
  'EVENT_NAME',
  'EVENT_DATE',
  'EVENT_CUTOFF_HOUR',
  'DEFAULT_ENTRY_FEE',
  'PIN_LENGTH',
  // Settings V2 — Brand
  'BRAND_ABOUT_HTML',
  'BRAND_SOCIAL_LINKS_JSON',
  'VENUE_FAVICON_URL',
  'VENUE_PUBLIC_URL',
  // Settings V2 — General → Notifications
  'WHATSAPP_BOOKING_ALERTS_ENABLED',
  'SALE_WEBHOOK_URL',
  // Settings V2 — Finance → Bank Details
  'BANK_ACCOUNT_HOLDER',
  'BANK_ACCOUNT_NUMBER',
  'BANK_IFSC',
  'BANK_UPI_ID',
  'BANK_GSTIN',
]);

/**
 * Keys that must never be returned in plain text from GET responses. The
 * client gets either an empty string (not set) or '••••••••' (set) — never the
 * real value. Setting these keys is still allowed via POST (they're in
 * EDITABLE_KEYS), but reading them back out of the API is impossible.
 */
const SENSITIVE_KEYS = new Set([
  'SESSION_SECRET',
  'INTERAKT_API_SECRET',
  'INTERAKT_WEBHOOK_SECRET',
  'RESERVEGO_WEBHOOK_SECRET',
  'META_CAPI_ACCESS_TOKEN',
  'INTERNAL_TOKEN_SECRET',  // HMAC key for signed URLs — never exposed
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  // Settings V2 — bank account number is sensitive; mask in GET responses
  'BANK_ACCOUNT_NUMBER',
]);

const MASKED = '••••••••';
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store' };

// Integration sub-pages are host-only. Enforce that on the shared write API
// too, even when a different role has an explicit grant to general Settings.
const HOST_ONLY_KEYS = new Set([...EDITABLE_KEYS].filter((key) =>
  /^(INTERAKT_|OTP_PROVIDER$|WHATSAPP_OTP_|RESERVEGO_|META_|AUTO_SEND_WHATSAPP_(PASS|TICKET)$|TICKET_PASS_|WALLET_PASS_|WALLET_VOUCHER_|WALLET_VIEW_TOKEN_|RAZORPAY_)/.test(key),
));

function safeConfig(): Record<string, string> {
  const all = getAllConfig();
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(all)) {
    if (SENSITIVE_KEYS.has(k)) {
      out[k] = v ? MASKED : '';
    } else {
      out[k] = v;
    }
  }
  return out;
}

export async function GET() {
  const session = await requireRole(['host', 'manager']);
  if ('forbidden' in session) {
    return NextResponse.json({ ok: false, message: session.message }, { status: session.status, headers: PRIVATE_HEADERS });
  }
  return NextResponse.json({ ok: true, config: safeConfig() }, { headers: PRIVATE_HEADERS });
}

export async function POST(req: NextRequest) {
  const session = await requireRole(['host', 'manager']);
  if ('forbidden' in session) {
    return NextResponse.json({ ok: false, message: session.message }, { status: session.status, headers: PRIVATE_HEADERS });
  }
  const body = await req.json().catch(() => null);
  const updates = body?.updates;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return NextResponse.json({ ok: false, message: 'updates object required' }, { status: 400 });
  }
  // Reject the entire request before any writes, including mixed batches.
  if (session.role !== 'host' && Object.keys(updates).some((key) => HOST_ONLY_KEYS.has(key))) {
    return NextResponse.json({ ok: false, message: 'Only the host can change integration settings.' }, { status: 403, headers: PRIVATE_HEADERS });
  }

  if (Object.keys(updates).some(key => key.startsWith('WALLET_PASS_'))) {
    const imageTemplate = String(updates.WALLET_PASS_VOUCHER_TEMPLATE ?? getConfig('WALLET_PASS_VOUCHER_TEMPLATE', '')).trim();
    const language = String(updates.WALLET_PASS_VOUCHER_TEMPLATE_LANG ?? getConfig('WALLET_PASS_VOUCHER_TEMPLATE_LANG', 'en')).trim();
    const pdfTemplate = String(updates.WALLET_VOUCHER_TEMPLATE ?? getConfig('WALLET_VOUCHER_TEMPLATE', '')).trim();
    const format = String(updates.WALLET_PASS_FORMAT ?? getConfig('WALLET_PASS_FORMAT', 'image'));
    if (!['image', 'pdf'].includes(format) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) ||
      (imageTemplate && (!/^[a-z0-9_]{1,100}$/.test(imageTemplate) || imageTemplate === pdfTemplate || imageTemplate === 'cover_issued')) ||
      (format === 'image' && getConfig('WALLET_PASS_FORMAT', 'image') === 'pdf' && !imageTemplate)) {
      return NextResponse.json({ ok: false, message: 'Switching to images needs a separately approved image voucher template with a valid language. Keep PDF selected until approval.' }, { status: 400, headers: PRIVATE_HEADERS });
    }
  }

  if (Object.keys(updates).some(key => key === 'AUTO_SEND_WHATSAPP_TICKET' || key.startsWith('TICKET_PASS_'))) {
    const template = String(updates.TICKET_PASS_TEMPLATE ?? getConfig('TICKET_PASS_TEMPLATE', '')).trim();
    const language = String(updates.TICKET_PASS_TEMPLATE_LANG ?? getConfig('TICKET_PASS_TEMPLATE_LANG', 'en')).trim();
    const auto = String(updates.AUTO_SEND_WHATSAPP_TICKET ?? getConfig('AUTO_SEND_WHATSAPP_TICKET', '0'));
    if (!['0', '1'].includes(auto) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) ||
      (template && (!/^[a-z0-9_]{1,100}$/.test(template) || ['ticket_confirmed', 'cover_issued'].includes(template))) || (auto === '1' && !template)) {
      return NextResponse.json({ ok: false, message: 'Use a separately approved admission ticket DOCUMENT template and a valid language before enabling ticket delivery.' }, { status: 400, headers: PRIVATE_HEADERS });
    }
  }
  const applied: Record<string, string> = {};
  const rejected: string[] = [];
  for (const [key, value] of Object.entries(updates)) {
    if (!EDITABLE_KEYS.has(key)) { rejected.push(key); continue; }
    const v = value == null ? '' : String(value);
    // Posting back the masked placeholder must NOT overwrite the real secret.
    // The Settings UI sends '••••••••' when the field wasn't edited.
    if (SENSITIVE_KEYS.has(key) && v === MASKED) { continue; }
    setConfig(key, v);
    // Never echo a sensitive value back in the response — only acknowledge it
    // was set.
    applied[key] = SENSITIVE_KEYS.has(key) ? (v ? MASKED : '') : v;
  }

  logAudit({ actor: session.name, action: 'config_update', details: applied });

  return NextResponse.json({
    ok: true,
    applied,
    rejected,
    config: safeConfig(),
  }, { headers: PRIVATE_HEADERS });
}
