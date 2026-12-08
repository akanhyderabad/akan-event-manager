import { getConfig, getDb } from './db';
import { logAudit } from './audit';
import type { SaleOrder, SaleSnapshot } from './ticket-sales-types';
import { isInteraktConfigured, sendInteraktTemplate } from './providers/whatsapp/interakt';

export type TicketWhatsAppState = 'not_sent' | 'queued' | 'sending' | 'accepted' | 'failed' | 'uncertain' | 'cancelled';
export type TicketWhatsAppStatus = { state: TicketWhatsAppState; revision: number; updatedAt: number | null; error: string | null };
type Job = { order_id: string; state: TicketWhatsAppState; revision: number; updated_at: number; actor: string };
const enabled = () => ['1', 'true'].includes(getConfig('AUTO_SEND_WHATSAPP_TICKET', '0').trim().toLowerCase());
const jobFor = (id: string) => getDb().prepare('SELECT * FROM ticket_sale_whatsapp WHERE order_id = ?').get(id) as Job | undefined;
const orderFor = (id: string) => getDb().prepare('SELECT * FROM ticket_sale_orders WHERE id = ?').get(id) as SaleOrder | undefined;
const eligible = (o?: SaleOrder) => !!o && o.status === 'confirmed' && o.mode === 'live' && !!o.paid_at && !!o.gateway_payment_id && Date.parse((JSON.parse(o.snapshot_json) as SaleSnapshot).endsAt) > Date.now();

export function ticketWhatsAppStatus(id: string): TicketWhatsAppStatus {
  const row = getDb().prepare('SELECT state, revision, updated_at, error FROM ticket_sale_whatsapp WHERE order_id = ?').get(id) as (Job & { error: string | null }) | undefined;
  return row ? { state: row.state, revision: row.revision, updatedAt: row.updated_at, error: row.error } : { state: 'not_sent', revision: 0, updatedAt: null, error: null };
}

/** Called inside the payment transaction, only on the first capture. No network. */
export function enqueueTicketWhatsApp(order: SaleOrder) {
  if (!enabled() || !eligible(order)) return;
  getDb().prepare("INSERT OR IGNORE INTO ticket_sale_whatsapp (order_id, state, created_at, updated_at, actor) VALUES (?, 'queued', ?, ?, 'system:payment')")
    .run(order.id, Date.now(), Date.now());
}

/** Compare-and-swap prevents duplicate staff clicks, stale tabs and request retries. */
export function queueTicketWhatsApp(id: string, revision: number, checkedInterakt: boolean, actor: string): string | null {
  return getDb().transaction(() => {
    if (!eligible(orderFor(id))) return 'Only confirmed, unexpired live tickets can be sent.';
    const previous = jobFor(id);
    if (!Number.isSafeInteger(revision) || revision !== (previous?.revision ?? 0)) return 'WhatsApp status changed. Refresh this booking before retrying.';
    if (previous && ['queued', 'sending'].includes(previous.state)) return 'This ticket is already waiting to be sent.';
    if (previous && ['accepted', 'uncertain'].includes(previous.state) && !checkedInterakt) return 'Check Interakt and confirm that another copy should be sent.';
    if (previous && Date.now() - previous.updated_at < 60000) return 'Wait one minute before sending another copy.';
    getDb().prepare(`INSERT INTO ticket_sale_whatsapp (order_id, state, created_at, updated_at, actor) VALUES (?, 'queued', ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET state = 'queued', revision = revision + 1, updated_at = excluded.updated_at, actor = excluded.actor, message_id = NULL, error = NULL`)
      .run(id, Date.now(), Date.now(), actor);
    logAudit({ actor, action: 'ticket_whatsapp_queued', entityType: 'ticket_sale', entityId: id, details: { revision: revision + 1, checkedInterakt } });
    return null;
  }).immediate();
}

