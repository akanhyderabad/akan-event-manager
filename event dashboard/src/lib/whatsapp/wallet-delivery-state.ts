import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'crypto';

const COOLDOWN_MS = 60_000;
const SEND_LEASE_MS = 120_000;
type SendState = 'sending' | 'accepted' | 'uncertain' | 'failed';
interface SendRow { txn_id: string; attempt_id: string; state: SendState; started_at: number; finished_at: number | null; message_id: string | null }

export function initWalletDeliverySchema(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS wallet_whatsapp_sends (
    txn_id TEXT PRIMARY KEY REFERENCES wallets(txn_id), attempt_id TEXT NOT NULL,
    state TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, message_id TEXT
  );
  CREATE TABLE IF NOT EXISTS wallet_voucher_media (
    token_hash TEXT PRIMARY KEY, txn_id TEXT NOT NULL REFERENCES wallets(txn_id),
    expires_at INTEGER NOT NULL, pdf BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_wallet_voucher_media_expiry ON wallet_voucher_media(expires_at);`);
}

export function walletDeliveryStatus(db: Database.Database, txnId: string, now = Date.now()) {
  let row = db.prepare('SELECT * FROM wallet_whatsapp_sends WHERE txn_id = ?').get(txnId) as SendRow | undefined;
  if (!row) {
    // Preserve the latest acceptance across upgrade, without resending old wallets.
    const audit = db.prepare(`SELECT timestamp, action FROM audit_log WHERE entity_type = 'wallet' AND entity_id = ?
      AND action IN ('wallet_pass_whatsapp_sent', 'wallet_pass_whatsapp_failed') ORDER BY timestamp DESC, id DESC LIMIT 1`)
      .get(txnId) as { timestamp: number; action: string } | undefined;
    if (audit) row = { txn_id: txnId, attempt_id: '', state: audit.action.endsWith('_sent') ? 'accepted' : 'uncertain',
      started_at: audit.timestamp, finished_at: audit.timestamp, message_id: null };
  }
  const state = row?.state === 'sending' && row.started_at + SEND_LEASE_MS <= now ? 'uncertain' : row?.state || 'not_sent';
  const retryAt = !row ? 0 : state === 'sending' ? row.started_at + SEND_LEASE_MS : (row.finished_at || row.started_at) + COOLDOWN_MS;
  return { state, lastAttemptAt: row?.started_at || null, retryAt, canRetry: now >= retryAt };
}

export function claimWalletSend(db: Database.Database, txnId: string, now = Date.now()) {
  return db.transaction(() => {
    const status = walletDeliveryStatus(db, txnId, now);
    if (!status.canRetry) return { claimed: false as const, status };
    const attemptId = randomUUID();
    db.prepare(`INSERT INTO wallet_whatsapp_sends (txn_id,attempt_id,state,started_at) VALUES (?,?,'sending',?)
      ON CONFLICT(txn_id) DO UPDATE SET attempt_id=excluded.attempt_id,state='sending',started_at=excluded.started_at,finished_at=NULL,message_id=NULL`)
      .run(txnId, attemptId, now);
    return { claimed: true as const, attemptId };
  }).immediate();
}

export function finishWalletSend(db: Database.Database, txnId: string, attemptId: string, state: Exclude<SendState, 'sending'>, messageId?: string) {
  db.prepare(`UPDATE wallet_whatsapp_sends SET state=?,finished_at=?,message_id=? WHERE txn_id=? AND attempt_id=?`)
    .run(state, Date.now(), messageId || null, txnId, attemptId);
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Store exactly the PDF bytes the provider will fetch. No PIN or signed URL is retained. */
export function storeVoucherMedia(db: Database.Database, token: string, txnId: string, expiresAt: number, pdf: Uint8Array) {
  if (pdf.length > 5_000_000 || Buffer.from(pdf.subarray(0, 5)).toString() !== '%PDF-') throw new Error('Invalid voucher PDF.');
  db.transaction(() => {
    // These are disposable attachment snapshots, never financial/guest records.
    db.prepare('DELETE FROM wallet_voucher_media WHERE expires_at <= ?').run(Date.now());
    db.prepare('INSERT INTO wallet_voucher_media (token_hash,txn_id,expires_at,pdf) VALUES (?,?,?,?)')
      .run(tokenHash(token), txnId, expiresAt, Buffer.from(pdf));
  })();
}

export function readVoucherMedia(db: Database.Database, token: string, txnId: string) {
  const row = db.prepare('SELECT pdf FROM wallet_voucher_media WHERE token_hash=? AND txn_id=? AND expires_at>?')
    .get(tokenHash(token), txnId, Date.now()) as { pdf: Buffer } | undefined;
  return row?.pdf || null;
}