export function ticketMediaOrigin(): string | null {
  try {
    // Never use the request Host header, local media tunnels, or an arbitrary client URL.
    const url = new URL(process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || '');
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.') ||
      /^(localhost|0\.|127\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(url.hostname) || /\.(local|localhost)$/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

export async function sendQueuedTicketWhatsApp(id: string) {
  const db = getDb();
  const claimed = db.transaction(() => {
    const job = jobFor(id);
    if (!job || job.state !== 'queued') return null;
    const order = orderFor(id);
    if (!eligible(order)) {
      db.prepare("UPDATE ticket_sale_whatsapp SET state = 'cancelled', updated_at = ?, error = 'Ticket is no longer eligible for sending.' WHERE order_id = ?").run(Date.now(), id);
      return null;
    }
    // Turning automatic delivery off pauses automatic jobs, without preventing staff sends.
    if (job.actor === 'system:payment' && !enabled()) return null;
    db.prepare("UPDATE ticket_sale_whatsapp SET state = 'sending', updated_at = ?, error = NULL WHERE order_id = ?").run(Date.now(), id);
    return { job, order: order! };
  }).immediate();
  if (!claimed) return;
  const { job, order } = claimed;
  function finish(state: TicketWhatsAppState, error: string | null, messageId: string | null = null) {
    db.prepare("UPDATE ticket_sale_whatsapp SET state = ?, updated_at = ?, error = ?, message_id = ? WHERE order_id = ? AND revision = ? AND state = 'sending'")
      .run(state, Date.now(), error, messageId, id, job.revision);
    logAudit({ actor: job.actor, action: 'ticket_whatsapp_result', entityType: 'ticket_sale', entityId: id, details: { state, revision: job.revision, messageId, error } });
  }
  const template = getConfig('TICKET_PASS_TEMPLATE', '').trim();
  const language = getConfig('TICKET_PASS_TEMPLATE_LANG', 'en').trim();
  const origin = ticketMediaOrigin();
  if (!isInteraktConfigured() || !/^[a-z0-9_]+$/.test(template) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) || ['ticket_confirmed', 'cover_issued'].includes(template)) {
    finish('failed', 'Configure an approved admission ticket DOCUMENT template in Settings → WhatsApp.'); return;
  }
  if (!origin) { finish('failed', 'Ticket PDFs need the configured public HTTPS website.'); return; }
  if (!/^\+[1-9]\d{7,14}$/.test(order.phone)) { finish('failed', 'The booking needs a valid WhatsApp phone number.'); return; }
  const event = JSON.parse(order.snapshot_json) as SaleSnapshot;
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  try {
    const result = await sendInteraktTemplate({
      fullPhoneNumber: order.phone.slice(1), templateName: template, languageCode: language,
      headerValues: [`${origin}/api/dashboard/ticket-sales/pass/${order.access_token}`], fileName: `AKAN-${order.id}.pdf`,
      bodyValues: [clean(order.name), clean(event.title), new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(event.startsAt)) + ' IST', order.id, String(order.pax), (order.total_paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })],
      callbackData: `ticket:${order.id}:${job.revision}`,
    });
    if (result.ok && result.messageId) finish('accepted', null, result.messageId);
    else if (result.status && result.status >= 400 && result.status < 500) finish('failed', `Interakt rejected the request (${result.status}). Check the template and account in Settings → WhatsApp.`);
    else finish('uncertain', 'Sending could not be confirmed. Check Interakt before sending another copy.');
  } catch {
    // A provider call may have succeeded before a process/network failure. Never automatically retry it.
    finish('uncertain', 'Sending could not be confirmed. Check Interakt before sending another copy.');
  }
}

export async function drainTicketWhatsApp() {
  const db = getDb();
  db.prepare("UPDATE ticket_sale_whatsapp SET state = 'uncertain', error = 'Sending was interrupted. Check Interakt before retrying.', updated_at = ? WHERE state = 'sending' AND updated_at < ?")
    .run(Date.now(), Date.now() - 120000);
  const jobs = db.prepare("SELECT order_id FROM ticket_sale_whatsapp WHERE state = 'queued' AND (actor != 'system:payment' OR ? = 1) ORDER BY created_at LIMIT 5").all(enabled() ? 1 : 0) as { order_id: string }[];
  for (const job of jobs) await sendQueuedTicketWhatsApp(job.order_id);
}
